/**
 * Safe-ish evaluation of user-supplied regular expressions. JavaScript has no regex timeout, so
 * the UI runs `runRegex` inside a Worker it can terminate (see regexRunner.ts); this module also
 * rejects the classic catastrophic-backtracking shapes up front.
 */

export const MAX_PATTERN_CHARS = 300;
export const MAX_REGEX_INPUT = 200_000;
export const MAX_MATCHES = 200;
const ALLOWED_FLAGS = 'gimsu';

export interface RegexCheck {
  ok: boolean;
  /** Human-readable reason when not ok. */
  problem?: string;
  flags: string;
}

export function checkRegex(pattern: string, flags: string): RegexCheck {
  const cleaned = [...new Set(flags.split(''))].filter((f) => ALLOWED_FLAGS.includes(f)).join('');
  if (flags.split('').some((f) => !ALLOWED_FLAGS.includes(f))) {
    return {
      ok: false,
      problem: `Unsupported flag. Allowed: ${ALLOWED_FLAGS.split('').join(', ')}.`,
      flags: cleaned,
    };
  }
  if (!pattern) return { ok: false, problem: 'Enter a pattern.', flags: cleaned };
  if (pattern.length > MAX_PATTERN_CHARS) {
    return {
      ok: false,
      problem: `Pattern is longer than ${MAX_PATTERN_CHARS} characters.`,
      flags: cleaned,
    };
  }
  // A quantified group that itself contains a quantifier, e.g. (a+)+ or (.*)* or (\w+\s?)*.
  if (/\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)[+*{]/.test(pattern)) {
    return {
      ok: false,
      problem:
        'This pattern nests quantifiers (like (a+)+), which can freeze the page through catastrophic backtracking. Rewrite it without a repeated group around a repeat.',
      flags: cleaned,
    };
  }
  if (/\\[1-9]/.test(pattern)) {
    return {
      ok: false,
      problem: 'Back-references are not supported in the scanner.',
      flags: cleaned,
    };
  }
  try {
    new RegExp(pattern, cleaned);
  } catch (e) {
    return {
      ok: false,
      problem: e instanceof Error ? e.message : 'Invalid pattern.',
      flags: cleaned,
    };
  }
  return { ok: true, flags: cleaned };
}

export interface RegexMatch {
  line: number;
  column: number;
  length: number;
  text: string;
}

export interface RegexOutcome {
  matches: RegexMatch[];
  truncated: boolean;
}

export function runRegex(pattern: string, flags: string, input: string): RegexOutcome {
  const text = input.length > MAX_REGEX_INPUT ? input.slice(0, MAX_REGEX_INPUT) : input;
  const re = new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`);
  const matches: RegexMatch[] = [];
  const lineStarts = [0];
  for (let i = 0; i < text.length; i += 1) if (text[i] === '\n') lineStarts.push(i + 1);
  let truncated = input.length > MAX_REGEX_INPUT;
  for (const m of text.matchAll(re)) {
    const index = m.index ?? 0;
    // Binary search for the containing line.
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((lineStarts[mid] ?? 0) <= index) lo = mid;
      else hi = mid - 1;
    }
    matches.push({
      line: lo + 1,
      column: index - (lineStarts[lo] ?? 0) + 1,
      length: m[0].length,
      text: m[0].slice(0, 200),
    });
    if (matches.length >= MAX_MATCHES) {
      truncated = true;
      break;
    }
  }
  return { matches, truncated };
}
