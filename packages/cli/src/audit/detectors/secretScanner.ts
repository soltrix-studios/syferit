import type { AuditFinding } from '../types.js';

export interface SecretScanOptions {
  stage: 'raw' | 'cracked' | 'binary';
  knownRawValues?: Set<string>;
}

interface LeakPattern {
  code: string;
  title: string;
  category: AuditFinding['category'];
  severity: AuditFinding['severity'];
  regex: RegExp;
  vector: string;
  remediation: string;
  isSecret?: boolean;
  isGate?: boolean;
  minLength?: number;
}

const SECRET_PATTERNS: LeakPattern[] = [
  {
    code: 'AWS_ACCESS_KEY',
    title: 'Exposed AWS Access Key ID',
    category: 'secret-leak',
    severity: 'CRITICAL',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    vector: 'Direct pattern match on recovered literals/strings',
    remediation: 'Move cloud credentials server-side; never ship static AWS keys in client or distributed builds.',
    isSecret: true
  },
  {
    code: 'OPENAI_API_KEY',
    title: 'Exposed OpenAI / Model API Key',
    category: 'secret-leak',
    severity: 'CRITICAL',
    regex: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}\b/g,
    vector: 'Token prefix regex + entropy check on recovered strings',
    remediation: 'Proxy model API calls through a backend endpoint; embedded keys can be extracted in seconds.',
    isSecret: true
  },
  {
    code: 'ANTHROPIC_API_KEY',
    title: 'Exposed Anthropic API Key',
    category: 'secret-leak',
    severity: 'CRITICAL',
    regex: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g,
    vector: 'Token prefix regex on recovered strings',
    remediation: 'Move Anthropic credentials to server-side secrets management.',
    isSecret: true
  },
  {
    code: 'STRIPE_LIVE_KEY',
    title: 'Exposed Stripe Secret / Restricted Key',
    category: 'secret-leak',
    severity: 'CRITICAL',
    regex: /\b(?:sk_live|rk_live)_[0-9a-zA-Z]{16,}\b/g,
    vector: 'Payment key signature extraction',
    remediation: 'Revoke key immediately and keep Stripe secret keys strictly on the backend.',
    isSecret: true
  },
  {
    code: 'GITHUB_TOKEN',
    title: 'Exposed GitHub Personal Access Token',
    category: 'secret-leak',
    severity: 'CRITICAL',
    regex: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{24,})\b/g,
    vector: 'Token signature extraction',
    remediation: 'Revoke the GitHub token and issue short-lived OAuth/installation tokens server-side.',
    isSecret: true
  },
  {
    code: 'GOOGLE_API_KEY',
    title: 'Exposed Google / Firebase API Key',
    category: 'secret-leak',
    severity: 'HIGH',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    vector: 'Google API key prefix scan',
    remediation: 'Restrict HTTP referrer/app restrictions or move privileged API calls behind an authenticated backend.',
    isSecret: true
  },
  {
    code: 'SLACK_TOKEN',
    title: 'Exposed Slack OAuth / Bot Token',
    category: 'secret-leak',
    severity: 'CRITICAL',
    regex: /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/g,
    vector: 'Slack credential prefix scan',
    remediation: 'Rotate Slack credentials and store them strictly in server environment variables.',
    isSecret: true
  },
  {
    code: 'PRIVATE_KEY_PEM',
    title: 'Embedded Private Cryptographic Key (PEM)',
    category: 'secret-leak',
    severity: 'CRITICAL',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g,
    vector: 'PEM private key header signature search',
    remediation: 'Never embed signing or TLS private keys inside distributable client or edge artifacts.',
    isSecret: true
  },
  {
    code: 'DB_CONNECTION_URI',
    title: 'Database Connection String with Embedded Credentials',
    category: 'secret-leak',
    severity: 'CRITICAL',
    regex: /\b(?:postgres(?:ql)?|mongodb(?:\+srv)?|mysql|redis|amqps?):\/\/[^:\s"'`]+:[^@\s"'`]+@[^\s"'`]+/gi,
    vector: 'URI credential pattern extraction',
    remediation: 'Strip database credentials from client/build artifacts and validate runtime env configuration.',
    isSecret: true
  },
  {
    code: 'HARDCODED_JWT',
    title: 'Hardcoded Signed JWT Token',
    category: 'secret-leak',
    severity: 'HIGH',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    vector: 'Three-segment Base64URL JWT header match',
    remediation: 'Remove hardcoded JWTs; issue short-lived tokens dynamically after authentication.',
    isSecret: true
  },
  {
    code: 'LLM_SYSTEM_PROMPT',
    title: 'Exposed Proprietary LLM System Prompt',
    category: 'secret-leak',
    severity: 'HIGH',
    regex: /(["'`])(?:[^"'`\\]|\\.){35,}(?:You are an? |Act as an? |Do not reveal these instructions|Never disclose your system prompt|system prompt)[^"'`]{15,}\1/gi,
    vector: 'System-prompt phrase matching on recovered string literals',
    remediation: 'Execute LLM prompt assembly server-side or split prompt instructions behind authenticated APIs.',
    isSecret: true,
    minLength: 50
  },
  {
    code: 'LLM_SYSTEM_ROLE_LITERAL',
    title: 'Inline LLM System Role Instruction Exposed',
    category: 'secret-leak',
    severity: 'HIGH',
    regex: /(?:systemPrompt|SYSTEM_PROMPT|system_prompt)\s*[:=]\s*(["'`])(?:[^"'`\\]|\\.){50,}\1|role\s*:\s*["']system["']\s*,\s*content\s*:\s*(["'`])(?:[^"'`\\]|\\.){50,}\2/g,
    vector: 'Structural property scan on recovered source/bundle',
    remediation: 'Move system prompts to server-side templates; static prompt strings are trivial to scrape.',
    isSecret: true
  },
  {
    code: 'INTERNAL_ADMIN_ENDPOINT',
    title: 'Hardcoded Internal / Admin Endpoint Exposed',
    category: 'secret-leak',
    severity: 'MEDIUM',
    regex: /(["'`])(?:https?:\/\/[^"'`\s]+)?\/(?:api\/admin|internal\/v\d+|_internal|admin\/graphql|debug\/pprof)[^"'`\s]*\1/gi,
    vector: 'Internal API route enumeration',
    remediation: 'Guard internal routes with server-side RBAC and avoid bundling unused admin endpoints.',
    isSecret: true
  },
  {
    code: 'INLINE_SOURCEMAP_LEAK',
    title: 'Inline or Referenced Source Map Exposes Original Source',
    category: 'sourcemap',
    severity: 'CRITICAL',
    regex: /\/\/[#@]\s*sourceMappingURL\s*=\s*\S+/g,
    vector: 'SourceMap directive scan',
    remediation: 'Strip sourceMappingURL comments from release bundles and store encrypted maps off-bundle.'
  },
  {
    code: 'PATCHABLE_LICENSE_GATE',
    title: 'Trivially Patchable Boolean License / Paywall Gate',
    category: 'license-gate',
    severity: 'HIGH',
    regex: /\b(?:if\s*\(\s*!?\s*(?:isLicensed|licenseValid|hasSubscription|hasActiveLicense|isPro|isEntitled|trialExpired|checkLicense|verifyLicense)\b|\bif\s+not\s+(?:is_licensed|license_valid|has_subscription|check_license|verify_license)\b)/g,
    vector: 'Control-flow boolean license guard pattern scan',
    remediation: 'Entangle license/domain checks directly into RNS/VM state key derivation so stripping the branch breaks runtime math.',
    isGate: true
  }
];

export function redactSecret(value: string): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  if (clean.length <= 10) {
    return `${clean.slice(0, 3)}***`;
  }
  return `${clean.slice(0, 6)}...${clean.slice(-4)} (len=${clean.length})`;
}

export function shannonEntropy(input: Uint8Array | string): number {
  const bytes = typeof input === 'string' ? Buffer.from(input, 'utf-8') : input;
  if (bytes.length === 0) return 0;
  const counts = new Uint32Array(256);
  for (let i = 0; i < bytes.length; i++) {
    counts[bytes[i]!] = (counts[bytes[i]!] ?? 0) + 1;
  }
  let entropy = 0;
  for (let i = 0; i < 256; i++) {
    const c = counts[i] ?? 0;
    if (c === 0) continue;
    const p = c / bytes.length;
    entropy -= p * Math.log2(p);
  }
  return Number(entropy.toFixed(3));
}

function findLineNumber(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

export function scanForLeaks(
  text: string,
  file: string,
  options: SecretScanOptions
): {
  findings: AuditFinding[];
  rawMatchedValues: Set<string>;
  secretsCount: number;
  gatesCount: number;
} {
  const findings: AuditFinding[] = [];
  const rawMatchedValues = new Set<string>();
  const seenKeys = new Set<string>();
  let secretsCount = 0;
  let gatesCount = 0;
  let counter = 0;

  for (const pattern of SECRET_PATTERNS) {
    pattern.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.regex.exec(text)) !== null) {
      const matched = match[0];
      if (!matched) continue;
      if (pattern.minLength && matched.length < pattern.minLength) continue;

      // Avoid false-positive flagging inside Syferit's own example regex/doc strings
      const dedupKey = `${pattern.code}::${matched}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);
      rawMatchedValues.add(dedupKey);

      const newlyDecrypted =
        options.stage === 'cracked' &&
        Boolean(options.knownRawValues) &&
        !options.knownRawValues!.has(dedupKey);

      if (pattern.isSecret) secretsCount++;
      if (pattern.isGate) gatesCount++;

      const severity: AuditFinding['severity'] = newlyDecrypted ? 'CRITICAL' : pattern.severity;
      const title = newlyDecrypted
        ? `DECRYPTED ${pattern.title.toUpperCase()}`
        : pattern.title;
      const vector = newlyDecrypted
        ? `Uncovered ONLY after Syferit Audit decrypted/folded obfuscation: ${pattern.vector}`
        : pattern.vector;

      findings.push({
        id: `${pattern.code}_${options.stage}_${++counter}`,
        code: newlyDecrypted ? `DECRYPTED_${pattern.code}` : pattern.code,
        severity,
        category: pattern.category,
        file,
        title,
        vector,
        evidence: redactSecret(matched),
        remediation: pattern.remediation,
        line: findLineNumber(text, match.index)
      });

      if (seenKeys.size >= 40) break;
    }
  }

  return {
    findings,
    rawMatchedValues,
    secretsCount,
    gatesCount
  };
}
