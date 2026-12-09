import { setImmediate } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import { createBootstrap } from './bootstrap.js';
import { createScraper } from './scrape.js';

describe('fixed local bootstrap dispatcher', () => {
  it('uses the exact winget ID and source, not a provided program, shell or package', async () => {
    const calls: { file: string; args: readonly string[]; cwd: string }[] = [];
    const boot = createBootstrap(() => '/workspace', {
      platform: 'win32',
      resolve: (id) => Promise.resolve(id === 'winget' ? { file: 'winget.exe' } : undefined),
      run: (cmd, args, cwd, _signal, emit) => {
        calls.push({ file: cmd.file, args, cwd });
        emit('x'.repeat(20000));
        return Promise.resolve(0);
      },
    });
    expect(await boot.options()).toContainEqual({
      id: 'agy',
      name: 'Antigravity CLI',
      action: 'install',
      available: true,
    });
    await expect(boot.start('unknown package', 'install')).rejects.toMatchObject({ status: 400 });
    await expect(boot.start('codex', 'unknown')).rejects.toMatchObject({ status: 400 });
    const job = await boot.start('agy', 'install');
    await setImmediate();
    expect(calls).toEqual([
      {
        file: 'winget.exe',
        cwd: '/workspace',
        args: [
          'install',
          '--id',
          'Google.AntigravityCLI',
          '--exact',
          '--source',
          'winget',
          '--accept-package-agreements',
          '--accept-source-agreements',
          '--disable-interactivity',
        ],
      },
    ]);
    expect(boot.get(job.id).status).toBe('done');
    expect(boot.get(job.id).output.length).toBeLessThanOrEqual(12000);
  });
  it('checks platform and operation, and restricts pulls to library model names', async () => {
    const run = vi.fn(() => Promise.resolve(0));
    const boot = createBootstrap(() => '/workspace', {
      platform: 'linux',
      resolve: (id) => Promise.resolve({ file: id }),
      run,
    });
    expect((await boot.options()).find((x) => x.id === 'docker')?.available).toBe(false);
    await expect(boot.start('docker', 'update')).rejects.toMatchObject({ status: 409 });
    await expect(boot.start('gemini', 'install')).rejects.toMatchObject({ status: 409 });
    const update = await boot.start('gemini', 'update');
    await setImmediate();
    expect(update.status).toBe('running');
    expect(run).toHaveBeenLastCalledWith(
      { file: 'npm' },
      [
        'install',
        '--global',
        '--registry=https://registry.npmjs.org/',
        '@google/gemini-cli@latest',
      ],
      '/workspace',
      expect.any(AbortSignal),
      expect.any(Function),
    );
    for (const bad of [
      '--help',
      'https://other.invalid/model',
      'registry.example/model',
      'a b',
      'a\nb',
    ]) {
      await expect(boot.pull(bad)).rejects.toMatchObject({ status: 400 });
    }
    await boot.pull('qwen2:0.5b');
    expect(run).toHaveBeenLastCalledWith(
      { file: 'ollama' },
      ['pull', 'qwen2:0.5b'],
      '/workspace',
      expect.any(AbortSignal),
      expect.any(Function),
    );
  });
  it('limits concurrent installers and passes cancellation to the subprocess', async () => {
    const boot = createBootstrap(() => '/work', {
      platform: 'win32',
      resolve: (id) => Promise.resolve(id === 'winget' ? { file: id } : undefined),
      run: (_c, _a, _d, signal) =>
        new Promise((resolve) =>
          signal.addEventListener('abort', () => resolve(1), { once: true }),
        ),
    });
    const j = await boot.start('node', 'install');
    await expect(boot.start('codex', 'install')).rejects.toMatchObject({ status: 409 });
    expect(boot.cancel(j.id).status).toBe('cancelled');
    await setImmediate();
    expect(boot.get(j.id).status).toBe('cancelled');
  });
});

describe('public text reader network boundary', () => {
  it('rejects local addresses, mixed DNS, credentials, nonstandard ports, and alternate protocols before transport', async () => {
    const read = vi.fn(() => Promise.resolve({ body: 'hello', html: false }));
    const scrape = createScraper(() => Promise.resolve(['93.184.216.34', '10.0.0.2']), read);
    for (const url of [
      'http://127.0.0.1/',
      'http://[::1]/',
      'http://169.254.169.254/',
      'http://168.63.129.16/',
      'http://192.0.2.1/',
      'http://100.64.0.1/',
      'http://user:pass@example.com/',
      'https://example.com:444/',
      'file:///hello',
      'https://example.com/',
    ]) {
      await expect(scrape(url)).rejects.toMatchObject({ code: 'unsafe_url' });
    }
    expect(read).not.toHaveBeenCalled();
  });
  it('checks each redirect destination from scratch and pins the exact checked address', async () => {
    const seen: string[] = [];
    const scrape = createScraper(
      (host) => Promise.resolve(host === 'one.example' ? ['93.184.216.34'] : ['192.168.10.8']),
      (url, ip) => {
        seen.push(url.hostname + ' ' + ip);
        return Promise.resolve({ location: 'https://next.example/path' });
      },
    );
    await expect(scrape('https://one.example/path')).rejects.toMatchObject({ code: 'unsafe_url' });
    expect(seen).toEqual(['one.example 93.184.216.34']);
  });
  it('never executes embedded content; returns plain text, decoded title and terminal public URL', async () => {
    const scrape = createScraper(
      () => Promise.resolve(['93.184.216.34']),
      (url) =>
        Promise.resolve(
          url.pathname === '/'
            ? { location: '/article' }
            : {
                html: true,
                body: '<html><head><title>Fish &amp; Chips</title></head><body><p>Useful <b>notes</b>.</p><script>doNotInclude()</script><iframe src="/x"></iframe></body></html>',
              },
        ),
    );
    expect(await scrape('https://public.example/#ignore')).toEqual({
      url: 'https://public.example/article',
      title: 'Fish & Chips',
      text: 'Useful notes.',
    });
  });
  it('limits redirects and rejects a downgrade', async () => {
    const resolve = () => Promise.resolve(['93.184.216.34']);
    await expect(
      createScraper(resolve, () => Promise.resolve({ location: '/same' }))(
        'https://public.example/',
      ),
    ).rejects.toMatchObject({ code: 'redirect_limit' });
    await expect(
      createScraper(resolve, () => Promise.resolve({ location: 'http://public.example/' }))(
        'https://public.example/',
      ),
    ).rejects.toMatchObject({ code: 'unsafe_url' });
  });
});
