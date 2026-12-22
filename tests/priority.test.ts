import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { key } from '../src/core.ts';
import type { Query, Quote, Trigger } from '../src/types.ts';

const bundle = readFileSync(join(import.meta.dirname, '../PointLens-Auto/content.js'), 'utf8');

function row(
  to: string,
  economy: number,
  business?: number,
  day = 7,
  program = 'AAdvantage',
  from = 'LGA',
  month = 'Jan',
) {
  const cell = (cabin: string, points: number) => `<td data-col-id="${cabin}">
    <button><div data-slot="cabin-price-badge"><span>1 stop</span><span>${points}k</span></div></button>
  </td>`;
  return `<tr>
    <td data-col-id="date">${month} ${day}, 2027</td>
    <td data-col-id="source">${program}</td>
    <td data-col-id="departs"><span data-slot="airport-code-badge">${from}</span></td>
    <td data-col-id="arrives"><span data-slot="airport-code-badge">${to}</span></td>
    ${cell('economy', economy)}${business ? cell('business', business) : ''}
  </tr>`;
}

function setup(
  t: TestContext,
  rows: string,
  sort = 'business',
  holdFirst = false,
  { cachedTo, verifiedStops }: { cachedTo?: string; verifiedStops?: 0 | 1 } = {},
) {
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
  const requests: { q: Query; trigger: Trigger }[] = [];
  const confirmed = new Map<string, Quote>();
  const dispatches: { from: string; date: string; loaders: number; priced: number }[] = [];
  const cacheReads: string[][] = [];
  const cacheKeys = new Set<string>();
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  t.after(() => release());
  const chrome = {
    runtime: {
      async sendMessage({
        type,
        q,
        queries,
        trigger,
      }: {
        type: string;
        q: Query;
        queries: Query[];
        trigger: Trigger;
      }) {
        if (type === 'cached') {
          for (const query of queries) cacheKeys.add(key(query));
          cacheReads.push(Array.from(queries, (item) => item.to + '/' + item.cabin));
          if (verifiedStops !== undefined) {
            // Only a confirmed itinerary fitting the tighter limit can supply a batch hit.
            const quotes: Record<string, Quote> = {};
            for (const query of queries) {
              for (let stops = query.stops + 1; stops <= 5; stops++) {
                const quote = confirmed.get(key({ ...query, stops }));
                if (quote && quote.offer.stops <= query.stops) {
                  quotes[key(query)] = quote;
                  break;
                }
              }
            }
            return { quotes };
          }
          const hits = queries.filter((item) => item.to === cachedTo);
          return {
            quotes: Object.fromEntries(
              hits.map((item) => [
                key(item),
                {
                  offer: {
                    cash: 900,
                    seller: 'American',
                    fare: item.cabin,
                    time: '6:00 AM',
                    stops: 1,
                  },
                  expires: Date.now() + 900000,
                },
              ]),
            ),
          };
        }
        if (type !== 'lookup') return null;
        requests.push({ q: structuredClone(q), trigger });
        calls.push(q.to + '/' + q.cabin);
        dispatches.push({
          from: q.from,
          date: q.date,
          loaders: body.querySelectorAll('.pl-rate[data-status="loading"]').length,
          priced: body.querySelectorAll('.pl-rate[data-status="priced"]').length,
        });
        if (holdFirst && calls.length === 1) await gate;
        // The first batch is cold while the live comparison is in progress.
        await Promise.resolve();
        const quote = {
          offer: {
            cash: q.cabin === 'economy' ? 180 : 503,
            seller: 'American',
            fare: q.cabin,
            time: '6:00 AM',
            stops: Math.min(q.stops, verifiedStops ?? 1),
          },
          expires: Date.now() + 900000,
        };
        confirmed.set(key(q), quote);
        return quote;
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
  return { body, sortBy, calls, until, release, cacheReads, dispatches, requests, cacheKeys };
}

const philadelphiaChicago = [
  row('ORD', 8, 22, 18, 'AAdvantage', 'PHL', 'Feb').replaceAll('1 stop', 'Direct'),
  row('ORD', 11.5, 34, 18, 'MileagePlus', 'PHL', 'Feb'),
  row('ORD', 16.9, undefined, 18, 'SkyMiles', 'PHL', 'Feb').replace('1 stop', '2 stops'),
  row('ORD', 40, 95, 18, 'Aeroplan', 'PHL', 'Feb')
    .replaceAll('1 stop', '3 stops')
    .replace('<tr>', '<tr hidden>'),
].join('');

test('five visible Philadelphia–Chicago limits need only two checks when both winners are nonstop', async (t) => {
  const { body, requests, cacheKeys, dispatches, until } = setup(
    t,
    philadelphiaChicago,
    'business',
    false,
    { verifiedStops: 0 },
  );
  await until(2);
  await pause(250);
  assert.deepEqual(
    requests.map(({ q, trigger }) => [key(q), trigger]),
    [
      ['PHL/ORD/2027-02-18/economy/2', 'visible'],
      ['PHL/ORD/2027-02-18/business/1', 'visible'],
    ],
  );
  assert.ok(dispatches.every(({ loaders }) => loaders === 1));
  assert.ok(cacheKeys.has('PHL/ORD/2027-02-18/economy/0'));
  assert.ok(cacheKeys.has('PHL/ORD/2027-02-18/economy/1'));
  assert.ok(cacheKeys.has('PHL/ORD/2027-02-18/business/0'));
  assert.ok([...cacheKeys].every((k) => !k.endsWith('/3')));
  const visible = body.querySelectorAll('tr:not([hidden]) .pl-rate[data-status="priced"]');
  assert.deepEqual(
    Array.from(visible, (chip) => chip.textContent),
    ['2.25¢/pt*', '2.29¢/pt*', '1.57¢/pt*', '1.48¢/pt*', '1.07¢/pt*'],
  );
  assert.equal(body.querySelectorAll('tr[hidden] .pl-rate[data-status="queued"]').length, 2);
});

test('a one-stop winner saves a matching one-stop check but leaves both nonstop searches independent', async (t) => {
  const { body, requests, until } = setup(t, philadelphiaChicago, 'business', false, {
    verifiedStops: 1,
  });
  await until(4);
  await pause(200);
  assert.equal(requests.length, 4);
  assert.equal(requests[0]?.q.cabin, 'economy');
  for (const cabin of ['economy', 'business']) {
    assert.deepEqual(
      requests.filter(({ q }) => q.cabin === cabin).map(({ q }) => q.stops),
      [cabin === 'economy' ? 2 : 1, 0],
    );
  }
  assert.equal(body.querySelectorAll('.pl-rate[data-status="priced"]').length, 5);
});

test('a manual nonstop request keeps its exact limit ahead of a wider automatic comparison', async (t) => {
  const { body, requests, until, release } = setup(t, philadelphiaChicago, 'business', true, {
    verifiedStops: 0,
  });
  await until(1);
  const chip = body.querySelector<HTMLElement>('tr:first-child [data-col-id="business"] .pl-rate');
  const view = body.ownerDocument.defaultView;
  assert.ok(chip && view);
  const event = new view.Event('click', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'isTrusted', { value: true });
  chip.dispatchEvent(event);
  await pause(120);
  assert.equal(chip.dataset.status, 'next');
  assert.equal(chip.textContent, '…');
  assert.equal(requests.length, 1);
  release();
  await until(3);
  await pause(200);
  assert.deepEqual(
    requests.map(({ q, trigger }) => [q.cabin, q.stops, trigger]),
    [
      ['economy', 2, 'visible'],
      ['business', 0, 'click'],
      ['business', 1, 'visible'],
    ],
  );
  assert.equal(body.querySelectorAll('.pl-rate[data-status="priced"]').length, 5);
});

test('ten fast Chicago comparisons cover routes in pairs without overlap', async (t) => {
  const routes = [
    ['HND', 35, 156],
    ['ICN', 47.5, 185],
    ['PVG', 45, 186],
    ['NRT', 27, 200],
    ['TPE', 42.5, 250],
  ] as const;
  const rows = routes
    .map(([to, economy, business]) => row(to, economy, business, 10, 'AAdvantage', 'ORD', 'Feb'))
    .join('');
  const { body, calls, dispatches, until } = setup(t, rows, 'business');
  await until(10);
  assert.deepEqual(calls, [
    'HND/economy',
    'ICN/economy',
    'HND/business',
    'ICN/business',
    'PVG/economy',
    'NRT/economy',
    'PVG/business',
    'NRT/business',
    'TPE/economy',
    'TPE/business',
  ]);
  assert.deepEqual(
    dispatches,
    Array.from({ length: 10 }, (_, priced) => ({
      from: 'ORD',
      date: '2027-02-10',
      loaders: 1,
      priced,
    })),
  );
  assert.equal(body.querySelectorAll('.pl-rate[data-status="loading"]').length, 0);
  const chips = Array.from(body.querySelectorAll<HTMLElement>('.pl-rate'));
  assert.equal(chips.length, 10);
  assert.ok(
    chips.every((chip) => chip.dataset.status === 'priced' && chip.textContent?.includes('¢')),
  );
});

test('a scan measures each visible row once across cabins', async (t) => {
  const { body, until } = setup(t, row('ICN', 35, 153) + row('HND', 35, 188.5), 'business', true);
  const measurements = Array.from(body.querySelectorAll('tr'), (tr) =>
    t.mock.method(tr, 'getBoundingClientRect'),
  );
  await until(1);
  assert.deepEqual(
    measurements.map((read) => read.mock.callCount()),
    [1, 1],
  );
});

test('prefer economy across two routes even on a business sort, deduplicating matching fares', async (t) => {
  const { calls, until, body } = setup(
    t,
    row('ICN', 35, 153) + row('HND', 35, 188.5) + row('ICN', 73.8, 310.1, 7, 'SkyMiles'),
  );
  await until(4);
  assert.deepEqual(calls, ['ICN/economy', 'HND/economy', 'ICN/business', 'HND/business']);
  assert.equal(body.querySelectorAll('.pl-rate[data-status="priced"]').length, 6);
});

test('a click on Business moves its visible awards ahead of unrelated economy checks', async (t) => {
  const rows = row('ICN', 35, 125) + row('HND', 45, 145, 8);
  const { body, sortBy, calls, release, until } = setup(t, rows, 'economy', true);
  await until(1);
  const doc = body.ownerDocument;
  const header = doc.querySelector('th[data-col-id="business"]');
  assert.ok(header && doc.defaultView);
  const event = new doc.defaultView.Event('click', { bubbles: true });
  Object.defineProperty(event, 'isTrusted', { value: true });
  header.dispatchEvent(event);
  sortBy('business');
  release();
  await until(4);
  assert.deepEqual(calls, ['ICN/economy', 'ICN/business', 'HND/business', 'HND/economy']);
});

test('resorting during a lookup prioritizes the new visible order after that lookup finishes', async (t) => {
  const { calls, until, body, sortBy, release } = setup(
    t,
    row('ICN', 35, 153) + row('HND', 50, 188.5) + row('PVG', 25, 210.5),
    'business',
    true,
  );
  await until(1);
  assert.deepEqual(calls, ['ICN/economy']);
  const [icn, hnd, pvg] = body.querySelectorAll('tr');
  assert.ok(icn && hnd && pvg);
  sortBy('economy');
  body.prepend(pvg);
  hnd.hidden = true;
  release();
  await until(4);
  assert.deepEqual(calls, ['ICN/economy', 'PVG/economy', 'PVG/business', 'ICN/business']);
});

test('without a sort favor a cheaper upgrade while giving the next destination a turn', async (t) => {
  const { calls, until } = setup(t, row('ICN', 55, 50, 9) + row('HND', 35) + row('PVG', 25), '');
  await until(4);
  assert.deepEqual(calls, ['ICN/business', 'HND/economy', 'ICN/economy', 'PVG/economy']);
});

test('repeated Boston stops and programs cannot block the first Miami and Denver prices', async (t) => {
  const direct = row('BOS', 7.5, 15).replaceAll('1 stop', 'Direct');
  const { calls, until, dispatches, requests } = setup(
    t,
    direct +
      row('BOS', 7.5, 15, 7, 'Atmos') +
      row('MIA', 9, 20) +
      row('BOS', 10.5, 25.5, 7, 'SkyMiles') +
      row('DEN', 10.5, 25.5),
  );
  await until(8);
  assert.deepEqual(calls, [
    'BOS/economy',
    'MIA/economy',
    'BOS/business',
    'MIA/business',
    'DEN/economy',
    'DEN/business',
    'BOS/economy',
    'BOS/business',
  ]);
  // Both programs share the early one-stop prices. Only the single
  // nonstop business award is outstanding at the last dispatch.
  assert.deepEqual(
    requests.filter(({ q }) => q.to === 'BOS').map(({ q }) => q.stops),
    [1, 1, 0, 0],
  );
  assert.equal(dispatches.at(-1)?.priced, 9);
  assert.ok(dispatches.every(({ loaders }) => loaders === 1));
});

test('dates stay independent even when the airports are identical', async (t) => {
  const { until, dispatches } = setup(t, row('HND', 35, 120, 7) + row('HND', 35, 120, 8));
  await until(4);
  assert.deepEqual(
    dispatches.map((item) => item.date),
    ['2027-01-07', '2027-01-08', '2027-01-07', '2027-01-08'],
  );
});

test('one local read fills cached fares behind a slow first row without starting more checks', async (t) => {
  const { calls, until, body, cacheReads, release } = setup(
    t,
    row('ICN', 35, 153) + row('HND', 35, 188.5) + row('HND', 50, 225, 7, 'SkyMiles'),
    'business',
    true,
    { cachedTo: 'HND' },
  );
  await until(1);
  assert.deepEqual(cacheReads, [['ICN/business', 'HND/economy', 'HND/business']]);
  assert.equal(body.querySelectorAll('.pl-rate[data-status="loading"]').length, 1);
  assert.equal(body.querySelectorAll('.pl-rate[data-status="priced"]').length, 4);
  assert.deepEqual(calls, ['ICN/economy']);
  release();
  await until(2);
  assert.deepEqual(calls, ['ICN/economy', 'ICN/business']);
  assert.equal(body.querySelectorAll('.pl-rate[data-status="priced"]').length, 6);
  assert.equal(cacheReads.length, 1);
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

test('every available cabin shows dots before its turn, including a queued 192k business award', async (t) => {
  const rows =
    row('HND', 35, 192) +
    row('HKG', 37.5, 174).replace(
      '<td data-col-id="business">',
      '<td data-col-id="premium"><button><div data-slot="cabin-price-badge"><span>1 stop</span><span>95k</span></div></button></td><td data-col-id="business">',
    );
  const { body, until, calls, release } = setup(t, rows, 'economy', true);
  const labels = () => Array.from(body.querySelectorAll('.pl-rate'), (chip) => chip.textContent);
  assert.deepEqual(labels(), Array(5).fill('…'));
  await until(1);
  assert.deepEqual(calls, ['HND/economy']);
  assert.deepEqual(labels(), Array(5).fill('…'));
  const business = body.querySelector('tr:first-child [data-col-id="business"] .pl-rate');
  assert.equal(business?.getAttribute('data-status'), 'queued');
  assert.match(business?.getAttribute('aria-label') ?? '', /Queued for Google Flights/);
  release();
  await until(5);
  assert.ok(labels().every((label) => label?.includes('¢/pt')));
});

test('clicking a queued price promotes it without bypassing the launch interval', async (t) => {
  const { body, until, release, calls } = setup(
    t,
    row('ICN', 35, 153) + row('HND', 40, 200),
    'business',
    true,
  );
  await until(1);
  const chip = body.querySelectorAll<HTMLElement>('.pl-rate')[3];
  const view = body.ownerDocument.defaultView;
  assert.ok(chip && view);
  const event = new view.Event('click', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'isTrusted', { value: true });
  chip.dispatchEvent(event);
  await pause(120);
  assert.equal(chip.dataset.status, 'next');
  assert.equal(chip.textContent, '…');
  assert.deepEqual(calls, ['ICN/economy']);
  release();
  await until(4);
  assert.deepEqual(calls, ['ICN/economy', 'HND/business', 'ICN/business', 'HND/economy']);
});

test('an upgrade up to 25% more gets the first turn for its route', async (t) => {
  const { calls, until } = setup(
    t,
    row('LHR', 80, 100) + row('CDG', 80, 100.5) + row('FRA', 240.5, 115) + row('ZRH', 50, 60),
    'economy',
  );
  await until(8);
  assert.deepEqual(calls, [
    'LHR/business',
    'CDG/economy',
    'LHR/economy',
    'CDG/business',
    'FRA/business',
    'ZRH/business',
    'FRA/economy',
    'ZRH/economy',
  ]);
});

test('a manual request still takes precedence over the upgrade heuristic', async (t) => {
  const { body, until, release, calls } = setup(
    t,
    row('DFW', 80, 100) + row('BOS', 50, 60),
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
  release();
  await until(4);
  assert.deepEqual(calls, ['DFW/business', 'BOS/economy', 'DFW/economy', 'BOS/business']);
});

test('a live refresh transfers the single loader to a matching visible award', async (t) => {
  const { body, until, calls, release } = setup(
    t,
    row('BOS', 7.5) + row('MIA', 7.5) + row('BOS', 15.1, undefined, 7, 'MileagePlus'),
    'business',
    true,
  );
  await until(1);
  const first = body.querySelector('tr');
  assert.ok(first);
  first.remove();
  const deadline = Date.now() + 2000;
  while (!body.querySelector('.pl-rate[data-status="loading"]') && Date.now() < deadline)
    await pause(20);
  assert.equal(body.querySelectorAll('.pl-rate[data-status="loading"]').length, 1);
  assert.equal(
    body
      .querySelector('.pl-rate[data-status="loading"]')
      ?.closest('tr')
      ?.querySelector('[data-col-id="source"]')?.textContent,
    'MileagePlus',
  );
  assert.deepEqual(calls, ['BOS/economy']);
  release();
  await until(2);
  assert.deepEqual(calls, ['BOS/economy', 'MIA/economy']);
  assert.equal(body.querySelectorAll('.pl-rate[data-status="priced"]').length, 2);
});
