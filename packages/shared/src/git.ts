import { z } from 'zod';

/**
 * Git controls for a working folder on the daemon's machine: what changed, a diff of each file,
 * staging, commit, branches, push and (through the GitHub CLI, when it is installed) a pull request.
 * One contract for the daemon and the page.
 */

export const GIT_API = {
  info: '/api/v1/git/info',
  status: '/api/v1/git/status',
  diff: '/api/v1/git/diff',
  stage: '/api/v1/git/stage',
  unstage: '/api/v1/git/unstage',
  commit: '/api/v1/git/commit',
  branches: '/api/v1/git/branches',
  switchBranch: '/api/v1/git/switch',
  push: '/api/v1/git/push',
  pullRequest: '/api/v1/git/pull-request',
} as const;

export const GIT_LIMITS = {
  /** Paths per stage/unstage call. */
  maxPaths: 500,
  messageMax: 10_000,
  titleMax: 256,
  bodyMax: 20_000,
  /** A diff longer than this is cut and says so. */
  diffBytes: 1_000_000,
  /** Changed files returned; more are counted but not listed. */
  maxFiles: 2_000,
} as const;

/** A folder, absolute or `~`-relative; the daemon finds the repository it belongs to. */
const Cwd = z.string().min(1).max(4096);

/** A path inside the repository, relative to its root. Never absolute, never `..`, never an option. */
export const RepoPathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((p) => !p.includes('\0'), 'No NUL characters.')
  .refine((p) => !p.startsWith('-'), 'A path cannot start with "-".')
  .refine((p) => !/^([\\/]|[A-Za-z]:)/.test(p), 'Use a path inside the repository.')
  .refine((p) => !p.split(/[\\/]/).includes('..'), 'Use a path inside the repository.');

export const ChangeKindSchema = z.enum([
  'modified',
  'added',
  'deleted',
  'renamed',
  'copied',
  'type-changed',
  'untracked',
  'conflicted',
]);
export type ChangeKind = z.infer<typeof ChangeKindSchema>;

export const FileChangeSchema = z.object({
  path: z.string(),
  /** The old path of a rename or copy. */
  from: z.string().nullable(),
  /** What is staged for the next commit, if anything. */
  staged: ChangeKindSchema.nullable(),
  /** What differs between the working tree and the index, if anything. */
  unstaged: ChangeKindSchema.nullable(),
});
export type FileChange = z.infer<typeof FileChangeSchema>;

export const GitStatusSchema = z.object({
  /** The repository's top folder. */
  root: z.string(),
  /** `null` when HEAD is detached. */
  branch: z.string().nullable(),
  upstream: z.string().nullable(),
  ahead: z.number().int().nonnegative(),
  behind: z.number().int().nonnegative(),
  /** True before the first commit. */
  unborn: z.boolean(),
  files: z.array(FileChangeSchema),
  /** Changed files beyond the listed ones. */
  omitted: z.number().int().nonnegative(),
});
export type GitStatus = z.infer<typeof GitStatusSchema>;

export const DiffAreaSchema = z.enum(['staged', 'unstaged', 'untracked']);
export type DiffArea = z.infer<typeof DiffAreaSchema>;

export const GitDiffSchema = z.object({
  path: z.string(),
  area: DiffAreaSchema,
  /** A unified diff (`git diff` output); empty when nothing differs. */
  patch: z.string(),
  truncated: z.boolean(),
  binary: z.boolean(),
});
export type GitDiff = z.infer<typeof GitDiffSchema>;

export const PathsBodySchema = z.object({
  cwd: Cwd,
  paths: z.array(RepoPathSchema).min(1).max(GIT_LIMITS.maxPaths),
});
export const CommitBodySchema = z.object({
  cwd: Cwd,
  message: z.string().trim().min(1).max(GIT_LIMITS.messageMax),
});
export const CwdBodySchema = z.object({ cwd: Cwd });
export const SwitchBodySchema = z.object({
  cwd: Cwd,
  name: z.string().trim().min(1).max(200),
  create: z.boolean().default(false),
});
export const PullRequestBodySchema = z.object({
  cwd: Cwd,
  title: z.string().trim().min(1).max(GIT_LIMITS.titleMax),
  body: z.string().max(GIT_LIMITS.bodyMax).default(''),
  /** Pull requests are opened as drafts unless the person says otherwise. */
  draft: z.boolean().default(true),
});
export const DiffQuerySchema = z.object({
  cwd: Cwd,
  path: RepoPathSchema,
  area: DiffAreaSchema,
});
export const StatusQuerySchema = z.object({ cwd: Cwd });

export const GitCommitResultSchema = z.object({ hash: z.string(), summary: z.string() });
export type GitCommitResult = z.infer<typeof GitCommitResultSchema>;

export const GitBranchesSchema = z.object({
  current: z.string().nullable(),
  branches: z.array(z.string()),
});
export type GitBranches = z.infer<typeof GitBranchesSchema>;

export const GitPushResultSchema = z.object({ output: z.string() });
export const GitPullRequestResultSchema = z.object({ url: z.string() });

export const GitInfoSchema = z.object({
  git: z.object({ available: z.boolean(), version: z.string().nullable() }),
  /** The GitHub CLI, needed only for opening a pull request. */
  gh: z.object({ available: z.boolean(), version: z.string().nullable() }),
});
export type GitInfo = z.infer<typeof GitInfoSchema>;
