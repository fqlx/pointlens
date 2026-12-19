import type { BrowserTab, Sender } from './browser.d.ts';
import * as P from './core.ts';
import { checkBuild, restartingExtension } from './reload.ts';
import type {
  Query,
  Offer,
  Choice,
  SearchJob,
  Trigger,
  Quote,
  LookupResult,
  LookupError,
} from './types.ts';

type PriceKey = `price:${string}`;
type CachedQuote = Quote & { link?: string | undefined };
type JobResult = CachedQuote | Extract<LookupResult, { error: LookupError }>;
type Selected = Omit<Choice, 'rank'>;
interface Job extends SearchJob {
  key: PriceKey;
  trigger: Trigger;
  tab: number;
  owner: number;
  search?: string | undefined;
}
interface SessionState {
  job?: Job;
  pause?: number;
  lastOpen?: number;
  [key: PriceKey]: CachedQuote | undefined;
}
type Reply = (
  response:
    | LookupResult
    | Job
    | { ok: true }
    | { reloading: boolean }
    | { quotes: Record<string, Quote> }
    | null,
) => void;
type Interruption = 'cancelled' | 'closed';
interface ManagedTab {
  tab: number;
  token: string;
  reply: Reply;
  interrupted?: Interruption;
}

const session = chrome.storage.session;
const readSession = (keys: string | string[]) => session.get(keys) as Promise<SessionState>;
const current = async () => (await readSession('job')).job;
const priceKey = (q: Query): PriceKey => `price:${P.key(q)}`;
const seats = (url?: string) => /^https:\/\/(?:www\.)?seats\.aero\//.test(url ?? '');
const flight = (url: unknown): url is string =>
  typeof url === 'string' && /^https:\/\/www\.google\.com\/travel\/flights(?:\/|[?#]|$)/.test(url);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isTrigger = (value: unknown): value is Trigger => value === 'visible' || value === 'click';

let lock = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | undefined;
function ordered(fn: () => Promise<void>): Promise<void> {
  const run = lock.then(fn);
  lock = run.catch(() => {});
  return run;
}

// Release synchronously even if the event is queued behind storage or tabs.get().
let managed: ManagedTab | undefined;
function release(tab: number, error: Interruption): void {
  if (managed?.tab === tab) managed.interrupted = error;
}

// Only the worker retains the itinerary URL. Seats gets the quote's expiry.
function itinerary(url: unknown): string | undefined {
  if (!flight(url)) return;
  try {
    const page = new URL(url);
    if (
      !/^\/travel\/flights\/(booking|search)\/?$/.test(page.pathname) ||
      !page.searchParams.get('tfs')
    )
      return;
    const link = new URL(page.origin + page.pathname);
    for (const key of ['tfs', 'tfu', 'tft']) {
      const value = page.searchParams.get(key);
      if (value) link.searchParams.set(key, value);
    }
    link.searchParams.set('curr', 'USD');
    link.searchParams.set('gl', 'US');
    link.searchParams.set('hl', 'en');
    return link.href;
  } catch {
    return;
  }
}

const publicQuote = ({ offer, expires }: Quote): Quote => ({ offer, expires });

function fresh(quote?: CachedQuote) {
  return quote?.offer && quote.expires > Date.now() ? quote : undefined;
}

async function readQuotes(queries: Query[], extra: string[] = []): Promise<SessionState> {
  // Positive stop limits share the same Flights search. A winner from a wider
  // search still wins a narrower one if it qualifies. Nonstop is a separate search.
  const requests = queries.map((q) => {
    const key = priceKey(q);
    const wider: PriceKey[] = [];
    if (q.stops > 0) {
      for (let stops = q.stops + 1; stops <= 5; stops++) wider.push(priceKey({ ...q, stops }));
    }
    return { key, wider, limit: q.stops };
  });
  const keys = new Set(requests.flatMap(({ key, wider }) => [key, ...wider]));
  const data = await readSession([...keys, ...extra]);
  const aliases: Record<PriceKey, CachedQuote> = {};
  for (const { key, wider, limit } of requests) {
    if (fresh(data[key])) continue;
    for (const candidate of wider) {
      const quote = fresh(data[candidate]);
      if (quote && quote.offer.stops <= limit && quote.expires > (aliases[key]?.expires ?? 0))
        aliases[key] = quote;
    }
  }
  // Keep the original expiry and itinerary link for openComparison under the new key.
  if (Object.keys(aliases).length) await session.set(aliases);
  return { ...data, ...aliases };
}

async function openComparison(
  q: Query,
  expires: unknown,
  tab: BrowserTab,
  reply: Reply,
): Promise<void> {
  if (!tab.active || tab.id === undefined) return reply({ error: 'invalid' });
  const key = priceKey(q);
  const cached = (await readSession(key))[key];
  if (!cached?.offer || cached.expires !== expires || !(cached.expires > Date.now()))
    return reply({ error: 'expired' });
  const url = cached.link ? itinerary(cached.link) : P.googleURL(q, false);
  if (!url) return reply({ error: 'missing' });
  await chrome.tabs.create({ active: true, windowId: tab.windowId, openerTabId: tab.id, url });
  reply({ ok: true });
}

async function finish(job: Job, result: JobResult, leaveOpen = false): Promise<void> {
  if ((await current())?.token !== job.token) return;
  clearTimeout(timer);
  await session.remove('job');
  chrome.alarms.clear('lookup-timeout').catch(() => {});

  const owner = managed?.token === job.token && managed.tab === job.tab ? managed : undefined;
  const tab =
    !leaveOpen && owner && !owner.interrupted && job.tab !== job.owner
      ? await chrome.tabs.get(job.tab).catch(() => null)
      : null;
  if (owner) managed = undefined;
  if (owner?.interrupted) result = { error: owner.interrupted };
  else if (tab?.active || tab?.pinned) result = { error: 'cancelled' };
  else if (tab && (flight(tab.url) || (!tab.url && result.error !== 'blocked')))
    await chrome.tabs.remove(job.tab).catch(() => {});

  if (result.offer) {
    await session.set({ [job.key]: result });
    owner?.reply(publicQuote(result));
  } else {
    if (result.error === 'blocked') {
      result.until = Date.now() + 15 * 60_000;
      await session.set({ pause: result.until });
    }
    owner?.reply(result);
  }
}

// A silent tab may have redirected to verification outside our site access.
// An explicit timeout from Flights is just one unavailable fare.
const silentTimeout = (job: Job) =>
  finish(job, { error: job.trigger === 'visible' ? 'blocked' : 'timeout' });

async function lookup(q: Query, trigger: Trigger, sourceId: number, reply: Reply): Promise<void> {
  if (__POINTLENS_DEV__ && restartingExtension()) return reply({ error: 'busy', waitMs: 1500 });
  const key = priceKey(q);
  const data = await readQuotes([q], ['pause', 'lastOpen', 'job']);
  const cached = fresh(data[key]);
  if (cached) return reply(publicQuote(cached));
  if (data.pause && data.pause > Date.now()) return reply({ error: 'blocked', until: data.pause });
  if (data.job) return reply({ error: 'busy', waitMs: 1200 });
  const waitMs = (data.lastOpen ?? 0) + 2500 - Date.now();
  if (waitMs > 0) return reply({ error: 'busy', waitMs });

  // If the user switched tabs before the search started, leave the visible row
  // queued until Seats regains focus.
  const owner = await chrome.tabs.get(sourceId);
  if (!owner.active)
    return reply(trigger === 'visible' ? { error: 'busy', waitMs: 400 } : { error: 'inactive' });

  // The queue holds early identification requests until the job is recorded.
  const tab = await chrome.tabs.create({
    active: false,
    windowId: owner.windowId,
    openerTabId: sourceId,
    url: P.googleURL(q),
  });
  if (tab.id === undefined) return reply({ error: 'failed' });
  if (tab.active || tab.pinned || tab.id === sourceId) return reply({ error: 'cancelled' });
  const job: Job = {
    q,
    key,
    trigger,
    tab: tab.id,
    owner: sourceId,
    until: Date.now() + (trigger === 'visible' ? 15_000 : 26_000),
    token: crypto.randomUUID(),
  };
  managed = { tab: job.tab, token: job.token, reply };
  try {
    await session.set({ job, lastOpen: Date.now() });
    if (managed.interrupted) return finish(job, { error: managed.interrupted }, true);
    timer = setTimeout(
      () => ordered(() => silentTimeout(job)),
      Math.max(0, job.until - Date.now()),
    );
    chrome.alarms.create('lookup-timeout', { when: job.until });
  } catch {
    if ((await current().catch(() => null))?.token === job.token)
      return finish(job, { error: 'failed' });
    // Never close a tab the user might now own if storage failed before save.
    managed = undefined;
    reply({ error: 'failed' });
  }
}

function selection(value: unknown, q: Query): Selected | undefined {
  if (!record(value)) return;
  const { time, stops, carrier } = value;
  if (
    typeof time !== 'string' ||
    !/^\d{1,2}:\d\d [AP]M$/.test(time) ||
    typeof stops !== 'number' ||
    !Number.isInteger(stops) ||
    stops < 0 ||
    stops > q.stops ||
    typeof carrier !== 'string' ||
    carrier.length > 100
  )
    return;
  return { time, stops, carrier, firstClass: q.cabin === 'business' && value.firstClass === true };
}

function selectedOffer(value: unknown, choice?: Selected): Offer | undefined {
  if (!choice || !record(value)) return;
  const { time, stops, cash, seller, fare } = value;
  if (
    time !== choice.time ||
    stops !== choice.stops ||
    typeof cash !== 'number' ||
    !Number.isFinite(cash) ||
    cash <= 0 ||
    cash >= 1e6 ||
    typeof seller !== 'string' ||
    !seller ||
    seller.length > 65 ||
    typeof fare !== 'string' ||
    fare.length > 80
  )
    return;
  return { cash, seller, fare, time: choice.time, stops: choice.stops };
}

async function handle(msg: Record<string, unknown>, sender: Sender, reply: Reply): Promise<void> {
  if (msg.type === 'cached') {
    if (
      !seats(sender.url) ||
      !sender.tab?.active ||
      sender.tab.id === undefined ||
      !Array.isArray(msg.queries) ||
      msg.queries.length > 64
    )
      return reply(null);
    const queries: unknown[] = [...msg.queries];
    if (!queries.every(P.valid)) return reply(null);
    const quotes: Record<string, Quote> = {};
    if (queries.length) {
      const data = await readQuotes(queries);
      for (const q of queries) {
        const cached = fresh(data[priceKey(q)]);
        if (cached) quotes[P.key(q)] = publicQuote(cached);
      }
    }
    return reply({ quotes });
  }
  if (__POINTLENS_DEV__ && msg.type === 'checkBuild') {
    if (!seats(sender.url) || !sender.tab?.active || sender.tab.id === undefined)
      return reply(null);
    return reply({ reloading: await checkBuild(msg.id) });
  }
  if (seats(sender.url) && sender.tab && (msg.type === 'lookup' || msg.type === 'openComparison')) {
    if (!P.valid(msg.q) || sender.tab.id === undefined) return reply({ error: 'invalid' });
    const { from, to, date, cabin, stops } = msg.q;
    const q = { from, to, date, cabin, stops };
    if (msg.type === 'openComparison') return openComparison(q, msg.expires, sender.tab, reply);
    if (!isTrigger(msg.trigger)) return reply({ error: 'invalid' });
    return lookup(q, msg.trigger, sender.tab.id, reply);
  }

  const job = await current();
  if (sender.url === chrome.runtime.getURL('popup.html') && msg.type === 'clear') {
    if (job) await finish(job, { error: 'cleared' });
    const keys = Object.keys(await session.get(null)).filter((k) => k.startsWith('price:'));
    await session.remove(keys);
    await chrome.storage.local.set({ cleared: Date.now() });
    return reply({ ok: true });
  }
  if (!job || !flight(sender.url) || sender.tab?.id !== job.tab || job.until < Date.now())
    return reply(null);
  if (sender.tab.active) {
    await finish(job, { error: 'cancelled' }, true);
    return reply(null);
  }
  if (msg.type === 'identify') return reply(job);
  if (msg.token !== job.token) return reply(null);
  if (msg.type === 'select' && !job.choice) {
    const choice = selection(msg.choice, job.q);
    if (!choice) return reply(null);
    const search = itinerary(msg.page) ?? itinerary(sender.url);
    await session.set({ job: { ...job, search, choice } });
    return reply({ ok: true });
  }
  if (msg.type === 'result') {
    const offer = selectedOffer(msg.offer, job.choice);
    const error =
      msg.error === 'blocked' || msg.error === 'timeout' || msg.error === 'cancelled'
        ? msg.error
        : 'unknown';
    const link = itinerary(msg.page) ?? itinerary(sender.url) ?? job.search;
    await finish(
      job,
      offer ? { offer, link, expires: Date.now() + 900_000 } : { error },
      error === 'cancelled',
    );
    return reply({ ok: true });
  }
  reply(null);
}

chrome.runtime.onMessage.addListener((msg: unknown, sender, reply: Reply) => {
  if (sender.id !== chrome.runtime.id || (sender.frameId ?? 0) > 0 || !record(msg)) return false;
  if (
    flight(sender.url) &&
    sender.tab?.id !== undefined &&
    (sender.tab.active ||
      (msg.type === 'result' && msg.error === 'cancelled' && msg.token === managed?.token))
  )
    release(sender.tab.id, 'cancelled');
  ordered(() => handle(msg, sender, reply)).catch(() => reply({ error: 'failed' }));
  return true;
});
chrome.tabs.onActivated.addListener(({ tabId }) => {
  release(tabId, 'cancelled');
  return ordered(async () => {
    const job = await current();
    if (job?.tab === tabId) await finish(job, { error: 'cancelled' }, true);
  });
});
chrome.tabs.onRemoved.addListener((id) => {
  release(id, 'closed');
  return ordered(async () => {
    const job = await current();
    if (job?.tab === id) await finish(job, { error: 'closed' }, true);
    else if (job?.owner === id) await finish(job, { error: 'cleared' });
  });
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== 'lookup-timeout') return;
  ordered(async () => {
    const job = await current();
    if (job && job.until <= Date.now()) await silentTimeout(job);
  });
});
