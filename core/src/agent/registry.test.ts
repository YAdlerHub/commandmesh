import { AGENT_LIMITS } from '@aetheros/shared';
import { describe, expect, it } from 'vitest';
import { openDb } from '../db.js';
import { AgentError, AgentRegistry, BUILT_IN_AGENTS } from './registry.js';
import type { LaunchDeps } from './launch.js';

function registry(files: string[] = []): AgentRegistry {
  const deps: LaunchDeps = {
    platform: 'linux',
    env: { PATH: '/bin' },
    isRunnable: (path) => files.includes(path),
  };
  return new AgentRegistry(
    openDb(':memory:'),
    () => deps,
    () => new Date('2026-12-10T10:00:00Z'),
  );
}

describe('agent registry', () => {
  it('offers Gemini CLI and the Claude adapter, and says how to install one that is missing', () => {
    const list = registry().list();
    expect(list.map((a) => a.id)).toEqual(['gemini', 'claude']);
    expect(list.every((a) => a.builtin && !a.available)).toBe(true);
    expect(list[0]?.reason).toContain('npm install -g @google/gemini-cli');
    expect(list[1]?.reason).toContain('@agentclientprotocol/claude-agent-acp');
  });

  it('starts Gemini CLI with its ACP flag, and marks what is installed as available', () => {
    const r = registry(['/bin/gemini']);
    expect(BUILT_IN_AGENTS[0]).toMatchObject({ command: 'gemini', args: ['--acp'] });
    expect(r.get('gemini')).toMatchObject({ available: true, reason: null, args: ['--acp'] });
    expect(r.get('claude').available).toBe(false);
    expect(r.resolve('gemini').path).toBe('/bin/gemini');
  });

  it('refuses to start an agent that is not installed, and one that does not exist', () => {
    const r = registry();
    expect(() => r.resolve('gemini')).toThrowError(/not found/);
    expect(() => r.resolve('nope')).toThrowError(AgentError);
    try {
      r.resolve('gemini');
    } catch (error) {
      expect((error as AgentError).status).toBe(409);
      expect((error as AgentError).code).toBe('agent_unavailable');
    }
  });

  it('keeps agents the owner adds, in the order added, and removes them again', () => {
    const r = registry(['/opt/mine']);
    const mine = r.add({ label: 'Mine', command: '/opt/mine', args: ['--acp', '--x'] });
    expect(mine).toMatchObject({
      builtin: false,
      available: true,
      args: ['--acp', '--x'],
      label: 'Mine',
    });
    expect(mine.id).toMatch(/^custom-[0-9a-f]{8}$/);
    const other = r.add({ label: 'Other', command: 'other', args: [] });
    expect(other.available).toBe(false);
    expect(other.reason).toContain('not found');
    expect(r.list().map((a) => a.label)).toEqual([
      'Gemini CLI',
      'Claude Code (ACP adapter)',
      'Mine',
      'Other',
    ]);
    expect(r.remove(mine.id)).toBe(true);
    expect(r.remove(mine.id)).toBe(false);
    expect(r.list()).toHaveLength(3);
  });

  it('will not remove a built-in agent, and caps how many custom ones are kept', () => {
    const r = registry();
    expect(() => r.remove('gemini')).toThrowError(/Built-in/);
    for (let i = 0; i < AGENT_LIMITS.customAgents; i += 1) {
      r.add({ label: `A${i}`, command: `a${i}`, args: [] });
    }
    expect(() => r.add({ label: 'one too many', command: 'x', args: [] })).toThrowError(
      /custom agents are saved/,
    );
  });
});
