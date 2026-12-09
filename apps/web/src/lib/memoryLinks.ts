import type { Note } from './contract.ts';

const WIKILINK = /\[\[([^\]\n]{1,160})\]\]/g;

/** Titles referenced as [[Title]] in a note body, de-duplicated, in order of appearance. */
export function extractWikiLinks(body: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of body.matchAll(WIKILINK)) {
    const title = (match[1] ?? '').trim();
    const key = title.toLowerCase();
    if (title && !seen.has(key)) {
      seen.add(key);
      out.push(title);
    }
  }
  return out;
}

export interface NoteLinks {
  /** Notes this note links to via [[Title]]. */
  outgoing: Note[];
  /** Titles referenced but not present as notes. */
  unresolved: string[];
  /** Notes whose bodies link to this note's title. */
  backlinks: Note[];
  /** Other notes captured from the same source URL. */
  sameSource: Note[];
}

export function resolveLinks(note: Note, all: readonly Note[]): NoteLinks {
  const byTitle = new Map<string, Note>();
  for (const n of all) byTitle.set(n.title.trim().toLowerCase(), n);
  const outgoing: Note[] = [];
  const unresolved: string[] = [];
  for (const title of extractWikiLinks(note.body)) {
    const target = byTitle.get(title.toLowerCase());
    if (target && target.id !== note.id) outgoing.push(target);
    else if (!target) unresolved.push(title);
  }
  const me = note.title.trim().toLowerCase();
  const backlinks = all.filter(
    (n) => n.id !== note.id && extractWikiLinks(n.body).some((t) => t.toLowerCase() === me),
  );
  const sameSource = note.sourceUrl
    ? all.filter((n) => n.id !== note.id && n.sourceUrl === note.sourceUrl)
    : [];
  return { outgoing, unresolved, backlinks, sameSource };
}

export interface SourceGroup {
  host: string;
  notes: Note[];
}

/** Groups notes by the host of their source URL; notes without a valid source are omitted. */
export function groupBySource(notes: readonly Note[]): SourceGroup[] {
  const groups = new Map<string, Note[]>();
  for (const n of notes) {
    if (!n.sourceUrl) continue;
    let host: string;
    try {
      host = new URL(n.sourceUrl).hostname;
    } catch {
      continue;
    }
    const list = groups.get(host) ?? [];
    list.push(n);
    groups.set(host, list);
  }
  return [...groups.entries()]
    .map(([host, list]) => ({ host, notes: list }))
    .sort((a, b) => b.notes.length - a.notes.length || a.host.localeCompare(b.host));
}
