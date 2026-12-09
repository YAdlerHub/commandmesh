import type { InstallMethod, ToolInfo } from '@aetheros/shared';

type Platform = NodeJS.Platform;

export interface MethodDef extends InstallMethod {
  /** Executed directly (no shell) by the node. The core can only select a method by id. */
  readonly argv: readonly string[];
}

export interface ToolDef {
  readonly id: string;
  readonly name: string;
  readonly category: ToolInfo['category'];
  /** Candidate executable names, first match wins. */
  readonly bins: readonly string[];
  readonly versionArgs: readonly string[];
  readonly note?: string;
  readonly methods: (platform: Platform) => readonly MethodDef[];
}

export function quoteForDisplay(argv: readonly string[]): string {
  return argv.map((a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : JSON.stringify(a))).join(' ');
}

function method(
  id: string,
  label: string,
  argv: readonly string[],
  requiresElevation = false,
): MethodDef {
  return { id, label, argv, command: quoteForDisplay(argv), requiresElevation };
}

const winget = (wingetId: string): MethodDef =>
  method('winget', `Install with winget (${wingetId})`, [
    'winget',
    'install',
    '--id',
    wingetId,
    '-e',
    '--accept-package-agreements',
    '--accept-source-agreements',
  ]);
const brew = (formula: string): MethodDef =>
  method('brew', `Install with Homebrew (${formula})`, ['brew', 'install', formula]);
const apt = (pkg: string): MethodDef =>
  method(
    'apt',
    `Install with apt (${pkg}); needs passwordless sudo`,
    ['sudo', '-n', 'apt-get', 'install', '-y', pkg],
    true,
  );
const npmGlobal = (pkg: string): MethodDef =>
  method('npm', `Install or update globally with npm (${pkg})`, [
    'npm',
    'install',
    '-g',
    `${pkg}@latest`,
  ]);

function perOs(map: Partial<Record<Platform, MethodDef>>) {
  return (platform: Platform): readonly MethodDef[] => {
    const m = map[platform];
    return m ? [m] : [];
  };
}

export const TOOL_CATALOG: readonly ToolDef[] = [
  {
    id: 'node',
    name: 'Node.js',
    category: 'runtime',
    bins: ['node'],
    versionArgs: ['--version'],
    methods: perOs({ win32: winget('OpenJS.NodeJS.LTS'), darwin: brew('node') }),
  },
  {
    id: 'npm',
    name: 'npm',
    category: 'runtime',
    bins: ['npm'],
    versionArgs: ['--version'],
    methods: () => [],
  },
  {
    id: 'pnpm',
    name: 'pnpm',
    category: 'runtime',
    bins: ['pnpm'],
    versionArgs: ['--version'],
    methods: () => [npmGlobal('pnpm')],
  },
  {
    id: 'python',
    name: 'Python',
    category: 'runtime',
    bins: ['python3', 'python', 'py'],
    versionArgs: ['--version'],
    methods: perOs({
      win32: winget('Python.Python.3.12'),
      darwin: brew('python'),
      linux: apt('python3'),
    }),
  },
  {
    id: 'git',
    name: 'Git',
    category: 'vcs',
    bins: ['git'],
    versionArgs: ['--version'],
    methods: perOs({ win32: winget('Git.Git'), darwin: brew('git'), linux: apt('git') }),
  },
  {
    id: 'gh',
    name: 'GitHub CLI',
    category: 'vcs',
    bins: ['gh'],
    versionArgs: ['--version'],
    methods: perOs({ win32: winget('GitHub.cli'), darwin: brew('gh'), linux: apt('gh') }),
  },
  {
    id: 'docker',
    name: 'Docker',
    category: 'container',
    bins: ['docker'],
    versionArgs: ['--version'],
    note: 'Install Docker Desktop or Docker Engine manually; no unattended installer is offered.',
    methods: () => [],
  },
  {
    id: 'ollama',
    name: 'Ollama',
    category: 'model-runtime',
    bins: ['ollama'],
    versionArgs: ['--version'],
    methods: (platform) => {
      if (platform === 'win32') return [winget('Ollama.Ollama')];
      if (platform === 'darwin') return [brew('ollama')];
      return [
        method('script', 'Run the official install script (curl | sh)', [
          'sh',
          '-c',
          'curl -fsSL https://ollama.com/install.sh | sh',
        ]),
      ];
    },
  },
  {
    id: 'claude',
    name: 'Claude Code',
    category: 'cli-agent',
    bins: ['claude'],
    versionArgs: ['--version'],
    methods: () => [npmGlobal('@anthropic-ai/claude-code')],
  },
  {
    id: 'codex',
    name: 'Codex CLI',
    category: 'cli-agent',
    bins: ['codex'],
    versionArgs: ['--version'],
    methods: () => [npmGlobal('@openai/codex')],
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    category: 'cli-agent',
    bins: ['gemini'],
    versionArgs: ['--version'],
    methods: () => [npmGlobal('@google/gemini-cli')],
  },
  {
    id: 'antigravity',
    name: 'Antigravity CLI',
    category: 'cli-agent',
    bins: ['antigravity', 'agy'],
    versionArgs: ['--version'],
    note: 'Executable name and install route are unverified; install it manually and this will detect `antigravity` or `agy`.',
    methods: () => [],
  },
];

export function findMethod(
  catalog: readonly ToolDef[],
  platform: Platform,
  toolId: string,
  methodId: string,
): MethodDef | undefined {
  return catalog
    .find((t) => t.id === toolId)
    ?.methods(platform)
    .find((m) => m.id === methodId);
}
