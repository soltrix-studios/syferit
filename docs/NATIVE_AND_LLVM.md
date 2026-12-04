# Native C, C++, Rust, C#, Mobile (Android / iOS / Flutter) & LLVM Protection Guide

Syferit provides comprehensive protection for native, managed, and mobile compiled software (`.c`, `.cpp`, `.rs`, `.cs` C# / .NET / Unity, `.kt` Kotlin, `.java` Java, `.swift` Swift, `.dart` Flutter/Dart, and `.ll` LLVM Intermediate Representation) alongside web and WebAssembly applications.

---

## 🛡️ Defending Native Binaries in the AI Era

Historically, compiling proprietary software into native machine code (`x86_64` or `ARM64` executables, `.dll`, `.so`, `.dylib`, or mobile `.apk`/`.ipa` binaries) offered a strong barrier against casual inspection.

**Today, autonomous AI reverse-engineering pipelines have dramatically lowered that barrier:**
1. **Automated Decompiler Bridges:** AI agents connect directly to industry-standard decompilers (such as Ghidra, IDA Pro, Binary Ninja, and Radare2 via MCP servers) to lift native binaries into clean C-like pseudocode automatically.
2. **Static Binary Relinking & Porting:** Automated tools disassemble compiled binaries, identify standard library boundaries, and recompile proprietary logic for unauthorized platforms.
3. **String & Symbol Cross-Referencing:** Plaintext constants and string tables inside `.rodata` / `.rdata` allow automated scripts to pinpoint licensing checks, pricing formulas, and cryptographic keys in seconds.

**Syferit protects your native C, C++, and Rust codebases before or during compilation, neutralizing automated decompilers and AI agents while preserving full native execution speed.**

---

## ⚡ Two Flexible Integration Modes

Syferit supports two complementary workflows for native applications so you can protect code regardless of your compiler toolchain:

### Mode 1: Universal Source & IR CLI Protection (`@syferit/cli` / `@syferit/llvm`)
Works out-of-the-box with **any compiler** (MSVC, GCC, Clang, `rustc`, Android NDK, and Apple Xcode) with zero C++ plugin dependencies:

```bash
# Protect an entire native C/C++, Rust, or LLVM IR directory prior to compilation
npx @syferit/cli protect ./src-native --out ./src-protected
```

Or protect individual files directly:

```bash
# Protect a C++ source file
npx @syferit/cli protect ./src/engine.cpp --out ./build/engine.protected.cpp

# Protect a Rust module
npx @syferit/cli protect ./src/lib.rs --out ./build/lib.protected.rs

# Protect a C# (.NET / Unity) source file
syferit protect ./Assets/Scripts/LicenseManager.cs --out ./build/LicenseManager.cs --preset max

# Protect Android (Kotlin / Java), iOS (Swift), or Flutter (Dart) source files
syferit protect ./app/src/main/java/com/example/BillingGuard.kt --preset max
syferit protect ./ios/App/EnclaveSigner.swift --preset max
syferit protect ./lib/license_bloc.dart --preset max

# Protect an LLVM IR (.ll) module
npx @syferit/cli protect ./build/module.ll --out ./build/module.protected.ll
```

---

### Mode 2: Native Clang / Rustc Compiler Pass Plugin (`libSyferitPass`)
For teams using LLVM-based toolchains (`clang`, `clang++`, `rustc`, or `opt`), Syferit also includes a native C++17 LLVM PassManager plugin located in `llvm/`.

#### Building the Native Pass Plugin
```bash
cmake -S llvm -B llvm/build -DCMAKE_BUILD_TYPE=Release
cmake --build llvm/build --config Release
```

#### Using with Clang / Clang++
```bash
clang++ -O2 -fpass-plugin=./llvm/build/libSyferitPass.so src/engine.cpp -o bin/engine
```

#### Using with Rust (`cargo`)
```bash
RUSTFLAGS="-Z llvm-plugins=./llvm/build/libSyferitPass.so" cargo build --release
```

---

## 🔧 Programmatic API (`@syferit/llvm`)

You can also integrate native source or LLVM IR protection directly into custom Node.js build scripts or CI/CD pipelines:

### Installation
```bash
npm install -D @syferit/llvm
```

### Usage Example
```ts
import fs from 'node:fs';
import { protectNativeSource, protectLlvmIr } from '@syferit/llvm';

// 1. Protect C/C++, Rust, C#, Kotlin, Java, Swift, or Dart source code
const cppSource = fs.readFileSync('./src/core_engine.cpp', 'utf-8');
const protectedCpp = protectNativeSource(cppSource, {
  targetLanguage: 'cpp',
  // stealth: true, // Optional Pro/Enterprise (`white-label` via `SYFERIT_LICENSE_KEY`)
  sealing: {
    expiresAt: '2027-12-31T23:59:59Z',
    expectedLicenseHash: 'sha256-of-license-token'
  }
});
fs.writeFileSync('./build/core_engine.cpp', protectedCpp.code);

// 2. Or protect textual LLVM IR (.ll)
const irSource = fs.readFileSync('./build/module.ll', 'utf-8');
const protectedIr = protectLlvmIr(irSource, {
  // stealth: true // Optional Pro/Enterprise (`white-label` via `SYFERIT_LICENSE_KEY`)
});
fs.writeFileSync('./build/module.protected.ll', protectedIr.code);
```

---

## 🔒 Key Defensive Capabilities

* **Inside-Function AST Span Targeting (v2.2.0):** Restricts string and integer transformations strictly to valid function bodies so namespace/class declarations and adjacent multi-string expressions compile cleanly across MSVC/Roslyn (`csc`), GCC, Clang, `rustc`, `javac`, `kotlinc`, `swiftc`, and `dart`.
* **Optimizer-Resistant Volatile Barriers & 5-Variable MBA (v2.2.0):** Eliminates statically foldable arithmetic tautologies (`sub %x, %x`, `_arx - _arx`) in favor of key-coupled 5-variable Mixed Boolean-Arithmetic identities, compiler `volatile` memory/register barriers, and encrypted hex byte arrays.
* **Cross-Language Stealth & Offline Sealing (v2.2.0):** Supports `stealth: true` (`--stealth`) and `sealing` expiration/license enforcement consistently across LLVM IR and every supported native and managed language target.
* **Load-Bearing Statutory Attestation:** Optionally embeds compiler-retained legal attestation markers directly into read-only data segments so they resist dead-code elimination.
* **Cross-Reference (XREF) Shielding:** Protects sensitive string literals and numeric constants so static `strings` scans and decompiler cross-reference graphs in Ghidra, IDA Pro, ILSpy, and JADX cannot locate critical business logic.
