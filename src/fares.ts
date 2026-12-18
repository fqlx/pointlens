// Compare the rendered English/USD controls and seller cards on Google Flights.
import * as PointLens from './core.ts';
import type { Cabin, Choice, Offer, Query } from './types.ts';

type SellerOffer = Pick<Offer, 'cash' | 'seller' | 'fare'>;
type Candidate = { node: HTMLElement; choice: Choice };

const bookingSelector = 'button[aria-label^="Continue to book with "]';
const unsupported = /self.transfer|separate tickets|mixed cabin/i;
const flightLabel =
  /^From ([\d,]+(?:\.\d{1,2})?) US dollars?\. (Nonstop|[1-5][ -]stops?) flight with (.+?)\. Leaves .+? at (\d{1,2}:\d{2} [AP]M) on [A-Za-z]+, ([A-Za-z]+ \d{1,2}) and arrives .+?Select flight\.?$/i;
const bookingLabel = /^Continue to book with (.+?) for ([\d,]+(?:\.\d{1,2})?) US dollars?$/i;

function clean(value?: string | null): string {
  return (value ?? '')
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function label(node?: Element): string {
  return clean(node?.getAttribute('aria-label'));
}

// Cabin changes sometimes leave aria-hidden on the visible list. Check
// actual layout and ignore hidden duplicates while the cabin picker settles.
function rendered(node: Element): boolean {
  return (
    node.getClientRects().length > 0 &&
    !node.closest('[hidden],[inert]') &&
    node.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) !== false
  );
}

function dollars(text: string): number | null {
  const amount = Number(text.replaceAll(',', ''));
  return Number.isFinite(amount) && amount > 0 && amount < 1_000_000 ? amount : null;
}

function same(a: string, b: string): boolean {
  return clean(a).toLowerCase() === clean(b).toLowerCase();
}

function hasCabin(text: string, cabin: Cabin): boolean {
  return same(clean(text).replace(/\s*\(.*$/, ''), PointLens.cabins[cabin]);
}

const dayFormat = (month: 'long' | 'short') =>
  new Intl.DateTimeFormat('en-US', { month, day: 'numeric', timeZone: 'UTC' });
const longDay = dayFormat('long');
const shortDay = dayFormat('short');

export function matchesQuery(doc: Document, q: Query): boolean {
  const first = <T extends Element = HTMLElement>(selector: string) =>
    Array.from(doc.querySelectorAll<T>(selector)).find(rendered);
  if (
    first(
      '[role="dialog"],[aria-modal="true"],[role="listbox"][aria-label="Select your preferred seating class."]',
    )
  ) {
    return false;
  }
  const box = (name: string) =>
    clean(
      doc.querySelector('[aria-label="' + name + '."]')?.closest<HTMLElement>('[role="combobox"]')
        ?.innerText,
    );
  const track = first('[aria-label^="Track prices from "][aria-label*=" departing "]');
  const departure = first<HTMLInputElement>('input[aria-label="Departure"]');
  return (
    label(first('input[aria-label^="Where from?"]')).endsWith(' ' + q.from) &&
    label(first('input[aria-label^="Where to?"]')).endsWith(' ' + q.to) &&
    box('Change ticket type') === 'One way' &&
    hasCabin(box('Change seating class'), q.cabin) &&
    !!first('button[aria-label="1 passenger"],button[aria-label^="1 passenger,"]') &&
    clean(departure?.value).endsWith(shortDay.format(new Date(q.date))) &&
    (!track || label(track).endsWith('departing ' + q.date))
  );
}

export function parseChoice(text: string | null, q: Query): Choice | null {
  // The advertised fare can come from an agency. It only ranks candidates.
  const description = clean(text);
  const [, price, stopLabel, airline, time, date] = description.match(flightLabel) ?? [];
  if (
    !price ||
    !stopLabel ||
    !airline ||
    !time ||
    date !== longDay.format(new Date(q.date)) ||
    unsupported.test(description)
  )
    return null;

  const rank = dollars(price);
  const stops = stopLabel.toLowerCase() === 'nonstop' ? 0 : parseInt(stopLabel, 10);
  // A regional operating carrier is not necessarily the marketing airline.
  const carrier = airline.split(/\. Operated by /i, 1)[0]?.trim();
  if (rank === null || stops > q.stops || !carrier || carrier.length > 100) return null;

  const choice: Choice = { rank, stops, carrier, time };
  if (q.cabin === 'business' && stops === 0 && /\bFirst Class\b/i.test(description)) {
    choice.firstClass = true;
  }
  return choice;
}

export function choose(doc: Document, q: Query): Candidate | null {
  if (!matchesQuery(doc, q)) return null;
  let best: Candidate | null = null;
  for (const node of doc.querySelectorAll<HTMLElement>('[role="link"][aria-label^="From "]')) {
    if (!rendered(node)) continue;
    const choice = parseChoice(label(node), q);
    if (!choice) continue;
    if (
      !best ||
      choice.rank < best.choice.rank ||
      (choice.rank === best.choice.rank && choice.stops < best.choice.stops)
    ) {
      best = { node, choice };
    }
  }
  return best;
}

export function parseOffer(text: string, section: string): SellerOffer | null {
  const [, sellerLabel, price] = clean(text).match(bookingLabel) ?? [];
  if (!sellerLabel || !price || unsupported.test(sellerLabel)) return null;
  const cash = dollars(price);
  const [raw, ...parts] = sellerLabel.split(', ');
  const seller = raw?.replace(/ airline$/i, '');
  const fare = parts.join(', ');
  if (cash === null || !seller || seller.length > 65 || fare.length > 80) return null;
  // The card's Airline tag can appear immediately after the seller's name.
  const heading = clean(section).replace(/\s/g, '').toLowerCase();
  if (!heading.startsWith('bookwith' + seller.replace(/\s/g, '').toLowerCase() + 'airline'))
    return null;
  return { seller, fare, cash };
}

function selectedTrip(doc: Document, q: Query, choice: Omit<Choice, 'rank'>): string | null {
  const [prefix = '', selected = ''] = clean(doc.body.innerText).split('Selected flights');
  const trip = selected.split(/Book with points|Booking options|Book with /, 1)[0];
  const cabin = prefix.match(/One way\s*(Premium economy|Economy|Business|First)\b/i)?.[1];
  if (
    !trip ||
    !cabin ||
    !hasCabin(cabin, q.cabin) ||
    !/\b1 passenger\b/.test(prefix) ||
    unsupported.test(trip)
  )
    return null;

  const [, day, time] = trip.match(/\b([A-Za-z]{3} \d{1,2})\s+(\d{1,2}:\d{2} [AP]M)\b/) ?? [];
  const stops = trip.match(/\b(nonstop|[1-5] stops?)\b/i)?.[1];
  const route = new RegExp('\\b' + q.from + '\\s*[–—→-]\\s*' + q.to + '\\b');
  if (
    day !== shortDay.format(new Date(q.date)) ||
    time !== choice.time ||
    !route.test(trip) ||
    !stops ||
    PointLens.stops(stops) !== choice.stops
  )
    return null;
  return trip;
}

function sellerCard(button: HTMLButtonElement, body: HTMLElement): HTMLElement | null {
  for (let node = button.parentElement; node && node !== body; node = node.parentElement) {
    if (/Book with /i.test(node.innerText)) return node;
  }
  return null;
}

export function directOffers(doc: Document, q: Query, choice: Omit<Choice, 'rank'>): Offer[] {
  const trip = selectedTrip(doc, q, choice);
  if (!trip) return [];

  // Google also lists domestic first under Business. Both the search result
  // and the selected nonstop itinerary must independently show First Class.
  const firstInBusiness =
    q.cabin === 'business' &&
    choice.stops === 0 &&
    choice.firstClass === true &&
    /\bFirst Class\b/i.test(trip) &&
    !/\b(?:Economy|Premium)\b/i.test(trip);
  const carriers = choice.carrier.split(/, | and | \/ /);
  const found: Offer[] = [];
  for (const button of doc.querySelectorAll<HTMLButtonElement>(bookingSelector)) {
    if (!rendered(button) || button.closest('[aria-hidden="true"]') || button.disabled) continue;
    const card = sellerCard(button, doc.body);
    if (!card) continue;
    const title = label(button);
    const offer = parseOffer(title, card.innerText.split('\n', 2).join(' '));
    if (!offer || !carriers.some((carrier) => same(carrier, offer.seller))) continue;

    // A single airline card may also sell a downgrade. Check each fare.
    const cabin = offer.fare.match(/\b(Premium Economy|Economy|Business|First)\b/i)?.[1];
    if (
      firstInBusiness &&
      (cabin?.toLowerCase() === 'first' ||
        (!offer.fare &&
          / airline for /i.test(title) &&
          card.querySelectorAll(bookingSelector).length === 1))
    ) {
      found.push({ ...offer, fare: offer.fare || 'First Class', time: choice.time, stops: 0 });
    } else if (cabin ? hasCabin(cabin, q.cabin) : q.cabin === 'economy') {
      found.push({ ...offer, time: choice.time, stops: choice.stops });
    }
  }
  return found.sort((a, b) => a.cash - b.cash);
}
