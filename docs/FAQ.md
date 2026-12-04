# Syferit: Frequently Asked Questions (FAQ)

## General & Vision

### What is Syferit?
Syferit is an advanced, build-time code protection framework created by Soltrix Studios. It is designed to safeguard proprietary client-side logic, intellectual property, and trade secrets against autonomous AI reverse-engineering agents, automated scrapers, and clone pipelines.

### How does Syferit differ from traditional minifiers and obfuscators?
Traditional tools were built a decade ago to make code difficult for *human eyes* to read. Modern AI-assisted tools do not read code like humans; they analyze execution patterns, dependency graphs, and structural data flow. Syferit is engineered from the ground up to counteract both automated cognitive analysis and human symbolic reverse engineering, ensuring that your application's proprietary logic cannot be easily mapped, inverted, or recreated.

### What is new in Syferit v2.2.0?
Building on v2.0's non-linear residue entanglement and Micro-VM virtualization, **Syferit v2.2.0** adds deep de-hardening resistance, full polyglot AST parity, and a built-in resilience auditor:
* **JS/TS v2.2.0 Hardening (`@syferit/core`):** Runtime-coupled key derivation, zero-offset literal elimination, key-coupled XOR switch `controlFlowFlattening`, wired `DynamicDispatcher`, `stealth` identifiers, and offline `sealing` (`allowedDomains`, `expiresAt`, `licenseToken`, `expectedLicenseHash`), verified at `< 0.05ms` hot-path overhead.
* **WebAssembly Enclaves (`@syferit/wasm`):** Section 8 (`Start`) `$__init_enclave` key initialization, keyed 3-state `br_table` CFG loops, key-coupled polymorphic MBA, `stealth` custom sections, and host-coupled `importKeyGlobal`.
* **10-Target Polyglot & Python Parity (`@syferit/llvm`, `@syferit/python`):** Inside-function AST span targeting, `volatile` barriers, key-coupled 5-variable MBA, encrypted hex arrays, `stealth` mode, and offline `sealing` across Python, LLVM IR, C, C++, Rust, C#, Kotlin, Java, Swift, and Dart.
* **Built-In Security Auditor (`syferit audit`):** Offline `web-tree-sitter` polyglot auditing (`CRACKED`, `WEAK`, `MODERATE`, `HARDENED`) with redacted secret scanning, client-trust checks, source-map checks, and `--ci --min-score` / `--fail-on-critical` gates.
* **Faster Builds & Vite Granularity:** SHA-256 `.syferit-cache/` incremental builds, `worker_threads` parallel directory hardening, and real `include` / `exclude` / `chunkLevel` support in `@syferit/vite-plugin`.

---

## SEO, GEO & Search Discovery

### Will Syferit affect my Google, Bing, or search engine rankings?
**No.** Search engine crawlers (Googlebot, Bingbot) evaluate the **rendered output and semantic content** of your page, including the HTML, heading hierarchy, meta tags, structured JSON-LD data, and visual page speed.

Syferit guarantees **100% functional equivalence**. The final rendered DOM and interactive UI output are completely identical to unprotected code. Because Syferit does not mutate HTML markup, metadata, or SSR outputs, your search rankings and Core Web Vitals remain fully preserved.

### What about GEO (Generative Engine Optimization) and AI Search (Perplexity, ChatGPT Search, Google AI Overviews)?
**Your GEO citations and discovery are completely safe.** AI answer engines index clean text, public API documentation, Markdown, and structured schema markup. Syferit only protects the internal execution logic and proprietary algorithms within your compiled code bundles. It never touches your public copy, schema, or content layers.

### Will Syferit slow down my application or hurt Core Web Vitals?
**No.** Syferit's transformations are engineered to execute in single-digit nanoseconds on modern JavaScript engines. CPU overhead on hot paths is negligible (typically under 1-2%), ensuring that user experience and Google Core Web Vitals (INP, LCP, CLS) are completely unaffected.

---

## Developer Experience & Integration

### How do I install Syferit in my project?
For standard modern web applications, Syferit integrates as a frictionless, zero-config build plugin:

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { syferit } from '@syferit/vite-plugin';

export default defineConfig({
  plugins: [
    react(),
    syferit({
      mode: 'production' // Automatically protects production builds
    })
  ]
});
```

### Can I protect only specific functions or skip hot paths?
**Yes.** Syferit supports three function-level pragmas so you can target proprietary algorithms cleanly while keeping latency-critical loops at full speed:

```ts
// @syferit-protect (opt in specific sensitive routines)
export function calculateProprietaryMetric(inputs: DataPayload): number {
  return inputs.weight * 42;
}

// @syferit-ignore (skip 60 FPS hot-path rendering or animation callbacks)
export function tickFrame(dt: number): number {
  return dt * 0.016;
}

// @syferit-max (force RNS-ARX, Micro-VM & switch CFF on critical license logic)
export function validateEntitlement(token: string): boolean {
  return token.length > 16;
}
```

### What platforms, languages, and frameworks does Syferit support?
Syferit provides unified, cross-language protection across:
* **Web & Node.js:** JavaScript and TypeScript (`.js`, `.ts`, `.jsx`, `.tsx`, `.mjs`, `.cjs`) with first-class plugins for Vite, Next.js, Webpack 5, Nuxt 3, SvelteKit, and Astro.
* **Desktop Applications:** Electron (`.asar` archives and IPC channels).
* **WebAssembly:** Compiled `.wasm` binaries (C++, Rust, Go, Unity WebGL).
* **Native & Managed Compiled Software:** C, C++, Rust, C# (.NET / Unity), and LLVM IR (`.c`, `.cpp`, `.rs`, `.cs`, `.ll`) via `@syferit/llvm` and the native `libSyferitPass` compiler plugin.
* **Mobile Applications:** Android Native (Kotlin `.kt`, Java `.java`, NDK C/C++), iOS Native (Swift `.swift`, Objective-C `.m`/`.mm`), Flutter (Dart `.dart`), and React Native / Capacitor / Ionic (`.js`, `.ts`).
* **Python 3:** Python applications, AI/ML pipelines, and backend services (`.py`) via `@syferit/python`.

### Portable Zero-PATH Usage & Offline / Zero Telemetry Guarantee
Syferit runs **100% locally offline** inside your build environment. Your source code and symbols are never uploaded, logged, or transmitted anywhere.
* **Optional Update Check Only:** The CLI runs a silent 24h version check (`api.github.com` / npm registry) when running interactively. To enforce strict air-gapped silence, set `SYFERIT_NO_UPDATE_CHECK=1` (also automatically disabled when `CI=true`).
* **SHA-256 Binary Verification:** Every GitHub Release includes `SHA256SUMS.txt` so security teams can cryptographically verify `syferit.exe`, `syferit-linux-x64`, and `syferit-macos-arm64` before execution (`Get-FileHash .\syferit.exe` on Windows or `sha256sum -c SHA256SUMS.txt` on Linux/macOS).
* **Safe Rollout Workflow:** Start with `syferit init` to scaffold `syferit.config.json`, run `syferit protect ./src --dry-run` to preview matched files, and protect into a separate output directory (`-o ./dist-protected`) while excluding vendor assets (`-e vendor "*.min.js"`).

### Does Syferit protect WebAssembly (`.wasm`) modules?
**Yes.** Syferit provides dedicated WebAssembly binary hardening (`@syferit/wasm`). When building with Vite, Webpack, Next.js, or our universal CLI, Syferit automatically detects `.wasm` binaries, scrubs compiler metadata leaks (`name`, `producers`), injects statutory trade-secret attestation sections, and hardens bytecode control flow. Protected `.wasm` files remain 100% compliant with the W3C WebAssembly specification and run identically across all standard runtimes. See the [WebAssembly Guide](./WEBASSEMBLY.md) for details.

### Does Syferit protect native C/C++, Rust, C# (.NET / Unity), Mobile (Android / iOS / Flutter), and Python applications?
**Yes.** Syferit includes `@syferit/llvm` (plus the native `libSyferitPass` Clang/Rustc plugin) for hardening C, C++, Rust, C# (`.cs` for .NET and Unity), Android (Kotlin `.kt`, Java `.java`), iOS (Swift `.swift`, Objective-C `.m`/`.mm`), Flutter (Dart `.dart`), and LLVM IR (`.ll`) against decompilers such as Ghidra, IDA Pro, ILSpy, and JADX, as well as `@syferit/python` for protecting Python 3 (`.py`) codebases prior to packaging or deployment. See the [Native & LLVM Guide](./NATIVE_AND_LLVM.md) and [Python 3 Guide](./PYTHON.md) for details.

### How do I install, manually run, or update the Syferit standalone binary?
Syferit supports every workflow out of the box:
* **1-Line Automated Installer (Auto-registers `PATH`):**
  * **Windows (PowerShell):** `irm https://syferit.soltrixstudios.com/install.ps1 | iex`
  * **macOS & Linux:** `curl -fsSL https://syferit.soltrixstudios.com/install.sh | sh`
* **Manual Binary Download + Guided Setup:** Download `syferit.exe` (Windows) or `syferit` (macOS/Linux) from [GitHub Releases](https://github.com/soltrix-studios/syferit/releases/latest). Double-clicking `syferit.exe` on Windows (or running `./syferit setup` / `.\syferit.exe setup`) prompts you to automatically install it into `~/.syferit/bin` and add it to your system `PATH`.
* **Portable Zero-PATH Usage (Run As-Is):** Run directly from any folder without editing `PATH` via `.\syferit.exe protect ./dist --preset max` (Windows) or `chmod +x ./syferit && ./syferit protect ./dist --preset max` (macOS/Linux).
* **Seamless Updates:** Syferit checks for updates silently in the background once every 24 hours without pausing builds. Whenever a new version is released, run `syferit upgrade` to update in-place automatically.

---

## Security & Reliability

### Is Syferit safe to use in production?
**Yes.** Every transformation applied by Syferit is strictly verified for mathematical correctness and functional equivalence. Your application will behave identically for your legitimate users while remaining shielded from unauthorized automated inspection.
