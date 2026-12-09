import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { api, ApiRequestError } from './api';

/** A response whose body completes only when the test says so, like a slow network read. */
function slowResponse(init: { status: number; body: string }) {
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  let bodyRead = false;
  const response = {
    ok: init.status >= 200 && init.status < 300,
    status: init.status,
    text: async () => {
      await finished;
      bodyRead = true;
      return init.body;
    },
  };
  return { response, finish, bodyRead: () => bodyRead };
}

afterEach(() => vi.unstubAllGlobals());

describe('api()', () => {
  it.each([
    ['a 204 with no schema', 204, '', undefined],
    ['a 200 whose body the caller ignores', 200, '{"ignored":true}', undefined],
  ])(
    'does not resolve %s until the response has been read to its end',
    async (_n, status, body) => {
      const slow = slowResponse({ status, body });
      vi.stubGlobal('fetch', () => Promise.resolve(slow.response));
      let settled = false;
      const pending = api('/x', { method: 'DELETE' }).then(() => (settled = true));
      await new Promise((r) => setTimeout(r, 20));
      expect(settled).toBe(false); // headers are in, but the request is not finished
      slow.finish();
      await pending;
      expect(slow.bodyRead()).toBe(true);
    },
  );

  it('parses a body through the schema', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('{"n":3}', { status: 200 })));
    await expect(api('/x', { schema: z.object({ n: z.number() }) })).resolves.toEqual({ n: 3 });
  });

  it('maps daemon errors to readable messages and tolerates a non-JSON error body', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        new Response('{"error":"code_used","message":"That code was already used."}', {
          status: 410,
        }),
      ),
    );
    await expect(api('/x')).rejects.toMatchObject({
      status: 410,
      code: 'code_used',
      message: 'That code was already used.',
    });
    vi.stubGlobal('fetch', () =>
      Promise.resolve(new Response('<html>bad gateway</html>', { status: 502 })),
    );
    await expect(api('/x')).rejects.toMatchObject({ status: 502, code: 'http_error' });
  });

  it('reports an unreachable daemon, and rethrows a caller-initiated abort as is', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(api('/x')).rejects.toBeInstanceOf(ApiRequestError);
    await expect(api('/x')).rejects.toMatchObject({ code: 'network' });

    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal('fetch', () => Promise.reject(new DOMException('aborted', 'AbortError')));
    await expect(api('/x', { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});
