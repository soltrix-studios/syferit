# Configuration Reference

Syferit provides intuitive, production-ready defaults while offering granular options for tailoring protection across environments.

---

## Syferit Options (`SyferitOptions`)

```ts
import type { SyferitOptions } from '@syferit/core';

const config: SyferitOptions = {
  mode: 'production',
  preset: 'max',
  seed: null,
  entanglementIntensity: 1.0,
  architecturalGaslighting: true,
  electronIpcPoisoning: false,
  dynamicDispatch: true,
  rnsArxEntanglement: true,
  stealth: false,
  watermark: undefined,
  stripFootprints: true,
  controlFlowFlattening: true
};
```

---

## Detailed Option Descriptions

### `preset`
* **Type:** `'max' | 'standard' | 'hardened' | 'maximum' | 'v2-quantum-rns'`
* **Default:** `'max'` (when omitted in CLI or `syferit init`)
* **Description:** Selects the preset balance between transformation speed, execution performance, and anti-analysis resilience:
  * `'max'` *(default)*: Full Syferit defense activating non-linear RNS-ARX residue entanglement, runtime-coupled key derivation, zero-offset literal elimination, cryptographic point-function branching, polymorphic Micro-VM virtualization, switch control-flow flattening, dynamic dispatch tables, opaque symbol mangling, and built-in API footprint stripping.
  * `'standard'`: Balanced performance and lighter logic entanglement (`entanglementIntensity: 0.6`, lighter call-graph and arithmetic protection).
  * *Legacy Aliases*: `'hardened'`, `'maximum'`, and `'v2-quantum-rns'` remain silently accepted and map directly to `'max'` for seamless backwards compatibility.

### `rnsArxEntanglement`
* **Type:** `boolean`
* **Default:** `true` (for `'max'` and legacy aliases; `false` for `'standard'`)
* **Description:** Enables Syferit non-linear residue constant splitting, cryptographic point-function branch gates, and polymorphic Micro-VM constant virtualization.

### `mode`
* **Type:** `'development' | 'production'`
* **Default:** `'production'`
* **Description:** Controls whether protection is active. In `development`, transforms are bypassed to ensure maximum hot-module replacement (HMR) and debugging speed. In `production`, full protection is applied.

### `watermark` *(Pro/Enterprise `white-label`)*
* **Type:** `string | undefined`
* **Default:** `undefined`
* **Description:** Embeds your own custom copyright, legal, or security compliance notice (e.g. `"Proprietary to Acme Corp. All rights reserved."`) inside a sanitized top header banner and cryptographically welds it directly into the runtime RNS-ARX key derivation (`--watermark "<notice>"`). Completely replaces the default Soltrix Studios / Syferit DMCA attribution; stripping or editing the watermark string breaks runtime execution. Requires a Pro/Enterprise offline license key (`SYFERIT_LICENSE_KEY` or `options.licenseKey`); all default protection stays 100% free and uncapped without a key.

### `stealth` *(Pro/Enterprise `white-label`)*
* **Type:** `boolean`
* **Default:** `false`
* **Description:** Removes the default Soltrix Studios / Syferit header banner and DMCA notice completely so protected output carries zero tool attribution (`--stealth`). Key derivation uses an anonymous per-function cryptographic attestation nonce instead. Requires a Pro/Enterprise offline license key (`SYFERIT_LICENSE_KEY` or `options.licenseKey`). Note that user variables, built-in APIs, and internal helper/error tags are already anonymized out of the box even when `stealth` is `false`.

### `licenseKey`
* **Type:** `string | undefined`
* **Default:** Checks `SYFERIT_LICENSE_KEY`, `SYFERIT_ENTERPRISE_KEY`, and `SYFERIT_LICENSE_FILE`
* **Description:** Optional explicit offline Ed25519 license key (`SYF1.<payload>.<signature>`) for commercial entitlements (`white-label`, `syfmap-decoder`, `compliance-reports`, `private-dialect`). Not needed for default Free protection or `syferit audit`.

### `stripFootprints`
* **Type:** `boolean`
* **Default:** `true` across all presets
* **Description:** Performs Stage A opaque identifier mangling (compressing user locals, positional parameters, and internal helpers to randomized `_xxx` symbols) and Stage B API footprint stripping (replacing readable built-in JS APIs, property keys, and `typeof` strings such as `Math.imul`, `Math.round`, `String.fromCharCode`, `Date.now`, `performance.now`, `Reflect.has`, `Error`, `Uint8Array`, `TextDecoder`, `JSON`, `WebAssembly`, `.charCodeAt`, `.map`, `.push`, `.pop`, `.length`, `"number"`, and `"object"` with direct module-top cached aliases decoded once at load time).

### `domainProfile` *(Optional Legacy Alias)*
* **Type:** `'saas' | 'fintech' | 'security' | 'gaming'`
* **Default:** `'saas'`
* **Description:** Optional backwards-compatible alias kept so existing configurations continue working without changes. Because v2.2 strips readable user variables and tactical labels out of the box across every build, choosing a domain profile is no longer required.

### `seed`
* **Type:** `number | string | null | undefined`
* **Default:** `null` (auto-generates a fresh, unguessable CSPRNG UUIDv4 per build)
* **Description:** Sets the polymorphic seed for this build. When left as `null`, `""`, or omitted, Syferit generates a cryptographically random UUIDv4 on every build so no two deployments share the same AST structure or keys. Set an explicit non-empty string or integer (e.g. `seed: 42` or `seed: "ci-build-12"`) only if you require reproducible, deterministic output for debugging.

### `entanglementIntensity`
* **Type:** `number` (between `0.0` and `1.0`)
* **Default:** `1.0` in `'max'` (`0.6` in `'standard'`)
* **Description:** Sets the proportion of candidate functions to protect. Set to `1.0` for comprehensive protection, or lower for selective protection on performance-constrained runtimes.

### `architecturalGaslighting`
* **Type:** `boolean`
* **Default:** `true`
* **Description:** Injects mathematical and structural decoys into guarded execution paths so automated AI reverse-engineering agents cannot cleanly isolate proprietary algorithms.

### `dynamicDispatch`
* **Type:** `boolean`
* **Default:** `true` (in `'max'`)
* **Description:** Flattens direct function-to-function static call edges into indexed polymorphic dispatch tables with randomized opaque names, breaking static call-graph reconstruction.

### `customDictionary`
* **Type:** `string[]`
* **Default:** `[]`
* **Description:** Optional list of custom vocabulary stems supplied explicitly by the user for legacy custom symbol tables. User variable names from your protected source code are never harvested automatically into outputs.

### `electronIpcPoisoning`
* **Type:** `boolean`
* **Default:** `true` (in `'max'` and `@syferit/electron`)
* **Description:** Injects opaque cross-boundary dispatch noise designed to confound automated Electron static inspectors.

### `controlFlowFlattening`
* **Type:** `boolean`
* **Default:** `true` (for `'max'` and legacy aliases; `false` for `'standard'`)
* **Description:** Rewrites linear function control flow into key-coupled XOR switch state machines paired with wired `DynamicDispatcher` state transitions.

### `sealing` (`SyferitSealingOptions`)
* **Type:** `SyferitSealingOptions | undefined`
* **Default:** `undefined`
* **Description:** Binds protected output to offline runtime constraints without external network calls:
  * `allowedDomains?: readonly string[]`: Restrict browser/host execution to authorized hostnames or domains.
  * `expiresAt?: number | string`: Enforce an offline Unix timestamp or ISO date expiration bound.
  * `licenseToken?: string`: Require or bind an offline license token value.
  * `licenseKeyEnv?: string`: Environment variable holding the runtime license token (defaults to `'__SYFERIT_LICENSE__'`).
  * `expectedLicenseHash?: string`: SHA-256 hex digest validated against the active runtime license token.

---

## Function-Level Pragmas

Control transformation granularity per function inside JS/TS source files:
* `// @syferit-protect`: Opt in sensitive functions when operating selectively.
* `// @syferit-ignore`: Exclude latency-critical hot-path functions (such as 60 FPS animation ticks) from heavy transforms.
* `// @syferit-max`: Force maximum RNS-ARX, Micro-VM, and switch CFF hardening on individual functions regardless of global preset.
