import { describe, expect, it } from 'vitest';
import { chunkInput } from './input.ts';

describe('chunkInput', () => {
  it('sends short input as one message and nothing as none', () => {
    expect(chunkInput('ls\r')).toEqual(['ls\r']);
    expect(chunkInput('')).toEqual([]);
  });

  it('splits long input at the limit and loses nothing', () => {
    const data = 'a'.repeat(25);
    const chunks = chunkInput(data, 10);
    expect(chunks.map((c) => c.length)).toEqual([10, 10, 5]);
    expect(chunks.join('')).toBe(data);
  });

  it('never cuts a surrogate pair in two', () => {
    const data = `${'a'.repeat(9)}😀${'b'.repeat(5)}`;
    const chunks = chunkInput(data, 10);
    expect(chunks.join('')).toBe(data);
    for (const chunk of chunks) {
      const last = chunk.charCodeAt(chunk.length - 1);
      expect(last >= 0xd800 && last <= 0xdbff, chunk).toBe(false);
      expect(chunk.length).toBeLessThanOrEqual(10);
    }
  });
});
