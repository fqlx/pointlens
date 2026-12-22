import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as tick, setTimeout as pause } from 'node:timers/promises';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';
import { key } from '../src/core.ts';
import type { Query, Trigger, LookupResult } from '../src/types.ts';

type Lookup = { type: 'lookup'; trigger: Trigger; q: Query; requestId: number };
type Comparison = { type: 'openComparison'; q: Query; expires: number };
const bundle = readFileSync(join(import.meta.dirname, '../PointLens-Auto/content.js'), 'utf8');

const row = (day: number, program = 'American', points = '11.5k') => `<tr data-day="${day}">
  <td data-col-id="date">Feb ${day}, 2027</td>
  <td data-col-id="source">${program}</td>
  <td data-col-id="departs"><span data-slot="airport-code-badge">LGA</span></td>
  <td data-col-id="arrives"><span data-slot="airport-code-badge">MIA</span></td>
  <td data-col-id="economy"><button><div data-slot="cabin-price-badge">
    <span>Direct</span><span>${points}</span></div></button></td>
</tr>`;

function clickRate(doc: Document, index: number) {
  const chip = doc.querySelectorAll<HTMLElement>('.pl-rate')[index];
  assert.ok(chip && doc.defaultView);
  const event = new doc.defaultView.Event('click', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'isTrusted', { value: true });
  chip.dispatchEvent(event);
}

function switchAway(doc: Document, hidden = true) {
  const window = doc.defaultView;
  assert.ok(window);
  doc.hasFocus = () => false;
  window.dispatchEvent(new window.Event('blur'));
  if (hidden) {
    Object.assign(doc, { hidden: true });
    doc.dispatchEvent(new window.Event('visibilitychange'));
  }
}

async function until(check: () => boolean) {
  const deadline = Date.now() + 3000;
  while (!check() && Date.now() < deadline) await pause(20);
  assert.ok(check(), 'Expected a change in the visible queue');
}

function heldLookup() {
  let resolve!: (result: LookupResult) => void;
  const promise = new Promise<LookupResult>((release) => {
    resolve = release;
  });
  return { promise, resolve };
}

async function setup(
  t: TestContext,
  intercept?: (query: Query, doc: Document) => LookupResult | Promise<LookupResult> | undefined,
  cached?: (queries: Query[]) => unknown,
  rows = row(10) + row(10, 'Alaska', '10k') + row(11) + row(12),
  initiallyHidden = false,
) {
  const { window, document } = parseHTML(
    '<html><body><table><tbody></tbody></table></body></html>',
  );
  const body = document.querySelector('tbody');
  assert.ok(body);
  body.innerHTML = rows;
  document.hasFocus = () => !initiallyHidden;
  Object.assign(document, { hidden: initiallyHidden });
  t.after(() => body.remove());
  Object.assign(window, { innerWidth: 1250, innerHeight: 800 });
  const visible = new Set(['10', '11']);
  const onScreen = (el: HTMLElement) => visible.has(el.closest('tr')?.dataset.day ?? '');
  t.mock.method(
    window.HTMLElement.prototype,
    'getBoundingClientRect',
    function (this: HTMLElement) {
      const top = onScreen(this) ? 100 : 1200;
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
          isIntersecting: onScreen(target),
          intersectionRatio: +onScreen(target),
          boundingClientRect: target.getBoundingClientRect(),
        })),
      );
    }
  }
  Object.assign(window, { IntersectionObserver });
  function scroll() {
    window.dispatchEvent(new window.Event('scroll'));
    observers.forEach((observer) => observer.notify());
  }

  const calls: [string, Trigger, string][] = [];
  const opened: Comparison[] = [];
  const lookups: Lookup[] = [];
  const retired: number[] = [];
  type Notify = (change: { cleared: { newValue: number } }, area: 'local') => void;
  let changed: Notify = () => assert.fail('missing storage listener');
  let inFlight = 0,
    peak = 0;
  const chrome = {
    runtime: {
      async sendMessage(
        message:
          | Lookup
          | Comparison
          | { type: 'cached'; queries: Query[] }
          | { type: 'supersede'; requestId: number },
      ) {
        if (message.type === 'supersede') {
          retired.push(message.requestId);
          return null;
        }
        if (message.type === 'cached') return cached ? cached(message.queries) : { quotes: {} };
        if (message.type === 'openComparison') {
          opened.push(structuredClone(message));
          return { ok: true };
        }
        lookups.push(structuredClone(message));
        const { type, trigger, q } = message;
        const result = intercept?.(q, document);
        if (result) return result;
        calls.push([type, trigger, q.date]);
        peak = Math.max(peak, ++inFlight);
        await Promise.resolve();
        inFlight--;
        const offer = {
          cash: 132,
          seller: 'American',
          fare: 'Basic Economy',
          time: '7:52 AM',
          stops: 0,
        };
        return { offer, expires: Date.now() + 900000 };
      },
    },
    storage: {
      local: {
        async get() {
          return {};
        },
      },
      onChanged: {
        addListener(fn: Notify) {
          changed = fn;
        },
      },
    },
  };
  const context = vm.createContext({
    window,
    document,
    chrome,
    console,
    Date,
    AbortController,
    URL,
    innerWidth: 1250,
    innerHeight: 800,
    IntersectionObserver,
    FocusEvent: window.Event,
    MutationObserver: window.MutationObserver,
    setTimeout,
    clearTimeout,
    setInterval() {},
  });
  vm.runInContext(bundle, context, { filename: 'content.js' });
  const rates = () => [...body.querySelectorAll('.pl-rate')].map((el) => el.textContent ?? '');
  const statuses = () =>
    [...body.querySelectorAll<HTMLElement>('.pl-rate')].map((el) => el.dataset.status);
  async function expectLookups(days: number[]) {
    const deadline = Date.now() + 6000;
    while (calls.length < days.length && Date.now() < deadline) await pause(40);
    assert.deepEqual(
      [...calls].sort(),
      days.map((day) => ['lookup', 'visible', '2027-02-' + day]),
    );
    assert.equal(peak, 1, 'immediate replies never need a second slot');
  }

  await tick();
  // A browser reports the initial intersections without a scroll or pointer event.
  observers.forEach((observer) => observer.notify());
  return {
    window,
    document,
    body,
    visible,
    scroll,
    expectLookups,
    rates,
    statuses,
    calls,
    changed,
    opened,
    lookups,
    retired,
  };
}

test('a page opened in the background waits for its first foreground visit', async (t) => {
  const advance = queueClock(t);
  const { window, document, lookups, rates } = await setup(t, undefined, undefined, row(10), true);
  await advance(5000);
  assert.equal(lookups.length, 0);
  Object.assign(document, { hidden: false });
  document.dispatchEvent(new window.Event('visibilitychange'));
  await advance(500);
  assert.equal(lookups.length, 0, 'still waiting for focus');
  document.hasFocus = () => true;
  window.dispatchEvent(new window.Event('focus'));
  await advance(500);
  assert.equal(lookups.length, 1);
  assert.deepEqual(rates(), ['1.15¢/pt*']);
});

test('a tab switch during dispatch drains visible fares without duplicating work on return', async (t) => {
  const advance = queueClock(t);
  const requests: string[] = [];
  const { window, document, rates } = await setup(t, (q, doc) => {
    requests.push(q.date);
    if (requests.length !== 1) return;
    switchAway(doc);
    return { error: 'busy', waitMs: 400 };
  });
  await advance(400);
  assert.equal(document.hidden, true);
  assert.deepEqual(requests, ['2027-02-10'], 'respect the worker delay after switching tabs');
  await advance(1000);
  assert.deepEqual(requests, ['2027-02-10', '2027-02-10', '2027-02-11']);
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.32¢/pt*', '1.15¢/pt*', '…']);
  Object.assign(document, { hidden: false });
  document.hasFocus = () => true;
  document.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('focus'));
  await advance(500);
  assert.equal(requests.length, 3, 'the offscreen row still waits for a scroll');
});

test('a hidden redraw uses the viewport without opening fee tooltips or starting offscreen work', async (t) => {
  const advance = queueClock(t);
  const { document, window, body, rates, lookups, scroll } = await setup(
    t,
    undefined,
    undefined,
    row(10),
  );
  await advance(500);
  assert.equal(lookups.length, 1);
  switchAway(document);
  // No IntersectionObserver update is delivered until the user returns.
  body.innerHTML =
    row(11).replace(
      'data-slot="cabin-price-badge"',
      'data-slot="cabin-price-badge" data-grace-area-trigger="" data-state="closed"',
    ) + row(12);
  const badge = document.querySelector('[data-grace-area-trigger]');
  assert.ok(badge);
  let probes = 0;
  badge.addEventListener('focus', () => probes++);
  await tick();
  await advance(4000);
  assert.deepEqual(
    lookups.map(({ q }) => q.date.slice(-2)),
    ['10', '11'],
  );
  assert.equal(probes, 0);
  assert.deepEqual(rates(), ['1.15¢/pt*', '…']);
  Object.assign(document, { hidden: false });
  document.dispatchEvent(new window.Event('visibilitychange'));
  scroll();
  await advance(500);
  assert.equal(probes, 0);
  document.hasFocus = () => true;
  window.dispatchEvent(new window.Event('focus'));
  await advance(500);
  assert.equal(probes, 1);
  assert.equal(lookups.length, 2);
});

test('clearing prices leaves background tabs idle until the next visit', async (t) => {
  const advance = queueClock(t);
  const { window, document, changed, rates, lookups } = await setup(t);
  await advance(500);
  assert.equal(lookups.length, 2);
  switchAway(document);
  changed({ cleared: { newValue: Date.now() } }, 'local');
  await advance(5000);
  assert.equal(lookups.length, 2);
  assert.deepEqual(rates(), Array(4).fill('…'));
  Object.assign(document, { hidden: false });
  document.hasFocus = () => true;
  document.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('focus'));
  await advance(1000);
  assert.equal(lookups.length, 4);
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.32¢/pt*', '1.15¢/pt*', '…']);
});

test('after an incomplete page the next visible award and the due retry both run in the background', async (t) => {
  const advance = queueClock(t);
  let incomplete = false;
  const { document, rates, lookups } = await setup(t, (_q, doc) => {
    if (incomplete) return;
    incomplete = true;
    switchAway(doc);
    return { error: 'unavailable' };
  });
  await advance();
  const hint = document.querySelector('.pl-rate')?.getAttribute('aria-label') ?? '';
  assert.match(hint, /incomplete/i);
  assert.match(hint, /automatically/i);
  await advance(800);
  assert.equal(lookups.length, 2, 'new cash checks precede a delayed retry');
  await advance(1000);
  assert.deepEqual(
    lookups.map(({ trigger, q }) => [trigger, q.date]),
    [
      ['visible', '2027-02-10'],
      ['visible', '2027-02-11'],
      ['visible', '2027-02-10'],
    ],
  );
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.32¢/pt*', '1.15¢/pt*', '…']);
});

test('a requested fare keeps dots and moves to the front of the queue', async (t) => {
  let release!: (result: LookupResult) => void;
  const pending = new Promise<LookupResult>((resolve) => {
    release = resolve;
  });
  const { document, rates, statuses, calls } = await setup(t, (q) =>
    q.date.endsWith('-10') ? pending : undefined,
  );
  await until(() => statuses().includes('loading'));
  clickRate(document, 2);
  await until(() => statuses()[2] === 'next');
  assert.deepEqual(statuses(), ['shared', 'loading', 'next', 'queued']);
  assert.deepEqual(rates(), Array(4).fill('…'));
  assert.equal(calls.length, 0, 'a click does not bypass the minimum start interval');
  release({ error: 'timeout' });
  await until(() => rates()[2] === '1.15¢/pt*');
  assert.deepEqual(calls, [['lookup', 'click', '2027-02-11']]);
  assert.deepEqual(rates(), ['…', '…', '1.15¢/pt*', '…']);
});

test('prices load on initial intersection, share quotes, and follow new visible rows', async (t) => {
  const { body, visible, scroll, expectLookups, rates, changed } = await setup(t);
  await expectLookups([10, 11]);
  assert.deepEqual(rates().slice(0, 3), ['1.15¢/pt*', '1.32¢/pt*', '1.15¢/pt*']);
  assert.equal(rates()[3], '…');

  visible.delete('10');
  visible.add('12');
  scroll();
  await expectLookups([10, 11, 12]);
  assert.equal(rates()[3], '1.15¢/pt*');

  visible.add('13');
  body.insertAdjacentHTML('beforeend', row(13));
  await pause(200);
  scroll();
  await expectLookups([10, 11, 12, 13]);
  assert.equal(rates()[4], '1.15¢/pt*');

  changed({ cleared: { newValue: Date.now() } }, 'local');
  assert.deepEqual(rates(), Array(5).fill('…'));
  await expectLookups([10, 11, 11, 12, 12, 13, 13]);
  assert.deepEqual(rates(), ['…', '…', '1.15¢/pt*', '1.15¢/pt*', '1.15¢/pt*']);
});

test('all waiting awards show dots while matching programs share a lookup', async (t) => {
  const snapshots: { text: string | null; state: string | undefined; hint: string | null }[][] = [];
  const { rates, expectLookups } = await setup(t, (_q, doc) => {
    snapshots.push(
      Array.from(doc.querySelectorAll<HTMLElement>('.pl-rate'), (chip) => ({
        text: chip.textContent,
        state: chip.dataset.status,
        hint: chip.getAttribute('aria-label'),
      })),
    );
    return undefined;
  });
  assert.deepEqual(rates(), Array(4).fill('…'));
  await expectLookups([10, 11]);
  const [first, second] = snapshots;
  assert.ok(first && second);
  for (const chips of [first, second]) {
    const active = chips.filter((chip) => chip.state === 'loading');
    assert.equal(active.length, 1);
    assert.equal(active[0]?.text, '…');
    assert.match(active[0]?.hint ?? '', /Checking Google Flights/);
    for (const chip of chips) {
      if (chip.state !== 'priced') assert.equal(chip.text, '…');
    }
  }
  assert.deepEqual(
    first.map((chip) => chip.state),
    ['shared', 'loading', 'queued', 'queued'],
  );
  const shared = first.find((chip) => chip.state === 'shared');
  assert.match(shared?.hint ?? '', /Checking Google Flights/);
  assert.doesNotMatch(shared?.hint ?? '', /Shift Enter|Click|Queued/);
  assert.match(first[2]?.hint ?? '', /Queued for Google Flights/);
  assert.match(first[2]?.hint ?? '', /Automatic checks.*Click to move this fare up/);
  assert.deepEqual(
    second.map((chip) => chip.text),
    ['1.15¢/pt*', '1.32¢/pt*', '…', '…'],
  );
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.32¢/pt*', '1.15¢/pt*', '…']);
});

test('a verification pause replaces dots for retrying and unpriced awards', async (t) => {
  const advance = queueClock(t);
  const states: (string | null)[][] = [];
  const { rates, document, window, visible, scroll } = await setup(t, (q, doc) => {
    states.push(Array.from(doc.querySelectorAll('.pl-rate'), (chip) => chip.textContent));
    return q.date.endsWith('-10') ? { error: 'timeout' } : { error: 'blocked' };
  });
  // A verification pause supersedes any pending checks.
  await advance(500);
  assert.deepEqual(states[1], Array(4).fill('…'));
  assert.deepEqual(rates(), Array(4).fill(''));
  assert.equal(document.querySelectorAll('.pl-notice').length, 1);
  assert.match(document.querySelector('.pl-notice')?.textContent ?? '', /resume at/);
  visible.add('12');
  scroll();
  window.dispatchEvent(new window.Event('focus'));
  clickRate(document, 3);
  await advance(350);
  assert.equal(states.length, 2, 'neither a new visible award nor a click bypasses verification');
  assert.deepEqual(rates(), Array(4).fill(''));
});

test('an interrupted search automatically resumes with the other rows after a verification pause', async (t) => {
  const advance = queueClock(t);
  let blocked = true;
  const { rates, document, window, lookups } = await setup(
    t,
    () => {
      if (!blocked) return;
      blocked = false;
      return { error: 'blocked', until: Date.now() + 900_000 };
    },
    undefined,
    row(10) + row(11),
  );
  await advance();
  assert.deepEqual(rates(), ['', '']);
  clickRate(document, 0);
  assert.equal(lookups.length, 1);
  t.mock.timers.tick(900_000);
  document.dispatchEvent(new window.Event('visibilitychange'));
  await advance(600);
  assert.deepEqual(
    lookups.map(({ q }) => q.date),
    ['2027-02-10', '2027-02-10', '2027-02-11'],
  );
  assert.ok(lookups.every(({ trigger }) => trigger === 'visible'));
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.15¢/pt*']);
});

test('fast scrolling past two sets of awards only dispatches the settled viewport', async (t) => {
  const { visible, scroll, expectLookups, calls } = await setup(t);
  visible.delete('11');
  scroll();
  await pause(90);
  visible.delete('10');
  visible.add('11');
  scroll();
  await pause(90);
  assert.deepEqual(calls, []);
  visible.delete('11');
  visible.add('12');
  scroll();
  await expectLookups([12]);
});

test('a manual request can reach the worker during an automatic slowdown', async (t) => {
  let deferred = false;
  const { document, calls, statuses } = await setup(t, () => {
    if (deferred) return;
    deferred = true;
    return { error: 'busy', waitMs: 4000 };
  });
  await until(() => deferred && !statuses().includes('loading'));
  await pause(100);
  clickRate(document, 2);
  await until(() => calls.length > 0);
  assert.deepEqual(calls[0], ['lookup', 'click', '2027-02-11']);
  await until(() => calls.length === 2);
  assert.deepEqual(calls[1], ['lookup', 'visible', '2027-02-10']);
});

test('a second click does not jump past a manual fare waiting for the worker', async (t) => {
  const attempts: string[] = [];
  const { document, visible, calls, statuses, scroll } = await setup(t, (q) => {
    attempts.push(q.date);
    if (attempts.length === 1) return { error: 'busy', waitMs: 300 };
    return;
  });
  visible.add('12');
  scroll();
  clickRate(document, 2);
  await until(() => statuses()[2] === 'next');
  clickRate(document, 3);
  await until(() => calls.length >= 2);
  assert.deepEqual(calls.slice(0, 2), [
    ['lookup', 'click', '2027-02-11'],
    ['lookup', 'click', '2027-02-12'],
  ]);
});

test('click during an automatic busy reply is handed to the worker under manual limits', async (t) => {
  const first = heldLookup();
  const { document, statuses, calls } = await setup(t, (q) =>
    q.date.endsWith('-10') ? first.promise : undefined,
  );
  await until(() => statuses().includes('loading'));
  clickRate(document, 2);
  first.resolve({ error: 'busy', waitMs: 4000 });
  await pause(350);
  assert.deepEqual(calls, [['lookup', 'click', '2027-02-11']]);
});

test('a missing worker reply releases the active badge and a late response cannot overwrite a retry', async (t) => {
  const advance = queueClock(t);
  const lost = heldLookup();
  let lookups = 0;
  const { rates, statuses, document, calls } = await setup(t, (q) => {
    if (q.date.endsWith('-10') && ++lookups === 1) return lost.promise;
    return;
  });
  await advance(100);
  assert.equal(statuses()[1], 'loading');
  await advance(14900);
  assert.equal(statuses()[1], 'loading');
  await advance(1800);
  assert.equal(statuses()[1], 'loading', 'allow the worker to report its 15 second timeout');
  await advance(300);
  await advance(100);
  assert.deepEqual(statuses(), ['queued', 'queued', 'priced', 'queued']);
  assert.deepEqual(rates(), ['…', '…', '1.15¢/pt*', '…']);
  assert.deepEqual(calls, [['lookup', 'visible', '2027-02-11']]);
  clickRate(document, 0);
  await advance(100);
  lost.resolve({ error: 'timeout' });
  await advance(100);
  assert.equal(lookups, 2);
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.32¢/pt*', '1.15¢/pt*', '…']);
});

test('an unstarted manual request survives a tab switch without a false failure', async (t) => {
  let switched = false;
  const { window, document, rates, statuses, calls } = await setup(t, (_q, doc) => {
    if (switched) return;
    switched = true;
    Object.assign(doc, { hidden: true });
    doc.hasFocus = () => false;
    return { error: 'busy', waitMs: 600 };
  });
  clickRate(document, 2);
  await until(() => switched && !statuses().includes('loading'));
  assert.equal(statuses()[2], 'next');
  assert.equal(rates()[2], '…');
  const hint =
    document.querySelector('.pl-rate[data-status="next"]')?.getAttribute('aria-label') ?? '';
  assert.match(hint, /Automatic checks.*this page.*switch tabs/);
  assert.doesNotMatch(hint, /Finishing|Shift Enter/);
  assert.equal(calls.length, 0);
  Object.assign(document, { hidden: false });
  document.hasFocus = () => true;
  window.dispatchEvent(new window.Event('focus'));
  await until(() => calls.length === 2);
  assert.deepEqual(calls, [
    ['lookup', 'click', '2027-02-11'],
    ['lookup', 'visible', '2027-02-10'],
  ]);
});

test('explicit empty results end promptly and let the next route proceed', async (t) => {
  const { document, rates, calls } = await setup(t, (q) =>
    q.date.endsWith('-10') ? { error: 'no-results' } : undefined,
  );
  await until(() => calls.length === 1);
  assert.deepEqual(rates(), ['No fare', 'No fare', '1.15¢/pt*', '…']);
  assert.match(
    document.querySelector('.pl-rate')?.getAttribute('aria-label') ?? '',
    /No matching flights found/,
  );
});

test('busy checks keep the dots in place and a slow accepted retry marks one active lookup', async (t) => {
  const loaders: number[] = [];
  const { promise, resolve } = heldLookup();
  const { rates, statuses, visible } = await setup(t, (_q, doc) => {
    loaders.push(doc.querySelectorAll('.pl-rate[data-status="loading"]').length);
    if (loaders.length < 3) return { error: 'busy', waitMs: 50 };
    return promise;
  });
  visible.delete('11');
  await until(() => loaders.length === 3 && statuses().includes('loading'));
  assert.deepEqual(loaders, [1, 0, 0]);
  assert.deepEqual(statuses(), ['shared', 'loading', 'queued', 'queued']);
  assert.deepEqual(rates(), Array(4).fill('…'));
  resolve({ error: 'timeout' });
  await until(() => !statuses().includes('loading'));
  assert.deepEqual(statuses(), Array(4).fill('queued'));
  assert.deepEqual(rates(), Array(4).fill('…'));
  assert.equal(loaders.length, 3);
});

test('refocus restores missed local prices during a worker delay without another lookup', async (t) => {
  let lookups = 0;
  let reads = 0;
  const { window, document, rates } = await setup(
    t,
    (_q, doc) => {
      lookups++;
      Object.assign(doc, { hidden: true });
      doc.hasFocus = () => false;
      return { error: 'busy', waitMs: 1300 };
    },
    (queries) => {
      if (++reads === 1) return null;
      return cachedPrices(queries);
    },
  );
  await until(() => reads === 1 && document.hidden);
  Object.assign(document, { hidden: false });
  document.hasFocus = () => true;
  document.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('focus'));
  await until(() => rates()[2] === '1.15¢/pt*');
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.32¢/pt*', '1.15¢/pt*', '…']);
  assert.equal(reads, 2);
  assert.equal(lookups, 1);
});

function cachedPrices(queries: Query[], cash = 132) {
  const quote = {
    offer: { cash, seller: 'American', fare: 'Basic Economy', time: '7:52 AM', stops: 0 },
    expires: Date.now() + 900000,
  };
  return { quotes: Object.fromEntries(queries.map((q) => [key(q), quote])) };
}

test('a later wider search can recover a matching failed quote without a repeat trip to Flights', async (t) => {
  const first = heldLookup();
  const queries: number[] = [];
  const reads: number[] = [];
  const { document, rates } = await setup(
    t,
    (q) => {
      queries.push(q.stops);
      if (q.stops === 1) return first.promise;
      return {
        offer: { cash: 132, seller: 'American', fare: 'Main Cabin', time: '7:52 AM', stops: 1 },
        expires: Date.now() + 900000,
      };
    },
    (batch) => {
      reads.push(...batch.map((q) => q.stops));
      return queries.includes(2) ? cachedPrices(batch) : { quotes: {} };
    },
    row(10, 'Alaska', '10k').replace('Direct', '1 stop') + row(10).replace('Direct', '2 stops'),
  );
  clickRate(document, 0);
  await until(() => reads.length === 1);
  assert.deepEqual(reads, [2]);
  first.resolve({ error: 'timeout' });
  await until(() => rates()[1] === '1.15¢/pt*');
  await pause(200);
  assert.deepEqual(queries, [1, 2]);
  assert.deepEqual(reads, [2, 1]);
  assert.deepEqual(rates(), ['1.32¢/pt*', '1.15¢/pt*']);
});

const nonstopQuery: Query = {
  from: 'LGA',
  to: 'MIA',
  date: '2027-02-10',
  cabin: 'economy',
  stops: 0,
};
const nonstopFare = () => ({
  offer: { cash: 132, seller: 'American', fare: 'Main Cabin', time: '7:52 AM', stops: 0 },
  expires: Date.now() + 900_000,
});
const connectingRow = (points = '20k') => row(10, 'Alaska', points).replace('Direct', '1 stop');

function queueClock(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  return async (ms = 100) => {
    // Let the worker response and the next dispatch run between timer ticks.
    while (ms > 0) {
      const step = Math.min(ms, 100);
      t.mock.timers.tick(step);
      await tick();
      ms -= step;
    }
  };
}

test('two visible fares overlap after half a second, share duplicates and finish independently', async (t) => {
  const advance = queueClock(t);
  const first = heldLookup();
  const second = heldLookup();
  const { visible, scroll, lookups, rates, statuses } = await setup(t, (q) => {
    if (q.date.endsWith('-10')) return first.promise;
    if (q.date.endsWith('-11')) return second.promise;
    return;
  });
  await advance(60);
  assert.deepEqual(statuses(), ['shared', 'loading', 'queued', 'queued']);
  visible.add('12');
  scroll();
  await advance(499);
  assert.equal(lookups.length, 1);
  await advance(300);
  assert.deepEqual(statuses(), ['shared', 'loading', 'loading', 'queued']);
  assert.deepEqual(rates(), Array(4).fill('…'));
  await advance(3000);
  scroll();
  await advance(400);
  assert.equal(lookups.length, 2, 'a third visible day must wait for a free slot');

  const fare = nonstopFare();
  second.resolve({ ...fare, offer: { ...fare.offer, cash: 230 } });
  await advance(500);
  assert.deepEqual(rates(), ['…', '…', '2.00¢/pt*', '1.15¢/pt*']);
  first.resolve(fare);
  await advance(500);
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.32¢/pt*', '2.00¢/pt*', '1.15¢/pt*']);
  assert.deepEqual(
    lookups.map(({ q }) => q.date.slice(-2)),
    ['10', '11', '12'],
  );
});

test('filtering can release one obsolete check only after the reader confirms', async (t) => {
  const advance = queueClock(t);
  const first = heldLookup(),
    second = heldLookup();
  const { body, visible, scroll, lookups, retired, rates } = await setup(t, (q) => {
    if (q.date.endsWith('-10')) return first.promise;
    if (q.date.endsWith('-11')) return second.promise;
    return;
  });
  await advance(60);
  await advance(2500);
  assert.equal(lookups.length, 2);
  visible.delete('11');
  visible.add('12');
  scroll();
  await advance(2800);
  assert.deepEqual(retired, [], 'scrolling alone preserves active checks');
  body.querySelector('tr[data-day="11"]')?.remove();
  await tick();
  await advance(300);
  assert.deepEqual(retired, [], 'allow the table to redraw');
  await advance(400);
  scroll();
  await advance(600);
  assert.deepEqual(retired, [lookups[1]?.requestId]);
  assert.equal(lookups.length, 2, 'still waiting for the reader');
  second.resolve({ error: 'cleared' });
  await tick();
  await advance(100);
  assert.deepEqual(
    lookups.map(({ q }) => q.date.slice(-2)),
    ['10', '11', '12'],
  );
  assert.deepEqual(rates(), ['…', '…', '1.15¢/pt*']);
  first.resolve(nonstopFare());
  await advance(4000);
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.32¢/pt*', '1.15¢/pt*']);
  assert.equal(lookups.length, 3);
});

test('a filter leaving only a retry wakes when its delay expires, even with both slots occupied', async (t) => {
  const advance = queueClock(t);
  const first = heldLookup(),
    second = heldLookup();
  let missedAt = 0;
  const { visible, scroll, body, retired, lookups, rates } = await setup(t, (q) => {
    if (q.date.endsWith('-10')) return first.promise;
    if (q.date.endsWith('-11')) return second.promise;
    missedAt = Date.now();
    return { error: 'timeout' };
  });
  visible.clear();
  visible.add('12');
  scroll();
  await advance(3400);
  assert.equal(lookups.length, 2);
  const due = missedAt + 10_000;
  visible.add('10');
  visible.add('11');
  scroll();
  await advance(3000);
  assert.equal(lookups.length, 4);
  body.querySelector('tr[data-day="11"]')?.remove();
  await tick();
  await advance(due - Date.now() - 1);
  assert.deepEqual(retired, []);
  await advance(1);
  assert.deepEqual(retired, [lookups[3]?.requestId]);
  assert.deepEqual(rates(), ['…', '…', '…']);
  second.resolve({ error: 'cleared' });
  first.resolve(nonstopFare());
  await advance(200);
  assert.equal(lookups[4]?.q.date, '2027-02-12');
});

test('a replacement program with a different stop limit still needs the active comparison', async (t) => {
  const advance = queueClock(t);
  const first = heldLookup(),
    second = heldLookup();
  const { body, visible, scroll, retired, lookups } = await setup(t, (q) => {
    if (q.date.endsWith('-10')) return first.promise;
    if (q.date.endsWith('-11')) return second.promise;
    return;
  });
  await advance(2600);
  assert.equal(lookups.length, 2);
  body.querySelector('tr[data-day="11"]')?.remove();
  body.insertAdjacentHTML('beforeend', row(11, 'SkyMiles').replace('Direct', '1 stop'));
  visible.add('12');
  await tick();
  await advance(200);
  scroll();
  await advance(3000);
  assert.deepEqual(retired, []);
  first.resolve(nonstopFare());
  second.resolve(nonstopFare());
  await advance(200);
});

test('a duplicate in another tab defers all its stop limits while Business can start', async (t) => {
  const advance = queueClock(t);
  let blocked = true;
  const { lookups, rates, document } = await setup(
    t,
    (q) => {
      if (q.cabin === 'economy' && blocked)
        return { error: 'busy', marketBusy: true, waitMs: 1200 };
      return;
    },
    undefined,
    row(10) + connectingRow() + row(10, 'American', '25k').replace('economy', 'business'),
  );
  await advance(60);
  await advance(50);
  assert.deepEqual(
    lookups.map(({ q }) => [q.cabin, q.stops]),
    [
      ['economy', 1],
      ['business', 0],
    ],
  );
  assert.deepEqual(rates(), ['…', '…', '0.53¢/pt*']);
  clickRate(document, 0);
  await advance(1149);
  assert.equal(lookups.length, 2, 'even a click waits for the duplicate market');
  blocked = false;
  await advance(1);
  assert.equal(lookups[2]?.trigger, 'click');
  assert.equal(lookups[2]?.q.stops, 0);
  await advance(100);
  assert.deepEqual(rates(), ['1.15¢/pt*', '0.66¢/pt*', '0.53¢/pt*']);
});

test('a timed cooldown still applies when another lookup completes', async (t) => {
  const advance = queueClock(t);
  const first = heldLookup();
  let attempts = 0;
  const { lookups } = await setup(t, (q) => {
    if (q.date.endsWith('-10')) return first.promise;
    if (++attempts === 1) return { error: 'busy', waitMs: 1200 };
    return;
  });
  await advance(60);
  await advance(500);
  assert.equal(lookups.length, 2);
  first.resolve(nonstopFare());
  await tick();
  await advance(1199);
  assert.equal(lookups.length, 2);
  await advance(1);
  assert.equal(lookups.length, 3);
});

test('a second slot can price business while economy waits for a wider stop limit', async (t) => {
  const advance = queueClock(t);
  const wider = heldLookup();
  let confirmed = false;
  const { lookups, rates } = await setup(
    t,
    (q) => (q.stops === 1 ? wider.promise : undefined),
    (queries) => (confirmed ? cachedPrices(queries) : { quotes: {} }),
    row(10) + connectingRow() + row(10, 'American', '25k').replace('economy', 'business'),
  );
  await advance(6000);
  assert.deepEqual(
    lookups.map(({ q }) => [q.cabin, q.stops]),
    [
      ['economy', 1],
      ['business', 0],
    ],
  );
  assert.deepEqual(rates(), ['…', '…', '0.53¢/pt*']);
  confirmed = true;
  wider.resolve(nonstopFare());
  await advance(500);
  assert.deepEqual(rates(), ['1.15¢/pt*', '0.66¢/pt*', '0.53¢/pt*']);
  assert.equal(lookups.length, 2, 'the confirmed nonstop can fill both economy awards');
});

test('a queued click keeps its priority after the window loses focus', async (t) => {
  const advance = queueClock(t);
  const first = heldLookup();
  const second = heldLookup();
  const { visible, scroll, document, lookups, rates } = await setup(t, (q) => {
    if (q.date.endsWith('-10')) return first.promise;
    if (q.date.endsWith('-12')) return second.promise;
    return;
  });
  await advance();
  visible.add('12');
  scroll();
  clickRate(document, 3);
  await advance(400);
  assert.equal(lookups.length, 1, 'manual checks also respect launch spacing');
  switchAway(document, false);
  await advance(40);
  assert.equal(lookups.length, 1);
  await advance(600);
  assert.deepEqual(
    lookups.map(({ trigger, q }) => [trigger, q.date.slice(-2)]),
    [
      ['visible', '10'],
      ['click', '12'],
    ],
  );
  assert.deepEqual(rates(), Array(4).fill('…'));
  second.resolve(nonstopFare());
  first.resolve(nonstopFare());
  await advance(3000);
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.32¢/pt*', '1.15¢/pt*', '1.15¢/pt*']);
});

test('both interrupted checks resume automatically when the shared cooldown ends', async (t) => {
  const advance = queueClock(t);
  const challenged = heldLookup();
  const sibling = heldLookup();
  let paused = false;
  const { document, lookups, rates } = await setup(
    t,
    (q) => {
      if (paused) return;
      return q.date.endsWith('-10') ? challenged.promise : sibling.promise;
    },
    undefined,
    row(10) + row(11),
  );
  await advance(3000);
  assert.equal(lookups.length, 2);
  paused = true;
  const until = Date.now() + 900_000;
  challenged.resolve({ error: 'blocked', until });
  sibling.resolve({ error: 'blocked', until });
  await advance();
  assert.deepEqual(rates(), ['', '']);
  clickRate(document, 1);
  t.mock.timers.tick(899_000);
  await tick();
  assert.equal(lookups.length, 2);
  await advance(1600);
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.15¢/pt*']);
  assert.deepEqual(
    lookups.map(({ q }) => q.date.slice(-2)),
    ['10', '11', '10', '11'],
  );
});

test('duplicate programs share two timed retries, then wait for a price clear', async (t) => {
  const advance = queueClock(t);
  const { document, lookups, rates, changed } = await setup(
    t,
    () => ({ error: 'timeout' }),
    undefined,
    row(10) + row(10, 'Alaska', '10k'),
  );
  await advance();
  assert.deepEqual(rates(), ['…', '…']);
  for (const chip of document.querySelectorAll<HTMLElement>('.pl-rate')) {
    assert.equal(chip.dataset.status, 'queued');
    const hint = chip.getAttribute('aria-label') ?? '';
    assert.match(hint, /automatically/i);
    assert.match(hint, /in time|timed out/i);
  }
  await advance(2900);
  assert.equal(lookups.length, 1);
  await advance(300);
  assert.equal(lookups.length, 2);
  assert.deepEqual(rates(), ['…', '…']);
  await advance(9700);
  assert.equal(lookups.length, 2);
  await advance(500);
  assert.deepEqual(rates(), ['Retry', 'Retry']);
  await advance(20_000);
  assert.deepEqual(
    lookups.map(({ trigger }) => trigger),
    ['visible', 'visible', 'visible'],
  );
  changed({ cleared: { newValue: Date.now() } }, 'local');
  await advance(500);
  assert.deepEqual(rates(), ['…', '…']);
  assert.equal(lookups.length, 4);
  await advance(3500);
  assert.equal(lookups.length, 5, 'clearing prices restores the full retry budget');
});

test('a manual click during backoff runs immediately and consumes one remaining attempt', async (t) => {
  const advance = queueClock(t);
  const { document, lookups, rates } = await setup(
    t,
    () => ({ error: 'timeout' }),
    undefined,
    row(10),
  );
  await advance();
  clickRate(document, 0);
  await advance();
  assert.deepEqual(
    lookups.map(({ trigger }) => trigger),
    ['visible', 'click'],
  );
  assert.deepEqual(rates(), ['…']);
  await advance(9500);
  assert.equal(lookups.length, 2);
  await advance(900);
  assert.deepEqual(rates(), ['Retry']);
  await advance(20_000);
  assert.deepEqual(
    lookups.map(({ trigger }) => trigger),
    ['visible', 'click', 'visible'],
  );
});

test('when several retries are due the earliest deadline wins even after a resort', async (t) => {
  const advance = queueClock(t);
  let misses = 2;
  const { document, rates, lookups } = await setup(
    t,
    () => (misses-- > 0 ? { error: 'timeout' } : undefined),
    undefined,
    row(10) + row(11),
  );
  await advance(500);
  assert.equal(lookups.length, 2);
  const first = document.querySelector('tr');
  assert.ok(first);
  const rect = first.getBoundingClientRect();
  first.getBoundingClientRect = () => ({ ...rect, y: 180, top: 180, bottom: 212 });
  // Simulate timer throttling so both deadlines have passed when the queue wakes.
  t.mock.timers.tick(4000);
  await advance(800);
  assert.deepEqual(
    lookups.map(({ q }) => q.date.slice(-2)),
    ['10', '11', '10', '11'],
  );
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.15¢/pt*']);
});

test('a due retry waits offscreen and a successful price resets the next retry budget', async (t) => {
  const advance = queueClock(t);
  let attempts = 0;
  const { visible, scroll, lookups, rates } = await setup(
    t,
    () =>
      ++attempts === 2 ? { ...nonstopFare(), expires: Date.now() + 1000 } : { error: 'failed' },
    undefined,
    row(10),
  );
  await advance();
  visible.delete('10');
  scroll();
  await advance(15_000);
  assert.equal(lookups.length, 1);
  visible.add('10');
  scroll();
  await advance(600);
  assert.deepEqual(rates(), ['1.15¢/pt*']);
  assert.equal(lookups.length, 2);
  await advance(1200);
  scroll();
  await advance(16_000);
  assert.equal(lookups.length, 5, 'the expired price gets a fresh three-attempt budget');
  assert.deepEqual(rates(), ['Retry']);
  assert.ok(lookups.every(({ trigger }) => trigger === 'visible'));
});

for (const [error, directFirst] of [
  ['timeout', true],
  ['timeout', false],
] as const) {
  test(`a nonstop quote arriving ${directFirst ? 'before' : 'after'} a connecting ${error} supplies a labeled, clickable comparison`, async (t) => {
    const advance = queueClock(t);
    const queries: number[] = [];
    const direct = nonstopFare();
    const connecting = heldLookup();
    const { rates, statuses, opened, document, window } = await setup(
      t,
      (q) => {
        queries.push(q.stops);
        return q.stops === 0 ? direct : connecting.promise;
      },
      undefined,
      row(10) + connectingRow(directFirst ? '20k' : '10k'),
    );
    if (directFirst) clickRate(document, 0);
    await advance();
    if (directFirst) await advance();
    assert.equal(statuses()[1], directFirst ? 'priced' : 'loading');
    assert.equal(rates()[1], directFirst ? '0.66¢/pt*' : '…');
    assert.ok(queries.includes(1), 'the original comparison still runs');
    connecting.resolve({ error });
    await tick();
    await advance(1000);
    assert.equal(statuses()[1], 'priced', 'the confirmed nonstop qualifies while the retry waits');
    assert.deepEqual(rates(), ['1.15¢/pt*', directFirst ? '0.66¢/pt*' : '1.32¢/pt*']);
    assert.match(
      document.querySelectorAll('.pl-rate')[1]?.getAttribute('aria-label') ?? '',
      /Nonstop comparison.*Checking for a cheaper connecting fare/,
    );
    await advance(4000);
    assert.equal(
      rates()[1],
      directFirst ? '0.66¢/pt*' : '1.32¢/pt*',
      'two misses allow a verified alternative',
    );
    await advance(10_000);
    assert.deepEqual(rates(), ['1.15¢/pt*', directFirst ? '0.66¢/pt*' : '1.32¢/pt*']);
    const chips = document.querySelectorAll('.pl-rate');
    assert.doesNotMatch(chips[0]?.getAttribute('aria-label') ?? '', /Nonstop comparison/);
    assert.match(chips[1]?.getAttribute('aria-label') ?? '', /Nonstop comparison/);
    assert.doesNotMatch(chips[1]?.getAttribute('aria-label') ?? '', /Checking for a cheaper/);
    const host = chips[1]?.closest('button');
    assert.ok(host);
    const enter = new window.Event('pointerenter');
    Object.defineProperty(enter, 'isTrusted', { value: true });
    host.dispatchEvent(enter);
    await advance(400);
    const hover = document.querySelector('.pl-float')?.textContent ?? '';
    assert.match(hover, /Nonstop comparison/);
    assert.match(hover, /\$132 USD/);
    clickRate(document, 1);
    await advance(500);
    assert.deepEqual(opened, [
      { type: 'openComparison', q: nonstopQuery, expires: direct.expires },
    ]);
    assert.deepEqual(queries, directFirst ? [0, 1, 1] : [1, 0, 1]);
  });
}

test('an interrupted first check does not count as an unconfirmed connecting fare', async (t) => {
  const advance = queueClock(t);
  let attempts = 0;
  const { rates, lookups } = await setup(
    t,
    (q) => {
      if (!q.stops) return nonstopFare();
      if (++attempts === 1) return { error: 'failed' };
      if (attempts === 2) return { error: 'timeout' };
      return {
        offer: { ...nonstopFare().offer, cash: 98, stops: 1 },
        expires: Date.now() + 900_000,
      };
    },
    undefined,
    row(10) + connectingRow(),
  );
  await advance(1000);
  assert.deepEqual(rates(), ['1.15¢/pt*', '…'], 'interruption alone never shows a comparison');
  await advance(4000);
  assert.deepEqual(
    rates(),
    ['1.15¢/pt*', '0.66¢/pt*'],
    'the first actual miss allows a comparison',
  );
  await advance(10_000);
  assert.deepEqual(rates(), ['1.15¢/pt*', '0.49¢/pt*']);
  assert.deepEqual(
    lookups.map(({ q }) => q.stops),
    [1, 0, 1, 1],
  );
});

test('nonstop comparisons require the exact departure, arrival, day and cabin', async (t) => {
  const advance = queueClock(t);
  const queries: string[] = [];
  const connecting = connectingRow();
  const { rates, opened, document } = await setup(
    t,
    (q) => {
      queries.push(key(q));
      return q.stops === 0 ? nonstopFare() : { error: 'timeout' };
    },
    undefined,
    row(10) +
      connecting.replace('LGA', 'JFK') +
      connecting.replace('MIA', 'FLL') +
      connecting.replace('Feb 10', 'Feb 11') +
      connecting.replace('economy', 'business'),
  );
  await advance(17_000);
  assert.deepEqual(rates(), ['1.15¢/pt*', 'Retry', 'Retry', 'Retry', 'Retry']);
  assert.equal(new Set(queries).size, 5);
  assert.equal(queries.length, 13);
  for (const id of new Set(queries)) {
    assert.equal(queries.filter((k) => k === id).length, id === key(nonstopQuery) ? 1 : 3);
  }
  clickRate(document, 3);
  await advance();
  assert.equal(queries.at(-1), key({ ...nonstopQuery, date: '2027-02-11', stops: 1 }));
  assert.deepEqual(opened, []);
});

for (const stops of [0, 1]) {
  test(`a failed nonstop search ${stops ? 'rejects a connection' : 'reuses a nonstop fare'} from a wider search`, async (t) => {
    const advance = queueClock(t);
    const quote = nonstopFare();
    quote.offer.stops = stops;
    const { document, rates, lookups, opened } = await setup(
      t,
      (q) => (q.stops === 0 ? { error: 'timeout' } : quote),
      undefined,
      row(10) + connectingRow(),
    );
    await advance(5000);
    assert.deepEqual(rates(), ['…', '0.66¢/pt*']);
    await advance(10_000);
    assert.deepEqual(rates(), [stops === 0 ? '1.15¢/pt*' : 'Retry', '0.66¢/pt*']);
    if (!stops) {
      clickRate(document, 0);
      await advance();
      assert.deepEqual(opened, [
        { type: 'openComparison', q: { ...nonstopQuery, stops: 1 }, expires: quote.expires },
      ]);
    } else assert.deepEqual(opened, []);
    assert.deepEqual(
      lookups.map(({ q }) => q.stops),
      [1, 0, 0, 0],
    );
    assert.ok(lookups.every(({ trigger }) => trigger === 'visible'));
  });
}

for (const [error, label] of [
  ['blocked', ''],
  ['no-match', 'No fare'],
  ['invalid', 'No fare'],
  ['failed', 'Retry'],
  ['no-results', 'No fare'],
] as const) {
  test(`a nonstop fare does not mask the connecting check outcome of ${error}`, async (t) => {
    const advance = queueClock(t);
    const queries: number[] = [];
    const { rates, document, opened } = await setup(
      t,
      (q) => {
        queries.push(q.stops);
        return q.stops === 0 ? nonstopFare() : { error };
      },
      undefined,
      row(10) + connectingRow(),
    );
    clickRate(document, 0);
    await advance(16_000);
    assert.deepEqual(rates(), ['1.15¢/pt*', label]);
    assert.doesNotMatch(
      document.querySelectorAll('.pl-rate')[1]?.getAttribute('aria-label') ?? '',
      /Nonstop comparison/,
    );
    assert.deepEqual(queries, label === 'Retry' ? [0, 1, 1, 1] : [0, 1]);
    assert.deepEqual(opened, []);
  });
}

for (const error of ['timeout', 'unavailable'] as const)
  test(`a cheaper connecting fare recovered after ${error} keeps its price and itinerary`, async (t) => {
    const advance = queueClock(t);
    const queries: number[] = [];
    const direct = nonstopFare();
    const retry = heldLookup();
    const connecting = {
      offer: { ...direct.offer, cash: 98, stops: 1 },
      expires: direct.expires + 1000,
    };
    const { rates, document, opened } = await setup(
      t,
      (q) => {
        queries.push(q.stops);
        if (queries.length === 1) return { error };
        return q.stops === 0 ? direct : retry.promise;
      },
      undefined,
      row(10) + connectingRow(),
    );
    await advance(1000);
    assert.deepEqual(rates(), ['1.15¢/pt*', '0.66¢/pt*']);
    await advance(3500);
    assert.deepEqual(
      rates(),
      ['1.15¢/pt*', '0.66¢/pt*'],
      'keep the nonstop clickable during the retry',
    );
    clickRate(document, 1);
    await advance();
    assert.deepEqual(opened, [
      { type: 'openComparison', q: nonstopQuery, expires: direct.expires },
    ]);
    retry.resolve(connecting);
    await advance();
    assert.deepEqual(rates(), ['1.15¢/pt*', '0.49¢/pt*']);
    assert.doesNotMatch(
      document.querySelectorAll('.pl-rate')[1]?.getAttribute('aria-label') ?? '',
      /Nonstop comparison/,
    );
    clickRate(document, 1);
    await advance(500);
    assert.deepEqual(opened, [
      { type: 'openComparison', q: nonstopQuery, expires: direct.expires },
      { type: 'openComparison', q: { ...nonstopQuery, stops: 1 }, expires: connecting.expires },
    ]);
    assert.deepEqual(queries, [1, 0, 1]);
  });

test('a delayed cache reply cannot replace a price already restored on focus', async (t) => {
  const active = heldLookup();
  let release: (() => void) | undefined;
  const { window, rates, statuses } = await setup(
    t,
    () => active.promise,
    (queries) => {
      if (release) return cachedPrices(queries);
      const stale = cachedPrices(queries, 250);
      return new Promise((resolve) => {
        release = () => resolve(stale);
      });
    },
  );
  await until(() => !!release);
  window.dispatchEvent(new window.Event('focus'));
  await until(() => rates()[2] === '1.15¢/pt*');
  assert.ok(release);
  release();
  active.resolve({ error: 'timeout' });
  await until(() => !statuses().includes('loading'));
  assert.equal(rates()[0], '…');
  assert.equal(rates()[2], '1.15¢/pt*');
});

test('a disconnected worker can restore a late cached result on focus without retrying live', async (t) => {
  let lookups = 0;
  const { window, rates, visible } = await setup(
    t,
    () => {
      lookups++;
      return Promise.reject(new Error('Message channel closed'));
    },
    cachedPrices,
  );
  visible.delete('11');
  await until(() => lookups === 1);
  window.dispatchEvent(new window.Event('focus'));
  await until(() => rates()[0] === '1.15¢/pt*');
  assert.equal(lookups, 1);
});

test('only the clicked program is promoted when two programs share a fare', async (t) => {
  const first = heldLookup();
  const second = heldLookup();
  const { document, rates, statuses } = await setup(t, (q) =>
    q.date.endsWith('-11') ? first.promise : second.promise,
  );
  clickRate(document, 2);
  clickRate(document, 0);
  await until(() => statuses()[0] === 'next');
  assert.deepEqual(statuses(), ['next', 'queued', 'loading', 'queued']);
  assert.deepEqual(rates(), Array(4).fill('…'));
  first.resolve({ error: 'timeout' });
  await until(() => statuses()[0] === 'loading');
  assert.deepEqual(statuses(), ['loading', 'shared', 'queued', 'queued']);
  assert.deepEqual(rates(), Array(4).fill('…'));
  second.resolve({ error: 'timeout' });
  await until(() => !statuses().includes('loading'));
  assert.deepEqual(rates(), Array(4).fill('…'));
});

test('scrolling past a manual request promotes the next visible click', async (t) => {
  const { promise, resolve } = heldLookup();
  const { document, rates, statuses, visible, scroll, calls } = await setup(t, (q) =>
    q.date.endsWith('-10') ? promise : undefined,
  );
  visible.add('12');
  scroll();
  await until(() => statuses().includes('loading'));
  clickRate(document, 2);
  clickRate(document, 3);
  await until(() => statuses()[2] === 'next');
  visible.delete('11');
  scroll();
  await until(() => statuses()[3] === 'next');
  assert.equal(statuses()[2], 'queued');
  assert.equal(rates()[2], '…');
  resolve({ error: 'timeout' });
  await until(() => rates()[3] === '1.15¢/pt*');
  assert.deepEqual(calls, [['lookup', 'click', '2027-02-12']]);
});

test('Retry stays visible after three attempts until a click restarts the shared lookup', async (t) => {
  const advance = queueClock(t);
  const retry = heldLookup();
  let tries = 0;
  const { document, lookups, rates, opened } = await setup(
    t,
    () => (++tries <= 3 ? { error: 'timeout' } : retry.promise),
    undefined,
    row(10) + row(10, 'Alaska', '10k'),
  );
  await advance(16000);
  assert.deepEqual(rates(), ['Retry', 'Retry']);
  for (const chip of document.querySelectorAll('.pl-rate'))
    assert.match(
      chip.getAttribute('aria-label') ?? '',
      /No price after 3 attempts.*Click to retry/i,
    );
  await advance(30000);
  assert.equal(lookups.length, 3);
  clickRate(document, 1);
  await advance(150);
  assert.deepEqual(rates(), ['…', '…']);
  assert.deepEqual(
    lookups.map((l) => l.trigger),
    ['visible', 'visible', 'visible', 'click'],
  );
  assert.deepEqual(opened, []);
  retry.resolve(nonstopFare());
  await advance(500);
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.32¢/pt*']);
});

test('one dismissible provider notice replaces repeated row warnings, preserves cash, and the affected row resumes', async (t) => {
  const advance = queueClock(t);
  let blocked = true;
  const { rates, document, lookups } = await setup(t, (query) => {
    if (query.date.endsWith('11') && blocked) {
      blocked = false;
      return { error: 'blocked', reason: 'rate', until: Date.now() + 6000 };
    }
    return;
  });
  await advance(500);
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.32¢/pt*', '', '']);
  assert.equal(document.querySelectorAll('.pl-notice').length, 1);
  assert.match(
    document.querySelector('.pl-notice [role=status]')!.textContent!,
    /limited.*resume at/,
  );
  assert.equal(document.body.textContent!.includes('Paused'), false);
  document.querySelector<HTMLButtonElement>('.pl-notice button')!.click();
  await advance(2000);
  assert.equal(document.querySelector('.pl-notice'), null);
  assert.equal(lookups.length, 2);
  await advance(5000);
  assert.equal(lookups.length, 3);
  assert.equal(lookups[2]!.q.date, '2027-02-11');
  assert.equal(rates()[2], '1.15¢/pt*');
});

test('a dense viewport drains more than one cache batch while the first network request is pending', async (t) => {
  const advance = queueClock(t);
  const first = heldLookup();
  const chunks: number[] = [];
  const rows = Array.from({ length: 70 }, (_, i) => {
    const airport = 'X' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26));
    return row(10).replace('MIA', airport);
  }).join('');
  const { lookups, rates } = await setup(
    t,
    () => first.promise,
    (queries) => {
      chunks.push(queries.length);
      return cachedPrices(queries);
    },
    rows,
  );
  await advance(400);
  assert.deepEqual(chunks, [64, 5]);
  assert.equal(rates().filter((r) => r === '1.15¢/pt*').length, 69);
  assert.equal(lookups.length, 1);
  first.resolve({ error: 'cleared' });
});

test('the current results page loads without scrolling and skips CSS-hidden and filtered rows', async (t) => {
  const advance = queueClock(t);
  const rows = row(12) + row(10) + row(11) + row(13).replace('<tr ', '<tr hidden ') + row(14);
  const { body, rates, calls, scroll } = await setup(t, undefined, undefined, rows);
  const table = body.closest('table')!;
  const bounds = table.getBoundingClientRect();
  table.getBoundingClientRect = () => ({ ...bounds, top: 60, bottom: 1400, height: 1340 });
  const hidden = body.querySelector<HTMLElement>(
    'tr[data-day="14"] [data-slot="cabin-price-badge"]',
  )!;
  hidden.checkVisibility = () => false;
  await advance(500);
  assert.deepEqual(
    calls.map(([, , date]) => date.slice(-2)),
    ['10', '11', '12'],
  );
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.15¢/pt*', '1.15¢/pt*', '…', '…']);
  scroll();
  await advance(500);
  assert.equal(calls.length, 3);
});

test('an offscreen date does not interrupt a visible row with more than one cabin', async (t) => {
  const advance = queueClock(t);
  const rows = row(12) + row(10) + row(10).replace('economy', 'business');
  const { body, lookups } = await setup(t, undefined, undefined, rows);
  const table = body.closest('table')!;
  const bounds = table.getBoundingClientRect();
  table.getBoundingClientRect = () => ({ ...bounds, top: 60, bottom: 1400, height: 1340 });
  await advance(500);
  assert.deepEqual(
    lookups.map(({ q }) => [q.date.slice(-2), q.cabin]),
    [
      ['10', 'economy'],
      ['10', 'business'],
      ['12', 'economy'],
    ],
  );
});

test('a proven nonstop stays clickable during all three incomplete connecting checks', async (t) => {
  const advance = queueClock(t);
  const direct = nonstopFare();
  const { rates, document, opened, lookups } = await setup(
    t,
    (q) => (q.stops === 0 ? direct : { error: 'unavailable' }),
    undefined,
    row(10) + connectingRow(),
  );
  const label = () => document.querySelectorAll('.pl-rate')[1]?.getAttribute('aria-label') ?? '';
  await advance(2500);
  assert.deepEqual(rates(), ['1.15¢/pt*', '0.66¢/pt*']);
  assert.match(label(), /Nonstop comparison.*Checking for a cheaper connecting fare/);
  await advance(14000);
  assert.match(label(), /Nonstop comparison.*Connecting fare unavailable/);
  assert.deepEqual(
    lookups.map(({ q }) => q.stops),
    [1, 0, 1, 1],
  );
  clickRate(document, 1);
  await advance();
  assert.deepEqual(opened, [{ type: 'openComparison', q: nonstopQuery, expires: direct.expires }]);
});

test('JFK–Bangkok shows an eligible one-stop fare throughout a two-stop retry, with its own link and points calculation', async (t) => {
  const advance = queueClock(t);
  const one = connectingRow('50k').replace('LGA', 'JFK').replace('MIA', 'BKK');
  const both = one + one.replace('1 stop', '2 stops').replace('50k', '60k');
  const wide = heldLookup();
  const quote = nonstopFare();
  quote.offer.stops = 1;
  quote.offer.cash = 475;
  let attempts = 0;
  const { document, opened, rates, lookups } = await setup(
    t,
    (q) => (q.stops === 1 ? quote : ++attempts === 1 ? { error: 'unavailable' } : wide.promise),
    undefined,
    both,
  );
  await advance(2500);
  assert.deepEqual(
    lookups.map(({ q }) => q.stops),
    [2, 1, 2],
  );
  assert.deepEqual(rates(), ['0.95¢/pt*', '0.79¢/pt*']);
  const label = () => document.querySelectorAll('.pl-rate')[1]!.getAttribute('aria-label')!;
  assert.match(label(), /1 stop comparison.*Checking for a cheaper/);
  clickRate(document, 1);
  await advance();
  assert.deepEqual(opened, [
    {
      type: 'openComparison',
      q: { ...nonstopQuery, from: 'JFK', to: 'BKK', stops: 1 },
      expires: quote.expires,
    },
  ]);
  wide.resolve({ offer: { ...quote.offer, cash: 420, stops: 2 }, expires: quote.expires + 100 });
  await advance(300);
  assert.deepEqual(rates(), ['0.95¢/pt*', '0.70¢/pt*']);
  assert.doesNotMatch(label(), /1 stop comparison/);
});
