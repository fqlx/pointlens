import type { Cabin, Query, Trigger } from './types.ts';

export const priceLifetimeMs = 10 * 60_000;
export const lookupSpacingMs = 500;
export const incompleteRetryMs = 1_250;
export const maxLookups = 2;

// A wider search may price a narrower stop limit. Let it finish before starting another.
export function sameMarket(a: Query, b: Query) {
  return a.from === b.from && a.to === b.to && a.date === b.date && a.cabin === b.cabin;
}

export const lookupWindowMs = /* @__PURE__ */ Object.freeze({
  visible: 15_000,
  click: 26_000,
} satisfies Record<Trigger, number>);

export const cabins = Object.freeze({
  economy: 'Economy',
  premium: 'Premium economy',
  business: 'Business',
  first: 'First',
} satisfies Record<Cabin, string>);
const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const iata = (s: unknown): s is string =>
  typeof s === 'string' && /^[A-Z]{3}$/.test(s) && s !== 'ANY';
export function day(value: unknown) {
  const text = String(value || '')
    .trim()
    .replace(/\s+/g, ' ');
  let iso = text;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const m = text.match(/^(?:[a-z]+,? )?([a-z]+) (\d{1,2}),? (\d{4})$/i);
    if (!m?.[1] || !m[2] || !m[3]) return null;
    const month = months.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
    if (!month) return null;
    iso = [m[3], String(month).padStart(2, '0'), m[2].padStart(2, '0')].join('-');
  }
  const date = new Date(iso + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}
export function points(value: unknown) {
  const match = String(value)
    .trim()
    .match(/^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*([km])?(?:\s*(?:pts?\.?|points|miles))?$/i);
  if (!match?.[1]) return null;
  const n =
    Number(match[1].replaceAll(',', '') + '.' + (match[2] || '0')) *
    (match[3] ? (match[3].toLowerCase() === 'k' ? 1000 : 1000000) : 1);
  return n >= 1 && n <= 1e8 ? Math.round(n) : null;
}
export function stops(value: unknown) {
  const text = String(value).trim();
  if (/^(non[- ]?stop|direct)$/i.test(text)) return 0;
  const m = text.match(/^([0-5])\s*stops?$/i);
  return m ? Number(m[1]) : null;
}
export function fee(value: unknown) {
  const s = String(value)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\+\s*/, '');
  // Require explicit USD. A bare dollar can represent Canadian or Australian dollars.
  const m = s.match(
    /^(?:US\$\s*|USD\s*\$?\s*|\$?\s*(?=[\d,.]+\s*USD$))(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s*USD)?$/i,
  );
  if (!m?.[1]) return null;
  const n = Number(m[1].replaceAll(',', '') + '.' + (m[2] || '0'));
  return n < 1e6 ? n : null;
}
export function valid(value: unknown): value is Query {
  if (!value || typeof value !== 'object') return false;
  const q = value as Partial<Query>;
  return (
    iata(q.from) &&
    iata(q.to) &&
    q.from !== q.to &&
    typeof q.date === 'string' &&
    day(q.date) === q.date &&
    typeof q.cabin === 'string' &&
    Object.hasOwn(cabins, q.cabin) &&
    typeof q.stops === 'number' &&
    Number.isInteger(q.stops) &&
    q.stops >= 0 &&
    q.stops <= 5
  );
}
export function key(q: Query) {
  return [q.from, q.to, q.date, q.cabin, q.stops].join('/');
}
// Repainting a large table should not construct a new Intl formatter per cell.
const currencies = /* @__PURE__ */ [0, 2].map(
  (minimumFractionDigits) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits,
      maximumFractionDigits: 2,
    }),
);
export const money = (n: number) => currencies[Number.isInteger(n) ? 0 : 1]!.format(n);
export const cpp = (cash: number, fees: number | null | undefined, pts: number) =>
  (Math.round(cash * 100) - Math.round((fees ?? 0) * 100)) / pts;
