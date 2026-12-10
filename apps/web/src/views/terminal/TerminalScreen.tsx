import type { TerminalSession } from '@aetheros/shared';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useState } from 'react';
import { Button, Dot } from '../../components/ui.tsx';
import { ApiRequestError, errorMessage } from '../../lib/api.ts';
import { terminalApi } from '../../lib/terminal/api.ts';
import {
  connectTerminal,
  type TerminalConnection,
  type TerminalLink,
} from '../../lib/terminal/connection.ts';
import { chunkInput } from '../../lib/terminal/input.ts';
import { currentPlatform, findShortcut } from '../../shell/keymap.ts';
import { useWorkspace } from '../../shell/WorkspaceProvider.tsx';
import { describeEnd } from './status.ts';

/** The product palette in the terminal: flat Obsidian, Titanium text, a Cobalt cursor. */
const THEME = {
  background: '#0b0f14',
  foreground: '#e2e8f0',
  cursor: '#3b82f6',
  cursorAccent: '#0b0f14',
  selectionBackground: '#1d3a66',
  black: '#141921',
  red: '#f85149',
  green: '#3fb950',
  yellow: '#d29922',
  blue: '#3b82f6',
  magenta: '#bc8cff',
  cyan: '#39c5cf',
  white: '#e2e8f0',
  brightBlack: '#8b98a9',
  brightRed: '#ff7b72',
  brightGreen: '#56d364',
  brightYellow: '#e3b341',
  brightBlue: '#79c0ff',
  brightMagenta: '#d2a8ff',
  brightCyan: '#56d4dd',
  brightWhite: '#ffffff',
} as const;

const FONT =
  "ui-monospace, 'Cascadia Code', 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";

type Info =
  { state: 'loading' } | { state: 'missing' } | { state: 'ready'; session: TerminalSession };

/** A running (or finished) terminal, drawn with xterm and kept in step with the daemon. */
export default function TerminalScreen({
  terminalId,
  tabId,
}: {
  terminalId: string;
  tabId: string;
}) {
  const { dispatch } = useWorkspace();
  const host = useRef<HTMLDivElement>(null);
  const connection = useRef<TerminalConnection | null>(null);
  const term = useRef<Terminal | null>(null);
  const [info, setInfo] = useState<Info>({ state: 'loading' });
  const [link, setLink] = useState<TerminalLink>('connecting');
  // How it ended, as the socket reported it. Kept apart from `info` so an exit that arrives before
  // the first read of the terminal returns is not overwritten by that older read.
  const [end, setEnd] = useState<{ exitCode: number | null; signal: number | null } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // What the daemon knows about it: shell, folder, whether it has ended.
  useEffect(() => {
    const controller = new AbortController();
    terminalApi.get(terminalId, controller.signal).then(
      (session) => setInfo({ state: 'ready', session }),
      (e: unknown) => {
        if (controller.signal.aborted) return;
        if (e instanceof ApiRequestError && e.status === 404) setInfo({ state: 'missing' });
        else setError(errorMessage(e));
      },
    );
    return () => controller.abort();
  }, [terminalId]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const emulator = new Terminal({
      fontFamily: FONT,
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      theme: THEME,
      // Colours a program picks are lifted until the text can be read on this background.
      minimumContrastRatio: 4.5,
    });
    const fit = new FitAddon();
    emulator.loadAddon(fit);
    emulator.open(element);
    term.current = emulator;

    // Keys the shell keeps while a terminal has focus (see `inTerminal` in the key table) are
    // handed back to the page; everything else goes to the program in the terminal.
    emulator.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true;
      const shortcut = findShortcut(event, { platform: currentPlatform(), terminal: true });
      return shortcut === null;
    });

    const fitNow = (): void => {
      // A hidden or zero-size host (a background tab, a collapsed pane) cannot be measured.
      if (element.clientWidth === 0 || element.clientHeight === 0) return;
      try {
        fit.fit();
      } catch {
        /* the emulator was disposed between the observer firing and now */
      }
    };
    fitNow();

    const sendSize = (): void => {
      connection.current?.send({ type: 'resize', cols: emulator.cols, rows: emulator.rows });
    };

    const live = connectTerminal({
      id: terminalId,
      handlers: {
        snapshot: (data) => {
          emulator.reset();
          emulator.write(data);
        },
        output: (data) => emulator.write(data),
        exit: (exitCode, signal) => setEnd({ exitCode, signal }),
        link: (next) => {
          setLink(next);
          if (next === 'live') {
            fitNow();
            sendSize();
          }
          if (next === 'gone') setInfo({ state: 'missing' });
        },
      },
    });
    connection.current = live;

    const typed = emulator.onData((data) => {
      for (const chunk of chunkInput(data)) live.send({ type: 'input', data: chunk });
    });
    const resized = emulator.onResize(({ cols, rows }) =>
      live.send({ type: 'resize', cols, rows }),
    );

    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fitNow);
    });
    observer.observe(element);
    emulator.focus();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      typed.dispose();
      resized.dispose();
      live.close();
      connection.current = null;
      term.current = null;
      emulator.dispose();
    };
  }, [terminalId]);

  const session = info.state === 'ready' ? info.session : null;
  const finished = end ?? (session?.status === 'exited' ? session : null);
  const ended = finished !== null;

  const stop = (): void => {
    setConfirming(false);
    setError(null);
    terminalApi.kill(terminalId).catch((e: unknown) => setError(errorMessage(e)));
  };
  const remove = (): void => {
    setError(null);
    terminalApi.remove(terminalId).catch((e: unknown) => setError(errorMessage(e)));
  };
  const startAnother = (): void => {
    void dispatch({ type: 'tab.update', id: tabId, title: 'Terminal', params: {} });
  };

  const statusText = (() => {
    if (info.state === 'missing') return 'Removed';
    if (finished) return describeEnd(finished);
    if (link === 'live') return 'Running';
    if (link === 'connecting') return 'Connecting…';
    return 'Reconnecting… typing is not sent until it is back';
  })();
  const tone = info.state === 'missing' || ended ? 'muted' : link === 'live' ? 'ok' : 'info';

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="terminal-view">
      <div
        className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-1"
        data-testid="terminal-bar"
      >
        <Dot tone={tone} />
        <span data-testid="terminal-status" role="status" className="text-titanium">
          {statusText}
        </span>
        {session && (
          <span className="min-w-0 flex-1 truncate font-mono text-muted" title={session.cwd}>
            {session.shell} · {session.cwd}
          </span>
        )}
        {!session && <span className="flex-1" />}
        {error && (
          <span role="alert" className="text-danger">
            {error}
          </span>
        )}
        {info.state === 'missing' ? (
          <Button variant="primary" onClick={startAnother}>
            New terminal
          </Button>
        ) : ended ? (
          <Button onClick={remove} aria-label="Remove this terminal">
            Remove
          </Button>
        ) : confirming ? (
          <span className="flex items-center gap-1.5">
            <Button variant="danger" onClick={stop}>
              Stop it
            </Button>
            <Button onClick={() => setConfirming(false)}>Keep running</Button>
          </span>
        ) : (
          <Button
            variant="danger"
            disabled={info.state !== 'ready'}
            onClick={() => setConfirming(true)}
            aria-label="Stop this terminal"
          >
            Stop
          </Button>
        )}
      </div>
      <div className="relative min-h-0 flex-1 bg-obsidian">
        <div
          ref={host}
          data-terminal
          data-testid="terminal-host"
          role="group"
          aria-label="Terminal"
          className="absolute inset-0 px-2 py-1"
        />
        {info.state === 'missing' && (
          <div
            className="absolute inset-x-0 top-0 border-b border-line bg-gunmetal px-3 py-2 text-muted"
            data-testid="terminal-gone"
          >
            This terminal no longer exists on the daemon. It was removed, or the daemon restarted
            (terminals do not survive a restart). What was on screen is kept until you leave this
            tab.
          </div>
        )}
      </div>
    </div>
  );
}
