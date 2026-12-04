# Syferit Audit Guide (`syferit audit`)

`syferit audit` is a read-only static analysis and de-hardening resilience auditor built into `@syferit/cli`. It measures how effectively built artifacts, bundles, source trees, and archives resist automated reverse engineering, constant folding, secret extraction, and static deobfuscation.

> [!NOTE]
> `syferit audit` never modifies target files or executes untrusted build code. All checks run offline using local AST parsers and bundled WebAssembly Tree-sitter grammars (`web-tree-sitter` + `tree-sitter-wasms`).

---

## Supported Audit Targets

| Category | Extensions & Formats | Analysis Engine |
| :--- | :--- | :--- |
| **JavaScript & TypeScript** | `.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.mts`, `.cts`, `.tsx` | Acorn/AST constant propagation, CFF & proxy inlining checks, literal recovery, client-trust & secret scanning |
| **WebAssembly** | `.wasm` | Binary section parser, Start section & `br_table` CFG inspection, MBA & constant table checks |
| **Python & Bytecode** | `.py`, `.pyc` | Tree-sitter Python AST analysis, bytecode literal & secret inspection |
| **LLVM IR** | `.ll` | IR instruction & SSA tautology inspection, global/constant leakage analysis |
| **Native & Managed Source** | `.c`, `.cpp`, `.cc`, `.cxx`, `.m`, `.mm`, `.rs`, `.cs`, `.kt`, `.java`, `.swift`, `.dart` | Offline ABI-14 Tree-sitter AST grammars (plus structural parity engine for `.dart`) |
| **Compiled Binaries** | `.dll`, `.exe`, `.so`, `.dylib`, `.class`, `.dex` | Section entropy, embedded plaintext string & secret scanning |
| **Archives & Packages** | `.asar`, `.apk`, `.jar`, `.ipa`, `.zip` (single-file) | Archive extraction & recursive entry scanning |
| **Source Maps** | `.map` | Exposed `sourcesContent` and original source tree leakage check (`CRITICAL`) |

---

## Quick Usage

### Audit a Protected Output Directory
```bash
npx @syferit/cli audit ./dist-protected
```

### Enforce a Minimum Score in CI/CD
```bash
# Fails with exit code 1 if overallScore < 80 or any CRITICAL finding is detected
npx @syferit/cli audit ./dist-protected --ci --min-score 80 --fail-on-critical
```

### Emit Structured JSON for Dashboards
```bash
# Print JSON to stdout
npx @syferit/cli audit ./dist-protected --json

# Write JSON report to a file while keeping compact terminal output
npx @syferit/cli audit ./dist-protected --json ./audit-report.json --quiet
```

---

## CLI Options Reference

| Flag | Description | Default |
| :--- | :--- | :--- |
| `[target]` | Positional path to a file or directory | `syferit.config.json` `out`, or `.` |
| `-t, --target <path>` | Explicit file or directory to audit | `.` |
| `-e, --exclude <patterns...>` | Glob or path patterns to ignore during audit | Config `exclude` or `[]` |
| `--min-score <number>` | Minimum acceptable resilience score (`0` to `100`) | `70` |
| `--ci` | Exit with code `1` when `overallScore < min-score` | `false` |
| `--fail-on-critical` | Exit with code `1` if any `CRITICAL` severity finding is reported | `false` |
| `--json [path]` | Print raw JSON report to stdout or write to `[path]` | `false` |
| `-q, --quiet` | Compact terminal scorecard output | `false` |

> [!TIP]
> Passing a custom `--min-score` value (other than `70`) automatically enables the score threshold check even without `--ci`.

---

## Scoring Model & Verdicts

Each audited file starts at `100` and receives targeted deductions and hard score caps based on verified reverse-engineering weaknesses:

| Score Range | Verdict | Meaning |
| :--- | :--- | :--- |
| `80 - 100` | **`HARDENED`** | Resists automated AST folding, key resolution, and casual reverse engineering |
| `55 - 79` | **`MODERATE`** | Some structural protection present, but partial constants, linear flow, or unhardened helpers remain |
| `30 - 54` | **`WEAK`** | Static keys, zero-offset literals, unpackable wrappers, or client-trust flaws lower resilience significantly |
| `0 - 29` | **`CRACKED`** | Plaintext secrets, exposed `.map` source maps, unencrypted source, or trivially recoverable constants |

---

## Programmatic Usage (`@syferit/cli`)

```ts
import {
  auditFile,
  auditTarget,
  detectPolyglotLangsInTarget,
  formatAuditReport,
  initTreeSitter
} from '@syferit/cli';

const langs = detectPolyglotLangsInTarget('./dist-protected');
if (langs.length > 0) {
  await initTreeSitter(langs);
}

const report = auditTarget('./dist-protected', {
  exclude: ['vendor', '*.test.js']
});

console.log(formatAuditReport(report));
console.log(`Overall Score: ${report.overallScore}/100 (${report.verdict})`);
```

---

## Common Audit Findings & Remediation

1. **Exposed `.map` files (`EXPOSED_SOURCE_MAP_FILE`)**: Remove public source maps from deployment bundles before running `syferit audit`.
2. **Leaked API keys or plaintext literals**: Move server credentials out of client bundles, or ensure modules are processed by `syferit protect` using `--preset max`.
3. **Unwired or linear control flow**: Enable `controlFlowFlattening: true` and `dynamicDispatch: true` in `@syferit/core`, or use `// @syferit-max` on security-critical functions.
4. **Identifiable attribution watermark in strict environments**: Note that `syferit audit` reports Syferit's own default Soltrix Studios / DMCA attribution watermark honestly (`syferit:static_attestation_banner`, `-2` points) rather than whitelisting it. With a Pro/Enterprise offline license key (`SYFERIT_LICENSE_KEY`), pass `--stealth` (or `stealth: true`) to remove attribution completely, or `--watermark "<notice>"` (`watermark: "<notice>"`) to embed your own tamper-proof copyright/compliance notice.
