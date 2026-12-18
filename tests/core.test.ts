import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../src/core.ts';
import type { Query } from '../src/types.ts';
const q: Query = { from: 'JFK', to: 'HKG', date: '2027-01-07', cabin: 'business', stops: 2 };
test('parse the compact and full points formats', () => {
  assert.deepEqual(
    ['55k', '1.2M', '240.5k', '110,000 pts', '4.5K', 'No fare', '', 0].map(P.points),
    [55000, 1200000, 240500, 110000, 4500, null, null, null],
  );
  assert.deepEqual(['non-stop', 'Direct', '1 stop', '2 stops', '3+ stops', 'TBD'].map(P.stops), [
    0,
    0,
    1,
    2,
    null,
    null,
  ]);
  assert.equal(P.day('Dec 30, 2026'), '2026-12-30');
  assert.equal(P.day('Jan 7, 2027'), '2027-01-07');
  assert.equal(P.day('Feb 29, 2027'), null);
  assert.equal(P.valid(q), true);
  for (const change of [
    { from: 'ANY' },
    { to: q.from },
    { stops: undefined },
    { cabin: 'prototype' },
    { date: 'Jan 7, 2027' },
  ])
    assert.equal(P.valid({ ...q, ...change }), false);
});
test('only deduct explicitly USD-denominated fees', () => {
  assert.deepEqual(
    ['+ $38.20 USD', '+ US$5.60', 'USD 1,420.90', '+ $0 USD', '$31 CAD', '€90', '+ $85', null].map(
      P.fee,
    ),
    [38.2, 5.6, 1420.9, 0, null, null, null, null],
  );
  assert.equal(P.cpp(4385, null, 110000).toFixed(2), '3.99');
  assert.equal(P.cpp(4385, 38.2, 110000).toFixed(2), '3.95');
  assert.equal(P.cpp(120, 145, 5000), -0.5);
});
test('cache keys distinguish day, route, cabin and stop ceiling', () => {
  const changes: Partial<Query>[] = [
    {},
    { to: 'PEK' },
    { from: 'EWR' },
    { date: '2027-01-08' },
    { cabin: 'economy' },
    { stops: 1 },
  ];
  const keys = changes.map((c) => P.key({ ...q, ...c }));
  assert.equal(new Set(keys).size, 6);
});
test('one-stop routes open a populated search form without ambiguous stop text', () => {
  const trip: Query = { from: 'EWR', to: 'NRT', date: '2026-12-31', cabin: 'business', stops: 1 };
  const search = (change: Partial<Query>) =>
    new URL(P.googleURL({ ...trip, ...change })).searchParams.get('q');
  assert.equal(search({}), 'One way flights from EWR to NRT on 2026-12-31 Business');
  assert.equal(
    search({ cabin: 'premium' }),
    'One way flights from EWR to NRT on 2026-12-31 Economy',
  );
  assert.equal(
    search({ stops: 0 }),
    'One way flights from EWR to NRT on 2026-12-31 Business nonstop',
  );
});
test('search passes only travel criteria in USD', () => {
  const withDetails = { ...q, points: 125000, program: 'Example' };
  const url = new URL(P.googleURL(withDetails));
  assert.equal(url.hostname, 'www.google.com');
  assert.equal(url.searchParams.get('q'), 'One way flights from JFK to HKG on 2027-01-07 Business');
  assert.equal(url.searchParams.get('curr'), 'USD');
  assert.doesNotMatch(url.href, /125000|Example/);
  assert.throws(() => P.googleURL({ ...q, from: 'XXX&key=other' }));
});
