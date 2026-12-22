// Virtual clock, real worker bundles and fli-js parsing. No external requests.
// node scripts/benchmark.ts [path to a v2 public bundle]
import assert from 'node:assert/strict';
import { setup, extension, record } from '../tests/harness.ts';
import { flight, html, page, route, nycQueries as rows } from '../tests/fixtures.ts';
import { key, sameMarket } from '../src/core.ts';
import { groupWith } from '../src/group.ts';

const folder = process.argv[2] ?? extension;
const markets = ['economy', 'premium', 'business', 'first'].flatMap((cabin) =>
  ['2027-01-19', '2027-01-20'].map((date) => ({
    ...route,
    date,
    cabin: cabin as typeof route.cabin,
    stops: 2,
  })),
);
async function measure(name: string, latency: number, warm = false) {
  const s = setup(folder);
  async function run() {
    const started = s.state.now;
    const timings: number[] = [];
    const count = s.requests.length;
    for (const [i, q] of markets.entries()) {
      const cash = 400 + 100 * i;
      let result;
      for (;;) {
        const before = s.requests.length;
        const promise = s.start(q);
        await s.advance();
        if (s.requests.length > before) {
          const response = page(html([flight(q, cash, 1).row]));
          await s.advance(latency);
          s.requests[before]!.resolve(response);
        }
        result = await promise;
        if (result.error !== 'busy') break;
        assert.ok(Number(result.waitMs) > 0);
        await s.advance(Number(result.waitMs));
      }
      assert.equal(record(result.offer).cash, cash);
      // Another program on the page has the same itinerary and a tighter ceiling.
      const narrow = { ...q, stops: 1 };
      const cache = record(await s.call({ type: 'cached', queries: [q, narrow] }));
      assert.deepEqual(record(cache.quotes)[key(narrow)], {
        offer: result.offer,
        expires: result.expires,
      });
      timings.push(s.state.now - started);
    }
    assert.equal(s.created.length, 0);
    return {
      scenario: name,
      awards: markets.length * 2,
      requests: s.requests.length - count,
      tabs: s.created.length,
      firstMs: timings[0],
      lastMs: timings.at(-1),
    };
  }
  if (warm) await run();
  const result = await run();
  assert.equal(result.requests, warm ? 0 : markets.length);
  return result;
}
async function nyc(grouped: boolean, omit = false, warm = false) {
  const s = setup(folder);
  let counter = 0;
  async function run() {
    let remaining = [...rows];
    const begin = s.state.now;
    const startCount = s.requests.length;
    let firstMs = 0,
      halfMs = 0;
    let first = false,
      half = false;
    const individual = new Set<string>();
    while (remaining.length) {
      const q = remaining
        .filter((other) => sameMarket(other, remaining[0]!))
        .sort((a, b) => b.stops - a.stops)[0]!;
      const group =
        grouped && !individual.has(key(q))
          ? groupWith(
              q,
              remaining.filter((r) => !individual.has(key(r))),
            )
          : [];
      const index = s.requests.length;
      const next = s.call({ type: 'lookup', q, group, trigger: 'visible', requestId: ++counter });
      await s.advance();
      if (s.requests.length > index) {
        await s.advance(500);
        const routes = omit ? [q] : [q, ...group];
        s.requests[index]!.resolve(page(html(routes.map((r, i) => flight(r, 500 + i, 1).row))));
        if (omit) for (const r of group) individual.add(key(r));
      }
      const result = record(await next);
      if (result.error === 'busy') {
        assert.ok(Number(result.waitMs) > 0);
        await s.advance(Number(result.waitMs));
        continue;
      }
      assert.ok(result.offer);
      const cache = record(await s.call({ type: 'cached', queries: remaining }));
      const quotes = record(cache.quotes);
      assert.ok(quotes[key(q)]);
      remaining = remaining.filter((r) => !quotes[key(r)]);
      if (!first) {
        first = true;
        firstMs = s.state.now - begin;
      }
      if (!half && remaining.length <= rows.length / 2) {
        half = true;
        halfMs = s.state.now - begin;
      }
    }
    return {
      scenario: warm
        ? 'repeat visit'
        : omit
          ? 'partial pages'
          : grouped
            ? 'grouped'
            : 'one airport',
      awards: rows.length,
      requests: s.requests.length - startCount,
      tabs: s.created.length,
      firstMs,
      halfMs,
      lastMs: s.state.now - begin,
    };
  }
  if (warm) await run();
  const report = await run();
  assert.equal(report.tabs, 0);
  assert.equal(report.requests, warm ? 0 : grouped && !omit ? 9 : 15);
  return report;
}

console.log('Simulated sequential search and alias timings (ms), including global pacing');
console.table([
  await measure('fast', 500),
  await measure('slow', 4500),
  await measure('cached', 500, true),
]);
console.log('Simulated NYC–BKK page, 500ms responses, with identical pacing in each run (ms)');
console.table([
  await nyc(false),
  await nyc(true),
  await nyc(true, true),
  await nyc(true, false, true),
]);
