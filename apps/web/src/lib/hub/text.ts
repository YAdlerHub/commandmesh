/**
 * A deliberately small reader for model output: fenced code blocks, paragraphs and `inline code`.
 * It builds a list of plain pieces that React renders as text, so nothing a model writes is ever
 * interpreted as markup, a link or a script.
 */

export type Block =
  { type: 'text'; text: string } | { type: 'code'; lang: string; code: string; closed: boolean };

const FENCE = /^ {0,3}```\s*([\w+#.-]*)\s*$/;

/** Splits on ``` fences. A fence still open at the end (a reply that is being written) is code so far. */
export function splitBlocks(input: string): Block[] {
  const blocks: Block[] = [];
  let text: string[] = [];
  let code: string[] | null = null;
  let lang = '';
  const flushText = (): void => {
    const joined = text.join('\n');
    if (joined.trim() !== '') blocks.push({ type: 'text', text: joined });
    text = [];
  };
  for (const line of input.split('\n')) {
    const fence = FENCE.exec(line);
    if (code === null) {
      if (fence) {
        flushText();
        code = [];
        lang = fence[1] ?? '';
      } else text.push(line);
    } else if (fence && (fence[1] ?? '') === '') {
      blocks.push({ type: 'code', lang, code: code.join('\n'), closed: true });
      code = null;
    } else code.push(line);
  }
  if (code !== null) blocks.push({ type: 'code', lang, code: code.join('\n'), closed: false });
  else flushText();
  return blocks;
}

export type Inline = { type: 'text' | 'code'; text: string };

/** Splits one paragraph into text and `code` spans. An unmatched backtick stays literal text. */
export function splitInline(paragraph: string): Inline[] {
  const out: Inline[] = [];
  const pattern = /`([^`\n]+)`/g;
  let last = 0;
  for (const match of paragraph.matchAll(pattern)) {
    const at = match.index;
    if (at > last) out.push({ type: 'text', text: paragraph.slice(last, at) });
    out.push({ type: 'code', text: match[1] ?? '' });
    last = at + match[0].length;
  }
  if (last < paragraph.length) out.push({ type: 'text', text: paragraph.slice(last) });
  return out;
}

/** Paragraphs are separated by blank lines; single newlines stay inside a paragraph. */
export function paragraphs(text: string): string[] {
  return text.split(/\n\s*\n/).filter((p) => p.trim() !== '');
}
