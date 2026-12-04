import type { AuditFinding } from '../types.js';
import { redactSecret } from './secretScanner.js';

interface CryptoRule {
  id: string;
  label: string;
  test: (text: string) => boolean;
}

const CRYPTO_SIGNATURES: CryptoRule[] = [
  {
    id: 'AES_GF256',
    label: 'AES GF(2^8) S-Box Reduction (0x1b / 27 + byte mask)',
    test: text => /\b(?:0x1b|27)\b/.test(text) && (/\b(?:0xff|255)\b/.test(text) || /\b(?:0x63|99)\b/.test(text)) && /<<\s*1\b/.test(text)
  },
  {
    id: 'SHA256_IV',
    label: 'SHA-256 Standard IV Constants (0x6a09e667 / 0xbb67ae85)',
    test: text => /\b(?:1779033703|0x6a09e667|3144134277|0xbb67ae85)\b/i.test(text)
  },
  {
    id: 'CHACHA20_SIG',
    label: 'ChaCha20 / Salsa20 Constant Words ("expand 32-byte k" / 0x61707865)',
    test: text => /expand 32-byte k/i.test(text) || (/\b(?:1634760805|0x61707865)\b/i.test(text) && /\b(?:857760878|0x3320646e)\b/i.test(text))
  },
  {
    id: 'TEA_XXHASH_GOLDEN',
    label: 'TEA / XXHash / Golden-Ratio Delta (0x9e3779b9 / 2654435769)',
    test: text => /\b(?:2654435769|0x9e3779b9|2654435761|0x9e3779b1)\b/i.test(text) && /\b(?:2246822507|0x85ebca77|0x85ebca6b)\b/i.test(text)
  },
  {
    id: 'FNV1A_32',
    label: 'FNV-1a 32-bit Basis + Prime (2166136261 / 16777619)',
    test: text => /\b(?:2166136261|0x811c9dc5)\b/i.test(text) && /\b(?:16777619|0x01000193)\b/i.test(text)
  },
  {
    id: 'CRC32_POLY',
    label: 'CRC32 Polynomial (0xedb88320 / 3988292384)',
    test: text => /\b(?:3988292384|0xedb88320)\b/i.test(text)
  },
  {
    id: 'MD5_SHA1_IV',
    label: 'MD5 / SHA-1 IV (0x67452301 / 0xefcdab89)',
    test: text => /\b(?:1732584193|0x67452301)\b/i.test(text) && /\b(?:4023233417|0xefcdab89|-271733879)\b/i.test(text)
  }
];

interface ClientTrustPattern {
  code: string;
  title: string;
  severity: AuditFinding['severity'];
  category: AuditFinding['category'];
  regex: RegExp;
  vector: string;
  remediation: string;
}

const CLIENT_TRUST_PATTERNS: ClientTrustPattern[] = [
  {
    code: 'CLIENT_STORAGE_PRIVILEGE_GATE',
    title: 'Client-Controlled Storage Trusted for Entitlement / Role Check',
    severity: 'CRITICAL',
    category: 'client-trust',
    regex: /\b(?:localStorage|sessionStorage)\.getItem\(\s*["'`](?:isPro|isAdmin|is_admin|role|plan|tier|licensed|isLicensed|premium|entitled|credits)["'`]\s*\)/gi,
    vector: 'Browser DevTools can overwrite `localStorage`/`sessionStorage` in 1 second to bypass entitlement.',
    remediation: 'Enforce role, plan, and license verification strictly via server-signed tokens or backend session checks.'
  },
  {
    code: 'CLIENT_SENT_PRICE_TRUST',
    title: 'Client Payload Submits Price / Discount / Credits Directly to Backend',
    severity: 'HIGH',
    category: 'client-trust',
    regex: /(?:fetch|axios\.(?:post|put|patch))\s*\([\s\S]{0,180}?\b(?:price|totalAmount|discount|isPaid|credits|bypassAuth)\s*:/g,
    vector: 'HTTP request payload contains editable pricing/entitlement fields susceptible to request tampering.',
    remediation: 'Compute prices, discounts, and credit balances authoritatively on the backend from SKU/plan IDs.'
  },
  {
    code: 'NEXT_PUBLIC_SECRET_ENV',
    title: 'Sensitive Credential Exposed via Public Client Env Prefix (`NEXT_PUBLIC_` / `VITE_`)',
    severity: 'CRITICAL',
    category: 'secret-leak',
    regex: /\b(?:NEXT_PUBLIC|VITE|REACT_APP|NUXT_PUBLIC)_[A-Z0-9_]*(?:SECRET|PRIVATE|SERVICE_ROLE|API_KEY|ADMIN_TOKEN|PASSWORD)\b/g,
    vector: 'Public client-bundler prefix inlines env var values directly into shipped browser JavaScript.',
    remediation: 'Remove public prefixes from privileged environment variables and keep them strictly server-only.'
  },
  {
    code: 'SENDGRID_TWILIO_KEY',
    title: 'Exposed SendGrid / Twilio / Communications API Key',
    severity: 'CRITICAL',
    category: 'secret-leak',
    regex: /\b(?:SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|SK[0-9a-f]{32})\b/g,
    vector: 'Direct provider key regex extraction on recovered code/strings.',
    remediation: 'Move email and SMS provider keys to authenticated backend microservices.'
  }
];

const SEMANTIC_AI_ANCHORS: Array<{ label: string; regex: RegExp }> = [
  { label: 'crypto.subtle', regex: /\bcrypto\.subtle\b/ },
  { label: 'TextDecoder', regex: /\bTextDecoder\b/ },
  { label: 'JSON.parse', regex: /\bJSON\.parse\b/ },
  { label: 'fetch', regex: /\bfetch\s*\(/ },
  { label: 'WebAssembly.instantiate', regex: /\bWebAssembly\.(?:instantiate|compile)/ },
  { label: 'localStorage', regex: /\blocalStorage\b/ },
  { label: 'atob/btoa', regex: /\b(?:atob|btoa)\s*\(/ },
  { label: 'Uint8Array', regex: /\bUint8Array\b/ },
  { label: 'String.fromCharCode', regex: /\bString\.fromCharCode\b/ },
  { label: 'Buffer.from', regex: /\bBuffer\.from\b/ }
];

export function scanCryptoAndClientTrust(
  text: string,
  file: string,
  _options: { targetType?: string } = {}
): {
  findings: AuditFinding[];
  cryptoSignatures: string[];
  aiReconstructionRisk: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  aiAnchors: string[];
  newSecretsCount: number;
} {
  const findings: AuditFinding[] = [];
  const cryptoSignatures: string[] = [];
  let newSecretsCount = 0;
  let counter = 0;

  for (const rule of CRYPTO_SIGNATURES) {
    if (rule.test(text)) {
      cryptoSignatures.push(rule.id);
    }
  }

  if (cryptoSignatures.length > 0) {
    findings.push({
      id: `CRYPTO_SIG_${++counter}`,
      code: 'KNOWN_CRYPTO_CONSTANTS_DETECTED',
      severity: 'MEDIUM',
      category: 'crypto-signature',
      file,
      title: `Recognizable Cryptographic Constants Exposed (${cryptoSignatures.join(', ')})`,
      vector: 'AI attackers & automated tools match magic constants directly to AES/ChaCha20/SHA/FNV/TEA algorithms.',
      evidence: cryptoSignatures.map(id => CRYPTO_SIGNATURES.find(r => r.id === id)?.label ?? id).join(' | '),
      remediation: 'Replace standard magic constants with build-seeded custom permutations or hide them inside hardened WASM enclaves.'
    });
  }

  for (const pat of CLIENT_TRUST_PATTERNS) {
    pat.regex.lastIndex = 0;
    const seen = new Set<string>();
    let m: RegExpExecArray | null;
    while ((m = pat.regex.exec(text)) !== null) {
      const val = m[0];
      if (seen.has(val)) continue;
      seen.add(val);
      if (pat.category === 'secret-leak') newSecretsCount++;
      findings.push({
        id: `${pat.code}_${++counter}`,
        code: pat.code,
        severity: pat.severity,
        category: pat.category,
        file,
        title: pat.title,
        vector: pat.vector,
        evidence: redactSecret(val),
        remediation: pat.remediation
      });
      if (seen.size >= 10) break;
    }
  }

  // Evaluate AI / LLM Semantic Reconstruction Risk
  const aiAnchors: string[] = [];
  for (const anchor of SEMANTIC_AI_ANCHORS) {
    if (anchor.regex.test(text)) {
      aiAnchors.push(anchor.label);
    }
  }

  const descriptiveSymbols = (text.match(/\b(?:verify|decrypt|license|checkout|billing|secret|computePrice|validateToken|authenticate|admin)[A-Za-z0-9_]*\b/g) ?? []);
  const uniqueDescriptive = Array.from(new Set(descriptiveSymbols)).slice(0, 6);

  const anchorScore = aiAnchors.length + cryptoSignatures.length * 2 + uniqueDescriptive.length;
  let aiReconstructionRisk: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' = 'LOW';
  if (anchorScore >= 7 || (cryptoSignatures.length >= 2 && aiAnchors.length >= 3)) {
    aiReconstructionRisk = 'CRITICAL';
  } else if (anchorScore >= 4) {
    aiReconstructionRisk = 'HIGH';
  } else if (anchorScore >= 2) {
    aiReconstructionRisk = 'MEDIUM';
  }

  if (aiReconstructionRisk === 'CRITICAL' || aiReconstructionRisk === 'HIGH') {
    findings.push({
      id: `AI_RISK_${counter}`,
      code: 'AI_SEMANTIC_RECONSTRUCTION_RISK',
      severity: aiReconstructionRisk === 'CRITICAL' ? 'HIGH' : 'MEDIUM',
      category: 'ai-risk',
      file,
      title: `AI Semantic Reconstruction Risk: ${aiReconstructionRisk} (${aiAnchors.length} API anchors, ${cryptoSignatures.length} crypto sigs)`,
      vector: 'An LLM reverse-engineering agent uses unmasked runtime APIs + crypto constants + readable symbols to infer full business logic rapidly.',
      evidence: [
        aiAnchors.length > 0 ? `APIs: ${aiAnchors.slice(0, 5).join(', ')}` : '',
        uniqueDescriptive.length > 0 ? `Symbols: ${uniqueDescriptive.join(', ')}` : ''
      ].filter(Boolean).join(' | '),
      remediation: 'Indirect built-in APIs (`TextDecoder`, `JSON.parse`, `crypto`), virtualize control flow, and mask algorithm constants.'
    });
  }

  return {
    findings,
    cryptoSignatures,
    aiReconstructionRisk,
    aiAnchors,
    newSecretsCount
  };
}
