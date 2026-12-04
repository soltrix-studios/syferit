#!/usr/bin/env node
// [Protected by Soltrix Studios | Syferit Code Defense Engine | https://syferit.soltrixstudios.com]
import { Command } from 'commander';
import fs from 'node:fs';
import path from 'node:path';
import {
  protectFile,
  protectDirectory,
  printSyferitBanner,
  loadSyferitConfig,
  auditTarget,
  detectPolyglotLangsInTarget,
  formatAuditReport,
  initTreeSitter,
  getLicenseStatus,
  verifyLicenseKey,
  resolveLicenseKey,
  SyferitLicenseError
} from './index.js';
import { notifyIfUpdateAvailable, runUpgrade, cleanupOldBinaryOnWindows, SYFERIT_VERSION } from './updater.js';
import { runSetup, handleNoArgsInteractiveLaunch } from './setup.js';

cleanupOldBinaryOnWindows();

const PRESET_VALUES = new Set(['max', 'standard', 'hardened', 'maximum', 'v2-quantum-rns']);

const program = new Command();

program
  .name('syferit')
  .description('Syferit v2.2: RNS-ARX Entanglement & Symbolic Feistel Code Defense Engine by Soltrix Studios')
  .version(SYFERIT_VERSION);

program
  .command('protect [target]')
  .description('Apply AST logic entanglement, RNS-ARX point functions, and semantic protection to a file or directory')
  .option('-t, --target <path>', 'Path to file or directory to protect')
  .option('-o, --out <path>', 'Destination output path (defaults to in-place overwrite)')
  .option('--output <path>', 'Alias for -o, --out')
  .option('--preset <preset>', 'Protection level: max (default) or standard (legacy aliases: hardened, maximum, v2-quantum-rns)')
  .option('-p, --profile <profile>', 'Optional legacy domain profile alias (saas, fintech, security, gaming; no longer required in v2.2)')
  .option('-d, --domain <domain>', 'Alias for -p, --profile')
  .option('-s, --seed <seed>', 'Deterministic build seed for reproducible polymorphism')
  .option('-e, --exclude <patterns...>', 'Exclude file or folder patterns from protection (e.g. -e vendor "*.min.js")')
  .option('--no-cache', 'Disable .syferit-cache content-addressed build cache')
  .option('--stealth', 'Remove the default Soltrix/Syferit attribution watermark completely (anonymous output)')
  .option('-w, --watermark <text>', 'Embed a custom tamper-proof copyright/compliance watermark into the runtime math (replaces default Soltrix/Syferit attribution)')
  .option('--dry-run', 'Preview which files would be protected without modifying any files')
  .option('-q, --quiet', 'Suppress ASCII banner and per-file progress output')
  .action((targetArg, options) => {
    const fileConfig = loadSyferitConfig();
    const rawTarget = targetArg || options.target || fileConfig?.target;
    if (!rawTarget) {
      console.error('Error: Please specify a target file or directory to protect (e.g. `syferit protect ./dist` or `syferit protect -t ./dist`)');
      process.exit(1);
    }

    const resolvedPath = path.resolve(process.cwd(), rawTarget);
    if (!fs.existsSync(resolvedPath)) {
      console.error(`Error: Target path does not exist: ${resolvedPath}`);
      process.exit(1);
    }

    let presetVal = options.preset ?? fileConfig?.preset ?? 'max';
    let domainVal = options.domain ?? options.profile ?? fileConfig?.domainProfile ?? 'saas';

    if (PRESET_VALUES.has(domainVal) && !options.preset && presetVal === 'max') {
      presetVal = domainVal;
      domainVal = fileConfig?.domainProfile ?? 'saas';
    }

    const dryRun = Boolean(options.dryRun);
    const excludeVal = options.exclude ?? fileConfig?.exclude;
    const seedVal = options.seed ?? fileConfig?.seed;
    const stat = fs.statSync(resolvedPath);
    const cacheEnabled = options.cache !== false && fileConfig?.cache !== false;
    const syferitOpts = {
      seed: seedVal,
      domainProfile: domainVal as any,
      preset: presetVal as any,
      mode: 'production' as const,
      exclude: excludeVal,
      dryRun,
      cache: stat.isDirectory() ? cacheEnabled : Boolean(options.cache === true && options.out),
      stealth: Boolean(options.stealth ?? fileConfig?.stealth),
      watermark: (options.watermark ?? fileConfig?.watermark) as string | undefined
    };

    const quiet = Boolean(options.quiet ?? fileConfig?.quiet);
    const startMs = Date.now();
    const outPath = options.output || options.out || fileConfig?.out;

    try {
      if (stat.isDirectory()) {
        if (!quiet) {
          printSyferitBanner(syferitOpts);
        }
        const outDir = outPath ? path.resolve(process.cwd(), outPath) : undefined;
        const res = protectDirectory(resolvedPath, outDir, syferitOpts, info => {
          if (!quiet) {
            const width = String(info.total).length;
            const idxStr = String(info.index).padStart(width, '0');
            const totStr = String(info.total).padStart(width, '0');
            const status = dryRun ? 'Dry-Run ' : info.cached ? 'Cached  ' : info.transformed ? 'Hardened' : 'Skipped ';
            console.log(`  [${idxStr}/${totStr}] 🛡️  ${info.targetLabel} -> ${info.relPath} (${status} | ${info.durationMs}ms)`);
          }
        });
        const totalMs = Date.now() - startMs;
        if (!quiet) {
          console.log('\n  ─────────────────────────────────────────────────────────────────────────────');
          if (dryRun) {
            console.log(`  ✔ SYFERIT DRY-RUN COMPLETE (${totalMs}ms) - ${res.filesProcessed} files matched (0 files modified)`);
          } else {
            console.log(`  ✔ SYFERIT v${SYFERIT_VERSION} PROTECTION COMPLETE (${totalMs}ms) - ${res.filesTransformed}/${res.filesProcessed} Artifacts Hardened`);
          }
          console.log('  ─────────────────────────────────────────────────────────────────────────────\n');
        }
        if (dryRun) {
          console.log(`Dry-run complete: ${res.filesProcessed} files matched (0 modified).`);
        } else {
          console.log(`Protected directory: ${res.filesTransformed}/${res.filesProcessed} source files transformed.`);
        }
      } else {
        const outFile = outPath ? path.resolve(process.cwd(), outPath) : undefined;
        const res = protectFile(resolvedPath, outFile, syferitOpts);
        if (!quiet) {
          printSyferitBanner(syferitOpts);
        }
        const totalMs = Date.now() - startMs;
        if (!quiet) {
          const fileName = path.basename(resolvedPath);
          const status = dryRun ? 'Dry-Run' : res.transformed ? 'Hardened' : 'Skipped';
          console.log(`  [01/01] 🛡️  Artifact -> ${fileName} (${status} | ${totalMs}ms)`);
          console.log('\n  ─────────────────────────────────────────────────────────────────────────────');
          if (dryRun) {
            console.log(`  ✔ SYFERIT DRY-RUN COMPLETE (${totalMs}ms) - 1 file matched (0 modified)`);
          } else {
            console.log(`  ✔ SYFERIT v${SYFERIT_VERSION} PROTECTION COMPLETE (${totalMs}ms)`);
          }
          console.log('  ─────────────────────────────────────────────────────────────────────────────\n');
        }
        if (dryRun) {
          console.log('Dry-run complete: 1 file matched (0 modified).');
        } else {
          console.log(`File protection complete. Transformed: ${res.transformed}`);
        }
      }
    } catch (err) {
      if (err instanceof SyferitLicenseError || (err as any)?.name === 'SyferitLicenseError') {
        console.error(`Error: ${(err as Error).message}`);
        process.exit(1);
      }
      throw err;
    }

    if (!dryRun) {
      notifyIfUpdateAvailable(quiet);
    }
  });

program
  .command('init')
  .description('Create a starter syferit.config.json in the current directory')
  .option('-f, --force', 'Overwrite existing syferit.config.json')
  .action((options) => {
    const cfgPath = path.resolve(process.cwd(), 'syferit.config.json');
    if (fs.existsSync(cfgPath) && !options.force) {
      console.error(`  syferit.config.json already exists at ${cfgPath}. Use --force to overwrite.`);
      process.exitCode = 1;
      return;
    }
    const starter = {
      target: './dist',
      out: './dist-protected',
      preset: 'max',
      exclude: ['vendor', '*.min.js']
    };
    fs.writeFileSync(cfgPath, JSON.stringify(starter, null, 2) + '\n', 'utf-8');
    console.log(`\n  ✔ Created starter config at ${cfgPath}`);
    console.log('  ▸ Run `syferit protect --dry-run` to preview, or `syferit protect` to harden.\n');
  });

program
  .command('audit [target]')
  .description('Run read-only resilience auditing, vulnerability measurement, and redacted secret scanning on any build')
  .option('-t, --target <path>', 'File or directory to audit (defaults to current working directory)')
  .option('-e, --exclude <patterns...>', 'Exclude file or folder patterns from auditing')
  .option('--min-score <number>', 'Minimum acceptable resilience score (0-100)', '70')
  .option('--ci', 'Exit with non-zero status code if score < min-score')
  .option('--fail-on-critical', 'Exit with non-zero status code if any CRITICAL finding is detected')
  .option('--json [path]', 'Output raw JSON report to stdout or write to the given file path')
  .option('-q, --quiet', 'Compact terminal scorecard output')
  .action(async (targetArg, options) => {
    const fileConfig = loadSyferitConfig();
    const rawTarget = targetArg || options.target || fileConfig?.out || '.';
    const resolvedPath = path.resolve(process.cwd(), rawTarget);
    if (!fs.existsSync(resolvedPath)) {
      console.error(`Error: Audit target does not exist: ${resolvedPath}`);
      process.exit(1);
    }

    const excludePatterns: string[] = Array.isArray(options.exclude)
      ? options.exclude
      : Array.isArray(fileConfig?.exclude)
        ? fileConfig.exclude
        : [];

    const neededLangs = detectPolyglotLangsInTarget(resolvedPath, excludePatterns);
    if (neededLangs.length > 0) {
      await initTreeSitter(neededLangs);
    }

    const report = auditTarget(resolvedPath, {
      exclude: excludePatterns,
      jsonOut: typeof options.json === 'string' ? path.resolve(process.cwd(), options.json) : Boolean(options.json),
      quiet: Boolean(options.quiet)
    });

    if (options.json === true) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatAuditReport(report, { quiet: Boolean(options.quiet) }));
      if (typeof options.json === 'string') {
        console.log(`  [+] JSON audit report written to: ${path.resolve(process.cwd(), options.json)}\n`);
      }
    }

    const minScore = Number(options.minScore ?? 70);
    const failedMinScore = Number.isFinite(minScore) && (options.ci || options.minScore !== '70') && report.overallScore < minScore;
    const failedCritical = Boolean(options.failOnCritical) && report.totals.criticalFindings > 0;
    if (failedMinScore || failedCritical) {
      process.exitCode = 1;
    }
  });

program
  .command('setup')
  .description('Install the standalone Syferit binary to ~/.syferit/bin and register it in your system PATH')
  .option('-y, --yes', 'Skip interactive confirmation prompt and register PATH automatically')
  .action(async (options) => {
    await runSetup({ yes: Boolean(options.yes) });
  });

program
  .command('upgrade')
  .description('Check for and install the latest Syferit release seamlessly')
  .option('--check', 'Only check if a newer version is available without installing')
  .action(async (options) => {
    await runUpgrade({ checkOnly: Boolean(options.check) });
  });

const licenseCmd = program
  .command('license')
  .description('Inspect or verify an offline Syferit Pro / Enterprise license key');

licenseCmd
  .command('status')
  .description('Check active offline license status (SYFERIT_LICENSE_KEY)')
  .action(() => {
    const status = getLicenseStatus();
    if (status.valid && status.payload) {
      console.log(`Tier         : ${status.tier.toUpperCase()} (${status.payload.org})`);
      console.log(`License ID   : ${status.payload.id}`);
      console.log(`Entitlements : ${status.entitlements.join(', ') || 'none'}`);
      console.log(`Expires      : ${status.expiresAt ?? 'never'}`);
      return;
    }
    if (status.reason === 'missing') {
      console.log('Tier         : Free (Open-Core)');
      console.log('Status       : All core code protection and auditing are active and uncapped.');
      console.log('Pro/Ent      : Set SYFERIT_LICENSE_KEY to unlock commercial entitlements (--stealth, --watermark).');
      return;
    }
    console.error(`Tier         : Free (Open-Core)`);
    console.error(`Status       : License key rejected (${status.reason}${status.expiresAt ? `, expired ${status.expiresAt}` : ''}).`);
    process.exitCode = 1;
  });

licenseCmd
  .command('verify [key]')
  .description('Verify a signed SYF1 license key offline')
  .action((keyArg?: string) => {
    const token = keyArg !== undefined ? keyArg : resolveLicenseKey();
    const res = verifyLicenseKey(token);
    if (res.valid && res.payload) {
      console.log(`VALID ${res.tier} license (${res.payload.id}) for "${res.payload.org}" [entitlements: ${res.entitlements.join(', ') || 'none'}]${res.expiresAt ? ` (expires ${res.expiresAt})` : ' (perpetual)'}`);
      return;
    }
    console.error(`INVALID license key (${res.reason ?? 'unknown'}).`);
    process.exitCode = 1;
  });

(async () => {
  if (await handleNoArgsInteractiveLaunch()) {
    return;
  }
  await program.parseAsync(process.argv);
})();
