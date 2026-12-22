import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { read, setup, popup as sender } from './harness.ts';
type Changes = Record<string, { newValue: unknown }>;

async function popup(s = setup(), version = '2.0.0') {
  const { document } = parseHTML(read('popup.html'));
  const messages: unknown[] = [];
  const failure = { read: false, send: false };
  let changed: (data: Changes, area: string) => void = () => assert.fail('no change listener');
  const chrome = {
    storage: {
      local: {
        async get(k: string) {
          if (failure.read) throw Error('read failure');
          return { [k]: s.local[k] };
        },
      },
      onChanged: {
        addListener(fn: typeof changed) {
          changed = fn;
        },
      },
    },
    runtime: {
      getManifest: () => ({ version }),
      async sendMessage(m: unknown) {
        messages.push(structuredClone(m));
        if (failure.send) throw Error('service worker unavailable');
        return s.call(m, sender);
      },
    },
  };
  runInNewContext(read('popup.js'), { chrome, document, setTimeout: () => 1, clearTimeout() {} });
  const status = () => document.getElementById('status')?.textContent;
  const clear = document.querySelector<HTMLButtonElement>('#clear')!;
  await settle();
  return { document, status, clear, changed, failure, messages, s };
}
test('toolbar shows the running version without update prompts or remote code', async () => {
  const ui = await popup(setup(), '1.5.0');
  assert.equal(ui.document.querySelector('#version')?.textContent, 'v1.5.0');
  assert.equal(ui.document.querySelector('#update,#apply,button:not(#clear)'), null);
  assert.doesNotMatch(read('popup.js'), /build\.json|checkBuild|runtime\.reload|\bfetch\(/);
  assert.deepEqual(ui.messages, []);
});
test('the toolbar has one action, even when an older installation had every switch off', async () => {
  const s = setup();
  s.local.preferences = { automatic: false, background: false, verify: false };
  const { document, messages } = await popup(s);
  assert.equal(document.querySelector('input,select,[role=switch],details'), null);
  assert.equal(document.querySelectorAll('button').length, 1);
  assert.equal(document.querySelector('button')?.textContent, 'Clear prices');
  assert.match(document.getElementById('hint')!.textContent!, /in the background/);
  assert.doesNotMatch(
    document.body.textContent!,
    /Automatic estimates|Keep checking|price on click/,
  );
  assert.deepEqual(messages, []);
});

test('clear only drops the quote cache, leaving the pause visible', async () => {
  const s = setup();
  await s.quote();
  s.local.searchPause = { until: Date.now() + 300000, reason: 'rate' };
  const ui = await popup(s);
  const notice = ui.document.querySelector<HTMLElement>('#notice')!;
  assert.equal(notice.hidden, false);
  assert.match(notice.textContent!, /limited.*resume at/);
  ui.clear.click();
  await settle();
  assert.equal(ui.status(), 'Cleared');
  assert.equal(Object.keys(s.session).filter((k) => k.startsWith('price:')).length, 0);
  assert.equal(notice.hidden, false);
  ui.changed({ searchPause: { newValue: null } }, 'local');
  assert.equal(notice.hidden, true);
});
test('popup re-enables clear after a connection failure', async () => {
  const ui = await popup();
  ui.failure.send = true;
  ui.clear.click();
  await settle();
  assert.equal(ui.status(), 'Unable to clear');
  assert.equal(ui.clear.disabled, false);
});
test('the compact guide explains estimates, missing fees and airline checks', async () => {
  const { document } = await popup();
  const guide = document.querySelector('.legend')!.textContent!;
  assert.match(guide, /≈.*Estimate/);
  assert.match(guide, /\*.*Before fees/);
  const hint = document.getElementById('hint')!.textContent!.replace(/\s+/g, ' ');
  assert.match(hint, /expire after 10 minutes/i);
  assert.match(hint, /click.*airline price.*Google Flights/i);
});

test('public popup never exposes a manual development refresh', async () => {
  const ui = await popup();
  assert.equal(ui.document.querySelector('#reload-dev'), null);
  assert.doesNotMatch(read('popup.js'), /Reload Dev|manual:|pointLensReload|\.reload\(/);
});
