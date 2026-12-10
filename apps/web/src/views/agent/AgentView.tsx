import type { TabViewProps } from '../registry.ts';
import { AgentScreen } from './AgentScreen.tsx';
import { StartForm } from './StartForm.tsx';

/** A coding-agent tab: a start form until a session exists, then the session. */
export function AgentView({ tab }: TabViewProps) {
  const sessionId = tab.params['agent'];
  return sessionId ? (
    <AgentScreen key={sessionId} sessionId={sessionId} />
  ) : (
    <StartForm tabId={tab.id} />
  );
}
