import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pace } from '../src/pace.ts';
import { setup, extension, owner, record } from './harness.ts';
import { flight, page, html, route } from './fixtures.ts';

test('an idle queue covers a whole table before settling at ten searches per minute', () => {
  let now = Date.now();
  let data: Record<string, unknown> = {};
  const starts: number[] = [];
  for (let i = 0; i < 300; i++) {
    now += pace(data, false, now).waitMs;
    const decision = pace(data, false, now);
    assert.equal(decision.waitMs, 0);
    starts.push(now);
    data = { lastOpen: now, lastSuccess: now, nextSlot: decision.nextSlot };
  }
  assert.deepEqual(
    starts.slice(0, 20).map((t) => t - starts[0]!),
    Array.from({ length: 20 }, (_, i) => i * 500),
  );
  for (let i = 21; i < starts.length; i++) assert.equal(starts[i]! - starts[i - 1]!, 6000);
  for (let i = 28; i < starts.length; i++) assert.ok(starts[i]! - starts[i - 28]! >= 60000);
  const afterIdle = now + 200000;
  assert.equal(pace(data, false, afterIdle).nextSlot, afterIdle + 6000);
});
test('only healthy replies earn a faster next start, including after a worker restart', async () => {
  const s = setup();
  assert.ok((await s.quote()).offer);
  const fresh = setup(extension, s.session, s.local);
  fresh.state.now = s.state.now;
  const next = { ...route, cabin: 'business' } as const;
  assert.equal((await fresh.start(next)).waitMs, 500);
  await fresh.advance(500);
  assert.equal(
    record((await fresh.quote(next, page(html([flight(next, 1200).row])))).offer).cash,
    1200,
  );
  const later = { ...route, date: '2027-01-20' };
  assert.equal((await fresh.start(later)).waitMs, 500);
  await fresh.advance(500);
  assert.equal((await fresh.quote(later, page('incomplete'))).error, 'unavailable');
  assert.equal((await fresh.start({ ...later, cabin: 'business' })).waitMs, 10000);
});
test('recovery never uses faster intervals, even when successful or returning to a warm cache', () => {
  const now = Date.now();
  const last = now - 3000;
  assert.equal(pace({ lastOpen: last, lastSuccess: last }, true, now).waitMs, 17000);
});

const secondTab = { ...owner, tab: { ...owner.tab, id: 45 }, documentId: 'second' };
const later = { ...route, date: '2027-01-20' };
const third = { ...route, date: '2027-01-21' };

test('a waiting tab gets the next opening even if the first tab wakes a few milliseconds earlier', async () => {
  const s = setup();
  await s.quote();
  assert.equal((await s.start(later, 'visible', secondTab)).waitMs, 500);
  await s.advance(500);
  const first = s.start(third);
  await s.advance();
  assert.equal(s.requests.length, 1);
  const delay = Number((await first).waitMs);
  assert.ok(delay > 0 && delay <= 250);
  await s.advance(10);
  const turn = s.start(later, 'visible', secondTab);
  await s.advance();
  assert.equal(s.requests.length, 2);
  s.requests[1]!.resolve(page(html([flight(later, 650).row])));
  assert.equal(record((await turn).offer).cash, 650);
  await s.advance(delay);
  const next = await s.start(third);
  assert.equal(next.waitMs, 500 - delay);
  assert.equal(s.requests.length, 2);
});

test('a waiting tab never blocks a click, a cache hit, or a search after it closes', async () => {
  for (const close of [false, true]) {
    const s = setup();
    await s.quote();
    assert.equal((await s.start(later, 'visible', secondTab)).error, 'busy');
    assert.ok((await s.start()).offer);
    if (close) await s.close(secondTab.tab.id);
    await s.advance(500);
    const hit = s.start(third, close ? 'visible' : 'click');
    await s.advance();
    assert.equal(s.requests.length, 2);
    s.requests[1]!.resolve(page(html([flight(third).row])));
    assert.ok((await hit).offer);
  }
});

test('a waiting tab that changes its filter can delay another tab only once', async () => {
  const s = setup();
  await s.quote();
  assert.equal((await s.start(later, 'visible', secondTab)).error, 'busy');
  await s.advance(500);
  const next = s.start(third);
  await s.advance();
  assert.equal(s.requests.length, 1);
  const delay = Number((await next).waitMs);
  assert.ok(delay > 0 && delay <= 250);
  await s.advance(delay);
  assert.ok((await s.quote(third, page(html([flight(third).row])))).offer);
});

test('a failed second request keeps its delay when the older one completes', async () => {
  const s = setup();
  const first = s.start();
  await s.advance(500);
  const another = s.start(later);
  await s.advance();
  assert.equal(s.requests.length, 2);
  s.requests[1]!.resolve(page('incomplete'));
  assert.equal((await another).error, 'unavailable');
  s.requests[0]!.resolve(page());
  assert.ok((await first).offer);
  assert.equal((await s.start(third)).waitMs, 10_000);
});

test('a lost worker cannot turn an unfinished search into a fresh burst', async () => {
  const old = setup();
  const pending = old.start();
  await old.advance(500);
  const fresh = setup(extension, structuredClone(old.session), old.local);
  fresh.state.now = old.state.now;
  assert.equal((await fresh.start(later)).waitMs, 9500);
  old.requests[0]!.resolve(page());
  await pending;
});

test('two concurrent tables share one budget and never start a third parallel fetch', async () => {
  const s = setup();
  const one = s.start();
  await s.advance(500);
  const two = s.start(later, 'visible', secondTab);
  await s.advance(500);
  assert.equal((await s.start(third, 'click')).error, 'busy');
  assert.equal(s.requests.length, 2);
  s.requests[1]!.resolve(page(html([flight(later).row])));
  assert.ok((await two).offer);
  const three = s.start(third);
  await s.advance();
  assert.equal(s.requests.length, 3);
  s.requests[2]!.resolve(page(html([flight(third).row])));
  s.requests[0]!.resolve(page());
  assert.ok((await three).offer);
  assert.ok((await one).offer);
  assert.equal(s.created.length, 0);
});

test('a valid flight page with no comparable fare does not put every route on a ten-second hold', async () => {
  for (const body of [html([flight(later).row]), html([]) + '<p>No matching flights found.</p>']) {
    const s = setup();
    const outcome = await s.quote(route, page(body));
    assert.ok(outcome.error === 'no-match' || outcome.error === 'no-results');
    assert.equal((await s.start(later)).waitMs, 500);
    assert.deepEqual(await s.call({ type: 'cached', queries: [route] }), { quotes: {} });
  }
});

test('an isolated loading page slows the queue briefly, repeated incomplete pages slow it fully', async () => {
  const s = setup();
  const incomplete = () => page('<html><body>Loading</body></html>');
  await s.quote();
  await s.advance(500);
  assert.equal((await s.quote(later, incomplete())).error, 'unavailable');
  assert.equal((await s.start(third)).waitMs, 1250);
  await s.advance(1250);
  assert.equal((await s.quote(third, incomplete())).error, 'unavailable');
  assert.equal((await s.start(later)).waitMs, 10000);
});

test('a failed HTTP request after healthy results always retains the full delay', async () => {
  const s = setup();
  await s.quote();
  await s.advance(500);
  assert.equal((await s.quote(later, new Response(null, { status: 500 }))).error, 'failed');
  assert.equal((await s.start(third)).waitMs, 10000);
});

for (const success of [true, false]) {
  test(`a loading page rechecks its overlapping predecessor before ${success ? 'resuming' : 'backing off'}`, async () => {
    const s = setup();
    const first = s.start();
    await s.advance(500);
    const partial = page('<html><body>Loading</body></html>');
    assert.equal((await s.quote(later, partial)).error, 'unavailable');
    await s.advance(150);
    const delay = Number((await s.start(third)).waitMs);
    assert.equal(delay, 1100, 'recheck after the isolated failure interval');
    assert.equal(s.requests.length, 2);
    s.requests[0]!.resolve(success ? page() : page('<html>Loading</html>'));
    await first;
    await s.advance(delay);
    if (success) {
      assert.ok((await s.quote(third, page(html([flight(third).row])))).offer);
    } else {
      assert.equal((await s.start(third)).waitMs, 8750);
      assert.equal(s.requests.length, 2);
    }
  });
}

test('six consecutive routes keep their last fare under ten seconds on healthy pages', () => {
  // One update every 30s with the date/cabin counts from the live tables.
  // Keep the same shared clock across all six searches, including the last.
  const begin = Date.now();
  let data: Record<string, unknown> = {};
  let now = begin;
  for (const [index, calls] of [6, 6, 7, 6, 5, 6].entries()) {
    const click = begin + 30_000 * index;
    now = Math.max(now, click + 700);
    for (let count = 0; count < calls; count++) {
      now += pace(data, false, now).waitMs;
      const decision = pace(data, false, now);
      assert.equal(decision.waitMs, 0);
      data = { lastOpen: now, lastSuccess: now, nextSlot: decision.nextSlot };
      now += 800;
    }
    assert.ok(now - click < 10_000, `route ${index + 1} took ${now - click}ms`);
  }
});

test('an unfinished earlier search cannot unlock a second attempt or skip the shared clock', () => {
  const now = Date.now();
  const partial = { lastOpen: now, previousOpen: now - 500, lastPartial: now };
  assert.equal(pace(partial, false, now, [now - 500]).waitMs, 1250);
  assert.equal(pace(partial, false, now + 1250, [now - 500]).waitMs, 8750);
  assert.equal(pace(partial, true, now, [now - 500]).waitMs, 20000);
  assert.equal(pace({ ...partial, nextSlot: now + 111_000 }, false, now, [now - 500]).waitMs, 3000);
});
