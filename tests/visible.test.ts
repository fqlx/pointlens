import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';
import type { Query, Trigger, LookupResult } from '../src/types.ts';

type Lookup = { type: 'lookup'; trigger: Trigger; q: Query };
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

async function until(check: () => boolean) {
  const deadline = Date.now() + 3000;
  while (!check() && Date.now() < deadline) await pause(20);
  assert.ok(check(), 'Expected a change in the visible queue');
}

async function setup(
  t: TestContext,
  intercept?: (query: Query, doc: Document) => LookupResult | Promise<LookupResult> | undefined,
) {
  const { window, document } = parseHTML(
    '<html><body><table><tbody></tbody></table></body></html>',
  );
  const body = document.querySelector('tbody');
  assert.ok(body);
  body.innerHTML = row(10) + row(10, 'Alaska', '10k') + row(11) + row(12);
  document.hasFocus = () => true;
  Object.assign(document, { hidden: false });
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
  type Notify = (change: { cleared: { newValue: number } }, area: 'local') => void;
  let changed: Notify = () => assert.fail('missing storage listener');
  let inFlight = 0,
    peak = 0;
  const chrome = {
    runtime: {
      async sendMessage(message: Lookup | { type: 'cached'; queries: Query[] }) {
        if (message.type === 'cached') return { quotes: {} };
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
    AbortController,
    URL,
    innerWidth: 1250,
    innerHeight: 800,
    IntersectionObserver,
    MutationObserver: window.MutationObserver,
    setTimeout,
    clearTimeout,
    setInterval() {},
  });
  vm.runInContext(bundle, context, { filename: 'content.js' });
  const rates = () => [...body.querySelectorAll('.pl-rate')].map((el) => el.textContent ?? '');
  async function expectLookups(days: number[]) {
    const deadline = Date.now() + 6000;
    while (calls.length < days.length && Date.now() < deadline) await pause(40);
    assert.deepEqual(
      [...calls].sort(),
      days.map((day) => ['lookup', 'visible', '2027-02-' + day]),
    );
    assert.equal(peak, 1, 'wait for the previous worker response before starting another lookup');
  }

  // A browser reports the initial intersections without a scroll or pointer event.
  observers.forEach((observer) => observer.notify());
  return { window, document, body, visible, scroll, expectLookups, rates, calls, changed };
}

test('tab switch during dispatch keeps all programs queued and resumes once on refocus', async (t) => {
  const requests: string[] = [];
  const { window, document, expectLookups, rates } = await setup(t, (q, doc) => {
    requests.push(q.date);
    if (requests.length !== 1) return;
    Object.assign(doc, { hidden: true });
    doc.hasFocus = () => false;
    assert.ok(doc.defaultView);
    doc.dispatchEvent(new doc.defaultView.Event('visibilitychange'));
    return { error: 'busy', waitMs: 400 };
  });
  await until(() => document.hidden);
  await pause(550);
  assert.deepEqual(requests, ['2027-02-10'], 'do not retry while the Seats tab is inactive');
  assert.ok(!rates().includes('Retry'), 'an unstarted search is not a failed fare');
  Object.assign(document, { hidden: false });
  document.hasFocus = () => true;
  document.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('focus'));
  await expectLookups([10, 11]);
  assert.deepEqual(requests, ['2027-02-10', '2027-02-10', '2027-02-11']);
  assert.deepEqual(rates().slice(0, 3), ['1.15¢/pt*', '1.32¢/pt*', '1.15¢/pt*']);
});

test('after tab takeover the queue resumes on refocus and one retry prices both programs', async (t) => {
  let cancelled = false;
  const { window, document, rates, calls, expectLookups } = await setup(t, (_q, doc) => {
    if (cancelled) return;
    cancelled = true;
    Object.assign(doc, { hidden: true });
    doc.hasFocus = () => false;
    assert.ok(doc.defaultView);
    doc.dispatchEvent(new doc.defaultView.Event('visibilitychange'));
    return { error: 'cancelled' };
  });
  await until(() => rates()[0] === 'Retry');
  assert.deepEqual(rates(), ['Retry', 'Retry', '', '']);
  assert.match(
    document.querySelector('.pl-rate')?.getAttribute('aria-label') ?? '',
    /became active/,
  );

  Object.assign(document, { hidden: false });
  document.hasFocus = () => true;
  document.dispatchEvent(new window.Event('visibilitychange'));
  window.dispatchEvent(new window.Event('focus'));
  await expectLookups([11]);
  assert.deepEqual(rates(), ['Retry', 'Retry', '1.15¢/pt*', '']);

  clickRate(document, 1);
  await until(() => rates()[0] === '1.15¢/pt*');
  assert.deepEqual(calls, [
    ['lookup', 'visible', '2027-02-11'],
    ['lookup', 'click', '2027-02-10'],
  ]);
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.32¢/pt*', '1.15¢/pt*', '']);
});

test('a requested fare says Next until the current comparison finishes', async (t) => {
  let release!: (result: LookupResult) => void;
  const pending = new Promise<LookupResult>((resolve) => {
    release = resolve;
  });
  const { document, rates, calls } = await setup(t, (q) =>
    q.date.endsWith('-10') ? pending : undefined,
  );
  await until(() => rates().includes('…'));
  clickRate(document, 2);
  await until(() => rates()[2] === 'Next');
  assert.equal(document.querySelectorAll('.pl-rate[data-status="next"]').length, 1);
  assert.equal(rates().filter((rate) => rate === '…').length, 1);
  assert.equal(calls.length, 0, 'wait for the active comparison to finish');
  release({ error: 'timeout' });
  await until(() => rates()[2] === '1.15¢/pt*');
  assert.deepEqual(calls, [['lookup', 'click', '2027-02-11']]);
  assert.deepEqual(rates(), ['Retry', 'Retry', '1.15¢/pt*', '']);
});

test('prices load on initial intersection, share quotes, and follow new visible rows', async (t) => {
  const { window, document, body, visible, scroll, expectLookups, rates, calls, changed } =
    await setup(t);
  await expectLookups([10, 11]);
  assert.deepEqual(rates().slice(0, 3), ['1.15¢/pt*', '1.32¢/pt*', '1.15¢/pt*']);
  assert.equal(rates()[3], '');

  visible.delete('10');
  visible.add('12');
  Object.assign(document, { hidden: true });
  scroll();
  await pause(550);
  assert.equal(calls.length, 2, 'background tabs must stay idle');
  Object.assign(document, { hidden: false });
  document.hasFocus = () => false;
  document.dispatchEvent(new window.Event('visibilitychange'));
  await pause(550);
  assert.equal(calls.length, 2, 'unfocused windows must stay idle');
  document.hasFocus = () => true;
  window.dispatchEvent(new window.Event('focus'));
  await expectLookups([10, 11, 12]);
  assert.equal(rates()[3], '1.15¢/pt*');

  visible.add('13');
  body.insertAdjacentHTML('beforeend', row(13));
  await pause(200);
  scroll();
  await expectLookups([10, 11, 12, 13]);
  assert.equal(rates()[4], '1.15¢/pt*');

  changed({ cleared: { newValue: Date.now() } }, 'local');
  assert.deepEqual(rates(), Array(5).fill(''));
  await expectLookups([10, 11, 11, 12, 12, 13, 13]);
  assert.deepEqual(rates(), ['', '', '1.15¢/pt*', '1.15¢/pt*', '1.15¢/pt*']);
});

test('only the active award shows dots, including when two programs share a lookup', async (t) => {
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
  assert.deepEqual(rates(), Array(4).fill(''));
  await expectLookups([10, 11]);
  const [first, second] = snapshots;
  assert.ok(first && second);
  for (const chips of [first, second]) {
    const active = chips.filter((chip) => chip.state === 'loading');
    assert.equal(active.length, 1);
    assert.equal(active[0]?.text, '…');
    assert.match(active[0]?.hint ?? '', /Checking Google Flights/);
    assert.equal(chips.filter((chip) => chip.text === '…').length, 1);
  }
  assert.equal(first.slice(0, 2).filter((chip) => chip.text === '…').length, 1);
  assert.equal(first.filter((chip) => chip.state === 'queued' && chip.text === '').length, 3);
  assert.match(first[2]?.hint ?? '', /Queued for Google Flights/);
  assert.deepEqual(
    second.map((chip) => chip.text),
    ['1.15¢/pt*', '1.32¢/pt*', '…', ''],
  );
  assert.deepEqual(rates(), ['1.15¢/pt*', '1.32¢/pt*', '1.15¢/pt*', '']);
});

test('failed and paused checks stop showing loading dots', async (t) => {
  const states: (string | null)[][] = [];
  const { rates } = await setup(t, (q, doc) => {
    states.push(Array.from(doc.querySelectorAll('.pl-rate'), (chip) => chip.textContent));
    return q.date.endsWith('-10') ? { error: 'timeout' } : { error: 'blocked' };
  });
  // A verification pause supersedes any pending checks.
  await until(() => rates().includes('Pause'));
  assert.deepEqual(states[1], ['Retry', 'Retry', '…', '']);
  assert.deepEqual(rates(), Array(4).fill('Pause'));
});
