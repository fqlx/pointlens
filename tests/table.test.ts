import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';
import type { Query, Trigger } from '../src/types.ts';

type Lookup = { type: 'lookup'; trigger: Trigger; q: Query };
const bundle = readFileSync(join(import.meta.dirname, '../PointLens-Auto/content.js'), 'utf8');

type Message = Lookup | { type: 'openComparison'; q: Query; expires: number };
function mustFind(root: ParentNode, selector: string): HTMLElement {
  const node = root.querySelector<HTMLElement>(selector);
  assert.ok(node, 'Missing fixture element ' + selector);
  return node;
}
const award = (day: number) => `<tr>
  <td data-col-id="date">Feb ${day}, 2027</td>
  <td data-col-id="source">American</td>
  <td data-col-id="departs"><span data-slot="airport-code-badge">LGA</span></td>
  <td data-col-id="arrives"><span data-slot="airport-code-badge">MIA</span></td>
  <td data-col-id="economy"><button><div data-slot="cabin-price-badge">
    <span>Direct</span><span>11.5k</span></div></button></td>
  <td data-col-id="business">Not Available</td>
</tr>`;

async function setup(
  requestAnimationFrame?: (callback: FrameRequestCallback) => number,
  cancelAnimationFrame?: (id: number) => void,
) {
  const { window, document } = parseHTML(
    '<html><body><table><tbody></tbody></table></body></html>',
  );
  const body = document.querySelector('tbody');
  assert.ok(body);
  body.innerHTML = award(11) + award(10);
  document.hasFocus = () => true;
  const rates = () => [...body.querySelectorAll('.pl-rate')].map((el) => el.textContent ?? '');
  function fire(
    node: HTMLElement,
    type: string,
    props: Partial<Pick<KeyboardEvent, 'key' | 'shiftKey' | 'repeat'>> = {},
  ) {
    const event = new window.Event(type, {
      bubbles: ['click', 'keydown'].includes(type),
      cancelable: true,
    });
    Object.assign(event, props);
    Object.defineProperty(event, 'isTrusted', { value: true });
    node.dispatchEvent(event);
    return event;
  }

  const messages: Message[] = [];
  const expires = Date.now() + 900000;
  const chrome = {
    runtime: {
      async sendMessage(msg: Message | { type: 'cached'; queries: Query[] }) {
        if (msg.type === 'cached') return { quotes: {} };
        messages.push(structuredClone(msg));
        if (msg.type === 'openComparison') return { ok: true };
        const offer = {
          cash: 132,
          seller: 'American',
          fare: 'Basic Economy',
          time: '7:52 AM',
          stops: 0,
        };
        return { offer, expires };
      },
    },
    storage: { onChanged: { addListener() {} } },
  };
  const context = vm.createContext({
    window,
    document,
    chrome,
    console,
    AbortController,
    URL,
    innerWidth: 1250,
    innerHeight: 800,
    MutationObserver: window.MutationObserver,
    requestAnimationFrame,
    cancelAnimationFrame,
    setTimeout,
    clearTimeout,
    setInterval() {},
  });
  vm.runInContext(bundle, context, { filename: 'content.js' });

  await pause(20);
  return { document, body, rates, fire, messages, expires };
}

test('resorting cached rows restores prices and dots in one frame without dispatching a new lookup', async () => {
  const frames: FrameRequestCallback[] = [];
  const { body, rates, messages, fire, document } = await setup((fn) => frames.push(fn));
  fire(mustFind(body, '.pl-rate'), 'click');
  await pause(10);
  assert.deepEqual(rates(), ['1.15¢/pt*', '…']);
  const head = document.createElement('thead');
  head.innerHTML = '<tr><th>Economy</th></tr>';
  body.before(head);
  mustFind(head, 'th').setAttribute('aria-sort', 'ascending');
  body.innerHTML = award(10) + award(11);
  await Promise.resolve();
  mustFind(head, 'th').setAttribute('aria-sort', 'descending');
  await Promise.resolve();
  assert.equal(frames.length, 1);
  frames.shift()?.(16);
  assert.deepEqual(rates(), ['…', '1.15¢/pt*']);
  await Promise.resolve();
  assert.equal(frames.length, 0, 'our own badges must not schedule another frame');
  assert.equal(messages.length, 1);
});

test('switching tabs picks up a pending redraw even when Chrome stops delivering frames', async () => {
  const frames = new Set<number>();
  const { body, document, rates } = await setup(
    () => {
      frames.add(1);
      return 1;
    },
    (id) => frames.delete(id),
  );
  body.innerHTML = award(12).replace('data-col-id="date"', '');
  mustFind(body, 'td').setAttribute('data-col-id', 'date');
  await Promise.resolve();
  assert.equal(frames.size, 1);
  assert.deepEqual(rates(), []);
  Object.assign(document, { hidden: true });
  document.hasFocus = () => false;
  assert.ok(document.defaultView);
  document.dispatchEvent(new document.defaultView.Event('visibilitychange'));
  assert.equal(frames.size, 0);
  assert.deepEqual(rates(), ['…']);
});

async function showTooltip(host: HTMLElement) {
  const tip = host.ownerDocument.createElement('div');
  tip.setAttribute('data-reka-popper-content-wrapper', '');
  tip.innerHTML =
    '<div><span class="simple-tooltip__row"><span>11,500 pts</span><span>+ $5.60 USD</span></span></div>';
  host.append(tip);
  await pause(180);
  return tip;
}

test('redraw and hover do not force lookups, a trusted click checks the current row and applies its live fee', async () => {
  const { body, rates, fire, messages } = await setup();
  assert.deepEqual(rates(), ['…', '…']);
  assert.equal(body.querySelectorAll('.pl-rate[data-status="queued"]').length, 2);
  assert.equal(body.querySelector('[data-col-id="business"] .pl-rate'), null);
  body.innerHTML = award(10) + award(11);
  await pause(180);
  const chip = mustFind(body, '.pl-rate');
  chip.click(); // Untrusted page event.
  await pause(10);
  assert.equal(messages.length, 0);
  fire(chip, 'click');
  await pause(20);
  assert.equal(messages.length, 1);
  const first = messages[0];
  assert.ok(first && first.type === 'lookup');
  const { type, trigger, q } = first;
  assert.equal(type, 'lookup');
  assert.equal(trigger, 'click');
  assert.deepEqual(
    { ...q },
    { from: 'LGA', to: 'MIA', date: '2027-02-10', cabin: 'economy', stops: 0 },
  );
  assert.deepEqual(rates(), ['1.15¢/pt*', '…']);

  const tip = await showTooltip(mustFind(body, 'button'));
  assert.deepEqual(rates(), ['1.10¢/pt', '…']);
  const summary = mustFind(tip, '.pl-summary').textContent ?? '';
  assert.match(summary, /\$132/);
  assert.match(summary, /American/);

  const second = body.querySelectorAll('button')[1];
  assert.ok(second);
  fire(second, 'pointerenter');
  await pause(1000);
  fire(second, 'pointerleave');
  assert.equal(messages.length, 1, 'hover only shows the breakdown and never starts a lookup');
  assert.equal(rates()[1], '…');
});

test('priced chip, native tooltip and Shift+Enter open only the current comparison', async () => {
  const { body, fire, messages, expires } = await setup();
  const host = mustFind(body, 'button'),
    chip = mustFind(host, '.pl-rate');
  fire(chip, 'click');
  await pause(20);
  assert.ok(messages[0]);
  const expected = { type: 'openComparison', q: messages[0].q, expires };
  const tip = await showTooltip(host);
  const price = mustFind(tip, '.pl-price');
  assert.match(price?.textContent || '', /\$132/);
  let nativeClicks = 0;
  host.addEventListener('click', () => nativeClicks++);
  chip.click();
  price.click();
  await pause(10);
  assert.equal(messages.length, 1, 'synthetic clicks cannot request a tab');

  fire(chip, 'click');
  await pause(20);
  assert.deepEqual(messages.slice(1), [expected]);
  fire(price, 'click');
  await pause(20);
  assert.deepEqual(messages.slice(1), [expected, expected]);
  const shiftEnter = fire(host, 'keydown', { key: 'Enter', shiftKey: true });
  await pause(20);
  assert.equal(shiftEnter.defaultPrevented, true, 'avoid activating the award button');
  assert.deepEqual(messages.slice(1), [expected, expected, expected]);
  fire(host, 'keydown', { key: 'Enter', shiftKey: true, repeat: true });
  await pause(20);
  assert.equal(messages.length, 4, 'holding Shift+Enter cannot open more tabs');
  assert.equal(price.getAttribute('role'), 'link');
  fire(price, 'keydown', { key: 'Enter' });
  await pause(20);
  assert.deepEqual(
    messages.slice(4),
    [expected],
    'Enter on the focused price opens Google Flights',
  );
  assert.equal(nativeClicks, 0);
  fire(mustFind(host, '[data-slot="cabin-price-badge"] > span:nth-child(2)'), 'click');
  assert.equal(nativeClicks, 1, 'normal points click still opens Seats.aero award details');

  // Change row identity before the mutation observer has replaced the old handlers.
  mustFind(body, '[data-col-id="date"]').textContent = 'Feb 12, 2027';
  fire(chip, 'click');
  fire(price, 'click');
  fire(host, 'keydown', { key: 'Enter', shiftKey: true });
  await pause(20);
  assert.equal(messages.length, 5, 'neither stale controls nor the normal points click open a tab');
});

test('floating cash price remains clickable while moving the pointer off the award', async () => {
  const { document, body, fire, messages, expires } = await setup();
  const host = mustFind(body, 'button');
  fire(mustFind(host, '.pl-rate'), 'click');
  await pause(20);
  fire(host, 'pointerenter');
  await pause(450);
  const floating = mustFind(document, '.pl-float');
  assert.ok(floating?.querySelector('.pl-price'));
  fire(host, 'pointerleave');
  await pause(60);
  assert.ok(floating.isConnected, 'allow the pointer to cross the gap');
  fire(floating, 'pointerenter');
  await pause(320);
  assert.ok(floating.isConnected);
  fire(mustFind(floating, '.pl-price'), 'click');
  await pause(20);
  assert.ok(messages[0]);
  assert.deepEqual(messages.slice(1), [{ type: 'openComparison', q: messages[0].q, expires }]);
  fire(floating, 'pointerleave');
  await pause(350);
  assert.equal(document.querySelector('.pl-float'), null);
});

test('opening or updating a fee tooltip never rescans other award rows', async (t) => {
  const frames: FrameRequestCallback[] = [];
  const { body, fire, rates, document } = await setup((fn) => frames.push(fn));
  fire(mustFind(body, '.pl-rate'), 'click');
  await pause(25);
  const scans = t.mock.method(document, 'querySelectorAll');
  const tip = await showTooltip(mustFind(body, 'button'));
  assert.deepEqual(rates(), ['1.10¢/pt', '…']);
  mustFind(tip, '.simple-tooltip__row span:nth-child(2)').textContent = '+ $17.00 USD';
  await pause(50);
  assert.deepEqual(rates(), ['1.00¢/pt', '…']);
  assert.equal(frames.length, 0);
  assert.ok(
    scans.mock.calls.every((call) => !String(call.arguments[0]).includes('cabin-price-badge')),
  );
});
