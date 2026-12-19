import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';

const load = (name: string) =>
  readFileSync(join(import.meta.dirname, '../PointLens-Auto', name), 'utf8');

const bundled: { version: string } = JSON.parse(load('manifest.json'));
const stamp: { id: string } = JSON.parse(load('build.json'));
async function popup({ version = bundled.version, store = false, fail = false } = {}) {
  const { window, document } = parseHTML(load('popup.html'));
  let localAccesses = 0;
  const messages: unknown[] = [];
  const update = { id: stamp.id, reloads: 0, session: {} as Record<string, unknown> };
  const chrome = {
    storage: {
      session: { get: async () => update.session },
      get local() {
        localAccesses++;
        throw Error('The popup should not access stored preferences');
      },
    },
    runtime: {
      getManifest: () => ({ version, update_url: store ? 'https://example.org' : undefined }),
      getURL: (file: string) => 'chrome-extension://extension/' + file,
      reload() {
        update.reloads++;
      },
      async sendMessage(payload: unknown) {
        messages.push(structuredClone(payload));
        if (fail) throw Error('Worker unavailable');
        return { ok: true };
      },
    },
  };
  runInNewContext(load('popup.js'), {
    chrome,
    document,
    AbortSignal,
    async fetch(url: string, options: RequestInit) {
      assert.equal(url, 'chrome-extension://extension/build.json');
      assert.equal(options.redirect, 'error');
      return { ok: true, json: async () => ({ id: update.id }) };
    },
  });
  await settle();
  const clear = document.querySelector<HTMLButtonElement>('#clear');
  assert.ok(clear);
  const panel = document.querySelector<HTMLElement>('#update');
  const apply = document.querySelector<HTMLButtonElement>('#apply');
  assert.ok(panel && apply);
  return {
    panel,
    update,
    apply,
    async pressApply() {
      const event = new window.Event('click');
      Object.defineProperty(event, 'isTrusted', { value: true });
      apply.dispatchEvent(event);
      await settle();
    },
    document,
    localAccesses: () => localAccesses,
    messages,
    clear,
    version: document.querySelector('#version')?.textContent,
    status: () => document.querySelector('#status')?.textContent,
  };
}

test('popup shows the version loaded by Chrome even when an older build is active', async () => {
  assert.equal((await popup({ version: '1.5.0' })).version, 'v1.5.0');
  assert.equal((await popup()).version, 'v' + bundled.version);
});

test('popup shows automatic pricing without mode controls or stored preferences', async () => {
  const ui = await popup();
  assert.equal(ui.document.querySelector('form,input,select,[role="radio"]'), null);
  assert.match(ui.document.querySelector('.hint')?.textContent ?? '', /automatically/);
  assert.equal(ui.messages.length, 0);
  assert.equal(ui.localAccesses(), 0);
  ui.clear.click();
  await settle();
  assert.deepEqual(ui.messages, [{ type: 'clear' }]);
  assert.equal(ui.status(), 'Cleared');
  assert.equal(ui.clear.disabled, false);
  assert.equal(ui.localAccesses(), 0);
});

test('popup re-enables clear prices when the worker is disconnected', async () => {
  const ui = await popup({ fail: true });
  ui.clear.click();
  await settle();
  assert.equal(ui.status(), 'Unable to clear');
  assert.equal(ui.clear.disabled, false);
});

test('offer the pending local release only on an older unpacked version', async () => {
  const stale = await popup({ version: '1.5.0' });
  assert.equal(stale.panel.hidden, false);
  assert.ok(stale.panel.textContent?.includes(bundled.version));
  assert.equal(stale.update.reloads, 0);
  stale.apply.click();
  await settle();
  assert.equal(stale.update.reloads, 0);
  await stale.pressApply();
  await stale.pressApply();
  assert.equal(stale.update.reloads, 1);
  assert.equal(stale.localAccesses(), 0);
  assert.equal((await popup()).panel.hidden, true);
  assert.equal((await popup({ version: '1.10.0' })).panel.hidden, true);
  assert.equal((await popup({ version: '1.5.0', store: true })).panel.hidden, true);
});

test('incomplete local updates, active fares and verification pauses prevent a restart', async () => {
  const ui = await popup({ version: '1.5.0' });
  ui.update.session = { job: { until: Date.now() + 20000 } };
  await ui.pressApply();
  assert.equal(ui.update.reloads, 0);
  assert.equal(ui.apply.disabled, false);
  ui.update.session = { pause: Date.now() + 10000 };
  await ui.pressApply();
  assert.equal(ui.update.reloads, 0);
  assert.equal(ui.apply.disabled, false);
  ui.update.session = {};
  ui.update.id = 'a'.repeat(64);
  await ui.pressApply();
  assert.equal(ui.update.reloads, 0);
  assert.match(ui.panel.textContent ?? '', /Files changed/);
});

test('the popup keeps fare and fee guidance visible and puts background details in a disclosure', async () => {
  const { document } = await popup();
  const guide = document.querySelector('ul')?.textContent ?? '';
  assert.match(guide, /Hover.*value/);
  assert.match(guide, /Google Flights/);
  assert.match(guide, /USD/);
  assert.match(guide, /before fees/);
  const details = document.querySelector('details');
  assert.ok(details && !details.hasAttribute('open'));
  assert.equal(details.querySelector('summary')?.textContent, 'About fare checks');
  assert.equal(
    details.querySelector('a')?.getAttribute('href'),
    'https://policies.google.com/terms?hl=en-US',
  );
});
