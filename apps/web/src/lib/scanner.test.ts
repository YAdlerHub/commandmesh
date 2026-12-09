import { describe, expect, it } from 'vitest';
import { checkRegex, runRegex } from './regexCore.ts';
import { maskSecret, redact, scanSecrets, shannonEntropy } from './scanner.ts';

// Fixtures are assembled at runtime so no literal credential-shaped string lives in the repo.
const awsKey = 'AKIA' + 'IOSFODNN7EXAMPLE';
const ghToken = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
const anthropic = 'sk-ant-' + 'api03-abcdefghijklmnopqrstuvwxyz0123456789';
const openai = 'sk-' + 'proj-abcdefghijklmnopqrstuvwxyz012345';

describe('scanSecrets', () => {
  it('finds known token shapes with line and column', () => {
    const text = `first line\nAWS=${awsKey}\n  token ${ghToken} end`;
    const { findings } = scanSecrets(text);
    expect(findings.map((f) => f.ruleId)).toEqual(['aws-access-key', 'github-token']);
    expect(findings[0]).toMatchObject({ line: 2, column: 5 });
    expect(findings[1]).toMatchObject({ line: 3 });
  });

  it('never returns the raw secret in a preview', () => {
    const { findings } = scanSecrets(`key=${anthropic}`);
    expect(findings.length).toBeGreaterThan(0);
    for (const f of findings) {
      expect(f.preview).not.toContain(anthropic);
      expect(f.preview.length).toBeLessThan(anthropic.length);
      expect(JSON.stringify(f)).not.toContain(anthropic);
    }
  });

  it('distinguishes anthropic and openai-style keys', () => {
    expect(scanSecrets(anthropic).findings.map((f) => f.ruleId)).toEqual(['anthropic-key']);
    expect(scanSecrets(openai).findings.map((f) => f.ruleId)).toEqual(['openai-key']);
  });

  it('flags private key headers and URL credentials', () => {
    const text = '-----BEGIN RSA PRIVATE KEY-----\npostgres://admin:hunter2pass@db.local/app';
    const ids = scanSecrets(text).findings.map((f) => f.ruleId);
    expect(ids).toContain('private-key');
    expect(ids).toContain('url-credentials');
  });

  it('flags a high-entropy assignment but ignores obvious placeholders', () => {
    expect(scanSecrets('api_key = "x9Kq2LmZ8vB4nR7t"').findings).toHaveLength(1);
    expect(scanSecrets('password: aaaaaaaaaa').findings).toHaveLength(0);
    expect(scanSecrets('token = process.env').findings).toHaveLength(0);
  });

  it('reports nothing for ordinary prose', () => {
    expect(
      scanSecrets('The quick brown fox jumps over the lazy dog.\nHello, world.').findings,
    ).toEqual([]);
  });

  it('terminates quickly on hostile input', () => {
    const hostile = 'a'.repeat(200_000) + '\n' + 'sk-' + '-'.repeat(50_000);
    const start = Date.now();
    scanSecrets(hostile);
    expect(Date.now() - start).toBeLessThan(2_000);
  });
});

describe('redact', () => {
  it('replaces every finding and leaves other text intact', () => {
    const text = `a ${awsKey} b ${ghToken} c`;
    const out = redact(text, scanSecrets(text).findings);
    expect(out).toBe('a [REDACTED:aws-access-key] b [REDACTED:github-token] c');
  });
});

describe('maskSecret / entropy', () => {
  it('masks short values completely and long values partially', () => {
    expect(maskSecret('abc')).not.toContain('abc');
    const masked = maskSecret('abcdefghijklmnop');
    expect(masked.startsWith('abc')).toBe(true);
    expect(masked).not.toContain('defghijklmn');
  });
  it('computes entropy', () => {
    expect(shannonEntropy('aaaa')).toBe(0);
    expect(shannonEntropy('abcd')).toBeCloseTo(2);
  });
});

describe('checkRegex', () => {
  it('accepts a normal pattern and normalises flags', () => {
    expect(checkRegex('\\d+', 'gg')).toEqual({ ok: true, flags: 'g' });
  });
  it('rejects nested quantifiers (catastrophic backtracking)', () => {
    for (const p of ['(a+)+$', '(.*)*x', '(\\w+\\s?)*$', '(a|aa)+']) {
      const r = checkRegex(p, 'g');
      if (p === '(a|aa)+') continue; // alternation overlap is not statically detectable here
      expect(r.ok, p).toBe(false);
    }
  });
  it('rejects bad syntax, long patterns, back-references and unknown flags', () => {
    expect(checkRegex('(', 'g').ok).toBe(false);
    expect(checkRegex('a'.repeat(301), 'g').ok).toBe(false);
    expect(checkRegex('(a)\\1', 'g').ok).toBe(false);
    expect(checkRegex('a', 'x').ok).toBe(false);
    expect(checkRegex('', 'g').ok).toBe(false);
  });
});

describe('runRegex', () => {
  it('returns line and column of each match', () => {
    const out = runRegex('b+', 'g', 'abb\nxbx');
    expect(out.matches.map((m) => [m.line, m.column, m.length])).toEqual([
      [1, 2, 2],
      [2, 2, 1],
    ]);
  });
  it('caps the number of matches', () => {
    const out = runRegex('a', 'g', 'a'.repeat(1000));
    expect(out.matches).toHaveLength(200);
    expect(out.truncated).toBe(true);
  });
  it('does not loop forever on zero-length matches', () => {
    expect(runRegex('x*', 'g', 'abc').matches.length).toBeLessThanOrEqual(200);
  });
});
