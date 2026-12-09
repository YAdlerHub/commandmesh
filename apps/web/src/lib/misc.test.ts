import { describe, expect, it } from 'vitest';
import type { Note, Task } from './contract.ts';
import { formatAgo, formatBytes, formatCountdown, parseExpiry, safeHttpUrl } from './format.ts';
import { extractWikiLinks, groupBySource, resolveLinks } from './memoryLinks.ts';
import { groupFingerprint, isLoopbackUrl, pairingPayload } from './pairing.ts';
import { matchesPrompt, parsePrompts, parseTags, promptContainsSecret } from './prompts.ts';
import { latestRunForWorkflow, nodeStatusesFromTask } from './steps.ts';

const note = (id: string, title: string, body = '', sourceUrl?: string): Note => ({
  id,
  title,
  body,
  ...(sourceUrl ? { sourceUrl } : {}),
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

describe('pairing helpers', () => {
  it('serialises exactly {url, code, fingerprint} in that order', () => {
    expect(
      pairingPayload({
        url: 'https://h:1',
        code: 'c',
        fingerprint: 'f',
        expiresAt: 'ignored',
      } as never),
    ).toBe('{"url":"https://h:1","code":"c","fingerprint":"f"}');
  });
  it('detects loopback addresses', () => {
    expect(isLoopbackUrl('https://127.0.0.1:4317')).toBe(true);
    expect(isLoopbackUrl('https://localhost:4317')).toBe(true);
    expect(isLoopbackUrl('https://[::1]:4317')).toBe(true);
    expect(isLoopbackUrl('https://192.168.1.20:4317')).toBe(false);
    expect(isLoopbackUrl('not a url')).toBe(false);
  });
  it('groups fingerprints', () => {
    expect(groupFingerprint('aabbccdd')).toBe('aabb ccdd');
  });
});

describe('format helpers', () => {
  it('safeHttpUrl only allows http(s)', () => {
    expect(safeHttpUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeHttpUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeHttpUrl('file:///etc/passwd')).toBeUndefined();
    expect(safeHttpUrl(undefined)).toBeUndefined();
  });
  it('formats bytes, ago, expiry and countdown', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(16 * 1024 ** 3)).toBe('16.0 GiB');
    expect(formatBytes(-1)).toBe('unknown');
    const now = Date.parse('2026-01-01T00:10:00Z');
    expect(formatAgo('2026-01-01T00:09:30Z', now)).toBe('30s ago');
    expect(formatAgo('2026-01-01T00:00:00Z', now)).toBe('10m ago');
    expect(formatAgo(undefined, now)).toBe('never');
    expect(parseExpiry(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(parseExpiry('2026-01-01T00:00:00Z')).toBe(Date.parse('2026-01-01T00:00:00Z'));
    expect(parseExpiry('garbage')).toBeUndefined();
    expect(formatCountdown(65_000)).toBe('1:05');
    expect(formatCountdown(-5)).toBe('0:00');
  });
});

describe('memory links', () => {
  it('extracts unique wiki links', () => {
    expect(extractWikiLinks('See [[Alpha]] and [[alpha]] plus [[Beta ]].')).toEqual([
      'Alpha',
      'Beta',
    ]);
  });
  it('resolves outgoing, missing, backlinks and shared sources', () => {
    const a = note('1', 'Alpha', 'links [[Beta]] and [[Ghost]]', 'https://x.test/p');
    const b = note('2', 'Beta', 'back to [[alpha]]', 'https://x.test/p');
    const c = note('3', 'Gamma', 'unrelated');
    const links = resolveLinks(a, [a, b, c]);
    expect(links.outgoing.map((x) => x.id)).toEqual(['2']);
    expect(links.unresolved).toEqual(['Ghost']);
    expect(links.backlinks.map((x) => x.id)).toEqual(['2']);
    expect(links.sameSource.map((x) => x.id)).toEqual(['2']);
  });
  it('groups by source host, most notes first', () => {
    const groups = groupBySource([
      note('1', 'a', '', 'https://a.test/1'),
      note('2', 'b', '', 'https://b.test/1'),
      note('3', 'c', '', 'https://b.test/2'),
      note('4', 'd'),
    ]);
    expect(groups.map((g) => [g.host, g.notes.length])).toEqual([
      ['b.test', 2],
      ['a.test', 1],
    ]);
  });
});

describe('prompt library storage', () => {
  it('parses defensively', () => {
    expect(parsePrompts(null)).toEqual([]);
    expect(parsePrompts('{oops')).toEqual([]);
    expect(parsePrompts('{"a":1}')).toEqual([]);
    expect(
      parsePrompts(
        JSON.stringify([{ id: 'x', title: 'T', body: 'B', tags: ['a', 3] }, { id: 1 }, null]),
      ),
    ).toEqual([{ id: 'x', title: 'T', body: 'B', tags: ['a'] }]);
  });
  it('parses tags and matches queries', () => {
    expect(parseTags('Code, code , Git,,')).toEqual(['code', 'git']);
    const p = { id: '1', title: 'Review a diff', body: 'check security', tags: ['git'] };
    expect(matchesPrompt(p, 'SECURITY')).toBe(true);
    expect(matchesPrompt(p, 'git')).toBe(true);
    expect(matchesPrompt(p, 'nope')).toBe(false);
  });
  it('refuses to store credentials', () => {
    expect(promptContainsSecret('use ' + 'AKIA' + 'IOSFODNN7EXAMPLE please')).toBe(true);
    expect(promptContainsSecret('Review this code')).toBe(false);
  });
});

describe('task steps', () => {
  const task = (over: Partial<Task>): Task => ({
    id: 't',
    title: 't',
    status: 'running',
    kind: 'workflow',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  });
  it('maps step ids to statuses', () => {
    const m = nodeStatusesFromTask(
      task({
        steps: [
          { id: 'n1', label: 'one', status: 'done' },
          { id: 'n2', label: 'two', status: 'running' },
        ],
      }),
    );
    expect(m.get('n1')).toBe('done');
    expect(m.get('n2')).toBe('running');
    expect(nodeStatusesFromTask(undefined).size).toBe(0);
    expect(nodeStatusesFromTask(task({ steps: 'bad' as never })).size).toBe(0);
  });
  it('finds the latest run for a workflow', () => {
    const runs = [
      task({ id: 'old', workflowId: 'w', createdAt: '2026-01-01T00:00:00.000Z' }),
      task({ id: 'new', workflowId: 'w', createdAt: '2026-01-02T00:00:00.000Z' }),
      task({ id: 'other', workflowId: 'x', createdAt: '2026-01-03T00:00:00.000Z' }),
    ];
    expect(latestRunForWorkflow(runs, 'w')?.id).toBe('new');
    expect(latestRunForWorkflow(runs, 'none')).toBeUndefined();
  });
});
