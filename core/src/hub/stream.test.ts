import { describe, expect, it } from 'vitest';
import { parseNdjson, parseSse } from './stream.js';

function bodyOf(parts: (string | Uint8Array)[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const p of parts) controller.enqueue(typeof p === 'string' ? enc.encode(p) : p);
      controller.close();
    },
  });
}

async function collect<T>(it: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

describe('parseSse', () => {
  it('parses events, names and multi-line data, ignoring comments', async () => {
    const got = await collect(
      parseSse(bodyOf([': hi\n\nevent: a\ndata: one\ndata: two\n\ndata: three\n\n'])),
    );
    expect(got).toEqual([
      { event: 'a', data: 'one\ntwo' },
      { event: undefined, data: 'three' },
    ]);
  });

  it('handles CRLF, a CRLF split across chunks, and a final event with no blank line', async () => {
    const got = await collect(parseSse(bodyOf(['data: a\r', '\n\r\ndata: b\r\n\r\ndata: c'])));
    expect(got.map((m) => m.data)).toEqual(['a', 'b', 'c']);
  });

  it('does not split a line, or a multi-byte character, across chunk boundaries', async () => {
    const bytes = new TextEncoder().encode('data: héllo wörld ✓\n\n');
    // Cut in the middle of the two-byte "é" and the three-byte "✓".
    const cuts = [bytes.indexOf(0xc3) + 1, bytes.indexOf(0xe2) + 1];
    const parts = [bytes.slice(0, cuts[0]), bytes.slice(cuts[0], cuts[1]), bytes.slice(cuts[1])];
    const got = await collect(parseSse(bodyOf(parts)));
    expect(got).toEqual([{ event: undefined, data: 'héllo wörld ✓' }]);
  });

  it('keeps a value that has no space after the colon and drops one leading space only', async () => {
    const got = await collect(parseSse(bodyOf(['data:x\n\ndata:  y\n\n'])));
    expect(got.map((m) => m.data)).toEqual(['x', ' y']);
  });

  it('emits nothing for an event with no data', async () => {
    expect(await collect(parseSse(bodyOf(['event: ping\n\n'])))).toEqual([]);
  });
});

describe('parseNdjson', () => {
  it('parses one document per line across chunk boundaries', async () => {
    const got = await collect(parseNdjson(bodyOf(['{"a":1}\n{"b"', ':2}\n', '{"c":3}'])));
    expect(got).toEqual([{ a: 1 }, { b: 2 }, { c: 3 }]);
  });

  it('throws on a line that is not JSON', async () => {
    await expect(collect(parseNdjson(bodyOf(['nope\n'])))).rejects.toThrow();
  });
});
