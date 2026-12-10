import { describe, expect, it } from 'vitest';
import { resolveKinds } from './nav.ts';

describe('resolveKinds', () => {
  it('lists the six views and settings', () => {
    const ids = resolveKinds(undefined, new Set()).map((k) => k.id);
    expect(ids).toEqual([
      'hub',
      'workflows',
      'tasks',
      'memory',
      'mesh',
      'utilities',
      'session',
      'agent',
      'git',
      'terminal',
      'settings',
    ]);
  });

  it('enables a view only when the daemon reports it AND the build ships it', () => {
    const find = (caps: Parameters<typeof resolveKinds>[0], impl: string[]) =>
      resolveKinds(caps, new Set(impl)).find((k) => k.id === 'mesh');

    expect(find(['mesh'], ['mesh'])).toMatchObject({ available: true });
    expect(find(['mesh'], [])).toMatchObject({ available: false, reason: 'Not implemented yet' });
    expect(find([], ['mesh'])?.reason).toMatch(/does not provide/);
    expect(find(undefined, ['mesh'])?.available).toBe(false);
  });

  it('never enables a capability the daemon reports but the build lacks', () => {
    const hub = resolveKinds(['hub', 'mesh'], new Set(['mesh'])).find((k) => k.id === 'hub');
    expect(hub?.available).toBe(false);
  });

  it('an AI chat tab needs the hub capability and opens a new tab each time', () => {
    const chat = (caps: Parameters<typeof resolveKinds>[0], impl: string[]) =>
      resolveKinds(caps, new Set(impl)).find((k) => k.id === 'session');
    expect(chat(['hub'], ['session'])).toMatchObject({ available: true, multiple: true });
    expect(chat(['mesh'], ['session'])?.available).toBe(false);
    expect(chat(['hub'], [])?.available).toBe(false);
  });

  it('a terminal needs its own capability (not just the hub) and opens a new tab each time', () => {
    const terminal = (caps: Parameters<typeof resolveKinds>[0], impl: string[]) =>
      resolveKinds(caps, new Set(impl)).find((k) => k.id === 'terminal');
    expect(terminal(['terminal'], ['terminal'])).toMatchObject({ available: true, multiple: true });
    // A daemon whose PTY library did not load does not advertise it, so the kind is unavailable.
    expect(terminal(['hub', 'mesh'], ['terminal'])?.available).toBe(false);
    expect(terminal(['terminal'], [])?.available).toBe(false);
  });

  it('a coding agent needs its own capability and opens a new tab each time', () => {
    const agent = (caps: Parameters<typeof resolveKinds>[0], impl: string[]) =>
      resolveKinds(caps, new Set(impl)).find((k) => k.id === 'agent');
    expect(agent(['agent'], ['agent'])).toMatchObject({ available: true, multiple: true });
    expect(agent(['hub', 'terminal'], ['agent'])?.available).toBe(false);
    expect(agent(['agent'], [])?.available).toBe(false);
  });

  it('git controls need their own capability and open a new tab each time', () => {
    const git = (caps: Parameters<typeof resolveKinds>[0], impl: string[]) =>
      resolveKinds(caps, new Set(impl)).find((k) => k.id === 'git');
    expect(git(['git'], ['git'])).toMatchObject({ available: true, multiple: true });
    expect(git(['agent', 'terminal'], ['git'])?.available).toBe(false);
    expect(git(['git'], [])?.available).toBe(false);
  });

  it('settings needs no daemon capability, only the module', () => {
    const settings = (impl: string[]) =>
      resolveKinds([], new Set(impl)).find((k) => k.id === 'settings');
    expect(settings(['settings'])?.available).toBe(true);
    expect(settings([])?.available).toBe(false);
  });
});
