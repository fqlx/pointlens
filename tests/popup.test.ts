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
async function popup({ version = bundled.version, fail = false } = {}) {
  const { document } = parseHTML(load('popup.html'));
  let localAccesses = 0;
  const messages: unknown[] = [];
  const chrome = {
    get storage() {
      localAccesses++;
      throw Error('The popup should not access stored preferences');
    },
    runtime: {
      getManifest: () => ({ version }),
      async sendMessage(payload: unknown) {
        messages.push(structuredClone(payload));
        if (fail) throw Error('Worker unavailable');
        return { ok: true };
      },
    },
  };
  runInNewContext(load('popup.js'), { chrome, document });
  await settle();
  const clear = document.querySelector<HTMLButtonElement>('#clear');
  assert.ok(clear);
  return {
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

test('an older running version never triggers an update prompt or a build check', async () => {
  const ui = await popup({ version: '1.5.0' });
  assert.equal(ui.document.querySelector('#update, #apply, button:not(#clear)'), null);
  assert.doesNotMatch(ui.document.body.textContent ?? '', /update|reload/i);
  assert.deepEqual(ui.messages, []);
  assert.equal(ui.localAccesses(), 0);
  assert.doesNotMatch(load('popup.js'), /build\.json|checkBuild|runtime\.reload|fetch\(/);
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
