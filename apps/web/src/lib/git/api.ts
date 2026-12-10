import {
  GIT_API,
  GitBranchesSchema,
  GitCommitResultSchema,
  GitDiffSchema,
  GitInfoSchema,
  GitPullRequestResultSchema,
  GitPushResultSchema,
  GitStatusSchema,
  type DiffArea,
  type GitBranches,
  type GitCommitResult,
  type GitDiff,
  type GitInfo,
  type GitStatus,
} from '@aetheros/shared';
import { api } from '../api.ts';

const q = (cwd: string): string => `cwd=${encodeURIComponent(cwd)}`;

export const gitApi = {
  info: (signal?: AbortSignal): Promise<GitInfo> =>
    api(GIT_API.info, { schema: GitInfoSchema, ...(signal ? { signal } : {}) }),
  status: (cwd: string, signal?: AbortSignal): Promise<GitStatus> =>
    api(`${GIT_API.status}?${q(cwd)}`, { schema: GitStatusSchema, ...(signal ? { signal } : {}) }),
  diff: (cwd: string, path: string, area: DiffArea, signal?: AbortSignal): Promise<GitDiff> =>
    api(`${GIT_API.diff}?${q(cwd)}&path=${encodeURIComponent(path)}&area=${area}`, {
      schema: GitDiffSchema,
      ...(signal ? { signal } : {}),
    }),
  stage: (cwd: string, paths: string[]) =>
    api(GIT_API.stage, { method: 'POST', body: { cwd, paths } }),
  unstage: (cwd: string, paths: string[]) =>
    api(GIT_API.unstage, { method: 'POST', body: { cwd, paths } }),
  commit: (cwd: string, message: string): Promise<GitCommitResult> =>
    api(GIT_API.commit, { method: 'POST', body: { cwd, message }, schema: GitCommitResultSchema }),
  branches: (cwd: string, signal?: AbortSignal): Promise<GitBranches> =>
    api(`${GIT_API.branches}?${q(cwd)}`, {
      schema: GitBranchesSchema,
      ...(signal ? { signal } : {}),
    }),
  switchBranch: (cwd: string, name: string, create: boolean) =>
    api(GIT_API.switchBranch, { method: 'POST', body: { cwd, name, create } }),
  push: (cwd: string) =>
    api(GIT_API.push, { method: 'POST', body: { cwd }, schema: GitPushResultSchema }),
  pullRequest: (cwd: string, title: string, body: string, draft: boolean) =>
    api(GIT_API.pullRequest, {
      method: 'POST',
      body: { cwd, title, body, draft },
      schema: GitPullRequestResultSchema,
    }),
};
