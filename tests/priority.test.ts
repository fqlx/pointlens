import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import type { Query } from '../src/types.ts';

const bundle = readFileSync(join(import.meta.dirname, '../PointLens-Auto/content.js'), 'utf8');

function row(to: string, economy: number, business?: number, day = 7, program = 'AAdvantage') {
  const cell = (cabin: string, points: number) => `<td data-col-id="${cabin}">
    <button><div data-slot="cabin-price-badge"><span>1 stop</span><span>${points}k</span></div></button>
  </td>`;
  return `<tr>
    <td data-col-id="date">Jan ${day}, 2027</td>
    <td data-col-id="source">${program}</td>
    <td data-col-id="departs"><span data-slot="airport-code-badge">LGA</span></td>
    <td data-col-id="arrives"><span data-slot="airport-code-badge">${to}</span></td>
    ${cell('economy', economy)}${business ? cell('business', business) : ''}
  </tr>`;
}

function setup(t: TestContext, rows: string, sort = 'business', holdFirst = false) {
  const { window, document } = parseHTML(`<html><body><table>
    <thead><tr><th data-col-id="economy">Economy</th><th data-col-id="business">Business</th></tr></thead>
    <tbody>${rows}</tbody></table></body></html>`);
  function sortBy(cabin: string) {
    for (const heading of document.querySelectorAll('th')) {
      heading.setAttribute(
        'aria-sort',
        heading.getAttribute('data-col-id') === cabin ? 'ascending' : 'none',
      );
    }
  }
  sortBy(sort);
  document.hasFocus = () => true;
  Object.assign(document, { hidden: false });
  t.after(() => {
    Object.assign(document, { hidden: true });
  });

  const body = document.querySelector('tbody');
  assert.ok(body);
  const visibleRows = () => Array.from(body.querySelectorAll('tr')).filter((r) => !r.hidden);
  for (const el of document.querySelectorAll<HTMLElement>(
    'thead, th, tbody tr, [data-slot="cabin-price-badge"]',
  )) {
    el.getBoundingClientRect = () => {
      const tr = el.closest<HTMLTableRowElement>('tbody tr');
      const order = tr ? visibleRows().indexOf(tr) : 0;
      const top = !tr ? 40 : order < 0 ? 1100 : 100 + order * 50;
      const left = el.closest('[data-col-id="business"]') ? 750 : 450;
      return {
        x: left,
        y: top,
        top,
        left,
        width: 114,
        height: 32,
        right: left + 114,
        bottom: top + 32,
        toJSON: () => ({ top, left }),
      };
    };
  }
  const calls: string[] = [];
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  t.after(() => release());
  const chrome = {
    runtime: {
      async sendMessage({ type, q }: { type: string; q: Query }) {
        if (type !== 'lookup') return null;
        calls.push(q.to + '/' + q.cabin);
        if (holdFirst && calls.length === 1) await gate;
        return {
          offer: { cash: 503, seller: 'American', fare: q.cabin, time: '6:00 AM', stops: 1 },
          expires: Date.now() + 900000,
        };
      },
    },
    storage: { onChanged: { addListener() {} } },
  };
  type Entry = Pick<
    IntersectionObserverEntry,
    'target' | 'isIntersecting' | 'intersectionRatio' | 'boundingClientRect'
  >;
  class IntersectionObserver {
    private notify: (entries: Entry[]) => void;
    constructor(fn: (entries: Entry[]) => void) {
      this.notify = fn;
    }
    observe(target: HTMLElement) {
      const boundingClientRect = target.getBoundingClientRect();
      queueMicrotask(() =>
        this.notify([{ target, boundingClientRect, isIntersecting: true, intersectionRatio: 1 }]),
      );
    }
    unobserve() {}
  }
  runInNewContext(bundle, {
    window,
    document,
    chrome,
    innerWidth: 1200,
    innerHeight: 800,
    MutationObserver: window.MutationObserver,
    AbortController,
    IntersectionObserver,
    setTimeout,
    clearTimeout,
    setInterval() {},
  });
  async function until(count: number) {
    const deadline = Date.now() + 4500;
    while (calls.length < count && Date.now() < deadline) await pause(20);
    assert.equal(calls.length, count, calls.join(', '));
  }
  return { body, sortBy, calls, until, release };
}

test('the sorted cabin loads top to bottom and shares a cash lookup across programs', async (t) => {
  const { calls, until, body } = setup(
    t,
    row('ICN', 35, 153) + row('HND', 35, 188.5) + row('ICN', 73.8, 310.1, 7, 'SkyMiles'),
  );
  await until(4);
  assert.deepEqual(calls.slice(0, 2), ['ICN/business', 'HND/business']);
  assert.deepEqual(calls.slice(2).sort(), ['HND/economy', 'ICN/economy']);
  assert.equal(body.querySelectorAll('.pl-rate[data-status="priced"]').length, 6);
});

test('resorting during a lookup prioritizes the new visible order after that lookup finishes', async (t) => {
  const { calls, until, body, sortBy, release } = setup(
    t,
    row('ICN', 35, 153) + row('HND', 50, 188.5) + row('PVG', 25, 210.5),
    'business',
    true,
  );
  await until(1);
  assert.deepEqual(calls, ['ICN/business']);
  const [icn, hnd, pvg] = body.querySelectorAll('tr');
  assert.ok(icn && hnd && pvg);
  sortBy('economy');
  body.prepend(pvg);
  hnd.hidden = true;
  release();
  await until(4);
  assert.deepEqual(calls, ['ICN/business', 'PVG/economy', 'ICN/economy', 'PVG/business']);
});

test('without a selected sort, earlier dates and then fewer points go first', async (t) => {
  const { calls, until } = setup(
    t,
    row('ICN', 10, undefined, 9) + row('HND', 35) + row('PVG', 25),
    '',
  );
  await until(3);
  assert.deepEqual(calls, ['PVG/economy', 'HND/economy', 'ICN/economy']);
});

test('skip awards hidden by a sticky header or barely entering the viewport', async (t) => {
  const { body, until, calls } = setup(t, row('ICN', 35) + row('HND', 40) + row('PVG', 45));
  const [first, , last] = body.querySelectorAll<HTMLElement>('[data-slot="cabin-price-badge"]');
  assert.ok(first && last);
  for (const [element, top] of [
    [first, 39],
    [last, 797],
  ] as const) {
    const old = element.getBoundingClientRect();
    element.getBoundingClientRect = () => ({
      ...old,
      y: top,
      top,
      bottom: top + old.height,
      toJSON: () => ({ top }),
    });
  }
  await until(1);
  await pause(240);
  assert.deepEqual(calls, ['HND/economy']);
});

test('clicking a queued price promotes it without opening a second comparison tab', async (t) => {
  const { body, until, release, calls } = setup(
    t,
    row('ICN', 35, 153) + row('HND', 40, 200),
    'business',
    true,
  );
  await until(1);
  const chip = body.querySelectorAll<HTMLElement>('.pl-rate')[2];
  const view = body.ownerDocument.defaultView;
  assert.ok(chip && view);
  const event = new view.Event('click', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'isTrusted', { value: true });
  chip.dispatchEvent(event);
  await pause(120);
  assert.deepEqual(calls, ['ICN/business']);
  release();
  await until(4);
  assert.deepEqual(calls, ['ICN/business', 'HND/economy', 'HND/business', 'ICN/economy']);
});
