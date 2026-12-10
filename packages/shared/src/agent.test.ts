import { describe, expect, it } from 'vitest';
import {
  AGENT_LIMITS,
  AgentEventSchema,
  AgentItemSchema,
  AgentSessionDetailSchema,
  CreateAgentDefinitionSchema,
  CreateAgentSessionSchema,
  SendPromptSchema,
  agentStatusLabel,
  applyAgentEvent,
  clip,
  type AgentEvent,
  type AgentItem,
  type AgentSessionDetail,
} from './agent.js';

const base: AgentSessionDetail = {
  id: '6f1c2f0e-8c1a-4a56-9b53-2f0a3c0d7a11',
  agentId: 'gemini',
  agentLabel: 'Gemini CLI',
  title: 'Gemini CLI · work',
  cwd: '/home/me/work',
  status: 'ready',
  error: null,
  stopReason: null,
  agentName: null,
  authMethods: [],
  waiting: 0,
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
  items: [],
  plan: null,
  eventSeq: 0,
};

const agentText = (id: string, text = ''): AgentItem => ({
  kind: 'agent',
  id,
  text,
  truncated: false,
});

const permission = (id: string, status: 'pending' | 'selected' = 'pending'): AgentItem => ({
  kind: 'permission',
  id,
  toolCallId: 'call-1',
  title: 'Edit a.txt',
  tool: 'edit',
  input: null,
  options: [
    { id: 'allow', name: 'Allow once', kind: 'allow_once' },
    { id: 'reject', name: 'Reject', kind: 'reject_once' },
  ],
  status,
  optionId: status === 'selected' ? 'allow' : null,
});

function fold(events: AgentEvent[], from: AgentSessionDetail = base): AgentSessionDetail {
  return events.reduce(applyAgentEvent, from);
}

describe('agent contract', () => {
  it('reads a session and refuses an item of an unknown kind', () => {
    expect(AgentSessionDetailSchema.parse(base)).toEqual(base);
    expect(() => AgentItemSchema.parse({ kind: 'magic', id: 'x' })).toThrow();
  });

  it('validates a custom agent: a name or a full path, one line, no relative paths', () => {
    const ok = (command: string) =>
      CreateAgentDefinitionSchema.safeParse({ label: 'Mine', command }).success;
    expect(ok('my-agent')).toBe(true);
    expect(ok('/usr/local/bin/my-agent')).toBe(true);
    expect(ok('C:\\tools\\agent.cmd')).toBe(true);
    expect(ok('./agent')).toBe(false);
    expect(ok('..\\agent.exe')).toBe(false);
    expect(ok('agent\nrm')).toBe(false);
    expect(ok('   ')).toBe(false);
    expect(CreateAgentDefinitionSchema.parse({ label: ' Mine ', command: 'a' }).args).toEqual([]);
    expect(
      CreateAgentDefinitionSchema.safeParse({
        label: 'x',
        command: 'a',
        args: Array.from({ length: AGENT_LIMITS.args + 1 }, () => 'x'),
      }).success,
    ).toBe(false);
  });

  it('needs an agent id to start a session and a message id to send a prompt', () => {
    expect(CreateAgentSessionSchema.safeParse({ agentId: 'gemini' }).success).toBe(true);
    expect(CreateAgentSessionSchema.safeParse({ agentId: 'Bad Id' }).success).toBe(false);
    expect(SendPromptSchema.safeParse({ id: 'nope', text: 'hi' }).success).toBe(false);
    expect(SendPromptSchema.safeParse({ id: base.id, text: '' }).success).toBe(false);
  });
});

describe('applyAgentEvent', () => {
  it('adds items, appends deltas and keeps the order', () => {
    const state = fold([
      { seq: 1, type: 'item.added', item: agentText('m1', 'Hel') },
      { seq: 2, type: 'item.delta', id: 'm1', text: 'lo' },
      { seq: 3, type: 'item.added', item: agentText('m2', 'next') },
    ]);
    expect(state.items.map((i) => (i.kind === 'agent' ? i.text : ''))).toEqual(['Hello', 'next']);
    expect(state.eventSeq).toBe(3);
  });

  it('ignores an event it has already folded in, so a replay overlap is harmless', () => {
    const events: AgentEvent[] = [
      { seq: 1, type: 'item.added', item: agentText('m1', 'a') },
      { seq: 2, type: 'item.delta', id: 'm1', text: 'b' },
    ];
    const once = fold(events);
    const again = fold(events, once);
    expect(again).toBe(once);
    // And the same event delivered twice in one stream does not append twice.
    expect(fold([...events, events[1] as AgentEvent])).toEqual(once);
  });

  it('does not add an item twice', () => {
    const state = fold([
      { seq: 1, type: 'item.added', item: agentText('m1', 'a') },
      { seq: 2, type: 'item.added', item: agentText('m1', 'again') },
    ]);
    expect(state.items).toHaveLength(1);
    expect(state.eventSeq).toBe(2);
  });

  it('counts approvals that are waiting, and stops counting once one is answered', () => {
    const pending = fold([{ seq: 1, type: 'item.added', item: permission('p1') }]);
    expect(pending.waiting).toBe(1);
    const answered = applyAgentEvent(pending, {
      seq: 2,
      type: 'item.updated',
      item: permission('p1', 'selected'),
    });
    expect(answered.waiting).toBe(0);
    expect(answered.items[0]).toMatchObject({ status: 'selected', optionId: 'allow' });
  });

  it('cuts text that grows past the limit and says so', () => {
    const state = fold([
      { seq: 1, type: 'item.added', item: agentText('m1', 'x'.repeat(AGENT_LIMITS.itemChars - 2)) },
      { seq: 2, type: 'item.delta', id: 'm1', text: 'yyyyyy' },
    ]);
    const item = state.items[0] as Extract<AgentItem, { kind: 'agent' }>;
    expect(item.text).toHaveLength(AGENT_LIMITS.itemChars);
    expect(item.truncated).toBe(true);
  });

  it('never splits a surrogate pair when it cuts', () => {
    const [text, cut] = clip('ab😀cd', 3);
    expect(cut).toBe(true);
    expect(text).toBe('ab');
    expect(clip('abc', 3)).toEqual(['abc', false]);
  });

  it('drops the oldest answered items past the limit, never one that is waiting', () => {
    let state = fold([{ seq: 1, type: 'item.added', item: permission('p-wait') }]);
    for (let i = 0; i < AGENT_LIMITS.items + 5; i += 1) {
      state = applyAgentEvent(state, {
        seq: i + 2,
        type: 'item.added',
        item: agentText(`m${i}`, 'x'),
      });
    }
    expect(state.items).toHaveLength(AGENT_LIMITS.items);
    expect(state.items[0]?.id).toBe('p-wait');
    expect(state.waiting).toBe(1);
    expect(state.items.some((i) => i.id === 'm0')).toBe(false);
    expect(state.items.at(-1)?.id).toBe(`m${AGENT_LIMITS.items + 4}`);
  });

  it('takes a plan and a status change whole', () => {
    const state = fold([
      {
        seq: 1,
        type: 'plan.updated',
        plan: [{ content: 'Read the file', priority: 'high', status: 'in_progress' }],
      },
      {
        seq: 2,
        type: 'status.changed',
        status: 'failed',
        error: 'The agent stopped.',
        stopReason: null,
        agentName: 'Gemini CLI 0.73.0',
        authMethods: [],
      },
    ]);
    expect(state.plan).toHaveLength(1);
    expect(state).toMatchObject({
      status: 'failed',
      error: 'The agent stopped.',
      agentName: 'Gemini CLI 0.73.0',
    });
  });

  it('gives the same session whether it is read late or built from every event', () => {
    const events: AgentEvent[] = [
      { seq: 1, type: 'item.added', item: agentText('m1', 'a') },
      { seq: 2, type: 'item.added', item: permission('p1') },
      { seq: 3, type: 'item.delta', id: 'm1', text: 'b' },
      { seq: 4, type: 'item.updated', item: permission('p1', 'selected') },
    ];
    const whole = fold(events);
    const late = fold(events.slice(2), fold(events.slice(0, 2)));
    expect(late).toEqual(whole);
  });

  it('parses every event it can produce', () => {
    for (const e of [
      { seq: 1, type: 'item.added', item: agentText('m1') },
      { seq: 2, type: 'item.delta', id: 'm1', text: 'x' },
      { seq: 3, type: 'plan.updated', plan: [] },
    ]) {
      expect(AgentEventSchema.safeParse(e).success).toBe(true);
    }
    expect(
      AgentEventSchema.safeParse({ seq: 0, type: 'item.delta', id: 'a', text: '' }).success,
    ).toBe(false);
  });
});

describe('agentStatusLabel', () => {
  it('says when the agent is waiting on the person, not just "working"', () => {
    expect(agentStatusLabel({ status: 'running', waiting: 0 })).toBe('Working');
    expect(agentStatusLabel({ status: 'running', waiting: 1 })).toBe('Waiting for your approval');
    expect(agentStatusLabel({ status: 'running', waiting: 3 })).toBe('Waiting for 3 approvals');
    expect(agentStatusLabel({ status: 'auth_required', waiting: 0 })).toBe('Sign-in needed');
  });
});
