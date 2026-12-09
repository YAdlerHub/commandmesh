import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDaemon } from '../scripts/proof/lib/daemon.ts';
import { expect, test } from './fixtures.ts';

test('production UI uses real chat, persists notes, and approves a workflow', async ({ page }) => {
  const path = mkdtempSync(join(tmpdir(), 'aether-e2e-'));
  const daemon = createDaemon({
    port: 4401,
    env: {
      AETHEROS_CONTROL: 'active',
      AETHEROS_DATA_DIR: path,
      AETHEROS_WORKSPACE_DIR: join(path, 'workspace'),
    },
  });
  const by = (testId: string) => page.getByTestId(testId);
  try {
    await daemon.start();
    await page.goto(daemon.baseURL);
    await by('nav-hub').click();
    await by('input-prompt').fill('Show approval status');
    await by('button-send').click();
    await expect(by('message-assistant').last()).toContainText('awaiting approval');
    await by('nav-memory').click();
    await by('input-note-title').fill('CI working note');
    await by('input-note-body').fill('A unique chromium-lighthouse checklist.');
    await by('button-capture').click();
    await expect(by('note-list')).toContainText('CI working note');
    await page.reload();
    await by('input-note-search').fill('lighthouse');
    await expect(by('note-list')).toContainText('CI working note');
    await by('nav-workflows').click();
    await by('input-workflow-name').fill('CI review');
    await by('button-add-approval').click();
    await by('button-run-workflow').click();
    await by('button-run-approve').click();
    await expect(by('run-bar')).toContainText('1 of 1 steps done');
    await by('nav-tasks').click();
    await expect(by('column-done')).toContainText('CI review');
  } finally {
    await page.goto('about:blank').catch(() => undefined);
    await daemon.stop();
    rmSync(path, { recursive: true, force: true });
  }
});
