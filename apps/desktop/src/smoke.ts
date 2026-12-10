import { writeFileSync } from 'node:fs';
import { app } from 'electron';
import type { DesktopApp } from './app.js';

/**
 * Runs in the page (it is sent as source text, so it uses nothing from this file): starts a real
 * terminal through the daemon's own API, types a command into it over the terminal socket and waits
 * for the shell's answer. This is what proves an installed app shipped a pseudo-terminal library
 * that loads on that machine, which a build-time check cannot.
 */
async function terminalRoundTrip(platform: string): Promise<{ ok: boolean; detail: string }> {
  // `set /a` makes cmd.exe print a computed number; elsewhere the shell computes it. Either way the
  // typed text itself never contains the answer, so seeing it means the shell ran the command.
  const windows = platform === 'win32';
  const typed = windows ? 'set /a smoke=7919*13' : 'echo smoke-$((7919*13))';
  const answer = windows ? /102947/ : /smoke-102947/;
  const created = await fetch('/api/v1/terminal/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(windows ? { shell: 'cmd' } : {}),
  });
  if (!created.ok) return { ok: false, detail: `create answered HTTP ${created.status}` };
  const session = (await created.json()) as { id: string };
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  const socket = new WebSocket(`${scheme}://${location.host}/ws/terminal/${session.id}`);
  const result = await new Promise<{ ok: boolean; detail: string }>((resolve) => {
    let seen = '';
    const timer = setTimeout(
      () =>
        resolve({
          ok: false,
          detail: `no answer in 20 s; saw: ${JSON.stringify(seen.slice(-200))}`,
        }),
      20_000,
    );
    socket.onopen = () => socket.send(JSON.stringify({ type: 'input', data: `${typed}\r` }));
    socket.onclose = (event) => {
      clearTimeout(timer);
      resolve({ ok: false, detail: `socket closed (${event.code})` });
    };
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as { type: string; data?: string };
      if (message.type === 'snapshot') seen = message.data ?? '';
      else if (message.type === 'output') seen += message.data ?? '';
      if (answer.test(seen)) {
        clearTimeout(timer);
        resolve({ ok: true, detail: 'the shell answered' });
      }
    };
  });
  socket.onclose = null;
  socket.close();
  await fetch(`/api/v1/terminal/sessions/${session.id}/kill`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  await fetch(`/api/v1/terminal/sessions/${session.id}`, { method: 'DELETE' });
  return result;
}

/**
 * Release smoke test (`Tessera.exe --smoke-test`): proves a freshly built installer's app can start
 * its daemon, load the UI in a window and reach the preload bridge, then exits 0. Prints one line
 * the workflow greps for. Runs against a throwaway data folder.
 */
export async function runSmokeTest(desktop: DesktopApp): Promise<void> {
  const timer = setTimeout(() => {
    console.error('SMOKE_FAIL: timed out after 60 s');
    app.exit(1);
  }, 60_000);

  try {
    const win = desktop.mainWindow;
    if (!win) throw new Error('the main window was not created');
    await new Promise<void>((resolve, reject) => {
      if (!win.webContents.isLoading()) return resolve();
      win.webContents.once('did-finish-load', () => resolve());
      win.webContents.once('did-fail-load', (_e, code, desc) =>
        reject(new Error(`load failed: ${desc} (${code})`)),
      );
    });

    const report = (await win.webContents.executeJavaScript(`(async () => {
      const bridge = window.aetherosDesktop;
      const state = bridge ? await bridge.getState() : null;
      const health = await fetch('/api/v1/health').then((r) => r.json());
      // The installer ships a pseudo-terminal library; the app must be able to use it on this machine.
      const terminal = health.capabilities.includes('terminal')
        ? await (${terminalRoundTrip.toString()})(state ? state.platform : '')
        : { ok: false, detail: 'the daemon does not offer terminals (the library did not load)' };
      // The coding-agent client ships inside the daemon bundle; its registry must answer, and the
      // two agents the app knows about must be listed (installed or not, with the reason).
      const agents = health.capabilities.includes('agent')
        ? await fetch('/api/v1/agent/agents').then(async (r) => {
            const list = r.ok ? await r.json() : [];
            const ids = list.map((a) => a.id);
            return {
              ok: ids.includes('gemini') && ids.includes('claude'),
              detail: r.ok ? 'agents: ' + ids.join(', ') : 'the agent list answered ' + r.status,
            };
          })
        : { ok: false, detail: 'the daemon does not offer coding agents' };
      // Git controls are offered only when git is installed; when offered, the daemon's own report
      // must agree that it can run it.
      const git = health.capabilities.includes('git')
        ? await fetch('/api/v1/git/info').then(async (r) => {
            const info = r.ok ? await r.json() : null;
            return {
              ok: !!(info && info.git && info.git.available),
              detail: info && info.git ? String(info.git.version) : 'git info answered ' + r.status,
            };
          })
        : { ok: true, detail: 'git is not installed here, so the Git tab is not offered' };
      // Wait for React to draw the real shell (the framed content card), not just the empty #root.
      const shell = () => document.querySelector('[data-testid="frame"]');
      for (let i = 0; i < 100 && !shell(); i++) await new Promise((r) => setTimeout(r, 100));
      return {
        title: document.title,
        hasBridge: !!bridge,
        platform: state && state.platform,
        appVersion: state && state.appVersion,
        hotkeyRegistered: state && state.hotkey.registered,
        daemonVersion: health.version,
        rendered: !!shell(),
        terminal,
        agents,
        git,
      };
    })()`)) as {
      title: string;
      hasBridge: boolean;
      rendered: boolean;
      daemonVersion: string;
      terminal: { ok: boolean; detail: string };
      agents: { ok: boolean; detail: string };
      git: { ok: boolean; detail: string };
    };

    if (!report.hasBridge) throw new Error('the preload bridge is missing');
    if (!report.rendered) throw new Error('the UI did not render');
    if (!report.terminal.ok) throw new Error(`terminals do not work: ${report.terminal.detail}`);
    if (!report.agents.ok) throw new Error(`coding agents do not work: ${report.agents.detail}`);
    if (!report.git.ok) throw new Error(`git controls do not work: ${report.git.detail}`);
    const line = `SMOKE_OK ${JSON.stringify(report)}`;
    process.stdout.write(`${line}\n`);
    // A GUI-subsystem Windows exe does not reliably write to a console, so CI reads this file.
    const reportFile = process.env['AETHEROS_SMOKE_REPORT'];
    if (reportFile) writeFileSync(reportFile, `${line}\n`);
    clearTimeout(timer);
    await desktop.shutdown();
    app.exit(0);
  } catch (error) {
    const failure = `SMOKE_FAIL: ${error instanceof Error ? error.message : String(error)}`;
    console.error(failure);
    const reportFile = process.env['AETHEROS_SMOKE_REPORT'];
    if (reportFile) writeFileSync(reportFile, `${failure}\n`);
    clearTimeout(timer);
    await desktop.shutdown().catch(() => undefined);
    app.exit(1);
  }
}
