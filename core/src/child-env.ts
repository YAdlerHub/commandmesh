/**
 * The environment a program the daemon starts on a person's behalf (a terminal, a coding agent)
 * gets: the daemon's own environment, minus the daemon's own settings. The owner token and data
 * folder are the daemon's, not the program's.
 */
export function withoutDaemonSettings(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (key.startsWith('AETHEROS_') || key === 'ELECTRON_RUN_AS_NODE') continue;
    out[key] = value;
  }
  return out;
}
