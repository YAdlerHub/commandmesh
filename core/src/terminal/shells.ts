import { basename, win32 } from 'node:path';

/** A shell the daemon can start in a terminal. `path` and `args` never leave the daemon. */
export interface ShellChoice {
  id: string;
  label: string;
  path: string;
  args: string[];
}

export interface ShellDeps {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  exists: (path: string) => boolean;
  /** The text of a file, or null when it cannot be read. */
  readFile: (path: string) => string | null;
}

function idOf(path: string): string {
  return basename(path.replaceAll('\\', '/'))
    .replace(/\.exe$/i, '')
    .toLowerCase();
}

function windowsShells(deps: ShellDeps): { shells: ShellChoice[]; defaultId: string } {
  const root = deps.env['SystemRoot'] ?? deps.env['SYSTEMROOT'] ?? 'C:\\Windows';
  const programFiles = deps.env['ProgramFiles'] ?? 'C:\\Program Files';
  const candidates: ShellChoice[] = [
    {
      id: 'pwsh',
      label: 'PowerShell 7',
      path: win32.join(programFiles, 'PowerShell', '7', 'pwsh.exe'),
      args: ['-NoLogo'],
    },
    {
      id: 'powershell',
      label: 'Windows PowerShell',
      path: win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      args: ['-NoLogo'],
    },
    {
      id: 'cmd',
      label: 'Command Prompt',
      path: deps.env['ComSpec'] ?? deps.env['COMSPEC'] ?? win32.join(root, 'System32', 'cmd.exe'),
      args: [],
    },
  ];
  const shells = candidates.filter((c) => deps.exists(c.path));
  // cmd.exe is part of Windows; if nothing was found by path the machine is unusual, but it exists.
  if (shells.length === 0) shells.push(candidates[2] as ShellChoice);
  return { shells, defaultId: (shells[0] as ShellChoice).id };
}

function posixShells(deps: ShellDeps): { shells: ShellChoice[]; defaultId: string } {
  const found: string[] = [];
  const own = deps.env['SHELL'];
  if (own?.startsWith('/')) found.push(own);
  for (const line of (deps.readFile('/etc/shells') ?? '').split('\n')) {
    const entry = line.trim();
    if (entry.startsWith('/') && !entry.startsWith('#')) found.push(entry);
  }
  found.push('/bin/sh');

  const shells: ShellChoice[] = [];
  for (const path of found) {
    const id = idOf(path);
    if (id === '' || id === 'nologin' || id === 'false') continue;
    if (shells.some((s) => s.id === id) || !deps.exists(path)) continue;
    shells.push({ id, label: id, path, args: [] });
  }
  if (shells.length === 0) shells.push({ id: 'sh', label: 'sh', path: '/bin/sh', args: [] });
  const wanted = own ? idOf(own) : '';
  const defaultId = shells.find((s) => s.id === wanted)?.id ?? (shells[0] as ShellChoice).id;
  return { shells, defaultId };
}

/** Which shells this machine offers, and which one a new terminal starts with. Pure. */
export function detectShells(deps: ShellDeps): { shells: ShellChoice[]; defaultId: string } {
  return deps.platform === 'win32' ? windowsShells(deps) : posixShells(deps);
}
