// Compare the rendered English/USD controls and seller cards on Google Flights.
import * as PointLens from './core.ts';
import type { Cabin, Itinerary, Offer, Query } from './types.ts';

type SellerOffer = Pick<Offer, 'cash' | 'seller' | 'fare'>;

const bookingSelector = 'button[aria-label^="Continue to book with "]';
const unsupported =
  /self.transfer|separate tickets|mixed cabin|change of airport|transfer here from .+ airport to /i;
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

// During page updates the old booking card may still be present.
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

// Google can list different cabins per leg without a "mixed cabin" warning.
// Only inspect explicit combinations. Domestic First can connect to Business.
function incompatibleLegs(text: string, cabin: Cabin): boolean {
  const legs = text.match(
    /\b(?:Premium Economy|Economy|Business|First)(?: Class)?(?:\s*\+\s*(?:Premium Economy|Economy|Business|First)(?: Class)?)+\b/i,
  )?.[0];
  if (!legs) return false;
  return legs
    .replace(/ Class/gi, '')
    .split(/\s*\+\s*/)
    .some((leg) => !hasCabin(leg, cabin) && !(cabin === 'business' && same(leg, 'First')));
}

const dayFormat = (month: 'long' | 'short') =>
  new Intl.DateTimeFormat('en-US', { month, day: 'numeric', timeZone: 'UTC' });
const longDay = dayFormat('long');
const shortDay = dayFormat('short');

const statusSelector = 'h1,h2,h3,h4,[role="heading"],[role="alert"],[role="status"],p';

// Flights can leave one-pixel announcements or progress indicators on
// completed pages. Neither represents a visible loading or empty state.
function visibleIndicator(node: Element): boolean {
  if (!rendered(node) || node.closest('[aria-hidden="true"]')) return false;
  const rect = node.getClientRects()[0];
  return !!rect && rect.width > 1 && rect.height > 1;
}

function visibleStatus(doc: Document, pattern: RegExp): string | undefined {
  for (const node of doc.querySelectorAll<HTMLElement>(statusSelector)) {
    if (!pattern.test(clean(node.textContent)) || !visibleIndicator(node)) continue;
    const text = clean(node.innerText);
    if (pattern.test(text)) return text;
  }
  return undefined;
}

export function blocked(doc: Document): boolean {
  if (
    /unusual traffic|too many requests|rate limit exceeded|verify you are human|not a robot|before you continue to google/i.test(
      doc.body?.innerText ?? '',
    )
  )
    return true;
  // Hidden reCAPTCHA resources can be present on an ordinary results page.
  return Array.from(doc.querySelectorAll('iframe[src*="recaptcha"]')).some(visibleIndicator);
}

export function loading(doc: Document): boolean {
  if (doc.readyState === 'loading') return true;
  for (const node of doc.querySelectorAll('[role="progressbar"],[aria-busy="true"]')) {
    if (visibleIndicator(node)) return true;
  }
  return !!visibleStatus(
    doc,
    /^(?:Loading(?: (?:results|flights|prices|booking options))?|Searching for flights)[.…]*$/i,
  );
}

function matchesPair(text: string, q: Query): boolean {
  const [pair, extra] = clean(text).matchAll(/\b([A-Z]{3})\s*[–—→-]\s*([A-Z]{3})\b/g);
  return pair ? !extra && pair[1] === q.from && pair[2] === q.to : false;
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

// Old and new summaries can briefly coexist after an itinerary changes.
function selectedSection(doc: Document, q: Query): string | undefined {
  const [prefix = '', selected, duplicate] = clean(doc.body.innerText).split('Selected flights');
  const cabin = prefix.match(/One way\s*(Premium economy|Economy|Business|First)\b/i)?.[1];
  if (
    !selected ||
    duplicate !== undefined ||
    !cabin ||
    !hasCabin(cabin, q.cabin) ||
    prefix.match(/One way/gi)?.length !== 1 ||
    !/\b1 passenger\b/.test(prefix) ||
    prefix.match(/\b\d+ passengers?\b/gi)?.length !== 1
  )
    return;
  return selected;
}

function selectedTrip(doc: Document, q: Query, choice: Itinerary): string | null {
  const trip = selectedSection(doc, q)?.split(/Book with points|Booking options|Book with /, 1)[0];
  if (!trip || unsupported.test(trip) || incompatibleLegs(trip, q.cabin)) return null;

  const [, day, time] = trip.match(/\b([A-Za-z]{3} \d{1,2})\s+(\d{1,2}:\d{2} [AP]M)\b/) ?? [];
  const [stops, extra] = trip.match(/\b(?:nonstop|[1-5] stops?)\b/gi) ?? [];
  if (
    day !== shortDay.format(new Date(q.date)) ||
    time !== choice.time ||
    !matchesPair(trip, q) ||
    extra ||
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

// A fare card may contain a cheaper downgrade above the requested cabin.
// Check the individual button and the nearest single-offer container.
function fareStatus(button: HTMLButtonElement, card: HTMLElement) {
  let matches = false;
  if (/continue anyway/i.test(button.innerText)) return 'downgrade';
  for (let node = button.parentElement; node; node = node.parentElement) {
    if (node.querySelectorAll(bookingSelector).length > 1) break;
    const text = node.innerText;
    if (/continue anyway|not included:\s*(?:business|first|premium economy)/i.test(text))
      return 'downgrade';
    if (text.includes('Cheapest option matching your search')) matches = true;
    if (node === card) break;
  }
  return matches ? 'match' : 'unmarked';
}

function* airlineOffers(doc: Document, choice: Itinerary) {
  const carriers = choice.carrier.split(/, | and | \/ /);
  for (const button of doc.querySelectorAll<HTMLButtonElement>(bookingSelector)) {
    if (
      !rendered(button) ||
      button.disabled ||
      button.closest('[aria-hidden="true"],[aria-disabled="true"]')
    )
      continue;
    const card = sellerCard(button, doc.body);
    if (!card) continue;
    const status = fareStatus(button, card);
    if (status === 'downgrade') continue;
    const title = label(button);
    const offer = parseOffer(title, card.innerText.split('\n', 2).join(' '));
    if (!offer || !carriers.some((carrier) => same(carrier, offer.seller))) continue;

    const single =
      !offer.fare &&
      / airline for /i.test(title) &&
      card.querySelectorAll(bookingSelector).length === 1;
    yield { offer, single, card, status };
  }
}

function fareCabin(offer: SellerOffer): string | undefined {
  // "Premium" refers to different cabins on these two airlines.
  if (same(offer.seller, 'Icelandair') && /^Saga Premium(?: Flex)?$/i.test(offer.fare))
    return 'Business';
  if (same(offer.seller, 'JetBlue') && /^Mint(?: Base| Flex)?$/i.test(offer.fare))
    return 'Business';
  if (same(offer.seller, 'Virgin Atlantic')) {
    if (/^Premium(?: Flex)?$/i.test(offer.fare)) return 'Premium economy';
    if (/^Upper Class(?: Flex)?$/i.test(offer.fare)) return 'Business';
  }
  if (same(offer.seller, 'British Airways')) {
    if (/^Club World(?: Flex)?$/i.test(offer.fare)) return 'Business';
    if (/^World Traveller Plus(?: Flex)?$/i.test(offer.fare)) return 'Premium economy';
  }
  if (same(offer.seller, 'Korean Air') && /^Prestige(?: Class| Standard| Flex)?$/i.test(offer.fare))
    return 'Business';
  if (same(offer.seller, 'United')) {
    if (/^(?:United )?Polaris$/i.test(offer.fare)) return 'Business';
    if (/^(?:United )?Premium Plus$/i.test(offer.fare)) return 'Premium economy';
  }
  if (
    same(offer.seller, 'Aeromexico') &&
    /^Premier (?:B[aá]sica|Cl[aá]sica|Flex)$/i.test(offer.fare)
  )
    return 'Business';
  if (same(offer.seller, 'Delta')) {
    if (/^Delta One(?: Classic| Extra)?$/i.test(offer.fare)) return 'Business';
    if (/^Delta Premium Select\b/i.test(offer.fare)) return 'Premium economy';
  }
  return offer.fare.match(/\b(Premium Economy|Economy|Business|First)\b/i)?.[1];
}

export function directOffer(doc: Document, q: Query, choice: Itinerary): Offer | undefined {
  const trip = selectedTrip(doc, q, choice);
  if (!trip) return;

  // A domestic First leg can connect to international Business. Require
  // both cabins on the selected trip and Google's match on that fare alone.
  const firstInBusiness = q.cabin === 'business' && !/\b(?:Economy|Premium)\b/i.test(trip);
  const firstOnly = firstInBusiness && /\bFirst Class\b/i.test(trip) && !/\bBusiness\b/i.test(trip);
  const connection =
    firstInBusiness &&
    choice.stops === 1 &&
    trip.match(/\b(?:First Class\s*\+\s*Business Class|Business Class\s*\+\s*First Class)\b/i)?.[0];
  let best: Offer | undefined;
  for (const { offer, status } of airlineOffers(doc, choice)) {
    if (best && offer.cash >= best.cash) continue;
    const cabin = fareCabin(offer);
    if (choice.domesticFirst) {
      // The worker checked every leg. A connecting ticket also needs the
      // match marker on the exact airline offer, never a nearby downgrade.
      if (firstOnly && cabin?.toLowerCase() === 'first' && (!choice.stops || status === 'match'))
        best = { ...offer, fare: 'Domestic First', time: choice.time, stops: choice.stops };
    } else if (connection && status === 'match' && cabin?.toLowerCase() === 'first') {
      const fare = offer.fare + ' · ' + connection.replace(/ Class/gi, '');
      best = { ...offer, fare, time: choice.time, stops: choice.stops };
    } else if (firstOnly && choice.stops === 0 && cabin?.toLowerCase() === 'first') {
      best = { ...offer, fare: offer.fare || 'First Class', time: choice.time, stops: 0 };
    } else if (
      cabin
        ? hasCabin(cabin, q.cabin)
        : q.cabin === 'economy' &&
          !/\b(?:Premium|Polaris|Mint|Flagship|Delta One|Prestige|Club World|World Traveller Plus|Upper Class)\b/i.test(
            offer.fare,
          )
    ) {
      best = { ...offer, time: choice.time, stops: choice.stops };
    }
  }
  return best;
}

// Some airline offers omit the fare name. The coarse booking summary must
// match before the user opens flight details, which replace it with per-leg data.
export interface DetailsCheck {
  button: HTMLButtonElement;
  description: string;
  offer: Offer;
}

function singleUnnamedSeller(doc: Document, choice: Itinerary) {
  const [seller, extra] = airlineOffers(doc, choice);
  if (!seller?.single || extra) return;
  const [amount, second] = clean(seller.card.innerText).match(/\$[\d,.]+/g) ?? [];
  if (!amount || second || dollars(amount.slice(1)) !== seller.offer.cash) return;
  return seller.offer;
}

function departingDetails(
  doc: Document,
  q: Query,
  choice: Itinerary,
): Pick<DetailsCheck, 'button' | 'description'> | undefined {
  const controls = Array.from(
    doc.querySelectorAll<HTMLButtonElement>(
      'button[aria-label^="Flight details. Departing flight"]',
    ),
  ).filter(rendered);
  const [button] = controls;
  if (
    !button ||
    controls.length !== 1 ||
    button.getAttribute('aria-expanded') !== 'false' ||
    button.disabled ||
    button.closest('[aria-hidden="true"],[aria-disabled="true"]')
  )
    return;
  const description = label(button);
  if (
    description.match(/ at (\d{1,2}:\d{2} [AP]M) on /)?.[1] !== choice.time ||
    description.match(/^Flight details\. Departing flight on \w+, ([A-Za-z]+ \d{1,2})\./)?.[1] !==
      longDay.format(new Date(q.date))
  )
    return;
  return { button, description };
}

const legCabins = {
  premium: 'Premium Economy',
  business: 'Business Class',
  first: 'First Class',
} as const;

export function detailsCheck(doc: Document, q: Query, choice: Itinerary): DetailsCheck | undefined {
  if (q.cabin === 'economy' || choice.domesticFirst || !selectedTrip(doc, q, choice)) return;
  const seller = singleUnnamedSeller(doc, choice);
  if (!seller) return;
  const control = departingDetails(doc, q, choice);
  if (!control) return;
  return {
    ...control,
    offer: { ...seller, time: choice.time, stops: choice.stops, fare: legCabins[q.cabin] },
  };
}

export function expandedOffer(
  doc: Document,
  q: Query,
  choice: Itinerary,
  check: DetailsCheck,
): Offer | undefined {
  const { button, description, offer } = check;
  if (q.cabin === 'economy' || offer.fare !== legCabins[q.cabin] || button.ownerDocument !== doc)
    return;
  // Google can replace the toggle element while expanding a flight.
  const expanded = Array.from(
    doc.querySelectorAll(
      'button[aria-label^="Flight details. Departing flight"][aria-expanded="true"]',
    ),
  ).filter(rendered);
  // A seller refresh can replace the details panel with a collapsed summary
  // and a named fare. Verify that new offer from scratch without a second click.
  if (!expanded.length) return directOffer(doc, q, choice);
  if (expanded.length !== 1 || label(expanded[0]) !== description) return;
  const seller = singleUnnamedSeller(doc, choice);
  if (!seller || seller.seller !== offer.seller || seller.cash !== offer.cash) return;
  const selected = selectedSection(doc, q);
  if (!selected) return;
  const [trip, tail] = selected.split('Change flight');
  if (!trip || !tail || unsupported.test(trip)) return;
  const date = trip.match(/Departing flight [A-Za-z]{3}, ([A-Za-z]{3} \d{1,2})\b/)?.[1];
  if (
    date !== shortDay.format(new Date(q.date)) ||
    trip.match(/\d{1,2}:\d\d [AP]M/)?.[0] !== choice.time
  )
    return;

  const legs = trip.split('Travel time:');
  if (legs.length !== choice.stops + 2) return;
  // A layover can print its airport code an extra time. Only use the
  // departure immediately before each duration and its first arrival.
  let origin = q.from;
  for (let i = 0; i <= choice.stops; i++) {
    const leg = legs[i + 1];
    if (!legs[i]?.trimEnd().endsWith('(' + origin + ')') || !leg) return;
    const destination = leg.match(/\(([A-Z]{3})\)/)?.[1];
    const cabins = leg.match(
      /\b(?:Premium Economy|Economy|Business Class|First Class|Premium Select)\b/gi,
    );
    if (!destination || cabins?.length !== 1 || !same(cabins[0]!, offer.fare)) return;
    origin = destination;
  }
  if (origin !== q.to) return;
  return offer;
}
