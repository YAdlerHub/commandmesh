import { describe, expect, it } from 'vitest';
import { detectShells, type ShellDeps } from './shells.js';

const deps = (
  over: Partial<ShellDeps> & { present?: string[]; etcShells?: string },
): ShellDeps => ({
  platform: 'linux',
  env: {},
  exists: (p) => (over.present ?? []).includes(p),
  readFile: (p) => (p === '/etc/shells' ? (over.etcShells ?? null) : null),
  ...over,
});

describe('detectShells on Linux and macOS', () => {
  it('offers the login shell first and makes it the default', () => {
    const found = detectShells(
      deps({
        env: { SHELL: '/usr/bin/zsh' },
        present: ['/usr/bin/zsh', '/bin/bash', '/bin/sh'],
        etcShells: '# comment\n/bin/bash\n/usr/bin/zsh\n/bin/sh\n',
      }),
    );
    expect(found.shells.map((s) => s.id)).toEqual(['zsh', 'bash', 'sh']);
    expect(found.defaultId).toBe('zsh');
    expect(found.shells[0]?.path).toBe('/usr/bin/zsh');
  });

  it('lists only shells that exist, once each, and never a nologin entry', () => {
    const found = detectShells(
      deps({
        present: ['/bin/bash', '/usr/bin/bash', '/bin/sh'],
        etcShells: '/bin/bash\n/usr/bin/bash\n/sbin/nologin\n/usr/bin/fish\n',
      }),
    );
    expect(found.shells.map((s) => s.id)).toEqual(['bash', 'sh']);
    expect(found.shells[0]?.path).toBe('/bin/bash'); // the first of two paths with one name
  });

  it('ignores a SHELL that is not an absolute path or does not exist', () => {
    const found = detectShells(
      deps({ env: { SHELL: 'bash' }, present: ['/bin/bash', '/bin/sh'], etcShells: '/bin/bash\n' }),
    );
    expect(found.shells.map((s) => s.id)).toEqual(['bash', 'sh']);
    const missing = detectShells(
      deps({ env: { SHELL: '/opt/gone/zsh' }, present: ['/bin/sh'], etcShells: '' }),
    );
    expect(missing.shells.map((s) => s.id)).toEqual(['sh']);
  });

  it('falls back to /bin/sh on a machine that reports nothing', () => {
    const found = detectShells(deps({}));
    expect(found.shells).toEqual([{ id: 'sh', label: 'sh', path: '/bin/sh', args: [] }]);
    expect(found.defaultId).toBe('sh');
  });
});

describe('detectShells on Windows', () => {
  const win = (present: string[], env: NodeJS.ProcessEnv = {}): ShellDeps =>
    deps({ platform: 'win32', env, present });

  it('prefers PowerShell 7, then Windows PowerShell, then cmd', () => {
    const all = detectShells(
      win([
        'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
        'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
        'C:\\Windows\\System32\\cmd.exe',
      ]),
    );
    expect(all.shells.map((s) => s.id)).toEqual(['pwsh', 'powershell', 'cmd']);
    expect(all.defaultId).toBe('pwsh');
    expect(all.shells[0]?.args).toEqual(['-NoLogo']);

    const some = detectShells(
      win([
        'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
        'C:\\Windows\\System32\\cmd.exe',
      ]),
    );
    expect(some.defaultId).toBe('powershell');
  });

  it('uses ComSpec and SystemRoot when they say so, and always offers cmd', () => {
    const found = detectShells(win(['D:\\Win\\System32\\cmd.exe'], { SystemRoot: 'D:\\Win' }));
    expect(found.shells).toEqual([
      { id: 'cmd', label: 'Command Prompt', path: 'D:\\Win\\System32\\cmd.exe', args: [] },
    ]);
    const bare = detectShells(win([]));
    expect(bare.shells.map((s) => s.id)).toEqual(['cmd']);
  });
});
