// [Protected by Soltrix Studios | Syferit Code Defense Engine | https://syferit.soltrixstudios.com]
export type ProtectionPreset = 'max' | 'standard' | 'hardened' | 'maximum' | 'v2-quantum-rns';
export interface SyferitSealingOptions {
  allowedDomains?: readonly string[];
  expiresAt?: number | string;
  licenseKeyEnv?: string;
  licenseToken?: string;
  expectedLicenseHash?: string;
}
export interface SyferitOptions {
  preset?: ProtectionPreset;
  rnsArxEntanglement?: boolean;
  stealth?: boolean;
  watermark?: string;
  licenseKey?: string;
  stripFootprints?: boolean;
  controlFlowFlattening?: boolean;
  sealing?: SyferitSealingOptions;
  seed?: number | string | null;
  mode?: 'development' | 'production';
  domainProfile?: 'saas' | 'fintech' | 'security' | 'gaming';
  customDictionary?: readonly string[];
  entanglementIntensity?: number;
  architecturalGaslighting?: boolean;
  electronIpcPoisoning?: boolean;
  dynamicDispatch?: boolean;
}
export interface TransformResult {
  code: string;
  map?: any;
  transformedCount: number;
  seedUsed: number;
}
export declare class SyferitEngine {
  constructor(options?: SyferitOptions);
  transform(sourceCode: string, filename?: string): TransformResult;
}
export declare function protect(code: string, options?: SyferitOptions, id?: string): TransformResult;
export type SyferitTier = 'free' | 'pro' | 'enterprise';
export type SyferitEntitlement = 'white-label' | 'syfmap-decoder' | 'compliance-reports' | 'private-dialect';
export interface SyferitLicensePayload {
  v: 1;
  id: string;
  org: string;
  tier: 'pro' | 'enterprise';
  features: readonly SyferitEntitlement[];
  iat: number;
  exp?: number | null;
}
export type SyferitLicenseFailureReason =
  | 'missing'
  | 'malformed'
  | 'invalid_signature'
  | 'expired'
  | 'not_yet_valid'
  | 'unsupported_version';
export interface SyferitLicenseVerificationResult {
  valid: boolean;
  tier: SyferitTier;
  entitlements: SyferitEntitlement[];
  payload?: SyferitLicensePayload;
  reason?: SyferitLicenseFailureReason;
  expiresAt?: string;
}
export type SyferitLicenseErrorCode =
  | 'SYFERIT_LICENSE_REQUIRED'
  | 'SYFERIT_LICENSE_INVALID'
  | 'SYFERIT_LICENSE_EXPIRED'
  | 'SYFERIT_ENTITLEMENT_MISSING';
export declare class SyferitLicenseError extends Error {
  readonly code: SyferitLicenseErrorCode;
  readonly entitlement: SyferitEntitlement;
  readonly reason: SyferitLicenseFailureReason | 'entitlement_missing';
  constructor(
    message: string,
    code: SyferitLicenseErrorCode,
    entitlement: SyferitEntitlement,
    reason: SyferitLicenseFailureReason | 'entitlement_missing'
  );
}
export declare function getSoltrixPublicKeyDer(): Uint8Array;
export declare function resolveLicenseKey(explicitKey?: string): string | undefined;
export declare function verifyLicenseKey(
  rawToken?: string,
  options?: { publicKey?: Uint8Array | string | object; nowSec?: number }
): SyferitLicenseVerificationResult;
export declare function getLicenseStatus(explicitKey?: string): SyferitLicenseVerificationResult;
export declare function hasEntitlement(entitlement: SyferitEntitlement, explicitKey?: string): boolean;
export declare function requireEntitlement(
  entitlement: SyferitEntitlement,
  featureLabel: string,
  explicitKey?: string
): SyferitLicensePayload;
