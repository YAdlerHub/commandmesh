import { TERMINAL_LIMITS } from '@aetheros/shared';

/**
 * Splits what the person typed or pasted into messages the daemon accepts, never cutting a
 * character (a surrogate pair) in two.
 */
export function chunkInput(data: string, max: number = TERMINAL_LIMITS.inputChars): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < data.length) {
    let end = Math.min(start + max, data.length);
    if (end < data.length) {
      const last = data.charCodeAt(end - 1);
      // A high surrogate at the cut belongs with the low one after it.
      if (last >= 0xd800 && last <= 0xdbff) end -= 1;
    }
    chunks.push(data.slice(start, end));
    start = end;
  }
  return chunks;
}
