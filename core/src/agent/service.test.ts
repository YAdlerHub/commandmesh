import {
  applyAgentEvent,
  type AgentEvent,
  type AgentItem,
  type AgentSessionDetail,
} from '@aetheros/shared';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb } from '../db.js';
import { realLaunchDeps } from './launch.js';
import { AgentError, AgentRegistry } from './registry.js';
import { AgentService, type AgentServiceOptions } from './service.js';

const FAKE_AGENT = fileURLToPath(new URL('./testing/fake-agent.ts', import.meta.url));

const open: AgentService[] = [];
const folders: string[] = [];
/** True while a process with this id exists (signal 0 only asks; it sends nothing). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** For a failure message only: what could be holding a folder that cannot be removed. */
function whatHolds(folder: string): string {
  const powershell = (script: string): string => {
    try {
      return (
        execFileSync('powershell', ['-NoProfile', '-Command', script], {
          encoding: 'utf8',
          timeout: 20_000,
        }).trim() || '(none)'
      );
    } catch (error) {
      return `(failed: ${error instanceof Error ? error.message : String(error)})`;
    }
  };
  if (process.platform !== 'win32') return '(only listed on Windows)';
  let left: string;
  try {
    left = JSON.stringify(readdirSync(folder, { recursive: true }));
  } catch (error) {
    left = `(cannot list: ${error instanceof Error ? error.message : String(error)})`;
  }
  return [
    `left in the folder: ${left}`,
    `processes that mention the agent: ${powershell(
      'Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*fake-agent*" -or $_.CommandLine -like "*agent-test-*" } | ForEach-Object { "$($_.ProcessId) parent=$($_.ParentProcessId) $($_.Name) $($_.CommandLine)" }',
    )}`,
    `Remove-Item says: ${powershell(
      `try { Remove-Item -LiteralPath '${folder}' -Recurse -Force -ErrorAction Stop; "removed" } catch { $_.Exception.Message }`,
    )}`,
  ].join('\n');
}

afterEach(async () => {
  const running = open.flatMap((service) => service.processIds());
  for (const service of open.splice(0)) service.close();
  // An agent's working folder cannot be removed while the agent still holds it, which on Windows is
  // an EBUSY error. Wait for the processes to be gone first, then remove with a few retries.
  const end = Date.now() + 10_000;
  while (running.some(alive) && Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  for (const folder of folders.splice(0)) {
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    } catch (error) {
      // Say what still runs, so a folder that cannot be removed is explained and not just reported.
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}\n` +
          `agent processes still alive: ${JSON.stringify(running.filter(alive))}\n` +
          whatHolds(folder),
        { cause: error },
      );
    }
  }
});

function setup(
  options: {
    env?: NodeJS.ProcessEnv;
    service?: Partial<AgentServiceOptions>;
    command?: string;
    args?: string[];
  } = {},
) {
  const registry = new AgentRegistry(openDb(':memory:'), realLaunchDeps, () => new Date());
  const agent = registry.add({
    label: 'Fake agent',
    command: options.command ?? process.execPath,
    args: options.args ?? ['--disable-warning=ExperimentalWarning', FAKE_AGENT],
  });
  const home = mkdtempSync(join(tmpdir(), 'agent-test-'));
  folders.push(home);
  const service = new AgentService({
    registry,
    home,
    env: { ...process.env, ...options.env },
    killGraceMs: 300,
    cancelGraceMs: 600,
    ...options.service,
  });
  open.push(service);
  return { service, registry, agentId: agent.id, home };
}

async function until<T>(check: () => T | false | undefined, what: string, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function start(
  s: ReturnType<typeof setup>,
  status: AgentSessionDetail['status'] = 'ready',
): Promise<string> {
  const { id } = s.service.create({ agentId: s.agentId });
  await until(() => s.service.get(id).status === status, `status ${status}`);
  return id;
}

let promptCounter = 0;
function prompt(s: ReturnType<typeof setup>, id: string, text: string): string {
  promptCounter += 1;
  const promptId = `00000000-0000-4000-8000-${String(promptCounter).padStart(12, '0')}`;
  s.service.send(id, { id: promptId, text });
  return promptId;
}

const itemsOf = <K extends AgentItem['kind']>(
  s: ReturnType<typeof setup>,
  id: string,
  kind: K,
): Extract<AgentItem, { kind: K }>[] =>
  s.service.get(id).items.filter((i): i is Extract<AgentItem, { kind: K }> => i.kind === kind);

const idle = (s: ReturnType<typeof setup>, id: string) =>
  until(() => s.service.get(id).status === 'ready', 'the turn to end');

describe('starting an agent', () => {
  it('starts the process, says hello over the protocol and becomes ready', async () => {
    const s = setup();
    const { id } = s.service.create({ agentId: s.agentId });
    expect(s.service.get(id).status).toBe('starting');
    await until(() => s.service.get(id).status === 'ready', 'ready');
    const detail = s.service.get(id);
    expect(detail.agentName).toBe('Fake agent 1.0.0');
    expect(detail.cwd).toBe(s.home);
    expect(detail.title).toContain('Fake agent');
    expect(s.service.list().map((x) => x.id)).toEqual([id]);
  });

  it('refuses an agent that is not installed, a folder that does not exist and a relative folder', () => {
    const s = setup();
    expect(() => s.service.create({ agentId: 'gemini' })).toThrowError(/not found/);
    expect(() => s.service.create({ agentId: s.agentId, cwd: join(s.home, 'nope') })).toThrowError(
      /not a folder that exists/,
    );
    expect(() => s.service.create({ agentId: s.agentId, cwd: 'relative/dir' })).toThrowError(
      /full folder path/,
    );
  });

  it('reports a program that exits before it speaks, with how it ended', async () => {
    const s = setup({ args: ['-e', 'process.stderr.write("no thanks\\n"); process.exit(4)'] });
    const id = await start(s, 'failed');
    expect(s.service.get(id).error).toMatch(/ended \(exit code 4\): no thanks/);
  });

  it('gives up on an agent that never answers the handshake', async () => {
    const s = setup({
      args: ['-e', 'setInterval(() => {}, 1000)'],
      service: { setupTimeoutMs: 300 },
    });
    const id = await start(s, 'failed');
    expect(s.service.get(id).error).toMatch(/did not answer the handshake in time/);
  });

  it('limits how many agents run at once, and frees a place when one ends', async () => {
    const s = setup({ service: { maxSessions: 1 } });
    const first = await start(s);
    expect(() => s.service.create({ agentId: s.agentId })).toThrowError(/1 agents are running/);
    s.service.stop(first);
    await expect(start(s)).resolves.toBeTruthy();
  });

  it('does not hand the daemon’s own settings to the agent, and does pass the person’s environment', async () => {
    const s = setup({
      env: { AETHEROS_OWNER_TOKEN: 'secret-owner-token', MY_OWN_SETTING: 'visible' },
    });
    const id = await start(s);
    prompt(s, id, '/env AETHEROS_OWNER_TOKEN');
    await idle(s, id);
    prompt(s, id, '/env MY_OWN_SETTING');
    await idle(s, id);
    const said = itemsOf(s, id, 'agent').map((i) => i.text);
    expect(said).toEqual(['AETHEROS_OWNER_TOKEN=(unset)', 'MY_OWN_SETTING=visible']);
  });
});

describe('a turn', () => {
  it('streams the reply as it arrives and ends the turn with how it stopped', async () => {
    const s = setup();
    const id = await start(s);
    prompt(s, id, 'hello there');
    expect(s.service.get(id).status).toBe('running');
    await idle(s, id);
    const detail = s.service.get(id);
    expect(detail.stopReason).toBe('end_turn');
    expect(detail.items.map((i) => i.kind)).toEqual(['user', 'agent']);
    expect(itemsOf(s, id, 'agent')[0]?.text).toBe('You said: hello there');
  });

  it('sends the same prompt once, however often it is sent', async () => {
    const s = setup();
    const id = await start(s);
    const promptId = prompt(s, id, 'once');
    expect(s.service.send(id, { id: promptId, text: 'once' })).toEqual({ duplicate: true });
    await idle(s, id);
    expect(s.service.send(id, { id: promptId, text: 'once' })).toEqual({ duplicate: true });
    expect(itemsOf(s, id, 'user')).toHaveLength(1);
    expect(itemsOf(s, id, 'agent')).toHaveLength(1);
  });

  it('refuses a second prompt while one is running, and says why', async () => {
    const s = setup();
    const id = await start(s);
    prompt(s, id, '/slow');
    await until(() => itemsOf(s, id, 'agent').length > 0, 'the first output');
    expect(() => prompt(s, id, 'again')).toThrowError(/still working/);
    s.service.cancel(id);
    await idle(s, id);
  });

  it('keeps thoughts and replies apart and records a plan as it moves', async () => {
    const s = setup();
    const id = await start(s);
    prompt(s, id, '/think');
    await idle(s, id);
    expect(s.service.get(id).items.map((i) => i.kind)).toEqual(['user', 'thought', 'agent']);
    prompt(s, id, '/plan');
    await idle(s, id);
    expect(s.service.get(id).plan?.map((e) => e.status)).toEqual([
      'completed',
      'completed',
      'completed',
    ]);
  });

  it('turns a protocol error into a visible notice and stays usable', async () => {
    const s = setup();
    const id = await start(s);
    prompt(s, id, '/fail');
    await idle(s, id);
    const detail = s.service.get(id);
    expect(detail.error).toContain('failed on purpose');
    expect(itemsOf(s, id, 'notice')[0]).toMatchObject({ level: 'error' });
    prompt(s, id, 'still there?');
    await idle(s, id);
    expect(s.service.get(id).error).toBeNull();
  });

  it('marks the session failed, with the agent’s last words, when the process dies mid-turn', async () => {
    const s = setup();
    const id = await start(s);
    prompt(s, id, '/crash');
    await until(() => s.service.get(id).status === 'failed', 'failed');
    expect(s.service.get(id).error).toMatch(/ended \(exit code 3\): fake agent crashed on purpose/);
    expect(() => prompt(s, id, 'hello?')).toThrowError(/stopped on an error/);
  });
});

describe('approvals', () => {
  async function asking(s: ReturnType<typeof setup>, text = '/edit src/a.txt') {
    const id = await start(s);
    prompt(s, id, text);
    const permission = await until(
      () => itemsOf(s, id, 'permission').find((p) => p.status === 'pending'),
      'an approval',
    );
    return { id, permission };
  }

  it('waits for the person: nothing is approved on their behalf', async () => {
    const s = setup();
    const { id, permission } = await asking(s);
    expect(permission).toMatchObject({
      title: 'Edit src/a.txt',
      tool: 'edit',
      status: 'pending',
      optionId: null,
    });
    expect(permission.input).toBe('{"path":"src/a.txt"}');
    expect(permission.options.map((o) => [o.id, o.kind])).toEqual([
      ['allow', 'allow_once'],
      ['always', 'allow_always'],
      ['reject', 'reject_once'],
    ]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const detail = s.service.get(id);
    expect(detail.status).toBe('running');
    expect(detail.waiting).toBe(1);
    expect(itemsOf(s, id, 'tool')[0]).toMatchObject({ status: 'pending', content: [] });
  });

  it('lets the agent go on, and shows what it changed, once the person allows it', async () => {
    const s = setup();
    const { id, permission } = await asking(s);
    const answered = s.service.answer(id, permission.id, 'allow');
    expect(answered).toMatchObject({
      duplicate: false,
      item: { status: 'selected', optionId: 'allow' },
    });
    await idle(s, id);
    const detail = s.service.get(id);
    expect(detail.waiting).toBe(0);
    expect(itemsOf(s, id, 'tool')[0]).toMatchObject({
      status: 'completed',
      locations: [{ path: 'src/a.txt', line: null }],
      content: [
        {
          type: 'diff',
          path: 'src/a.txt',
          oldText: 'hello\n',
          newText: 'hello, world\n',
          truncated: false,
        },
      ],
    });
    expect(itemsOf(s, id, 'agent').at(-1)?.text).toBe('Edited src/a.txt.');
  });

  it('tells the agent no when the person rejects, and the agent accepts it', async () => {
    const s = setup();
    const { id, permission } = await asking(s);
    s.service.answer(id, permission.id, 'reject');
    await idle(s, id);
    expect(itemsOf(s, id, 'tool')[0]?.status).toBe('failed');
    expect(itemsOf(s, id, 'agent').at(-1)?.text).toBe('Okay, I left it alone.');
  });

  it('accepts the same answer twice, refuses a different one and refuses an option that was never offered', async () => {
    const s = setup();
    const { id, permission } = await asking(s);
    expect(() => s.service.answer(id, permission.id, 'delete-everything')).toThrowError(
      /did not offer that option/,
    );
    expect(s.service.get(id).waiting).toBe(1);
    s.service.answer(id, permission.id, 'allow');
    expect(s.service.answer(id, permission.id, 'allow').duplicate).toBe(true);
    expect(() => s.service.answer(id, permission.id, 'reject')).toThrowError(/already answered/);
    expect(() => s.service.answer(id, 'p999', 'allow')).toThrowError(AgentError);
    await idle(s, id);
  });

  it('cancels a waiting approval when the turn is stopped, and the agent stops without doing it', async () => {
    const s = setup();
    const { id, permission } = await asking(s);
    expect(s.service.cancel(id)).toEqual({ cancelled: true });
    await idle(s, id);
    const detail = s.service.get(id);
    expect(detail.stopReason).toBe('cancelled');
    expect(detail.waiting).toBe(0);
    expect(itemsOf(s, id, 'permission')[0]).toMatchObject({
      id: permission.id,
      status: 'cancelled',
    });
    expect(itemsOf(s, id, 'tool')[0]?.status).toBe('pending'); // never completed: nothing happened
    expect(() => s.service.answer(id, permission.id, 'allow')).toThrowError(/cancelled/);
  });

  it('cancels a waiting approval when the agent goes away', async () => {
    const s = setup();
    const { id } = await asking(s);
    s.service.remove(id);
    expect(() => s.service.get(id)).toThrowError(AgentError);
  });

  it('shows a command the agent wants to run, as the agent described it', async () => {
    const s = setup();
    const { id, permission } = await asking(s, '/run ls -la');
    expect(permission).toMatchObject({ title: 'Run ls -la', tool: 'execute' });
    expect(permission.input).toBe('{"command":"ls -la"}');
    s.service.answer(id, permission.id, 'allow');
    await idle(s, id);
    expect(itemsOf(s, id, 'tool')[0]?.content).toEqual([
      { type: 'text', text: '(simulated) ls -la\n', truncated: false },
    ]);
  });
});

describe('stopping', () => {
  it('stops a turn that is streaming', async () => {
    const s = setup();
    const id = await start(s);
    prompt(s, id, '/slow');
    await until(() => itemsOf(s, id, 'agent')[0]?.text.includes('tick 2'), 'some output');
    expect(s.service.cancel(id)).toEqual({ cancelled: true });
    await idle(s, id);
    expect(s.service.get(id).stopReason).toBe('cancelled');
    expect(s.service.cancel(id)).toEqual({ cancelled: false });
  });

  it('ends an agent that ignores the request to stop, and says so', async () => {
    const s = setup();
    const id = await start(s);
    prompt(s, id, '/stubborn');
    await until(() => itemsOf(s, id, 'agent').length > 0, 'the agent to start working');
    s.service.cancel(id);
    await until(() => s.service.get(id).status === 'closed', 'the agent to be ended');
    expect(s.service.get(id).error).toMatch(/did not stop when asked/);
    expect(itemsOf(s, id, 'notice')[0]?.text).toMatch(/did not stop when asked/);
  });

  it('ends the process but keeps the transcript when the session is stopped', async () => {
    const s = setup();
    const id = await start(s);
    prompt(s, id, 'remember me');
    await idle(s, id);
    s.service.stop(id);
    const detail = s.service.get(id);
    expect(detail.status).toBe('closed');
    expect(itemsOf(s, id, 'agent')[0]?.text).toBe('You said: remember me');
    expect(() => prompt(s, id, 'more')).toThrowError(/has ended/);
  });

  it('ends the process of a removed session, and every process when the daemon closes', async () => {
    const s = setup();
    const a = await start(s);
    const b = await start(s);
    const alive = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    const [pidA, pidB] = s.service.processIds();
    expect(alive(pidA as number)).toBe(true);
    s.service.remove(a);
    await until(() => !alive(pidA as number), 'the removed agent to end');
    expect(alive(pidB as number)).toBe(true);
    s.service.close();
    await until(() => !alive(pidB as number), 'the other agent to end');
    expect(() => s.service.get(b)).toThrowError(AgentError);
  });
});

describe('signing in', () => {
  it('waits for a sign-in the agent asked for, then goes on once the person signs in', async () => {
    const s = setup({ env: { FAKE_AGENT_AUTH: '1' } });
    const id = await start(s, 'auth_required');
    expect(s.service.get(id).authMethods).toEqual([
      { id: 'fake-login', name: 'Fake sign-in', description: 'Pretends to sign in (tests only).' },
    ]);
    expect(() => prompt(s, id, 'hi')).toThrowError(/sign in first/);
    expect(() => s.service.authenticate(id, 'something-else')).toThrowError(/did not offer/);
    s.service.authenticate(id, 'fake-login');
    await until(() => s.service.get(id).status === 'ready', 'ready after signing in');
    expect(s.service.get(id).authMethods).toEqual([]);
    prompt(s, id, 'now?');
    await idle(s, id);
    expect(() => s.service.authenticate(id, 'fake-login')).toThrowError(/not waiting/);
  });

  it('says so when an agent wants a sign-in but offers no way to do it here', async () => {
    const s = setup({
      args: [
        '-e',
        // A tiny agent: hello with no sign-in methods, then "authentication required" for a session.
        `const rl = require('readline').createInterface({ input: process.stdin });
         rl.on('line', (l) => { const m = JSON.parse(l);
           const reply = (r) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...r }) + '\\n');
           if (m.method === 'initialize') reply({ result: { protocolVersion: 1, authMethods: [] } });
           else reply({ error: { code: -32000, message: 'Authentication required' } }); });`,
      ],
    });
    const id = await start(s, 'failed');
    expect(s.service.get(id).error).toMatch(/offers no way to do that from here/);
  });
});

describe('following events', () => {
  function collect(s: ReturnType<typeof setup>, id: string, after = 0) {
    const events: AgentEvent[] = [];
    let gone = false;
    const stop = s.service.subscribe(id, after, {
      send: (e) => events.push(e),
      gone: () => {
        gone = true;
      },
    });
    return { events, stop, wasGone: () => gone };
  }

  it('gives a late reader the same session as one who followed from the start', async () => {
    const s = setup();
    const id = await start(s);
    const live = collect(s, id);
    prompt(s, id, '/edit a.txt');
    const permission = await until(
      () => itemsOf(s, id, 'permission').find((p) => p.status === 'pending'),
      'an approval',
    );
    s.service.answer(id, permission.id, 'allow');
    await idle(s, id);

    const final = s.service.get(id);
    expect(live.events.map((e) => e.seq)).toEqual(
      Array.from({ length: final.eventSeq }, (_, i) => i + 1),
    );
    const blank: AgentSessionDetail = {
      ...final,
      status: 'starting',
      error: null,
      stopReason: null,
      agentName: null,
      authMethods: [],
      waiting: 0,
      items: [],
      plan: null,
      eventSeq: 0,
    };
    const rebuilt = live.events.reduce(applyAgentEvent, blank);
    expect({ ...rebuilt, updatedAt: '' }).toEqual({ ...final, updatedAt: '' });

    // A reader that read the session part-way and then followed events ends up in the same place.
    const half = Math.floor(final.eventSeq / 2);
    const partway = live.events.filter((e) => e.seq <= half).reduce(applyAgentEvent, blank);
    const resumed = collect(s, id, half);
    expect(resumed.events.map((e) => e.seq)[0]).toBe(half + 1);
    const caughtUp = resumed.events.reduce(applyAgentEvent, partway);
    expect({ ...caughtUp, updatedAt: '' }).toEqual({ ...final, updatedAt: '' });
    live.stop?.();
    resumed.stop?.();
  });

  it('says to read the session again when it no longer holds that far back', async () => {
    const s = setup({ service: { replayEvents: 4 } });
    const id = await start(s);
    prompt(s, id, 'a few words to make several events');
    await idle(s, id);
    expect(
      s.service.subscribe(id, 1, { send: () => undefined, gone: () => undefined }),
    ).toBeUndefined();
    const latest = s.service.get(id).eventSeq;
    const caught = collect(s, id, latest);
    expect(caught.stop).toBeTypeOf('function');
    expect(caught.events).toEqual([]);
  });

  it('tells followers when the session is removed', async () => {
    const s = setup();
    const id = await start(s);
    const live = collect(s, id);
    s.service.remove(id);
    expect(live.wasGone()).toBe(true);
  });

  it('forgets the oldest ended session to make room, never a running one', async () => {
    const s = setup({ service: { maxSessions: 2, maxKept: 2 } });
    const first = await start(s);
    const second = await start(s);
    s.service.stop(first);
    const third = await start(s);
    expect(s.service.list().map((x) => x.id)).toEqual([second, third]);
  });
});

// What `npm install -g` leaves on Windows is a .cmd file, not a program. Only a real Windows run can
// show that the quoting reaches cmd.exe and the agent answers; the unit tests in launch.test.ts show
// the command line that is built.
describe.runIf(process.platform === 'win32')('an agent that is only a Windows .cmd file', () => {
  it('starts through cmd.exe, passes its arguments on and streams a reply', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent shim '));
    folders.push(dir);
    const shim = join(dir, 'fake agent.cmd');
    writeFileSync(
      shim,
      `@"${process.execPath}" --disable-warning=ExperimentalWarning "${FAKE_AGENT}" %*\r\n`,
    );
    const s = setup({ command: shim, args: ['--acp'] });
    const id = await start(s);
    prompt(s, id, 'hello through a shim');
    await idle(s, id);
    expect(itemsOf(s, id, 'agent')[0]?.text).toBe('You said: hello through a shim');
  });
});
