<p align="center">
  <a href="https://syferit.soltrixstudios.com">
    <img src="https://syferit.soltrixstudios.com/icon.png" alt="Syferit Logo" width="80" height="80" />
  </a>
</p>

<h1 align="center">@syferit/cli</h1>

<p align="center">
  <strong>Universal Binary, Polyglot Code Defense &amp; Resilience Auditor (v2.2.0)</strong><br>
  <em>&ldquo;Don&apos;t Just Ship it. Syferit.&rdquo;</em>
</p>

> Command-line tool for protecting and auditing Web (JS/TS), Mobile (Kotlin, Java, Swift, Dart), C# (.NET/Unity), WebAssembly, Python 3, C/C++, Rust, and LLVM IR. Part of the **[Syferit](https://syferit.soltrixstudios.com)** framework by **[Soltrix Studios](https://soltrixstudios.com)**.

---

## Installation

### Option 1: Standalone Zero-Node Native Binaries (No Node.js Required)
```powershell
# Windows (PowerShell - downloads syferit.exe & registers PATH automatically)
irm https://syferit.soltrixstudios.com/install.ps1 | iex
```
```bash
# macOS & Linux (downloads syferit binary & registers PATH automatically)
curl -fsSL https://syferit.soltrixstudios.com/install.sh | sh
```
Or download `syferit.exe`, `syferit-linux-x64`, or `syferit-macos-arm64` directly from [GitHub Releases](https://github.com/soltrix-studios/syferit/releases/latest) (verified via `SHA256SUMS.txt`).

### Option 2: npm / npx
```bash
npm i -g @syferit/cli
```

## Quickstart

```bash
# Create starter syferit.config.json
syferit init

# Preview matched files safely without writing changes
syferit protect ./dist --dry-run

# Protect a directory with zero-leak max defaults (100% Free & uncapped, no key needed)
syferit protect ./dist --out ./dist-protected --preset max

# Pro/Enterprise (`SYFERIT_LICENSE_KEY`): replace attribution with your own tamper-proof watermark, or strip banners completely
SYFERIT_LICENSE_KEY="SYF1...." syferit protect ./dist --out ./dist-protected --watermark "Proprietary to Acme Corp. All rights reserved."
SYFERIT_LICENSE_KEY="SYF1...." syferit protect ./dist --out ./dist-protected --stealth

# Inspect or verify your offline license key
syferit license status
syferit license verify "$SYFERIT_LICENSE_KEY"

# Audit protected output offline for resilience, exposed maps, and leaked secrets
syferit audit ./dist-protected --ci --min-score 80 --fail-on-critical

# Protect C# (.NET/Unity), Android (Kotlin/Java), iOS (Swift), or Flutter (Dart)
syferit protect ./Assets/Scripts -o ./Assets/Scripts-Protected --preset max

# Exclude third-party vendor libraries or minified bundles
syferit protect ./src -o ./build -e vendor "*.min.js" --preset max

# Guided PATH registration (for manually downloaded binaries) & seamless upgrade
syferit setup
syferit upgrade
```

## CLI Reference

| Command / Flag | Description | Default |
| :--- | :--- | :--- |
| `protect [target]`, `-t, --target <path>` | File or directory to protect (defaults to `syferit.config.json` target) | *(Required)* |
| `-o, --out, --output <path>` | Destination output path (in-place overwrite if omitted) | *(In-place)* |
| `--preset <preset>` | Defense preset: `max` (default) or `standard` (legacy aliases `hardened`, `maximum`, `v2-quantum-rns` accepted) | `'max'` |
| `-w, --watermark <text>` | *(Pro/Enterprise `SYFERIT_LICENSE_KEY`)* Embed a custom tamper-proof notice into runtime math (replaces default Soltrix/Syferit attribution) | *(Default attribution)* |
| `--stealth` | *(Pro/Enterprise `SYFERIT_LICENSE_KEY`)* Remove default Soltrix/Syferit attribution watermark completely | `false` |
| `license status` | Print active tier (`Free (Open-Core)` when unset) and offline license details | Offline check |
| `license verify [key]` | Verify a signed `SYF1` license key offline (exit `0` if valid, `1` otherwise) | Offline check |
| `-d, --domain, -p, --profile <profile>` | Optional legacy domain profile alias (`saas`, `fintech`, `security`, `gaming`; no longer required) | *(Optional)* |
| `-s, --seed <seed>` | Deterministic seed for reproducible builds | *(CSPRNG UUIDv4)* |
| `-e, --exclude <patterns...>` | Exclude folder/glob patterns (skips `node_modules`, `obj`, `target`, `.venv` automatically) | `[]` |
| `--no-cache` | Disable `.syferit-cache` SHA-256 content-addressed build cache | `false` |
| `--dry-run` | Preview matched files without modifying any files | `false` |
| `-q, --quiet` | Suppress terminal banner and progress stream | `false` |
| `audit [target]` | Read-only offline resilience audit & redacted secret scan | `fileConfig.out` or `.` |
| `--min-score <number>` | Minimum acceptable audit score (`0-100`) | `'70'` |
| `--ci` | Exit with code `1` if audit score `< min-score` | `false` |
| `--fail-on-critical` | Exit with code `1` if any `CRITICAL` audit finding is detected | `false` |
| `--json [path]` | Output raw JSON audit report to stdout or write to `[path]` | `false` |
| `init [-f, --force]` | Generate a starter `syferit.config.json` configuration file | `false` |
| `setup [-y, --yes]` | Install standalone binary to `~/.syferit/bin` and register system `PATH` | Interactive |
| `upgrade [--check]` | Seamlessly self-update to the latest release | In-place |

## Documentation & Support

- **Official Website:** [https://syferit.soltrixstudios.com](https://syferit.soltrixstudios.com)
- **Source Repository:** [https://github.com/soltrix-studios/syferit](https://github.com/soltrix-studios/syferit)
- **Issues & Discussions:** [https://github.com/soltrix-studios/syferit/issues](https://github.com/soltrix-studios/syferit/issues)

## License

[Apache-2.0](https://github.com/soltrix-studios/syferit/blob/main/LICENSE) © 2026 Soltrix Studios
