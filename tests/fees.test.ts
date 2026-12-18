import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';
import type { Mode, Query, Trigger } from '../src/types.ts';

type StorageChange = (change: { mode: { newValue: Mode; oldValue?: Mode } }, area: 'local') => void;
type Lookup = { type: 'lookup'; trigger: Trigger; q: Query };
const bundle = readFileSync(join(import.meta.dirname, '../PointLens-Auto/content.js'), 'utf8');

function badgeAt(badges: HTMLElement[], index: number) {
  const badge = badges[index];
  assert.ok(badge, 'Missing fixture badge ' + index);
  return badge;
}
function buttonFor(badge: HTMLElement) {
  const button = badge.closest('button');
  assert.ok(button);
  return button;
}
const award = (program: string, day = 10) => `<tr>
  <td data-col-id="date">Feb ${day}, 2027</td>
  <td data-col-id="source">${program}</td>
  <td data-col-id="departs"><span data-slot="airport-code-badge">LGA</span></td>
  <td data-col-id="arrives"><span data-slot="airport-code-badge">MIA</span></td>
  <td data-col-id="economy"><button class="st-cabin-badge-host" type="button">
    <div data-slot="cabin-price-badge" data-state="closed" data-grace-area-trigger="">
      <span>Direct</span><span>36.3k</span></div></button></td>
</tr>`;

async function eventually(check: () => boolean, message: string) {
  const until = Date.now() + 6000;
  while (!check() && Date.now() < until) await pause(40);
  assert.ok(check(), message);
}

test('automatic fees stay on their own visible award while sharing cash quotes', async (t) => {
  const { window, document } = parseHTML(
    '<html><body><table><tbody></tbody></table></body></html>',
  );
  const body = document.querySelector('tbody');
  assert.ok(body);
  body.innerHTML = award('American') + award('Alaska') + award('United') + award('Delta', 11);
  const badges = [...document.querySelectorAll<HTMLElement>('[data-slot="cabin-price-badge"]')];
  const chip = (index: number) => badgeAt(badges, index).querySelector('.pl-rate');
  const source = (badge: HTMLElement) => {
    const node = badge.closest('tr')?.querySelector('[data-col-id="source"]');
    assert.ok(node);
    return node;
  };
  const fees: Record<string, string> = {
    American: '5.60',
    Alaska: '25.00',
    United: '0.00',
    Delta: '75.00',
  };
  const opens: string[] = [],
    interactions: string[] = [],
    lookups: Lookup[] = [];
  const FocusEvent = class extends window.Event {};
  const PointerEvent = class extends window.Event {};
  for (const badge of badges) {
    const button = buttonFor(badge);
    for (const target of [button, badge]) target.focus = () => interactions.push('focus');
    button.addEventListener('click', () => interactions.push('click'));
    badge.addEventListener('focus', () => {
      const program = source(badge).textContent;
      assert.ok(program);
      opens.push(program);
      badge.dataset.state = 'instant-open';
      const tip = document.createElement('div');
      tip.setAttribute('data-reka-popper-content-wrapper', '');
      const note = program === 'United' ? '<span>Taxes and fees are unknown</span>' : '';
      const fee = badge.dataset.amount || fees[program];
      tip.innerHTML = `<div data-dismissable-layer=""><span class="simple-tooltip__row">
        <span>36,250 pts</span><span>+ $${fee} USD</span>${note}</span></div>`;
      button.append(tip);
    });
    badge.addEventListener('blur', () => {
      badge.dataset.state = 'closed';
      button.querySelector('[data-reka-popper-content-wrapper]')?.remove();
    });
  }

  Object.assign(document, { hidden: true });
  document.hasFocus = () => !document.hidden;
  Object.assign(document, { activeElement: document.body });
  const visible = new Set(badges.slice(0, 3));
  type Sample = Pick<
    IntersectionObserverEntry,
    'target' | 'isIntersecting' | 'intersectionRatio' | 'boundingClientRect'
  >;
  const observers: IntersectionObserver[] = [];
  class IntersectionObserver {
    targets = new Set<HTMLElement>();
    private readonly fn: (entries: Sample[]) => void;
    constructor(fn: (entries: Sample[]) => void) {
      this.fn = fn;
      observers.push(this);
    }
    observe(el: HTMLElement) {
      this.targets.add(el);
      queueMicrotask(() => this.notify());
    }
    unobserve(el: HTMLElement) {
      this.targets.delete(el);
    }
    disconnect() {
      this.targets.clear();
    }
    notify() {
      this.fn(
        [...this.targets].map((target) => ({
          target,
          isIntersecting: visible.has(target),
          intersectionRatio: +visible.has(target),
          boundingClientRect: target.getBoundingClientRect(),
        })),
      );
    }
  }
  t.mock.method(
    window.HTMLElement.prototype,
    'getBoundingClientRect',
    function (this: HTMLElement) {
      const badge = this.closest('tr')?.querySelector<HTMLElement>(
        '[data-slot="cabin-price-badge"]',
      );
      const top = badge && visible.has(badge) ? 100 + badges.indexOf(badge) * 60 : 1200;
      return {
        x: 100,
        y: top,
        top,
        left: 100,
        width: 114,
        height: 32,
        right: 214,
        bottom: top + 32,
        toJSON: () => ({ top }),
      };
    },
  );
  const view = {
    innerWidth: 1250,
    innerHeight: 800,
    IntersectionObserver,
    FocusEvent,
    PointerEvent,
    requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(() => fn(Date.now()), 10),
    cancelAnimationFrame: clearTimeout,
  };
  Object.assign(window, view);

  let changed: StorageChange = () => assert.fail('missing storage listener');
  const chrome = {
    runtime: {
      async sendMessage(msg: Lookup) {
        lookups.push(msg);
        const offer = {
          cash: 1001,
          seller: 'American',
          time: '7:52 AM',
          fare: 'Basic Economy',
          stops: 0,
        };
        return { offer, expires: Date.now() + 900000 };
      },
    },
    storage: {
      local: {
        async get() {
          return { mode: 'visible' };
        },
      },
      onChanged: {
        addListener(fn: StorageChange) {
          changed = fn;
        },
      },
    },
  };
  const context = vm.createContext({
    ...view,
    window,
    document,
    chrome,
    console,
    AbortController,
    URL,
    Event: window.Event,
    MutationObserver: window.MutationObserver,
    setTimeout,
    clearTimeout,
    setInterval() {},
  });
  vm.runInContext(bundle, context, { filename: 'content.js' });
  const stop = () => changed({ mode: { oldValue: 'visible', newValue: 'off' } }, 'local');
  t.after(stop);
  await pause(650);
  assert.equal(opens.length + lookups.length, 0, 'background tabs leave the site alone');
  Object.assign(document, { hidden: false });
  document.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('focus'));

  const closed = () => !document.querySelector('[data-reka-popper-content-wrapper]');
  await eventually(
    () =>
      opens.includes('United') &&
      closed() &&
      chip(0)?.textContent === '2.75¢' &&
      chip(1)?.textContent === '2.69¢',
    'apply each fee separately using 36,250 points rather than 36,300',
  );
  assert.equal(
    chip(2)?.textContent,
    '2.76¢*',
    'a zero explicitly marked unknown is not a free award',
  );
  assert.equal(opens.includes('Delta'), false, 'offscreen rows must not open tooltips');
  assert.equal(lookups.length, 1);
  assert.equal(lookups[0]?.q.date, '2027-02-10');

  // The site can recycle a badge while the cash comparison remains applicable.
  badgeAt(badges, 0).dataset.amount = '250.00';
  source(badgeAt(badges, 0)).textContent = 'Alaska';
  await eventually(
    () => chip(0)?.textContent === '2.07¢' && closed(),
    'refresh fees when a program changes',
  );
  assert.equal(
    chip(1)?.textContent,
    '2.69¢',
    'identical program and points can have different fees',
  );
  assert.equal(lookups.length, 1, 'a different program does not require another cash search');

  // A real pointer entering the badge mid-read owns the open tooltip.
  const last = buttonFor(badgeAt(badges, 3));
  badgeAt(badges, 3).addEventListener(
    'focus',
    () => {
      const hover = new PointerEvent('pointerenter');
      Object.defineProperty(hover, 'isTrusted', { value: true });
      last.dispatchEvent(hover);
    },
    { once: true },
  );
  visible.add(badgeAt(badges, 3));
  window.dispatchEvent(new window.Event('scroll'));
  observers.forEach((observer) => observer.notify());
  await eventually(() => chip(3)?.textContent === '2.55¢', 'read the newly visible award');
  await pause(300);
  assert.ok(last.querySelector('[data-reka-popper-content-wrapper]'), 'respect the user’s hover');
  assert.equal(last.hasAttribute('data-pl-reading'), false);
  last.dispatchEvent(new PointerEvent('pointerleave'));
  badgeAt(badges, 3).dispatchEvent(new FocusEvent('blur'));
  assert.equal(lookups.length, 2);
  assert.equal(lookups[1]?.q.date, '2027-02-11');
  assert.deepEqual(interactions, [], 'fee discovery cannot click the award or take keyboard focus');
});

test('pointer-only tooltips reject mismatched points, unconfirmed zeros and other currencies', async (t) => {
  const { window, document } = parseHTML(
    '<html><body><table><tbody></tbody></table></body></html>',
  );
  const rows = [
    ['36,250 pts', '+ $5.60 USD', '2.75¢'],
    ['36,550 pts', '+ $99.60 USD', '2.76¢*'],
    ['36,250 pts', '+ $60.00 CAD', '2.76¢*'],
    ['36,250 pts', '+ $0.00 USD', '2.76¢*'],
    ['36,250 pts', 'No taxes or fees', '2.76¢'],
  ];
  const body = document.querySelector('tbody');
  assert.ok(body);
  body.innerHTML = rows.map((_, i) => award('Program ' + i)).join('');
  Object.assign(document, { hidden: false });
  document.hasFocus = () => true;
  const badges = [...document.querySelectorAll<HTMLElement>('[data-slot="cabin-price-badge"]')];
  let opened = 0,
    closed = 0,
    queries = 0;
  let change: StorageChange = () => assert.fail('missing storage listener');
  for (const [i, badge] of badges.entries()) {
    badge.getBoundingClientRect = () => ({
      width: 114,
      height: 32,
      x: 100,
      y: 50 * i,
      top: 50 * i,
      left: 100,
      bottom: 50 * i + 32,
      right: 214,
      toJSON: () => ({ top: 50 * i }),
    });
    badge.addEventListener('pointermove', () => {
      ++opened;
      const parent = buttonFor(badge);
      assert.ok(parent.hasAttribute('data-pl-reading'));
      badge.setAttribute('data-state', 'delayed-open');
      const row = rows[i];
      assert.ok(row);
      const [points, charge] = row;
      parent.insertAdjacentHTML(
        'beforeend',
        '<div data-reka-popper-content-wrapper><div data-dismissable-layer><span><span>' +
          points +
          '</span><span>' +
          charge +
          '</span></span></div></div>',
      );
    });
    badge.addEventListener('pointerleave', () => {
      ++closed;
      buttonFor(badge).querySelector('[data-reka-popper-content-wrapper]')?.remove();
      badge.dataset.state = 'closed';
    });
  }
  const chrome = {
    runtime: {
      async sendMessage() {
        ++queries;
        return {
          offer: {
            cash: 1001,
            seller: 'American',
            time: '7:52 AM',
            fare: 'Basic Economy',
            stops: 0,
          },
          expires: Date.now() + 900000,
        };
      },
    },
    storage: {
      local: {
        async get() {
          return { mode: 'visible' };
        },
      },
      onChanged: {
        addListener(fn: StorageChange) {
          change = fn;
        },
      },
    },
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
    FocusEvent: window.Event,
    PointerEvent: window.Event,
    MutationObserver: window.MutationObserver,
    setTimeout,
    clearTimeout,
    setInterval() {},
  });
  vm.runInContext(bundle, context, { filename: 'content.js' });
  t.after(() => change({ mode: { newValue: 'off' } }, 'local'));
  await eventually(
    () => closed === rows.length && !document.querySelector('[data-pl-reading]'),
    'all local tooltip checks close',
  );
  assert.equal(queries, 1);
  assert.equal(opened, rows.length);
  assert.deepEqual(
    badges.map((b) => b.querySelector('.pl-rate')?.textContent),
    rows.map((r) => r[2]),
  );
});
