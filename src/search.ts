/** One public Google Flights page per lookup. Nothing from the page is executed. */
import type { PauseReason } from './pause.ts';
import * as fli from '../vendor/fli-js/index.js';
import { day, valid } from './core.ts';
import { validGroup } from './group.ts';
import { domesticFirst } from './domestic.ts';
import type { Cabin, FareError, Offer, Query } from './types.ts';

const seats = {
  economy: fli.SeatType.ECONOMY,
  premium: fli.SeatType.PREMIUM_ECONOMY,
  business: fli.SeatType.BUSINESS,
  first: fli.SeatType.FIRST,
} satisfies Record<Cabin, number>;
export const bookingBase = 'https://www.google.com/travel/flights/booking';
const pageLimit = 8 * 1024 * 1024;
const options = (q: Query) => ({ seat: seats[q.cabin], isOneWay: true });
export function searchURL(q: Query, group: Query[] = []): string {
  if (!valid(q) || !validGroup(q, group)) throw new Error('Missing flight details');
  const routes = [q, ...group];
  const segment = fli.encodeTfsSegment(
    [...new Set(routes.map((r) => r.from))],
    [...new Set(routes.map((r) => r.to))],
    q.date,
    { maxStops: Math.max(...routes.map((r) => r.stops)) },
  );
  return fli.pageUrl(fli.encodeTfsPayload(segment, options(q)), 'USD', 'en', 'US');
}

type Selection = { offer: Offer; link: string };
export type Winner = Selection & { narrower: Selection[]; error?: never };
export type Match = { q: Query; result: Winner };
export type SearchResult = (
  | Winner
  | {
      error: FareError;
      reason?: PauseReason;
      retryAfter?: number;
      incomplete?: true;
      offer?: never;
    }
) & { matches?: Match[] };

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const pad = (n: number) => String(n).padStart(2, '0');

// These are wall-clock values at each airport. Converting them through the
// computer's time zone can change the day or shift a departure during DST.
function localTime(date: unknown, clock: unknown) {
  if (
    !Array.isArray(date) ||
    date.length !== 3 ||
    !date.every(Number.isInteger) ||
    !Array.isArray(clock) ||
    clock.length > 2
  )
    return;
  const [year, month, d] = date;
  const hour = clock[0] ?? 0;
  const minute = clock[1] ?? 0;
  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  )
    return;
  const iso = day([year, pad(month), pad(d)].join('-'));
  if (!iso) return;
  return { iso, time: (hour % 12 || 12) + ':' + pad(minute) + (hour < 12 ? ' AM' : ' PM') };
}

function candidate(raw: unknown, q: Query) {
  const row = list(raw);
  const detail = list(row[0]);
  const legs = list(detail[2]);
  // Some responses use 1/0 in the self-transfer and mixed-cabin slots.
  if (!legs.length || legs.length > q.stops + 1 || detail[12] || row[10]) return;
  const priceToken = list(row[1])[1];
  if (typeof priceToken !== 'string' || !priceToken || priceToken.length > 8192) return;
  const times = legs.map((item) => {
    const leg = list(item);
    const departure = localTime(leg[20], leg[8]);
    const arrival = localTime(leg[21], leg[10]);
    if (!departure || !arrival) throw new Error('Invalid flight schedule');
    // fli-js needs explicit zeros for midnight, which can be [] on the wire.
    if (!list(leg[8]).some((x) => x != null)) leg[8] = [0];
    if (!list(leg[10]).some((x) => x != null)) leg[10] = [0];
    return departure;
  });
  const start = times[0];
  if (!start || start.iso !== q.date) return;
  const f = fli.parseFlightRow(row);
  const cash = f.price;
  const carrier = f.primary_airline_name?.replace(/\s+/g, ' ').trim();
  if (
    f.currency !== 'USD' ||
    cash == null ||
    !Number.isFinite(cash) ||
    cash <= 0 ||
    cash >= 1e6 ||
    Math.abs(cash * 100 - Math.round(cash * 100)) > 1e-6 ||
    !carrier ||
    carrier.length > 65 ||
    /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(carrier) ||
    f.mixed_cabin ||
    f.self_transfer ||
    f.legs[0]?.departure_airport !== q.from ||
    f.legs.at(-1)?.arrival_airport !== q.to
  )
    return;

  const isDomesticFirst =
    q.cabin === 'business' &&
    f.legs.every(
      (leg) =>
        leg.cabin === seats.first &&
        domesticFirst(leg.departure_airport, leg.arrival_airport, leg.airline.replace(/^_/, '')),
    );
  const segments = f.legs.map((leg, index) => {
    const airline = leg.airline.replace(/^_/, '');
    const origin = leg.departure_airport;
    const dest = leg.arrival_airport;
    if (
      !/^[A-Z0-9]{2}$/.test(airline) ||
      !/^\d{1,5}[A-Z]?$/.test(leg.flight_number) ||
      !/^[A-Z]{3}$/.test(origin) ||
      !/^[A-Z]{3}$/.test(dest) ||
      origin === dest ||
      (!isDomesticFirst && leg.cabin !== seats[q.cabin]) ||
      (index && f.legs[index - 1]?.arrival_airport !== origin)
    )
      throw new Error('Incompatible flight');
    return { origin, dest, depDate: times[index]!.iso, airline, flightNumber: leg.flight_number };
  });
  const offer: Offer = {
    cash,
    stops: f.stops,
    time: start.time,
    seller: carrier,
    fare: isDomesticFirst ? 'Domestic First' : '',
    estimated: true,
  };
  return {
    offer,
    segments,
    isDomesticFirst,
    duration: Number.isFinite(f.duration) ? f.duration : Infinity,
  };
}

// Inline localization dictionaries can contain these words on valid pages.
function visibleMarkup(html: string) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
}

function pageBlock(visible: string): PauseReason | undefined {
  if (
    /unusual traffic from your computer network|verify you are human|id=["']captcha-form/i.test(
      visible,
    )
  )
    return 'challenge';
  if (/before you continue to google/i.test(visible)) return 'consent';
  if (/>[ \n]*too many requests[.! ]*</i.test(visible)) return 'rate';
  return;
}

export function parsePage(html: string, q: Query, group: Query[] = []): SearchResult {
  if (!valid(q) || !validGroup(q, group)) return { error: 'invalid' };
  const payload = fli.extractPayload(html);
  const groups = [2, 3].map((i) => list(list(list(payload)[i])[0]));
  const rows = groups.flat();
  if (!rows.length) {
    const visible = visibleMarkup(html);
    const reason = pageBlock(visible);
    if (reason) return { error: 'blocked', reason };
    if (
      Array.isArray(payload) &&
      />(?:No (?:matching )?(?:flights|results)(?: found)?|We couldn.t find any flights)[.!]?</i.test(
        visible,
      )
    )
      return { error: 'no-results' };
    // A loading shell, consent page or changed schema isn't an empty market.
    return { error: 'unavailable' };
  }
  if (!group.length) return selectRows(rows, q);
  // Partition once by both airports, then apply all the usual validation to
  // each winner, including the individual stop limit and the full itinerary.
  const routes = [q, ...group];
  const batches = new Map(routes.map((route) => [route, [] as unknown[]]));
  for (const raw of rows) {
    const legs = list(list(list(raw)[0])[2]);
    const from = list(legs[0])[3],
      to = list(legs.at(-1))[6];
    const route = routes.find((r) => r.from === from && r.to === to);
    if (route) batches.get(route)!.push(raw);
  }
  const winners: Match[] = [];
  for (const route of routes) {
    const result = selectRows(batches.get(route)!, route);
    if (result.offer) winners.push({ q: route, result });
  }
  // A grouped page can omit cheaper flights at one airport. Recheck a
  // conspicuous price on its own, using the same path as a missing airport.
  // This only triggers a new search. Never cap or substitute another fare.
  const limit = 2 * Math.min(...winners.map(({ result }) => result.offer.cash));
  const matches: Match[] = [];
  let primary: Winner | undefined;
  for (const match of winners) {
    if (match.result.offer.cash > limit) continue;
    match.result.narrower = match.result.narrower.filter(({ offer }) => offer.cash <= limit);
    if (match.q === q) primary = match.result;
    else matches.push(match);
  }
  return primary ? { ...primary, matches } : { error: 'no-match', matches };
}

function selectRows(rows: unknown[], q: Query): SearchResult {
  type Candidate = NonNullable<ReturnType<typeof candidate>>;
  // Prefer an exact Business quote for each stop limit. Domestic First is
  // a fallback even if a Business comparison costs more.
  const compare = (a: Candidate, b: Candidate) =>
    Number(a.isDomesticFirst) - Number(b.isDomesticFirst) ||
    a.offer.cash - b.offer.cash ||
    a.offer.stops - b.offer.stops ||
    a.duration - b.duration;
  const winners = new Map<number, Candidate>();
  for (const row of rows) {
    try {
      const current = candidate(row, q);
      if (!current) continue;
      const count = current.offer.stops;
      const previous = winners.get(count);
      if (!previous || compare(current, previous) < 0) winners.set(count, current);
    } catch {
      // Unknown carriers, malformed rows and incompatible legs are local misses.
    }
  }
  // A single response can supply separate nonstop and connecting estimates.
  // Save only the winners as the ceiling tightens, never a higher-stop fallback.
  const ranked = [...winners.values()].sort(compare);
  const selections: Selection[] = [];
  let ceiling = q.stops;
  for (const { offer, segments } of ranked) {
    if (offer.stops > ceiling) continue;
    const tfs = fli.buildTfsToken([segments], options(q));
    selections.push({ offer, link: bookingBase + '?tfs=' + tfs + '&curr=USD&gl=US&hl=en' });
    ceiling = offer.stops - 1;
  }
  const [winner, ...narrower] = selections;
  if (!winner) return { error: 'no-match' };
  return { ...winner, narrower };
}

async function pageText(response: Response) {
  if (
    !response.body ||
    Number(response.headers.get('content-length')) > pageLimit ||
    !/^text\/html(?:;|$)/i.test(response.headers.get('content-type') ?? '')
  ) {
    await response.body?.cancel();
    return;
  }
  const reader = response.body.getReader();
  const text = new TextDecoder();
  let bytes = 0,
    html = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return html + text.decode();
      bytes += value.byteLength;
      if (bytes > pageLimit) {
        await reader.cancel();
        return;
      }
      html += text.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function serverWait(response: Response): number | undefined {
  const wait = response.headers.get('retry-after')?.trim();
  if (!wait) return;
  const value = /^\d+$/.test(wait) ? Date.now() + Number(wait) * 1000 : Date.parse(wait);
  return Number.isFinite(value) && value > Date.now() && value < 8.64e15 ? value : undefined;
}

export async function search(
  q: Query,
  signal: AbortSignal,
  group: Query[] = [],
): Promise<SearchResult> {
  if (!valid(q)) return { error: 'invalid' };
  try {
    const url = searchURL(q, group);
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      // Chrome hides the destination of a manual redirect. Keep the CSP
      // locked to www.google.com and accept only the requested search below.
      redirect: 'follow',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal,
    });
    const retryAfter = serverWait(response);
    // A server limit takes effect at the headers even if closing the stream stalls.
    function discard(reason: 'unavailable' | 'failed' | PauseReason): SearchResult {
      void response.body?.cancel().catch(() => {});
      if (reason === 'unavailable' || reason === 'failed') return { error: reason };
      return { error: 'blocked', reason, ...(retryAfter ? { retryAfter } : {}) };
    }
    const target = response.url ? new URL(response.url) : undefined;
    if (target) {
      if (target.origin !== 'https://www.google.com') return discard('unavailable');
      if (/^\/(?:sorry|recaptcha)(?:\/|$)/.test(target.pathname)) return discard('challenge');
      if (/^\/consent(?:\/|$)/.test(target.pathname)) return discard('consent');
    }
    const { status } = response;
    if (response.type === 'opaqueredirect' || (status >= 300 && status < 400))
      return discard('unavailable');
    if (status === 403) return discard('denied');
    if (status === 429 || (!response.ok && retryAfter)) return discard('rate');
    if (!response.ok) return discard('failed');
    if (response.redirected && !target) return discard('unavailable');
    const different =
      target &&
      (!/^\/travel\/flights(?:\/search)?\/?$/.test(target.pathname) ||
        target.searchParams.get('tfs') !== new URL(url).searchParams.get('tfs'));
    if (different && retryAfter) return discard('rate');
    const html = await pageText(response);
    if (!html)
      return retryAfter
        ? { error: 'blocked', reason: 'rate', retryAfter }
        : { error: 'unavailable' };
    // An unexpected redirect can carry a provider notice. Never decode
    // flight data unless the destination matches the original search.
    if (different) {
      const reason = pageBlock(visibleMarkup(html));
      if (reason) return { error: 'blocked', reason };
    }
    const parsed: SearchResult = different ? { error: 'unavailable' } : parsePage(html, q, group);
    if (parsed.error === 'unavailable') {
      if (retryAfter) return { error: 'blocked', reason: 'rate', retryAfter };
      if (/<html\b/i.test(html)) return { ...parsed, incomplete: true };
    }
    return parsed.error === 'blocked' && retryAfter ? { ...parsed, retryAfter } : parsed;
  } catch {
    return { error: signal.aborted ? 'timeout' : 'failed' };
  }
}
