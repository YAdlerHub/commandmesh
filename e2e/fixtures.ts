import { expect, test as base } from '@playwright/test';

/**
 * Zero-error budget (AGENTS.md: "check console/network logs for zero errors"). Every test fails if
 * the page logs a console error, throws, or any request fails or returns >= 400 — unless the test
 * explicitly allows a specific, expected failure via `budget.allow(...)`.
 */
export interface ErrorBudget {
  /** Declare an expected failure (matched against the recorded message/URL). */
  allow(pattern: RegExp): void;
  readonly recorded: readonly string[];
}

export const test = base.extend<{ budget: ErrorBudget }>({
  budget: [
    async ({ page }, use) => {
      const recorded: string[] = [];
      const allowed: RegExp[] = [];
      // A compact timeline of what the page did, printed only when the budget is blown. CI logs
      // are not always readable, so a flaky network failure has to explain itself in its message.
      const started = Date.now();
      const timeline: string[] = [];
      const note = (line: string): void => void timeline.push(`+${Date.now() - started}ms ${line}`);
      const path = (url: string): string => {
        try {
          const u = new URL(url);
          return u.pathname + u.search.replace(/token=[^&]+/, 'token=…');
        } catch {
          return url;
        }
      };
      // Stress option, off by default: E2E_SLOW_SAVE=700 delays every workspace save by 700 ms, which
      // is how a slow CI runner behaves. A test that reads the daemon's layout or reloads right after
      // a click (instead of waiting with `saved(page)` or `expect.poll`) fails under it.
      if (process.env['E2E_SLOW_SAVE']) {
        await page.route('**/api/v1/workspace/commands', async (route) => {
          await new Promise((r) => setTimeout(r, Number(process.env['E2E_SLOW_SAVE'])));
          await route.continue();
        });
      }
      page.on('request', (r) => note(`-> ${r.method()} ${path(r.url())}`));
      page.on('response', (r) => note(`<- ${r.status()} ${r.request().method()} ${path(r.url())}`));
      page.on('requestfinished', (r) => note(`ok ${r.method()} ${path(r.url())}`));
      page.on('requestfailed', (r) =>
        note(`FAILED ${r.method()} ${path(r.url())} ${r.failure()?.errorText ?? ''}`),
      );
      page.on('framenavigated', (f) => {
        if (f === page.mainFrame()) note(`navigated ${path(f.url())}`);
      });
      page.on('websocket', (ws) => {
        note(`ws open ${path(ws.url())}`);
        ws.on('close', () => note(`ws close ${path(ws.url())}`));
      });
      page.on('close', () => note('page closed'));
      page.on('console', (msg) => {
        if (msg.type() === 'error')
          recorded.push(`console.error: ${msg.text()} @ ${msg.location().url}`);
      });
      page.on('pageerror', (err) => recorded.push(`pageerror: ${err.message}`));
      page.on('requestfailed', (req) => {
        // The page cancels two kinds of request on purpose, and the browser reports each as
        // aborted: the event stream of a conversation or agent session it is leaving, and a model
        // list nobody is waiting for any more (the provider was changed). Neither is a failure of
        // page or daemon.
        const closedStream =
          req.failure()?.errorText === 'net::ERR_ABORTED' &&
          /\/api\/v1\/(hub\/(sessions\/[0-9a-f-]{36}\/events\?|providers\/[a-z]+\/models$)|agent\/sessions\/[0-9a-f-]{36}\/events\?)/.test(
            req.url(),
          );
        if (closedStream) return;
        recorded.push(
          `requestfailed: ${req.method()} ${req.url()} ${req.failure()?.errorText ?? ''}`,
        );
      });
      page.on('response', (res) => {
        if (res.status() >= 400)
          recorded.push(`http ${res.status()}: ${res.request().method()} ${res.url()}`);
      });

      await use({ allow: (p) => void allowed.push(p), recorded });

      const unexpected = recorded.filter((line) => !allowed.some((p) => p.test(line)));
      const detail = unexpected.length
        ? `\n--- page timeline (last 40) ---\n${timeline.slice(-40).join('\n')}`
        : '';
      expect(unexpected, `unexpected browser errors:\n${unexpected.join('\n')}${detail}`).toEqual(
        [],
      );
    },
    { auto: true },
  ],
});

export { expect };
