/**
 * What closing the main window means. With a tray on Windows or macOS the app keeps running there
 * (the shortcut, the daemon and the agent stay up, and the tray icon brings the window back).
 * Without a tray, or on Linux where tray support varies by desktop, there is nothing to come back
 * from, so closing the window quits instead of leaving an invisible process running.
 */
export function keepsRunningWhenMainWindowCloses(
  platform: NodeJS.Platform,
  hasTray: boolean,
): boolean {
  return hasTray && (platform === 'win32' || platform === 'darwin');
}
