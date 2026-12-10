/**
 * A stand-in ACP agent for tests, the browser suite and the proof recording. It is built on the real
 * `@agentclientprotocol/sdk` agent API and speaks the real wire protocol over stdio, so the daemon
 * talks to it exactly as it would to Gemini CLI. It is NOT a real coding agent: it never reads,
 * writes or runs anything. A "run" or an "edit" only pretends, so approving one is safe.
 *
 * Run it as a program (`node fake-agent.ts`; Node 22.18+ runs TypeScript without a flag). This file
 * uses only syntax Node can strip, and no relative imports, so it also runs unbuilt.
 *
 * What it does, by what the prompt says:
 *   /edit <path>   asks for approval, then reports a small diff of <path>
 *   /run <command> asks for approval, then reports the command as "run" (it is not)
 *   /plan          sends a plan, then moves through it
 *   /think         sends a thought, then an answer
 *   /slow          streams until it is stopped
 *   /crash         exits with an error
 *   /fail          answers the prompt with a protocol error
 *   /stubborn      ignores a request to stop
 *   /env NAME      says the value of an environment variable it was started with
 *   anything else  echoes it back
 * Start it with --needs-sign-in (or set FAKE_AGENT_AUTH=1) to make it require a sign-in first
 * (method id "fake-login").
 */
import { Readable, Writable } from 'node:stream';
import {
  RequestError,
  agent,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  type SessionUpdate,
} from '@agentclientprotocol/sdk';

const needsSignIn =
  process.env['FAKE_AGENT_AUTH'] === '1' || process.argv.includes('--needs-sign-in');
let signedIn = !needsSignIn;
let sessionCounter = 0;
let turnCounter = 0;
const turns = new Map<string, AbortController>();

const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

const app = agent({ name: 'fake-agent' })
  .onRequest(methods.agent.initialize, () => ({
    protocolVersion: PROTOCOL_VERSION,
    agentInfo: { name: 'fake-agent', title: 'Fake agent', version: '1.0.0' },
    agentCapabilities: {},
    authMethods: needsSignIn
      ? [
          {
            id: 'fake-login',
            name: 'Fake sign-in',
            description: 'Pretends to sign in (tests only).',
          },
        ]
      : [],
  }))
  .onRequest(methods.agent.authenticate, ({ params }) => {
    if (params.methodId !== 'fake-login')
      throw RequestError.invalidParams(undefined, 'Unknown method.');
    signedIn = true;
    return {};
  })
  .onRequest(methods.agent.session.new, () => {
    if (!signedIn) throw RequestError.authRequired(undefined, 'Sign in first.');
    sessionCounter += 1;
    return { sessionId: `fake-session-${sessionCounter}` };
  })
  .onNotification(methods.agent.session.cancel, ({ params }) => {
    turns.get(params.sessionId)?.abort();
  })
  .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
    const { sessionId } = params;
    const text = params.prompt.map((block) => (block.type === 'text' ? block.text : '')).join('');
    const stop = new AbortController();
    turns.set(sessionId, stop);
    turnCounter += 1;
    const messageId = `reply-${turnCounter}`;

    const say = (chunk: string): Promise<void> =>
      client.notify(methods.client.session.update, {
        sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId,
          content: { type: 'text', text: chunk },
        },
      });
    const tell = (update: SessionUpdate): Promise<void> =>
      client.notify(methods.client.session.update, { sessionId, update });

    try {
      const [command = '', ...rest] = text.trim().split(/\s+/);
      const argument = rest.join(' ');

      if (command === '/crash') {
        process.stderr.write('fake agent crashed on purpose\n');
        process.exit(3);
      }
      if (command === '/fail')
        throw RequestError.internalError(undefined, 'The fake agent failed on purpose.');

      if (command === '/stubborn') {
        await say('Working, and not listening. ');
        await new Promise<never>(() => undefined); // never answers; the daemon has to end it
      }

      if (command === '/env') {
        await say(`${argument}=${process.env[argument] ?? '(unset)'}`);
        return { stopReason: 'end_turn' };
      }

      if (command === '/slow') {
        for (let i = 0; i < 600 && !stop.signal.aborted; i += 1) {
          await say(`tick ${i + 1} `);
          await sleep(100, stop.signal);
        }
        return { stopReason: stop.signal.aborted ? 'cancelled' : 'end_turn' };
      }

      if (command === '/think') {
        await tell({
          sessionUpdate: 'agent_thought_chunk',
          content: { type: 'text', text: 'Weighing the options. ' },
        });
        await say('I thought about it.');
        return { stopReason: 'end_turn' };
      }

      if (command === '/plan') {
        const entries = ['Read the code', 'Make the change', 'Run the tests'].map((content) => ({
          content,
          priority: 'medium' as const,
          status: 'pending' as const,
        }));
        await tell({ sessionUpdate: 'plan', entries });
        for (let i = 0; i < entries.length; i += 1) {
          await sleep(30, stop.signal);
          await tell({
            sessionUpdate: 'plan',
            entries: entries.map((e, j) => ({
              ...e,
              status:
                j < i
                  ? ('completed' as const)
                  : j === i
                    ? ('in_progress' as const)
                    : ('pending' as const),
            })),
          });
        }
        await tell({
          sessionUpdate: 'plan',
          entries: entries.map((e) => ({ ...e, status: 'completed' as const })),
        });
        await say('The plan is done.');
        return { stopReason: 'end_turn' };
      }

      if (command === '/edit' || command === '/run') {
        const editing = command === '/edit';
        const target = argument || (editing ? 'notes.txt' : 'echo hello');
        const toolCallId = `tool-${turnCounter}`;
        await tell({
          sessionUpdate: 'tool_call',
          toolCallId,
          title: editing ? `Edit ${target}` : `Run ${target}`,
          kind: editing ? 'edit' : 'execute',
          status: 'pending',
          locations: editing ? [{ path: target }] : [],
          rawInput: editing ? { path: target } : { command: target },
        });
        const answer = await client.request(methods.client.session.requestPermission, {
          sessionId,
          toolCall: { toolCallId },
          options: [
            { optionId: 'allow', name: 'Allow once', kind: 'allow_once' },
            { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
            { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
          ],
        });
        if (answer.outcome.outcome === 'cancelled') return { stopReason: 'cancelled' };
        const allowed = answer.outcome.optionId === 'allow' || answer.outcome.optionId === 'always';
        if (!allowed) {
          await tell({ sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' });
          await say('Okay, I left it alone.');
          return { stopReason: 'end_turn' };
        }
        await tell({ sessionUpdate: 'tool_call_update', toolCallId, status: 'in_progress' });
        await sleep(30, stop.signal);
        await tell({
          sessionUpdate: 'tool_call_update',
          toolCallId,
          status: 'completed',
          content: editing
            ? [{ type: 'diff', path: target, oldText: 'hello\n', newText: 'hello, world\n' }]
            : [{ type: 'content', content: { type: 'text', text: `(simulated) ${target}\n` } }],
        });
        await say(editing ? `Edited ${target}.` : 'Done (this agent only pretends to run things).');
        return { stopReason: 'end_turn' };
      }

      for (const word of `You said: ${text}`.split(/(?<= )/)) {
        if (stop.signal.aborted) return { stopReason: 'cancelled' };
        await say(word);
        await sleep(15, stop.signal);
      }
      return { stopReason: stop.signal.aborted ? 'cancelled' : 'end_turn' };
    } finally {
      turns.delete(sessionId);
    }
  });

app.connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
