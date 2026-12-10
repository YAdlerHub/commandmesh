import type { SVGProps } from 'react';

/** 16px outline icons, drawn here so the shell needs no icon dependency. */
const PATHS = {
  home: 'M2.5 7.5 8 3l5.5 4.5V13a.5.5 0 0 1-.5.5H9.5V10h-3v3.5H3a.5.5 0 0 1-.5-.5V7.5Z',
  code: 'M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5',
  terminal:
    'M2.5 3.5h11a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1ZM4.5 6.5 6.5 8l-2 1.5M8 10h3',
  server: 'M2.5 3h11v4h-11ZM2.5 9h11v4h-11ZM4.5 5h.01M4.5 11h.01',
  book: 'M3 3.5A1.5 1.5 0 0 1 4.5 2H13v10H4.5A1.5 1.5 0 0 0 3 13.5v-10ZM3 13.5A1.5 1.5 0 0 0 4.5 15H13v-3',
  flask: 'M6 2.5h4M6.5 2.5v4L3 12.5A1 1 0 0 0 3.9 14h8.2a1 1 0 0 0 .9-1.5L9.5 6.5v-4',
  globe: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2ZM2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12',
  layers: 'M8 2 14 5.5 8 9 2 5.5 8 2ZM2 8.5 8 12l6-3.5M2 11 8 14.5 14 11',
  mesh: 'M8 2a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM3.5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM12.5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM7.3 4.8 4.4 10.5M8.7 4.8l2.9 5.7M5 12h6',
  settings:
    'M3 5h6M11 5h2M3 11h2M7 11h6M10 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM6 9.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z',
  hub: 'M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2Z',
  session:
    'M3 3.5h10a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H8L5 13V10.5H3a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1ZM5.5 6h5M5.5 8h3',
  agent:
    'M3.5 6h9a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM8 6V3.5M8 2.5h.01M6 9.5h.01M10 9.5h.01',
  git: 'M5 3v7M5 13a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM5 3.5a1.5 1.5 0 1 0 0-.01ZM11 6.5a1.5 1.5 0 1 0 0-.01ZM11 6.5c0 2.5-2 3-6 3.5',
  workflows: 'M3 3h4v3H3ZM9 10h4v3H9ZM5 6v2.5h6V10',
  tasks: 'M3 4l1.5 1.5L7 3M9 4.5h4.5M3 9.5 4.5 11 7 8.5M9 10h4.5',
  memory:
    'M3 4c0-1 2.2-1.8 5-1.8S13 3 13 4s-2.2 1.8-5 1.8S3 5 3 4Zm0 0v8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8V4M3 8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8',
  utilities:
    'M10.5 2.5a3 3 0 0 0-2.8 4L2.5 11.7a1.4 1.4 0 0 0 2 2L9.8 8.5a3 3 0 0 0 4-2.8l-2 2-2-.5-.5-2 2-2Z',
  plus: 'M8 3v10M3 8h10',
  close: 'M4 4l8 8M12 4l-8 8',
  pin: 'M6 2.5h4l-.5 4 2 2.5H4.5l2-2.5L6 2.5ZM8 9v4.5',
  star: 'M8 2l1.8 3.7 4 .6-2.9 2.8.7 4L8 11.2 4.4 13.1l.7-4L2.2 6.3l4-.6L8 2Z',
  search: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM10.5 10.5 14 14',
  sidebar: 'M3 3h10a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM6 3v10',
  split: 'M3 3h10a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM8 3v10',
  archive: 'M2.5 3.5h11v2.5h-11ZM3.5 6v6.5a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V6M6.5 8.5h3',
  more: 'M4 8h.01M8 8h.01M12 8h.01',
  chevron: 'M6 4l4 4-4 4',
  folder: 'M2 4.5A1 1 0 0 1 3 3.5h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4.5Z',
  unknown: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2ZM6.5 6.3A1.6 1.6 0 1 1 8 8.2V9M8 11.2h.01',
} as const;

export type IconName = keyof typeof PATHS;

/** True when the shell draws a real icon for this name (anything else falls back to a "?"). */
export const hasIcon = (name: string): boolean => name in PATHS && name !== 'unknown';

export function Icon({
  name,
  size = 16,
  ...rest
}: { name: string; size?: number } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  const d = PATHS[name as IconName] ?? PATHS.unknown;
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d={d} />
    </svg>
  );
}

/** The product mark: a mosaic of tiles with one piece offset. Flat, single colour. */
export function Mark({ size = 18 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false">
      <rect x="3" y="3" width="11" height="11" rx="2.5" fill="currentColor" />
      <rect x="18" y="3" width="11" height="11" rx="2.5" fill="currentColor" opacity="0.55" />
      <rect x="3" y="18" width="11" height="11" rx="2.5" fill="currentColor" opacity="0.55" />
      <rect x="19.5" y="19.5" width="11" height="11" rx="2.5" fill="currentColor" />
    </svg>
  );
}
