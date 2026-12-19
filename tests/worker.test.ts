import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { createContext, runInContext } from 'node:vm';
import type { Context } from 'node:vm';
import { parseHTML } from 'linkedom';
import type { Query, Offer } from '../src/types.ts';

const extension = join(import.meta.dirname, '../PointLens-Auto');
const development = join(import.meta.dirname, '../PointLens-Dev');
const read = (name: string, directory = extension) => readFileSync(join(directory, name), 'utf8');
function run(ctx: Context, file: 'worker.js' | 'content.js' | 'flights.js', directory = extension) {
  runInContext(read(file, directory), ctx, { filename: file });
}

const seats = { id: 'ext', url: 'https://seats.aero/search', frameId: 0, tab: { id: 12 } };
const google = {
  id: 'ext',
  url: 'https://www.google.com/travel/flights?q=JFK',
  frameId: 0,
  tab: { id: 45, active: false },
};
const owner = { ...seats, tab: { id: 12, active: true, windowId: 8 } };
const pageBase = 'https://www.google.com/travel/flights/';
const q: Query = { from: 'JFK', to: 'HKG', date: '2027-01-07', cabin: 'economy', stops: 0 };
const offer: Offer = { cash: 694, time: '1:40 PM', stops: 0, seller: 'Cathay Pacific', fare: '' };

interface Sender {
  id: string;
  url: string;
  frameId?: number;
  tab?: { id: number; active?: boolean; windowId?: number };
}
interface TabRequest {
  active: boolean;
  url: string;
  windowId: number;
  openerTabId: number;
}
interface MockState {
  created: TabRequest[];
  removed: number[];
  activeId: number;
  session: Record<string, unknown>;
  onGet?: (id: number) => void;
  onCreate?: () => void;
}
interface Manifest {
  permissions: string[];
  host_permissions?: string[];
  content_scripts: { matches: string[]; js: string[] }[];
  background: { service_worker: string };
  action: { default_popup: string };
  icons: Record<string, string>;
}

// Chrome sends plain messages across isolated worlds. Also exercise invalid messages.
function record(value: unknown): Record<string, unknown> {
  assert.ok(
    value && typeof value === 'object' && !Array.isArray(value),
    'expected a message object',
  );
  return value as Record<string, unknown>;
}
function numeric(value: unknown) {
  assert.equal(typeof value, 'number');
  return Number(value);
}
function event<Args extends unknown[], Result = void | Promise<void>>() {
  let handler: ((...args: Args) => Result) | undefined;
  return {
    addListener(fn: (...args: Args) => Result) {
      handler = fn;
    },
    emit(...args: Args) {
      assert.ok(handler, 'Expected the extension to install a Chrome listener');
      return handler(...args);
    },
  };
}
function setup(directory = extension, now = Date.now) {
  const session: Record<string, unknown> = {};
  const local: Record<string, unknown> = {};
  const build = { reads: 0, reloads: 0, id: '', update_url: '' };
  const access = { reads: 0, writes: 0 };
  const deadline = { alarm: 0, timer: 0 };
  const s: MockState = { created: [], removed: [], session, activeId: 12 };
  const onMessage = event<[unknown, Sender, (value: unknown) => void], boolean>();
  const onActivated = event<[{ tabId: number }]>();
  const onRemoved = event<[number]>();
  const onAlarm = event<[{ name: string }]>();
  const chrome = {
    storage: {
      local: {
        async get() {
          return { ...local };
        },
        async remove(keys: string | string[]) {
          for (const key of [keys].flat()) delete local[key];
        },
        async set(values: Record<string, unknown>) {
          Object.assign(local, values);
        },
      },
      session: {
        async set(values: Record<string, unknown>) {
          access.writes++;
          Object.assign(session, values);
        },
        async get(keys: string | string[] | null) {
          access.reads++;
          return keys === null
            ? { ...session }
            : Object.fromEntries(
                [keys]
                  .flat()
                  .filter((k) => k in session)
                  .map((k) => [k, session[k]]),
              );
        },
        async remove(keys: string | string[]) {
          for (const k of [keys].flat()) delete session[k];
        },
      },
    },
    runtime: {
      id: 'ext',
      getURL: (file: string) => 'chrome-extension://ext/' + file,
      getManifest: () => ({ update_url: build.update_url }),
      reload() {
        build.reloads++;
      },
      onMessage,
    },
    tabs: {
      async get(id: number) {
        s.onGet?.(id);
        return { id, active: id === s.activeId, windowId: 8 };
      },
      async create(opts: TabRequest) {
        s.created.push(opts);
        s.onCreate?.();
        return { id: 45 };
      },
      async remove(id: number) {
        s.removed.push(id);
      },
      onActivated,
      onRemoved,
    },
    alarms: {
      create(name: string, options: { when: number }) {
        assert.equal(name, 'lookup-timeout');
        deadline.alarm = options.when;
      },
      clear: async () => {},
      onAlarm,
    },
  };
  run(
    createContext({
      URL,
      chrome,
      Date: class extends Date {
        static override now() {
          return now();
        }
      },
      crypto: webcrypto,
      AbortSignal,
      async fetch(url: string, options: RequestInit) {
        assert.equal(url, 'chrome-extension://ext/build.json');
        assert.equal(options.cache, 'no-store');
        assert.equal(options.redirect, 'error');
        build.reads++;
        if (!build.id) throw new Error('No build marker');
        return { ok: true, json: async () => ({ id: build.id }) };
      },
      setTimeout(callback: () => void, ms: number) {
        if (ms === 200) callback();
        else deadline.timer = now() + ms;
      },
      clearTimeout() {},
    }),
    'worker.js',
    directory,
  );
  function call(data: unknown, from: Sender = google) {
    return new Promise<unknown>((resolve) => {
      if (!onMessage.emit(data, from, resolve)) resolve(false);
    });
  }
  function start(trigger = 'click', query: Query = q, from: Sender = seats) {
    return call({ type: 'lookup', q: query, trigger }, from).then(record);
  }
  async function job(from: Sender = google) {
    const reply = record(await call({ type: 'identify' }, from));
    assert.equal(typeof reply.token, 'string');
    return reply;
  }
  function created(index: number) {
    const tab = s.created[index];
    assert.ok(tab, 'expected comparison tab ' + index);
    return tab;
  }
  return Object.assign(s, {
    build,
    access,
    deadline,
    local,
    call,
    start,
    job,
    tab: created,
    active: onActivated.emit,
    close: onRemoved.emit,
    alarm: onAlarm.emit,
  });
}
test('one inactive tab, only its own messages accepted, then reuse cached quote', async () => {
  const s = setup();
  const lookup = s.start(),
    job = await s.job();
  assert.equal(s.created.length, 1);
  assert.equal(s.tab(0).active, false);
  assert.equal(new URL(s.tab(0).url).hostname, 'www.google.com');
  assert.equal((await s.start()).error, 'busy');
  assert.equal(await s.call({ type: 'identify' }, { ...google, tab: { id: 67 } }), null);
  assert.equal(await s.call({ type: 'result', token: 'wrong', offer }), null);
  const choice = { ...offer, carrier: offer.seller };
  assert.ok(record(await s.call({ type: 'select', choice, token: job.token })).ok);
  assert.equal(await s.call({ type: 'select', choice, token: job.token }), null);
  await s.call({ type: 'result', token: job.token, offer });
  assert.equal(record((await lookup).offer).cash, 694);
  assert.deepEqual(s.removed, [45]);
  assert.equal(record((await s.start()).offer).cash, 694);
  assert.equal(s.created.length, 1);
});
test('taking over the comparison tab leaves it open', async () => {
  const s = setup();
  const lookup = s.start();
  await s.job();
  await s.active({ tabId: 45 });
  assert.equal((await lookup).error, 'cancelled');
  assert.deepEqual(s.removed, []);
  assert.equal(await s.call({ type: 'identify' }), null);
});
test('a visible page or an active sender releases only the comparison tab', async () => {
  for (const active of [false, true]) {
    const s = setup(),
      lookup = s.start(),
      job = await s.job();
    const takeover = { type: 'result', token: job.token, error: 'cancelled' };
    assert.equal(await s.call(takeover, { ...google, tab: { id: 99, active: true } }), null);
    assert.equal(await s.call({ ...takeover, token: 'stale' }), null);
    assert.equal((await s.job()).token, job.token);
    if (active) await s.call({ type: 'identify' }, { ...google, tab: { id: 45, active: true } });
    else await s.call(takeover);
    assert.equal((await lookup).error, 'cancelled');
    assert.deepEqual(s.removed, []);
    assert.equal(await s.call({ type: 'identify' }), null);
  }
});
test('takeover during cleanup protects a tab even after the user switches back', async () => {
  const s = setup(),
    lookup = s.start(),
    job = await s.job();
  s.onGet = (id) => {
    if (id !== 45) return;
    s.active({ tabId: 45 });
    s.active({ tabId: 12 });
  };
  await s.call({ type: 'result', token: job.token, error: 'timeout' });
  assert.equal((await lookup).error, 'cancelled');
  assert.deepEqual(s.removed, []);
  assert.equal(await s.call({ type: 'identify' }), null);
});
test('closing Seats or clearing fares stops the lookup without reporting takeover', async () => {
  for (const clear of [false, true]) {
    const s = setup(),
      lookup = s.start();
    await s.job();
    if (clear)
      await s.call({ type: 'clear' }, { id: 'ext', url: 'chrome-extension://ext/popup.html' });
    else await s.close(12);
    assert.equal((await lookup).error, 'cleared');
    assert.deepEqual(s.removed, [45]);
    assert.equal(await s.call({ type: 'identify' }), null);
  }
});
test('the selected flight survives navigation with a strict business-only first class flag', async () => {
  for (const [cabin, firstClass, expected] of [
    ['business', true, true],
    ['economy', true, false],
    ['business', 'true', false],
  ] as const) {
    const s = setup(),
      lookup = s.start('click', { ...q, cabin });
    const job = await s.job(),
      choice = { ...offer, carrier: offer.seller, firstClass };
    const select = { type: 'select', token: job.token, choice };
    assert.ok(record(await s.call(select)).ok);
    const booking = { ...google, url: pageBase + 'booking?tfs=selected' };
    const resumed = await s.job(booking);
    assert.equal(resumed.token, job.token);
    assert.equal(record(resumed.choice).firstClass, expected);
    assert.equal(record(resumed.choice).time, offer.time);
    assert.equal(await s.call(select, booking), null);
    await s.call({ type: 'result', token: resumed.token, offer }, booking);
    assert.equal(record((await lookup).offer).cash, offer.cash);
    assert.equal(s.created.length, 1);
  }
});
test('reject unauthorized triggers and pause on a challenge', async () => {
  const s = setup();
  assert.equal((await s.start('hover')).error, 'invalid');
  assert.equal(
    await s.call({ type: 'lookup', q, trigger: 'click' }, { ...seats, id: 'other' }),
    false,
  );
  assert.equal((await s.start('auto')).error, 'invalid');
  assert.equal(s.created.length, 0);
  const lookup = s.start('visible'),
    job = await s.job();
  await s.call({ type: 'result', token: job.token, error: 'blocked' });
  assert.equal((await lookup).error, 'blocked');
  assert.equal((await s.start()).error, 'blocked');
  assert.equal(s.created.length, 1);
});
test('automatic checks have a shorter deadline than explicit checks and both use matching alarms', async () => {
  for (const [trigger, budget, reason] of [
    ['visible', 15_000, 'blocked'],
    ['click', 26_000, 'timeout'],
  ] as const) {
    let time = 1_000_000;
    const s = setup(extension, () => time);
    const lookup = s.start(trigger);
    const job = await s.job();
    assert.equal(job.until, time + budget);
    assert.equal(s.deadline.alarm, job.until);
    assert.equal(s.deadline.timer, job.until);
    time += budget - 1;
    await s.alarm({ name: 'lookup-timeout' });
    assert.ok(s.session.job);
    time++;
    await s.alarm({ name: 'lookup-timeout' });
    assert.equal((await lookup).error, reason);
    assert.equal(s.session.pause, trigger === 'visible' ? time + 900_000 : undefined);
  }
});
test('timeout and a closed tab both finish the pending request', async () => {
  for (const close of [false, true]) {
    const s = setup(),
      lookup = s.start();
    await s.job();
    if (close) await s.close(45);
    else {
      record(s.session.job).until = 1;
      await s.alarm({ name: 'lookup-timeout' });
    }
    assert.equal((await lookup).error, close ? 'closed' : 'timeout');
    assert.deepEqual(s.removed, close ? [] : [45]);
  }
});
test('no host-wide permissions, requests or reload code in the public extension', () => {
  const m: Manifest = JSON.parse(read('manifest.json'));
  assert.deepEqual(m.permissions.sort(), ['alarms', 'storage']);
  assert.equal(m.host_permissions, undefined);
  assert.deepEqual(
    m.content_scripts.flatMap((section) => section.matches),
    [
      'https://seats.aero/*',
      'https://www.seats.aero/*',
      'https://www.google.com/travel/flights',
      'https://www.google.com/travel/flights?*',
      'https://www.google.com/travel/flights/*',
    ],
  );
  const scripts = new Set([
    ...m.content_scripts.flatMap((section) => section.js),
    m.background.service_worker,
    'popup.js',
  ]);
  const requests = /fetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/i;
  for (const file of scripts) {
    const js = read(file);
    assert.doesNotMatch(js, requests);
    assert.doesNotMatch(js, /checkBuild|pointLensReload|build\.json|\.reload\s*\(/);

    const dev = read(file, development);
    const marker = 'fetch(chrome.runtime.getURL("build.json"),';
    const worker = file === m.background.service_worker;
    if (worker) assert.ok(dev.includes(marker));
    assert.doesNotMatch(worker ? dev.replace(marker, '') : dev, requests);
  }
  for (const file of [
    m.background.service_worker,
    m.action.default_popup,
    ...Object.values(m.icons),
  ])
    assert.ok(statSync(join(extension, file)).size);
});
test('visible lookups start automatically on fresh installs and ignore legacy settings', async () => {
  for (const mode of [undefined, 'off', 'click', 'hover', 'visible']) {
    const s = setup();
    if (mode) s.local.mode = mode;
    const lookup = s.start('visible'),
      job = await s.job();
    assert.equal(job.trigger, 'visible');
    const busy = await s.start('visible');
    assert.equal(busy.error, 'busy');
    assert.ok(numeric(busy.waitMs) > 0);
    assert.equal(s.created.length, 1);
    await s.call({ type: 'select', token: job.token, choice: { ...offer, carrier: offer.seller } });
    await s.call({ type: 'result', token: job.token, offer });
    assert.equal(record((await lookup).offer).cash, offer.cash);
    assert.deepEqual(s.removed, [45]);
  }
});
test('switching away before tab creation defers only automatic visible searches', async () => {
  const s = setup();
  const pending = s.start('visible');
  s.activeId = 99;
  const deferred = await pending;
  assert.equal(deferred.error, 'busy');
  assert.ok(numeric(deferred.waitMs) > 0);
  assert.equal((await s.start('click')).error, 'inactive');
  assert.equal(s.created.length, 0);
  assert.equal(s.session.lastOpen, undefined);
  assert.equal(s.session.job, undefined);

  s.activeId = 12;
  const lookup = s.start('visible'),
    job = await s.job();
  await s.call({ type: 'select', token: job.token, choice: { ...offer, carrier: offer.seller } });
  await s.call({ type: 'result', token: job.token, offer });
  assert.equal(record((await lookup).offer).cash, 694);
  assert.equal(s.created.length, 1);
});
test('visible checks respect the gap between background tabs and verification pause', async () => {
  const s = setup();
  s.session.lastOpen = Date.now();
  const waiting = await s.start('visible');
  assert.equal(waiting.error, 'busy');
  assert.ok(numeric(waiting.waitMs) > 0 && numeric(waiting.waitMs) <= 2500);
  s.session.lastOpen = 0;
  const lookup = s.start('visible'),
    job = await s.job();
  await s.call({ type: 'result', token: job.token, error: 'blocked' });
  const blocked = await lookup;
  assert.ok(numeric(blocked.until) > Date.now());
  assert.equal((await s.start('visible')).until, blocked.until);
  assert.equal(s.created.length, 1);
});
test('visible queue pauses on a lookup redirected outside site access', async () => {
  const s = setup();
  const lookup = s.start('visible');
  await s.job();
  record(s.session.job).until = 1;
  await s.alarm({ name: 'lookup-timeout' });
  assert.equal((await lookup).error, 'blocked');
  assert.equal((await s.start('visible')).error, 'blocked');
  assert.equal(s.created.length, 1);
  assert.deepEqual(s.removed, []);
});
test('a timeout reported by the Flights page does not pause the other cabins', async () => {
  const s = setup();
  const lookup = s.start('visible'),
    job = await s.job();
  await s.call({ type: 'result', token: job.token, error: 'timeout' });
  assert.equal((await lookup).error, 'timeout');
  assert.equal(s.session.pause, undefined);
  assert.deepEqual(s.removed, [45]);
});
async function priced(
  s: ReturnType<typeof setup>,
  query: Query,
  resultPage: string | null,
  resultsPage: string | null = pageBase + 'search?tfs=chosen',
) {
  const pending = s.start('click', query, owner);
  const job = await s.job();
  await s.call({
    type: 'select',
    token: job.token,
    choice: { ...offer, carrier: offer.seller },
    page: resultsPage,
  });
  await s.call({ type: 'result', token: job.token, offer, page: resultPage });
  return await pending;
}
const haneda: Query = { ...q, from: 'LGA', to: 'HND', cabin: 'business', stops: 1 };
const hanedaKey = 'LGA/HND/2027-01-07/business/';
const connection: Offer = {
  cash: 3475,
  seller: 'Air Canada',
  stops: 1,
  time: '7:55 PM',
  fare: 'Business Class Standard',
};
const booking = pageBase + 'booking?tfs=haneda';

test('a wider stop limit can supply an eligible quote, original link and expiry without another search', async () => {
  const s = setup();
  const pending = s.start('visible', { ...haneda, stops: 2 });
  const job = await s.job();
  await s.call({
    type: 'select',
    token: job.token,
    choice: { ...connection, carrier: connection.seller },
  });
  await s.call({ type: 'result', token: job.token, offer: connection, page: booking });
  const source = await pending;
  const before = s.access.reads;
  const quote = await s.start('visible', haneda);
  assert.equal(s.access.reads - before, 1);
  assert.deepEqual(structuredClone(quote), { offer: connection, expires: source.expires });
  assert.equal(s.created.length, 1);
  const open = { type: 'openComparison', q: haneda, expires: source.expires };
  assert.equal(record(await s.call(open, owner)).ok, true);
  assert.ok(s.tab(1).url.startsWith(booking + '&'));
});

test('cache-only batches validate the entire request before reading session data', async () => {
  const s = setup();
  const msg = { type: 'cached', queries: [haneda] };
  for (const sender of [
    google,
    seats,
    { ...owner, tab: { active: true } },
    { ...owner, tab: { id: 12, active: false } },
  ]) {
    assert.equal(await s.call(msg, sender as Sender), null);
  }
  for (const queries of [
    undefined,
    {},
    [haneda, null],
    [haneda, { ...haneda, stops: 6 }],
    Array(65).fill(haneda),
  ]) {
    assert.equal(await s.call({ ...msg, queries }, owner), null);
  }
  assert.deepEqual(s.access, { reads: 0, writes: 0 });
  const result = await s.call({ ...msg, queries: Array(64).fill(haneda) }, owner);
  assert.deepEqual(structuredClone(result), { quotes: {} });
  assert.deepEqual(s.access, { reads: 1, writes: 0 });
  assert.equal(s.created.length, 0);
});

test('a cache batch excludes misses, expired quotes and incompatible stops, and keeps itinerary URLs private', async () => {
  const s = setup();
  const expires = Date.now() + 60_000;
  const source = { offer: connection, expires, link: booking };
  const key = 'price:' + hanedaKey;
  s.session[key + '2'] = source;
  s.session[key + '1'] = { ...source, expires: 1 };
  s.session[key + '4'] = { ...source, expires: 1 };
  s.session.job = { token: 'busy' };
  const queries = [
    haneda,
    { ...haneda, stops: 2 },
    { ...haneda, stops: 0 },
    { ...haneda, stops: 3 },
    { ...haneda, stops: 4 },
    { ...haneda, from: 'JFK' },
    { ...haneda, to: 'NRT' },
    { ...haneda, cabin: 'economy' },
    { ...haneda, date: '2027-01-08' },
  ];
  const result = await s.call({ type: 'cached', queries }, owner);
  const expected = { offer: connection, expires };
  assert.deepEqual(structuredClone(result), {
    quotes: { [hanedaKey + '1']: expected, [hanedaKey + '2']: expected },
  });
  assert.deepEqual(s.access, { reads: 1, writes: 1 });
  assert.deepEqual(s.session.job, { token: 'busy' });
  assert.equal(s.created.length, 0);
  assert.equal(s.removed.length, 0);
  assert.equal(record(s.session[key + '1']).link, booking);
});

test('exact fresh quotes win, invalid wider selections miss and nonstop stays independent', async () => {
  const s = setup();
  const key = 'price:' + hanedaKey;
  const expires = Date.now() + 60_000;
  const exact = { offer: connection, expires };
  s.session[key + '1'] = exact;
  s.session[key + '2'] = {
    offer: { ...connection, cash: 3900, stops: 0 },
    expires: expires + 1000,
  };
  assert.deepEqual(structuredClone(await s.start('visible', haneda)), exact);
  assert.equal(s.access.writes, 0);
  s.session.lastOpen = Date.now();
  assert.equal((await s.start('visible', { ...haneda, stops: 0 })).error, 'busy');
  assert.equal((await s.start('visible', { ...haneda, stops: 3 })).error, 'busy');
  delete s.session[key + '1'];
  s.session[key + '2'] = { offer: { ...connection, stops: 2 }, expires };
  s.session[key + '3'] = { offer: connection, expires: 1 };
  assert.equal((await s.start('visible', haneda)).error, 'busy');
  assert.equal(s.access.writes, 0);
  assert.equal(s.created.length, 0);
});

test('the click opens the stored itinerary in its own active tab without running another search', async () => {
  const s = setup(),
    premium: Query = { ...q, cabin: 'premium' };
  const quote = await priced(
    s,
    premium,
    pageBase + 'booking?tfs=selected&tfu=flight&authuser=123&gl=GB#other',
  );
  assert.equal(quote.link, undefined);
  assert.equal(s.created.length, 1);
  assert.equal(
    record(
      await s.call(
        {
          type: 'openComparison',
          q: premium,
          expires: quote.expires,
          url: 'https://invalid.example/',
        },
        owner,
      ),
    ).ok,
    true,
  );
  const opened = s.tab(1),
    url = new URL(opened.url);
  assert.equal(opened.active, true);
  assert.equal(opened.openerTabId, 12);
  assert.equal(opened.windowId, 8);
  assert.equal(url.origin + url.pathname, pageBase + 'booking');
  assert.equal(url.searchParams.get('tfs'), 'selected');
  assert.equal(url.searchParams.get('tfu'), 'flight');
  assert.equal(url.searchParams.get('curr'), 'USD');
  assert.equal(url.searchParams.has('authuser'), false);
  assert.equal(url.hash, '');
  assert.equal(s.created.length, 2);
  assert.deepEqual(s.removed, [45]);
  assert.equal(await s.call({ type: 'identify' }), null);
});
test('a missing itinerary falls back to its exact cabin search and rejects unsafe destinations', async () => {
  const s = setup(),
    premium: Query = { ...q, cabin: 'premium' };
  const quote = await priced(
    s,
    premium,
    'https://www.google.com.evil.invalid/travel/flights/booking?tfs=wrong',
    pageBase + 'search?tfs=premium',
  );
  const open = { type: 'openComparison', q: premium, expires: quote.expires };
  assert.equal(record(await s.call(open, owner)).ok, true);
  assert.equal(new URL(s.tab(1).url).searchParams.get('tfs'), 'premium');
  assert.equal(
    record(await s.call(open, { ...owner, tab: { id: 12, active: false } })).error,
    'invalid',
  );
  assert.equal(record(await s.call({ ...open, q }, owner)).error, 'expired');
  assert.equal(record(await s.call({ ...open, expires: 1 }, owner)).error, 'expired');
  const priceKey = Object.keys(s.session).find((k) => k.startsWith('price:'));
  assert.ok(priceKey);
  record(s.session[priceKey]).link = 'https://www.google.com/travel/flights/other?tfs=bad';
  assert.equal(record(await s.call(open, owner)).error, 'missing');
  assert.equal(s.created.length, 2);
});
test('without a reusable URL, open the requested route and cabin on Google Flights', async () => {
  const s = setup(),
    premium: Query = { ...q, cabin: 'premium' };
  const quote = await priced(s, premium, null, null);
  const res = record(
    await s.call({ type: 'openComparison', q: premium, expires: quote.expires }, owner),
  );
  assert.equal(res.ok, true);
  const url = new URL(s.tab(1).url);
  assert.equal(url.origin, 'https://www.google.com');
  assert.equal(url.pathname, '/travel/flights');
  assert.match(url.searchParams.get('q') ?? '', /JFK to HKG on 2027-01-07 Premium economy nonstop/);
});
test('an immediately loaded Google tab can identify its job without an intermediate navigation', async () => {
  const s = setup();
  const early = new Promise<Record<string, unknown>>((resolve) => {
    s.onCreate = () => resolve(s.job());
  });
  const lookup = s.start();
  const job = await early;
  assert.equal(job.tab, 45);
  assert.equal(job.owner, 12);
  assert.equal(s.created.length, 1);
  assert.equal(s.tab(0).active, false);
  assert.match(s.tab(0).url, /^https:\/\/www\.google\.com\/travel\/flights\?/);
  await s.call({ type: 'result', token: job.token, error: 'unknown' });
  assert.equal((await lookup).error, 'unknown');
  assert.deepEqual(s.removed, [45]);
});

// Replay a real regional route through the unmodified extension scripts with
// simulated tab events, Google Flights labels, and the native award tooltip.
test(
  'visible award to airline price, automatic fee, tab cleanup and itinerary link',
  { timeout: 11000 },
  async () => {
    const s = setup();
    const { window, document } = parseHTML(
      '<html><body><table><tr>' +
        '<td data-col-id="date">Jan 7, 2027</td><td data-col-id="source">Atmos</td>' +
        '<td data-col-id="departs"><span data-slot="airport-code-badge">LGA</span></td>' +
        '<td data-col-id="arrives"><span data-slot="airport-code-badge">CAE</span></td>' +
        '<td data-col-id="economy"><button class="st-cabin-badge-host">' +
        '<div data-slot="cabin-price-badge" data-state="closed" data-grace-area-trigger=""><span>Direct</span><span>4.5k</span></div>' +
        '</button></td></tr></table></body></html>',
    );
    const badge = document.querySelector<HTMLElement>('[data-slot="cabin-price-badge"]');
    assert.ok(badge);
    badge.getBoundingClientRect = () => ({
      x: 12,
      y: 30,
      top: 30,
      bottom: 60,
      left: 12,
      right: 130,
      width: 118,
      height: 30,
      toJSON() {
        return {};
      },
    });
    Object.defineProperty(document, 'hidden', { value: false });
    document.hasFocus = () => true;
    badge.addEventListener('focus', () => {
      badge.dataset.state = 'instant-open';
      badge.parentElement?.insertAdjacentHTML(
        'beforeend',
        '<div data-reka-popper-content-wrapper=""><span class="simple-tooltip__row"><span>4,500 pts</span><span>+ $25.60 USD</span></span></div>',
      );
    });
    badge.addEventListener('blur', () => {
      badge.dataset.state = 'closed';
      document.querySelector('[data-reka-popper-content-wrapper]')?.remove();
    });
    const storage = {
      onChanged: { addListener() {} },
    };
    const ui = createContext({
      document,
      window,
      chrome: { storage, runtime: { sendMessage: (msg: unknown) => s.call(msg, owner) } },
      innerWidth: 1440,
      innerHeight: 850,
      URL,
      AbortController,
      FocusEvent: window.Event,
      PointerEvent: window.Event,
      MutationObserver: window.MutationObserver,
      setTimeout,
      clearTimeout,
      setInterval() {},
    });
    const label =
      'From 379 US dollars. Nonstop flight with American. Operated by Republic Airways as American Eagle. Leaves LaGuardia Airport at 12:29 PM on Thursday, January 7 and arrives at Columbia Metropolitan Airport at 2:47 PM on Thursday, January 7. Total duration 2 hr 18 min. 1 carry-on bag included. 0 checked bags included. Select flight';
    const listing =
      '<div role="combobox"><span aria-label="Change ticket type."></span>One way</div>' +
      '<div role="combobox"><span aria-label="Change seating class."></span>Economy (include Basic)</div>' +
      '<input aria-label="Where from? New York LGA"><input aria-label="Where to? Columbia CAE">' +
      '<input aria-label="Departure" value="Thu, Jan 7"><button aria-label="1 passenger"></button>' +
      '<div aria-label="Track prices from New York to Columbia departing 2027-01-07"></div>' +
      '<div role="link" aria-label="' +
      label +
      '"></div>';
    const flights = parseHTML('<html><body>' + listing + '</body></html>').document;
    Object.defineProperty(flights, 'hidden', { value: true });
    const location = { href: pageBase + 'search?tfs=regional' };
    const show = () => {
      for (const e of flights.querySelectorAll('*'))
        Object.defineProperty(e, 'getClientRects', { value: () => [{}], configurable: true });
    };
    show();
    const candidate = flights.querySelector<HTMLElement>('[role="link"]');
    assert.ok(candidate);
    candidate.onclick = () => {
      location.href = pageBase + 'booking?tfs=regional';
      flights.body.innerHTML =
        '<p>One wayEconomy (include Basic) 1 passenger $379 Lowest total price Selected flights Track prices Thu, Jan 7 12:29 PM – 2:47 PM AmericanOperated by Republic Airways as American Eagle 2 hr 18 min LGA–CAE Nonstop</p>' +
        '<section>Book with points Award fares for other cabins on your selected flights AA 4506 Direct 4.5k Not Available Direct 9k Not Available</section>' +
        '<h2>Booking options</h2><div>Book with American<span>Airline</span>' +
        '<button aria-label="Continue to book with American, Main Cabin for 379 US dollars">Continue</button>' +
        '<button aria-label="Continue to book with American, Main Plus for 424 US dollars">Continue</button>' +
        '<button aria-label="Continue to book with American, Main Select for 478 US dollars">Continue</button>' +
        '<button aria-label="Continue to book with American, First for 460 US dollars">Continue</button></div>';
      show();
    };
    const bg = createContext({
      document: flights,
      location,
      URL,
      setTimeout,
      clearTimeout,
      chrome: {
        runtime: { sendMessage: (msg: unknown) => s.call(msg, { ...google, url: location.href }) },
      },
    });
    s.onCreate = () => {
      if (!s.created.at(-1)?.active) run(bg, 'flights.js');
    };
    run(ui, 'content.js');
    const chip = badge.querySelector<HTMLElement>('.pl-rate');
    assert.ok(chip);
    const end = Date.now() + 8500;
    while (chip.dataset.status !== 'priced' && Date.now() < end) await pause(50);
    assert.equal(chip.textContent, '7.85¢/pt');
    assert.match(
      chip.getAttribute('aria-label') ?? '',
      /\$379 USD · American.*after \$25\.60 in award fees/,
    );
    assert.equal(s.created.length, 1);
    assert.equal(
      new URL(s.tab(0).url).searchParams.get('q'),
      'One way flights from LGA to CAE on 2027-01-07 Economy nonstop',
    );
    assert.deepEqual(s.removed, [45]);
    const click = new window.Event('click', { bubbles: true, cancelable: true });
    Object.defineProperty(click, 'isTrusted', { value: true });
    chip.dispatchEvent(click);
    await pause(50);
    assert.equal(s.tab(1)?.active, true);
    assert.ok(s.tab(1)?.url.startsWith(pageBase + 'booking?tfs=regional&'));
  },
);

const packagedBuild: { id: string } = JSON.parse(read('build.json', development));
const check = { type: 'checkBuild', id: packagedBuild.id };
const nextId = 'a'.repeat(64);

test('the public worker ignores development checks without reading files or restarting', async () => {
  const s = setup();
  s.build.id = nextId;
  assert.equal(await s.call(check, owner), null);
  assert.equal(s.build.reads, 0);
  assert.equal(s.build.reloads, 0);
  assert.deepEqual(s.local, {});
});

test('only a focused Seats page can check a completed local build', async () => {
  const s = setup(development);
  for (const other of [google, seats, { ...owner, id: 'another' }, { ...owner, frameId: 2 }]) {
    assert.ok(!(await s.call(check, other)));
  }
  await s.call({ type: 'checkBuild', id: 'broken' }, owner);
  s.build.update_url = 'https://example.org';
  await s.call(check, owner);
  assert.equal(s.build.reads, 0);
  s.build.update_url = '';
  for (const id of ['', '<html>', 'a'.repeat(63), packagedBuild.id]) {
    s.build.id = id;
    assert.equal(record(await s.call(check, owner)).reloading, false);
  }
  assert.equal(s.build.reads, 4);
  assert.equal(s.build.reloads, 0);
  assert.equal(s.created.length, 0);
});

test('reload once after the comparison ends and block new tabs during restart', async () => {
  const s = setup(development);
  s.build.id = nextId;
  const lookup = s.start();
  const job = await s.job();
  assert.equal(record(await s.call(check, owner)).reloading, false);
  assert.equal(s.build.reloads, 0);
  await s.call({ type: 'result', token: job.token, error: 'timeout' });
  assert.equal((await lookup).error, 'timeout');
  const results = await Promise.all([s.call(check, owner), s.call(check, owner)]);
  assert.ok(results.every((result) => record(result).reloading === true));
  assert.equal(s.build.reloads, 1);
  assert.equal(s.local.pointLensReload, packagedBuild.id + ':' + nextId);
  assert.equal((await s.start()).error, 'busy');
  assert.equal(s.created.length, 1);
  const restarted = setup(development);
  Object.assign(restarted.local, s.local);
  restarted.build.id = nextId;
  assert.equal(record(await restarted.call(check, owner)).reloading, false);
  assert.equal(restarted.build.reloads, 0);
});

test('a fresh worker detects an old page and respects the verification pause', async () => {
  const s = setup(development);
  s.build.id = packagedBuild.id;
  const oldPage = { ...check, id: nextId };
  s.session.pause = Date.now() + 10000;
  assert.equal(record(await s.call(oldPage, owner)).reloading, false);
  s.session.pause = 1;
  assert.equal(record(await s.call(oldPage, owner)).reloading, true);
  assert.equal(s.build.reloads, 1);
});

test('a confirmed update clears the previous transition lock exactly once', async () => {
  const s = setup(development);
  s.build.id = packagedBuild.id;
  s.local.pointLensReload = nextId + ':' + packagedBuild.id;
  assert.equal(record(await s.call(check, owner)).reloading, false);
  assert.equal(s.local.pointLensReload, undefined);
  assert.equal(s.build.reloads, 0);
});
