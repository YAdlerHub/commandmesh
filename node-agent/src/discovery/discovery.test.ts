import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import type { Probe } from './exec.js';
import {
  discoverGpus,
  parseLspci,
  parseMacDisplays,
  parseNvidiaLive,
  parseNvidiaStatic,
  parseWindowsVideo,
} from './gpu.js';
import { discoverOllama } from './ollama.js';
import { createProbe, probe } from './exec.js';
import { detectTools, parseVersion } from './tools.js';
import { assertSafeForCmd, batchInvocation, isBatchFile } from '../batch.js';
import { which } from './which.js';
import { TOOL_CATALOG, findMethod, quoteForDisplay } from '../registry.js';
import { cpuPercent } from '../telemetry.js';

describe('GPU parsers (fixtures: no GPU in CI)', () => {
  it('parses nvidia-smi static and live output', () => {
    expect(
      parseNvidiaStatic('NVIDIA GeForce RTX 4090, 24564, 551.23\nNVIDIA T4, 15360, 535.1\n'),
    ).toEqual([
      { name: 'NVIDIA GeForce RTX 4090', vramBytes: 24564 * 1048576, driver: '551.23' },
      { name: 'NVIDIA T4', vramBytes: 15360 * 1048576, driver: '535.1' },
    ]);
    expect(parseNvidiaLive('NVIDIA T4, 37, 2048\n')).toEqual([
      { name: 'NVIDIA T4', utilizationPercent: 37, memoryUsedBytes: 2048 * 1048576 },
    ]);
    expect(parseNvidiaLive('NVIDIA T4, [N/A], [N/A]')[0]).toMatchObject({
      utilizationPercent: null,
      memoryUsedBytes: null,
    });
    expect(parseNvidiaStatic('')).toEqual([]);
  });

  it('treats the 32-bit Windows AdapterRAM cap as unknown instead of 4 GiB', () => {
    const capped = JSON.stringify({
      Name: 'RTX 4090',
      AdapterRAM: 4294967295,
      DriverVersion: '31.0',
    });
    expect(parseWindowsVideo(capped)).toEqual([
      { name: 'RTX 4090', vramBytes: null, driver: '31.0' },
    ]);
    const real = JSON.stringify([
      { Name: 'Intel UHD', AdapterRAM: 1073741824, DriverVersion: null },
    ]);
    expect(parseWindowsVideo(real)[0]?.vramBytes).toBe(1073741824);
    expect(parseWindowsVideo('not json')).toEqual([]);
  });

  it('parses macOS displays (Apple Silicon has no dedicated VRAM) and lspci', () => {
    const mac = JSON.stringify({
      SPDisplaysDataType: [
        { sppci_model: 'Apple M3 Pro' },
        { sppci_model: 'AMD Radeon Pro 560', spdisplays_vram: '4 GB' },
      ],
    });
    expect(parseMacDisplays(mac)).toEqual([
      { name: 'Apple M3 Pro', vramBytes: null, driver: null },
      { name: 'AMD Radeon Pro 560', vramBytes: 4 * 1024 * 1048576, driver: null },
    ]);
    const lspci =
      '00:02.0 "VGA compatible controller" "Intel Corporation" "UHD Graphics 630" -r02 "Dell" "x"\n00:1f.3 "Audio device" "Intel" "x"';
    expect(parseLspci(lspci)).toEqual([
      { name: 'Intel Corporation UHD Graphics 630', vramBytes: null, driver: null },
    ]);
  });

  it('reports no GPU (empty list, not a fake entry) when every probe fails', async () => {
    const none: Probe = () => Promise.resolve({ ok: false, stdout: '', stderr: 'not found' });
    for (const platform of ['linux', 'win32', 'darwin'] as const)
      expect(await discoverGpus(none, platform)).toEqual([]);
  });

  it('prefers nvidia-smi when present', async () => {
    const run: Probe = (file) =>
      Promise.resolve(
        file === 'nvidia-smi'
          ? { ok: true, stdout: 'GPU X, 8192, 1.0', stderr: '' }
          : { ok: false, stdout: '', stderr: '' },
      );
    expect((await discoverGpus(run, 'linux'))[0]?.name).toBe('GPU X');
  });
});

describe('tool detection', () => {
  it('parses versions from typical --version output', () => {
    expect(parseVersion('v22.23.5')).toBe('22.23.5');
    expect(parseVersion('git version 2.43.0')).toBe('2.43.0');
    expect(parseVersion('Python 3.13.18')).toBe('3.13.18');
    expect(parseVersion('ollama version is 0.5.7')).toBe('0.5.7');
    expect(parseVersion('1.0.12 (Claude Code)')).toBe('1.0.12');
    expect(parseVersion('no digits here')).toBeNull();
  });

  it('finds executables on given dirs only, and respects the executable bit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bin-'));
    const exe = join(dir, 'mytool');
    writeFileSync(exe, '#!/bin/sh\necho "mytool 1.2.3"\n');
    chmodSync(exe, 0o755);
    writeFileSync(join(dir, 'notexec'), 'x');
    chmodSync(join(dir, 'notexec'), 0o644);
    expect(which('mytool', [dir], 'linux')).toBe(exe);
    // Windows has no executable bit, so this can only be asserted on a POSIX host.
    if (process.platform !== 'win32') expect(which('notexec', [dir], 'linux')).toBeNull();
    expect(which('missing', [dir], 'linux')).toBeNull();
  });

  it('on Windows a file counts as executable only through a PATHEXT extension', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bin-'));
    writeFileSync(join(dir, 'tool.CMD'), 'x');
    writeFileSync(join(dir, 'plain'), 'x');
    writeFileSync(join(dir, 'app.exe'), 'x');
    expect(which('tool', [dir], 'win32', '.EXE;.CMD')).toBe(join(dir, 'tool.CMD'));
    expect(which('plain', [dir], 'win32', '.EXE;.CMD')).toBeNull(); // extensionless is not runnable
    expect(which('app.exe', [dir], 'win32', '.EXE;.CMD')).toBe(join(dir, 'app.exe'));
  });

  it('marks installed vs missing from real files and reports honest versions', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bin-'));
    // A real executable shim: a .cmd batch file on Windows (as npm-installed CLIs are), a script elsewhere.
    const git = join(dir, process.platform === 'win32' ? 'git.cmd' : 'git');
    if (process.platform === 'win32') {
      writeFileSync(git, '@echo off\r\necho git version 9.9.9\r\n');
    } else {
      writeFileSync(git, '#!/bin/sh\necho "git version 9.9.9"\n');
      chmodSync(git, 0o755);
    }
    const run = probe;
    const tools = await detectTools({ run, dirs: [dir] });
    const byId = Object.fromEntries(tools.map((t) => [t.id, t]));
    expect(byId['git']).toMatchObject({ status: 'installed', version: '9.9.9' });
    // PATHEXT is upper-case on Windows (git.CMD for git.cmd); the file system is case-insensitive there.
    expect(byId['git']?.path?.toLowerCase()).toBe(git.toLowerCase());
    expect(byId['ollama']).toMatchObject({ status: 'missing', version: null, path: null });
    expect(byId['antigravity']?.note).toMatch(/unverified/i);
    expect(tools).toHaveLength(TOOL_CATALOG.length);
  });

  it('probe never throws: a missing file, a directory and unsafe batch arguments are all ok:false', async () => {
    expect((await probe(join(tmpdir(), 'definitely-not-a-binary-xyz'), [])).ok).toBe(false);
    expect((await probe(tmpdir(), [])).ok).toBe(false);
    // Windows rules, forced on any host: unsafe batch arguments must resolve, never reject.
    expect((await createProbe('win32')('whatever.cmd', ['a & calc'])).ok).toBe(false);
  });

  it.runIf(process.platform === 'win32')(
    'probe runs a real .cmd shim through cmd.exe (the Windows EINVAL case)',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'bin '));
      const shim = join(dir, 'tool.cmd');
      writeFileSync(shim, '@echo off\r\necho tool 4.5.6 %~1\r\n');
      const result = await probe(shim, ['--version']);
      expect(result.ok).toBe(true);
      expect(result.stdout).toContain('tool 4.5.6 --version');
    },
  );
});

describe('Windows batch invocation (pure, runs everywhere)', () => {
  it('recognises batch files only on win32', () => {
    expect(isBatchFile('C:\\x\\claude.cmd', 'win32')).toBe(true);
    expect(isBatchFile('C:\\x\\run.BAT', 'win32')).toBe(true);
    expect(isBatchFile('C:\\x\\node.exe', 'win32')).toBe(false);
    expect(isBatchFile('/usr/bin/claude.cmd', 'linux')).toBe(false);
  });

  it('wraps the command for cmd.exe with every part quoted and verbatim arguments', () => {
    const inv = batchInvocation('C:\\Program Files\\nodejs\\npm.cmd', ['prefix', '-g'], 'cmd.exe');
    expect(inv.file).toBe('cmd.exe');
    expect(inv.verbatim).toBe(true);
    expect(inv.args).toEqual([
      '/d',
      '/s',
      '/c',
      '""C:\\Program Files\\nodejs\\npm.cmd" "prefix" "-g""',
    ]);
  });

  it('refuses arguments and paths that cmd.exe would interpret', () => {
    for (const bad of ['a & calc', 'a | b', '%PATH%', 'a"b', '^x', '$(x)', 'a;b'])
      expect(() => assertSafeForCmd([bad])).toThrow(/unsafe/);
    expect(() => assertSafeForCmd(['--flag=value', 'C:\\a b\\c.txt'])).not.toThrow();
    expect(() => batchInvocation('C:\\%TEMP%\\x.cmd', [], 'cmd.exe')).toThrow(/unsafe/);
  });
});

describe('install catalog', () => {
  it('offers only methods the OS can run, and shows the exact command', () => {
    const gemini = findMethod(TOOL_CATALOG, 'linux', 'gemini', 'npm');
    expect(gemini?.argv).toEqual(['npm', 'install', '-g', '@google/gemini-cli@latest']);
    expect(findMethod(TOOL_CATALOG, 'win32', 'git', 'winget')?.argv).toContain('Git.Git');
    expect(findMethod(TOOL_CATALOG, 'linux', 'git', 'apt')?.requiresElevation).toBe(true);
    expect(findMethod(TOOL_CATALOG, 'linux', 'git', 'winget')).toBeUndefined();
    expect(findMethod(TOOL_CATALOG, 'linux', 'docker', 'anything')).toBeUndefined();
    expect(findMethod(TOOL_CATALOG, 'linux', 'antigravity', 'npm')).toBeUndefined();
  });
  it('quotes display commands safely', () => {
    expect(quoteForDisplay(['sh', '-c', 'curl x | sh'])).toBe('sh -c "curl x | sh"');
  });
});

describe('Ollama discovery', () => {
  it('lists models from a live /api/tags and reports unreachable honestly', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/api/tags') {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            models: [{ name: 'llama3:8b', size: 4_700_000_000 }, { name: 'nomic-embed-text' }],
          }),
        );
      } else res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect(await discoverOllama(url)).toEqual({
      reachable: true,
      models: [
        { name: 'llama3:8b', sizeBytes: 4_700_000_000 },
        { name: 'nomic-embed-text', sizeBytes: null },
      ],
    });
    await new Promise<void>((r) => server.close(() => r()));
    expect(await discoverOllama(url, 300)).toEqual({ reachable: false, models: [] });
  });
});

describe('cpuPercent', () => {
  it('computes utilisation from idle/total deltas and never leaves 0..100', () => {
    expect(cpuPercent({ idle: 0, total: 0 }, { idle: 50, total: 100 })).toBe(50);
    expect(cpuPercent({ idle: 10, total: 100 }, { idle: 10, total: 200 })).toBe(100);
    expect(cpuPercent({ idle: 5, total: 5 }, { idle: 5, total: 5 })).toBe(0);
  });
});
