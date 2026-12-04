// [Protected by Soltrix Studios | Syferit Code Defense Engine | https://syferit.soltrixstudios.com]
export interface WasmProtectionOptions {
  seed?: number | string | null;
  injectLegalInoculation?: boolean;
  scrambleCustomSections?: boolean;
  poisonWATDisassembly?: boolean;
  domainProfile?: 'saas' | 'fintech' | 'security' | 'gaming';
  stealth?: boolean;
  licenseKey?: string;
  importKeyGlobal?: boolean;
}
export interface WasmTransformResult {
  binary: Uint8Array;
  sectionsProtected: number;
  inoculationInjected: boolean;
  originalSize: number;
  protectedSize: number;
  runtimeSeed?: number;
}
export declare class SyferitWasmEngine {
  constructor(options?: WasmProtectionOptions);
  protect(binaryBuffer: Uint8Array): WasmTransformResult;
}
export declare function protectWasm(binary: Uint8Array, options?: WasmProtectionOptions): WasmTransformResult;
