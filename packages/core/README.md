<p align="center">
  <a href="https://syferit.soltrixstudios.com">
    <img src="https://syferit.soltrixstudios.com/icon.png" alt="Syferit Logo" width="80" height="80" />
  </a>
</p>

<h1 align="center">@syferit/core</h1>

<p align="center">
  <strong>Core AST Transformation, RNS-ARX Entanglement &amp; Polymorphic Micro-VM Engine (v2.2.0)</strong><br>
  <em>&ldquo;Don&apos;t Just Ship it. Syferit.&rdquo;</em>
</p>

> Part of the **[Syferit](https://syferit.soltrixstudios.com)** code defense framework by **[Soltrix Studios](https://soltrixstudios.com)**.

---

## Installation

```bash
npm i @syferit/core
```

## Quickstart

```typescript
import { protect, SyferitEngine } from '@syferit/core';

// Default zero-leak protection (100% Free & uncapped, no license key needed)
const result = protect('function verifyLicense(key) { return key === 0x4B3A; }', {
  preset: 'max'
});

console.log(result.code);

// Pro/Enterprise (`white-label` entitlement via `SYFERIT_LICENSE_KEY` or `licenseKey`)
const engine = new SyferitEngine({
  preset: 'max',
  licenseKey: process.env.SYFERIT_LICENSE_KEY,
  watermark: 'Proprietary to Acme Corp. All rights reserved.' // Or stealth: true for anonymous output
});
const hardened = engine.transform(sourceCode, 'pricing.ts');
```

## Features

- **Zero-Leak Out-of-the-Box Protection:** Strips readable user variables, built-in APIs (`Math.imul`, `Date.now`, `TextDecoder`, etc.), and internal tags (`_rns_`, `_vm_`, `SEAL_*`) across every preset while keeping legacy `domainProfile` aliases silently supported.
- **v2.0 RNS-ARX & Point-Function Branching:** Splits secret constants across non-linear modular channels and defeats SMT solvers (Microsoft Z3, Bitwuzla).
- **Polymorphic Micro-VM & Cyclic Control Flow:** Compiles sensitive values into per-build synthetic bytecode with zero static call edges.
- **Custom Watermarks, Stealth & 100% Equivalence:** Welds either the default Soltrix/DMCA attribution, a custom `watermark`, or an anonymous `stealth: true` nonce directly into runtime key derivation with zero runtime dependencies.

## Documentation & Support

- **Official Website:** [https://syferit.soltrixstudios.com](https://syferit.soltrixstudios.com)
- **Source Repository:** [https://github.com/soltrix-studios/syferit](https://github.com/soltrix-studios/syferit)
- **Issues & Discussions:** [https://github.com/soltrix-studios/syferit/issues](https://github.com/soltrix-studios/syferit/issues)

## License

[Apache-2.0](https://github.com/soltrix-studios/syferit/blob/main/LICENSE) © 2026 Soltrix Studios
