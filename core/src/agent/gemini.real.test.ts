import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb } from '../db.js';
import { realLaunchDeps } from './launch.js';
import { AgentRegistry } from './registry.js';
import { AgentService } from './service.js';

/**
 * A check against the real Gemini CLI, run only when `AETHEROS_TEST_GEMINI` names its executable
 * (CI does not install it). It uses an empty home folder, so the CLI has no sign-in: it proves the
 * handshake and the "sign-in needed" path against the real program, nothing that needs an account.
 */
const GEMINI = process.env['AETHEROS_TEST_GEMINI'];

const open: AgentService[] = [];
const folders: string[] = [];
afterEach(() => {
  for (const service of open.splice(0)) service.close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe.runIf(GEMINI)('the real Gemini CLI', () => {
  it('says hello over ACP, and asks to be signed in when it has no login', async () => {
    const home = mkdtempSync(join(tmpdir(), 'gemini-home-'));
    folders.push(home);
    const registry = new AgentRegistry(openDb(':memory:'), realLaunchDeps, () => new Date());
    const agent = registry.add({
      label: 'Gemini (test)',
      command: GEMINI as string,
      args: ['--acp'],
    });
    const service = new AgentService({
      registry,
      home,
      // No sign-in and no keys: only what the CLI needs to start.
      env: { PATH: process.env['PATH'] ?? '', HOME: home, USERPROFILE: home },
      setupTimeoutMs: 40_000,
    });
    open.push(service);

    const { id } = service.create({ agentId: agent.id });
    const end = Date.now() + 45_000;
    while (!['auth_required', 'ready', 'failed'].includes(service.get(id).status)) {
      if (Date.now() > end) throw new Error('Gemini CLI did not answer');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const detail = service.get(id);
    expect(detail.agentName).toMatch(/^Gemini CLI \d/);
    expect(detail.status).toBe('auth_required');
    expect(detail.authMethods.map((m) => m.id)).toContain('gemini-api-key');
  }, 60_000);
});
