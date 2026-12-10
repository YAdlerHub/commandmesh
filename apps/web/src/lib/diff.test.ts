import { describe, expect, it } from 'vitest';
import { MAX_DIFF_CELLS, diffText } from './diff.ts';

const kinds = (text: string | null, next: string, context?: number) =>
  diffText(text, next, context).lines.map((l) =>
    l.type === 'gap'
      ? `~${l.count}`
      : `${l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '}${l.text}`,
  );

describe('diffText', () => {
  it('shows a new file as all added, numbered from 1', () => {
    const result = diffText(null, 'a\nb\n');
    expect(result).toMatchObject({ added: 2, removed: 0, tooLarge: false });
    expect(result.lines).toEqual([
      { type: 'add', text: 'a', oldNo: null, newNo: 1 },
      { type: 'add', text: 'b', oldNo: null, newNo: 2 },
    ]);
  });

  it('finds nothing to show when the two sides are the same', () => {
    expect(diffText('a\nb\n', 'a\nb\n')).toEqual({
      lines: [],
      added: 0,
      removed: 0,
      tooLarge: false,
    });
    expect(diffText('', '')).toMatchObject({ added: 0, removed: 0 });
  });

  it('shows a replaced line with its neighbours, and counts both sides', () => {
    expect(kinds('hello\n', 'hello, world\n')).toEqual(['-hello', '+hello, world']);
    const result = diffText('one\ntwo\nthree\n', 'one\n2\nthree\n');
    expect([result.added, result.removed]).toEqual([1, 1]);
    expect(kinds('one\ntwo\nthree\n', 'one\n2\nthree\n')).toEqual([' one', '-two', '+2', ' three']);
  });

  it('numbers old and new lines separately', () => {
    const result = diffText('a\nb\nc\n', 'a\nc\nd\n');
    const numbers = result.lines.map((l) => (l.type === 'gap' ? null : [l.oldNo, l.newNo]));
    expect(numbers).toEqual([
      [1, 1], // a
      [2, null], // -b
      [3, 2], // c
      [null, 3], // +d
    ]);
  });

  it('folds long unchanged stretches into a gap and keeps the context either side of each change', () => {
    const body = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
    const next = [...body];
    next[1] = 'CHANGED 2';
    next[17] = 'CHANGED 18';
    const lines = kinds(body.join('\n'), next.join('\n'), 1);
    expect(lines).toEqual([
      ' line 1',
      '-line 2',
      '+CHANGED 2',
      ' line 3',
      '~13',
      ' line 17',
      '-line 18',
      '+CHANGED 18',
      ' line 19',
      '~1',
    ]);
  });

  it('treats a missing final newline as the same line, and keeps blank lines', () => {
    expect(kinds('a\n\nb', 'a\n\nb\n')).toEqual([]);
    expect(kinds('a\n\nb\n', 'a\nb\n')).toEqual([' a', '-', ' b']);
  });

  it('declines to compare something too large for the page, and says so', () => {
    const side = (prefix: string) =>
      Array.from(
        { length: Math.ceil(Math.sqrt(MAX_DIFF_CELLS)) + 10 },
        (_, i) => `${prefix}${i}`,
      ).join('\n');
    expect(diffText(side('a'), side('b'))).toEqual({
      lines: [],
      added: 0,
      removed: 0,
      tooLarge: true,
    });
  });

  it('never turns text into anything but text', () => {
    const [line] = diffText(null, '<img src=x onerror=alert(1)>\n').lines;
    expect(line).toMatchObject({ type: 'add', text: '<img src=x onerror=alert(1)>' });
  });
});
