import assert from 'node:assert/strict';
import { test } from 'node:test';
import { key } from '../src/core.ts';
import { searchURL } from '../src/search.ts';
import { flight, html, page, route as q } from './fixtures.ts';
import {
  booking,
  development,
  extension,
  inactive,
  owner,
  popup,
  read,
  record,
  setup,
} from './harness.ts';

const different = { ...q, cabin: 'business' } as const;
const queryKey = 'price:' + key(q);
const message = { type: 'lookup', q, trigger: 'visible', requestId: 1 };
const direct = {
  cash: 785,
  seller: 'Turkish Airlines',
  fare: 'Ecofly',
  stops: 1,
  time: '12:25 AM',
};
const expectedLink =
  'https://www.google.com/travel/flights/booking?tfs=CBwQAhpeEgoyMDI3LTAxLTE5Ih4KA0VXUhIKMjAyNy0wMS0xORoDSVNUKgJUSzICMzAiHgoDSVNUEgoyMDI3LTAxLTE5GgNCS0sqAlRLMgI2NGoHCAESA0VXUnIHCAESA0JLS0ABSAFwAYIBCwj___________8BmAEC&curr=USD&gl=US&hl=en';
const setting = (key: string, value: unknown) => ({ type: 'setting', key, value });

test('public package limits host access, worker requests, and the booking reader', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.deepEqual(m.permissions, ['storage']);
  assert.deepEqual(m.host_permissions, ['https://www.google.com/*']);
  assert.equal(
    m.content_security_policy.extension_pages,
    "script-src 'self'; object-src 'none'; base-uri 'none'; connect-src 'self' https://www.google.com/travel/flights",
  );
  assert.deepEqual(
    m.content_scripts.flatMap((item: { matches: string[] }) => item.matches),
    [
      'https://seats.aero/*',
      'https://www.seats.aero/*',
      'https://www.google.com/travel/flights/booking?*',
    ],
  );
  for (const file of ['content.js', 'flights.js', 'worker.js', 'popup.js']) {
    const js = read(file);
    assert.doesNotMatch(
      js,
      /pointLensReload|checkBuild|build\.json|\.reload\s*\(|XMLHttpRequest|WebSocket|sendBeacon|eval\(|new Function\(|tabs\.(remove|update)\(/,
    );
    assert.equal(js.match(/\bfetch\(/g)?.length ?? 0, file === 'worker.js' ? 1 : 0);
    assert.equal(js.match(/tabs\.create\(/g)?.length ?? 0, file === 'worker.js' ? 1 : 0);
  }
  assert.doesNotMatch(read('flights.js'), /\.click\(|\.focus\(|dispatchEvent|location\s*=/);
  assert.match(read('fli-js-LICENSE.txt'), /Punit Arani/);
  assert.match(read('worker.js', development), /build\.json/);
});

test('fresh installations use only a cookie-free fli-js search and keep links private', async () => {
  const s = setup();
  const q2 = { ...q, program: 'Sensitive program', points: 55000, link: 'https://example.org' };
  const quote = await s.quote(q2);
  assert.deepEqual(quote, {
    offer: { ...direct, cash: 730, fare: '', estimated: true },
    expires: s.state.now + 600_000,
  });
  const request = s.requests[0]!;
  assert.equal(request.url, searchURL(q));
  assert.deepEqual(Object.keys(request.options).sort(), [
    'cache',
    'credentials',
    'method',
    'redirect',
    'referrerPolicy',
    'signal',
  ]);
  assert.equal(request.options.credentials, 'omit');
  assert.equal(request.options.redirect, 'follow');
  assert.equal(request.options.method, 'GET');
  assert.equal(request.options.cache, 'no-store');
  assert.equal(request.options.referrerPolicy, 'no-referrer');
  assert.deepEqual(s.created, []);
  assert.equal(record(s.session[queryKey]).link, expectedLink);
  assert.deepEqual(await s.start(), quote);
  assert.deepEqual(await s.call({ type: 'cached', queries: [q] }), { quotes: { [key(q)]: quote } });
  assert.equal(s.requests.length, 1);
});

test('only top-level Seats documents can request a valid lookup', async () => {
  const s = setup();
  for (const sender of [
    { ...owner, id: 'foreign' },
    { ...owner, frameId: 1 },
    { ...owner, url: 'https://seats.aero.evil.test/' },
    { ...owner, url: 'https://example.org/' },
    { ...owner, documentId: '' },
    popup,
    booking(expectedLink),
  ])
    assert.ok(!(await s.call(message, sender)));
  for (const malformed of [
    { trigger: 'hover' },
    { requestId: 0 },
    { requestId: 1.2 },
    { q: { ...q, from: 'USA?' } },
    { q: { ...q, cabin: 'constructor' } },
  ])
    assert.deepEqual(await s.call({ ...message, ...malformed }), { error: 'invalid' });
  for (const queries of [null, [q, null], Array(65).fill(q)])
    assert.equal(await s.call({ type: 'cached', queries }), null);
  assert.equal(s.requests.length, 0);
  assert.equal(s.state.reads, 0);
});

test('automatic and requested checks survive a tab switch with no tab creation', async () => {
  for (const trigger of ['visible', 'click'] as const) {
    const s = setup();
    s.state.active = false;
    const result = s.start(q, trigger, inactive);
    await s.advance();
    s.requests[0]!.resolve(page());
    assert.equal(record((await result).offer).cash, 730);
    assert.equal(s.created.length, 0);
  }
});

test('spacing and same-market protection apply across windows and trigger types', async () => {
  const s = setup();
  const first = s.start();
  const secondOwner = {
    ...owner,
    documentId: 'second',
    tab: { ...owner.tab, id: 88, windowId: 1 },
  };
  assert.deepEqual(await s.start(different, 'click', secondOwner), {
    error: 'busy',
    waitMs: 500,
    nextStart: s.state.now + 500,
  });
  await s.advance(499);
  assert.deepEqual(await s.start(different, 'visible'), {
    error: 'busy',
    waitMs: 1,
    nextStart: s.state.now + 1,
  });
  await s.advance(1);
  assert.equal((await s.start({ ...q, stops: 2 }, 'click', secondOwner)).marketBusy, true);
  const second = s.start(different, 'click', secondOwner);
  await s.advance();
  assert.equal(s.requests.length, 2);
  s.requests[1]!.resolve(page(html([flight(different, 2200).row])));
  assert.equal(record((await second).offer).cash, 2200);
  s.requests[0]!.resolve(page());
  assert.equal(record((await first).offer).cash, 730);
  assert.equal(
    s.session.lastSuccess,
    s.session.lastOpen,
    'late replies preserve the latest success',
  );
  assert.equal((await s.start({ ...q, cabin: 'premium' })).waitMs, 500);
  assert.deepEqual(s.created, []);
});

test('only the issuing document can retire the newest obsolete automatic request', async () => {
  const s = setup();
  const a = s.start();
  await s.advance(10000);
  const b = s.start(different);
  await s.advance();
  const stop = { type: 'supersede', requestId: 2 };
  await s.call(stop, { ...owner, documentId: 'other' });
  await s.call({ ...stop, requestId: 1 });
  assert.equal(s.requests[1]!.options.signal?.aborted, false);
  await s.call(stop);
  assert.deepEqual(await b, { error: 'cleared' });
  assert.equal(s.requests[1]!.options.signal?.aborted, true);
  s.requests[0]!.resolve(page());
  assert.ok((await a).offer);
});

test('supersession never drops a priority click or a single lookup', async () => {
  const s = setup();
  const a = s.start();
  await s.call({ type: 'supersede', requestId: 1 });
  await s.advance(10000);
  const b = s.start(different, 'click');
  await s.call({ type: 'supersede', requestId: 2 });
  assert.equal(
    s.requests.every((r) => !r.options.signal?.aborted),
    true,
  );
  await s.close(12);
  assert.deepEqual(await Promise.all([a, b]), [{ error: 'cleared' }, { error: 'cleared' }]);
});

test('a failed network response or lost worker never strands the slot', async () => {
  const s = setup();
  const result = s.start();
  await s.advance();
  s.requests[0]!.reject(new Error('offline'));
  assert.deepEqual(await result, { error: 'failed' });
  await s.advance(10000);
  assert.ok((await s.quote()).offer);
  const restarted = setup(extension, s.session, s.local);
  assert.ok((await restarted.start()).offer);
  assert.equal(restarted.requests.length, 0);
});
for (const [trigger, deadline] of [
  ['visible', 15000],
  ['click', 26000],
] as const) {
  test(trigger + ' requests time out and abort the body stream', async () => {
    const s = setup();
    const result = s.start(q, trigger);
    await s.advance(deadline - 1);
    assert.equal(s.requests[0]!.options.signal?.aborted, false);
    await s.advance(1);
    assert.deepEqual(await result, { error: 'timeout' });
    assert.equal(s.requests[0]!.options.signal?.aborted, true);
    assert.deepEqual(s.created, []);
  });
}

test('clearing prices or closing the source cancels work without repopulating the cache', async () => {
  for (const action of ['clear', 'close']) {
    const s = setup();
    const pending = s.start();
    await s.advance();
    await s.close(44);
    assert.equal(s.requests[0]!.options.signal?.aborted, false);
    if (action === 'close') await s.close(12);
    else assert.deepEqual(await s.call({ type: 'clear' }, popup), { ok: true });
    assert.deepEqual(await pending, { error: 'cleared' });
    assert.equal(s.requests[0]!.options.signal?.aborted, true);
    s.requests[0]!.resolve(page());
    await s.advance();
    assert.equal(s.session[queryKey], undefined);
  }
});

test('a rate limit aborts other work, survives clear/restart and honors Retry-After', async () => {
  const s = setup();
  const a = s.start();
  await s.advance(10000);
  const b = s.start(different);
  await s.advance();
  const until = s.state.now + 1800000;
  s.requests[0]!.resolve(new Response(null, { status: 429, headers: { 'retry-after': '1800' } }));
  assert.deepEqual(await a, { error: 'blocked', reason: 'rate', until });
  assert.deepEqual(await b, { error: 'blocked', reason: 'rate', until });
  assert.equal(s.requests[1]!.options.signal?.aborted, true);
  await s.call({ type: 'clear' }, popup);
  const restarted = setup(extension, {}, s.local);
  restarted.state.now = until - 1;
  assert.deepEqual(await restarted.start(q, 'click'), {
    error: 'blocked',
    reason: 'rate',
    until,
  });
  assert.deepEqual(await restarted.call({ type: 'cached', queries: [q] }), {
    quotes: {},
    reason: 'rate',
    until,
  });
  await restarted.advance(1);
  assert.ok((await restarted.quote()).offer);
});

test('a storage failure returns a recoverable error and never creates a tab', async () => {
  const s = setup();
  const a = s.start();
  await s.advance();
  s.state.failSave = true;
  s.requests[0]!.resolve(page());
  assert.deepEqual(await a, { error: 'failed' });
  s.state.failSave = false;
  await s.advance(10000);
  assert.ok((await s.quote()).offer);
  assert.equal(s.created.length, 0);
});

test('an estimate expires at ten minutes and the next save prunes stale prices', async () => {
  const s = setup();
  const quote = await s.quote();
  s.session['price:expired'] = { ...record(s.session[queryKey]), expires: s.state.now };
  s.session.keep = 'untouched';
  await s.advance(599_999);
  assert.deepEqual(await s.start(), quote);
  await s.advance(1);
  assert.deepEqual(await s.open(quote.expires), { error: 'expired' });
  const newer = await s.quote();
  assert.notEqual(newer.expires, quote.expires);
  assert.equal(s.session['price:expired'], undefined);
  assert.equal(s.session.keep, 'untouched');
  assert.equal(s.created.length, 0);
});

test('reuse is limited to the exact airports/day/cabin and qualifying stop ceilings', async () => {
  const s = setup();
  const broad = { ...q, stops: 2 };
  const quote = await s.quote(broad);
  const queries = [
    q,
    { ...q, stops: 0 },
    { ...q, from: 'JFK' },
    { ...q, to: 'HKG' },
    { ...q, date: '2027-01-18' },
    different,
    { ...q, stops: 3 },
  ];
  assert.deepEqual(await s.call({ type: 'cached', queries }), { quotes: { [key(q)]: quote } });
  assert.deepEqual(await s.start(), quote);
  assert.deepEqual(await s.open(quote.expires), { ok: true });
  assert.equal(s.created[0]?.url, expectedLink);
  assert.equal(s.requests.length, 1);
});

test('exact caches win and nonstops cannot fill wider searches', async () => {
  const s = setup();
  const direct = { ...q, stops: 0 };
  const exact = await s.quote(direct, page(html([flight(direct, 1000).row])));
  const cache = () => s.call({ type: 'cached', queries: [q, direct] });
  assert.deepEqual(await cache(), { quotes: { [key(direct)]: exact } });
  await s.advance(10000);
  const wider = await s.quote(q, page(html([flight(direct, 900).row])));
  assert.deepEqual(await cache(), { quotes: { [key(direct)]: exact, [key(q)]: wider } });
});

test('only an explicit active click opens one pinned itinerary in the current window', async () => {
  const s = setup();
  const hit = await s.quote();
  assert.deepEqual(await s.open(1), { error: 'expired' });
  assert.deepEqual(await s.open(hit.expires, q, inactive), { error: 'inactive' });
  s.state.active = false;
  assert.deepEqual(await s.open(hit.expires), { error: 'inactive' });
  s.state.active = true;
  s.state.closed = true;
  assert.deepEqual(await s.open(hit.expires), { error: 'inactive' });
  assert.deepEqual(s.created, []);
  s.state.closed = false;
  s.state.windowId = 99;
  assert.deepEqual(await s.open(hit.expires), { ok: true });
  assert.deepEqual(s.created, [{ url: expectedLink, active: true, openerTabId: 12, windowId: 99 }]);
  assert.equal(s.requests.length, 1);
});

test('foreign, missing, and altered itinerary links cannot be opened', async () => {
  const s = setup();
  const hit = await s.quote();
  for (const link of [
    '',
    'javascript:alert(0)',
    expectedLink + '&unwanted=1',
    expectedLink.replace('google.com', 'notgoogle.com'),
    expectedLink.replace('booking', 'search'),
  ]) {
    record(s.session[queryKey]).link = link;
    assert.deepEqual(await s.open(hit.expires), { error: 'expired' });
  }
  assert.equal(s.created.length, 0);
});

test('direct verification binds tab, document, exact URL, route, carrier, time and stops', async () => {
  const s = setup();
  const hit = await s.quote({ ...q, stops: 2 });
  await s.start(q);
  const sender = booking(expectedLink);
  const identify = { type: 'identify' };
  assert.equal(await s.call(identify, sender), null);
  await s.open(hit.expires);
  assert.equal(await s.call(identify, booking(expectedLink, 46)), null);
  assert.equal(await s.call(identify, booking(expectedLink + '&other=1')), null);
  const watch = record(await s.call(identify, sender));
  assert.deepEqual(watch.q, q);
  assert.equal(watch.link, undefined);
  const second = { ...sender, documentId: 'after-navigation' };
  assert.equal(await s.call(identify, second), null);
  const confirm = { type: 'confirm', token: watch.token, offer: direct };
  for (const invalid of [second, booking(expectedLink, 46), owner])
    assert.equal(await s.call(confirm, invalid), null);
  assert.equal(await s.call({ ...confirm, token: 'other' }, sender), null);
  for (const change of [
    { cash: -1 },
    { cash: NaN },
    { cash: 1e7 },
    { fare: 'x'.repeat(81) },
    { time: '2:25 PM' },
    { seller: 'Third party' },
    { stops: 0 },
  ]) {
    assert.equal(await s.call({ ...confirm, offer: { ...direct, ...change } }, sender), null);
  }
  assert.deepEqual(await s.start(), hit);
  assert.deepEqual(await s.call(confirm, sender), { ok: true });
  assert.equal(await s.call(confirm, sender), null);
  const quote = { offer: direct, expires: s.state.now + 600_000 };
  assert.deepEqual(await s.start(), quote);
  assert.deepEqual(await s.start({ ...q, stops: 2 }), quote);
  assert.deepEqual(s.notices, [
    {
      id: 12,
      message: { type: 'confirmed', q, previous: hit.expires, quote },
      options: { documentId: 'original' },
    },
  ]);
  assert.equal(s.created.length, 1);
  await s.advance(599_999);
  assert.deepEqual(await s.start(), quote);
  await s.advance(1);
  assert.deepEqual(await s.open(quote.expires), { error: 'expired' });
});

for (const reason of ['clear', 'source close', 'booking close', 'expiry', 'replacement']) {
  test('late confirmation ignored after ' + reason, async () => {
    const s = setup();
    const hit = await s.quote();
    await s.open(hit.expires);
    const sender = booking(expectedLink);
    const watch = record(await s.call({ type: 'identify' }, sender));
    if (reason === 'clear') await s.call({ type: 'clear' }, popup);
    if (reason === 'source close') await s.close(12);
    if (reason === 'booking close') await s.close(45);
    if (reason === 'expiry') await s.advance(30000);
    if (reason === 'replacement') record(s.session[queryKey]).expires = s.state.now + 1000;
    assert.equal(
      await s.call({ type: 'confirm', token: watch.token, offer: direct }, sender),
      null,
    );
    assert.equal(s.notices.length, 0);
    assert.equal(s.created.length, 1);
  });
}

test('stored legacy switches cannot disable estimates, background work, or verification', async () => {
  const s = setup(
    extension,
    {},
    { preferences: { automatic: false, background: false, verify: false } },
  );
  s.state.active = false;
  const hit = s.start(q, 'visible', inactive);
  await s.advance();
  assert.equal(s.requests.length, 1);
  s.requests[0]!.resolve(page());
  const quote = await hit;
  assert.equal(record(quote.offer).cash, 730);
  assert.equal(s.created.length, 0);
  s.state.active = true;
  assert.deepEqual(await s.open(quote.expires), { ok: true });
  assert.ok(record(await s.call({ type: 'identify' }, booking(expectedLink))).token);
});

test('the popup can only clear prices and ignores removed preference messages', async () => {
  const s = setup();
  const quote = await s.quote();
  for (const sender of [owner, booking(expectedLink)]) {
    assert.equal(await s.call(setting('automatic', false), sender), null);
    assert.equal(await s.call({ type: 'clear' }, sender), null);
  }
  for (const bad of [
    setting('__proto__', false),
    setting('automatic', 'yes'),
    setting('mode', true),
  ])
    assert.equal(await s.call(bad, popup), null);
  assert.deepEqual(s.local, {});
  assert.deepEqual(await s.start(), quote);
  assert.equal(await s.call(setting('background', false), popup), null);
  await s.call({ type: 'clear' }, popup);
  assert.equal(s.session[queryKey], undefined);
  assert.equal(s.local.preferences, undefined);
});

const packagedBuild: { id: string } = JSON.parse(read('build.json', development));
const check = { type: 'checkBuild', id: packagedBuild.id };
const nextId = 'a'.repeat(64);
test('the public worker ignores development checks without reading files or restarting', async () => {
  const s = setup();
  s.build.id = nextId;
  assert.equal(await s.call(check), null);
  assert.equal(s.build.reads, 0);
  assert.equal(s.build.reloads, 0);
  assert.deepEqual(s.local, {});
});
test('only a focused Seats page can check a complete local build', async () => {
  const s = setup(development);
  for (const other of [
    inactive,
    booking(expectedLink),
    { ...owner, id: 'another' },
    { ...owner, frameId: 2 },
  ])
    assert.ok(!(await s.call(check, other)));
  await s.call({ type: 'checkBuild', id: 'broken' });
  s.build.update_url = 'https://example.org';
  await s.call(check);
  assert.equal(s.build.reads, 0);
  s.build.update_url = '';
  for (const id of ['', '<html>', 'a'.repeat(63), packagedBuild.id]) {
    s.build.id = id;
    assert.equal(record(await s.call(check)).reloading, false);
  }
  assert.equal(s.build.reads, 4);
  assert.equal(s.build.reloads, 0);
});

test('a slow local build file cannot hold up cached fares or a new search', async () => {
  const s = setup(development);
  let release!: () => void;
  s.build.delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  s.build.id = nextId;
  const checkResult = s.call(check);
  await s.advance();
  assert.equal(s.build.reads, 1);
  let prices;
  const read = s.call({ type: 'cached', queries: [q] }).then((result) => {
    prices = result;
  });
  const hit = s.start();
  await s.advance();
  release();
  assert.deepEqual(prices, { quotes: {} });
  assert.equal(s.requests.length, 1);
  assert.deepEqual(await checkResult, { reloading: false });
  s.requests[0]!.resolve(page());
  assert.ok((await hit).offer);
  await read;
});

test('Dev reload drains network requests then restarts exactly once', async () => {
  const s = setup(development);
  s.build.id = nextId;
  const hit = s.start();
  await s.advance(10000);
  assert.deepEqual(await s.call(check), { reloading: false });
  assert.equal((await s.start(different)).error, 'busy');
  assert.equal(s.requests.length, 1);
  s.requests[0]!.resolve(page());
  assert.ok((await hit).offer);
  assert.deepEqual(await s.call(check), { reloading: true });
  assert.deepEqual(await s.call(check), { reloading: true });
  await s.advance(200);
  assert.equal(s.build.reloads, 1);
  assert.deepEqual(s.created, []);
});
test('a fresh worker respects the verification pause and recognizes older pages', async () => {
  const s = setup(development);
  s.build.id = packagedBuild.id;
  const oldPage = { ...check, id: nextId };
  s.session.pause = s.state.now + 10000;
  assert.deepEqual(await s.call(oldPage), { reloading: false });
  await s.advance(10000);
  assert.deepEqual(await s.call(oldPage), { reloading: true });
  await s.advance(200);
  assert.equal(s.build.reloads, 1);
});

test('a confirmed update clears the previous transition lock exactly once', async () => {
  const s = setup(development);
  s.build.id = packagedBuild.id;
  s.local.pointLensReload = nextId + ':' + packagedBuild.id;
  assert.deepEqual(await s.call(check), { reloading: false });
  assert.equal(s.local.pointLensReload, undefined);
  assert.equal(s.build.reloads, 0);
});

test('after a provider cooldown the worker resumes with a twenty-second interval', async () => {
  const s = setup();
  s.local.searchPause = { until: s.state.now - 1, reason: 'rate' };
  assert.ok((await s.quote()).offer);
  await s.advance(10000);
  assert.deepEqual(await s.start(different), {
    error: 'busy',
    waitMs: 10000,
    nextStart: s.state.now + 10000,
  });
  await s.advance(10000);
  assert.ok((await s.quote(different, page(html([flight(different, 2100).row])))).offer);
});

test('a second tab gets an immediate scoped cache update without waiting for the launch interval', async () => {
  const s = setup();
  const a = s.start();
  const second = { ...owner, tab: { ...owner.tab, id: 65 }, documentId: 'second' };
  assert.equal((await s.start(q, 'visible', second)).error, 'busy');
  const unrelated = { ...owner, tab: { ...owner.tab, id: 66 }, documentId: 'unrelated' };
  await s.call({ type: 'cached', queries: [different] }, unrelated);
  s.requests[0]!.resolve(page());
  const result = await a;
  assert.deepEqual(s.notices, [
    { id: 65, message: { type: 'pricesReady', keys: [key(q)] }, options: { documentId: 'second' } },
  ]);
  assert.deepEqual(await s.start(q, 'visible', second), {
    offer: result.offer,
    expires: result.expires,
  });
  assert.equal(s.requests.length, 1);
});
test('price notifications skip closed documents and unrelated keys', async () => {
  const s = setup();
  const a = s.start();
  const second = { ...owner, tab: { ...owner.tab, id: 65 }, documentId: 'second' };
  await s.call({ type: 'cached', queries: [q] }, second);
  await s.close(65);
  s.requests[0]!.resolve(page());
  await a;
  assert.deepEqual(s.notices, []);
});

test('the queue gets an absolute next start that includes time in transit and honors cooldowns', async () => {
  for (const recovery of [false, true]) {
    const s = setup();
    const start = s.state.now;
    if (recovery) s.local.searchPause = { until: start - 1, reason: 'rate' };
    const work = s.call(message);
    await s.advance(450);
    s.requests[0]!.resolve(page());
    const next = start + (recovery ? 20000 : 500);
    const result = record(await work);
    assert.equal(result.nextStart, next);
    assert.equal(record(result.offer).cash, 730);
    const another = { ...message, q: different, requestId: 2 };
    assert.deepEqual(await s.call(another), {
      error: 'busy',
      waitMs: next - s.state.now,
      nextStart: next,
    });
    const fromCache = record(await s.call(message));
    assert.equal(fromCache.nextStart, undefined, 'local hits are available immediately');
    assert.equal(s.requests.length, 1);
    await s.advance(next - s.state.now);
    assert.ok((await s.quote(different, page(html([flight(different, 1300).row])))).offer);
  }
});
