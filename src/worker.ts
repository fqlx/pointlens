import { activePause, type PauseReason, type SearchPause } from './pause.ts';
import type { BrowserTab, Sender } from './browser.d.ts';
import * as P from './core.ts';
import { checkBuild, holdLookups, localBuild, validId } from './reload.ts';
import { bookingBase, search, type Match, type SearchResult } from './search.ts';
import { validGroup } from './group.ts';
import { pace, paceKeys } from './pace.ts';
import type { LookupResult, Offer, Query, Quote, Trigger, Verification } from './types.ts';

type CachedQuote = Quote & { link: string };
type Reply = (
  response:
    | LookupResult
    | { error: 'expired' | 'inactive' }
    | Verification
    | { ok: true }
    | { reloading: boolean }
    | { quotes: Record<string, Quote>; until?: number; reason?: PauseReason }
    | null,
) => void;
interface Job {
  q: Query;
  group: Query[];
  started: number;
  nextStart: number;
  trigger: Trigger;
  owner: number;
  documentId: string;
  requestId: number;
  controller: AbortController;
  deadline: ReturnType<typeof setTimeout>;
  reply: Reply;
}
interface Watch extends Verification {
  owner: number;
  source: string;
  documentId?: string;
  expires: number;
  link: string;
}
const session = chrome.storage.session;
const jobs = new Set<Job>();
let waitingTab: number | undefined;
const watches = new Map<number, Watch>();
// Remember only unanswered keys that a live Seats document requested. A
// second tab waiting on the global clock can render those prices immediately.
interface Listener {
  documentId: string;
  keys: Set<string>;
  until: number;
}
const listeners = new Map<number, Listener>();
function watchPrices(
  id: number,
  documentId: string | undefined,
  queries: Query[],
  data: Record<string, unknown>,
) {
  if (!documentId) return;
  const old = listeners.get(id);
  const keys = old?.documentId === documentId ? old.keys : new Set<string>();
  for (const q of queries) {
    const key = P.key(q);
    if (fresh(data[priceKey(q)])) keys.delete(key);
    else keys.add(key);
  }
  if (keys.size)
    listeners.set(id, {
      documentId,
      keys: new Set([...keys].slice(-128)),
      until: Date.now() + 5 * 60_000,
    });
  else listeners.delete(id);
}
function publishPrices(job: Job, quotes: Record<string, Quote>) {
  for (const [id, listener] of listeners) {
    if (listener.until <= Date.now()) {
      listeners.delete(id);
      continue;
    }
    const keys = Object.keys(quotes).filter((key) => listener.keys.delete(key));
    if (!listener.keys.size) listeners.delete(id);
    if (!keys.length || (id === job.owner && job.documentId === listener.documentId)) continue;
    void chrome.tabs
      .sendMessage(id, { type: 'pricesReady', keys }, { documentId: listener.documentId })
      .catch(() => {});
  }
}
const priceKey = (q: Query) => 'price:' + P.key(q);
const isSeats = (url?: string) => /^https:\/\/(?:www\.)?seats\.aero\//.test(url ?? '');
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const publicQuote = ({ offer, expires }: Quote): Quote => ({ offer, expires });
let recentPause: SearchPause | undefined;
function currentPause(sessionUntil: unknown, local: unknown) {
  const pause =
    activePause(recentPause) ?? activePause(local) ?? activePause({ until: sessionUntil });
  recentPause = pause;
  return pause;
}
let lock = Promise.resolve();
// Only admission and commit hold the lock. The HTTP request never blocks
// another market, a local cache read, or a cancellation.
function ordered(fn: () => Promise<void>) {
  const run = lock.then(fn);
  lock = run.catch(() => {});
  return run;
}
function fresh(value: unknown): value is CachedQuote {
  return (
    record(value) &&
    record(value.offer) &&
    typeof value.expires === 'number' &&
    value.expires > Date.now() &&
    typeof value.link === 'string' &&
    /^https:\/\/www\.google\.com\/travel\/flights\/booking\?tfs=[\w-]{10,3000}&curr=USD&gl=US&hl=en$/.test(
      value.link,
    )
  );
}

// Only a search with the same or a wider limit can answer a narrower
// query. Keep the original expiry and exact pinned itinerary on every alias.
async function readQuotes(queries: Query[], extra: string[] = []) {
  const keys = new Set(extra);
  for (const q of queries)
    for (let stops = q.stops; stops <= 5; stops++) keys.add(priceKey({ ...q, stops }));
  const data = await session.get([...keys]);
  const aliases: Record<string, CachedQuote> = {};
  for (const q of queries) {
    const key = priceKey(q);
    if (fresh(data[key])) continue;
    for (let stops = q.stops + 1; stops <= 5; stops++) {
      const candidate = data[priceKey({ ...q, stops })];
      if (!fresh(candidate) || candidate.offer.stops > q.stops) continue;
      const prev = aliases[key];
      if (!prev || candidate.expires > prev.expires) aliases[key] = candidate;
    }
  }
  if (Object.keys(aliases).length) await session.set(aliases);
  return { ...data, ...aliases };
}

async function store(matches: Match[], started: number) {
  const now = Date.now();
  const prices: Record<string, CachedQuote> = {};
  for (const { q, result } of matches) {
    let ceiling = q.stops;
    for (const winner of [result, ...result.narrower]) {
      const quote = { offer: winner.offer, link: winner.link, expires: now + P.priceLifetimeMs };
      for (; ceiling >= quote.offer.stops; ceiling--)
        prices[priceKey({ ...q, stops: ceiling })] = quote;
    }
  }
  const keys = Object.keys(prices);
  const existing = await session.get(['lastSuccess', 'nextPrune', ...keys]);
  const quotes: Record<string, Quote> = {};
  for (const key of keys) {
    // Retain a fresh individual or confirmed price, including its original
    // expiry, even if it arrived while this grouped request was in flight.
    const prev = existing[key];
    quotes[key.slice('price:'.length)] = publicQuote(fresh(prev) ? prev : prices[key]!);
    if (fresh(prev)) delete prices[key];
  }
  const { nextPrune } = existing;
  const prune = typeof nextPrune !== 'number' || nextPrune <= now;
  if (prune) {
    const data = await session.get(null);
    const stale = Object.keys(data).filter((k) => k.startsWith('price:') && !fresh(data[k]));
    if (stale.length) await session.remove(stale);
  }
  await session.set({
    ...prices,
    // A slower first reply must not undo a more recent result.
    lastSuccess: Math.max(started, Number(existing.lastSuccess) || 0),
    ...(prune ? { nextPrune: now + P.priceLifetimeMs } : {}),
  });
  return quotes;
}

function cancel(job: Job, reason: LookupResult = { error: 'cleared' }) {
  if (!jobs.delete(job)) return;
  clearTimeout(job.deadline);
  job.controller.abort();
  job.reply(reason);
}

async function finish(job: Job, result: SearchResult) {
  // A clear, a replaced search or a tab closing may have won the race.
  if (!jobs.delete(job)) return;
  clearTimeout(job.deadline);
  if (result.error === 'blocked') {
    const now = Date.now();
    const reason = result.reason ?? 'unknown';
    const until = Math.max(now + 15 * 60_000, result.retryAfter ?? 0);
    recentPause = { until, reason };
    for (const other of jobs) cancel(other, { error: 'blocked', until, reason });
    await Promise.allSettled([
      session.set({ pause: until }),
      chrome.storage.local.set({ searchPause: recentPause }),
    ]);
    return job.reply({ error: 'blocked', until, reason });
  }
  const matches = [...(result.matches ?? [])];
  if (result.offer) matches.push({ q: job.q, result });
  const noFare = result.error === 'no-match' || result.error === 'no-results';
  // A complete page with no qualifying flight is still a healthy response.
  const quotes = matches.length || noFare ? await store(matches, job.started) : {};
  if (result.error && result.incomplete && (await session.get('lastOpen')).lastOpen === job.started)
    await session.set({ lastPartial: job.started });
  if (matches.length) publishPrices(job, quotes);
  const primary = quotes[P.key(job.q)];
  const timing = matches.length || noFare ? { nextStart: job.nextStart } : {};
  if (primary) return job.reply({ ...primary, ...(job.group.length ? { quotes } : {}), ...timing });
  if (job.group.length && noFare) return job.reply({ error: 'individual', quotes, ...timing });
  return job.reply({ error: result.error ?? 'unavailable' });
}

async function lookup(
  q: Query,
  candidates: Query[],
  trigger: Trigger,
  tab: BrowserTab & { id: number },
  documentId: string,
  requestId: number,
  reply: Reply,
) {
  const [data, config] = await Promise.all([
    readQuotes([q, ...candidates], ['pause', ...paceKeys]),
    chrome.storage.local.get('searchPause'),
  ]);
  watchPrices(tab.id, documentId, [q, ...candidates], data);
  const cached = data[priceKey(q)];
  if (fresh(cached)) return reply(publicQuote(cached));
  const now = Date.now();
  const pause = currentPause(data.pause, config.searchPause);
  if (pause) return reply({ error: 'blocked', ...pause });
  if (__POINTLENS_DEV__ && holdLookups()) return reply({ error: 'busy', waitMs: 1500 });
  const { searchPause } = config;
  const recovering =
    record(searchPause) &&
    typeof searchPause.until === 'number' &&
    searchPause.until + 30 * 60_000 > now;
  const { waitMs, nextSlot, nextStart } = pace(
    data,
    recovering,
    now,
    [...jobs].map((job) => job.started),
  );
  if (waitMs > 0) {
    waitingTab ??= tab.id;
    return reply({ error: 'busy', waitMs, nextStart: now + waitMs });
  }
  if (jobs.size >= P.maxLookups) return reply({ error: 'busy', waitMs: 900 });
  const activeMarket = (route: Query) =>
    [...jobs].some(
      (other) =>
        P.sameMarket(route, other.q) || other.group.some((related) => P.sameMarket(route, related)),
    );
  if (activeMarket(q)) return reply({ error: 'busy', marketBusy: true, waitMs: 900 });
  // Tabs often wake at the same deadline. Give the first waiter one brief
  // head start so a fast tab cannot repeatedly claim every opening.
  const first = waitingTab;
  waitingTab = undefined;
  if (trigger === 'visible' && first !== undefined && first !== tab.id && listeners.has(first))
    return reply({ error: 'busy', waitMs: 200 });
  const group = candidates.filter((r) => !activeMarket(r) && !fresh(data[priceKey(r)]));
  await session.set({ previousOpen: data.lastOpen ?? 0, lastOpen: now, nextSlot });
  const controller = new AbortController();
  const deadline = setTimeout(
    () => void ordered(async () => cancel(job, { error: 'timeout' })),
    P.lookupWindowMs[trigger],
  );
  const job: Job = {
    q,
    group,
    started: now,
    nextStart,
    trigger,
    owner: tab.id,
    documentId,
    requestId,
    controller,
    deadline,
    reply,
  };
  jobs.add(job);
  void search(q, controller.signal, group)
    .then((result) => ordered(() => finish(job, result)))
    .catch(() => {
      if (jobs.has(job)) cancel(job, { error: 'failed' });
      else reply({ error: 'failed' });
    });
}

function retireExpired() {
  for (const [tab, watch] of watches) if (watch.until <= Date.now()) watches.delete(tab);
}

// This is the sole tab creation path. A trusted price click opens a normal
// user-owned page. PointLens never clicks on, navigates or closes that tab.
async function openComparison(
  q: Query,
  expires: unknown,
  tab: BrowserTab & { id: number },
  source: string,
  reply: Reply,
) {
  if (!tab.active) return reply({ error: 'inactive' });
  const key = priceKey(q);
  const cached = (await session.get(key))[key];
  if (!fresh(cached) || cached.expires !== expires) return reply({ error: 'expired' });
  const owner = await chrome.tabs.get(tab.id).catch(() => null);
  if (!owner?.active) return reply({ error: 'inactive' });
  const opened = await chrome.tabs.create({
    active: true,
    windowId: owner.windowId,
    openerTabId: tab.id,
    url: cached.link,
  });
  if (cached.offer.estimated && opened.id !== undefined && opened.id !== tab.id) {
    const { time, stops, seller } = cached.offer;
    retireExpired();
    watches.set(opened.id, {
      owner: tab.id,
      source,
      token: crypto.randomUUID(),
      q,
      choice: {
        carrier: seller,
        time,
        stops,
        ...(cached.offer.fare === 'Domestic First' ? { domesticFirst: true } : {}),
      },
      until: Math.min(cached.expires, Date.now() + 30_000),
      expires: cached.expires,
      link: cached.link,
    });
  }
  reply({ ok: true });
}

function directOffer(value: unknown, watch: Watch): Offer | undefined {
  if (!record(value)) return;
  const { cash, seller, fare, time, stops } = value;
  if (
    typeof cash !== 'number' ||
    !Number.isFinite(cash) ||
    cash <= 0 ||
    cash >= 1e6 ||
    typeof fare !== 'string' ||
    fare.length > 80 ||
    (watch.choice.domesticFirst && fare !== 'Domestic First') ||
    typeof seller !== 'string' ||
    seller.toLowerCase() !== watch.choice.carrier.toLowerCase() ||
    time !== watch.choice.time ||
    stops !== watch.choice.stops
  )
    return;
  return { cash, seller, fare, time, stops };
}

async function booking(msg: Record<string, unknown>, sender: Sender, reply: Reply) {
  const id = sender.tab?.id;
  if (id === undefined || !sender.documentId) return reply(null);
  retireExpired();
  const watch = watches.get(id);
  if (
    !watch ||
    watch.link !== sender.url ||
    (watch.documentId && watch.documentId !== sender.documentId)
  )
    return reply(null);
  const { token, q, choice, until } = watch;
  if (msg.type === 'identify') {
    watch.documentId = sender.documentId;
    return reply({ token, q, choice, until });
  }
  if (msg.type !== 'confirm' || msg.token !== token || watch.documentId !== sender.documentId)
    return reply(null);
  const offer = directOffer(msg.offer, watch);
  if (!offer) return reply(null);
  watches.delete(id);
  const keys = Array.from({ length: 6 }, (_, stops) => priceKey({ ...q, stops }));
  const data = await session.get(keys);
  const quote: CachedQuote = { offer, expires: Date.now() + P.priceLifetimeMs, link: watch.link };
  const updates: Record<string, CachedQuote> = {};
  for (const key of keys) {
    const candidate = data[key];
    if (
      fresh(candidate) &&
      candidate.offer.estimated &&
      candidate.link === watch.link &&
      candidate.expires === watch.expires
    )
      updates[key] = quote;
  }
  if (!updates[priceKey(q)]) return reply(null);
  await session.set(updates);
  void chrome.tabs
    .sendMessage(
      watch.owner,
      { type: 'confirmed', q, previous: watch.expires, quote: publicQuote(quote) },
      { documentId: watch.source },
    )
    .catch(() => {});
  reply({ ok: true });
}

async function clearPrices(reply: Reply) {
  for (const job of jobs) cancel(job);
  watches.clear();
  listeners.clear();
  waitingTab = undefined;
  const keys = Object.keys(await session.get(null)).filter((k) => k.startsWith('price:'));
  if (keys.length) await session.remove(keys);
  await chrome.storage.local.set({ cleared: Date.now() });
  reply({ ok: true });
}

async function handle(msg: Record<string, unknown>, sender: Sender, reply: Reply) {
  if (sender.url === chrome.runtime.getURL('popup.html'))
    return msg.type === 'clear' ? clearPrices(reply) : reply(null);
  if (sender.url?.startsWith(bookingBase + '?')) return booking(msg, sender, reply);
  const id = sender.tab?.id;
  if (!isSeats(sender.url) || !sender.tab || id === undefined) return reply(null);
  if (__POINTLENS_DEV__ && msg.type === 'checkBuild') {
    if (!sender.tab.active) return reply(null);
    const contentId = msg.id;
    if (!validId(contentId) || chrome.runtime.getManifest().update_url)
      return reply({ reloading: false });
    // A cloud-backed build file can be slow. Let checks and cache hits pass
    // while it loads, then sample the current jobs when deciding to reload.
    void localBuild()
      .then((id) =>
        ordered(async () => reply({ reloading: await checkBuild(contentId, id, jobs.size > 0) })),
      )
      .catch(() => reply({ reloading: false }));
    return;
  }
  if (msg.type === 'cached') {
    if (!Array.isArray(msg.queries) || msg.queries.length > 64) return reply(null);
    const queries: unknown[] = [...msg.queries];
    if (!queries.every(P.valid)) return reply(null);
    const quotes: Record<string, Quote> = {};
    const [data, config] = await Promise.all([
      readQuotes(queries, ['pause']),
      chrome.storage.local.get('searchPause'),
    ]);
    watchPrices(id, sender.documentId, queries, data);
    for (const q of queries) {
      const hit = data[priceKey(q)];
      if (fresh(hit)) quotes[P.key(q)] = publicQuote(hit);
    }
    return reply({ quotes, ...currentPause(data.pause, config.searchPause) });
  }
  if (!sender.documentId) return reply(null);
  if (msg.type === 'supersede') {
    const job = [...jobs].at(-1);
    if (
      jobs.size === P.maxLookups &&
      job?.trigger === 'visible' &&
      job.owner === id &&
      job.documentId === sender.documentId &&
      job.requestId === msg.requestId
    )
      cancel(job);
    return reply(null);
  }
  if (msg.type !== 'lookup' && msg.type !== 'openComparison') return reply(null);
  if (!P.valid(msg.q)) return reply({ error: 'invalid' });
  const { from, to, cabin, date, stops } = msg.q;
  const q = { from, to, cabin, date, stops };
  const tab = { ...sender.tab, id };
  if (msg.type === 'openComparison')
    return openComparison(q, msg.expires, tab, sender.documentId, reply);
  if (
    (msg.trigger !== 'visible' && msg.trigger !== 'click') ||
    typeof msg.requestId !== 'number' ||
    !Number.isSafeInteger(msg.requestId) ||
    msg.requestId <= 0
  )
    return reply({ error: 'invalid' });
  const group = msg.group === undefined ? [] : msg.group;
  if (!validGroup(q, group) || (msg.trigger === 'click' && group.length))
    return reply({ error: 'invalid' });
  const routes = group.map(({ from, to, cabin, date, stops }) => ({
    from,
    to,
    cabin,
    date,
    stops,
  }));
  return lookup(q, routes, msg.trigger, tab, sender.documentId, msg.requestId, reply);
}

chrome.runtime.onMessage.addListener((msg: unknown, sender, reply: Reply) => {
  if (sender.id !== chrome.runtime.id || (sender.frameId ?? 0) !== 0 || !record(msg)) return false;
  void ordered(() => handle(msg, sender, reply)).catch(() => reply({ error: 'failed' }));
  return true;
});
chrome.tabs.onRemoved.addListener((id) =>
  ordered(async () => {
    listeners.delete(id);
    if (waitingTab === id) waitingTab = undefined;
    for (const job of jobs) if (job.owner === id) cancel(job);
    for (const [tab, watch] of watches) if (tab === id || watch.owner === id) watches.delete(tab);
  }),
);
