// [Protected by Soltrix Studios | Syferit Code Defense Engine | https://syferit.soltrixstudios.com]
import type {
  SyferitOptions,
  SyferitTier,
  SyferitEntitlement,
  SyferitLicensePayload,
  SyferitLicenseVerificationResult,
  SyferitLicenseFailureReason,
  SyferitLicenseErrorCode
} from '@syferit/core';
import {
  getLicenseStatus,
  verifyLicenseKey,
  hasEntitlement,
  requireEntitlement,
  resolveLicenseKey,
  SyferitLicenseError
} from '@syferit/core';
export {
  getLicenseStatus,
  verifyLicenseKey,
  hasEntitlement,
  requireEntitlement,
  resolveLicenseKey,
  SyferitLicenseError,
  type SyferitTier,
  type SyferitEntitlement,
  type SyferitLicensePayload,
  type SyferitLicenseVerificationResult,
  type SyferitLicenseFailureReason,
  type SyferitLicenseErrorCode
};
export interface CliProtectOptions extends SyferitOptions {
  out?: string;
  recursive?: boolean;
  quiet?: boolean;
  exclude?: string[];
  dryRun?: boolean;
  cache?: boolean;
  cacheDir?: string;
  parallel?: boolean;
}
export interface SyferitConfigFile {
  target?: string;
  out?: string;
  preset?: SyferitOptions['preset'];
  domainProfile?: SyferitOptions['domainProfile'];
  seed?: SyferitOptions['seed'];
  stealth?: boolean;
  watermark?: string;
  exclude?: string[];
  quiet?: boolean;
  cache?: boolean;
}
export interface AuditOptions {
  exclude?: string[];
  minScore?: number;
  ci?: boolean;
  failOnCritical?: boolean;
  jsonOut?: string | boolean;
  quiet?: boolean;
}
export interface AuditSummaryReport {
  target: string;
  overallScore: number;
  overallVerdict: 'CRACKED' | 'WEAK' | 'MODERATE' | 'HARDENED';
  estimatedBreakTime: string;
  durationMs: number;
}
export declare function loadSyferitConfig(cwd?: string): SyferitConfigFile | null;
export declare function protectFile(filePath: string, outPath?: string, options?: SyferitOptions): { transformed: boolean };
export declare function protectDirectory(dirPath: string, outDir?: string, options?: SyferitOptions): { filesProcessed: number; filesTransformed: number };
export declare function protectDirectoryParallel(
  dirPath: string,
  outDir?: string,
  options?: CliProtectOptions
): Promise<{ filesProcessed: number; filesTransformed: number; cacheHits: number; workersUsed: number }>;
export declare function auditFile(filePath: string, options?: AuditOptions, baseDir?: string): any;
export declare function auditDirectory(dirPath: string, options?: AuditOptions): AuditSummaryReport;
export declare function auditTarget(targetPath: string, options?: AuditOptions): AuditSummaryReport;
export declare function initTreeSitter(langs?: string[]): Promise<string[]>;
export declare function isTreeSitterReady(lang?: string): boolean;
export declare function auditFileAsync(filePath: string, options?: AuditOptions, baseDir?: string): Promise<any>;
export declare function auditTargetAsync(targetPath: string, options?: AuditOptions): Promise<AuditSummaryReport>;
export declare function formatAuditReport(summary: AuditSummaryReport, options?: { quiet?: boolean }): string;
