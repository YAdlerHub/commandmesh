import type { DesktopState } from '@aetheros/shared';
import type { MenuItemConstructorOptions } from 'electron';
import { APP_NAME } from '@aetheros/shared';

export interface TrayActions {
  openMain: () => void;
  openQuickBar: () => void;
  toggleAgent: () => void;
  setAutoLaunchAgent: (enabled: boolean) => void;
  setLaunchAtLogin: (enabled: boolean) => void;
  quit: () => void;
}

const AGENT_LABEL: Record<DesktopState['agent']['state'], string> = {
  stopped: 'stopped',
  starting: 'starting…',
  running: 'running',
  failed: 'failed',
};

/** The tray menu for the current state. Pure, so every label and enabled flag is unit-tested. */
export function buildTrayTemplate(
  state: DesktopState,
  actions: TrayActions,
): MenuItemConstructorOptions[] {
  const { agent, hotkey, settings } = state;
  const agentBusy = agent.state === 'starting';
  const running = agent.state === 'running' || agent.state === 'starting';
  return [
    { label: `Open ${APP_NAME}`, click: () => actions.openMain() },
    {
      label: hotkey.registered
        ? `Quick command bar (${hotkey.label})`
        : `Quick command bar (${hotkey.label} unavailable)`,
      click: () => actions.openQuickBar(),
    },
    { type: 'separator' },
    { label: `Local node agent: ${AGENT_LABEL[agent.state]}`, enabled: false },
    {
      label: running ? 'Stop local node agent' : 'Start local node agent',
      enabled: !agentBusy,
      click: () => actions.toggleAgent(),
    },
    {
      label: `Start the agent with ${APP_NAME}`,
      type: 'checkbox',
      checked: settings.autoLaunchAgent,
      click: (item) => actions.setAutoLaunchAgent(item.checked),
    },
    {
      label: `Start ${APP_NAME} when I sign in`,
      type: 'checkbox',
      checked: settings.launchAtLogin,
      enabled: state.loginItemSupported,
      click: (item) => actions.setLaunchAtLogin(item.checked),
    },
    { type: 'separator' },
    { label: `Quit ${APP_NAME}`, click: () => actions.quit() },
  ];
}
