# Changelog

All notable changes to the Syferit Code Protection Framework will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.2.0] - 2026-12-03

### Added
- **Read-Only Security Auditor (`syferit audit`)**: Added full offline static analysis, vulnerability scoring (`0-100` across `CRACKED`, `WEAK`, `MODERATE`, `HARDENED`), redacted secret detection, client-trust scanning, source-map leakage checks, and CI gating (`--ci`, `--min-score`, `--fail-on-critical`, `--json`, `-e/--exclude`) in `@syferit/cli`.
- **Bundled Polyglot Tree-sitter Support**: Integrated offline `web-tree-sitter@0.20.8` + `tree-sitter-wasms` ABI-14 parsing across `python`, `c`, `cpp`, `rust`, `csharp`, `java`, `kotlin`, and `swift` (with structural parity for `dart`).
- **Offline Ed25519 Licensing Backbone (`packages/core/src/licensing`)**: Added 100% offline cryptographic license verification (`SYF1.<payload>.<signature>`, `verifyLicenseKey`, `getLicenseStatus`, `hasEntitlement`, `requireEntitlement`) with entitlement support (`white-label`, `syfmap-decoder`, `compliance-reports`, `private-dialect`), silent uncapped Free execution, `white-label` enforcement on `--stealth` / `--watermark`, and `syferit license status` / `verify` CLI commands.
- **JS/TS v2.2.0 Hardening (`@syferit/core`)**: Added 64-bit dual-key ChaCha-ARX state derivation (`keyVal`, `keyVal2`), per-call 32-bit ChaCha-ARX Micro-VM masks, 4-byte ChaCha-ARX block re-keying for encrypted S-Box strings, non-invertible quadratic sealing avalanche with 12-bit XOR tag verification, `RegExpLiteral` encryption via stripped `RegExp`, ES6 literal default parameter hoisting, base-class constructor hardening, key-coupled XOR switch `controlFlowFlattening`, wired `DynamicDispatcher`, Pro/Enterprise `stealth` mode and math-welded `watermark`, offline `sealing`, and function pragmas (`// @syferit-ignore`, `// @syferit-max`).
- **Out-of-the-Box Leak Elimination & Built-In API Footprint Stripping (`stripFootprints`)**: Added `FootprintStripper` in `@syferit/core` (enabled by default across all presets) with Stage A opaque identifier mangling (`locals`, positional parameters, and synthesized helpers) and `MemberExpression.enter` direct cached static-method aliases (`Math.imul`, `Math.round`, `String.fromCharCode`, `Date.now`, `performance.now`, `Reflect.has`, `Error`, `Uint8Array`, `TextDecoder`, `JSON`, `WebAssembly`, `.charCodeAt`, `.map`, `.push`, `.pop`, `.length`, `.invoke`, and `typeof` strings), plus removed MIMIC user-identifier harvesting and `_rns_`/`_vm_`/`__syferitDispatch_`/`__syferitIPC_`/`SEAL_*` tactical strings from default builds.
- **WebAssembly Hardening Upgrades (`@syferit/wasm`)**: Added `stealth` custom section naming, mutable `i32` global + Section 8 (`Start`) `$__init_enclave`, 3-state `br_table` dispatcher loop, key-coupled polymorphic MBA, and `importKeyGlobal` (`"env"."__rx_seed"` + `runtimeSeed`).
- **Polyglot Parity Across All 10 Targets (`@syferit/python`, `@syferit/llvm`)**: Added `packages/llvm/src/astHelper.ts` for inside-function AST span targeting, `stealth` mode, offline `sealing`, volatile barriers, key-coupled 5-variable MBA, and encrypted hex arrays across `.py`, `.ll`, `.c`, `.cpp`, `.rs`, `.cs`, `.kt`, `.java`, `.swift`, and `.dart`.
- **CLI Build Cache & Parallel Workers (`@syferit/cli`)**: Added SHA-256 `.syferit-cache/` (`cache`, `cacheDir`, `--no-cache`), `--stealth`, `-w`/`--watermark`, and `worker_threads`-backed `protectDirectoryParallel`.
- **Vite Filtering & Chunk Mode (`@syferit/vite-plugin`)**: Added `include` / `exclude` pattern filtering and `chunkLevel: true` (`renderChunk()`) support.
- **Polyglot Compiler CI Verification**: Added `scripts/verify-polyglot-compilers.mjs` and `.github/workflows/verify-languages.yml`.

### Changed
- Rebuilt embedded WebAssembly core binary (`packages/core/src/wasm/hardenedBinary.ts`, `5,548` bytes, `f0`..`f9`) using the v2.2.0 `@syferit/wasm` protections.
- Simplified protection presets across Core, CLI, Bundler Plugins, GitHub Action, and Documentation to `'max'` (default) and `'standard'`, keeping `'hardened'`, `'maximum'`, `'v2-quantum-rns'`, and `domainProfile` (`saas`, `fintech`, `security`, `gaming`) as optional backwards-compatible aliases.
- Enforced permanent Gate 3 self-audit (`score >= 85`, zero resolved keys, zero crypto signatures) on the self-hardened `@syferit/core` bundle (`93/100 [HARDENED]`, `446.3 KB`), and optimized `jsAttacker.ts` scope evaluation to reuse one lazy `vm.Context` per audited file with `Symbol()`-initialized hoisted declarations to eliminate spurious falsy bit-masking hits.

### Fixed
- Eliminated statically foldable tautologies (`_arx - _arx`, `sub %x, %x`, `+ 0` zero-offsets) across JS/TS, Wasm, Python, LLVM IR, and native source generators.
- Fixed multi-string quote spanning in native source transformation using AST-guided span boundaries so adjacent literals inside single statements stay syntactically valid when compiled with `csc`, `gcc`, `rustc`, and sibling toolchains.
- Fixed `FootprintStripper` visitor ordering (`MemberExpression.enter` before global `Identifier` substitution) so cached static functions execute directly (~2.7x faster hot paths) without repeated bracket lookups.
- Hardened offline `sealing` and parameter handling in `@syferit/core` via runtime-key-coupled error/env-key decoding, split `expiresAt` timestamp checks, odd-multiplied bijective license hash verification, and crash-safe non-numeric parameter coercion.

## [2.1.1] - 2026-11-25

### Fixed & Improved
- **Zero-Compromise AST Isolation & Flat Memory Usage (`@syferit/core`):**
  - Prevented outer function traversals from descending into nested block-body functions so every nested function receives its own independent RNS-ARX key and Micro-VM without redundant $O(N \times \text{depth})$ AST passes, and added `traverse.cache.clear()` after every transform to keep V8 heap flat across 200+ chunk builds.
  - Added a local scope rename guardrail for giant Webpack module factory wrappers (>64 bindings) while keeping full literal, Micro-VM, and RNS-ARX protection intact.
- **Provenance Vendor Skipping & V8 Heap Circuit Breaker (`@syferit/webpack-plugin`, `@syferit/next`):**
  - Expanded default Next.js exclusions and Webpack chunk rules to automatically skip dot-separated (`b055d1fb.*.js`) and numeric vendor split-chunks, plus pure `node_modules` chunks detected via `compilation.chunkGraph` provenance (without adding any arbitrary file-size cutoff on first-party code).
  - Added an 85% V8 heap circuit breaker so unexpected memory pressure pauses gracefully instead of triggering an unrecoverable V8 OOM crash.
- **Smart Post-Build `syferit protect .next` Mode (`@syferit/cli`):**
  - Pointing `syferit protect` (CLI or Zero-Node SEA binary) at a `.next` directory now automatically scopes protection to first-party client chunks (`.next/static/chunks/app/`, `pages/`, and `.wasm`), enabling zero-config post-build hardening on both Turbopack and Webpack builds in a fresh process.

## [2.1.0] - 2026-11-25

### Changed
- **Zero-Config `v2-quantum-rns` Default Preset:**
  - Upgraded the default protection preset from `'hardened'` to `'v2-quantum-rns'` across `@syferit/core`, `@syferit/cli`, `@syferit/webpack-plugin`, `@syferit/vite-plugin`, `@syferit/next`, and `soltrix-studios/syferit-action@v2`.
  - Users running `syferit protect ./dist` or `withSyferit(nextConfig)` without specifying a `--preset` flag now automatically receive the full v2 non-linear RNS-ARX and polymorphic Micro-VM defense pipeline out of the box (while `standard`, `hardened`, and `maximum` remain available when explicitly specified).
- **Synchronized v2.1.0 Release:**
  - Aligned all 10 `@syferit/*` npm workspace packages, terminal banners, and cross-platform Zero-Node SEA standalone binaries (`syferit.exe`, `syferit-linux-x64`, `syferit-macos-arm64`, `syferit`) to `v2.1.0`.

## [2.0.1] - 2026-11-20

### Fixed
- **@syferit/webpack-plugin Post-Minification Hook Stage (`Stage 700`):**
  - Moved Webpack asset hardening from `PROCESS_ASSETS_STAGE_OPTIMIZE` (100) to `PROCESS_ASSETS_STAGE_OPTIMIZE_INLINE` (700), executing strictly after SWC/Terser minification so bundler minifiers cannot re-mangle protected ASTs or strip statutory notices.
  - Updated published `@syferit/webpack-plugin` TypeScript declarations to expose `AssetFilter` (string, RegExp, array, or predicate) and `quiet?: boolean`.
- **@syferit/next Framework Runtime Auto-Exclusions:**
  - Automatically excludes standard Next.js/React runtime chunks (`framework-`, `polyfills-`, `webpack-`, `main-`, manifests, `next/dist/client/`, and App Router 8-hex `react-dom` chunks) when `test` is not explicitly provided, eliminating SWC/React synthetic event collisions (`Uncaught TypeError: m is not a constructor`) and accelerating production Next.js builds while keeping 100% of proprietary application chunks hardened.
  - Forwarded the `quiet` option cleanly from `withSyferit(...)` to `SyferitWebpackPlugin`.

### Release Synchronization
- Aligned all 10 `@syferit/*` npm workspace packages (`@syferit/core`, `@syferit/cli`, `@syferit/wasm`, `@syferit/llvm`, `@syferit/python`, `@syferit/electron`, `@syferit/vite-plugin`, `@syferit/webpack-plugin`, `@syferit/next`, `@syferit/benchmarks`), CLI banners, and cross-platform Zero-Node SEA standalone binaries (`syferit.exe`, `syferit-linux-x64`, `syferit-macos-arm64`, `syferit`) to `v2.0.1`.

## [2.0.0] - 2026-11-20

### Milestone
- **Syferit v2.0.0 Production Release:**
  - Introduces the v2.0 Non-Linear Residue Entanglement & Cryptographic Point-Function Engine alongside Polymorphic Micro-VM Virtualization, Cyclic Control-Flow State Machines, C# (.NET/Unity) & Mobile (Android, iOS, Flutter) defense, and True Zero-Node SEA Executables.
  - Specifically engineered to resist both autonomous AI reverse-engineering agents (`morluto/rea`) and human symbolic analysis / SMT constraint solvers (Microsoft Z3, Bitwuzla) while maintaining 100% deterministic equivalence across **55 / 55 automated tests (14 test suites)**.

### Added
- **Non-Linear Residue Entanglement & Point-Function Branching (`--preset v2-quantum-rns`):**
  - Upgrades constant and branch protection across `@syferit/core`, `@syferit/wasm`, `@syferit/llvm`, and `@syferit/python` to shatter 32-bit values across non-linear mathematical rings and multi-round cryptographic point functions, eliminating linear algebraic invertibility.
- **Polymorphic Micro-VM Virtualization & Cyclic Control-Flow (`@syferit/core`):**
  - Compiles critical numeric operations into per-build synthetic bytecode evaluated by an inline polymorphic stack micro-interpreter, paired with cyclic state-machine call dispatchers.
- **C# (.NET / Unity) & Mobile Protection (`@syferit/llvm`, `@syferit/cli`):**
  - Added source-level RNS-ARX protection and trade-secret enclave binding for C# (`.cs`), Android Kotlin (`.kt`) & Java (`.java`), iOS Swift (`.swift`) & Objective-C (`.m`/`.mm`), and Flutter Dart (`.dart`).
- **Dynamic Environment & Temporal Attestation:**
  - Adds runtime monotonic execution verification and tamper-coupled state derivation to defend against interactive single-step debugging and memory patching.
- **True Zero-Node SEA Executables (`npm run build:binaries`) & Developer Workflow:**
  - Packages `@syferit/cli` into standalone Single Executable Applications (`syferit.exe`, `syferit-linux-x64`, `syferit-macos-arm64`) requiring zero Node.js installation, accompanied by `SHA256SUMS.txt`.
  - Added 1-line installers (`install.ps1` / `install.sh`), guided PATH setup (`syferit setup` + double-click interactive prompt), silent 24h update notifier & `syferit upgrade`, starter config generator (`syferit init`), `--dry-run`, `-e/--exclude`, smart build-dir auto-ignores, and live ASCII banner/progress receipts.

## [1.0.1] - 2026-11-12

### Fixed
- **Monolithic WebAssembly Distribution (@syferit/wasm):**
  - Bundled `@syferit/wasm` into a single flat `dist/index.js` distribution, completely purging internal modular files (`bytecode.js`, `engine.js`, `parser.js`, `types.js`) from public packages.
  - Aligned all 10 packages to Gate 1 monolithic packaging specifications.

### Added
- **Repository Health & Community Specifications:**
  - Added official Apache-2.0 `LICENSE`, `SECURITY.md`, and `CONTRIBUTING.md` to public distribution roots.

## [1.0.0] - 2026-11-12

### Milestone
- **Syferit v1.0.0 Production Release:**
  - Official general availability of the Syferit Adversarial Code Defense Suite across 10 monorepo packages.
  - 100% bit-for-bit mathematical parity proven across 26 / 26 institutional financial test vectors in clean-room cloud instances.
  - Empirically resisted state-of-the-art reverse engineering tooling including the NSA Ghidra 12.1 PUBLIC decompiler, WABT 1.0.42, Python AST/bytecode disassemblers, and autonomous AI agents (`morluto/rea`).

### Added
- **Multi-Runtime Defense Matrix:**
  - **Native C/C++ & LLVM IR (`@syferit/llvm`):** Textual SSA register entanglement, Polynomial Mixed Boolean-Arithmetic (MBA) ring identities, and Euler quartic residue invariant injection.
  - **Enterprise Python 3 (`@syferit/python`):** AST-level docstring stripping, dynamic S-Box keystream string matrix generation, constant folding, and whole-notice FNV-1a key derivation.
  - **WebAssembly Core (`@syferit/wasm`):** Section 10 bytecode entanglement, opaque control flow flattening, and decoy custom section synthesis.
  - **Desktop Applications (`@syferit/electron`):** Multi-file AST transformation, ASAR archive extraction resistance, and active synthetic IPC honeypot channel poisoning.
  - **Universal Integration Wrappers (`@syferit/vite-plugin`, `@syferit/webpack-plugin`, `@syferit/next`, `@syferit/cli`):** Zero-friction compiler integration with stripped internal comments and hardened runtimes.
- **Active Statutory Legal Inoculation:**
  - Whole-notice cryptographic binding under DMCA Title 17 § 1201 and Defend Trade Secrets Act (18 U.S.C. § 1836).
  - Multi-point tamper resistance: altering any byte at the head, middle, or tail of the legal notice triggers immediate unrecoverable CPU traps (`@llvm.trap()`, `RuntimeError`).
- **Unified CJS/ESM Export Conditions:**
  - Added `"default": "./dist/index.js"` fallback across all 10 monorepo package definitions for seamless module resolution without requiring explicit `.mjs` extensions.

## [0.4.6] - 2026-11-09

### Fixed
- **Browser Decoy IPC Runtime Guard:**
  - Added falsy safety checks to `window.__syferitIPC` before invoking member methods, preventing `Uncaught TypeError: Cannot read properties of undefined (reading 'invoke')` in web browser environments.
  - Added dedicated browser-environment simulation tests verifying safe execution when `window` is present.

### Security & Distribution
- **Monolithic Single-File Packaging:**
  - Bundled `@syferit/core` and `@syferit/llvm` into unified, flat distributions (`dist/index.js`), completely eliminating internal subsystem folders (`/mba/`, `/transformers/`, `/pipeline/`) from public packages.
  - Removed all internal class and file structural metadata from public package registries.

## [0.4.5] - 2026-11-09

### Fixed
- **Webpack & Bundler Runtime Manifest Key Preservation:**
  - Preserved non-computed `ObjectProperty` and method numeric keys in `@syferit/core`'s numeric literal visitor, preventing Webpack chunk map and runtime dispatch dictionary corruption during bundler asset optimization.
- **Next.js 15+ / Turbopack Compatibility:**
  - Added documentation and configuration guidance for `@syferit/next` in Next.js 15 and 16 builds, clarifying the `--webpack` flag requirement for compiler asset pipeline execution while preserving native Turbopack dev HMR.

### Changed
- **Unified Brand Identity:**
  - Standardized the Vigilant Raven "S" emblem, master showcase banners, and *"Don't Just Ship it. Syferit."* motto across all monorepo packages, documentation, and package metadata.

## [0.4.4] - 2026-11-08

### Fixed
- **Scope-Constrained Dynamic Dispatch:**
  - Restricted dynamic dispatch table collection strictly to top-level program and export function declarations, preventing nested or inner functions from being referenced outside their lexical scope.

## [0.4.3] - 2026-11-08

### Added
- **Universal Zero-Leak Defense & Automated Comment Stripping:**
  - Automated 100% comment and docstring stripping across all supported languages (JavaScript, TypeScript, Python, C, C++, Rust, and LLVM IR) without altering private master source repositories.
  - Universal module-level top-level literal, dictionary, and array entanglement via `LogicEntangler` Pass 3.
  - Polymorphic runtime helper naming (`_enclave_matrix_`, `_unseal_slot_`, `_fold_carry_`, `_unmask_scalar_`, `_verify_quorum_`) eliminating legacy pattern giveaways.
  - Official Soltrix Studios signature banner (`[Protected by Soltrix Studios | Syferit Code Defense Engine | https://syferit.soltrixstudios.com]`) prepended across all protected output formats.
- **Hermetic Release Packaging (`prepare-public-release.mjs`):**
  - Scrubbed internal `.d.ts` declaration subtrees, shipping strictly verified root `index.d.ts` type declarations and stripping `//# sourceMappingURL` references.
  - Added automated 65-file zero-blueprint and zero-leak audit verification step.

### Added
- **Complete Monorepo Documentation:**
  - Published comprehensive `README.md` documentation, framework examples, and installation instructions for all 10 `@syferit/*` packages on npm.

## [0.4.1] - 2026-11-07

### Added
- **OIDC Trusted Publishing & Verified Provenance:**
  - Automated cryptographic supply-chain provenance for all 10 `@syferit/*` packages via GitHub Actions OpenID Connect (OIDC).
  - Eliminates static npm long-lived publish tokens in accordance with npm's security best practices.
- **Dedicated Package Documentation:**
  - Added individual `README.md` documentation, quickstart guides, and framework code snippets across all 10 monorepo packages.
- **Standardized Repository & Homepage Metadata:**
  - Linked all packages to `https://syferit.soltrixstudios.com` and public repository `soltrix-studios/syferit`.

### Fixed
- **CLI Binary Path Normalization:**
  - Normalized `bin` paths in `@syferit/cli` to eliminate npm v11 leading path warnings.

## [0.4.0] - 2026-11-07

### Added
- **Native C, C++, Rust & LLVM Protection (`@syferit/llvm` & `libSyferitPass`):**
  - Added portable protection for C, C++, Rust, and textual LLVM IR (`.ll`) alongside the native C++17 LLVM PassManager plugin (`llvm/`).
- **Python 3 Source & Runtime Protection (`@syferit/python`):**
  - Added full protection for Python 3 (`.py`) modules, AI/ML pipelines, and backend services while preserving docstrings, type hints, and shebangs.
- **WebAssembly Bytecode & Binary Protection (`@syferit/wasm`):**
  - Added full W3C WebAssembly 1.0/2.0 binary parsing, debug custom section scrubbing, statutory attestation injection, and bytecode instruction hardening.
- **Next.js (`@syferit/next`) & Webpack 5 (`@syferit/webpack-plugin`) Integrations:**
  - Added zero-config `withSyferit` adapter for Next.js App/Pages Router and `SyferitWebpackPlugin` for Webpack 5 bundles.
- **High-Entropy Attestation & Polymorphic Build Diversity (`@syferit/core`):**
  - Upgraded build-time seed generation to automatic CSPRNG UUIDv4 entropy by default (`seed: null`).
  - Expanded per-function keyframe derivation to 128-bit multi-word salt vectors paired with unique per-function attestation IDs.
  - Added automatic project identifier harvesting and custom vocabulary support (`customDictionary`).
- **Universal CLI Multi-Language Auto-Detection (`@syferit/cli`):**
  - `syferit protect` now automatically detects and hardens `.js`, `.ts`, `.jsx`, `.tsx`, `.wasm`, `.ll`, `.c`, `.cpp`, `.rs`, and `.py` files in a single pass.

## [0.3.0] - 2026-11-06

### Added
- **Dynamic String & Constant Protection (`@syferit/core`):**
  - Added runtime string and numeric literal protection so raw constants and tier identifiers are shielded from static inspection.
- **Interleaved Decoy Business Logic (`@syferit/core`):**
  - Added realistic domain decoy branches across conditional structures to counter automated sandbox and static analysis.

## [0.2.0] - 2026-11-06

### Added
- **Statutory Trade Secret & Legal Attestation (`@syferit/core`):**
  - Added load-bearing compliance and trade-secret attestation notices coupled to runtime execution state.
- **Electron & Benchmark Packages:**
  - Added `@syferit/electron` for ASAR archive and IPC boundary hardening.
  - Added `@syferit/benchmarks` for Token Burn Multiplier (TBM) and tamper-resistance verification.
  - Added dynamic call-graph dispatch tables (`dynamicDispatch`).

## [0.1.0] - 2026-11-06

### Added
- Initial monorepo release (`@syferit/core`, `@syferit/vite-plugin`, `@syferit/cli`).
- Deterministic PRNG engine for build-time polymorphism.
- Zero-config Vite build plugin (`@syferit/vite-plugin`).
- Universal standalone CLI (`@syferit/cli`).
