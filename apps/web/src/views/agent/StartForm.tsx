import { AGENT_LIMITS, type AgentDefinition } from '@aetheros/shared';
import { useState } from 'react';
import { Panel } from '../../components/Panel.tsx';
import { Button, inputClass } from '../../components/ui.tsx';
import { errorMessage } from '../../lib/api.ts';
import { agentApi } from '../../lib/agent/api.ts';
import { useResource } from '../../lib/useResource.ts';
import { useWorkspace } from '../../shell/WorkspaceProvider.tsx';
import { parseArgs } from './status.ts';

/** What a new agent tab shows until a session exists: pick the agent and the folder it works in. */
export function StartForm({ tabId }: { tabId: string }) {
  const { dispatch } = useWorkspace();
  const agents = useResource((signal) => agentApi.agents(signal));
  const [chosen, setChosen] = useState<string | null>(null);
  const [folder, setFolder] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (agents.resource.status !== 'ready') {
    return (
      <div className="p-8 text-muted" data-testid="agent-start">
        {agents.resource.status === 'error' ? (
          <span role="alert" className="text-danger">
            {agents.resource.message}
          </span>
        ) : (
          'Loading…'
        )}
      </div>
    );
  }
  const list = agents.resource.data;
  const firstAvailable = list.find((a) => a.available)?.id ?? null;
  const selected = list.find((a) => a.id === (chosen ?? firstAvailable));

  const start = async (): Promise<void> => {
    if (!selected?.available) return;
    setBusy(true);
    setError(null);
    try {
      const created = await agentApi.create({
        agentId: selected.id,
        ...(folder.trim() ? { cwd: folder.trim() } : {}),
      });
      await dispatch({
        type: 'tab.update',
        id: tabId,
        title: created.title,
        params: { agent: created.id },
      });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 p-6" data-testid="agent-start">
      <Panel title="New coding agent">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void start();
          }}
          className="flex flex-col gap-3"
        >
          <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
            <legend className="mb-1 text-muted">Agent</legend>
            {list.map((a) => (
              <AgentOption
                key={a.id}
                agent={a}
                selected={selected?.id === a.id}
                onSelect={() => setChosen(a.id)}
                onRemoved={agents.reload}
              />
            ))}
          </fieldset>
          <label className="flex flex-col gap-1 text-muted">
            Work in folder
            <input
              className={inputClass}
              value={folder}
              placeholder="Your home folder"
              maxLength={AGENT_LIMITS.cwdChars}
              spellCheck={false}
              onChange={(e) => setFolder(e.target.value)}
            />
          </label>
          <p className="m-0 text-muted">
            The agent runs on the machine the daemon runs on, with your permissions, and uses its
            own sign-in. It asks you here before the things it considers risky; what it asks about
            is the agent&apos;s choice. The folder is where it starts, not a sandbox. Sessions end
            when the daemon stops.
          </p>
          {error && (
            <p role="alert" className="m-0 text-danger">
              {error}
            </p>
          )}
          <div>
            <Button type="submit" variant="primary" disabled={busy || !selected?.available}>
              Start agent
            </Button>
            {!selected?.available && (
              <span className="ml-3 text-muted">
                {list.some((a) => a.available)
                  ? 'Choose an agent that is installed.'
                  : 'No agent is installed yet. Install one below, or add your own.'}
              </span>
            )}
          </div>
        </form>
      </Panel>
      <AddAgent
        onAdded={(a) => {
          agents.reload();
          setChosen(a.id);
        }}
      />
    </div>
  );
}

function AgentOption({
  agent,
  selected,
  onSelect,
  onRemoved,
}: {
  agent: AgentDefinition;
  selected: boolean;
  onSelect: () => void;
  onRemoved: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex items-start gap-2">
      <label className={`flex flex-1 items-start gap-2 ${agent.available ? '' : 'opacity-70'}`}>
        <input
          type="radio"
          name="agent"
          className="mt-1"
          checked={selected}
          disabled={!agent.available}
          onChange={onSelect}
        />
        <span className="min-w-0 flex-1">
          <span className="block text-titanium">{agent.label}</span>
          <span className="block truncate font-mono text-[11px] text-muted">
            {[agent.command, ...agent.args].join(' ')}
          </span>
          {agent.reason && <span className="block text-muted">{agent.reason}</span>}
        </span>
      </label>
      {!agent.builtin && (
        <Button
          aria-label={`Remove ${agent.label}`}
          onClick={() => {
            setError(null);
            agentApi
              .removeAgent(agent.id)
              .then(onRemoved, (e: unknown) => setError(errorMessage(e)));
          }}
        >
          Remove
        </Button>
      )}
      {error && (
        <p role="alert" className="m-0 text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** Any program that speaks the Agent Client Protocol over its standard input and output. */
function AddAgent({ onAdded }: { onAdded: (agent: AgentDefinition) => void }) {
  const [label, setLabel] = useState('');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = (): void => {
    setBusy(true);
    setError(null);
    agentApi.addAgent({ label: label.trim(), command: command.trim(), args: parseArgs(args) }).then(
      (agent) => {
        setLabel('');
        setCommand('');
        setArgs('');
        setBusy(false);
        onAdded(agent);
      },
      (e: unknown) => {
        setError(errorMessage(e));
        setBusy(false);
      },
    );
  };

  return (
    <Panel title="Add your own agent">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) add();
        }}
      >
        <p className="m-0 text-muted">
          Any program that speaks the Agent Client Protocol over standard input and output. Use a
          full path, or a name found on PATH. It runs with your permissions.
        </p>
        <label className="flex flex-col gap-1 text-muted">
          Name
          <input
            className={inputClass}
            value={label}
            maxLength={AGENT_LIMITS.labelChars}
            onChange={(e) => setLabel(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-muted">
          Command
          <input
            className={inputClass}
            value={command}
            maxLength={AGENT_LIMITS.commandChars}
            spellCheck={false}
            onChange={(e) => setCommand(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-muted">
          Arguments, one per line
          <textarea
            className={`${inputClass} h-16 resize-y py-1`}
            value={args}
            spellCheck={false}
            onChange={(e) => setArgs(e.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="m-0 text-danger">
            {error}
          </p>
        )}
        <div>
          <Button type="submit" disabled={busy || label.trim() === '' || command.trim() === ''}>
            Add agent
          </Button>
        </div>
      </form>
    </Panel>
  );
}
