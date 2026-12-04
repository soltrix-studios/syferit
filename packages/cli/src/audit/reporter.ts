import type { AuditFinding, AuditSeverity, AuditSummaryReport, AuditVerdict } from './types.js';

function padRight(str: string, width: number): string {
  return str.length >= width ? str.slice(0, width) : str + ' '.repeat(width - str.length);
}

function padLeft(str: string, width: number): string {
  return str.length >= width ? str.slice(0, width) : ' '.repeat(width - str.length) + str;
}

function badgeForVerdict(verdict: AuditVerdict): string {
  switch (verdict) {
    case 'CRACKED': return '[CRACKED] ';
    case 'WEAK': return '[WEAK]    ';
    case 'MODERATE': return '[MODERATE]';
    case 'HARDENED': return '[HARDENED]';
  }
}

function severityRank(sev: AuditSeverity): number {
  switch (sev) {
    case 'CRITICAL': return 0;
    case 'HIGH': return 1;
    case 'MEDIUM': return 2;
    case 'LOW': return 3;
    case 'INFO': return 4;
  }
}

export function formatAuditReport(summary: AuditSummaryReport, options: { quiet?: boolean } = {}): string {
  const lines: string[] = [];
  const t = summary.totals;

  if (!options.quiet) {
    lines.push('');
    lines.push('  ===============================================================================');
    lines.push('  SYFERIT AUDIT v2 // READ-ONLY RESILIENCE & AI-EXPOSURE AUDITOR');
    lines.push('  ===============================================================================');
    lines.push(`  Target          : ${summary.target}`);
    lines.push(`  Overall Score   : ${summary.overallScore}/100  ${badgeForVerdict(summary.overallVerdict)}  Est. Break: ${summary.estimatedBreakTime}`);
    lines.push(`  Files Audited   : ${t.filesScanned} (${t.crackedCount} cracked, ${t.weakCount} weak, ${t.moderateCount} moderate, ${t.hardenedCount} hardened)`);
    lines.push(`  Audit Duration  : ${summary.durationMs}ms`);
    lines.push('  -------------------------------------------------------------------------------');
    lines.push(
      `  Weakness Metrics: Consts Folded=${t.constantsFolded} | Keys Broken=${t.keysResolved} | Strings Decrypted=${t.stringsDecrypted}`
    );
    lines.push(
      `                    MBA Collapsed=${t.mbaCollapsed} | Predicates=${t.opaquePredicatesDefeated} | Dead Branches=${t.deadBranchesPruned}`
    );
    lines.push(
      `                    Proxies Inlined=${t.proxiesInlined} | CFF Unflattened=${t.cffUnflattened} | Packers Unpacked=${t.packersUnpacked} | Dead Helpers=${t.deadHelpersRemoved}`
    );
    lines.push(
      `                    Secrets Leaked=${t.secretsLeaked} | Patchable Gates=${t.patchableGates} | Crypto Sigs=${t.cryptoSignatures}`
    );
    lines.push('  ===============================================================================');
    lines.push('');
  }

  const sortedFiles = [...summary.files].sort((a, b) => a.score - b.score);
  lines.push('  PER-FILE RESILIENCE SCORECARD (worst first):');
  lines.push('  -------------------------------------------------------------------------------');
  for (const f of sortedFiles) {
    const scoreStr = padLeft(`${f.score}/100`, 7);
    const kindStr = padRight(f.targetType, 15);
    const nameStr = padRight(f.relPath, 32);
    const keyBits: string[] = [];
    if (f.metrics.keysResolved > 0) keyBits.push(`keys=${f.metrics.keysResolved}`);
    if (f.metrics.zeroOffsetConstants > 0) keyBits.push(`+0=${f.metrics.zeroOffsetConstants}`);
    if (f.metrics.constantsFolded > 0) keyBits.push(`folded=${f.metrics.constantsFolded}`);
    if (f.metrics.stringsDecrypted > 0) keyBits.push(`str=${f.metrics.stringsDecrypted}`);
    if (f.metrics.proxiesInlined > 0) keyBits.push(`proxy=${f.metrics.proxiesInlined}`);
    if (f.metrics.cffUnflattened > 0) keyBits.push(`cff=${f.metrics.cffUnflattened}`);
    if (f.metrics.packersUnpacked > 0) keyBits.push(`unpack=${f.metrics.packersUnpacked}`);
    if (f.metrics.deadHelpersRemoved > 0) keyBits.push(`pruned=${f.metrics.deadHelpersRemoved}`);
    if (f.metrics.mbaCollapsed > 0) keyBits.push(`mba=${f.metrics.mbaCollapsed}`);
    if (f.metrics.secretsLeaked > 0) keyBits.push(`LEAKS=${f.metrics.secretsLeaked}`);
    if (f.metrics.archiveEntriesAudited && f.metrics.archiveEntriesAudited > 0) {
      keyBits.push(`entries=${f.metrics.archiveEntriesAudited}`);
    }
    if (f.metrics.aiReconstructionRisk && (f.metrics.aiReconstructionRisk === 'CRITICAL' || f.metrics.aiReconstructionRisk === 'HIGH')) {
      keyBits.push(`ai=${f.metrics.aiReconstructionRisk}`);
    }
    const detail = keyBits.length > 0 ? keyBits.join(' ') : f.estimatedBreakTime;
    lines.push(`  ${badgeForVerdict(f.verdict)} ${scoreStr}  ${kindStr}  ${nameStr}  ${detail}`);
  }
  lines.push('');

  const sortedFindings: AuditFinding[] = [...summary.findings].sort(
    (a, b) => severityRank(a.severity) - severityRank(b.severity)
  );
  const topFindings = sortedFindings.slice(0, 35);

  if (topFindings.length === 0) {
    lines.push('  FINDINGS: Zero exploitable weaknesses detected.');
  } else {
    lines.push(`  VULNERABILITY FINDINGS (${sortedFindings.length} total, showing top ${topFindings.length}):`);
    lines.push('  -------------------------------------------------------------------------------');
    for (const f of topFindings) {
      const loc = f.line ? `${f.file}:${f.line}` : f.file;
      lines.push(`  [${f.severity}] ${f.title}`);
      lines.push(`    File        : ${loc}`);
      lines.push(`    Attack      : ${f.vector}`);
      if (f.evidence) {
        lines.push(`    Evidence    : ${f.evidence}`);
      }
      lines.push(`    Fix         : ${f.remediation}`);
      lines.push('');
    }
  }

  return lines.join('\n');
}
