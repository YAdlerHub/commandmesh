import { z } from 'zod';

/**
 * Terminals hosted by the daemon on its own machine (S4b). One contract for the REST calls, the
 * per-terminal WebSocket and the limits, used by the daemon to validate and by the web app to read.
 *
 * Offsets (`end`) count UTF-16 code units of output since the terminal started. A client remembers
 * the last `end` it drew; after a dropped connection it asks for everything after that, and the
 * daemon answers with just the missing output, or with a `snapshot` when it no longer holds that
 * far back.
 */
export const TERMINAL_API = {
  shells: '/api/v1/terminal/shells',
  sessions: '/api/v1/terminal/sessions',
} as const;

export const terminalSocketPath = (id: string): string => `/ws/terminal/${id}`;

export const TERMINAL_LIMITS = {
  /** Terminals the daemon holds at once (running or exited and not yet removed). */
  sessions: 16,
  cols: { min: 20, max: 500, default: 100 },
  rows: { min: 5, max: 200, default: 30 },
  /** One input message from the page. Larger pastes are sent in pieces by the page. */
  inputChars: 64 * 1024,
  /** Output kept per terminal for a page that connects late or reconnects. */
  replayChars: 256 * 1024,
  cwdChars: 1024,
  titleChars: 80,
} as const;

/** WebSocket close codes the daemon uses on a terminal socket. */
export const TERMINAL_CLOSE = {
  /** The terminal does not exist (it was removed, or the daemon restarted). */
  gone: 4404,
  /** The page fell too far behind; reconnect and ask for what is missing. */
  slow: 4408,
} as const;

const SizeSchema = {
  cols: z.number().int().min(TERMINAL_LIMITS.cols.min).max(TERMINAL_LIMITS.cols.max),
  rows: z.number().int().min(TERMINAL_LIMITS.rows.min).max(TERMINAL_LIMITS.rows.max),
};

export const TerminalStatusSchema = z.enum(['running', 'exited']);

export const TerminalSessionSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  /** The shell's id from `GET /shells` (for example `bash` or `powershell`). */
  shell: z.string(),
  cwd: z.string(),
  ...SizeSchema,
  status: TerminalStatusSchema,
  /** Set once the process has ended. `null` while running, or when ended by a signal. */
  exitCode: z.number().int().nullable(),
  signal: z.number().int().nullable(),
  createdAt: z.iso.datetime(),
  exitedAt: z.iso.datetime().nullable(),
});
export type TerminalSession = z.infer<typeof TerminalSessionSchema>;

export const TerminalListSchema = z.array(TerminalSessionSchema);

export const ShellOptionSchema = z.object({ id: z.string(), label: z.string() });
export type ShellOption = z.infer<typeof ShellOptionSchema>;

export const ShellListSchema = z.object({
  shells: z.array(ShellOptionSchema),
  defaultShell: z.string(),
  /** Where a terminal starts when no folder is given. */
  home: z.string(),
});
export type ShellList = z.infer<typeof ShellListSchema>;

export const CreateTerminalSchema = z.object({
  shell: z.string().min(1).max(40).optional(),
  cwd: z.string().min(1).max(TERMINAL_LIMITS.cwdChars).optional(),
  cols: SizeSchema.cols.optional(),
  rows: SizeSchema.rows.optional(),
});
export type CreateTerminal = z.infer<typeof CreateTerminalSchema>;

/* ── the per-terminal WebSocket ── */

/** Page to daemon. */
export const TerminalClientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('input'), data: z.string().max(TERMINAL_LIMITS.inputChars) }),
  z.object({ type: z.literal('resize'), ...SizeSchema }),
]);
export type TerminalClientMessage = z.infer<typeof TerminalClientMessageSchema>;

/** Daemon to page. */
export const TerminalServerMessageSchema = z.discriminatedUnion('type', [
  /** Clear the screen and draw this: everything the daemon still holds. */
  z.object({ type: z.literal('snapshot'), data: z.string(), end: z.number().int().nonnegative() }),
  /** Append this to what is already drawn. */
  z.object({ type: z.literal('output'), data: z.string(), end: z.number().int().nonnegative() }),
  /** The process ended. Output may still follow a late `snapshot` on reconnect. */
  z.object({
    type: z.literal('exit'),
    exitCode: z.number().int().nullable(),
    signal: z.number().int().nullable(),
  }),
]);
export type TerminalServerMessage = z.infer<typeof TerminalServerMessageSchema>;

/**
 * What a connecting page is sent, given its last drawn offset (`after`, absent for a new page) and
 * what the daemon still holds (`start` to `end`). Pure, so the daemon and its tests share one rule:
 * resume with only the missing output when possible, otherwise start the screen again.
 */
export function replayFor(
  held: { text: string; start: number; end: number },
  after: number | undefined,
): { kind: 'snapshot' | 'output'; data: string; end: number } | null {
  if (after !== undefined && after >= held.start && after <= held.end) {
    if (after === held.end) return null; // nothing missed
    return { kind: 'output', data: held.text.slice(after - held.start), end: held.end };
  }
  return { kind: 'snapshot', data: held.text, end: held.end };
}
