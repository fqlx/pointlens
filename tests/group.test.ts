import assert from 'node:assert/strict';
import { test } from 'node:test';
import { key } from '../src/core.ts';
import { groupWith, validGroup } from '../src/group.ts';
import { parsePage, searchURL } from '../src/search.ts';
import type { Query } from '../src/types.ts';
import { flight, html, page, route as a } from './fixtures.ts';
import { record, setup } from './harness.ts';
const b = { ...a, from: 'JFK', stops: 2 };
const c = { ...a, from: 'LGA' };
const d = { ...a, to: 'HKG' };
const message = (group: Query[]) => ({
  type: 'lookup',
  trigger: 'visible',
  q: a,
  group,
  requestId: 1,
});
const raw = (address: string) =>
  Buffer.from(new URL(address).searchParams.get('tfs')!, 'base64url').toString('latin1');

test('choose up to three airports along a single axis with the widest relevant stop limit', () => {
  assert.deepEqual(groupWith(a, [d, c, { ...b, stops: 1 }, b, a, { ...a, from: 'BOS' }]), [c, b]);
  assert.deepEqual(groupWith(a, [d, c, { ...d, to: 'ICN' }]), [d, { ...d, to: 'ICN' }]);
  assert.deepEqual(
    groupWith(a, [
      { ...b, date: '2027-01-21' },
      { ...b, cabin: 'premium' },
      { ...b, to: 'HKG' },
    ]),
    [],
  );
  assert.match(raw(searchURL(a, [b, c])), /EWR.*JFK.*LGA.*BKK/s);
  assert.match(raw(searchURL(a, [d])), /EWR.*BKK.*HKG/s);
});

test('worker rejects mixed dates, duplicate routes, malformed groups, manual batches and route grids before reading storage', async () => {
  const s = setup();
  for (const group of [
    null,
    {},
    [a],
    [b, c, d],
    [b, d],
    [b, b],
    [null],
    [{ ...b, from: 'XXX?' }],
    [{ ...b, date: '2027-01-20' }],
    [{ ...c, cabin: 'first' }],
  ]) {
    assert.equal(validGroup(a, group), false);
    assert.deepEqual(await s.call({ ...message([]), group }), { error: 'invalid' });
  }
  assert.deepEqual(await s.call({ ...message([b]), trigger: 'click' }), { error: 'invalid' });
  assert.equal(s.requests.length, 0);
  assert.equal(s.state.reads, 0);
});

test('one page prices each origin and stop limit independently, with distinct booking links and no link in the reply', async () => {
  const s = setup();
  const result = s.call(message([b, c]));
  await s.advance();
  assert.equal(s.requests[0]!.url, searchURL(a, [b, c]));
  const wrong = flight(c, 90);
  wrong.legs[0]![16] = 3;
  s.requests[0]!.resolve(
    page(
      html(
        [
          flight(a, 710).row,
          flight(a, 190, 2).row,
          flight(b, 430, 2).row,
          flight(c, 110, 1, 'CAD').row,
          wrong.row,
          flight({ ...a, from: 'BOS' }, 80).row,
        ],
        [flight(b, 620, 1).row, flight(c, 680).row],
      ),
    ),
  );
  const response = record(await result);
  assert.equal(record(response.offer).cash, 710);
  const quotes = record(response.quotes);
  assert.doesNotMatch(JSON.stringify(response), /booking|tfs=/);
  for (const [q, price] of [
    [a, 710],
    [b, 430],
    [{ ...b, stops: 1 }, 620],
    [c, 680],
  ] as const) {
    const quote = record(quotes[key(q)]);
    assert.equal(record(quote.offer).cash, price);
    assert.deepEqual(await s.start(q), quote);
    const url = record(s.session['price:' + key(q)]).link;
    assert.equal(typeof url, 'string');
    assert.ok(raw(String(url)).includes(q.from));
    for (const other of [a, b, c])
      if (other.from !== q.from) assert.ok(!raw(String(url)).includes(other.from));
  }
  assert.equal(s.created.length, 0);
  assert.equal(s.requests.length, 1);
  const quote = record(quotes[key(b)]);
  await s.open(quote.expires, b);
  assert.match(raw(s.created[0]!.url), /JFK.*BKK/s);
});

test('a missing primary gets an individual turn while valid secondary results remain usable', async () => {
  const s = setup();
  const res = s.call(message([b]));
  await s.advance();
  s.requests[0]!.resolve(page(html([flight(b, 400).row])));
  const answer = record(await res);
  assert.equal(answer.error, 'individual');
  assert.equal(record((await s.start(b)).offer).cash, 400);
  assert.equal(s.session['price:' + key(a)], undefined);
  await s.advance(10_000);
  assert.equal(record((await s.quote()).offer).cash, 730);
  assert.equal(s.requests[1]!.url, searchURL(a));
});

test('different destinations get their own matches and ignore an unrequested airport pair', () => {
  const result = parsePage(
    html([flight(a, 640).row, flight(d, 590).row, flight({ ...b, ...{ to: d.to } }, 330).row]),
    a,
    [d],
  );
  assert.equal(result.offer?.cash, 640);
  assert.equal(result.matches?.length, 1);
  assert.equal(result.matches?.[0]?.result.offer.cash, 590);
});

test('an in-flight group reserves all its markets, and a cache hit removes one airport from a group', async () => {
  const s = setup();
  const work = s.call(message([b]));
  await s.advance(10_000);
  assert.equal((await s.start(b)).marketBusy, true);
  s.requests[0]!.resolve(page(html([flight(b, 520).row])));
  await work;
  const next = s.call(message([b, c]));
  await s.advance();
  assert.equal(s.requests[1]!.url, searchURL(a, [c]));
  s.requests[1]!.resolve(page(html([flight(a).row, flight(b, 90).row])));
  await next;
  assert.equal(record((await s.start(b)).offer).cash, 520);
});

test('grouped searches obey a confirmed provider limit and never fan out on error', async () => {
  const s = setup();
  const work = s.call(message([b, c]));
  await s.advance();
  s.requests[0]!.resolve(new Response(null, { status: 429 }));
  assert.equal(record(await work).error, 'blocked');
  await s.advance(20_000);
  assert.equal((await s.start(c)).error, 'blocked');
  assert.equal(s.requests.length, 1);
});

test('a high single-airport price is still eligible and never uses a different airport’s fare', async () => {
  const s = setup();
  const reply = s.call(message([b]));
  await s.advance();
  s.requests[0]!.resolve(page(html([flight(a, 500).row, flight(b, 2200, 2).row])));
  const answer = record(await reply);
  assert.equal(record(answer.offer).cash, 500);
  assert.equal(record(answer.quotes)[key(b)], undefined);
  assert.equal(s.session['price:' + key(b)], undefined);
  await s.advance(2500);
  assert.equal(record((await s.quote(b, page(html([flight(b, 2200, 2).row])))).offer).cash, 2200);
  assert.equal(s.requests.length, 2);
});
