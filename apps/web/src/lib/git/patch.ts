/**
 * Reads the unified diff `git diff` prints into lines a page can draw. Plain text in, plain pieces
 * out: React shows them as text, never as markup. Lines that are not part of a hunk (the `diff --git`
 * and `index` header) are dropped; the file name is already known to the caller.
 */

export type PatchLine =
  | { type: 'context' | 'add' | 'del'; text: string; oldNo: number | null; newNo: number | null }
  /** `\ No newline at end of file` */
  | { type: 'note'; text: string };

export interface Hunk {
  header: string;
  lines: PatchLine[];
}

export interface Patch {
  hunks: Hunk[];
  added: number;
  removed: number;
  /** True for a rename or mode change with no content change. */
  headerOnly: boolean;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

export function parsePatch(text: string): Patch {
  const hunks: Hunk[] = [];
  let current: Hunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  let added = 0;
  let removed = 0;
  let sawHeader = false;
  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const head = HUNK.exec(line);
    if (head) {
      current = { header: line, lines: [] };
      hunks.push(current);
      oldNo = Number(head[1]);
      newNo = Number(head[2]);
      continue;
    }
    if (!current) {
      if (
        line.startsWith('diff --git') ||
        line.startsWith('similarity') ||
        line.startsWith('rename')
      ) {
        sawHeader = true;
      }
      continue;
    }
    if (line.startsWith('\\')) {
      current.lines.push({ type: 'note', text: line.slice(2) });
    } else if (line.startsWith('+')) {
      current.lines.push({ type: 'add', text: line.slice(1), oldNo: null, newNo });
      newNo += 1;
      added += 1;
    } else if (line.startsWith('-')) {
      current.lines.push({ type: 'del', text: line.slice(1), oldNo, newNo: null });
      oldNo += 1;
      removed += 1;
    } else if (line.startsWith(' ')) {
      current.lines.push({ type: 'context', text: line.slice(1), oldNo, newNo });
      oldNo += 1;
      newNo += 1;
    }
    // Anything else (an empty trailing line, the next file's header) ends nothing and adds nothing.
  }
  return { hunks, added, removed, headerOnly: hunks.length === 0 && sawHeader };
}
