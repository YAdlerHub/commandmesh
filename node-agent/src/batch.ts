/**
 * Windows cannot run `.cmd`/`.bat` files without going through `cmd.exe`, and since Node 20.12 it
 * refuses to try: `spawn`/`execFile` on such a file throws `EINVAL` synchronously. npm-installed
 * CLIs (claude, codex, gemini, npm itself) are all `.cmd` shims on Windows, so both discovery
 * probes and dispatched jobs must go through this wrapper.
 *
 * Because `cmd.exe` re-parses its command line, every argument must come from a conservative
 * alphabet; anything else is refused instead of being interpreted.
 */
const SAFE_CMD_ARG = /^[\w@.,:=+/\\ -]*$/;

export function isBatchFile(file: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' && /\.(cmd|bat)$/i.test(file);
}

export function assertSafeForCmd(args: readonly string[]): void {
  for (const arg of args) {
    if (!SAFE_CMD_ARG.test(arg)) {
      throw new Error(
        `Argument ${JSON.stringify(arg)} contains characters that are unsafe for a Windows batch command.`,
      );
    }
  }
}

export interface BatchInvocation {
  file: string;
  args: string[];
  /** Must be passed to spawn/execFile as `windowsVerbatimArguments: true`. */
  verbatim: true;
}

export function batchInvocation(
  file: string,
  args: readonly string[],
  comspec: string = process.env['ComSpec'] ?? 'cmd.exe',
): BatchInvocation {
  assertSafeForCmd(args);
  if (/["%]/.test(file)) {
    throw new Error(`Path ${JSON.stringify(file)} is unsafe for a Windows batch command.`);
  }
  const quoted = [file, ...args].map((a) => `"${a}"`).join(' ');
  return { file: comspec, args: ['/d', '/s', '/c', `"${quoted}"`], verbatim: true };
}
