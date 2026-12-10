import type { DeviceView } from '@aetheros/shared';
import { Button, Dot } from '../../components/ui.tsx';
import { formatRelative } from '../../lib/format.ts';
import { useNow } from '../../lib/useNow.ts';

export function DeviceList({
  devices,
  selectedId,
  onSelect,
  onPair,
}: {
  devices: readonly DeviceView[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onPair: () => void;
}) {
  const now = useNow(15_000);
  const online = devices.filter((d) => d.online).length;
  return (
    <aside
      aria-label="Paired devices"
      className="flex max-h-60 w-full shrink-0 flex-col border-b border-line bg-gunmetal @2xl:max-h-none @2xl:w-64 @2xl:border-r @2xl:border-b-0"
    >
      <div className="flex h-11 items-center justify-between border-b border-line px-3">
        <div>
          <span className="font-semibold">Devices</span>
          {devices.length > 0 && (
            <span className="ml-2 text-muted" data-testid="device-count">
              {online} of {devices.length} online
            </span>
          )}
        </div>
        <Button variant="primary" onClick={onPair} data-testid="pair-open">
          Pair device
        </Button>
      </div>

      <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-1.5">
        {devices.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              onClick={() => onSelect(d.id)}
              aria-current={d.id === selectedId ? 'true' : undefined}
              data-testid={`device-${d.name}`}
              className={`flex w-full flex-col items-start gap-0.5 rounded px-2 py-1.5 text-left ${
                d.id === selectedId ? 'bg-cobalt-dim' : 'hover:bg-line'
              }`}
            >
              <span className="flex w-full items-center gap-2">
                <Dot tone={d.online ? 'ok' : 'muted'} />
                <span className="min-w-0 flex-1 truncate font-medium">{d.name}</span>
                <span className="sr-only">{d.online ? 'online' : 'offline'}</span>
              </span>
              <span
                className={`pl-4 text-[12px] ${d.id === selectedId ? 'text-titanium/85' : 'text-muted'}`}
              >
                {d.info ? `${d.info.platform} · ${d.info.arch}` : 'no data yet'}
                {!d.online && ` · seen ${formatRelative(d.lastSeenAt, now)}`}
              </span>
            </button>
          </li>
        ))}
      </ul>

      <div className="border-t border-line p-3 text-[12px] text-muted">
        <div className="font-medium text-titanium/90">Phones</div>
        The Android companion app is not built yet, so there is nothing to pair a phone with.
      </div>
    </aside>
  );
}
