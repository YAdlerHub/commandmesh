import { useId, useState, type ReactNode, type RefObject } from 'react';
import type { QuickItem } from '../lib/quick.ts';

/**
 * The combobox + listbox shared by the in-app command palette and the desktop quick-bar window:
 * type to filter, arrows to move, Enter to choose, Escape to close. Test ids are prefixed so the
 * two surfaces can be driven independently.
 */
export function PaletteBox({
  testIdPrefix,
  label,
  placeholder,
  query,
  onQuery,
  items,
  notice,
  onChoose,
  onEscape,
  inputRef,
  resetSignal = 0,
  footer,
  listLabel = 'Actions',
}: {
  testIdPrefix: string;
  label: string;
  placeholder: string;
  query: string;
  onQuery: (query: string) => void;
  items: readonly QuickItem[];
  notice: string | null;
  onChoose: (item: QuickItem) => void;
  onEscape: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
  /** Changing this puts the highlight back on the first item (for a re-shown window). */
  resetSignal?: number;
  footer: ReactNode;
  listLabel?: string;
}) {
  const listId = useId();
  const [active, setActive] = useState(0);
  const current = Math.min(active, Math.max(0, items.length - 1));

  // Put the highlight back on the first item when the owner asks for a reset (a re-shown window).
  const [seenSignal, setSeenSignal] = useState(resetSignal);
  if (seenSignal !== resetSignal) {
    setSeenSignal(resetSignal);
    setActive(0);
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(items.length ? (current + 1) % items.length : 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(items.length ? (current - 1 + items.length) % items.length : 0);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = items[current];
      if (item) onChoose(item);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onEscape();
    }
  };

  return (
    <>
      <div className="border-b border-line p-3">
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls={listId}
          aria-activedescendant={items[current] ? `${listId}-${current}` : undefined}
          aria-label={label}
          data-testid={`${testIdPrefix}-input`}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            onQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          className="h-9 w-full rounded border border-line bg-obsidian px-3 font-mono text-[13px] text-titanium placeholder:text-muted/70"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {items.length > 0 ? (
          <ul id={listId} role="listbox" aria-label={listLabel} className="m-0 list-none p-0">
            {items.map((item, i) => (
              <li
                key={item.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === current}
                data-testid={`${testIdPrefix}-item`}
                onMouseMove={() => setActive(i)}
                onClick={() => onChoose(item)}
                className={`flex cursor-pointer items-baseline justify-between gap-4 rounded px-2.5 py-1.5 ${
                  i === current ? 'bg-cobalt-dim text-titanium' : 'text-titanium/90'
                }`}
              >
                <span className="shrink-0 font-medium">{item.label}</span>
                <span className="min-w-0 truncate font-mono text-[12px] text-titanium/70">
                  {item.detail}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          notice && (
            <p className="m-0 px-2.5 py-2 text-muted" data-testid={`${testIdPrefix}-notice`}>
              {notice}
            </p>
          )
        )}
      </div>

      <div
        role="status"
        aria-live="polite"
        className="flex min-h-9 items-center justify-between gap-3 border-t border-line px-3 py-1.5"
      >
        {footer}
      </div>
    </>
  );
}
