import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';

const development = join(import.meta.dirname, '../PointLens-Dev');
const content = readFileSync(join(development, 'content.js'), 'utf8');
const { id }: { id: string } = JSON.parse(readFileSync(join(development, 'build.json'), 'utf8'));
const transition = id + ':' + 'a'.repeat(64);

async function results(script = content) {
  const { window, document } = parseHTML(`<html><body><table><tr>
    <td data-col-id="date">Jan 7, 2027</td>
    <td data-col-id="source">Atmos</td>
    <td data-col-id="departs"><span data-slot="airport-code-badge">LGA</span></td>
    <td data-col-id="arrives"><span data-slot="airport-code-badge">CAE</span></td>
    <td data-col-id="economy"><button><div data-slot="cabin-price-badge">
    <span>Direct</span><span>4.5k</span></div></button></td>
  </tr></table></body></html>`);
  const state = { focused: true, checks: 0, reloads: 0, changed: false };
  document.hasFocus = () => state.focused;
  const timers = new Map<number, () => void>();
  const location = {
    href: 'https://seats.aero/search',
    reload() {
      state.reloads++;
    },
  };
  let poll: (() => Promise<void>) | undefined;
  type Change = (data: unknown, area: string) => void;
  let signal: Change = () => assert.fail('Missing storage listener');
  const runtime = {
    id: 'extension',
    async sendMessage(value: unknown) {
      assert.deepEqual(structuredClone(value), { type: 'checkBuild', id });
      state.checks++;
      return { reloading: state.changed };
    },
  };
  runInNewContext(script, {
    window,
    document,
    location,
    AbortController,
    MutationObserver: window.MutationObserver,
    chrome: {
      runtime,
      storage: {
        onChanged: {
          addListener(fn: Change) {
            signal = fn;
          },
        },
      },
    },
    setTimeout(fn: () => void, ms: number) {
      timers.set(ms, fn);
      return ms;
    },
    clearTimeout(ms: number) {
      timers.delete(ms);
    },
    setInterval(fn: () => Promise<void>, ms: number) {
      if (ms === 4000) poll = fn;
    },
  });
  await settle();
  assert.ok(document.querySelector('.pl-rate'));
  return {
    state,
    document,
    location,
    runtime,
    polling: !!poll,
    tick() {
      assert.ok(poll, 'Missing polling timer');
      return poll();
    },
    notify(value = transition) {
      signal({ pointLensReload: { newValue: value } }, 'local');
    },
    focus() {
      state.focused = true;
      window.dispatchEvent(new window.Event('focus'));
    },
    resume() {
      const fire = timers.get(1200);
      timers.delete(1200);
      fire?.();
    },
    async scan() {
      await settle();
      const fire = timers.get(100);
      assert.ok(fire, 'Expected a scan after a table mutation');
      timers.delete(100);
      fire();
    },
  };
}

test('the public content script neither polls for builds nor reloads on development signals', async () => {
  const ui = await results(
    readFileSync(join(import.meta.dirname, '../PointLens-Auto/content.js'), 'utf8'),
  );
  assert.equal(ui.polling, false);
  ui.notify();
  ui.resume();
  ui.focus();
  assert.equal(ui.state.checks, 0);
  assert.equal(ui.state.reloads, 0);
});

test('a completed change refreshes results once and defers background tabs until focus', async () => {
  const first = await results();
  const second = await results();
  second.state.focused = false;
  await first.tick();
  await second.tick();
  assert.equal(first.state.checks, 1);
  assert.equal(second.state.checks, 0);
  first.resume();
  assert.equal(first.state.reloads, 0);
  first.state.changed = true;
  await first.tick();
  first.notify();
  second.notify();
  // From this point the old runtime is unavailable.
  first.runtime.id = second.runtime.id = '';
  first.resume();
  second.resume();
  assert.equal(first.state.reloads, 1);
  assert.equal(second.state.reloads, 0);
  second.focus();
  second.focus();
  assert.equal(second.state.reloads, 1);
  await first.tick();
  assert.equal(first.state.checks, 2);
});

test('ignore unrelated versions and avoid a refresh while editing or after navigation', async () => {
  const ui = await results();
  ui.notify('unrelated');
  ui.resume();
  assert.equal(ui.state.reloads, 0);
  const editor = ui.document.createElement('input');
  Object.defineProperty(ui.document, 'activeElement', { value: editor, configurable: true });
  await ui.tick();
  assert.equal(ui.state.checks, 0);
  Object.defineProperty(ui.document, 'activeElement', { value: null });
  const modal = ui.document.createElement('dialog');
  modal.setAttribute('open', '');
  ui.document.body.append(modal);
  await ui.tick();
  assert.equal(ui.state.checks, 0);
  modal.remove();
  ui.notify();
  ui.location.href = 'https://seats.aero/account';
  ui.resume();
  await ui.tick();
  ui.focus();
  assert.equal(ui.state.reloads, 0);
  ui.location.href = 'https://seats.aero/search';
  await ui.tick();
  ui.focus();
  assert.equal(ui.state.reloads, 1);
});

test('refresh once after results return from a redraw and an editor closes', async () => {
  const ui = await results();
  const row = ui.document.querySelector('tr');
  const table = ui.document.querySelector('table');
  assert.ok(row && table);
  ui.notify();
  ui.runtime.id = '';
  row.remove();
  await ui.scan();
  ui.resume();
  await ui.tick();
  assert.equal(ui.state.reloads, 0);

  const editor = ui.document.createElement('textarea');
  Object.defineProperty(ui.document, 'activeElement', { value: editor, configurable: true });
  table.append(row);
  await ui.scan();
  assert.ok(ui.document.querySelector('.pl-rate'));
  await ui.tick();
  ui.focus();
  assert.equal(ui.state.reloads, 0);
  Object.defineProperty(ui.document, 'activeElement', { value: null });
  await ui.tick();
  await ui.tick();
  ui.focus();
  assert.equal(ui.state.reloads, 1);
  assert.equal(ui.state.checks, 0);
});

test('a navigation during the build check keeps the original results URL', async () => {
  const ui = await results();
  ui.state.changed = true;
  const inFlight = ui.tick();
  ui.location.href = 'https://seats.aero/account';
  ui.notify();
  await inFlight;
  ui.resume();
  assert.equal(ui.state.reloads, 0);
  ui.location.href = 'https://seats.aero/search';
  ui.focus();
  assert.equal(ui.state.reloads, 1);
});
