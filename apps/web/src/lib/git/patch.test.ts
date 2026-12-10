import { describe, expect, it } from 'vitest';
import { parsePatch } from './patch.ts';

const MODIFIED = `diff --git a/a.txt b/a.txt
index 1..2 100644
--- a/a.txt
+++ b/a.txt
@@ -1,3 +1,3 @@ function x
 one
-two
+TWO
 three
@@ -10,2 +10,3 @@
 ten
+eleven
 twelve
\\ No newline at end of file
`;

describe('parsePatch', () => {
  it('numbers lines on both sides and counts changes', () => {
    const p = parsePatch(MODIFIED);
    expect(p).toMatchObject({ added: 2, removed: 1, headerOnly: false });
    expect(p.hunks).toHaveLength(2);
    expect(p.hunks[0]?.header).toBe('@@ -1,3 +1,3 @@ function x');
    expect(p.hunks[0]?.lines).toEqual([
      { type: 'context', text: 'one', oldNo: 1, newNo: 1 },
      { type: 'del', text: 'two', oldNo: 2, newNo: null },
      { type: 'add', text: 'TWO', oldNo: null, newNo: 2 },
      { type: 'context', text: 'three', oldNo: 3, newNo: 3 },
    ]);
    expect(p.hunks[1]?.lines[1]).toEqual({ type: 'add', text: 'eleven', oldNo: null, newNo: 11 });
    expect(p.hunks[1]?.lines.at(-1)).toEqual({ type: 'note', text: 'No newline at end of file' });
  });

  it('keeps a line that merely looks like a header when it is inside a hunk', () => {
    const p = parsePatch('@@ -1,2 +1,2 @@\n--- not a header\n+++ not either\n');
    expect(p.removed).toBe(1);
    expect(p.added).toBe(1);
    expect(p.hunks[0]?.lines.map((l) => ('text' in l ? l.text : ''))).toEqual([
      '-- not a header',
      '++ not either',
    ]);
  });

  it('reads a new file', () => {
    const p = parsePatch(
      'diff --git a/n b/n\nnew file mode 100644\n--- /dev/null\n+++ b/n\n@@ -0,0 +1,2 @@\n+a\n+b\n',
    );
    expect(p).toMatchObject({ added: 2, removed: 0 });
    expect(p.hunks[0]?.lines[1]).toMatchObject({ newNo: 2 });
  });

  it('recognises a rename with no content change', () => {
    expect(
      parsePatch('diff --git a/x b/y\nsimilarity index 100%\nrename from x\nrename to y\n'),
    ).toMatchObject({
      hunks: [],
      headerOnly: true,
    });
  });

  it('handles empty text and windows line endings', () => {
    expect(parsePatch('')).toEqual({ hunks: [], added: 0, removed: 0, headerOnly: false });
    expect(
      parsePatch('@@ -1 +1 @@\r\n-a\r\n+b\r\n').hunks[0]?.lines.map((l) =>
        'text' in l ? l.text : '',
      ),
    ).toEqual(['a', 'b']);
  });

  it('never treats text as markup', () => {
    const p = parsePatch('@@ -1 +1 @@\n-<img src=x onerror=alert(1)>\n+<b>hi</b>\n');
    expect(p.hunks[0]?.lines[0]).toMatchObject({ text: '<img src=x onerror=alert(1)>' });
  });
});
