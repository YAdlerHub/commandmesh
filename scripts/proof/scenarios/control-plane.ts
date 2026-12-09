import { X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { request } from 'node:https';
import { connect } from 'node:tls';
import { expect, type Locator, type Page } from '@playwright/test';
import type { Scenario } from '../types.ts';

async function joinSyntheticPhone(url: string, fingerprint: string, code: string): Promise<void> {
  const target = new URL(url);
  if (target.hostname !== '127.0.0.1') throw Error('Proof enrollment is loopback-only.');
  const socket = connect({
    host: target.hostname,
    port: Number(target.port),
    rejectUnauthorized: false,
  });
  await once(socket, 'secureConnect');
  const leaf = new X509Certificate(socket.getPeerCertificate().raw);
  socket.destroy();
  expect(leaf.fingerprint256.replaceAll(':', '').toLowerCase()).toBe(
    fingerprint.replace(/[^\da-f]/gi, '').toLowerCase(),
  );
  await new Promise<void>((ok, fail) => {
    const req = request(
      new URL('/api/v1/mobile/pair', url),
      {
        method: 'POST',
        ca: leaf.toString(),
        headers: { 'content-type': 'application/json' },
      },
      (res) => {
        res.resume();
        res.once('end', () =>
          res.statusCode === 200 ? ok() : fail(Error('Proof pairing rejected: ' + res.statusCode)),
        );
      },
    );
    req.once('error', fail);
    req.setTimeout(5000, () => req.destroy(new Error('Proof pairing timed out.')));
    req.end(JSON.stringify({ code, deviceName: 'Proof phone (test client)' }));
  });
}

async function linkSteps(page: Page, from: Locator, to: Locator) {
  const a = await from.locator('.react-flow__handle.source').boundingBox();
  const b = await to.locator('.react-flow__handle.target').boundingBox();
  if (!a || !b) throw Error('Cannot see workflow connectors.');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2, { steps: 18 });
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 36 });
  await page.mouse.up();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
}

const scenario: Scenario = {
  slug: 'control-plane',
  title: 'AetherOS control plane: chat, approval, memory, pairing and local tools',
  daemonEnv: {
    AETHEROS_MESH_HOST: '127.0.0.1',
    AETHEROS_MESH_ADVERTISE_HOST: '127.0.0.1',
    AETHEROS_MESH_PORT: '0',
  },
  allowedErrors: [/requestfailed: GET .*\/api\/v1\/(?:providers|runtime\/config|notes)/],
  async run(ctx) {
    const { page, baseURL, click, type, caption, shot, key } = ctx;
    const id = (value: string) => page.getByTestId(value);
    await page.goto(baseURL);
    await expect(id('nav-hub')).toHaveAttribute('href', '/hub');
    await expect(id('daemon-status')).toContainText('Daemon online');
    ctx.start();
    await caption('Start from the live control plane. No accounts or external services required.');
    await shot('01-overview');

    await click(id('nav-hub'));
    await caption('Use the built-in helper to check the workspace, without a model key.');
    await type(id('input-prompt'), 'Which tasks are waiting?');
    await click(id('button-send'));
    await expect(id('message-assistant').last()).toContainText('task records');
    await shot('02-hub');

    await click(id('nav-workflows'));
    await caption('Connect a human approval gate to a real inventory step on the canvas.');
    await type(id('input-workflow-name'), '');
    await key('Control+a');
    await page.keyboard.type('Review hardware');
    await click(id('button-add-approval'));
    await click(id('button-add-inventory'));
    await linkSteps(page, id('flow-node').nth(0), id('flow-node').nth(1));
    await click(id('button-run-workflow'));
    await expect(id('button-run-approve')).toBeVisible();
    await shot('03-approval-gate');
    await caption('Approve the waiting step and see the two real steps finish.');
    await click(id('button-run-approve'));
    await expect(id('run-bar')).toContainText('2 of 2 steps done');
    await click(id('nav-tasks'));
    await expect(id('column-done')).toContainText('Review hardware');
    await shot('04-operations');

    await click(id('nav-memory'));
    await caption('Capture Markdown with a source and find it with the local search index.');
    await type(id('input-note-title'), 'Hardware review');
    await type(id('input-note-body'), '## Review\nCobalt checklist complete.');
    await id('input-note-source').fill('https://example.com/checklist');
    await click(id('button-capture'));
    await type(id('input-note-search'), 'Cobalt');
    await expect(id('note-list')).toContainText('Hardware review');
    await click(page.getByRole('button', { name: /Hardware review/ }).first());
    await expect(id('note-detail')).toContainText('Cobalt checklist');
    await shot('05-memory');

    await click(id('nav-mesh'));
    await caption('Generate an expiring test pairing QR. A pinned TLS test client uses it once.');
    await click(id('button-generate-pairing'));
    await expect(id('pairing-qr')).toBeVisible();
    await joinSyntheticPhone(
      (await id('pairing-url').innerText()).trim(),
      (await id('pairing-fingerprint').innerText()).trim(),
      (await id('pairing-code').innerText()).trim(),
    );
    await expect(id('device-list')).toContainText('Proof phone (test client)');
    await shot('06-mesh');
    await caption('Revoke the synthetic device from the same panel.');
    const device = id('device-list').locator('button[data-testid^="button-revoke-"]').first();
    await click(device);
    await click(page.locator('button[data-testid^="button-confirm-revoke-"]').first());
    await expect(page.getByText('Proof phone (test client)')).toHaveCount(0);

    await click(id('nav-utilities'));
    await click(id('tab-scanner'));
    await caption(
      'Check a synthetic secret locally. Results are masked and never sent to the server.',
    );
    await type(id('input-scan-text'), 'api_key = "sk-TEST_0a1b2c3d4e5f6g7h8i9j0k"');
    await expect(id('scan-summary')).toBeVisible();
    await shot('07-secret-scanner');
  },
};

export default scenario;
