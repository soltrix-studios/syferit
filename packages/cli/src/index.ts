// [Protected by Soltrix Studios | Syferit Code Defense Engine | https://syferit.soltrixstudios.com]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import {
  protect,
  getLicenseStatus,
  verifyLicenseKey,
  hasEntitlement,
  requireEntitlement,
  resolveLicenseKey,
  SyferitLicenseError,
  type SyferitOptions,
  type SyferitTier,
  type SyferitEntitlement,
  type SyferitLicensePayload,
  type SyferitLicenseVerificationResult,
  type SyferitLicenseFailureReason,
  type SyferitLicenseErrorCode
} from '@syferit/core';
import { protectWasm } from '@syferit/wasm';
import { protectLlvmIr, protectNativeSource } from '@syferit/llvm';
import { protectPython } from '@syferit/python';

export {
  getLicenseStatus,
  verifyLicenseKey,
  hasEntitlement,
  requireEntitlement,
  resolveLicenseKey,
  SyferitLicenseError,
  type SyferitTier,
  type SyferitEntitlement,
  type SyferitLicensePayload,
  type SyferitLicenseVerificationResult,
  type SyferitLicenseFailureReason,
  type SyferitLicenseErrorCode
};


export interface CliProtectOptions extends SyferitOptions {
  out?: string;
  recursive?: boolean;
  quiet?: boolean;
  exclude?: string[];
  dryRun?: boolean;
  cache?: boolean;
  cacheDir?: string;
  parallel?: boolean;
}

export interface SyferitConfigFile {
  target?: string;
  out?: string;
  preset?: SyferitOptions['preset'];
  domainProfile?: SyferitOptions['domainProfile'];
  seed?: SyferitOptions['seed'];
  stealth?: boolean;
  watermark?: string;
  exclude?: string[];
  quiet?: boolean;
  cache?: boolean;
}

export const DEFAULT_IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.syferit-cache',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'bin',
  'obj',
  'target',
  '.gradle',
  '.dart_tool',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  '.vscode',
  'coverage'
]);

export function loadSyferitConfig(cwd = process.cwd()): SyferitConfigFile | null {
  const cfgPath = path.join(cwd, 'syferit.config.json');
  if (!fs.existsSync(cfgPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    if (raw && typeof raw === 'object') {
      return raw as SyferitConfigFile;
    }
    return null;
  } catch {
    return null;
  }
}

function matchesExcludePattern(relPath: string, patterns?: string[]): boolean {
  if (!patterns || patterns.length === 0) return false;
  const normalized = relPath.replace(/\\/g, '/');
  const base = path.posix.basename(normalized);
  for (const rawPattern of patterns) {
    const pattern = rawPattern.trim().replace(/\\/g, '/');
    if (!pattern) continue;
    if (pattern.includes('*') || pattern.includes('?')) {
      const escaped = pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.');
      const regex = new RegExp(`^${escaped}$`, 'i');
      if (regex.test(normalized) || regex.test(base)) return true;
    } else if (
      normalized === pattern ||
      normalized.startsWith(`${pattern.replace(/\/+$/, '')}/`) ||
      normalized.includes(`/${pattern.replace(/^\/+|\/+$/g, '')}/`) ||
      normalized.includes(pattern) ||
      base === pattern
    ) {
      return true;
    }
  }
  return false;
}

export function isSkippedNextBuildPath(candidatePath: string, isDirectory: boolean): boolean {
  const normFull = candidatePath.replace(/\\/g, '/');
  const match = normFull.match(/(?:^|\/)\.next\/(.+)$/);
  if (!match) {
    return false;
  }
  const innerRel = match[1]!;

  if (isDirectory) {
    return /^(cache|server|types|diagnostics|trace|static\/development)(\/|$)/i.test(innerRel);
  }

  if (innerRel.endsWith('.wasm')) {
    return false;
  }

  const isFirstPartyClientChunk =
    /^static\/chunks\/app\//i.test(innerRel) ||
    (/^static\/chunks\/pages\//i.test(innerRel) &&
      !/^static\/chunks\/pages\/(_app|_document|_error)[.-]/i.test(innerRel));

  return !isFirstPartyClientChunk;
}

export const SYFERIT_TERMINAL_ARTWORK = `
   ▄████████ ▄██   ▄      ▄████████    ▄████████    ▄████████  ▄█      ███     
  ███    ███ ███   ██▄   ███    ███   ███    ███   ███    ███ ███  ▀█████████▄ 
  ███    █▀  ███▄▄▄███   ███    █▀    ███    █▀    ███    ███ ███▌    ▀███▀▀██ 
  ███        ▀▀▀▀▀▀███  ▄███▄▄▄      ▄███▄▄▄      ▄███▄▄▄▄██▀ ███▌     ███   ▀ 
▀███████████ ▄██   ███ ▀▀███▀▀▀     ▀▀███▀▀▀     ▀▀███▀▀▀▀▀   ███▌     ███     
         ███ ███   ███   ███          ███    █▄  ▀███████████ ███      ███     
   ▄█    ███ ███   ███   ███          ███    ███   ███    ███ ███      ███     
 ▄████████▀   ▀█████▀    ███          ██████████   ███    ███ █▀      ▄████▀   
`;

export function printSyferitBanner(options?: SyferitOptions): void {
  const rawPreset = options?.preset ?? 'max';
  const preset = (rawPreset === 'standard' ? 'standard' : 'max').padEnd(16, ' ');
  const profile = (options?.domainProfile ?? 'auto').padEnd(10, ' ');
  console.log(SYFERIT_TERMINAL_ARTWORK);
  console.log('  ╔═══════════════════════════════════════════════════════════════════════════╗');
  console.log('  ║  SYFERIT v2.2.0 - Symbolic Feistel & Residue Integrity Transformer        ║');
  console.log('  ║  "Don\'t Just Ship it. Syferit."  │  Soltrix Studios Code Defense Engine   ║');
  console.log('  ╠═══════════════════════════════════════════════════════════════════════════╣');
  console.log(`  ║  ▸ Preset  : ${preset}    │  ▸ Profile : ${profile}                ║`);
  console.log('  ║  ▸ Engine  : WASM Double-Vault   │  ▸ Mode    : Production Hardening      ║');
  console.log('  ╚═══════════════════════════════════════════════════════════════════════════╝\n');
}

function getTargetLabel(filePath: string): string {
  if (filePath.endsWith('.wasm')) return 'WASM  ';
  if (filePath.endsWith('.ll')) return 'LLVM  ';
  if (filePath.endsWith('.rs')) return 'Rust  ';
  if (filePath.endsWith('.cs')) return 'C#    ';
  if (filePath.endsWith('.kt')) return 'Kotlin';
  if (filePath.endsWith('.java')) return 'Java  ';
  if (filePath.endsWith('.swift')) return 'Swift ';
  if (filePath.endsWith('.dart')) return 'Dart  ';
  if (/\.(c|cpp|cc|cxx|m|mm)$/i.test(filePath)) return 'C/C++ ';
  if (filePath.endsWith('.py')) return 'Python';
  return 'JS/TS ';
}

function computeFileCacheKey(filePath: string, rawBytes: Uint8Array, options?: CliProtectOptions): string {
  const h = crypto.createHash('sha256');
  h.update('syferit-v2.2.0|');
  h.update(path.extname(filePath).toLowerCase());
  h.update('|');
  h.update(
    JSON.stringify({
      preset: options?.preset === 'standard' ? 'standard' : 'max',
      domainProfile: options?.domainProfile ?? 'saas',
      seed: options?.seed ?? null,
      stealth: options?.stealth ?? false,
      watermark: options?.watermark ?? null,
      controlFlowFlattening: options?.controlFlowFlattening ?? true,
      dynamicDispatch: options?.dynamicDispatch ?? true,
      sealing: options?.sealing ?? null
    })
  );
  h.update('|');
  h.update(rawBytes);
  return h.digest('hex');
}

export function protectFile(
  filePath: string,
  outPath?: string,
  options?: CliProtectOptions
): { transformed: boolean; cached?: boolean } {
  if (options?.dryRun) {
    return { transformed: false };
  }

  const destination = outPath || filePath;
  const destDir = path.dirname(destination);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  const useCache = Boolean(options?.cache);
  let cacheDataPath = '';
  let cacheMetaPath = '';
  if (useCache) {
    const rawBuf = fs.readFileSync(filePath);
    const key = computeFileCacheKey(filePath, rawBuf, options);
    const cacheDir = options?.cacheDir || path.join(path.dirname(filePath), '.syferit-cache');
    cacheDataPath = path.join(cacheDir, `${key}.bin`);
    cacheMetaPath = path.join(cacheDir, `${key}.meta.json`);
    if (fs.existsSync(cacheDataPath) && fs.existsSync(cacheMetaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(cacheMetaPath, 'utf-8')) as { transformed: boolean };
        const cachedBytes = fs.readFileSync(cacheDataPath);
        fs.writeFileSync(destination, cachedBytes);
        return { transformed: Boolean(meta.transformed), cached: true };
      } catch {
      }
    }
  }

  const isWasm = filePath.endsWith('.wasm');
  const isLlvmIr = filePath.endsWith('.ll');
  const isRust = filePath.endsWith('.rs');
  const isCSharp = filePath.endsWith('.cs');
  const isKotlin = filePath.endsWith('.kt');
  const isJava = filePath.endsWith('.java');
  const isSwift = filePath.endsWith('.swift');
  const isDart = filePath.endsWith('.dart');
  const isCCpp = /\.(c|cpp|cc|cxx|m|mm)$/i.test(filePath);
  const isPython = filePath.endsWith('.py');

  let outBytes: Buffer | string;
  let transformed = false;

  if (isWasm) {
    const wasmBytes = fs.readFileSync(filePath);
    const result = protectWasm(new Uint8Array(wasmBytes), {
      seed: options?.seed,
      domainProfile: options?.domainProfile,
      stealth: options?.stealth,
      licenseKey: options?.licenseKey
    });
    outBytes = Buffer.from(result.binary);
    transformed = result.sectionsProtected > 0;
  } else if (isLlvmIr) {
    const irCode = fs.readFileSync(filePath, 'utf-8');
    const result = protectLlvmIr(irCode, options);
    outBytes = result.code;
    transformed = result.transformedCount > 0;
  } else if (isRust || isCSharp || isKotlin || isJava || isSwift || isDart || isCCpp) {
    const srcCode = fs.readFileSync(filePath, 'utf-8');
    const targetLanguage = isRust
      ? 'rust'
      : isCSharp
        ? 'csharp'
        : isKotlin
          ? 'kotlin'
          : isJava
            ? 'java'
            : isSwift
              ? 'swift'
              : isDart
                ? 'dart'
                : 'cpp';
    const result = protectNativeSource(srcCode, {
      ...options,
      targetLanguage
    });
    outBytes = result.code;
    transformed = result.transformedCount > 0;
  } else if (isPython) {
    const pyCode = fs.readFileSync(filePath, 'utf-8');
    const result = protectPython(pyCode, options);
    outBytes = result.code;
    transformed = result.transformedCount > 0;
  } else {
    const code = fs.readFileSync(filePath, 'utf-8');
    const result = protect(code, options);
    outBytes = result.code;
    transformed = result.transformedCount > 0;
  }

  if (typeof outBytes === 'string') {
    fs.writeFileSync(destination, outBytes, 'utf-8');
  } else {
    fs.writeFileSync(destination, outBytes);
  }

  if (useCache && cacheDataPath && cacheMetaPath) {
    try {
      fs.mkdirSync(path.dirname(cacheDataPath), { recursive: true });
      if (typeof outBytes === 'string') {
        fs.writeFileSync(cacheDataPath, outBytes, 'utf-8');
      } else {
        fs.writeFileSync(cacheDataPath, outBytes);
      }
      fs.writeFileSync(cacheMetaPath, JSON.stringify({ transformed }), 'utf-8');
    } catch {
    }
  }

  return { transformed, cached: false };
}

function collectDirectoryFiles(
  dirPath: string,
  outDir?: string,
  options?: CliProtectOptions
): string[] {
  const candidateFiles: string[] = [];
  const resolvedOutDir = outDir ? path.resolve(outDir) : null;

  function collect(currentDir: string) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (DEFAULT_IGNORED_DIRS.has(entry.name)) continue;
        if (isSkippedNextBuildPath(fullPath, true)) continue;
        if (resolvedOutDir && path.resolve(fullPath).toLowerCase() === resolvedOutDir.toLowerCase()) {
          continue;
        }
        const relDir = path.relative(dirPath, fullPath);
        if (matchesExcludePattern(relDir, options?.exclude)) continue;
        collect(fullPath);
      } else if (
        entry.isFile() &&
        (/\.[cm]?[jt]sx?$/.test(entry.name) ||
         entry.name.endsWith('.wasm') ||
         entry.name.endsWith('.ll') ||
         entry.name.endsWith('.py') ||
         /\.(c|cpp|cc|cxx|m|mm|rs|cs|kt|java|swift|dart)$/i.test(entry.name))
      ) {
        if (isSkippedNextBuildPath(fullPath, false)) continue;
        const relFile = path.relative(dirPath, fullPath);
        if (matchesExcludePattern(relFile, options?.exclude)) continue;
        candidateFiles.push(fullPath);
      }
    }
  }

  collect(dirPath);
  return candidateFiles;
}

export function protectDirectory(
  dirPath: string,
  outDir?: string,
  options?: CliProtectOptions,
  onProgress?: (info: { index: number; total: number; relPath: string; targetLabel: string; transformed: boolean; durationMs: number; cached?: boolean }) => void
): { filesProcessed: number; filesTransformed: number; cacheHits?: number } {
  const candidateFiles = collectDirectoryFiles(dirPath, outDir, options);
  const dryRun = Boolean(options?.dryRun);
  const effectiveOpts: CliProtectOptions | undefined = options?.cache
    ? { ...options, cacheDir: options.cacheDir || path.join(dirPath, '.syferit-cache') }
    : options;

  let filesProcessed = 0;
  let filesTransformed = 0;
  let cacheHits = 0;
  const total = candidateFiles.length;

  for (const fullPath of candidateFiles) {
    filesProcessed++;
    const relPath = path.relative(dirPath, fullPath);
    const destination = outDir ? path.join(outDir, relPath) : fullPath;
    if (dryRun) {
      if (onProgress) {
        onProgress({
          index: filesProcessed,
          total,
          relPath,
          targetLabel: getTargetLabel(fullPath),
          transformed: false,
          durationMs: 0
        });
      }
      continue;
    }
    const t0 = Date.now();
    const res = protectFile(fullPath, destination, effectiveOpts);
    const durationMs = Date.now() - t0;
    if (res.transformed) {
      filesTransformed++;
    }
    if (res.cached) {
      cacheHits++;
    }
    if (onProgress) {
      onProgress({
        index: filesProcessed,
        total,
        relPath,
        targetLabel: getTargetLabel(fullPath),
        transformed: res.transformed,
        durationMs,
        cached: res.cached
      });
    }
  }

  return { filesProcessed, filesTransformed, cacheHits };
}

export async function protectDirectoryParallel(
  dirPath: string,
  outDir?: string,
  options?: CliProtectOptions
): Promise<{ filesProcessed: number; filesTransformed: number; cacheHits: number; workersUsed: number }> {
  const candidateFiles = collectDirectoryFiles(dirPath, outDir, options);
  if (options?.dryRun || candidateFiles.length < 4 || !isMainThread) {
    const res = protectDirectory(dirPath, outDir, options);
    return {
      filesProcessed: res.filesProcessed,
      filesTransformed: res.filesTransformed,
      cacheHits: res.cacheHits ?? 0,
      workersUsed: 1
    };
  }

  const currentModulePath = fileURLToPath(import.meta.url);
  if (!currentModulePath.endsWith('.js')) {
    const res = protectDirectory(dirPath, outDir, options);
    return {
      filesProcessed: res.filesProcessed,
      filesTransformed: res.filesTransformed,
      cacheHits: res.cacheHits ?? 0,
      workersUsed: 1
    };
  }

  const effectiveOpts: CliProtectOptions = options?.cache
    ? { ...options, cacheDir: options.cacheDir || path.join(dirPath, '.syferit-cache') }
    : (options ?? {});
  const workerCount = Math.min(4, Math.max(2, os.cpus().length - 1), candidateFiles.length);
  const buckets: Array<Array<{ src: string; dest: string }>> = Array.from({ length: workerCount }, () => []);
  candidateFiles.forEach((fullPath, idx) => {
    const relPath = path.relative(dirPath, fullPath);
    const dest = outDir ? path.join(outDir, relPath) : fullPath;
    buckets[idx % workerCount]!.push({ src: fullPath, dest });
  });

  const workerResults = await Promise.all(
    buckets.map(
      tasks =>
        new Promise<{ filesProcessed: number; filesTransformed: number; cacheHits: number }>((resolve, reject) => {
          const w = new Worker(currentModulePath, {
            workerData: { syferitWorker: true, tasks, options: effectiveOpts }
          });
          w.once('message', msg => resolve(msg));
          w.once('error', reject);
        })
    )
  );

  let filesProcessed = 0;
  let filesTransformed = 0;
  let cacheHits = 0;
  for (const r of workerResults) {
    filesProcessed += r.filesProcessed;
    filesTransformed += r.filesTransformed;
    cacheHits += r.cacheHits;
  }
  return { filesProcessed, filesTransformed, cacheHits, workersUsed: workerCount };
}

if (!isMainThread && (workerData as any)?.syferitWorker === true && parentPort) {
  const { tasks, options } = workerData as {
    tasks: Array<{ src: string; dest: string }>;
    options: CliProtectOptions;
  };
  let filesProcessed = 0;
  let filesTransformed = 0;
  let cacheHits = 0;
  for (const task of tasks) {
    filesProcessed++;
    const res = protectFile(task.src, task.dest, options);
    if (res.transformed) filesTransformed++;
    if (res.cached) cacheHits++;
  }
  parentPort.postMessage({ filesProcessed, filesTransformed, cacheHits });
}

export * from './audit/index.js';
