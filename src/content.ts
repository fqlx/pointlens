import type { LookupResult, Query, Trigger } from './types.ts';
import {
  type Award,
  type AwardDetails,
  badgeSelector,
  queryFor,
  readTooltip,
} from './content/awards.ts';
import { type BadgeDisplay, type CachedResult, displayFor } from './content/presentation.ts';
import { comparePriority, tableView } from './content/priority.ts';
import { watchBuild } from './content/reload.ts';

type Timer = ReturnType<typeof setTimeout>;

interface Badge extends Award {
  badge: HTMLElement;
  chip: HTMLSpanElement;
  controller: AbortController;
  details: AwardDetails | null;
  tip?: HTMLSpanElement;
  feeChecked?: boolean;
  inView?: boolean;
  opening?: boolean;
  linkError?: boolean;
  showFloat?: boolean;
}

interface FeeProbe {
  record: Badge;
  host: HTMLButtonElement;
  start: number;
  moved: boolean;
  timer?: Timer;
}

const records = new Map<Element, Badge>();
const answers = new Map<string, CachedResult>();
let pending: Badge | undefined;
const cacheChecked = new Set<string>();
const attempted = new Set<string>();
// Trusted clicks promote a visible comparison without interrupting the current tab.
const requests = new Map<string, number>();
let requestOrder = 0;
let epoch = 0;
let probe: FeeProbe | undefined;
let active: Badge | undefined;
let floating: HTMLDivElement | undefined;
let queueTimer: Timer | undefined;
let scanTimer: Timer | undefined;
let hoverTimer: Timer | undefined;
let leaveTimer: Timer | undefined;
let settleUntil = 0;
let waitUntil = 0;
let pausedUntil = 0;
let lastKeyboard = 0;
let build: ReturnType<typeof watchBuild>;
if (__POINTLENS_DEV__) {
  build = watchBuild(
    () => records.size > 0,
    () => !!pending || pausedUntil > Date.now(),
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

function cached(record: Badge): CachedResult | undefined {
  const entry = answers.get(record.key);
  return entry && entry.expires > Date.now() ? entry : undefined;
}

function priced(record: Badge): boolean {
  const entry = cached(record);
  return !!entry && 'offer' in entry;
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

function canStart(): boolean {
  return !(__POINTLENS_DEV__ && build.refreshing()) && !document.hidden && document.hasFocus();
}

function schedule(settle = false): void {
  if (settle) settleUntil = Date.now() + 250;
  if (!canStart() || queueTimer) return;
  queueTimer = setTimeout(nextVisible, Math.max(70, settleUntil - Date.now()));
}

// Restore already verified fares in one local read, even if a different
// route is still being priced. Cache misses stay in normal screen order.
async function restorePrices(queries: Map<string, Query>): Promise<void> {
  const generation = epoch;
  const result = await chrome.runtime
    .sendMessage({ type: 'cached', queries: [...queries.values()] })
    .catch(() => null);
  if (generation !== epoch || !result?.quotes) return;
  let changed = false;
  for (const key of queries.keys()) {
    const quote = result.quotes[key];
    if (!quote || quote.expires <= Date.now() || pending?.key === key || attempted.has(key))
      continue;
    answers.set(key, quote);
    requests.delete(key);
    changed = true;
  }
  if (changed) repaint();
}

function position(record: Badge, headerBottom = 0): DOMRect | undefined {
  if ((viewport && !record.inView) || !current(record)) return;
  const rect = record.badge.getBoundingClientRect();
  if (
    rect.width <= 0 ||
    rect.height <= 0 ||
    Math.min(rect.bottom, innerHeight) - Math.max(rect.top, headerBottom) < rect.height / 2 ||
    Math.min(rect.right, innerWidth) - Math.max(rect.left, 0) < rect.width / 2
  )
    return;
  if (record.badge.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false)
    return;
  return rect;
}

function nextVisible(): void {
  queueTimer = undefined;
  if (!canStart()) return;
  if (Date.now() < settleUntil) return schedule();

  // Sorting and scrolling can replace a badge or reassign it to a different award.
  const rows = [];
  const tables = new Map<HTMLTableElement, ReturnType<typeof tableView>>();
  for (const record of records.values()) {
    if (viewport && !record.inView) continue;
    const { badge } = record;
    const wantCash = !attempted.has(record.key) && !cached(record);
    const wantFee =
      !record.feeChecked &&
      record.details?.fee == null &&
      (badge.hasAttribute('data-grace-area-trigger') ||
        !!badge.closest('button.st-cabin-badge-host'));
    if (!wantCash && !wantFee) continue;
    const table = badge.closest('table');
    if (!table) continue;
    let view = tables.get(table);
    if (!view) {
      view = tableView(table);
      tables.set(table, view);
    }
    const rect = position(record, view.top);
    if (rect)
      rows.push({
        record,
        top: badge.closest('tr')?.getBoundingClientRect().top ?? rect.top,
        left: rect.left,
        wantCash,
        wantFee,
        sortedBy: view.sortedBy,
        requested: requests.get(record.key) ?? Number.MAX_SAFE_INTEGER,
      });
  }
  rows.sort(comparePriority);
  const cash = rows.find((item) => item.wantCash);
  if (cash && !pending && pausedUntil <= Date.now()) {
    if (Date.now() >= waitUntil) {
      void lookup(cash.record, requests.has(cash.record.key) ? 'click' : 'visible');
    } else if (!queueTimer) queueTimer = setTimeout(nextVisible, waitUntil - Date.now());
  }

  const fresh = new Map<string, Query>();
  for (const { record, wantCash } of rows) {
    if (!wantCash || cacheChecked.has(record.key)) continue;
    cacheChecked.add(record.key);
    if (record.key !== pending?.key) fresh.set(record.key, record.q);
    if (fresh.size === 64) break;
  }
  if (fresh.size) void restorePrices(fresh);

  // Cash lookups share route keys. Read local fees per individual award and
  // leave any tooltip the user is inspecting alone.
  if (probe || active) return;
  const fee = rows.find(
    ({ wantFee, record: { badge } }) =>
      wantFee &&
      badge.getAttribute('data-state') === 'closed' &&
      !badge.closest('button')?.contains(document.activeElement),
  );
  if (
    fee &&
    !document.querySelector(
      '[data-grace-area-trigger][data-state$="open"],[role="dialog"][aria-modal="true"]',
    )
  ) {
    readVisibleFee(fee.record);
  }
}

async function lookup(record: Badge, trigger: Trigger): Promise<void> {
  if (__POINTLENS_DEV__ && build.refreshing()) return;
  const { key, q } = record;
  if (pending?.key === key || document.hidden || !current(record) || priced(record)) return;
  if (trigger === 'click') {
    if (pausedUntil > Date.now()) return;
    if (!requests.has(key)) requests.set(key, ++requestOrder);
    // A retry must stay eligible if the current lookup is still running.
    attempted.delete(key);
    answers.delete(key);
    if (pending || Date.now() < waitUntil) {
      repaint();
      schedule();
      return;
    }
  }
  const generation = epoch;
  pending = record;
  repaint();
  let result: LookupResult;
  try {
    result = (await chrome.runtime.sendMessage({ type: 'lookup', trigger, q })) ?? {
      error: 'unknown',
    };
  } catch {
    result = { error: 'failed' };
  }
  if (generation !== epoch) return;
  pending = undefined;

  if (result.error === 'busy') {
    // No search started. Wait until the worker becomes available.
    waitUntil = Date.now() + (result.waitMs || 1200);
  } else if (result.error !== 'cleared') {
    requests.delete(key);
    if (result.offer) {
      answers.set(key, result);
    } else {
      attempted.add(key);
      if (result.error === 'blocked') pausedUntil = result.until || Date.now() + 900_000;
      // Keep the real failure reason available until retry.
      answers.set(key, {
        error: result.error,
        expires: result.error === 'blocked' ? pausedUntil : Infinity,
      });
    }
  }
  repaint();
  if (__POINTLENS_DEV__ && result.error !== 'busy') void build.check();
  schedule();
}

function endProbe(completed = false, keepOpen = false): void {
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
  schedule();
}

function readVisibleFee(record: Badge): void {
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
    if (!canStart() || active || !position(record)) return endProbe(false, active === record);
    const row = readTooltip(record);
    const age = Date.now() - job.start;
    if (record.details?.fee != null || (row && age >= 250) || age >= 1100) {
      endProbe(true);
      paint(record);
      return;
    }
    if (!row && !job.moved && age >= 100 && typeof PointerEvent === 'function') {
      job.moved = true;
      const rect = badge.getBoundingClientRect();
      badge.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerType: 'mouse',
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2,
        }),
      );
    }
    job.timer = setTimeout(check, 40);
  }
  job.timer = setTimeout(check, 35);
}

async function activatePrice(record: Badge): Promise<void> {
  if (document.hidden || record.opening || !current(record)) return;
  const entry = cached(record);
  if (!entry || !('offer' in entry)) return lookup(record, 'click');
  record.opening = true;
  try {
    const response: { ok?: boolean; error?: string } | undefined = await chrome.runtime.sendMessage(
      { type: 'openComparison', q: record.q, expires: entry.expires },
    );
    if (response?.error === 'expired' && answers.get(record.key) === entry) {
      answers.delete(record.key);
      return lookup(record, 'click');
    }
    record.linkError = !response?.ok;
  } catch {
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

function paint(record: Badge): void {
  const { badge, chip, key } = record;
  if (!badge.isConnected || !chip.isConnected) return;
  const row = probe?.record === record ? null : readTooltip(record);
  const display = displayFor(record, {
    entry: cached(record),
    pending: pending === record,
    next: pending?.key !== key && requests.keys().next().value === key,
    paused: pausedUntil > Date.now(),
    attempted: attempted.has(key),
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
  if (chip.dataset.status !== display.status) chip.dataset.status = display.status;
  const hint =
    display.status === 'priced'
      ? '. Shift Enter opens Google Flights in a new tab.'
      : '. Shift Enter to check.';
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

function repaint(): void {
  records.forEach(paint);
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

const owned = '.pl-summary,.pl-rate';
function ownMutation(change: MutationRecord): boolean {
  const { target } = change;
  if ((element(target) ? target : target.parentElement)?.closest(owned)) return true;
  return (
    change.type === 'childList' &&
    [...change.addedNodes, ...change.removedNodes].every(
      (node) => element(node) && node.matches(owned),
    )
  );
}

const watch = new MutationObserver((changes) => {
  if (changes.every(ownMutation)) return;
  if (changes.some((change) => change.attributeName === 'aria-sort')) schedule(true);
  if (active) paint(active);
  if (!scanTimer) {
    scanTimer = setTimeout(() => {
      scanTimer = undefined;
      scan();
    }, 100);
  }
});

document.addEventListener(
  'keydown',
  (event) => {
    if (event.isTrusted && event.key === 'Tab') lastKeyboard = Date.now();
  },
  true,
);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    endProbe();
    dismiss();
  } else scan();
});
window.addEventListener('blur', () => endProbe());
window.addEventListener(
  'scroll',
  () => {
    endProbe();
    if (floating) dismiss();
    schedule(true);
  },
  { capture: true, passive: true },
);
window.addEventListener('resize', () => schedule(true));
window.addEventListener('focus', () => schedule(true));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (__POINTLENS_DEV__ && changes.pointLensReload)
    build.onChange(changes.pointLensReload.newValue);
  if (!changes.cleared) return;
  endProbe();
  epoch++;
  answers.clear();
  pending = undefined;
  cacheChecked.clear();
  attempted.clear();
  requests.clear();
  dismiss();
  records.forEach((record) => {
    record.details = null;
    record.feeChecked = false;
  });
  repaint();
  schedule(true);
});

watch.observe(document.body, {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['data-col-id', 'aria-sort', 'aria-describedby', 'data-state'],
});
schedule(true);
scan();
setInterval(() => {
  if (document.hidden) return;
  repaint();
  if (pausedUntil && pausedUntil <= Date.now()) {
    pausedUntil = 0;
    schedule();
  }
}, 30_000);
