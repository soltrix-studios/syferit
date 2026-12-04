import zlib from 'node:zlib';
import type { AttackMetrics, AuditFinding, AuditOptions, AuditTargetType, FileAuditReport } from '../types.js';
import { redactSecret, scanForLeaks, shannonEntropy } from '../detectors/secretScanner.js';
import { scanCryptoAndClientTrust } from '../detectors/aiAndCryptoScanner.js';
import { analyzePolyglotAst, extToPolyglotLang } from '../treesitter/polyglotAst.js';
import { scoreFileReport } from '../scoring.js';

function emptyMetrics(): AttackMetrics {
  return {
    constantsFolded: 0,
    zeroOffsetConstants: 0,
    stringsDecrypted: 0,
    keysResolved: 0,
    deadBranchesPruned: 0,
    opaquePredicatesDefeated: 0,
    mbaCollapsed: 0,
    tautologiesEliminated: 0,
    proxiesInlined: 0,
    cffUnflattened: 0,
    packersUnpacked: 0,
    deadHelpersRemoved: 0,
    linearControlFlowNodes: 0,
    dispatchTablesDetected: 0,
    unwiredDispatchTables: 0,
    astCollapsePct: 0,
    secretsLeaked: 0,
    patchableGates: 0,
    fingerprintsFound: [],
    cryptoSignatures: []
  };
}

function decodePythonPayloads(code: string): string[] {
  const decoded: string[] = [];

  const zlibB64 = /zlib\.decompress\(\s*(?:base64\.)?b64decode\(\s*b?["']([A-Za-z0-9+/=]+)["']\s*\)\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = zlibB64.exec(code)) !== null) {
    try {
      const buf = Buffer.from(m[1]!, 'base64');
      const inflated = zlib.inflateSync(buf).toString('utf-8');
      if (inflated.length > 0) decoded.push(inflated);
    } catch {
      // ignore
    }
  }

  const b64Re = /b64decode\(\s*b?["']([A-Za-z0-9+/=]{8,})["']\s*\)/g;
  while ((m = b64Re.exec(code)) !== null) {
    try {
      const text = Buffer.from(m[1]!, 'base64').toString('utf-8');
      if (/^[\x09\x0a\x0d\x20-\x7e]+$/.test(text)) decoded.push(text);
    } catch {
      // ignore
    }
  }

  const hexRe = /bytes\.fromhex\(\s*["']([0-9a-fA-F\s]{8,})["']\s*\)/g;
  while ((m = hexRe.exec(code)) !== null) {
    try {
      const cleanHex = m[1]!.replace(/\s+/g, '');
      if (cleanHex.length % 2 === 0) {
        const text = Buffer.from(cleanHex, 'hex').toString('utf-8');
        if (/^[\x09\x0a\x0d\x20-\x7e]+$/.test(text)) decoded.push(text);
      }
    } catch {
      // ignore
    }
  }

  const chrArrayRe = /\[(?:\s*chr\(\s*(\d{1,3})\s*\)\s*,?)+\s*\]/g;
  while ((m = chrArrayRe.exec(code)) !== null) {
    const nums = [...m[0].matchAll(/chr\(\s*(\d{1,3})\s*\)/g)].map(x => Number(x[1]));
    if (nums.length >= 4) decoded.push(String.fromCharCode(...nums));
  }

  return decoded;
}

export function attackPolyglotSource(
  code: string,
  filePath: string,
  relPath: string,
  ext: string,
  _options: AuditOptions = {}
): FileAuditReport {
  const t0 = Date.now();
  const isPython = ext === '.py';
  const isLlvmIr = ext === '.ll';
  const targetType: AuditTargetType = isPython ? 'python' : isLlvmIr ? 'llvm-ir' : 'native-source';

  const metrics = emptyMetrics();
  const findings: AuditFinding[] = [];

  const rawScan = scanForLeaks(code, relPath, {
    stage: 'raw'
  });
  findings.push(...rawScan.findings);
  metrics.secretsLeaked = rawScan.secretsCount;
  metrics.patchableGates = rawScan.gatesCount;

  const tsLang = extToPolyglotLang(ext);
  const astResult = tsLang
    ? analyzePolyglotAst(code, tsLang, relPath, metrics, findings)
    : { usedTreeSitter: false, functionCount: 0, stringLiteralCount: 0 };

  if (!astResult.usedTreeSitter) {
    const deadSelfCancelPatterns = [
      /\b(_?arx\w*|r\d+)\s*-\s*\1\b/g,
      /\(\s*([A-Za-z_]\w*)\s*\^\s*([A-Za-z_]\w*)\s*\)\s*-\s*\(\s*\1\s*\^\s*\2\s*\)/g,
      /\bsub\s+(?:nsw\s+|nuw\s+)?i(?:32|64)\s+(%[A-Za-z0-9_.]+)\s*,\s*\1\b/g,
      /\bxor\s+i(?:32|64)\s+(%[A-Za-z0-9_.]+)\s*,\s*\1\b/g
    ];
    for (const pat of deadSelfCancelPatterns) {
      const matches = code.match(pat);
      if (matches) metrics.tautologiesEliminated += matches.length;
    }
  }
  if (metrics.tautologiesEliminated > 0) {
    findings.push({
      id: 'POLY_DEAD_TAUTOLOGY',
      code: 'COMPILER_ELIMINATED_TAUTOLOGY',
      severity: 'CRITICAL',
      category: 'dead-guard',
      file: relPath,
      title: `Dead Self-Canceling Arithmetic Guard Detected (${metrics.tautologiesEliminated}x \`x - x\` / \`sub %x, %x\`)`,
      vector: 'Optimizing compilers (`gcc -O3`, `rustc --release`, `opt -O2`, Roslyn) prove `x - x == 0` statically and delete the guard.',
      remediation: 'Replace `x - x` with a load-bearing runtime digest (`expected = target ^ rnsDigest`) backed by non-eliminable state.'
    });
  }

  let combinedInspectedText = code;
  if (isPython) {
    const decodedPayloads = decodePythonPayloads(code);
    if (decodedPayloads.length > 0) {
      metrics.stringsDecrypted += decodedPayloads.length;
      const decodedCombined = decodedPayloads.join('\n');
      combinedInspectedText += '\n' + decodedCombined;
      const crackedScan = scanForLeaks(decodedCombined, relPath, {
        stage: 'cracked',
        knownRawValues: rawScan.rawMatchedValues
      });
      findings.push(...crackedScan.findings);
      metrics.secretsLeaked += crackedScan.secretsCount;
      metrics.patchableGates += crackedScan.gatesCount;
      findings.push({
        id: 'PY_DECODED_PAYLOADS',
        code: 'PYTHON_ENCODED_STRINGS_DECODED',
        severity: 'HIGH',
        category: 'constant-folding',
        file: relPath,
        title: `Decoded ${decodedPayloads.length} Encoded Python Payload(s) (base64/zlib/hex/chr)`,
        vector: 'Extracted and unpacked literal `b64decode`/`zlib`/`fromhex`/`chr` blobs statically.',
        evidence: redactSecret(decodedPayloads[0]!),
        remediation: 'Compile sensitive Python modules into native extensions (Cython/Nuitka) or compiled encrypted envelopes.'
      });
    }

    if (/\b(?:syferit|RNS|ARX|_decode_|_unseal_)/i.test(code)) {
      metrics.fingerprintsFound.push('syferit:python_helper');
    }

    if (!astResult.usedTreeSitter) {
      const staticPyConsts = code.match(/\b_?(?:key|seed|state|token)\w*\s*=\s*\(?\s*\d+\s*[\^+\-*|&]/gi);
      if (staticPyConsts && staticPyConsts.length > 0) {
        metrics.constantsFolded += staticPyConsts.length;
      }
    }

    if (!/\bmarshal\.loads\b|\bexec\(\s*zlib\.decompress/i.test(code)) {
      findings.push({
        id: 'PY_PLAINTEXT_AST',
        code: 'PLAINTEXT_PYTHON_SOURCE_EXPOSED',
        severity: 'MEDIUM',
        category: 'control-flow',
        file: relPath,
        title: 'Readable Python Source Control Flow (`def`/`if`/`while` AST Unvirtualized)',
        vector: 'Distributing plain `.py` source lets any attacker parse full control flow via Python `ast` or `dis`.',
        remediation: 'Ship compiled native extensions or encrypted bytecode loaders for sensitive IP.'
      });
    }
  } else if (!isLlvmIr) {
    const isCCpp = ext === '.c' || ext === '.cpp' || ext === '.cc' || ext === '.cxx';
    const hasEntryGuard = /syferit|ARX|RNS|__syferit/i.test(code);
    const stringCount = astResult.usedTreeSitter
      ? astResult.stringLiteralCount
      : (code.match(/"(?:[^"\\]|\\.){8,}"/g) ?? []).length;

    if (isCCpp && hasEntryGuard && stringCount >= 2) {
      findings.push({
        id: 'NATIVE_ENTRY_ONLY_GUARD',
        code: 'ENTRY_ONLY_NATIVE_GUARD',
        severity: 'HIGH',
        category: 'dead-guard',
        file: relPath,
        title: `Entry-Only Guard Leaves ${stringCount} Internal C/C++ String(s) & Math Untouched`,
        vector: 'AST/source scan shows injected entry preamble while internal string literals remain in plaintext `.rodata`.',
        remediation: 'Apply LLVM IR / Tree-sitter AST string & constant encryption across all internal functions.'
      });
    } else if (stringCount >= 3) {
      findings.push({
        id: 'SOURCE_PLAINTEXT_STRINGS',
        code: 'UNENCRYPTED_SOURCE_LITERALS',
        severity: 'MEDIUM',
        category: 'binary-exposure',
        file: relPath,
        title: `${stringCount} Unencrypted String Literals in Source`,
        vector: 'Literals compile verbatim into `.rodata` / `.rdata` / `#US` heaps recoverable with `strings`.',
        remediation: 'Encrypt sensitive literals or move logic into hardened native/WASM enclaves.'
      });
    }

    if (hasEntryGuard && !/\b(?:volatile|read_volatile|write_volatile)\b/.test(code) && (isCCpp || ext === '.rs')) {
      findings.push({
        id: 'NATIVE_NON_VOLATILE_GUARD',
        code: 'NON_VOLATILE_GUARD_OPTIMIZED_OUT',
        severity: 'HIGH',
        category: 'dead-guard',
        file: relPath,
        title: 'Inline Integrity Guard Lacks `volatile` / Memory Barrier',
        vector: 'Release compilers (`clang -O3`, `rustc --release`) eliminate pure arithmetic checks whose outputs are not strictly data-dependent.',
        remediation: 'Anchor integrity digests into `volatile` reads or runtime output derivation.'
      });
    }
  }

  const aiCrypto = scanCryptoAndClientTrust(combinedInspectedText, relPath, {
    targetType
  });
  findings.push(...aiCrypto.findings);
  metrics.cryptoSignatures = aiCrypto.cryptoSignatures;
  metrics.aiReconstructionRisk = aiCrypto.aiReconstructionRisk;
  metrics.secretsLeaked += aiCrypto.newSecretsCount;

  const scored = scoreFileReport(targetType, metrics, findings);
  return {
    filePath,
    relPath,
    targetType,
    bytes: Buffer.byteLength(code, 'utf-8'),
    score: scored.score,
    verdict: scored.verdict,
    estimatedBreakTime: scored.estimatedBreakTime,
    durationMs: Date.now() - t0,
    metrics,
    findings
  };
}

function extractPycMarshalStrings(buffer: Uint8Array): string[] {
  const strings = new Set<string>();
  const start = buffer.length >= 16 ? 16 : 8;
  const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);

  // Scan CPython marshal tags for strings (`s`, `t`, `u`: 4-byte length; `z`, `Z`, `a`, `A`: 1-byte length)
  for (let i = start; i < buffer.length - 2; i++) {
    const tag = buffer[i]! & 0x7f;
    if ((tag === 0x73 || tag === 0x74 || tag === 0x75) && i + 5 < buffer.length) {
      const len = dv.getUint32(i + 1, true);
      if (len >= 5 && len <= 4096 && i + 5 + len <= buffer.length) {
        const candidate = Buffer.from(buffer.subarray(i + 5, i + 5 + len)).toString('utf-8');
        if (/^[\x20-\x7e\r\n\t]+$/.test(candidate)) {
          strings.add(candidate);
        }
      }
    } else if ((tag === 0x7a || tag === 0x5a || tag === 0x61 || tag === 0x41) && i + 2 < buffer.length) {
      const len = buffer[i + 1]!;
      if (len >= 5 && i + 2 + len <= buffer.length) {
        const candidate = Buffer.from(buffer.subarray(i + 2, i + 2 + len)).toString('utf-8');
        if (/^[\x20-\x7e]+$/.test(candidate)) {
          strings.add(candidate);
        }
      }
    }
  }

  return Array.from(strings);
}

export function attackPythonBytecode(
  buffer: Uint8Array,
  filePath: string,
  relPath: string,
  _options: AuditOptions = {}
): FileAuditReport {
  const t0 = Date.now();
  const metrics = emptyMetrics();
  const findings: AuditFinding[] = [];
  metrics.maxEntropy = shannonEntropy(buffer);

  const marshalStrings = extractPycMarshalStrings(buffer);
  const latinRuns = Buffer.from(buffer).toString('latin1').match(/[ -~]{5,}/g) ?? [];
  const allStrings = Array.from(new Set([...marshalStrings, ...latinRuns]));
  const joined = allStrings.join('\n');

  const scan = scanForLeaks(joined, relPath, {
    stage: 'binary'
  });
  findings.push(...scan.findings);
  metrics.secretsLeaked = scan.secretsCount;
  metrics.stringsDecrypted = allStrings.length;

  findings.push({
    id: 'PYC_TRIVIAL_DECOMPILE',
    code: 'UNPROTECTED_PYTHON_BYTECODE',
    severity: 'HIGH',
    category: 'binary-exposure',
    file: relPath,
    title: `Raw Python Bytecode (\`.pyc\`) Decompiles Directly (${marshalStrings.length} marshal / ${allStrings.length} total constants extracted)`,
    vector: 'Parsed CPython marshal string/code object tags (`co_consts`/`co_names`) directly.',
    evidence: allStrings.slice(0, 5).map(s => redactSecret(s)).join(' | '),
    remediation: 'Wrap `.pyc` objects inside an encrypted native/custom loader or compile via Cython.'
  });

  const scored = scoreFileReport('python-bytecode', metrics, findings);
  return {
    filePath,
    relPath,
    targetType: 'python-bytecode',
    bytes: buffer.length,
    score: scored.score,
    verdict: scored.verdict,
    estimatedBreakTime: scored.estimatedBreakTime,
    durationMs: Date.now() - t0,
    metrics,
    findings
  };
}

function extractUtf16LeStrings(buf: Uint8Array): string[] {
  const results = new Set<string>();
  for (const startOffset of [0, 1]) {
    let current: number[] = [];
    for (let i = startOffset; i + 1 < buf.length; i += 2) {
      const lo = buf[i]!;
      const hi = buf[i + 1]!;
      if (hi === 0 && lo >= 0x20 && lo <= 0x7e) {
        current.push(lo);
      } else {
        if (current.length >= 6) results.add(String.fromCharCode(...current));
        current = [];
      }
    }
    if (current.length >= 6) results.add(String.fromCharCode(...current));
  }
  return Array.from(results);
}

function parsePeSections(buf: Uint8Array): Record<string, number> | null {
  if (buf.length < 0x40 || buf[0] !== 0x4d || buf[1] !== 0x5a) return null;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const eLfanew = dv.getUint32(0x3c, true);
  if (eLfanew + 24 > buf.length) return null;
  if (dv.getUint32(eLfanew, false) !== 0x50450000) return null; // "PE\0\0"
  const numSections = dv.getUint16(eLfanew + 6, true);
  const optHeaderSize = dv.getUint16(eLfanew + 20, true);
  let secOff = eLfanew + 24 + optHeaderSize;
  const out: Record<string, number> = {};
  for (let i = 0; i < numSections && secOff + 40 <= buf.length; i++) {
    const rawName = Buffer.from(buf.subarray(secOff, secOff + 8)).toString('ascii').replace(/\0+$/, '');
    const rawSize = dv.getUint32(secOff + 16, true);
    const rawPtr = dv.getUint32(secOff + 20, true);
    if (rawName && rawSize > 0 && rawPtr + rawSize <= buf.length) {
      out[rawName] = shannonEntropy(buf.subarray(rawPtr, rawPtr + rawSize));
    } else if (rawName) {
      out[rawName] = 0;
    }
    secOff += 40;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function parseElfSections(buf: Uint8Array): Record<string, number> | null {
  if (buf.length < 64 || buf[0] !== 0x7f || buf[1] !== 0x45 || buf[2] !== 0x4c || buf[3] !== 0x46) return null;
  const eiClass = buf[4];
  const le = buf[5] === 1;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (eiClass !== 2 && eiClass !== 1) return null;

  const shoff = eiClass === 2 ? Number(dv.getBigUint64(40, le)) : dv.getUint32(32, le);
  const shentsize = eiClass === 2 ? dv.getUint16(58, le) : dv.getUint16(46, le);
  const shnum = eiClass === 2 ? dv.getUint16(60, le) : dv.getUint16(48, le);
  const shstrndx = eiClass === 2 ? dv.getUint16(62, le) : dv.getUint16(50, le);
  if (!shoff || !shentsize || shoff + shnum * shentsize > buf.length || shstrndx >= shnum) return null;

  const strHdrOff = shoff + shstrndx * shentsize;
  const strOff = eiClass === 2 ? Number(dv.getBigUint64(strHdrOff + 24, le)) : dv.getUint32(strHdrOff + 16, le);
  const strSize = eiClass === 2 ? Number(dv.getBigUint64(strHdrOff + 32, le)) : dv.getUint32(strHdrOff + 20, le);
  if (strOff + strSize > buf.length) return null;

  const readName = (idx: number): string => {
    const start = strOff + idx;
    let end = start;
    while (end < strOff + strSize && buf[end] !== 0) end++;
    return Buffer.from(buf.subarray(start, end)).toString('ascii');
  };

  const out: Record<string, number> = {};
  for (let i = 0; i < shnum; i++) {
    const hdr = shoff + i * shentsize;
    const nameIdx = dv.getUint32(hdr, le);
    const secName = readName(nameIdx);
    const secOffset = eiClass === 2 ? Number(dv.getBigUint64(hdr + 24, le)) : dv.getUint32(hdr + 16, le);
    const secSize = eiClass === 2 ? Number(dv.getBigUint64(hdr + 32, le)) : dv.getUint32(hdr + 20, le);
    if (secName) {
      if (secSize > 0 && secOffset + secSize <= buf.length) {
        out[secName] = shannonEntropy(buf.subarray(secOffset, secOffset + secSize));
      } else {
        out[secName] = 0;
      }
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function attackCompiledBinary(
  buffer: Uint8Array,
  filePath: string,
  relPath: string,
  _ext: string,
  _options: AuditOptions = {}
): FileAuditReport {
  const t0 = Date.now();
  const metrics = emptyMetrics();
  const findings: AuditFinding[] = [];
  const entropy = shannonEntropy(buffer);
  metrics.maxEntropy = entropy;

  const isElf = buffer.length >= 4 && buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46;
  const isPe = buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a;
  const isDotNet = isPe && Buffer.from(buffer).includes(Buffer.from('BSJB', 'ascii'));

  const peSections = isPe ? parsePeSections(buffer) : null;
  const elfSections = isElf ? parseElfSections(buffer) : null;
  if (peSections) metrics.sectionEntropies = peSections;
  else if (elfSections) metrics.sectionEntropies = elfSections;

  const asciiRuns = Buffer.from(buffer).toString('latin1').match(/[ -~]{6,}/g) ?? [];
  const utf16Runs = isPe || isDotNet ? extractUtf16LeStrings(buffer) : [];
  const allStrings = Array.from(new Set([...asciiRuns, ...utf16Runs]));
  const joined = allStrings.join('\n');

  const leakScan = scanForLeaks(joined, relPath, {
    stage: 'binary'
  });
  findings.push(...leakScan.findings);

  const aiCrypto = scanCryptoAndClientTrust(joined, relPath, {
    targetType: 'compiled-binary'
  });
  findings.push(...aiCrypto.findings);
  metrics.cryptoSignatures = aiCrypto.cryptoSignatures;
  metrics.secretsLeaked = leakScan.secretsCount + aiCrypto.newSecretsCount;
  metrics.patchableGates = leakScan.gatesCount;

  if (isDotNet) {
    findings.push({
      id: 'DOTNET_UNOBFUSCATED_IL',
      code: 'PLAINTEXT_DOTNET_METADATA_BSJB',
      severity: utf16Runs.length > 0 ? 'HIGH' : 'MEDIUM',
      category: 'metadata',
      file: relPath,
      title: `.NET Assembly (\`BSJB\`) Exposes Metadata & ${utf16Runs.length} UTF-16LE String(s)`,
      vector: 'Parsed CLR metadata (`BSJB`) and `#US` UTF-16LE user-string heap directly (`dnSpy`/`ILSpy` risk).',
      evidence: utf16Runs.slice(0, 4).map(s => redactSecret(s)).join(' | '),
      remediation: 'Harden C# logic pre-compile with RNS/MBA transforms or pair with IL-level protection.'
    });
  } else if (isElf || isPe) {
    const secNames = Object.keys(metrics.sectionEntropies ?? {});
    const hasDebugSec = secNames.some(s => /^\.(?:debug|symtab|strtab)/.test(s)) || /\.(?:debug_info|debug_str|pdb)\b/i.test(joined) || /\.symtab\b/.test(joined);
    if (hasDebugSec) {
      findings.push({
        id: 'NATIVE_DEBUG_SYMBOLS',
        code: 'UNSTRIPPED_BINARY_DEBUG_SYMBOLS',
        severity: 'HIGH',
        category: 'metadata',
        file: relPath,
        title: `Native ${isElf ? 'ELF' : 'PE'} Binary Contains Unstripped Debug/Symbol Sections`,
        vector: `Parsed ${secNames.length > 0 ? `sections (${secNames.join(', ')})` : 'binary strings'} exposing DWARF/symtab/PDB info.`,
        remediation: 'Strip debug symbols (`strip -s` / `/DEBUG:NONE`) before shipping release binaries.'
      });
    }
    const rodataEntropy = metrics.sectionEntropies?.['.rodata'] ?? metrics.sectionEntropies?.['.rdata'];
    if ((typeof rodataEntropy === 'number' && rodataEntropy < 6.4) || (entropy < 6.7 && asciiRuns.length >= 4)) {
      findings.push({
        id: 'NATIVE_PLAINTEXT_RODATA',
        code: 'PLAINTEXT_BINARY_STRINGS',
        severity: 'MEDIUM',
        category: 'binary-exposure',
        file: relPath,
        title: `Native Binary Exposes ${asciiRuns.length} Plaintext Strings (${typeof rodataEntropy === 'number' ? `rodata_entropy=${rodataEntropy}` : `entropy=${entropy}`})`,
        vector: 'Parsed ELF/PE headers & sections directly with unencrypted data tables.',
        evidence: asciiRuns.slice(0, 4).map(s => redactSecret(s)).join(' | '),
        remediation: 'Encrypt sensitive `.rodata`/`.rdata` strings prior to release compilation.'
      });
    }
  } else if (entropy < 6.4 && asciiRuns.length >= 4) {
    findings.push({
      id: 'BINARY_PLAINTEXT_STRINGS',
      code: 'PLAINTEXT_BINARY_ARCHIVE_STRINGS',
      severity: 'MEDIUM',
      category: 'binary-exposure',
      file: relPath,
      title: `Compiled Artifact Exposes ${asciiRuns.length} Readable String(s) (entropy=${entropy})`,
      vector: 'Direct binary string scan.',
      remediation: 'Apply bytecode/string encryption before packaging.'
    });
  }

  const scored = scoreFileReport('compiled-binary', metrics, findings);
  return {
    filePath,
    relPath,
    targetType: 'compiled-binary',
    bytes: buffer.length,
    score: scored.score,
    verdict: scored.verdict,
    estimatedBreakTime: scored.estimatedBreakTime,
    durationMs: Date.now() - t0,
    metrics,
    findings
  };
}
