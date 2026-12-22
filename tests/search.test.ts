import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePage, searchURL } from '../src/search.ts';
import { flight, html, page, route as q } from './fixtures.ts';
import { setup, record } from './harness.ts';
import { key } from '../src/core.ts';

test('the public GET is pinned to an exact one-way search without user data', () => {
  const extra = { ...q, program: 'Private loyalty program', fees: 200, extra: '&email=secret' };
  assert.equal(
    searchURL(extra),
    'https://www.google.com/travel/flights?tfs=CBwQAhogEgoyMDI3LTAxLTE5KAFqBwgBEgNFV1JyBwgBEgNCS0tAAUgBcAGYAQI&hl=en&gl=US&curr=USD',
  );
  for (const change of [
    { from: 'NYC?query=x' },
    { to: 'EWR' },
    { date: '2027-02-30' },
    { stops: -1 },
    { stops: 1.5 },
  ])
    assert.throws(() => searchURL({ ...q, ...change }));
  const urls = ['economy', 'premium', 'business', 'first'].flatMap((cabin) =>
    [0, 1, 2].map((stops) => searchURL({ ...q, stops, cabin: cabin as typeof q.cabin })),
  );
  assert.equal(new Set(urls).size, 12);
});

for (const cabin of ['economy', 'premium', 'business', 'first'] as const) {
  test(cabin + ' must match on every leg, including connecting flights', () => {
    const query = { ...q, cabin };
    const mixed = flight(query, 250);
    mixed.legs[1]![16] = cabin === 'economy' ? 3 : 1;
    const actual = parsePage(html([mixed.row, flight(query, 530).row]), query);
    assert.ok(actual.offer);
    assert.equal(actual.offer.cash, 530);
    assert.equal(actual.offer?.estimated, true);
    assert.equal(actual.offer?.time, '12:25 AM');
    assert.match(
      actual.link,
      /^https:\/\/www\.google\.com\/travel\/flights\/booking\?tfs=[\w-]+&curr=USD&gl=US&hl=en$/,
    );
  });
}

type Row = ReturnType<typeof flight>;
const invalid: Record<string, (r: Row) => void> = {
  'wrong destination': (r) => {
    r.legs[1]![6] = 'HKG';
  },
  'different city airport': (r) => {
    r.legs[0]![3] = 'JFK';
  },
  'airport transfer': (r) => {
    r.legs[1]![3] = 'SAW';
  },
  'earlier date': (r) => {
    r.legs[0]![20] = [2027, 1, 18];
  },
  'invalid calendar day': (r) => {
    r.legs[0]![21] = [2027, 2, 30];
  },
  'invalid local minute': (r) => {
    r.legs[0]![8] = [13, 61];
  },
  'hidden cabin': (r) => {
    r.legs[1]![16] = null;
  },
  'self transfer': (r) => {
    r.detail[12] = true;
  },
  'numeric self transfer': (r) => {
    r.detail[12] = 1;
  },
  'mixed cabin': (r) => {
    r.row[10] = 1;
  },
  'missing price': (r) => {
    r.row[1] = null;
  },
  'unknown currency': (r) => {
    r.row[1] = [[null, 1], 'unrecognized'];
  },
  'unknown carrier': (r) => {
    r.legs[0]![22] = ['FOO', '99'];
  },
  'malformed flight number': (r) => {
    r.legs[1]![22] = ['TK', '25&redirect'];
  },
  'bidi controls': (r) => {
    r.detail[1] = ['Turkey\u202ecarrier'];
  },
};
for (const [reason, mutate] of Object.entries(invalid)) {
  test('skip ' + reason + ' without losing the next eligible result', () => {
    const raw = flight(q, 99);
    mutate(raw);
    const result = parsePage(html([raw.row], [flight(q, 800).row]), q);
    assert.equal(result.offer?.cash, 800);
  });
}

test('valid wall-clock midnight, overnight departures, and local flight dates survive encoding', () => {
  const raw = flight();
  raw.legs[0]![8] = [];
  raw.legs[1]![20] = [2027, 1, 20];
  const result = parsePage(html([raw.row]), q);
  assert.equal(result.offer?.time, '12:00 AM');
  assert.ok(result.offer);
  const tfs = new URL(result.link).searchParams.get('tfs')!;
  assert.match(Buffer.from(tfs, 'base64url').toString('latin1'), /2027-01-19.*2027-01-20/s);
});

test('exclude invalid amounts, non-USD totals, and too many stops', () => {
  const bad = [0, -100, 0.006, 1000000].map((n) => flight(q, n).row);
  bad.push(flight(q, 505, 1, 'CAD').row, flight(q, 300, 2).row);
  assert.deepEqual(parsePage(html(bad), q), { error: 'no-match' });
  assert.equal(parsePage(html(bad, [flight(q, 1200.15).row]), q).offer?.cash, 1200.15);
});

test('a broad result can satisfy three distinct stop ceilings with one public request', async () => {
  const s = setup();
  const query = { ...q, stops: 2 };
  const rows = [flight(query, 900, 0).row, flight(query, 600, 1).row, flight(query, 550, 2).row];
  const broad = await s.quote(query, page(html(rows)));
  assert.equal(record(broad.offer).cash, 550);
  assert.equal(record((await s.start(q)).offer).cash, 600);
  assert.equal(record((await s.start({ ...q, stops: 0 })).offer).cash, 900);
  const links = [0, 1, 2].map((stops) => record(s.session['price:' + key({ ...q, stops })]).link);
  assert.equal(new Set(links).size, 3);
  assert.equal(s.requests.length, 1);
});

test('ties prefer fewer stops, then shorter travel, regardless of the result group', () => {
  const a = flight(q, 800, 0),
    b = flight(q, 800, 0);
  a.detail[9] = 600;
  b.detail[9] = 360;
  b.legs[0]![8] = [11, 20];
  assert.equal(parsePage(html([flight(q, 800).row, a.row], [b.row]), q).offer?.time, '11:20 AM');
});
test('an empty shell, layout changes, and hidden strings are not verified no-results or challenges', () => {
  for (const content of [
    '',
    html([]),
    '<title>Search</title>',
    html([]) + '<script>const text="too many requests"</script>',
  ]) {
    assert.deepEqual(parsePage(content, q), { error: 'unavailable' });
  }
  assert.deepEqual(parsePage(html([]) + '<p>No matching flights found.</p>', q), {
    error: 'no-results',
  });
});

for (const [reason, content] of [
  ['consent', '<h1>Before you continue to Google</h1>'],
  ['challenge', '<form id="captcha-form"></form>'],
  ['rate', '<h2>Too many requests</h2>'],
] as const) {
  test('identify ' + reason + ' and pause without any follow-up requests', async () => {
    const s = setup();
    const result = await s.quote(q, page(content));
    assert.equal(result.error, 'blocked');
    assert.equal(result.reason, reason);
    assert.equal(result.until, s.state.now + 900000);
    assert.equal(s.requests.length, 1);
  });
}

for (const [status, reason] of [
  [403, 'denied'],
  [429, 'rate'],
] as const) {
  test('decline HTTP ' + status + ' with a distinct, verifiable reason', async () => {
    const s = setup();
    const result = await s.quote(q, new Response(null, { status }));
    assert.equal(result.error, 'blocked');
    assert.equal(result.reason, reason);
    assert.equal(s.requests.length, 1);
  });
}
test('reject unrelated formats and unbounded compressed or chunked pages', async () => {
  for (const response of [
    new Response(html()),
    new Response(html(), {
      headers: { 'content-type': 'text/html', 'content-length': '99999999' },
    }),
    page('x'.repeat(8 * 1024 * 1024) + html()),
  ]) {
    const s = setup();
    assert.deepEqual(await s.quote(q, response), { error: 'unavailable' });
  }
});

function redirected(url: string, response = page()) {
  Object.defineProperties(response, { url: { value: url }, redirected: { value: true } });
  return response;
}

test('a legitimate Google Flights search redirect preserves the exact pinned query', async () => {
  const s = setup();
  const address = searchURL(q).replace('/flights?', '/flights/search?') + '&extra=1';
  assert.equal(record((await s.quote(q, redirected(address))).offer).cash, 730);
  assert.equal(s.local.searchPause, undefined);
});

test('an unrecognized redirect fails only the affected row', async () => {
  for (const response of [
    new Response(null, { status: 302 }),
    redirected('https://www.google.com/travel/flights/unsupported'),
    redirected('https://www.google.com/search?q=flights'),
    redirected(searchURL({ ...q, cabin: 'business' })),
    redirected(searchURL(q).replace('www.google.com', 'www.google.com.example.org')),
  ]) {
    const s = setup();
    assert.deepEqual(await s.quote(q, response), { error: 'unavailable' });
    assert.equal(s.local.searchPause, undefined);
    await s.advance(10_000);
    const next = { ...q, date: '2027-01-21' };
    assert.ok((await s.quote(next, page(html([flight(next).row])))).offer);
    assert.equal(s.created.length, 0);
  }
});
for (const [path, reason] of [
  ['sorry/index', 'challenge'],
  ['consent', 'consent'],
] as const) {
  test(
    'stop the queue on a confirmed ' + reason + ' redirect even if the body contains fare data',
    async () => {
      const s = setup();
      const result = await s.quote(q, redirected('https://www.google.com/' + path));
      assert.equal(result.error, 'blocked');
      assert.equal(result.reason, reason);
      await s.advance(10_000);
      assert.equal((await s.start()).error, 'blocked');
      assert.equal(s.requests.length, 1);
    },
  );
}

test('the worker honors a rate limit even when cancelling the body hangs', async () => {
  const s = setup();
  const stream = new ReadableStream({ cancel: () => new Promise<void>(() => {}) });
  const answer = s.quote(q, new Response(stream, { status: 429 }));
  await s.advance();
  await s.advance(16_000);
  assert.equal((await answer).error, 'blocked');
  assert.equal((await s.start(q)).error, 'blocked');
  assert.equal(s.requests.length, 1);
});

test('a challenge, denial or consent screen retains a longer provider retry deadline', async () => {
  for (const [reason, response] of [
    ['challenge', redirected('https://www.google.com/sorry/index')],
    ['denied', new Response(null, { status: 403 })],
    ['consent', page('<p>Before you continue to Google</p>')],
    ['rate', new Response(null, { status: 503 })],
    ['rate', new Response(null, { status: 502 })],
    ['rate', page('<html><body>Loading</body></html>')],
    ['rate', redirected('https://www.google.com/other')],
  ] as const) {
    const s = setup();
    const until = Math.floor(s.state.now / 1000) * 1000 + 3600000;
    response.headers.set('Retry-After', new Date(until).toUTCString());
    assert.deepEqual(await s.quote(q, response), { error: 'blocked', reason, until });
    await s.advance(35 * 60000);
    assert.equal((await s.start(q)).error, 'blocked');
    assert.equal(s.requests.length, 1);
  }
});

test('one Google detour after a good result is retried quickly and can never populate the cache', async () => {
  const s = setup();
  const previous = { ...q, date: '2027-01-20' };
  const next = { ...q, date: '2027-01-21' };
  assert.ok((await s.quote(previous, page(html([flight(previous).row])))).offer);
  await s.advance(500);
  const other = 'https://www.google.com/other';
  assert.deepEqual(await s.quote(q, redirected(other)), { error: 'unavailable' });
  assert.deepEqual(await s.call({ type: 'cached', queries: [q] }), { quotes: {} });
  assert.equal((await s.start(next)).waitMs, 1250);
  await s.advance(1250);
  assert.deepEqual(await s.quote(next, redirected(other)), { error: 'unavailable' });
  assert.equal((await s.start(q)).waitMs, 10000);
  assert.equal(s.created.length, 0);
});

test('a redirected notice takes precedence over an unrelated embedded fare', async () => {
  const s = setup();
  const content = page(html() + '<h1>Verify you are human</h1>');
  const result = await s.quote(q, redirected('https://www.google.com/other', content));
  assert.equal(result.error, 'blocked');
  assert.equal(result.reason, 'challenge');
  await s.advance(30000);
  assert.equal((await s.start()).error, 'blocked');
  assert.equal(s.requests.length, 1);
});

const boston = { ...q, from: 'JFK', to: 'BOS', cabin: 'business', stops: 0 } as const;
function domesticRow(query: typeof q, cash: number, code = 'AA') {
  const ticket = flight({ ...query, cabin: 'first' }, cash, 0);
  ticket.legs[0]![22] = [code, '305'];
  ticket.detail[0] = code;
  ticket.detail[1] = [code === 'AA' ? 'American' : code === 'DL' ? 'Delta' : 'United'];
  return ticket.row;
}

test('US nonstop Business can use a labeled domestic First comparison when that is all Google returns', () => {
  const other = { ...boston, from: 'EWR' };
  const third = { ...boston, from: 'LGA' };
  const response = parsePage(
    html([domesticRow(boston, 220), domesticRow(other, 287, 'UA'), domesticRow(third, 230, 'DL')]),
    boston,
    [other, third],
  );
  assert.ok(response.offer);
  assert.equal(response.offer.cash, 220);
  assert.equal(response.offer?.estimated, true);
  assert.equal(response.offer?.fare, 'Domestic First');
  assert.deepEqual(
    response.matches?.map(({ q, result }) => [q.from, result.offer.cash, result.offer.fare]),
    [
      ['EWR', 287, 'Domestic First'],
      ['LGA', 230, 'Domestic First'],
    ],
  );
  assert.equal(
    new Set([response.link, ...(response.matches ?? []).map((m) => m.result.link)]).size,
    3,
  );
});

test('an exact Business quote wins over domestic First regardless of price and order', () => {
  const domestic = domesticRow(boston, 165);
  const exact = flight(boston, 375).row;
  for (const rows of [
    [domestic, exact],
    [exact, domestic],
  ]) {
    const result = parsePage(html(rows), boston);
    assert.equal(result.offer?.cash, 375);
    assert.equal(result.offer?.fare, '');
  }
});

test('domestic First cannot leak into international, Premium, or ineligible comparisons', () => {
  for (const query of [
    { ...boston, to: 'YYZ' },
    { ...boston, from: 'LHR' },
    { ...boston, cabin: 'premium' as const },
    { ...boston, cabin: 'economy' as const },
  ]) {
    assert.equal(parsePage(html([domesticRow(query, 240)]), query).error, 'no-match');
  }
  for (const candidate of [
    domesticRow(boston, 250, 'BA'),
    domesticRow({ ...boston, from: 'LGA' }, 240),
    domesticRow({ ...boston, date: '2027-01-21' }, 260),
    flight({ ...boston, cabin: 'economy' }, 82).row,
  ]) {
    assert.equal(parsePage(html([candidate]), boston).error, 'no-match');
  }
  const price = parsePage(html([domesticRow(boston, 210)]), { ...boston, cabin: 'first' });
  assert.equal(price.offer?.cash, 210);
  assert.equal(price.offer?.fare, '');
});

test('Chicago to Greensboro accepts only an unbroken domestic First itinerary and checks the stop ceiling', () => {
  const q = { ...boston, from: 'ORD', to: 'GSO', stops: 1 };
  const via = (airport = 'CLT', cabin = 4, code = 'AA') => {
    const trip = flight({ ...q, cabin: 'first' }, 320);
    trip.legs[0]![6] = trip.legs[1]![3] = airport;
    trip.legs[0]![22] = ['AA', '331'];
    trip.legs[1]![22] = [code, '4731'];
    trip.legs[1]![16] = cabin;
    trip.detail[0] = 'AA';
    trip.detail[1] = ['American'];
    return trip.row;
  };
  const connected = via();
  const direct = domesticRow(q, 390);
  const hit = parsePage(html([connected, direct]), q);
  assert.ok(hit.offer);
  assert.equal(hit.offer.fare, 'Domestic First');
  assert.equal(hit.offer.stops, 1);
  assert.equal(hit.narrower[0]?.offer.cash, 390);
  assert.equal(parsePage(html([connected]), { ...q, stops: 0 }).error, 'no-match');
  for (const bad of [
    via('YYZ'),
    via('CLT', 1),
    via('CLT', 2),
    via('CLT', 3),
    via('CLT', 4, 'BA'),
  ]) {
    assert.equal(parsePage(html([bad]), q).error, 'no-match');
  }
  const business = flight(q, 435);
  business.legs[0]![6] = business.legs[1]![3] = 'CLT';
  const exact = parsePage(html([direct, business.row]), q);
  assert.ok(exact.offer);
  assert.equal(exact.offer.cash, 435);
  assert.equal(exact.narrower[0]?.offer.fare, 'Domestic First');
});
