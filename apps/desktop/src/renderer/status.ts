import type { StartupStatus } from '../shared/ipc.js';

const bridge = window.aetherDesktop;

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function render(status: StartupStatus): void {
  el('title').textContent = status.title;
  el('message').textContent = status.message;
  const isError = status.phase === 'error';
  el('spinner').hidden = status.phase !== 'starting';
  el('actions').hidden = !isError;
  el<HTMLDetailsElement>('details').hidden = !isError || !status.detail;
  el('detail').textContent = status.detail ?? '';
  el('logs-dir').textContent = status.logsDir;
  if (isError) el<HTMLButtonElement>('retry').focus();
}

el('retry').addEventListener('click', () => void bridge.status.retry());
el('open-logs').addEventListener('click', () => void bridge.status.openLogs());
el('quit').addEventListener('click', () => void bridge.status.quit());

bridge.status.onUpdate(render);
void bridge.status.get().then(render);
