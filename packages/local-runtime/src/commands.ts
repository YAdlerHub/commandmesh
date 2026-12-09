import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve, sep } from 'node:path';

export interface Command {
  file: string;
  prefix?: string[];
}

export const npmPackages = {
  codex: '@openai/codex',
  claude: '@anthropic-ai/claude-code',
  gemini: '@google/gemini-cli',
} as const;

const windows = process.platform === 'win32';
const env = process.env;

function windowsFolders(): string[] {
  const local = env['LOCALAPPDATA'];
  const roaming = env['APPDATA'];
  const program = env['ProgramFiles'];
  return [
    roaming && join(roaming, 'npm'),
    local && join(local, 'Microsoft', 'WinGet', 'Links'),
    local && join(local, 'Microsoft', 'WindowsApps'),
    local && join(local, 'Programs', 'Ollama'),
    local && join(local, 'Programs', 'Antigravity', 'bin'),
    local && join(local, 'Antigravity', 'bin'),
    program && join(program, 'nodejs'),
    program && join(program, 'Git', 'cmd'),
    program && join(program, 'Docker', 'Docker', 'resources', 'bin'),
    join(homedir(), '.local', 'bin'),
    join(homedir(), 'bin'),
  ].filter((path): path is string => Boolean(path));
}

export function searchPaths(): string[] {
  const paths = (env['PATH'] ?? env['Path'] ?? '').split(delimiter).map((part) => part.trim());
  return [...new Set([...paths, ...(windows ? windowsFolders() : [join(homedir(), '.local/bin')])])]
    .map((path) => path.replace(/^"|"$/g, ''))
    .filter(isAbsolute);
}

/** Bare executable names only; never falls back to running a shell or .cmd file. */
export async function findExecutable(name: string): Promise<string | undefined> {
  if (!/^[\w.-]+$/.test(name)) return undefined;
  const names = windows && !/\.exe$/i.test(name) ? [name + '.exe'] : [name];
  for (const dir of searchPaths()) {
    for (const candidate of names) {
      const file = join(dir, candidate);
      try {
        await access(file, windows ? constants.F_OK : constants.X_OK);
        if ((await stat(file)).isFile()) return file;
      } catch {
        // Continue through the explicit PATH.
      }
    }
  }
  return undefined;
}

async function findNpmBin(name: string, packageName: string): Promise<Command | undefined> {
  const node = await findExecutable('node');
  if (!node) return undefined;
  const locations = searchPaths().flatMap((dir) =>
    windows ? [join(dir, 'node_modules')] : [join(dir, '..', 'lib', 'node_modules')],
  );
  for (const dir of new Set(locations)) {
    try {
      const root = await realpath(join(dir, packageName));
      const info: unknown = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
      if (typeof info !== 'object' || info === null || !('bin' in info)) continue;
      const bin = info.bin;
      const entry: unknown =
        typeof bin === 'string'
          ? bin
          : typeof bin === 'object' && bin !== null && name in bin
            ? (bin as Record<string, unknown>)[name]
            : undefined;
      if (typeof entry !== 'string') continue;
      const target = await realpath(resolve(root, entry));
      const rel = relative(root, target);
      if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) continue;
      if (!/\.(?:[cm]?js)$/i.test(target) || !(await stat(target)).isFile()) continue;
      return { file: node, prefix: [target] };
    } catch {
      // Absent package or invalid manifest: keep looking.
    }
  }
  return undefined;
}

export async function resolveCommand(name: string): Promise<Command | undefined> {
  const file = await findExecutable(name);
  if (file) return { file };
  if (name === 'npm') return findNpmBin('npm', 'npm');
  if (name === 'codex' || name === 'claude' || name === 'gemini') {
    return findNpmBin(name, npmPackages[name]);
  }
  return undefined;
}

const inherited = new Set([
  'appdata',
  'commonfiles',
  'comspec',
  'display',
  'electron_run_as_node',
  'home',
  'homedrive',
  'homepath',
  'lang',
  'lc_all',
  'lc_ctype',
  'localappdata',
  'logname',
  'pathext',
  'programdata',
  'programfiles',
  'programfiles(x86)',
  'shell',
  'ssl_cert_file',
  'systemdrive',
  'systemroot',
  'temp',
  'term',
  'tmp',
  'tmpdir',
  'user',
  'username',
  'userprofile',
  'windir',
  'xdg_config_home',
  'xdg_runtime_dir',
  'dbus_session_bus_address',
]);

/** Deliberately excludes API keys, OAuth grants, proxy credentials and GitHub tokens. */
export function processEnvironment(): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (inherited.has(key.toLowerCase()) && key.toLowerCase() !== 'electron_run_as_node') {
      clean[key] = value;
    }
  }
  clean['PATH'] = searchPaths().join(delimiter);
  clean['GIT_TERMINAL_PROMPT'] = '0';
  return clean;
}

interface RunOptions {
  cwd?: string;
  stdin?: string;
  timeout?: number;
  maxBytes?: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Compact, bounded subprocess helper. Caller decides whether stderr may be shown. */
export async function runCommand(
  cmd: Command,
  args: readonly string[],
  options: RunOptions = {},
): Promise<CommandResult> {
  return new Promise((ok, fail) => {
    const proc = spawn(cmd.file, [...(cmd.prefix ?? []), ...args], {
      cwd: options.cwd,
      env: { ...processEnvironment(), ...options.env },
      signal: options.signal,
      windowsHide: true,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const max = options.maxBytes ?? 256_000;
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let bytes = 0;
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      fail(new Error('Process timed out.'));
    }, options.timeout ?? 3000);
    timer.unref();
    const accept = (target: Buffer[], data: Buffer) => {
      bytes += data.length;
      if (bytes <= max) target.push(data);
      else {
        proc.kill('SIGKILL');
        fail(new Error('Process output limit exceeded.'));
      }
    };
    proc.stdout.on('data', (data: Buffer) => accept(stdout, data));
    proc.stderr.on('data', (data: Buffer) => accept(stderr, data));
    proc.stdin.on('error', () => undefined);
    proc.once('error', (error) => {
      clearTimeout(timer);
      fail(error);
    });
    proc.once('close', (code) => {
      clearTimeout(timer);
      ok({
        code: code ?? -1,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      });
    });
    proc.stdin.end(options.stdin);
  });
}
