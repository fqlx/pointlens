import { activePause, pauseMessage, type PauseReason } from './pause.ts';
import { groupWith } from './group.ts';
import type { FareError, LookupResult, Query, Quote, Trigger } from './types.ts';
import {
  key as priceKey,
  valid,
  lookupSpacingMs,
  incompleteRetryMs,
  priceLifetimeMs,
  lookupWindowMs,
  maxLookups,
  sameMarket,
} from './core.ts';
import {
  type Award,
  type AwardDetails,
  badgeSelector,
  tooltipSelector,
  queryFor,
  readTooltip,
} from './content/awards.ts';
import { type BadgeDisplay, type CachedResult, displayFor } from './content/presentation.ts';
import { comparePriority, nextCash, type RowView, tableView } from './content/priority.ts';
import { watchBuild } from './content/reload.ts';

type Timer = ReturnType<typeof setTimeout>;

interface Badge extends Award {
  badge: HTMLElement;
  chip: HTMLSpanElement;
  controller: AbortController;
  details: AwardDetails | null;
  tip?: HTMLSpanElement;
  feeChecked?: boolean | 'offscreen';
  feeWait?: Timer | null;
  inView?: boolean;
  opening?: boolean;
  linkError?: boolean;
  inactive?: boolean;
  showFloat?: boolean;
}

interface FeeProbe {
  record: Badge;
  host: HTMLButtonElement;
  start: number;
  moved: boolean;
  timer?: Timer;
}

interface PendingLookup {
  record: Badge;
  group: Query[];
  started: number;
  requestId: number;
  missingSince?: number;
  superseded?: boolean;
  indicator?: Timer;
}

const records = new Map<Element, Badge>();
const answers = new Map<string, CachedResult>();
const pending = new Map<string, PendingLookup>();
const cacheChecked = new Set<string>();
// If a grouped page leaves out an airport, give it an individual check next.
const individual = new Set<string>();
// One budget per cash search, even if several programs share the fare.
const retryDelays = [3_000, 10_000] as const;
const incompleteDelays = [incompleteRetryMs, 3_000] as const;
const retries = new Map<
  string,
  { failures: number; due: number; error: FareError; repeatedMiss: boolean }
>();
// Trusted clicks promote a visible comparison without interrupting the current tab.
const requests = new Map<string, { order: number; id: string }>();
let nextRequest: Badge | undefined;
let requestOrder = 0;
let lookupId = 0;
let epoch = 0;
let probe: FeeProbe | undefined;
let feeTimer: Timer | undefined;
let active: Badge | undefined;
let floating: HTMLDivElement | undefined;
let queueTimer: Timer | undefined;
let retryTimer: Timer | undefined;
let scanTimer: Timer | undefined;
let scanFrame: number | undefined;
let hoverTimer: Timer | undefined;
let leaveTimer: Timer | undefined;
let settleUntil = 0;
let waitUntil = 0;
let marketWait: { q: Query; until: number } | undefined;
let pausedUntil = 0;
let reason: PauseReason = 'unknown';
let lastKeyboard = 0;
// On a saved Premium sort the user may never need to touch the header.
let selectedColumn: string | null = 'premium';
let build: ReturnType<typeof watchBuild>;
if (__POINTLENS_DEV__) {
  build = watchBuild(
    () => records.size > 0,
    () => pausedUntil > Date.now(),
  );
}

function current(record: Badge): boolean {
  return (
    record.badge.isConnected &&
    record.chip.isConnected &&
    records.get(record.badge) === record &&
    queryFor(record.badge)?.id === record.id
  );
}

// A previous miss should not hide newly available fares after the cache expires.
function cached(key: string): CachedResult | undefined {
  const entry = answers.get(key);
  return entry && entry.expires > Date.now() ? entry : undefined;
}

// A narrower search can already have an eligible itinerary. Keep its
// original key, link and expiry while checking the wider stop limit.
function comparison(record: Badge) {
  const entry = cached(record.key);
  const retry = retries.get(record.key);
  const miss = entry?.error ?? retry?.error;
  const limit = record.q.stops;
  if (
    entry?.offer ||
    requests.has(record.key) ||
    (miss && miss !== 'timeout' && miss !== 'unavailable') ||
    (!miss && (pausedUntil > Date.now() || !cacheChecked.has(record.key))) ||
    (!limit && !entry)
  )
    return { entry, q: record.q };

  let best: { entry: Quote; q: Query } | undefined;
  // On a failed nonstop lookup a wider quote is usable only if it flew nonstop.
  for (let stops = limit ? 0 : 1; stops < (limit || 6); stops++) {
    const q = { ...record.q, stops };
    const quote = cached(priceKey(q));
    if (
      quote?.offer &&
      quote.offer.stops <= limit &&
      (!best || quote.offer.cash < best.entry.offer.cash)
    )
      best = { entry: quote, q };
  }
  return best ?? { entry, q: record.q };
}

function priced(record: Badge): boolean {
  return !!comparison(record).entry?.offer;
}

const viewport =
  typeof IntersectionObserver === 'function'
    ? new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const record = records.get(entry.target);
            if (record) record.inView = entry.isIntersecting && entry.intersectionRatio >= 0.5;
          }
          schedule();
        },
        { threshold: [0, 0.5] },
      )
    : null;

function foreground(): boolean {
  return !document.hidden && document.hasFocus();
}

// A page opened in a background tab waits for its first visit. After that,
// finish pricing the current page even if the user switches tabs mid-search.
let visited = foreground();
function canStart(): boolean {
  return visited && !(__POINTLENS_DEV__ && build.refreshing());
}

function schedule(settle = false): void {
  if (settle) settleUntil = Date.now() + 160;
  if (!canStart() || queueTimer) return;
  queueTimer = setTimeout(nextVisible, 60);
}

// Keep local price reads and fee probes responsive during worker delays.
function waitForDispatch(until: number): void {
  clearTimeout(retryTimer);
  // A dispatch deadline is already debounced. Recheck the current viewport
  // and all limits now instead of paying the UI debounce a second time.
  retryTimer = setTimeout(
    () => {
      clearTimeout(queueTimer);
      nextVisible();
    },
    Math.max(0, Math.min(2_147_000_000, until - Date.now())),
  );
}

function hasSlot(): boolean {
  return pending.size < maxLookups;
}

// Stagger overlapping requests locally. The worker enforces the actual launch
// interval across all pages, so fast cache hits need no delay after completion.
function dispatchAt(): number {
  let at = waitUntil;
  for (const { started } of pending.values()) at = Math.max(at, started + lookupSpacingMs);
  return at;
}

// A wider search may satisfy a tighter stop limit. Give the second slot to
// another fare until the first itinerary's stop count is known.
function coveredByPending({ q }: Badge): boolean {
  for (const { record, group } of pending.values()) {
    if (sameMarket(record.q, q) || group.some((other) => sameMarket(other, q))) return true;
  }
  return false;
}

// A comparison from another document can cover several stop limits.
function marketWaitUntil(q: Query, now: number): number {
  return marketWait && marketWait.until > now && sameMarket(marketWait.q, q) ? marketWait.until : 0;
}

// A filter can replace every row while both slots are occupied. Give the
// newest automatic comparison a chance to yield its slot. Leaving the older
// one alone preserves work close to completion. A scroll alone never qualifies.
function yieldRemovedLookup(now: number, replacementAt: number): void {
  const latest = [...pending.values()].at(-1);
  if (!latest || latest.superseded || requests.has(latest.record.key)) return;
  if (
    !Number.isFinite(replacementAt) ||
    records.get(latest.record.badge) === latest.record ||
    [...records.values()].some(
      (row) => sameMarket(row.q, latest.record.q) || latest.group.some((q) => sameMarket(row.q, q)),
    )
  ) {
    delete latest.missingSince;
    return;
  }
  latest.missingSince ??= now;
  // Avoid cancelling during a redraw or before a replacement can launch.
  const due = Math.max(latest.missingSince + 350, dispatchAt(), replacementAt);
  if (now < due) return waitForDispatch(due);
  latest.superseded = true;
  // The original reply owns the slot until the worker aborts the fetch.
  void chrome.runtime
    .sendMessage({ type: 'supersede', requestId: latest.requestId })
    .catch(() => {});
}

// Restore already verified fares in one local read, even if a different
// route is still being priced. Cache misses stay in normal screen order.
async function restorePrices(queries: Map<string, Query>): Promise<void> {
  const generation = epoch;
  const previous = new Map([...queries.keys()].map((key) => [key, answers.get(key)]));
  if (!chrome.runtime?.sendMessage) return;
  const result = await chrome.runtime
    .sendMessage({ type: 'cached', queries: [...queries.values()] })
    .catch(() => null);
  if (generation !== epoch || !result?.quotes) return;
  let changed = false;
  if (result.until && result.until > pausedUntil && result.until > Date.now()) {
    pausedUntil = result.until;
    reason = result.reason ?? 'unknown';
    changed = true;
    waitForDispatch(pausedUntil);
  }
  for (const key of queries.keys()) {
    const quote = result.quotes[key];
    if (!quote || quote.expires <= Date.now() || pending.has(key)) continue;
    const entry = answers.get(key);
    if (entry?.offer && entry.expires >= quote.expires) continue;
    if (entry?.error && entry !== previous.get(key)) continue;
    retries.delete(key);
    answers.set(key, quote);
    requests.delete(key);
    changed = true;
  }
  if (changed) repaint();
}

function inViewport(rect: DOMRect, headerBottom = 0): boolean {
  return (
    Math.min(rect.bottom, innerHeight) - Math.max(rect.top, headerBottom) >= rect.height / 2 &&
    Math.min(rect.right, innerWidth) - Math.max(rect.left, 0) >= rect.width / 2
  );
}

function position(record: Badge): DOMRect | undefined {
  const { badge } = record;
  const rect = badge.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0 || badge.closest('[hidden]')) return;
  if (badge.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false) return;
  return current(record) ? rect : undefined;
}

function needsFee({ badge, feeChecked, details, inView }: Badge): boolean {
  return (
    (feeChecked === 'offscreen' ? !!inView : !feeChecked) &&
    details?.fee == null &&
    (badge.hasAttribute('data-grace-area-trigger') || !!badge.closest('button.st-cabin-badge-host'))
  );
}

function nextVisible(): void {
  queueTimer = undefined;
  if (!canStart()) return;

  // Sorting and scrolling can replace a badge or reassign it to a different award.
  const now = Date.now();
  const settling = now < settleUntil;
  if (pausedUntil && pausedUntil <= now) {
    pausedUntil = 0;
    repaint();
  }
  const focused = foreground();
  // Once the current results page is complete, unrelated UI changes and scroll
  // events do not need to remeasure every award. A focus change clears
  // cacheChecked, and an expiry or a new intersection makes work eligible.
  if (
    !pending.size &&
    !requests.size &&
    !active &&
    !pausedUntil &&
    ![...records.values()].some((record) => {
      const entry = cached(record.key);
      return (
        !cacheChecked.has(record.key) ||
        (!entry && (focused || !answers.has(record.key))) ||
        (focused && !probe && !feeTimer && needsFee(record))
      );
    })
  )
    return;
  const picking = hasSlot() && !settling && !pausedUntil;
  let retryAt = Infinity;
  const visible = [];
  const rows = new Map<Element, RowView>();
  const tables = new Map<HTMLTableElement, ReturnType<typeof tableView>>();
  for (const record of records.values()) {
    const { badge } = record;
    const entry = cached(record.key);
    // Finish an active queue after a switch, without repeatedly refreshing
    // an abandoned background tab every time its prices expire.
    const hasExpiredInBackground = !focused && answers.has(record.key) && !entry;
    const wantCash =
      (!hasExpiredInBackground || requests.has(record.key)) &&
      !entry &&
      !coveredByPending(record) &&
      !(retries.get(record.key)?.repeatedMiss && priced(record));
    // A worker restart or a related search can leave a verified price for
    // a failed row. Checking local storage never reruns a failed search.
    const wantCache = !cacheChecked.has(record.key) && (!entry?.offer || !!entry.offer.estimated);
    const wantFee = focused && needsFee(record);
    if (!picking && !wantCash && !wantCache && !wantFee && !pending.has(record.key)) continue;
    const table = badge.closest('table');
    if (!table) continue;
    let view = tables.get(table);
    if (!view) {
      view = tableView(table);
      tables.set(table, view);
    }
    // Price the entire rendered results page once the table enters view.
    // Keep the first screen ahead of rows below it, even after scrolling.
    const rect = position(record);
    if (rect) {
      const onScreen = inViewport(rect, view.top);
      if (!onScreen && !view.onPage) continue;
      // Each scan shares one measurement and economy price across a row's cabins.
      const tr = badge.closest('tr') ?? badge;
      let row = rows.get(tr);
      if (!row) {
        row = { top: tr.getBoundingClientRect().top, sortedBy: view.sortedBy };
        rows.set(tr, row);
      }
      if (record.q.cabin === 'economy') row.economyPoints = record.points;
      const request = requests.get(record.key);
      const retry = !request && wantCash ? retries.get(record.key) : undefined;
      const due = wantCash ? Math.max(retry?.due ?? 0, marketWaitUntil(record.q, now)) : 0;
      if (due > now) retryAt = Math.min(retryAt, due);
      visible.push({
        record,
        onScreen,
        row,
        left: rect.left,
        wantCash: wantCash && due <= now,
        due,
        wantCache,
        wantFee,
        // Keep click order, preferring the clicked program over other visible
        // awards for the same fare. Fall back to a duplicate if it scrolls away.
        requested: request
          ? request.order * 2 + Number(request.id !== record.id)
          : Number.MAX_SAFE_INTEGER,
      });
    }
  }
  const ordered = visible.sort(comparePriority);
  // Live results may replace either DOM node. Keep one primary indicator
  // on a visible award per cash query, even when a program disappears.
  for (const [key, lookup] of pending) {
    if (ordered.some(({ record }) => record === lookup.record)) continue;
    const replacement = ordered.find(({ record }) => record.key === key);
    if (replacement) {
      const previous = lookup.record;
      lookup.record = replacement.record;
      paint(previous);
      paint(lookup.record);
    }
  }
  const cash = picking && nextCash(ordered, selectedColumn);
  if (pausedUntil) waitForDispatch(pausedUntil);
  else if (settling) waitForDispatch(settleUntil);
  else if (pending.size === maxLookups) {
    // A filter may leave only a scheduled retry. Respect its original delay
    // and wake even if neither comparison has finished by then.
    yieldRemovedLookup(now, ordered.some((item) => item.wantCash) ? now : retryAt);
  } else if (cash) {
    const at = dispatchAt();
    if (Date.now() < at) waitForDispatch(at);
    else {
      const { record } = cash;
      const manual = requests.has(record.key);
      // Retry an incomplete page together once. The final attempt and
      // airports omitted by a complete response each get a separate check.
      const retrying = retries.has(record.key);
      const canGroup = ({ key }: Badge) => {
        if (individual.has(key) || requests.has(key)) return false;
        const retry = retries.get(key);
        return retrying ? retry?.failures === 1 && retry.error === 'unavailable' : !retry;
      };
      const others = canGroup(record)
        ? ordered
            .filter((item) => item.wantCash && canGroup(item.record))
            .map((item) => item.record.q)
        : [];
      void lookup(record, manual ? 'click' : 'visible', groupWith(record.q, others));
    }
  } else if (picking && Number.isFinite(retryAt)) waitForDispatch(retryAt);

  const next = ordered.find(
    ({ record }) =>
      requests.has(record.key) && (!pending.has(record.key) || pending.get(record.key)?.indicator),
  )?.record;
  if (next !== nextRequest) {
    const previous = nextRequest;
    nextRequest = next;
    if (previous) paint(previous);
    if (next) paint(next);
  }

  const fresh = new Map<string, Query>();
  for (const { record, wantCache } of ordered) {
    if (!wantCache) continue;
    cacheChecked.add(record.key);
    if (!pending.has(record.key)) fresh.set(record.key, record.q);
    if (fresh.size === 64) {
      // A high-density table can exceed the message limit. Continue the
      // batch on the next pass even if every network slot is occupied.
      schedule();
      break;
    }
  }
  if (fresh.size) void restorePrices(fresh);

  // Leave tooltip interaction and fee discovery until the user returns.
  if (!focused) return;
  // Cash lookups share route keys. Read local fees per individual award and
  // leave any tooltip the user is inspecting alone.
  // A scroll or reorder can hide the active award without a pointerleave.
  if (active?.inView !== undefined) {
    const table = active.badge.closest('table');
    const top = table ? (tables.get(table) ?? tableView(table)).top : 0;
    const rect = position(active);
    if (!rect || !inViewport(rect, top)) dismiss();
  }
  if (!settling && !probe && !active && !feeTimer)
    nextFee(ordered.filter((item) => item.wantFee).map((item) => item.record));
}

// Keep one ordered pass through the fee cells. Recheck the next award
// before opening it, since Seats can replace a row during the previous read.
function nextFee(remaining: Badge[]): void {
  feeTimer = undefined;
  if (probe || active || !foreground() || !canStart() || Date.now() < settleUntil) return;
  let fee: Badge | undefined;
  while ((fee = remaining.shift())) {
    if (!fee.chip.isConnected) return schedule();
    if (
      needsFee(fee) &&
      fee.badge.getAttribute('data-state') === 'closed' &&
      !fee.badge.closest('button')?.contains(document.activeElement) &&
      position(fee)
    )
      break;
  }
  if (!fee || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
  for (const trigger of document.querySelectorAll(
    '[data-grace-area-trigger][data-state$="open"]',
  )) {
    // A native tooltip can outlive its row's visibility. Preserve unknown
    // triggers and even partially visible awards the user might be reading.
    if (records.get(trigger)?.inView !== false) return;
    const rect = trigger.getBoundingClientRect();
    if (rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth)
      return;
  }
  readFee(fee, remaining);
}

// A slow or restarted Chrome renderer can time out before a completed
// worker reply is delivered. Restore every relevant stop limit and airport,
// never just the first badge. Read the current cache so an old reply cannot
// overwrite a newer price, cleared search or airline confirmation.
function recoverGroup(routes: Query[], generation: number) {
  if (generation !== epoch || !chrome.runtime?.id) return;
  const keys = new Map<string, Query>();
  for (const { key, q } of records.values()) {
    if (pending.has(key) || cached(key)?.offer) continue;
    if (routes.some((r) => sameMarket(r, q) && q.stops <= r.stops)) keys.set(key, q);
  }
  if (keys.size) void restorePrices(keys);
}

function retryable(error: FareError) {
  return error === 'timeout' || error === 'failed' || error === 'unavailable';
}

function recordFailure(key: string, error: FareError): void {
  if (error === 'failed') cacheChecked.delete(key);
  const previous = retries.get(key);
  const failures = previous?.failures ?? 0;
  const delay = (error === 'unavailable' ? incompleteDelays : retryDelays)[failures];
  if (retryable(error) && delay !== undefined) {
    retries.set(key, {
      failures: failures + 1,
      due: Date.now() + delay,
      error,
      repeatedMiss: previous?.error === 'timeout' && error === 'timeout',
    });
  } else {
    retries.delete(key);
    answers.set(key, { error, expires: Date.now() + priceLifetimeMs });
  }
}

async function lookup(record: Badge, trigger: Trigger, group: Query[] = []): Promise<void> {
  if (__POINTLENS_DEV__ && build.refreshing()) return;
  const { key, q } = record;
  if (pending.has(key) || !current(record) || cached(key)?.offer) return;
  if (trigger === 'click') {
    if (pausedUntil > Date.now()) return;
    const queuedBehindAnother = requests.size > 0 && !requests.has(key);
    if (!requests.has(key)) {
      requests.set(key, { order: ++requestOrder, id: record.id });
      // Ask the worker to apply the manual limits. It still enforces
      // spacing, the active tab limit and the verification pause.
      if (!queuedBehindAnother) {
        waitUntil = 0;
        clearTimeout(retryTimer);
      }
    }
    // A retry must stay eligible if the current lookup is still running.
    answers.delete(key);
    if (
      queuedBehindAnother ||
      !hasSlot() ||
      coveredByPending(record) ||
      marketWaitUntil(q, Date.now()) > 0 ||
      Date.now() < dispatchAt()
    ) {
      repaint();
      schedule();
      return;
    }
  }
  const generation = epoch;
  const orderAtDispatch = requestOrder;
  const job: PendingLookup = { record, group, started: Date.now(), requestId: ++lookupId };
  pending.set(key, job);
  if (hasSlot()) waitForDispatch(dispatchAt());
  // Retry immediately when allowed, but don't flash dots for every short
  // "busy" reply. A real search still gets its indicator after a brief delay.
  if (waitUntil) {
    waitUntil = 0;
    job.indicator = setTimeout(() => {
      delete job.indicator;
      records.forEach((item) => {
        if (item.key === key) paint(item);
      });
      if (requests.size > 1) schedule();
    }, 120);
  } else repaint();
  // Chrome may lose the response channel on a service worker restart.
  // Let the worker finish cleanup first, then release this page's queue.
  let deadline: Timer | undefined;
  let result: LookupResult;
  let overdue = false;
  try {
    const lost = new Promise<LookupResult>((resolve) => {
      const maxWait = lookupWindowMs[trigger];
      deadline = setTimeout(() => {
        overdue = true;
        resolve({ error: 'failed' });
      }, maxWait + 2_000);
    });
    const reply = chrome.runtime.sendMessage({
      type: 'lookup',
      trigger,
      q,
      requestId: job.requestId,
      ...(group.length ? { group } : {}),
    });
    void reply
      .then((value) => {
        if (overdue && (value?.offer || value?.quotes)) recoverGroup([q, ...group], generation);
      })
      .catch(() => {});
    result = (await Promise.race([reply, lost])) ?? { error: 'failed' };
  } catch {
    result = { error: 'failed' };
  } finally {
    clearTimeout(deadline);
  }
  if (generation !== epoch) return;
  clearTimeout(job.indicator);
  pending.delete(key);
  clearTimeout(retryTimer);

  // Count the time already spent waiting for Chrome to deliver the reply.
  // Cache hits, a newly clicked fare and local fee checks need no extra delay.
  if (
    result.nextStart &&
    (result.offer || result.error === 'individual') &&
    orderAtDispatch === requestOrder &&
    result.nextStart > Date.now()
  )
    waitUntil = Math.max(waitUntil, result.nextStart);
  if (result.quotes) {
    for (const other of group) {
      for (let stops = 0; stops <= other.stops; stops++) {
        const id = priceKey({ ...other, stops });
        const quote = result.quotes[id];
        if (!quote || quote.expires <= Date.now() || pending.has(id) || cached(id)?.offer) continue;
        retries.delete(id);
        requests.delete(id);
        answers.set(id, quote);
      }
      const id = priceKey(other);
      if (!cached(id)?.offer) individual.add(id);
    }
  }
  if (result.error === 'individual') {
    individual.add(key);
  } else if (result.error === 'busy' && result.marketBusy) {
    marketWait = { q, until: Date.now() + (result.waitMs || 1200) };
  } else if (result.error === 'busy') {
    // No search started. Wait until the worker becomes available.
    // A click that arrived while this automatic request was pending
    // gets its own worker decision, just like a click after the reply.
    const promoted = trigger === 'visible' && orderAtDispatch !== requestOrder;
    waitUntil = promoted ? 0 : (result.nextStart ?? Date.now() + (result.waitMs || 1200));
    if (requests.has(key)) nextRequest = record;
  } else if (result.error !== 'cleared') {
    requests.delete(key);
    if (result.error === 'blocked') {
      pausedUntil = Math.max(pausedUntil, result.until || Date.now() + 900_000);
      reason = result.reason ?? 'unknown';
      // The interrupted row stays eligible once the shared cooldown ends.
    } else if (result.offer) {
      retries.delete(key);
      answers.set(key, { offer: result.offer, expires: result.expires });
      individual.delete(key);
      // Recheck earlier cache misses immediately. Only the worker can
      // bind the original booking link and expiry to an eligible row.
      const related = new Map<string, Query>();
      for (let stops = result.offer.estimated ? 0 : result.offer.stops; stops <= q.stops; stops++) {
        if (stops === q.stops) continue;
        const query = { ...q, stops };
        const id = priceKey(query);
        if (cacheChecked.has(id) && !cached(id)?.offer) related.set(id, query);
      }
      if (related.size) void restorePrices(related);
    } else {
      recordFailure(key, result.error);
      // One failed request consumes one attempt for every airport it covered.
      if (retryable(result.error)) {
        for (const other of group) {
          const id = priceKey(other);
          if (!cached(id) && !pending.has(id)) recordFailure(id, result.error);
        }
      }
    }
  }
  if (
    result.error === 'failed' ||
    result.error === 'timeout' ||
    (result.offer && group.length && !result.quotes)
  )
    recoverGroup([q, ...group], generation);
  repaint();
  if (__POINTLENS_DEV__ && result.error !== 'busy') void build.check();
  if (canStart()) waitForDispatch(Date.now());
}

function endProbe(completed: boolean | 'offscreen' = false, keepOpen = false): void {
  clearTimeout(feeTimer);
  feeTimer = undefined;
  if (!probe) return;
  const { record, host, timer, moved } = probe;
  probe = undefined;
  clearTimeout(timer);
  record.feeChecked = completed;
  if (!keepOpen && record.badge.isConnected) {
    if (moved)
      record.badge.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    record.badge.dispatchEvent(new FocusEvent('blur'));
  }
  // Avoid flashing the native tooltip during its closing transition.
  const restore = () => {
    if (probe?.host !== host) host.removeAttribute('data-pl-reading');
  };
  if (keepOpen) restore();
  else setTimeout(restore, 180);
  if (!completed) schedule();
}

function readFee(record: Badge, remaining: Badge[]): void {
  const { badge } = record;
  const host = badge.closest('button');
  if (!host || typeof FocusEvent !== 'function') return;
  const job: FeeProbe = { record, host, start: Date.now(), moved: false };
  probe = job;
  host.setAttribute('data-pl-reading', '');
  // Trigger the site's tooltip without focusing or clicking an award.
  badge.dispatchEvent(new FocusEvent('focus'));
  function check(): void {
    if (probe !== job) return;
    const rect = foreground() && canStart() && position(record);
    if (!rect) return endProbe();
    const row = readTooltip(record);
    const age = Date.now() - job.start;
    // Some tooltips only open on pointer movement. Don't hold up the
    // rest of the page or point outside the viewport. Retry on scroll.
    const offscreen = !row && age >= 150 && record.inView === false && !inViewport(rect);
    if (record.details?.fee != null || (row && age >= 250) || offscreen || age >= 1100) {
      endProbe(offscreen ? 'offscreen' : true);
      paint(record);
      if (remaining.length) feeTimer = setTimeout(() => nextFee(remaining), 16);
      else schedule();
      return;
    }
    if (
      !row &&
      !job.moved &&
      age >= 100 &&
      inViewport(rect) &&
      typeof PointerEvent === 'function'
    ) {
      job.moved = true;
      badge.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerType: 'mouse',
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2,
        }),
      );
    }
    job.timer = setTimeout(check, age < 100 ? 16 : 40);
  }
  job.timer = setTimeout(check, 8);
}

async function activatePrice(record: Badge): Promise<void> {
  if (document.hidden || record.opening || !current(record)) return;
  const { entry, q } = comparison(record);
  if (!entry?.offer) return lookup(record, 'click');
  record.opening = true;
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'openComparison',
      q,
      expires: entry.expires,
    });
    if (response?.error === 'expired' && answers.get(priceKey(q)) === entry) {
      answers.delete(priceKey(q));
      repaint();
      return lookup(record, 'click');
    }
    record.inactive = response?.error === 'inactive';
    record.linkError = !response?.ok;
  } catch {
    record.inactive = false;
    record.linkError = true;
  } finally {
    record.opening = false;
    paint(record);
  }
}

function priceTarget(node: HTMLElement, record: Badge): void {
  // Do not let the enclosing Seats.aero award button handle a price click.
  node.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
    if (event.button === 0) event.preventDefault();
  });
  node.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.isTrusted) void activatePrice(record);
  });
}

function summary(container: HTMLElement, display: BadgeDisplay, record: Badge): void {
  const { lines } = display;
  const signature = lines.join('\n');
  if (container.dataset.summary === signature) return;
  container.dataset.summary = signature;
  const first = document.createElement('strong');
  first.textContent = lines[0];
  if (display.status === 'priced') {
    first.className = 'pl-price';
    first.setAttribute('role', 'link');
    first.setAttribute('aria-label', lines[0] + '. Open Google Flights in a new tab.');
    first.tabIndex = 0;
    priceTarget(first, record);
    first.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || !event.isTrusted) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) void activatePrice(record);
    });
  }
  const rest = lines.slice(1).map((line) => {
    const span = document.createElement('span');
    span.textContent = line;
    return span;
  });
  container.replaceChildren(first, ...rest);
}

function showFloating(record: Badge, display: BadgeDisplay): void {
  if (!floating) {
    floating = document.createElement('div');
    floating.className = 'pl-float pl-summary';
    floating.setAttribute('role', 'tooltip');
    floating.addEventListener('pointerenter', () => clearTimeout(leaveTimer));
    floating.addEventListener('pointerleave', () => leave(record));
    floating.addEventListener('focusin', () => clearTimeout(leaveTimer));
    floating.addEventListener('focusout', () => leave(record));
    floating.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') dismiss();
    });
    document.body.append(floating);
  }
  summary(floating, display, record);
  floating.classList.toggle('pl-interactive', display.status === 'priced');
  const a = record.badge.getBoundingClientRect();
  const b = floating.getBoundingClientRect();
  floating.style.left =
    Math.max(6, Math.min(innerWidth - b.width - 6, a.left + (a.width - b.width) / 2)) + 'px';
  floating.style.top = (a.top > b.height + 12 ? a.top - b.height - 7 : a.bottom + 7) + 'px';
}

// Filtering can recreate a row with a known cash price but no fee yet.
// Never copy another row's fee, even when the program and miles match.
// If a modal or hover prevents probing, fall back to the starred value.
function checkingFee(record: Badge): boolean {
  if (
    record.feeWait === null ||
    !needsFee(record) ||
    active === record ||
    typeof FocusEvent !== 'function' ||
    !foreground() ||
    !canStart()
  )
    return false;
  if (record.feeWait === undefined) {
    record.feeWait = setTimeout(() => {
      record.feeWait = null;
      if (current(record) && needsFee(record)) paint(record);
    }, 450);
  }
  return true;
}

function paint(record: Badge): void {
  const { badge, chip, key } = record;
  if (!badge.isConnected || !chip.isConnected) return;
  const row = probe?.record === record ? null : readTooltip(record);
  const { entry, q } = comparison(record);
  const paused = pausedUntil > Date.now();
  const job = paused
    ? undefined
    : (pending.get(key) ??
      [...pending.values()].find((item) => item.group.some((q) => sameMarket(q, record.q))));
  const display = displayFor(record, {
    entry,
    checkingFee: !!entry?.offer && checkingFee(record),
    comparison:
      record.q.stops === q.stops
        ? undefined
        : cached(key) || retries.get(key)?.repeatedMiss || paused
          ? 'finished'
          : 'checking',
    retry: retries.get(key),
    pending: job && !job.indicator ? (job.record === record ? 'loading' : 'shared') : undefined,
    next: nextRequest === record && requests.has(key),
    paused,
  });
  if (chip.textContent !== display.label) {
    const split = display.label.indexOf('/pt');
    if (split < 0) chip.textContent = display.label;
    else {
      const unit = document.createElement('span');
      unit.className = 'pl-unit';
      unit.textContent = display.label.slice(split);
      chip.replaceChildren(display.label.slice(0, split), unit);
    }
  }
  const kind = entry?.offer ? (entry.offer.estimated ? 'estimate' : 'airline') : '';
  if (chip.dataset.kind !== kind) chip.dataset.kind = kind;
  if (chip.dataset.status !== display.status) chip.dataset.status = display.status;
  if (display.status === 'waiting') {
    chip.removeAttribute('aria-label');
    record.tip?.remove();
    delete record.tip;
    if (active === record) dismiss();
    return;
  }
  const hint =
    display.status === 'priced'
      ? '. Shift Enter opens Google Flights in a new tab.'
      : display.status === 'queued' || display.status === 'empty'
        ? '. Shift Enter to check.'
        : '.';
  const description = display.lines.map((line) => line.replace(/\.$/, '')).join('. ') + hint;
  if (chip.getAttribute('aria-label') !== description) chip.setAttribute('aria-label', description);
  if (row) {
    if (!record.tip || record.tip.parentNode !== row.parentNode) {
      record.tip?.remove();
      record.tip = document.createElement('span');
      record.tip.className = 'pl-summary';
      row.after(record.tip);
    }
    summary(record.tip, display, record);
  } else if (record.tip) {
    record.tip.remove();
    delete record.tip;
  }
  if (active !== record) return;
  if (row || !record.showFloat) {
    floating?.remove();
    floating = undefined;
    return;
  }
  showFloating(record, display);
}

let notice: HTMLDivElement | undefined;
let dismissedUntil = 0;
function showStatus() {
  // One message per page, never a column of identical warnings.
  if (
    pausedUntil <= Date.now() ||
    dismissedUntil === pausedUntil ||
    !records.size ||
    ![...records.values()].some((item) => item.chip.dataset.status === 'waiting')
  ) {
    notice?.remove();
    notice = undefined;
    return;
  }
  const text = pauseMessage({ until: pausedUntil, reason });
  if (notice?.isConnected && notice.dataset.message === text) return;
  notice?.remove();
  notice = document.createElement('div');
  notice.className = 'pl-notice';
  notice.dataset.message = text;
  const title = document.createElement('strong');
  title.textContent = 'PointLens';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.textContent = text;
  const dismissButton = document.createElement('button');
  dismissButton.type = 'button';
  dismissButton.textContent = '×';
  dismissButton.setAttribute('aria-label', 'Dismiss PointLens notice');
  dismissButton.addEventListener('click', () => {
    dismissedUntil = pausedUntil;
    notice?.remove();
    notice = undefined;
  });
  notice.append(title, status, dismissButton);
  document.body.append(notice);
}
function repaint(): void {
  records.forEach(paint);
  showStatus();
}

function dismiss(): void {
  clearTimeout(hoverTimer);
  clearTimeout(leaveTimer);
  if (active) active.showFloat = false;
  active = undefined;
  floating?.remove();
  floating = undefined;
}

function enter(record: Badge): void {
  clearTimeout(leaveTimer);
  if (active === record) return;
  if (probe) endProbe(false, probe.record === record);
  record.badge.closest('button')?.removeAttribute('data-pl-reading');
  dismiss();
  active = record;
  paint(record);
  hoverTimer = setTimeout(() => {
    if (active === record) {
      record.showFloat = true;
      paint(record);
    }
  }, 350);
}

function leave(record: Badge): void {
  if (active !== record) return;
  clearTimeout(hoverTimer);
  clearTimeout(leaveTimer);
  const close = () => {
    if (active === record) {
      dismiss();
      schedule(true);
    }
  };
  if ((floating || record.tip) && priced(record)) leaveTimer = setTimeout(close, 250);
  else close();
}

function decorate(badge: HTMLElement, info: Award): void {
  const chip = document.createElement('span');
  chip.className = 'pl-rate';
  const host: HTMLElement = badge.closest('button') ?? badge;
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const record: Badge = { ...info, badge, chip, controller, details: null };
  records.set(badge, record);
  badge.classList.add('pl-fare');
  badge.append(chip);
  viewport?.observe(badge);
  host.addEventListener(
    'pointerenter',
    (event) => {
      if (event.isTrusted) enter(record);
    },
    options,
  );
  host.addEventListener('pointerleave', () => leave(record), options);
  host.addEventListener(
    'focus',
    (event) => {
      if (
        event.isTrusted &&
        document.hasFocus() &&
        host.matches(':focus-visible') &&
        Date.now() - lastKeyboard < 1500
      ) {
        enter(record);
      }
    },
    options,
  );
  host.addEventListener('blur', () => leave(record), options);
  host.addEventListener(
    'keydown',
    (event) => {
      if (!event.isTrusted) return;
      if (event.key === 'Escape') dismiss();
      if (event.shiftKey && event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void activatePrice(record);
      }
    },
    { ...options, capture: true },
  );
  priceTarget(chip, record);
}

function remove(record: Badge): void {
  if (record.feeWait != null) clearTimeout(record.feeWait);
  if (probe?.record === record) endProbe();
  if (active === record) dismiss();
  viewport?.unobserve(record.badge);
  record.controller.abort();
  record.chip.remove();
  record.tip?.remove();
  record.badge.classList.remove('pl-fare');
  records.delete(record.badge);
}

function scan(): void {
  for (const record of records.values()) {
    if (!current(record)) remove(record);
  }
  for (const badge of document.querySelectorAll<HTMLElement>(badgeSelector)) {
    if (records.has(badge)) continue;
    const info = queryFor(badge);
    if (info) decorate(badge, info);
  }
  repaint();
  schedule();
}

function element(node: Node): node is Element {
  return node.nodeType === 1;
}

const owned = '.pl-summary,.pl-rate,.pl-notice';
function ownMutation(change: MutationRecord): boolean {
  const { target } = change;
  if ((element(target) ? target : target.parentElement)?.closest(owned)) return true;
  // A table renderer can remove just our chip while reusing the award.
  if (element(target) && records.get(target)?.chip.isConnected === false) return false;
  return (
    change.type === 'childList' &&
    [...change.addedNodes, ...change.removedNodes].every(
      (node) => (element(node) && node.matches(owned)) || !!node.parentElement?.closest(owned),
    )
  );
}

// A fee popover can open and close for every award on the screen. Its
// contents belong to one button and never change an airport or points cell.
function tooltipHost(change: MutationRecord): Element | null {
  const target = element(change.target) ? change.target : change.target.parentElement;
  if (!target) return null;
  if (change.type === 'attributes') {
    if (change.attributeName !== 'data-state' && change.attributeName !== 'aria-describedby')
      return null;
    return target.closest('button');
  }
  if (target.closest(tooltipSelector)) return target.closest('button') ?? target;
  if (change.type !== 'childList') return null;
  const added = change.addedNodes[0]?.parentElement?.closest(tooltipSelector);
  if (added && Array.from(change.addedNodes).every((node) => added.contains(node))) {
    return added.closest('button') ?? added;
  }
  const nodes = [...change.addedNodes, ...change.removedNodes];
  if (!nodes.length || !nodes.every((node) => element(node) && node.matches(tooltipSelector)))
    return null;
  return target.closest('button') ?? nodes[0]?.parentElement?.closest('button') ?? target;
}

function tableChanged(change: MutationRecord): boolean {
  if (change.type === 'attributes')
    return change.attributeName === 'aria-sort' || change.attributeName === 'data-col-id';
  const target = element(change.target) ? change.target : change.target.parentElement;
  if (target?.closest('tbody,tr')) return true;
  // Reparented content and tooltip inserts may be reported at a common
  // ancestor. Check their current owner, including newly added text.
  for (const node of change.addedNodes) {
    const parent = node.parentElement;
    if (parent?.closest('tbody,tr') && !parent.closest(owned)) return true;
  }
  return [...change.addedNodes, ...change.removedNodes].some(
    (node) => element(node) && (node.matches('table,tbody,tr') || node.querySelector('tbody,tr')),
  );
}

const watch = new MutationObserver((changes) => {
  const touched = new Set<Badge>();
  let tooltip = false;
  changes = changes.filter((change) => {
    if (ownMutation(change)) return false;
    const host = tooltipHost(change);
    if (!host) return true;
    tooltip = true;
    const badge = host.matches('button') && host.querySelector(badgeSelector);
    const record = badge && records.get(badge);
    if (record && record !== probe?.record) touched.add(record);
    return false;
  });
  if (!changes.length && !tooltip) return;
  if (active) touched.add(active);
  touched.forEach(paint);
  if (!changes.length) {
    if (!probe && !active && !feeTimer) schedule();
    return;
  }
  if (changes.some((change) => change.attributeName === 'aria-sort')) schedule(true);
  if (scanFrame !== undefined) return;
  // Popovers and site-wide counters need no full table rescan. A dialog
  // closing may free up fee checks or change which rows are in view.
  if (!changes.some(tableChanged)) {
    if (changes.some((change) => change.type === 'attributes' || change.type === 'childList'))
      schedule();
    return;
  }
  if (!document.hidden && typeof requestAnimationFrame === 'function') {
    clearTimeout(scanTimer);
    scanTimer = undefined;
    scanFrame = requestAnimationFrame(() => {
      scanFrame = undefined;
      scan();
    });
  } else if (!scanTimer) {
    scanTimer = setTimeout(() => {
      scanTimer = undefined;
      scan();
    }, 100);
  }
});

document.addEventListener(
  'click',
  (event) => {
    if (!event.isTrusted) return;
    const header = (event.target as Element | null)?.closest?.('th[data-col-id]');
    if (header) {
      selectedColumn = header.getAttribute('data-col-id');
      schedule(true);
    }
  },
  true,
);
document.addEventListener(
  'keydown',
  (event) => {
    if (event.isTrusted && event.key === 'Tab') lastKeyboard = Date.now();
  },
  true,
);
function resume(): void {
  if (foreground()) visited = true;
  // Another tab may have cached more prices while this one was away.
  cacheChecked.clear();
  schedule(true);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    endProbe();
    dismiss();
    // A redraw scheduled just before hiding can otherwise wait for a
    // frame that Chrome only delivers once this tab is visible again.
    if (scanFrame !== undefined) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(scanFrame);
      scanFrame = undefined;
      scan();
    } else schedule();
  } else {
    resume();
    scan();
  }
});
window.addEventListener('blur', () => {
  endProbe();
  dismiss();
});
window.addEventListener(
  'scroll',
  (event) => {
    endProbe();
    const scroller = event.target as Node | null;
    if (floating && active && (!scroller?.nodeType || scroller.contains(active.badge))) dismiss();
    schedule(true);
  },
  { capture: true, passive: true },
);
window.addEventListener('resize', () => schedule(true));
window.addEventListener('focus', resume);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (__POINTLENS_DEV__ && changes.pointLensReload)
    build.onChange(changes.pointLensReload.newValue);
  const pause = activePause(changes.searchPause?.newValue);
  if (pause) {
    pausedUntil = pause.until;
    reason = pause.reason;
    repaint();
    waitForDispatch(pausedUntil);
  }
  if (!changes.cleared) return;
  // Clearing the cache in one tab must not restart every old search.
  visited = foreground();
  endProbe();
  clearTimeout(retryTimer);
  for (const job of pending.values()) clearTimeout(job.indicator);
  pending.clear();
  waitUntil = 0;
  marketWait = undefined;
  epoch++;
  answers.clear();
  individual.clear();
  cacheChecked.clear();
  retries.clear();
  requests.clear();
  nextRequest = undefined;
  dismiss();
  records.forEach((record) => {
    record.details = null;
    record.feeChecked = false;
  });
  repaint();
  schedule(true);
});

// Another tab may have completed matching prices. Read them back from
// session storage. Direct confirmations are bound to the originating document.
chrome.runtime.onMessage?.addListener((message, sender) => {
  if (
    sender.id !== chrome.runtime.id ||
    sender.tab ||
    !message ||
    typeof message !== 'object' ||
    !('type' in message)
  )
    return;
  if (message.type === 'pricesReady' && 'keys' in message && Array.isArray(message.keys)) {
    const keys = new Set(message.keys);
    const queries = new Map<string, Query>();
    for (const { key, q } of records.values())
      if (keys.has(key) && !pending.has(key)) queries.set(key, q);
    if (queries.size) void restorePrices(queries);
    return;
  }
  if (
    message.type !== 'confirmed' ||
    !('q' in message) ||
    !valid(message.q) ||
    !('previous' in message) ||
    typeof message.previous !== 'number'
  )
    return;
  const related = new Map<string, Query>();
  for (let stops = 0; stops <= 5; stops++) {
    const q = { ...message.q, stops };
    const id = priceKey(q);
    const entry = cached(id);
    if (entry?.offer?.estimated && entry.expires === message.previous) related.set(id, q);
  }
  if (related.size) void restorePrices(related);
});
watch.observe(document.body, {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['data-col-id', 'aria-sort', 'aria-describedby', 'data-state'],
});
scan();
setInterval(() => {
  if (document.hidden) return;
  repaint();
  // A visible quote can expire even while the table stays unchanged.
  schedule();
}, 30_000);
