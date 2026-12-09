import { scanSecrets } from './scanner.ts';

export interface PromptItem {
  id: string;
  title: string;
  body: string;
  tags: string[];
  builtin?: boolean;
}

export const BUILTIN_PROMPTS: readonly PromptItem[] = [
  {
    id: 'builtin-code-review',
    title: 'Review a diff',
    tags: ['code', 'review'],
    builtin: true,
    body: 'Review the following diff. List correctness bugs first, then security issues, then maintainability. For each finding give the file and line, why it matters, and a concrete fix. Skip style nitpicks.\n\n```diff\n<paste diff>\n```',
  },
  {
    id: 'builtin-commit-message',
    title: 'Write a commit message',
    tags: ['git'],
    builtin: true,
    body: 'Write a Conventional Commits message for this diff: a subject under 72 characters in the imperative mood, then a short body explaining why the change was made. Do not describe what the diff already shows.\n\n```diff\n<paste diff>\n```',
  },
  {
    id: 'builtin-failing-test',
    title: 'Diagnose a failing test',
    tags: ['code', 'debug'],
    builtin: true,
    body: 'This test fails. Explain the most likely root cause, name the evidence for it in the output, and propose the smallest fix. If you need more information, say exactly which command to run.\n\nTest output:\n<paste output>',
  },
  {
    id: 'builtin-threat-model',
    title: 'Threat-model a feature',
    tags: ['security'],
    builtin: true,
    body: 'Threat-model this feature. Identify assets, trust boundaries and entry points, then list the top risks using STRIDE with likelihood and impact, and the mitigation for each.\n\nFeature description:\n<describe feature>',
  },
  {
    id: 'builtin-summarise',
    title: 'Summarise a document',
    tags: ['writing'],
    builtin: true,
    body: 'Summarise the text below in five bullet points for someone who has not read it. Then list any decisions, owners and deadlines it mentions. If something is unclear, say so rather than guessing.\n\n<paste text>',
  },
  {
    id: 'builtin-explain',
    title: 'Explain unfamiliar code',
    tags: ['code', 'learning'],
    builtin: true,
    body: 'Explain what this code does for a developer new to the codebase. Cover purpose, inputs and outputs, side effects, and anything surprising. Finish with two questions I should ask the authors.\n\n```\n<paste code>\n```',
  },
  {
    id: 'builtin-runbook',
    title: 'Draft a runbook',
    tags: ['ops'],
    builtin: true,
    body: 'Turn these notes into a runbook: prerequisites, numbered steps with the exact commands, how to verify each step worked, and how to roll back.\n\nNotes:\n<paste notes>',
  },
];

const STORAGE_KEY = 'aetheros.prompts.v1';

/** Parses stored prompts defensively; corrupted entries are dropped instead of crashing the view. */
export function parsePrompts(raw: string | null): PromptItem[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: PromptItem[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (
      typeof r['id'] !== 'string' ||
      typeof r['title'] !== 'string' ||
      typeof r['body'] !== 'string'
    )
      continue;
    const tags = Array.isArray(r['tags'])
      ? r['tags'].filter((t): t is string => typeof t === 'string')
      : [];
    out.push({ id: r['id'], title: r['title'], body: r['body'], tags });
  }
  return out;
}

export function loadPrompts(): PromptItem[] {
  try {
    return parsePrompts(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

/** Returns false when the browser refuses to store (private mode, quota, disabled storage). */
export function savePrompts(items: readonly PromptItem[]): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items.filter((i) => !i.builtin)));
    return true;
  } catch {
    return false;
  }
}

export function parseTags(input: string): string[] {
  return [
    ...new Set(
      input
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean),
    ),
  ].slice(0, 8);
}

export function matchesPrompt(item: PromptItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    item.title.toLowerCase().includes(q) ||
    item.body.toLowerCase().includes(q) ||
    item.tags.some((t) => t.includes(q))
  );
}

/** Prompts are saved in plain browser storage, so refuse text that contains a credential. */
export function promptContainsSecret(body: string): boolean {
  return scanSecrets(body).findings.length > 0;
}
