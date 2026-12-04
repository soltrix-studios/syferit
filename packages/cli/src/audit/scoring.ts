import type { AttackMetrics, AuditFinding, AuditTargetType, AuditVerdict } from './types.js';

export function getVerdict(score: number): AuditVerdict {
  if (score < 30) return 'CRACKED';
  if (score < 55) return 'WEAK';
  if (score < 80) return 'MODERATE';
  return 'HARDENED';
}

export function estimateBreakTime(score: number): string {
  if (score < 15) return '< 1 min (automated)';
  if (score < 30) return '1 - 5 mins (automated script)';
  if (score < 45) return '5 - 30 mins (semi-automated)';
  if (score < 55) return '30 - 120 mins (manual + AST)';
  if (score < 70) return 'Several hours (manual RE)';
  if (score < 80) return '1 - 3 days (deep analysis)';
  if (score < 90) return 'Multi-day (manual VM/CFG RE)';
  return 'Resists automated + casual RE';
}

export function scoreFileReport(
  targetType: AuditTargetType,
  metrics: AttackMetrics,
  findings: AuditFinding[]
): { score: number; verdict: AuditVerdict; estimatedBreakTime: string } {
  let score = 100;
  let hardCap = 100;

  // 1. Secret and Source Map Exposure (Immediate Critical Caps)
  if (metrics.secretsLeaked > 0) {
    const penalty = Math.min(75, 55 + (metrics.secretsLeaked - 1) * 10);
    score -= penalty;
    const hasDecrypted = findings.some(f => f.code.startsWith('DECRYPTED_'));
    hardCap = Math.min(hardCap, hasDecrypted ? 20 : 25);
  }

  const hasSourceMap = findings.some(f => f.category === 'sourcemap');
  if (hasSourceMap) {
    score -= 60;
    hardCap = Math.min(hardCap, 25);
  }

  // 2. Client-Trust Vulnerabilities & Exposed Archives
  const clientTrustCrit = findings.filter(f => f.category === 'client-trust' && f.severity === 'CRITICAL').length;
  const clientTrustHigh = findings.filter(f => f.category === 'client-trust' && f.severity === 'HIGH').length;
  if (clientTrustCrit + clientTrustHigh > 0) {
    score -= Math.min(45, (clientTrustCrit + clientTrustHigh) * 20);
    hardCap = Math.min(hardCap, 35);
  }

  const archiveExposures = findings.filter(f => f.category === 'archive-exposure').length;
  if (archiveExposures > 0) {
    score -= Math.min(40, archiveExposures * 20);
    hardCap = Math.min(hardCap, 40);
  }

  // 3. Static Key Resolution
  if (metrics.keysResolved > 0) {
    score -= Math.min(45, 28 + (metrics.keysResolved - 1) * 8);
    hardCap = Math.min(hardCap, 45);
  }

  // 4. Zero-Offset Plaintext Constants
  if (metrics.zeroOffsetConstants > 0) {
    score -= Math.min(35, 25 + (metrics.zeroOffsetConstants - 1) * 2);
    hardCap = Math.min(hardCap, 35);
  }

  // 5. Packers Unpacked / Proxy Inlined / CFF Unflattened / Dead Helpers
  if (metrics.packersUnpacked > 0) {
    score -= Math.min(35, 25 + (metrics.packersUnpacked - 1) * 10);
    hardCap = Math.min(hardCap, 40);
  }
  if (metrics.proxiesInlined > 0) {
    score -= Math.min(22, 12 + metrics.proxiesInlined * 2);
  }
  if (metrics.cffUnflattened > 0) {
    score -= Math.min(28, 22 + (metrics.cffUnflattened - 1) * 6);
  }
  if (metrics.deadHelpersRemoved >= 3) {
    score -= Math.min(18, 10 + Math.floor(metrics.deadHelpersRemoved / 5));
  }

  // 6. Static Constant Folding & Strings Decrypted
  if (metrics.constantsFolded > 0) {
    score -= Math.min(28, 8 + Math.round(Math.log2(metrics.constantsFolded + 1) * 4));
  }
  if (metrics.stringsDecrypted > 0) {
    score -= Math.min(25, 10 + metrics.stringsDecrypted * 3);
  }

  // 7. Defeated Opaque Predicates & Dead Branches
  const defeatedControl = metrics.deadBranchesPruned + metrics.opaquePredicatesDefeated;
  if (defeatedControl > 0) {
    score -= Math.min(24, 8 + defeatedControl * 3);
  }

  // 8. MBA Collapse & Eliminated Tautologies
  if (metrics.mbaCollapsed > 0) {
    score -= Math.min(22, 10 + metrics.mbaCollapsed * 3);
  }
  if (metrics.tautologiesEliminated > 0) {
    score -= Math.min(20, 8 + metrics.tautologiesEliminated * 4);
  }

  // 9. Binaryen wasm-opt -O4 Collapse Ratio
  if (typeof metrics.wasmOptCollapsePct === 'number') {
    if (metrics.wasmOptCollapsePct >= 50) {
      score -= 35;
      hardCap = Math.min(hardCap, 35);
    } else if (metrics.wasmOptCollapsePct >= 25) {
      score -= 20;
    } else if (metrics.wasmOptCollapsePct >= 10) {
      score -= 8;
    }
  }

  // 10. AST Collapse Ratio
  if (metrics.astCollapsePct >= 60) {
    score -= 28;
    hardCap = Math.min(hardCap, 35);
  } else if (metrics.astCollapsePct >= 40) {
    score -= 22;
    hardCap = Math.min(hardCap, 48);
  } else if (metrics.astCollapsePct >= 20) {
    score -= 12;
  }

  // 11. Unwired Dispatch Tables & Patchable Gates
  if (metrics.unwiredDispatchTables > 0) {
    score -= Math.min(18, 12 + (metrics.unwiredDispatchTables - 1) * 3);
  }
  if (metrics.patchableGates > 0) {
    score -= Math.min(24, 15 + (metrics.patchableGates - 1) * 5);
  }
  if (findings.some(f => f.code === 'UNPROTECTED_PLAINTEXT_LOGIC')) {
    hardCap = Math.min(hardCap, 45);
  }

  // 12. Crypto Signatures & AI Risk (informational/mild penalty unless other protections collapsed)
  if (metrics.cryptoSignatures.length > 0) {
    score -= Math.min(10, metrics.cryptoSignatures.length * 3);
  }
  if (metrics.aiReconstructionRisk === 'CRITICAL') {
    score -= 10;
  } else if (metrics.aiReconstructionRisk === 'HIGH') {
    score -= 5;
  }

  // 13. Structural / Metadata / Binary Exposure Findings
  const skipCategories = new Set([
    'secret-leak',
    'license-gate',
    'key-recovery',
    'mba-collapse',
    'opaque-predicate',
    'constant-folding',
    'client-trust',
    'archive-exposure',
    'crypto-signature',
    'ai-risk',
    'packer'
  ]);
  const structuralHighs = findings.filter(f => f.severity === 'HIGH' && !skipCategories.has(f.category)).length;
  const structuralCriticals = findings.filter(
    f => f.severity === 'CRITICAL' && !skipCategories.has(f.category) && f.category !== 'sourcemap'
  ).length;
  const mediumStructural = findings.filter(
    f => f.severity === 'MEDIUM' && f.category !== 'fingerprint' && f.category !== 'ai-risk'
  ).length;

  score -= Math.min(35, structuralCriticals * 18 + structuralHighs * 10);
  score -= Math.min(12, mediumStructural * 4);
  if (metrics.fingerprintsFound.length > 0) {
    score -= Math.min(8, metrics.fingerprintsFound.length * 2);
  }

  if (
    targetType === 'wasm' &&
    metrics.hasImportedMutableGlobal &&
    metrics.hasBrTable &&
    metrics.keysResolved === 0 &&
    metrics.secretsLeaked === 0
  ) {
    score = Math.min(100, score + 4);
  }

  const finalScore = Math.max(0, Math.min(hardCap, Math.round(score)));
  const verdict = getVerdict(finalScore);
  const estimatedBreakTime = estimateBreakTime(finalScore);
  return { score: finalScore, verdict, estimatedBreakTime };
}
