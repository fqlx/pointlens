import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';

const load = (name: string) =>
  readFileSync(join(import.meta.dirname, '../PointLens-Auto', name), 'utf8');

async function popup(initialMode: unknown, fail = false) {
  const { window, document } = parseHTML(load('popup.html'));
  const saves: unknown[] = [];
  const messages: unknown[] = [];
  const chrome = {
    storage: {
      local: {
        async get() {
          return { mode: initialMode };
        },
        async set(options: unknown) {
          if (fail) throw Error('Storage unavailable');
          saves.push(structuredClone(options));
        },
      },
    },
    runtime: {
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
    HTMLInputElement: window.HTMLInputElement,
  });
  await settle();
  const input = (value: string) => {
    const element = document.querySelector<HTMLInputElement>('input[value="' + value + '"]');
    assert.ok(element);
    return element;
  };
  const clear = document.querySelector<HTMLButtonElement>('#clear');
  assert.ok(clear);
  return {
    saves,
    messages,
    input,
    clear,
    status: () => document.querySelector('#status')?.textContent,
    async change(value: string) {
      const field = input(value);
      field.checked = true;
      field.dispatchEvent(new window.Event('change', { bubbles: true }));
      await settle();
    },
  };
}

test('popup saves the selected mode and clears prices only on request', async () => {
  const ui = await popup('visible');
  assert.equal(ui.input('visible').checked, true);
  assert.equal(ui.messages.length, 0);
  await ui.change('hover');
  assert.deepEqual(ui.saves, [{ mode: 'hover' }]);
  assert.equal(ui.status(), 'Saved');
  ui.clear.click();
  await settle();
  assert.deepEqual(ui.messages, [{ type: 'clear' }]);
  assert.equal(ui.status(), 'Cleared');
  assert.equal(ui.clear.disabled, false);
});

test('popup restores click mode after invalid settings and recovers from a disconnected worker', async () => {
  const ui = await popup('invalid', true);
  assert.equal(ui.input('click').checked, true);
  await ui.change('visible');
  assert.equal(ui.status(), 'Unable to save');
  assert.equal(ui.input('click').checked, true);
  assert.equal(ui.input('visible').checked, false);
  ui.clear.click();
  await settle();
  assert.equal(ui.status(), 'Unable to clear');
  assert.equal(ui.clear.disabled, false);
});
