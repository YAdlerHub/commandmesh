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
      page.on('console', (msg) => {
        if (msg.type() === 'error')
          recorded.push(`console.error: ${msg.text()} @ ${msg.location().url}`);
      });
      page.on('pageerror', (err) => recorded.push(`pageerror: ${err.message}`));
      page.on('requestfailed', (req) =>
        recorded.push(
          `requestfailed: ${req.method()} ${req.url()} ${req.failure()?.errorText ?? ''}`,
        ),
      );
      page.on('response', (res) => {
        if (res.status() >= 400)
          recorded.push(`http ${res.status()}: ${res.request().method()} ${res.url()}`);
      });

      await use({ allow: (p) => void allowed.push(p), recorded });

      const unexpected = recorded.filter((line) => !allowed.some((p) => p.test(line)));
      expect(unexpected, `unexpected browser errors:\n${unexpected.join('\n')}`).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
