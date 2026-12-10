/**
 * A line diff for showing what an agent changed. Plain text in, plain pieces out: React renders them
 * as text, never as markup. Small on purpose: it trims what both sides share, then finds the longest
 * common run of lines in what is left. Past a size that would make the page stall it says so and
 * shows no detail, rather than guessing.
 */

export type DiffLine =
  | { type: 'context' | 'add' | 'del'; text: string; oldNo: number | null; newNo: number | null }
  /** Unchanged lines left out between two changes. */
  | { type: 'gap'; count: number };

export interface DiffResult {
  lines: DiffLine[];
  added: number;
  removed: number;
  /** Too large to compare line by line; `lines` is empty. */
  tooLarge: boolean;
}

/** Cells in the comparison table beyond which the diff is not attempted. */
export const MAX_DIFF_CELLS = 2_000_000;

function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  // "a\n" is one line, not a line and an empty one.
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

type Op = { type: 'context' | 'add' | 'del'; text: string };

function edits(a: string[], b: string[]): Op[] | null {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if (midA.length * midB.length > MAX_DIFF_CELLS) return null;

  // lcs[i][j]: length of the longest common run of midA[i..] and midB[j..].
  const width = midB.length + 1;
  const lcs = new Uint32Array((midA.length + 1) * width);
  for (let i = midA.length - 1; i >= 0; i -= 1) {
    for (let j = midB.length - 1; j >= 0; j -= 1) {
      lcs[i * width + j] =
        midA[i] === midB[j]
          ? (lcs[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(lcs[(i + 1) * width + j] ?? 0, lcs[i * width + j + 1] ?? 0);
    }
  }

  const ops: Op[] = a.slice(0, start).map((text) => ({ type: 'context', text }));
  let i = 0;
  let j = 0;
  while (i < midA.length && j < midB.length) {
    if (midA[i] === midB[j]) {
      ops.push({ type: 'context', text: midA[i] as string });
      i += 1;
      j += 1;
    } else if ((lcs[(i + 1) * width + j] ?? 0) >= (lcs[i * width + j + 1] ?? 0)) {
      ops.push({ type: 'del', text: midA[i] as string });
      i += 1;
    } else {
      ops.push({ type: 'add', text: midB[j] as string });
      j += 1;
    }
  }
  for (; i < midA.length; i += 1) ops.push({ type: 'del', text: midA[i] as string });
  for (; j < midB.length; j += 1) ops.push({ type: 'add', text: midB[j] as string });
  for (const text of a.slice(endA)) ops.push({ type: 'context', text });
  return ops;
}

/** The changes from `oldText` (null for a new file) to `newText`, with `context` lines around each. */
export function diffText(oldText: string | null, newText: string, context = 3): DiffResult {
  const ops = edits(splitLines(oldText ?? ''), splitLines(newText));
  if (!ops) return { lines: [], added: 0, removed: 0, tooLarge: true };

  let oldNo = 0;
  let newNo = 0;
  const numbered = ops.map((op) => {
    if (op.type !== 'add') oldNo += 1;
    if (op.type !== 'del') newNo += 1;
    return {
      ...op,
      oldNo: op.type === 'add' ? null : oldNo,
      newNo: op.type === 'del' ? null : newNo,
    };
  });
  const added = numbered.filter((l) => l.type === 'add').length;
  const removed = numbered.filter((l) => l.type === 'del').length;

  // Keep changed lines and `context` lines either side; fold the rest into gaps.
  const keep = new Array<boolean>(numbered.length).fill(false);
  numbered.forEach((line, index) => {
    if (line.type === 'context') return;
    for (
      let k = Math.max(0, index - context);
      k <= Math.min(numbered.length - 1, index + context);
      k += 1
    ) {
      keep[k] = true;
    }
  });
  const lines: DiffLine[] = [];
  let skipped = 0;
  numbered.forEach((line, index) => {
    if (keep[index]) {
      if (skipped > 0) lines.push({ type: 'gap', count: skipped });
      skipped = 0;
      lines.push(line);
    } else skipped += 1;
  });
  if (skipped > 0 && lines.length > 0) lines.push({ type: 'gap', count: skipped });
  return { lines, added, removed, tooLarge: false };
}
