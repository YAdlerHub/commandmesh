import { describe, expect, it } from 'vitest';
import { paragraphs, splitBlocks, splitInline } from './text.ts';

describe('splitBlocks', () => {
  it('separates prose from a fenced block and keeps the language', () => {
    expect(splitBlocks('Intro\n\n```ts\nconst a = 1;\n```\n\nOutro')).toEqual([
      { type: 'text', text: 'Intro\n' },
      { type: 'code', lang: 'ts', code: 'const a = 1;', closed: true },
      { type: 'text', text: '\nOutro' },
    ]);
  });

  it('treats an unfinished fence as code so far, so a streaming reply does not flicker', () => {
    expect(splitBlocks('Here:\n```py\nprint(1)')).toEqual([
      { type: 'text', text: 'Here:' },
      { type: 'code', lang: 'py', code: 'print(1)', closed: false },
    ]);
  });

  it('keeps a fence-looking line that has a language tag inside open code', () => {
    const blocks = splitBlocks('```md\n```js\nx\n```');
    expect(blocks).toEqual([{ type: 'code', lang: 'md', code: '```js\nx', closed: true }]);
  });

  it('handles several blocks, empty input, and indentation up to three spaces', () => {
    expect(splitBlocks('')).toEqual([]);
    expect(splitBlocks('   ```\na\n   ```\n```\nb\n```').map((b) => b.type)).toEqual([
      'code',
      'code',
    ]);
  });
});

describe('inline and paragraphs', () => {
  it('marks `code` spans and leaves an unmatched backtick alone', () => {
    expect(splitInline('use `npm i` now')).toEqual([
      { type: 'text', text: 'use ' },
      { type: 'code', text: 'npm i' },
      { type: 'text', text: ' now' },
    ]);
    expect(splitInline('a ` b')).toEqual([{ type: 'text', text: 'a ` b' }]);
  });

  it('never turns text into anything but text pieces (no markup is interpreted)', () => {
    const pieces = splitInline('<img src=x onerror=alert(1)> [link](javascript:alert(1))');
    expect(pieces).toEqual([
      { type: 'text', text: '<img src=x onerror=alert(1)> [link](javascript:alert(1))' },
    ]);
  });

  it('splits paragraphs on blank lines only', () => {
    expect(paragraphs('a\nb\n\n\nc')).toEqual(['a\nb', 'c']);
    expect(paragraphs('  \n\n ')).toEqual([]);
  });
});
