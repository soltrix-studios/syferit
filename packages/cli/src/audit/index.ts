import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_IGNORED_DIRS } from '../index.js';
import { attackJavaScript } from './attacks/jsAttacker.js';
import { attackWasm } from './attacks/wasmAttacker.js';
import { attackCompiledBinary, attackPolyglotSource, attackPythonBytecode } from './attacks/polyglotAttacker.js';
import { attackArchive } from './attacks/archiveAttacker.js';
import { initTreeSitter, extToPolyglotLang, type PolyglotLang } from './treesitter/polyglotAst.js';
import { estimateBreakTime, getVerdict } from './scoring.js';
import type {
  AuditFinding,
  AuditOptions,
  AuditSummaryReport,
  AuditTotals,
  FileAuditReport
} from './types.js';

export * from './types.js';
export { formatAuditReport } from './reporter.js';
export { scoreFileReport, getVerdict, estimateBreakTime } from './scoring.js';
export { redactSecret, shannonEntropy, scanForLeaks } from './detectors/secretScanner.js';
export { scanCryptoAndClientTrust } from './detectors/aiAndCryptoScanner.js';
export { initTreeSitter, isTreeSitterReady, type PolyglotLang } from './treesitter/polyglotAst.js';

const JS_EXTS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx']);
const POLYGLOT_SOURCE_EXTS = new Set(['.py', '.c', '.cpp', '.cc', '.cxx', '.m', '.mm', '.rs', '.cs', '.kt', '.java', '.swift', '.dart', '.ll']);
const BINARY_EXTS = new Set(['.dll', '.exe', '.so', '.dylib', '.class', '.dex']);
const DIR_ARCHIVE_EXTS = new Set(['.asar', '.apk', '.jar', '.ipa']);
const SINGLE_FILE_ARCHIVE_EXTS = new Set(['.asar', '.apk', '.jar', '.ipa', '.zip']);

function matchesExclude(relPath: string, patterns?: string[]): boolean {
  if (!patterns || patterns.length === 0) return false;
  const norm = relPath.replace(/\\/g, '/');
  const base = path.posix.basename(norm);
  for (const raw of patterns) {
    const pat = raw.trim().replace(/\\/g, '/');
    if (!pat) continue;
    if (pat.includes('*') || pat.includes('?')) {
      const escaped = pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
      const re = new RegExp(`^${escaped}$`, 'i');
      if (re.test(norm) || re.test(base)) return true;
    } else if (norm === pat || norm.includes(pat) || base === pat) {
      return true;
    }
  }
  return false;
}

function isSupportedAuditFile(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower.endsWith('.d.ts') || lower.endsWith('.d.mts') || lower.endsWith('.d.cts')) return false;
  if (lower.endsWith('.wasm') || lower.endsWith('.pyc') || lower.endsWith('.map')) return true;
  const ext = path.extname(lower);
  return JS_EXTS.has(ext) || POLYGLOT_SOURCE_EXTS.has(ext) || BINARY_EXTS.has(ext) || DIR_ARCHIVE_EXTS.has(ext);
}

function attackSourceMap(content: string, filePath: string, relPath: string): FileAuditReport {
  const t0 = Date.now();
  const hasSourcesContent = /"sourcesContent"\s*:/.test(content);
  const finding: AuditFinding = {
    id: 'EXPOSED_SOURCE_MAP',
    code: 'EXPOSED_SOURCE_MAP_FILE',
    severity: 'CRITICAL',
    category: 'sourcemap',
    file: relPath,
    title: hasSourcesContent
      ? 'Full Original Source Code Embedded in Public `.map` File (`sourcesContent`)'
      : 'Source Map File Present in Distributable Build',
    vector: 'Direct JSON parse recovers original TypeScript/JavaScript symbols, filenames, and comments.',
    remediation: 'Delete public `.map` files from distribution directories; use encrypted offline crash maps instead.'
  };
  return {
    filePath,
    relPath,
    targetType: 'sourcemap',
    bytes: Buffer.byteLength(content, 'utf-8'),
    score: hasSourcesContent ? 0 : 15,
    verdict: 'CRACKED',
    estimatedBreakTime: '< 1 min (direct source recovery)',
    durationMs: Date.now() - t0,
    metrics: {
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
    },
    findings: [finding]
  };
}

export function auditFile(
  filePath: string,
  options: AuditOptions = {},
  baseDir?: string
): FileAuditReport {
  const absPath = path.resolve(filePath);
  const relPath = baseDir ? path.relative(baseDir, absPath).replace(/\\/g, '/') : path.basename(absPath);
  const lower = absPath.toLowerCase();
  const ext = path.extname(lower);

  if (lower.endsWith('.map')) {
    return attackSourceMap(fs.readFileSync(absPath, 'utf-8'), absPath, relPath);
  }
  if (lower.endsWith('.wasm')) {
    const buf = new Uint8Array(fs.readFileSync(absPath));
    return attackWasm(buf, absPath, relPath, options);
  }
  if (lower.endsWith('.pyc')) {
    const buf = new Uint8Array(fs.readFileSync(absPath));
    return attackPythonBytecode(buf, absPath, relPath, options);
  }
  if (SINGLE_FILE_ARCHIVE_EXTS.has(ext)) {
    const buf = new Uint8Array(fs.readFileSync(absPath));
    return attackArchive(buf, absPath, relPath, ext, options);
  }
  if (BINARY_EXTS.has(ext)) {
    const buf = new Uint8Array(fs.readFileSync(absPath));
    return attackCompiledBinary(buf, absPath, relPath, ext, options);
  }
  if (POLYGLOT_SOURCE_EXTS.has(ext)) {
    const src = fs.readFileSync(absPath, 'utf-8');
    return attackPolyglotSource(src, absPath, relPath, ext, options);
  }

  const jsCode = fs.readFileSync(absPath, 'utf-8');
  return attackJavaScript(jsCode, absPath, relPath, options);
}

function aggregateSummary(
  target: string,
  files: FileAuditReport[],
  durationMs: number
): AuditSummaryReport {
  const totals: AuditTotals = {
    filesScanned: files.length,
    crackedCount: 0,
    weakCount: 0,
    moderateCount: 0,
    hardenedCount: 0,
    criticalFindings: 0,
    highFindings: 0,
    mediumFindings: 0,
    lowFindings: 0,
    constantsFolded: 0,
    stringsDecrypted: 0,
    keysResolved: 0,
    mbaCollapsed: 0,
    opaquePredicatesDefeated: 0,
    deadBranchesPruned: 0,
    proxiesInlined: 0,
    cffUnflattened: 0,
    packersUnpacked: 0,
    deadHelpersRemoved: 0,
    cryptoSignatures: 0,
    secretsLeaked: 0,
    patchableGates: 0
  };

  const allFindings: AuditFinding[] = [];
  const allCrypto = new Set<string>();
  let weightedScoreSum = 0;
  let weightSum = 0;

  for (const f of files) {
    if (f.verdict === 'CRACKED') totals.crackedCount++;
    else if (f.verdict === 'WEAK') totals.weakCount++;
    else if (f.verdict === 'MODERATE') totals.moderateCount++;
    else totals.hardenedCount++;

    totals.constantsFolded += f.metrics.constantsFolded;
    totals.stringsDecrypted += f.metrics.stringsDecrypted;
    totals.keysResolved += f.metrics.keysResolved;
    totals.mbaCollapsed += f.metrics.mbaCollapsed;
    totals.opaquePredicatesDefeated += f.metrics.opaquePredicatesDefeated;
    totals.deadBranchesPruned += f.metrics.deadBranchesPruned;
    totals.proxiesInlined += f.metrics.proxiesInlined;
    totals.cffUnflattened += f.metrics.cffUnflattened;
    totals.packersUnpacked += f.metrics.packersUnpacked;
    totals.deadHelpersRemoved += f.metrics.deadHelpersRemoved;
    totals.secretsLeaked += f.metrics.secretsLeaked;
    totals.patchableGates += f.metrics.patchableGates;
    for (const sig of f.metrics.cryptoSignatures) allCrypto.add(sig);

    for (const finding of f.findings) {
      allFindings.push(finding);
      if (finding.severity === 'CRITICAL') totals.criticalFindings++;
      else if (finding.severity === 'HIGH') totals.highFindings++;
      else if (finding.severity === 'MEDIUM') totals.mediumFindings++;
      else if (finding.severity === 'LOW') totals.lowFindings++;
    }

    const w = Math.max(1, Math.min(4, Math.log10(Math.max(100, f.bytes))));
    weightedScoreSum += f.score * w;
    weightSum += w;
  }

  totals.cryptoSignatures = allCrypto.size;

  let overallScore = files.length === 0 ? 100 : Math.round(weightedScoreSum / weightSum);
  if (totals.secretsLeaked > 0) {
    overallScore = Math.min(overallScore, 25);
  } else if (files.some(f => f.verdict === 'CRACKED')) {
    const minScore = Math.min(...files.map(f => f.score));
    overallScore = Math.min(overallScore, Math.max(minScore, 34));
  }

  const overallVerdict = getVerdict(overallScore);
  return {
    target,
    generatedAt: new Date().toISOString(),
    durationMs,
    overallScore,
    overallVerdict,
    estimatedBreakTime: estimateBreakTime(overallScore),
    totals,
    files,
    findings: allFindings
  };
}

export function auditDirectory(dirPath: string, options: AuditOptions = {}): AuditSummaryReport {
  const t0 = Date.now();
  const absDir = path.resolve(dirPath);
  const candidates: string[] = [];

  function walk(current: string) {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      const rel = path.relative(absDir, fullPath).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        if (DEFAULT_IGNORED_DIRS.has(entry.name)) continue;
        if (matchesExclude(rel, options.exclude)) continue;
        walk(fullPath);
      } else if (entry.isFile() && isSupportedAuditFile(entry.name)) {
        if (matchesExclude(rel, options.exclude)) continue;
        candidates.push(fullPath);
      }
    }
  }

  walk(absDir);
  candidates.sort();

  const reports = candidates.map(c => auditFile(c, options, absDir));
  const summary = aggregateSummary(absDir, reports, Date.now() - t0);

  if (typeof options.jsonOut === 'string') {
    const jsonPath = path.resolve(options.jsonOut);
    fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
    fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2) + '\n', 'utf-8');
  }

  return summary;
}

export function auditTarget(targetPath: string, options: AuditOptions = {}): AuditSummaryReport {
  const t0 = Date.now();
  const abs = path.resolve(targetPath);
  const stat = fs.statSync(abs);
  if (stat.isDirectory()) {
    return auditDirectory(abs, options);
  }
  const single = auditFile(abs, options);
  const summary = aggregateSummary(abs, [single], Date.now() - t0);
  if (typeof options.jsonOut === 'string') {
    const jsonPath = path.resolve(options.jsonOut);
    fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
    fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2) + '\n', 'utf-8');
  }
  return summary;
}

export function detectPolyglotLangsInTarget(targetPath: string, exclude?: string[]): PolyglotLang[] {
  const langs = new Set<PolyglotLang>();
  const abs = path.resolve(targetPath);
  if (!fs.existsSync(abs)) return [];
  const stat = fs.statSync(abs);
  if (stat.isFile()) {
    const l = extToPolyglotLang(path.extname(abs));
    if (l) langs.add(l);
    return Array.from(langs);
  }
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      const rel = path.relative(abs, fullPath).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        if (DEFAULT_IGNORED_DIRS.has(entry.name)) continue;
        if (matchesExclude(rel, exclude)) continue;
        walk(fullPath);
      } else if (entry.isFile()) {
        if (matchesExclude(rel, exclude)) continue;
        const l = extToPolyglotLang(path.extname(entry.name));
        if (l) langs.add(l);
      }
    }
  };
  walk(abs);
  return Array.from(langs);
}

export async function auditFileAsync(
  filePath: string,
  options: AuditOptions = {},
  baseDir?: string
): Promise<FileAuditReport> {
  const needed = detectPolyglotLangsInTarget(filePath, options.exclude);
  if (needed.length > 0) await initTreeSitter(needed);
  return auditFile(filePath, options, baseDir);
}

export async function auditTargetAsync(
  targetPath: string,
  options: AuditOptions = {}
): Promise<AuditSummaryReport> {
  const needed = detectPolyglotLangsInTarget(targetPath, options.exclude);
  if (needed.length > 0) await initTreeSitter(needed);
  return auditTarget(targetPath, options);
}
