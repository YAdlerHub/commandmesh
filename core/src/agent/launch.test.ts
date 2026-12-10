import { describe, expect, it } from 'vitest';
import { findExecutable, launchSpec, UnsafeArgumentError, type LaunchDeps } from './launch.js';

function deps(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, files: string[]): LaunchDeps {
  return { platform, env, isRunnable: (path) => files.includes(path) };
}

describe('findExecutable', () => {
  it('finds a command on PATH, first match wins, and a full path as given', () => {
    const d = deps('linux', { PATH: '/usr/local/bin:/usr/bin' }, [
      '/usr/bin/gemini',
      '/usr/local/bin/gemini',
      '/opt/agent/run',
    ]);
    expect(findExecutable('gemini', d)).toBe('/usr/local/bin/gemini');
    expect(findExecutable('/opt/agent/run', d)).toBe('/opt/agent/run');
    expect(findExecutable('/opt/agent/missing', d)).toBeNull();
    expect(findExecutable('nothing', d)).toBeNull();
  });

  it('on Windows tries the PATHEXT extensions, so an npm .cmd shim is found by its plain name', () => {
    const d = deps('win32', { Path: 'C:\\Users\\me\\npm;C:\\Windows', PATHEXT: '.EXE;.CMD' }, [
      'C:\\Users\\me\\npm\\gemini.cmd',
    ]);
    expect(findExecutable('gemini', d)).toBe('C:\\Users\\me\\npm\\gemini.cmd');
    expect(findExecutable('C:\\Users\\me\\npm\\gemini', d)).toBe('C:\\Users\\me\\npm\\gemini.cmd');
    expect(findExecutable('gemini.cmd', d)).toBe('C:\\Users\\me\\npm\\gemini.cmd');
    expect(findExecutable('claude', d)).toBeNull();
  });

  it('does not treat a missing PATH as the current folder', () => {
    expect(findExecutable('agent', deps('linux', {}, ['./agent', 'agent']))).toBeNull();
  });
});

describe('launchSpec', () => {
  it('starts an ordinary program directly with its own arguments', () => {
    expect(launchSpec('/usr/bin/gemini', ['--acp'], { platform: 'linux', env: {} })).toEqual({
      file: '/usr/bin/gemini',
      args: ['--acp'],
      windowsVerbatimArguments: false,
    });
    expect(launchSpec('C:\\tools\\agent.exe', ['--x'], { platform: 'win32', env: {} }).file).toBe(
      'C:\\tools\\agent.exe',
    );
  });

  it('runs a Windows .cmd shim through cmd.exe with every part quoted', () => {
    const launch = launchSpec('C:\\Users\\me\\npm\\gemini.cmd', ['--acp', 'a b'], {
      platform: 'win32',
      env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
    });
    expect(launch.file).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(launch.windowsVerbatimArguments).toBe(true);
    expect(launch.args).toEqual([
      '/d',
      '/s',
      '/c',
      '""C:\\Users\\me\\npm\\gemini.cmd" "--acp" "a b""',
    ]);
  });

  it('refuses what cmd.exe would read as something else, rather than guessing', () => {
    for (const bad of ['a&b', 'a|b', 'a>b', '%PATH%', 'say "hi"', 'a^b', 'line\nbreak']) {
      expect(() => launchSpec('C:\\npm\\agent.cmd', [bad], { platform: 'win32', env: {} })).toThrow(
        UnsafeArgumentError,
      );
    }
    // The same characters are ordinary arguments to a real program, and to any program elsewhere.
    expect(() =>
      launchSpec('C:\\npm\\agent.exe', ['a&b'], { platform: 'win32', env: {} }),
    ).not.toThrow();
    expect(() =>
      launchSpec('/bin/agent.cmd', ['a&b'], { platform: 'linux', env: {} }),
    ).not.toThrow();
  });
});
