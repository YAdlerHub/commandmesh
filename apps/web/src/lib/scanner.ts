/**
 * Defensive secret scanner. Everything runs locally in the browser; matched values are never
 * stored, logged or sent anywhere, and results only carry a masked preview.
 *
 * All built-in rules are linear-time (no nested quantifiers or backtracking-prone alternation),
 * and scanning is line-based with per-line and total size caps so a hostile paste cannot hang
 * the UI.
 */

export type Severity = 'high' | 'medium' | 'low';

export interface Rule {
  id: string;
  label: string;
  severity: Severity;
  pattern: RegExp;
  /** Capture group holding the secret itself; defaults to the whole match. */
  group?: number;
  /** Minimum Shannon entropy (bits/char) of the secret, to cut false positives. */
  minEntropy?: number;
}

export const MAX_INPUT_CHARS = 1_000_000;
const MAX_LINE_CHARS = 5_000;
const MAX_FINDINGS = 500;

export const RULES: readonly Rule[] = [
  {
    id: 'private-key',
    label: 'Private key block',
    severity: 'high',
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g,
  },
  {
    id: 'aws-access-key',
    label: 'AWS access key ID',
    severity: 'high',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    id: 'github-token',
    label: 'GitHub token',
    severity: 'high',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})\b/g,
  },
  {
    id: 'slack-token',
    label: 'Slack token',
    severity: 'high',
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,72}\b/g,
  },
  {
    id: 'anthropic-key',
    label: 'Anthropic API key',
    severity: 'high',
    pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/g,
  },
  {
    id: 'openai-key',
    label: 'OpenAI-style API key',
    severity: 'high',
    pattern: /\bsk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{20,}/g,
  },
  {
    id: 'google-api-key',
    label: 'Google API key',
    severity: 'high',
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
  {
    id: 'stripe-live-key',
    label: 'Stripe live key',
    severity: 'high',
    pattern: /\b[sr]k_live_[0-9A-Za-z]{16,}\b/g,
  },
  {
    id: 'jwt',
    label: 'JSON Web Token',
    severity: 'medium',
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  },
  {
    id: 'url-credentials',
    label: 'Credentials inside a URL',
    severity: 'high',
    pattern: /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:@/]{1,100}:([^\s@/]{3,200})@/g,
    group: 1,
  },
  {
    id: 'generic-assignment',
    label: 'Hard-coded secret assignment',
    severity: 'medium',
    pattern:
      /\b(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)\b["']?\s*[:=]\s*["']?([^\s"',;]{8,200})/gi,
    group: 1,
    minEntropy: 2.5,
  },
];

/** Variable/property references and template placeholders are not literal secrets. */
function looksLikeReference(value: string): boolean {
  if (/^[$<{%[(]/.test(value)) return true;
  return /^[A-Za-z_][A-Za-z0-9_.]*(?:\(\))?$/.test(value) && !/\d/.test(value);
}

export interface Finding {
  ruleId: string;
  label: string;
  severity: Severity;
  line: number;
  column: number;
  /** Absolute character offsets of the secret in the input (for redaction). */
  start: number;
  end: number;
  length: number;
  /** Masked preview, never the full value. */
  preview: string;
}

export function shannonEntropy(value: string): number {
  if (!value) return 0;
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const c of counts.values()) {
    const p = c / value.length;
    h -= p * Math.log2(p);
  }
  return h;
}

/** Shows just enough to recognise a value without revealing it. */
export function maskSecret(value: string): string {
  const n = [...value].length;
  if (n <= 8) return '•'.repeat(Math.max(n, 4));
  const chars = [...value];
  return `${chars.slice(0, 3).join('')}${'•'.repeat(6)}${chars.slice(-2).join('')}`;
}

export interface ScanResult {
  findings: Finding[];
  truncated: boolean;
  scannedChars: number;
}

export function scanSecrets(input: string): ScanResult {
  const truncatedInput = input.length > MAX_INPUT_CHARS;
  const text = truncatedInput ? input.slice(0, MAX_INPUT_CHARS) : input;
  const findings: Finding[] = [];
  let offset = 0;
  let lineNo = 0;
  let truncated = truncatedInput;
  outer: for (const rawLine of text.split('\n')) {
    lineNo += 1;
    const line = rawLine.length > MAX_LINE_CHARS ? rawLine.slice(0, MAX_LINE_CHARS) : rawLine;
    for (const rule of RULES) {
      rule.pattern.lastIndex = 0;
      for (const m of line.matchAll(rule.pattern)) {
        const value = m[rule.group ?? 0];
        if (!value) continue;
        if (rule.minEntropy && shannonEntropy(value) < rule.minEntropy) continue;
        if (rule.id === 'generic-assignment' && looksLikeReference(value)) continue;
        const inner = rule.group ? m[0].indexOf(value) : 0;
        const column = (m.index ?? 0) + Math.max(inner, 0);
        findings.push({
          ruleId: rule.id,
          label: rule.label,
          severity: rule.severity,
          line: lineNo,
          column: column + 1,
          start: offset + column,
          end: offset + column + value.length,
          length: value.length,
          preview: maskSecret(value),
        });
        if (findings.length >= MAX_FINDINGS) {
          truncated = true;
          break outer;
        }
      }
    }
    offset += rawLine.length + 1;
  }
  findings.sort((a, b) => a.start - b.start);
  return { findings: dedupeOverlaps(findings), truncated, scannedChars: text.length };
}

/** Keeps the first (highest-priority by position) finding when two rules hit the same bytes. */
function dedupeOverlaps(sorted: Finding[]): Finding[] {
  const out: Finding[] = [];
  for (const f of sorted) {
    const prev = out[out.length - 1];
    if (prev && f.start < prev.end) {
      if (f.severity === 'high' && prev.severity !== 'high') out[out.length - 1] = f;
      continue;
    }
    out.push(f);
  }
  return out;
}

/** Returns the input with every finding replaced by a labelled placeholder. */
export function redact(input: string, findings: readonly Finding[]): string {
  let out = '';
  let cursor = 0;
  for (const f of [...findings].sort((a, b) => a.start - b.start)) {
    if (f.start < cursor) continue;
    out += input.slice(cursor, f.start) + `[REDACTED:${f.ruleId}]`;
    cursor = f.end;
  }
  return out + input.slice(cursor);
}
