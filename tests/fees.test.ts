import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';
import type { Query, Trigger } from '../src/types.ts';

type Lookup = { type: 'lookup'; trigger: Trigger; q: Query };
type Message = Lookup | { type: 'cached'; queries: Query[] };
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
  function enter(host: HTMLElement) {
    const hover = new PointerEvent('pointerenter');
    Object.defineProperty(hover, 'isTrusted', { value: true });
    host.dispatchEvent(hover);
  }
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
  };
  Object.assign(window, view);

  const chrome = {
    runtime: {
      async sendMessage(msg: Message) {
        if (msg.type === 'cached') return { quotes: {} };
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
    storage: { onChanged: { addListener() {} } },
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
  t.after(() => {
    Object.assign(document, { hidden: true });
  });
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
      chip(0)?.textContent === '2.75¢/pt' &&
      chip(1)?.textContent === '2.69¢/pt',
    'apply each fee separately using 36,250 points rather than 36,300',
  );
  assert.match(chip(0)?.getAttribute('aria-label') ?? '', /2\.75¢\/pt · 36,250 points · after/);
  assert.equal(
    chip(2)?.textContent,
    '2.76¢/pt*',
    'a zero explicitly marked unknown is not a free award',
  );
  assert.equal(opens.includes('Delta'), false, 'offscreen rows must not open tooltips');
  assert.equal(lookups.length, 1);
  assert.equal(lookups[0]?.q.date, '2027-02-10');

  // The site can recycle a badge while the cash comparison remains applicable.
  const first = badgeAt(badges, 0);
  const host = buttonFor(first);
  first.dispatchEvent(new FocusEvent('focus'));
  await eventually(() => !!host.querySelector('.pl-summary'), 'read the original open tooltip');
  const modal = document.createElement('div');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  document.body.append(modal);
  badgeAt(badges, 0).dataset.amount = '250.00';
  source(badgeAt(badges, 0)).textContent = 'Alaska';
  await eventually(
    () => !!chip(0)?.getAttribute('aria-label')?.includes('Checking award fees'),
    'do not flash a before-fees value while a filtered row is being checked',
  );
  assert.equal(chip(0)?.textContent, '…');
  assert.match(chip(0)?.getAttribute('aria-label') ?? '', /\$1,001 USD/);
  assert.ok(host.querySelector('.simple-tooltip__row'), 'the old row is still open');
  assert.equal(host.querySelector('.pl-summary'), null, 'never reuse the old program’s fee');
  first.dispatchEvent(new FocusEvent('blur'));
  modal.remove();
  await eventually(
    () => chip(0)?.textContent === '2.07¢/pt' && closed(),
    'refresh fees when a program changes',
  );
  assert.equal(
    chip(1)?.textContent,
    '2.69¢/pt',
    'identical program and points can have different fees',
  );
  assert.equal(lookups.length, 1, 'a different program does not require another cash search');

  // An unresponsive page or an open modal must not leave the badge loading forever.
  document.body.append(modal);
  source(badgeAt(badges, 0)).textContent = 'American';
  await eventually(
    () => chip(0)?.textContent === '2.76¢/pt*',
    'a blocked fee probe eventually shows the labeled pre-fee value',
  );
  modal.remove();
  await eventually(() => chip(0)?.textContent === '2.07¢/pt' && closed(), 'apply late fees');
  assert.equal(lookups.length, 1);

  // An unrelated panel must not close a live price link. Leaving the window
  // can skip pointerleave, so the old hover must not survive refocus.
  enter(host);
  await eventually(() => !!document.querySelector('.pl-float'), 'show the price link');
  document.body.append(modal);
  modal.dispatchEvent(new window.Event('scroll', { bubbles: true }));
  assert.ok(document.querySelector('.pl-float'));
  modal.remove();
  window.dispatchEvent(new window.Event('blur'));
  assert.equal(document.querySelector('.pl-float'), null);
  window.dispatchEvent(new window.Event('focus'));

  // A real pointer entering the badge mid-read owns the open tooltip.
  const last = buttonFor(badgeAt(badges, 3));
  badgeAt(badges, 3).addEventListener('focus', () => enter(last), { once: true });
  // Move the first award offscreen before its floating tooltip opens.
  // No pointerleave is delivered, as can happen for keyboard focus.
  enter(host);
  visible.delete(first);
  visible.add(badgeAt(badges, 3));
  window.dispatchEvent(new window.Event('scroll'));
  observers.forEach((observer) => observer.notify());
  await eventually(() => chip(3)?.textContent === '2.55¢/pt', 'read the newly visible award');
  await pause(300);
  assert.equal(document.querySelector('.pl-float'), null, 'no offscreen tooltip');
  assert.ok(last.querySelector('[data-reka-popper-content-wrapper]'), 'respect the user’s hover');
  assert.equal(last.hasAttribute('data-pl-reading'), false);

  // A native tooltip can remain open when a filter pushes its trigger out
  // of view. Resume other fee checks without forcibly closing that tooltip.
  source(badgeAt(badges, 2)).textContent = 'American';
  await pause(300);
  assert.notEqual(chip(2)?.textContent, '2.75¢/pt', 'protect the visible native tooltip');
  visible.delete(badgeAt(badges, 3));
  observers.forEach((observer) => observer.notify());
  await eventually(() => chip(2)?.textContent === '2.75¢/pt', 'ignore an offscreen native tooltip');
  assert.ok(last.querySelector('[data-reka-popper-content-wrapper]'));
  last.dispatchEvent(new PointerEvent('pointerleave'));
  badgeAt(badges, 3).dispatchEvent(new FocusEvent('blur'));
  assert.equal(lookups.length, 2);
  assert.equal(lookups[1]?.q.date, '2027-02-11');
  assert.deepEqual(interactions, [], 'fee discovery cannot click the award or take keyboard focus');
});

function feeTable(count: number) {
  const { window, document } = parseHTML(
    '<html><body><table><tbody>' +
      Array.from({ length: count }, (_, i) => award('Program ' + i)).join('') +
      '</tbody></table></body></html>',
  );
  Object.assign(document, { hidden: false, activeElement: document.body });
  document.hasFocus = () => true;
  const badges = [...document.querySelectorAll<HTMLElement>('[data-slot="cabin-price-badge"]')];
  let measures = 0,
    lookups = 0;
  const box = (top: number) => ({
    x: 0,
    y: top,
    top,
    left: 0,
    width: 108,
    height: 32,
    right: 108,
    bottom: top + 32,
    toJSON: () => ({ top }),
  });
  document.querySelector('table')!.getBoundingClientRect = () => box(5);
  for (const [i, badge] of badges.entries()) {
    badge.getBoundingClientRect = () => {
      measures++;
      return box(i * 40 + 5);
    };
  }
  let notify: (
    samples: { target: Element; isIntersecting: boolean; intersectionRatio: number }[],
  ) => void;
  class IntersectionObserver {
    constructor(callback: typeof notify) {
      notify = callback;
    }
    observe(badge: HTMLElement) {
      update(badge);
    }
    unobserve() {}
  }
  function update(badge: HTMLElement) {
    const box = badge.getBoundingClientRect();
    const visible = box.top >= 0 && box.bottom <= 250;
    notify([{ target: badge, isIntersecting: visible, intersectionRatio: +visible }]);
  }
  const chrome = {
    runtime: {
      async sendMessage(msg: Message) {
        if (msg.type === 'cached') return { quotes: {} };
        ++lookups;
        return {
          offer: {
            cash: 1001,
            seller: 'American',
            time: '7:52 AM',
            fare: 'Basic Economy',
            stops: 0,
          },
          expires: Date.now() + 600000,
        };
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
    innerHeight: 250,
    IntersectionObserver,
    FocusEvent: window.Event,
    PointerEvent: window.Event,
    MutationObserver: window.MutationObserver,
    setTimeout,
    clearTimeout,
    setInterval() {},
  });

  return {
    badges,
    document,
    update,
    measures: () => measures,
    lookups: () => lookups,
    run() {
      vm.runInContext(bundle, context, { filename: 'content.js' });
    },
    stop() {
      Object.assign(document, { hidden: true });
    },
  };
}

test('pointer-only tooltips reject mismatched points, unconfirmed zeros and other currencies', async (t) => {
  const rows = [
    ['36,250 pts', '+ $5.60 USD', '2.75¢/pt'],
    ['36,550 pts', '+ $99.60 USD', '2.76¢/pt*'],
    ['36,250 pts', '+ $60.00 CAD', '2.76¢/pt*'],
    ['36,250 pts', '+ $0.00 USD', '2.76¢/pt*'],
    ['36,250 pts', 'No taxes or fees', '2.76¢/pt'],
  ];
  const { document, badges, run, stop, lookups } = feeTable(rows.length);
  let opened = 0,
    closed = 0;
  for (const [i, badge] of badges.entries()) {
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
  run();
  t.after(stop);
  await eventually(
    () => closed === rows.length && !document.querySelector('[data-pl-reading]'),
    'all local tooltip checks close',
  );
  assert.equal(lookups(), 1);
  assert.equal(opened, rows.length);
  assert.deepEqual(
    badges.map((b) => b.querySelector('.pl-rate')?.textContent),
    rows.map((r) => r[2]),
  );
});

test('a 67-award page reads each fee once without repeatedly measuring the entire table', async (t) => {
  const count = 67;
  const { document, badges, run, stop, measures, lookups } = feeTable(count);
  const opened: number[] = [];
  for (const [i, badge] of badges.entries()) {
    const host = buttonFor(badge);
    badge.addEventListener('focus', () => {
      opened.push(i);
      badge.dataset.state = 'instant-open';
      host.insertAdjacentHTML(
        'beforeend',
        '<div data-reka-popper-content-wrapper><div class="simple-tooltip__row"><span>36,250 pts</span><span>+ $' +
          (i + 1) +
          '.00 USD</span></div></div>',
      );
    });
    badge.addEventListener('blur', () => {
      badge.dataset.state = 'closed';
      host.querySelector('[data-reka-popper-content-wrapper]')?.remove();
    });
  }
  run();
  t.after(stop);
  await eventually(
    () => opened.length === count && !document.querySelector('[data-pl-reading]'),
    'finish collecting every program fee',
  );
  t.diagnostic(count + ' awards, ' + measures() + ' badge measurements');
  assert.equal(lookups(), 1);
  assert.deepEqual(
    opened,
    badges.map((_, i) => i),
  );
  assert.deepEqual(
    badges.map((b) => b.querySelector('.pl-rate')?.textContent),
    badges.map((_, i) => ((1000 - i) / 362.5).toFixed(2) + '¢/pt'),
  );
  assert.ok(measures() < count * 10, 'each completed fee should not trigger a full layout pass');
});
test('a pointer-only fee waits for its row to enter view and leaves other checks moving', async (t) => {
  const { badges, run, stop, update, lookups } = feeTable(2);
  const first = badgeAt(badges, 0),
    second = badgeAt(badges, 1);
  const initial = first.getBoundingClientRect;
  let below = true,
    moves = 0;
  first.getBoundingClientRect = () => ({
    ...initial(),
    top: below ? 400 : 50,
    bottom: below ? 432 : 82,
  });
  second.getBoundingClientRect = () => ({ ...initial(), top: 455, bottom: 487 });
  first.addEventListener('pointermove', () => {
    ++moves;
    first.dataset.state = 'delayed-open';
    buttonFor(first).insertAdjacentHTML(
      'beforeend',
      '<div data-reka-popper-content-wrapper><div class="simple-tooltip__row"><span>36,250 pts</span><span>+ $5.60 USD</span></div></div>',
    );
  });
  second.addEventListener('focus', () => {
    second.dataset.state = 'instant-open';
    buttonFor(second).insertAdjacentHTML(
      'beforeend',
      '<div data-reka-popper-content-wrapper><div class="simple-tooltip__row"><span>36,250 pts</span><span>+ $25 USD</span></div></div>',
    );
  });
  for (const badge of badges)
    badge.addEventListener('blur', () => {
      badge.dataset.state = 'closed';
      buttonFor(badge).querySelector('[data-reka-popper-content-wrapper]')?.remove();
    });
  run();
  t.after(stop);
  const value = (badge: HTMLElement) => badge.querySelector('.pl-rate')?.textContent;
  await eventually(() => value(second) === '2.69¢/pt', 'the next offscreen award can complete');
  assert.equal(moves, 0);
  assert.equal(value(first), '2.76¢/pt*');
  below = false;
  update(first);
  await eventually(() => value(first) === '2.75¢/pt', 'apply the fee when its row becomes visible');
  assert.equal(moves, 1);
  assert.equal(lookups(), 1);
});
