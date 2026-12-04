export type AuditSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';

export type AuditVerdict = 'CRACKED' | 'WEAK' | 'MODERATE' | 'HARDENED';

export type AuditTargetType =
  | 'javascript'
  | 'wasm'
  | 'python'
  | 'python-bytecode'
  | 'native-source'
  | 'llvm-ir'
  | 'compiled-binary'
  | 'archive'
  | 'sourcemap';

export interface AuditFinding {
  id: string;
  code: string;
  severity: AuditSeverity;
  category:
    | 'secret-leak'
    | 'constant-folding'
    | 'key-recovery'
    | 'opaque-predicate'
    | 'mba-collapse'
    | 'control-flow'
    | 'dead-guard'
    | 'fingerprint'
    | 'metadata'
    | 'license-gate'
    | 'sourcemap'
    | 'binary-exposure'
    | 'crypto-signature'
    | 'client-trust'
    | 'ai-risk'
    | 'packer'
    | 'archive-exposure';
  file: string;
  title: string;
  vector: string;
  evidence?: string;
  remediation: string;
  line?: number;
}

export interface AttackMetrics {
  constantsFolded: number;
  zeroOffsetConstants: number;
  stringsDecrypted: number;
  keysResolved: number;
  deadBranchesPruned: number;
  opaquePredicatesDefeated: number;
  mbaCollapsed: number;
  tautologiesEliminated: number;
  proxiesInlined: number;
  cffUnflattened: number;
  packersUnpacked: number;
  deadHelpersRemoved: number;
  linearControlFlowNodes: number;
  dispatchTablesDetected: number;
  unwiredDispatchTables: number;
  astCollapsePct: number;
  wasmOptCollapsePct?: number;
  secretsLeaked: number;
  patchableGates: number;
  fingerprintsFound: string[];
  cryptoSignatures: string[];
  aiReconstructionRisk?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  archiveEntriesAudited?: number;
  sectionEntropies?: Record<string, number>;
  hasBrTable?: boolean;
  hasCallIndirect?: boolean;
  hasStartSection?: boolean;
  hasImportedMutableGlobal?: boolean;
  maxEntropy?: number;
}

export interface FileAuditReport {
  filePath: string;
  relPath: string;
  targetType: AuditTargetType;
  bytes: number;
  score: number;
  verdict: AuditVerdict;
  estimatedBreakTime: string;
  durationMs: number;
  metrics: AttackMetrics;
  findings: AuditFinding[];
}

export interface AuditTotals {
  filesScanned: number;
  crackedCount: number;
  weakCount: number;
  moderateCount: number;
  hardenedCount: number;
  criticalFindings: number;
  highFindings: number;
  mediumFindings: number;
  lowFindings: number;
  constantsFolded: number;
  stringsDecrypted: number;
  keysResolved: number;
  mbaCollapsed: number;
  opaquePredicatesDefeated: number;
  deadBranchesPruned: number;
  proxiesInlined: number;
  cffUnflattened: number;
  packersUnpacked: number;
  deadHelpersRemoved: number;
  cryptoSignatures: number;
  secretsLeaked: number;
  patchableGates: number;
}

export interface AuditSummaryReport {
  target: string;
  generatedAt: string;
  durationMs: number;
  overallScore: number;
  overallVerdict: AuditVerdict;
  estimatedBreakTime: string;
  totals: AuditTotals;
  files: FileAuditReport[];
  findings: AuditFinding[];
}

export interface AuditOptions {
  exclude?: string[];
  minScore?: number;
  ci?: boolean;
  failOnCritical?: boolean;
  jsonOut?: string | boolean;
  quiet?: boolean;
}
