import zlib from 'node:zlib';
import path from 'node:path';
import type { AttackMetrics, AuditFinding, AuditOptions, FileAuditReport } from '../types.js';
import { attackJavaScript } from './jsAttacker.js';
import { attackWasm } from './wasmAttacker.js';
import { scanForLeaks } from '../detectors/secretScanner.js';
import { scanCryptoAndClientTrust } from '../detectors/aiAndCryptoScanner.js';
import { scoreFileReport } from '../scoring.js';

interface ArchiveEntry {
  name: string;
  data: Uint8Array;
}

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
    cryptoSignatures: [],
    archiveEntriesAudited: 0
  };
}

function parseAsarArchive(buffer: Uint8Array): ArchiveEntry[] {
  if (buffer.length < 16) throw new Error('ASAR buffer too small');
  const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const sizePayloadLen = dv.getUint32(0, true);
  if (sizePayloadLen !== 4) {
    throw new Error('Invalid ASAR pickle header');
  }
  const headerTotalSize = dv.getUint32(4, true);
  const strLen = dv.getUint32(12, true);
  if (16 + strLen > buffer.length) {
    throw new Error('ASAR JSON header out of bounds');
  }
  const jsonText = Buffer.from(buffer.subarray(16, 16 + strLen)).toString('utf-8');
  const tree = JSON.parse(jsonText) as { files?: Record<string, any> };
  const baseDataOffset = 8 + headerTotalSize;
  const entries: ArchiveEntry[] = [];

  function walk(node: any, prefix: string) {
    if (!node || typeof node !== 'object' || entries.length >= 45) return;
    if (node.files && typeof node.files === 'object') {
      for (const [key, child] of Object.entries(node.files)) {
        const nextName = prefix ? `${prefix}/${key}` : key;
        walk(child, nextName);
      }
      return;
    }
    if (typeof node.offset === 'string' && typeof node.size === 'number') {
      const start = baseDataOffset + Number(node.offset);
      const end = start + node.size;
      if (Number.isFinite(start) && start >= baseDataOffset && end <= buffer.length && node.size <= 4 * 1024 * 1024) {
        entries.push({
          name: prefix,
          data: buffer.subarray(start, end)
        });
      }
    }
  }

  walk(tree, '');
  return entries;
}

function parseZipArchive(buffer: Uint8Array): ArchiveEntry[] {
  if (buffer.length < 22) throw new Error('ZIP buffer too small');
  const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);

  // Locate End of Central Directory (0x06054b50)
  let eocdOffset = -1;
  const minScan = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minScan; i--) {
    if (
      buffer[i] === 0x50 &&
      buffer[i + 1] === 0x4b &&
      buffer[i + 2] === 0x05 &&
      buffer[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error('ZIP EOCD signature not found');

  const totalEntries = dv.getUint16(eocdOffset + 10, true);
  const cdOffset = dv.getUint32(eocdOffset + 16, true);
  const entries: ArchiveEntry[] = [];

  let pos = cdOffset;
  for (let idx = 0; idx < totalEntries && pos + 46 <= buffer.length && entries.length < 50; idx++) {
    const sig = dv.getUint32(pos, true);
    if (sig !== 0x02014b50) break;

    const method = dv.getUint16(pos + 10, true);
    const compSize = dv.getUint32(pos + 20, true);
    const uncompSize = dv.getUint32(pos + 24, true);
    const nameLen = dv.getUint16(pos + 28, true);
    const extraLen = dv.getUint16(pos + 30, true);
    const commentLen = dv.getUint16(pos + 32, true);
    const localHeaderOff = dv.getUint32(pos + 42, true);

    const fileName = Buffer.from(buffer.subarray(pos + 46, pos + 46 + nameLen)).toString('utf-8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (fileName.endsWith('/') || uncompSize === 0 || uncompSize > 5 * 1024 * 1024) continue;
    if (localHeaderOff + 30 > buffer.length) continue;
    if (dv.getUint32(localHeaderOff, true) !== 0x04034b50) continue;

    const lNameLen = dv.getUint16(localHeaderOff + 26, true);
    const lExtraLen = dv.getUint16(localHeaderOff + 28, true);
    const dataStart = localHeaderOff + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buffer.length) continue;

    const compressed = buffer.subarray(dataStart, dataEnd);
    try {
      if (method === 0) {
        entries.push({ name: fileName, data: compressed });
      } else if (method === 8) {
        const inflated = zlib.inflateRawSync(compressed);
        entries.push({ name: fileName, data: new Uint8Array(inflated) });
      }
    } catch {
      // Skip corrupt/encrypted entry
    }
  }
  return entries;
}

function extractClassConstantStrings(buf: Uint8Array): string[] {
  const strings: string[] = [];
  if (buf.length < 10) return strings;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, false) !== 0xcafebabe) return strings;
  const cpCount = dv.getUint16(8, false);
  let pos = 10;
  for (let i = 1; i < cpCount && pos < buf.length; i++) {
    const tag = buf[pos++]!;
    switch (tag) {
      case 1: { // Utf8
        if (pos + 2 > buf.length) return strings;
        const len = dv.getUint16(pos, false);
        pos += 2;
        if (pos + len > buf.length) return strings;
        const val = Buffer.from(buf.subarray(pos, pos + len)).toString('utf-8');
        if (val.length >= 6) strings.push(val);
        pos += len;
        break;
      }
      case 3:
      case 4:
      case 9:
      case 10:
      case 11:
      case 12:
      case 17:
      case 18:
        pos += 4;
        break;
      case 5:
      case 6:
        pos += 8;
        i++;
        break;
      case 7:
      case 8:
      case 16:
      case 19:
      case 20:
        pos += 2;
        break;
      case 15:
        pos += 3;
        break;
      default:
        return strings;
    }
  }
  return strings;
}

export function attackArchive(
  buffer: Uint8Array,
  filePath: string,
  relPath: string,
  ext: string,
  options: AuditOptions = {}
): FileAuditReport {
  const t0 = Date.now();
  const metrics = emptyMetrics();
  const findings: AuditFinding[] = [];

  let entries: ArchiveEntry[] = [];
  try {
    entries = ext === '.asar' ? parseAsarArchive(buffer) : parseZipArchive(buffer);
  } catch (err) {
    findings.push({
      id: 'ARCHIVE_PARSE_ERR',
      code: 'ARCHIVE_PARSE_ERROR',
      severity: 'INFO',
      category: 'metadata',
      file: relPath,
      title: `Archive Unpack Error (${ext})`,
      vector: (err as Error).message,
      remediation: 'Verify archive format and integrity.'
    });
    const scored = scoreFileReport('archive', metrics, findings);
    return {
      filePath,
      relPath,
      targetType: 'archive',
      bytes: buffer.length,
      score: scored.score,
      verdict: scored.verdict,
      estimatedBreakTime: scored.estimatedBreakTime,
      durationMs: Date.now() - t0,
      metrics,
      findings
    };
  }

  metrics.archiveEntriesAudited = entries.length;
  const sigSet = new Set<string>();
  const jsEntries: string[] = [];
  let dexFound = false;

  for (const entry of entries) {
    const entryLabel = `${relPath}!/${entry.name}`;
    const lower = entry.name.toLowerCase();

    if (/\.[cm]?[jt]sx?$/.test(lower)) {
      jsEntries.push(entry.name);
      const src = Buffer.from(entry.data).toString('utf-8');
      const subReport = attackJavaScript(src, entryLabel, entryLabel, options);
      metrics.constantsFolded += subReport.metrics.constantsFolded;
      metrics.zeroOffsetConstants += subReport.metrics.zeroOffsetConstants;
      metrics.stringsDecrypted += subReport.metrics.stringsDecrypted;
      metrics.keysResolved += subReport.metrics.keysResolved;
      metrics.deadBranchesPruned += subReport.metrics.deadBranchesPruned;
      metrics.opaquePredicatesDefeated += subReport.metrics.opaquePredicatesDefeated;
      metrics.mbaCollapsed += subReport.metrics.mbaCollapsed;
      metrics.proxiesInlined += subReport.metrics.proxiesInlined;
      metrics.cffUnflattened += subReport.metrics.cffUnflattened;
      metrics.packersUnpacked += subReport.metrics.packersUnpacked;
      metrics.deadHelpersRemoved += subReport.metrics.deadHelpersRemoved;
      metrics.secretsLeaked += subReport.metrics.secretsLeaked;
      metrics.patchableGates += subReport.metrics.patchableGates;
      for (const s of subReport.metrics.cryptoSignatures) sigSet.add(s);
      findings.push(...subReport.findings);
    } else if (lower.endsWith('.wasm')) {
      const subReport = attackWasm(entry.data, entryLabel, entryLabel, options);
      metrics.constantsFolded += subReport.metrics.constantsFolded;
      metrics.stringsDecrypted += subReport.metrics.stringsDecrypted;
      metrics.keysResolved += subReport.metrics.keysResolved;
      metrics.mbaCollapsed += subReport.metrics.mbaCollapsed;
      metrics.opaquePredicatesDefeated += subReport.metrics.opaquePredicatesDefeated;
      metrics.secretsLeaked += subReport.metrics.secretsLeaked;
      for (const s of subReport.metrics.cryptoSignatures) sigSet.add(s);
      findings.push(...subReport.findings);
    } else if (lower.endsWith('.map')) {
      findings.push({
        id: `ARCHIVE_MAP_${entry.name}`,
        code: 'ARCHIVED_SOURCE_MAP_EXPOSED',
        severity: 'CRITICAL',
        category: 'sourcemap',
        file: entryLabel,
        title: `Source Map Packaged Inside ${path.basename(relPath)}`,
        vector: `Unpacked archive contains plaintext source map \`${entry.name}\`.`,
        remediation: 'Strip `.map` files before packaging `.asar` or mobile bundles.'
      });
    } else if (lower.endsWith('.dex') && entry.data.length >= 4 && Buffer.from(entry.data.subarray(0, 4)).toString('ascii').startsWith('dex')) {
      dexFound = true;
      const runs = Buffer.from(entry.data).toString('latin1').match(/[ -~]{6,}/g) ?? [];
      const joined = runs.join('\n');
      const scan = scanForLeaks(joined, entryLabel, { stage: 'binary' });
      const aiCrypto = scanCryptoAndClientTrust(joined, entryLabel);
      findings.push(...scan.findings, ...aiCrypto.findings);
      metrics.secretsLeaked += scan.secretsCount + aiCrypto.newSecretsCount;
      for (const s of aiCrypto.cryptoSignatures) sigSet.add(s);
    } else if (lower.endsWith('.class')) {
      const cpStrings = extractClassConstantStrings(entry.data);
      if (cpStrings.length > 0) {
        const joined = cpStrings.join('\n');
        const scan = scanForLeaks(joined, entryLabel, { stage: 'binary' });
        findings.push(...scan.findings);
        metrics.secretsLeaked += scan.secretsCount;
      }
    } else if (/\.(?:json|xml|properties|env|plist|py|txt|plist|conf)$/i.test(lower)) {
      const text = Buffer.from(entry.data).toString('utf-8');
      const scan = scanForLeaks(text, entryLabel, { stage: 'binary' });
      const aiCrypto = scanCryptoAndClientTrust(text, entryLabel);
      findings.push(...scan.findings, ...aiCrypto.findings);
      metrics.secretsLeaked += scan.secretsCount + aiCrypto.newSecretsCount;
      for (const s of aiCrypto.cryptoSignatures) sigSet.add(s);
      if (lower.endsWith('androidmanifest.xml') && /debuggable/i.test(text)) {
        findings.push({
          id: 'APK_DEBUGGABLE_FLAG',
          code: 'ANDROID_MANIFEST_DEBUGGABLE',
          severity: 'HIGH',
          category: 'archive-exposure',
          file: entryLabel,
          title: 'AndroidManifest References `debuggable` Marker',
          vector: 'Inspected packaged AndroidManifest.xml inside APK.',
          remediation: 'Ensure `android:debuggable="false"` in release builds.'
        });
      }
    }
  }

  metrics.cryptoSignatures = Array.from(sigSet);

  if (ext === '.asar' && jsEntries.length > 0 && metrics.secretsLeaked === 0 && metrics.keysResolved === 0) {
    // Flag readable unhardened JS inside Electron ASAR if plaintext checks weren't already flagged
    if (!findings.some(f => f.category === 'archive-exposure' || f.code === 'UNPROTECTED_PLAINTEXT_LOGIC')) {
      findings.push({
        id: 'ASAR_READABLE_JS',
        code: 'UNSEALED_ELECTRON_ASAR',
        severity: 'HIGH',
        category: 'archive-exposure',
        file: relPath,
        title: `Electron ASAR Unpacked (${jsEntries.length} JS file(s) readable via header offset parse)`,
        vector: 'Parsed Chromium Pickle ASAR header directly and audited embedded `.js` modules.',
        remediation: 'Harden embedded main/renderer JS and seal Electron ASAR integrity.'
      });
    }
  } else if ((ext === '.apk' || ext === '.ipa') && dexFound) {
    findings.push({
      id: 'MOBILE_DEX_EXPOSED',
      code: 'MOBILE_ARCHIVE_BYTECODE_EXTRACTED',
      severity: 'MEDIUM',
      category: 'binary-exposure',
      file: relPath,
      title: `Unpacked ${entries.length} Mobile Bundle Entries & Extracted Dalvik (\`.dex\`) Strings`,
      vector: 'ZIP Central Directory extraction + Dalvik string table scan.',
      remediation: 'Pair build-time hardening with R8/ProGuard and strip sensitive literals from `.dex`.'
    });
  }

  const scored = scoreFileReport('archive', metrics, findings);
  return {
    filePath,
    relPath,
    targetType: 'archive',
    bytes: buffer.length,
    score: scored.score,
    verdict: scored.verdict,
    estimatedBreakTime: scored.estimatedBreakTime,
    durationMs: Date.now() - t0,
    metrics,
    findings
  };
}
