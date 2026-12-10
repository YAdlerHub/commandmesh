import { AGENT_LIMITS, type AgentDefinition, type CreateAgentDefinition } from '@aetheros/shared';
import { randomUUID } from 'node:crypto';
import { all, one, type Db } from '../db.js';
import { findExecutable, type LaunchDeps } from './launch.js';

export class AgentError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AgentError';
  }
}

interface BuiltIn {
  id: string;
  label: string;
  command: string;
  args: string[];
  /** What to do when the command is not found. */
  install: string;
}

/**
 * Agents that speak ACP and that this build knows how to start. Gemini CLI has ACP built in
 * (`gemini --acp`, checked against the real CLI). Claude Code has no ACP mode of its own; the ACP
 * project publishes an adapter that drives it. No Codex adapter was confirmed, so there is none
 * here; an owner can add any ACP program as a custom agent.
 */
export const BUILT_IN_AGENTS: readonly BuiltIn[] = [
  {
    id: 'gemini',
    label: 'Gemini CLI',
    command: 'gemini',
    args: ['--acp'],
    install: 'Install it with: npm install -g @google/gemini-cli',
  },
  {
    id: 'claude',
    label: 'Claude Code (ACP adapter)',
    command: 'claude-agent-acp',
    args: [],
    install: 'Install the adapter with: npm install -g @agentclientprotocol/claude-agent-acp',
  },
];

interface Row {
  id: string;
  label: string;
  command: string;
  args_json: string;
  created_at: string;
}

/** The agents on offer: the built-in ones, plus the ones the owner added. */
export class AgentRegistry {
  constructor(
    private readonly db: Db,
    private readonly deps: () => LaunchDeps,
    private readonly now: () => Date,
  ) {}

  list(): AgentDefinition[] {
    const deps = this.deps();
    const builtIn = BUILT_IN_AGENTS.map((a) => {
      const found = findExecutable(a.command, deps) !== null;
      return {
        id: a.id,
        label: a.label,
        builtin: true,
        command: a.command,
        args: a.args,
        available: found,
        reason: found ? null : `${a.command} was not found on this machine. ${a.install}`,
      };
    });
    const custom = all<Row>(
      this.db,
      'SELECT * FROM agent_definitions ORDER BY created_at, rowid',
    ).map((row) => {
      const found = findExecutable(row.command, deps) !== null;
      return {
        id: row.id,
        label: row.label,
        builtin: false,
        command: row.command,
        args: JSON.parse(row.args_json) as string[],
        available: found,
        reason: found
          ? null
          : `${row.command} was not found. Check the path, and that it is installed for the account that runs this daemon.`,
      };
    });
    return [...builtIn, ...custom];
  }

  get(id: string): AgentDefinition {
    const found = this.list().find((a) => a.id === id);
    if (!found) throw new AgentError(404, 'agent_not_found', 'No such agent.');
    return found;
  }

  /** The program to run for an agent, or why it cannot be run. */
  resolve(id: string): { definition: AgentDefinition; path: string } {
    const definition = this.get(id);
    const path = findExecutable(definition.command, this.deps());
    if (!path) {
      throw new AgentError(
        409,
        'agent_unavailable',
        definition.reason ?? `${definition.label} is not available.`,
      );
    }
    return { definition, path };
  }

  add(input: CreateAgentDefinition): AgentDefinition {
    const count =
      one<{ n: number }>(this.db, 'SELECT COUNT(*) AS n FROM agent_definitions')?.n ?? 0;
    if (count >= AGENT_LIMITS.customAgents) {
      throw new AgentError(
        409,
        'too_many_agents',
        `${AGENT_LIMITS.customAgents} custom agents are saved. Remove one first.`,
      );
    }
    const id = `custom-${randomUUID().slice(0, 8)}`;
    this.db
      .prepare(
        'INSERT INTO agent_definitions (id, label, command, args_json, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, input.label, input.command, JSON.stringify(input.args), this.now().toISOString());
    return this.get(id);
  }

  remove(id: string): boolean {
    if (BUILT_IN_AGENTS.some((a) => a.id === id)) {
      throw new AgentError(400, 'builtin_agent', 'Built-in agents cannot be removed.');
    }
    return this.db.prepare('DELETE FROM agent_definitions WHERE id = ?').run(id).changes > 0;
  }
}
