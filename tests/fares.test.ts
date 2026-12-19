import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import * as PointLens from '../src/core.ts';
import * as F from '../src/fares.ts';
import type { Query, Choice, Offer } from '../src/types.ts';

const q: Query = { from: 'JFK', to: 'HKG', date: '2027-01-07', cabin: 'economy', stops: 0 };
const flight =
  'From 694 US dollars. Nonstop flight with Cathay Pacific. Leaves John F. Kennedy International Airport at 1:40 PM on Thursday, January 7 and arrives at Hong Kong International Airport at 6:55 PM on Friday, January 8. Total duration 16 hr 15 min. 1 carry-on bag included. 1 checked bag included. Select flight';
const choice: Choice = { rank: 694, carrier: 'Cathay Pacific', stops: 0, time: '1:40 PM' };
const agency = 'Continue to book with Travomint for 666 US dollars';
const airline = 'Continue to book with Cathay Pacific airline for 694 US dollars';
const group = 'Book with Cathay PacificAirline';
test('select an eligible itinerary only using the advertised price to rank candidates', () => {
  assert.deepEqual(F.parseChoice(flight, q), choice);
  assert.equal(F.parseChoice(flight.replace('Nonstop', '1 stop'), q), null);
  assert.equal(F.parseChoice(flight.replace('Nonstop', '1 stop'), { ...q, stops: 1 })?.stops, 1);
  for (const bad of [
    flight.replace('January 7', 'January 8'),
    flight.replace('US dollars', 'Canadian dollars'),
    flight.replace('16 hr', 'Self-transfer 16 hr'),
  ])
    assert.equal(F.parseChoice(bad, q), null);
});
test('airline seller is mandatory for both expanded and collapsed offers', () => {
  assert.deepEqual(F.parseOffer(airline, group), { cash: 694, seller: 'Cathay Pacific', fare: '' });
  assert.equal(F.parseOffer(agency, 'Book with TravomintTravel agency'), null);
  assert.equal(F.parseOffer(agency, group), null);
  assert.equal(F.parseOffer(airline, 'Book with Cathay Pacific'), null);
  assert.equal(F.parseOffer(airline.replace('US dollars', 'euros'), group), null);
  assert.deepEqual(
    F.parseOffer(
      'Continue to book with American, Basic Economy for 132 US dollars',
      'Book with AmericanAirline',
    ),
    { seller: 'American', fare: 'Basic Economy', cash: 132 },
  );
});
function element(doc: Document, selector: string) {
  const node = doc.querySelector<HTMLElement>(selector);
  assert.ok(node, 'Missing fixture element ' + selector);
  return node;
}

// Linkedom has no layout engine. Model the browser's rendered rectangles.
function setRendered(node: Element, visible = true) {
  Object.defineProperty(node, 'getClientRects', {
    configurable: true,
    value: () => (visible ? [{}] : []),
  });
}

function copyCard(node: HTMLElement) {
  const copy = node.cloneNode(true) as HTMLElement;
  setRendered(copy);
  return copy;
}

function flightChoice(text: string, query: Query) {
  const chosen = F.parseChoice(text, query);
  assert.ok(chosen, 'Expected the itinerary to match');
  return chosen;
}

function setCabin(doc: Document, name: string) {
  const label = element(doc, '[aria-label="Change seating class."]').parentElement?.lastChild;
  assert.ok(label);
  label.textContent = name;
}

function page(raw: string) {
  const { document } = parseHTML('<html><body>' + raw + '</body></html>');
  for (const n of document.querySelectorAll('*')) setRendered(n);
  return document;
}
function list() {
  return page(
    '<div role="combobox"><span aria-label="Change ticket type."></span>One way</div>' +
      '<div role="combobox"><span aria-label="Change seating class."></span>Economy (include Basic)</div>' +
      '<input aria-label="Where from? New York JFK"><input aria-label="Where to? Hong Kong HKG">' +
      '<input aria-label="Departure" value="Thu, Jan 7"><button aria-label="1 passenger, change number of passengers."></button>' +
      '<div aria-label="Track prices from New York to Hong Kong departing 2027-01-07"></div>' +
      '<div role="link" aria-label="' +
      flight +
      '"></div>',
  );
}
test('a one-stop search ranks only nonstop and one-stop options, even with cheaper two-stop results', () => {
  const doc = list();
  const nonstop = element(doc, '[role="link"]');
  const one = copyCard(nonstop),
    two = copyCard(nonstop);
  one.setAttribute('aria-label', flight.replace('Nonstop', '1 stop').replace('694', '570'));
  two.setAttribute('aria-label', flight.replace('Nonstop', '2 stops').replace('694', '320'));
  nonstop.after(one, two);
  const query: Query = { ...q, stops: 1 };
  assert.equal(F.choose(doc, query)?.choice.rank, 570);
  assert.equal(F.choose(doc, q)?.choice.rank, 694);
  one.remove();
  assert.equal(F.choose(doc, query)?.choice.rank, 694);
  nonstop.remove();
  assert.equal(F.choose(doc, query), null);
});
test('rendered airports, one-way, full date and cabin must match', () => {
  const doc = list();
  assert.equal(F.choose(doc, q)?.choice.carrier, 'Cathay Pacific');
  for (const change of [
    { from: 'LGA' },
    { to: 'SIN' },
    { date: '2028-01-07' },
    { cabin: 'business' },
  ] as const)
    assert.equal(F.choose(doc, { ...q, ...change }), null);
});
const makeBooking = (body = '') =>
  page(
    '<p>Itinerary summary One wayEconomy 1 passenger $666 Lowest total price Selected flights Track prices Thu, Jan 7 1:40 PM – 6:55 PM+1 Cathay Pacific 16 hr 15 min JFK–HKG Nonstop Booking options</p><div>Book with TravomintTravel agency<button aria-label="' +
      agency +
      '">Continue</button></div>' +
      body,
  );
test('ignore a $666 agency offer, use the $694 airline listing and reject other dates or airports', () => {
  const doc = makeBooking(
    '<div>Book with Cathay Pacific<span>Airline</span><button aria-label="' +
      airline +
      '">Continue</button></div>',
  );
  assert.equal(F.directOffers(doc, q, choice)[0]?.cash, 694);
  assert.deepEqual(F.directOffers(makeBooking(), q, choice), []);
  for (const change of [
    { from: 'LGA' },
    { to: 'SIN' },
    { date: '2027-01-08' },
    { cabin: 'premium' },
  ] as const)
    assert.deepEqual(F.directOffers(doc, { ...q, ...change }, choice), []);
  for (const change of [{ carrier: 'Delta' }, { time: '6:31 AM' }, { stops: 1 }])
    assert.deepEqual(F.directOffers(doc, q, { ...choice, ...change }), []);
});
const sellerPage = () =>
  makeBooking(
    '<div>Book with Cathay Pacific<span>Airline</span><button aria-label="' +
      airline +
      '">Continue</button></div>',
  );

interface FlightMessage {
  type: 'identify' | 'select' | 'result';
  offer?: Offer;
  error?: string | null;
}

interface RunOptions {
  initiallyVisible?: boolean;
  focused?: boolean;
  hideAfterStartup?: boolean;
  rejectSelection?: boolean;
  events?: string[];
  stopWhen?: () => boolean;
}

// Run the shipping script in a fresh realm. A full Date subclass leaves
// calendar parsing intact while the test drives the asynchronous poll loop.
async function runLookup(doc: Document, query: Query, options: RunOptions = {}) {
  const messages: FlightMessage[] = [];
  const selections: boolean[] = [];
  const timers: { run: () => void | Promise<void>; delay: number }[] = [];
  let now = 0;
  let hidden = !options.initiallyVisible;
  Object.defineProperty(doc, 'hidden', { configurable: true, get: () => hidden });
  doc.hasFocus = () => Boolean(options.focused);
  const runtime = {
    async sendMessage(message: FlightMessage) {
      messages.push(message);
      options.events?.push(message.type);
      if (message.type === 'select') selections.push(doc.hidden);
      if (message.type === 'identify') return { q: query, token: 'job', until: 26000 };
      return { ok: !(message.type === 'select' && options.rejectSelection) };
    },
  };
  const source = readFileSync(join(import.meta.dirname, '../PointLens-Auto/flights.js'), 'utf8');
  runInNewContext(source, {
    document: doc,
    chrome: { runtime },
    Date: class extends Date {
      static override now() {
        return now;
      }
    },
    setTimeout(run: () => void | Promise<void>, delay: number) {
      return timers.push({ run, delay });
    },
  });
  await tick();
  assert.ok(!options.stopWhen?.(), 'No selection at startup');
  if (options.hideAfterStartup) hidden = true;
  while (timers.length && now < 30000 && !options.stopWhen?.()) {
    const timer = timers.shift();
    assert.ok(timer);
    now += Math.max(timer.delay, 1);
    for (const node of doc.querySelectorAll('*')) setRendered(node);
    await timer.run();
    await tick();
  }
  assert.ok(selections.every(Boolean), 'No selection while visible');
  return messages;
}

test('background script follows a single comparison and returns the airline quote without using the booking link', async () => {
  const doc = list();
  let clicked = 0;
  let checkoutClicks = 0;
  element(doc, '[role="link"]').onclick = () => {
    clicked++;
    doc.body.innerHTML = sellerPage().body.innerHTML;
  };
  doc.addEventListener('click', (e) => {
    if ((e.target as Element | null)?.tagName === 'BUTTON') checkoutClicks++;
  });
  const actions = await runLookup(doc, q);
  assert.equal(clicked, 1);
  assert.equal(checkoutClicks, 0);
  assert.deepEqual(
    actions.map((a) => a.type),
    ['identify', 'select', 'result'],
  );
  assert.equal(actions.at(-1)?.offer?.cash, 694);
});

test('premium picker requires the correct route and never values an economy result as premium', async () => {
  const premium: Query = { ...q, cabin: 'premium' };
  const doc = list();
  const events: string[] = [];
  const picker = element(doc, '[aria-label="Change seating class."]').parentElement;
  assert.ok(picker);
  picker.onclick = () => {
    events.push('open');
    doc.body.insertAdjacentHTML(
      'beforeend',
      '<ul role="listbox" aria-label="Select your preferred seating class."><li role="option">Economy</li><li role="option">Premium economy</li></ul>',
    );
    element(doc, 'li:last-child').onclick = () => {
      events.push('premium');
      setCabin(doc, 'Premium economy');
      element(doc, 'ul').remove();
    };
  };
  element(doc, '[role="link"]').onclick = () => {
    events.push('itinerary');
    doc.body.innerHTML = sellerPage().body.innerHTML;
  };
  assert.equal(F.choose(doc, premium), null);
  const messages = await runLookup(doc, premium, { events });
  assert.deepEqual(events, ['identify', 'open', 'premium', 'select', 'itinerary', 'result']);
  assert.equal(messages.at(-1)?.offer, undefined);
});

test('after a cabin change only rendered results for one passenger qualify', () => {
  const doc = list();
  const premium: Query = { ...q, cabin: 'premium' };
  setCabin(doc, 'Premium economy');
  element(doc, 'button').setAttribute('aria-label', '1 passenger');
  doc.body.setAttribute('aria-hidden', 'true');
  const card = element(doc, '[role="link"]');
  const duplicate = copyCard(card);
  setRendered(duplicate, false);
  duplicate.setAttribute('aria-label', flight.replace('694', '500'));
  card.before(duplicate);
  assert.equal(F.choose(doc, premium)?.choice.rank, 694);
  assert.equal(F.choose(doc, q), null);
  const dialog = doc.createElement('div');
  dialog.setAttribute('role', 'dialog');
  setRendered(dialog);
  doc.body.append(dialog);
  assert.equal(F.choose(doc, premium), null);
  dialog.remove();
  element(doc, 'button').setAttribute('aria-label', '2 passengers');
  assert.equal(F.choose(doc, premium), null);
});
test('premium search ignores cheaper Main Plus, unlabelled and wrong-cabin airline offers', () => {
  const offer = (name: string, amount: number) =>
    '<div>Book with Cathay Pacific<span>Airline</span><button aria-label="Continue to book with Cathay Pacific' +
    (name ? ', ' + name : '') +
    ' for ' +
    amount +
    ' US dollars">Continue</button></div>';
  const booking = makeBooking(
    offer('Main Plus', 1298) +
      offer('Economy', 1028) +
      offer('', 1102) +
      offer('Premium Economy', 1743),
  );
  const summary = element(booking, 'p');
  summary.textContent = summary.innerText.replace('One wayEconomy', 'One wayPremium economy');
  const premium: Query = { ...q, cabin: 'premium' };
  assert.deepEqual(
    F.directOffers(booking, premium, choice).map((o) => o.cash),
    [1743],
  );
  element(booking, 'div:last-child').remove();
  assert.deepEqual(F.directOffers(booking, premium, choice), []);
});
test('one-stop limit accepts a qualifying nonstop airline offer and excludes downgrades and agencies', () => {
  const query: Query = { from: 'EWR', to: 'NRT', date: '2026-12-31', cabin: 'business', stops: 1 };
  const itinerary = flightChoice(
    'From 3499 US dollars. Nonstop flight with United. Leaves Newark Liberty International Airport at 10:55 AM on Thursday, December 31 and arrives at Narita International Airport at 3:15 PM on Friday, January 1. Total duration 14 hr 20 min. Select flight',
    query,
  );
  const booking = page(
    '<p>One wayBusiness Class 1 passenger $3,289 Lowest total price Selected flights Track prices Thu, Dec 31 10:55 AM – 3:15 PM+1 UnitedANA 14 hr 20 min EWR–NRT Nonstop Booking options</p>' +
      '<div>Book with UnitedAirline<button aria-label="Continue to book with United, Premium Economy for 1968 US dollars">Continue</button>' +
      '<button aria-label="Continue to book with United, Business for 3565 US dollars">Continue</button></div>' +
      '<div>Book with FlightHubTravel agency<button aria-label="Continue to book with FlightHub for 3289 US dollars">Continue</button></div>',
  );
  assert.deepEqual(
    F.directOffers(booking, query, itinerary).map((x) => x.cash),
    [3565],
  );
});

const regional: Query = { from: 'LGA', to: 'CAE', date: '2027-01-07', cabin: 'economy', stops: 0 };
const domesticLabel =
  'From 379 US dollars. Nonstop flight with American. Operated by Republic Airways as American Eagle. Leaves LaGuardia Airport at 12:29 PM on Thursday, January 7 and arrives at Columbia Metropolitan Airport at 2:47 PM on Thursday, January 7. Total duration 2 hr 18 min. 1 carry-on bag included. Select flight';
const airlineCard = (seller: string, fare: string, price: number) =>
  '<div>Book with ' +
  seller +
  '<span>Airline</span><button aria-label="Continue to book with ' +
  seller +
  (fare ? ', ' + fare : ' airline') +
  ' for ' +
  price +
  ' US dollars">Continue</button></div>';
const domesticPage = (cabin: string, marker: string, offers: string) =>
  page(
    '<p>One way' +
      cabin +
      ' 1 passenger Selected flights Track prices Thu, Jan 7 12:29 PM – 2:47 PM AmericanOperated by Republic Airways as American Eagle 2 hr 18 min LGA–CAE Nonstop 258 kg CO2e ' +
      marker +
      ' Booking options</p>' +
      offers,
  );

test('domestic codeshares use the marketing carrier and its own economy price', () => {
  const choice = flightChoice(domesticLabel, regional);
  assert.equal(choice.carrier, 'American');
  const booking = domesticPage(
    'Economy (include Basic)',
    '',
    airlineCard('Republic Airways', 'Economy', 187) +
      airlineCard('American', 'Main Cabin', 379) +
      airlineCard('American', 'First', 460),
  );
  assert.deepEqual(
    F.directOffers(booking, regional, choice).map((x) => x.cash),
    [379],
  );
  assert.equal(PointLens.cpp(379, 25.6, 4500).toFixed(2), '7.85');
  assert.equal(
    flightChoice(
      domesticLabel.replace(
        'American. Operated by Republic Airways as American Eagle',
        'Delta. Operated by Endeavor Air DBA Delta Connection',
      ),
      regional,
    ).carrier,
    'Delta',
  );
});
test('a domestic first fare under Business requires two First Class labels and no downgrade', () => {
  const req: Query = { ...regional, cabin: 'business' };
  const label = domesticLabel.replace('379', '460').replace('1 carry-on', 'First Class 1 carry-on');
  const chosen = flightChoice(label, req);
  const seller = airlineCard('American', '', 460);
  const first = domesticPage('Business Class', 'First Class', seller);
  assert.deepEqual(
    F.directOffers(first, req, chosen).map((o) => [o.cash, o.fare]),
    [[460, 'First Class']],
  );
  assert.deepEqual(F.directOffers(first, req, flightChoice(domesticLabel, req)), []);
  assert.deepEqual(F.directOffers(domesticPage('Business Class', '', seller), req, chosen), []);
  assert.deepEqual(
    F.directOffers(
      domesticPage('Business Class', 'First Class', airlineCard('American', 'Main Cabin', 379)),
      req,
      chosen,
    ),
    [],
  );
  assert.deepEqual(
    F.directOffers(
      domesticPage(
        'Business Class',
        'First Class',
        airlineCard('American', 'Premium Economy', 379),
      ),
      req,
      chosen,
    ),
    [],
  );
  assert.deepEqual(
    F.directOffers(
      domesticPage('Business Class', 'First Class', airlineCard('Delta', '', 460)),
      req,
      chosen,
    ),
    [],
  );
});
test('one-stop pricing matches Air Canada instead of Jazz and excludes a cheaper agency', () => {
  const req: Query = { from: 'EWR', to: 'NRT', date: '2026-12-31', cabin: 'economy', stops: 1 };
  const label =
    'From 1071 US dollars. 1 stop flight with Air Canada. Operated by Air Canada Express - Jazz. Leaves Newark Liberty International Airport at 8:00 AM on Thursday, December 31 and arrives at Narita International Airport at 4:30 PM on Friday, January 1. Total duration 18 hr 30 min. Layover (1 of 1) is a 2 hr 52 min layover at Toronto Pearson International Airport in Toronto. Select flight';
  const booking = page(
    '<p>One wayEconomy 1 passenger $1,048 Lowest total price Selected flights Track prices Thu, Dec 31 8:00 AM – 4:30 PM+1 Air CanadaUnited, ANAOperated by Air Canada Express - Jazz 18 hr 30 min EWR–NRT 1 stop 2 hr 52 min YYZ Booking options</p>' +
      airlineCard('Air Canada', 'Standard', 1071) +
      airlineCard('Air Canada', 'Flex', 1165) +
      '<div>Book with CheapOairTravel agency<button aria-label="Continue to book with CheapOair for 1048 US dollars">Continue</button></div>',
  );
  const chosen = flightChoice(label, req);
  assert.equal(chosen.carrier, 'Air Canada');
  assert.deepEqual(
    F.directOffers(booking, req, chosen).map((o) => o.cash),
    [1071, 1165],
  );
  assert.equal(F.parseChoice(label, { ...req, stops: 0 }), null);
  assert.equal(PointLens.fee('+ $80.90 CAD'), null);
  assert.equal(PointLens.cpp(1052, null, 55000).toFixed(2), '1.91');
});

test('startup waits for a hidden tab, never selects on a focused page, and distinguishes rejected selections', async () => {
  for (const mode of ['transient', 'focused', 'always-visible', 'rejected']) {
    const doc = list();
    let clicked = false;
    let selectedWhileVisible = false;
    element(doc, '[role="link"]').onclick = () => {
      clicked = true;
      selectedWhileVisible = !doc.hidden;
    };
    const actions = await runLookup(doc, q, {
      initiallyVisible: mode !== 'rejected',
      focused: mode === 'focused',
      hideAfterStartup: mode === 'transient',
      rejectSelection: mode === 'rejected',
      stopWhen: () => clicked,
    });
    assert.equal(selectedWhileVisible, false);
    assert.equal(clicked, mode === 'transient');
    if (mode === 'focused' || mode === 'always-visible') {
      assert.deepEqual(
        actions.map((a) => a.type),
        ['identify', 'result'],
      );
      assert.equal(actions.at(-1)?.error, 'cancelled');
    }
    if (mode === 'rejected') assert.equal(actions.at(-1)?.error, 'unknown');
  }
});

const shanghai: Query = { from: 'LGA', to: 'PVG', date: '2027-01-07', cabin: 'business', stops: 1 };
const connection = { carrier: 'Air Canada', time: '6:00 AM', stops: 1 };
const tripSummary =
  'Thu, Jan 7 6:00 AM – 4:25 PM+1 Air Canada 21 hr 25 min LGA–PVG 1 stop 3 hr 43 min YYZ';
const expandedTrip = [
  'Departing flight Thu, Jan 7 3,178 kg CO2e -35% emissions',
  '6:00 AMLaGuardia Airport (LGA) Travel time: 1 hr 42 min 7:42 AMToronto Pearson International Airport (YYZ)',
  'Air Canada Business Class Airbus A220-300 PassengerAC 701 Extra reclining seat',
  '3 hr 43 min layoverToronto (YYZ) 11:25 AMToronto Pearson International Airport (YYZ)',
  'Travel time: 16 hr 4:25 PM+1Shanghai Pudong International Airport (PVG)',
  'Air Canada Business Class Boeing 787AC 27 Lie flat seat Change flight',
].join(' ');
const unnamedBusinessCard =
  '<div>Book with Air Canada<span>Airline</span> $5,314 <button aria-label="Continue to book with Air Canada airline for 5314 US dollars">Continue</button> View options</div>';
const shanghaiBooking = (card = unnamedBusinessCard) =>
  page(
    '<p>One wayBusiness Class 1 passenger $5,314 Lowest total price Selected flights Track prices</p>' +
      '<div id="trip">' +
      tripSummary +
      '</div>' +
      '<button id="details" aria-expanded="false" aria-label="Flight details. Departing flight on Thursday, January 7. Leaves LaGuardia Airport at 6:00 AM on Thursday, January 7 and arrives at Shanghai Pudong International Airport at 4:25 PM on Friday, January 8."></button>' +
      '<p>Book with points Business First Booking options</p>' +
      card +
      '<div>Book with Booking.comTravel agency<button aria-label="Continue to book with Booking.com for 4000 US dollars">Continue</button></div>',
  );

test('Seoul prices Delta One separately from Premium Select, agencies and downgrade buttons', () => {
  const seoul = { ...shanghai, to: 'ICN' };
  const delta = { ...connection, carrier: 'Delta' };
  const doc = page(
    '<p>One wayBusiness Class 1 passenger $3,207 Lowest total price Selected flights Track prices Thu, Jan 7 6:00 AM – 3:30 PM+1 DeltaKorean Air 19 hr 30 min LGA–ICN 1 stop 55 min ATL Booking options</p>' +
      '<div>Book with DeltaAirline' +
      '<div>Delta Premium Select Extra $1,732 Not included: Business<button aria-label="Continue to book with Delta, Delta Premium Select Extra for 1732 US dollars">Continue anyway</button></div>' +
      '<div>Delta One Classic $3,373<button aria-label="Continue to book with Delta, Delta One Classic for 3373 US dollars">Continue</button></div>' +
      '<div>Delta One Extra $3,823<button aria-label="Continue to book with Delta, Delta One Extra for 3823 US dollars">Continue</button></div></div>' +
      airlineCard('Korean Air', 'Business', 1999) +
      airlineCard('Delta', 'Delta Premium Select', 1500) +
      airlineCard('Delta', 'Delta One Classic', 2400).replace('>Continue<', '>Continue anyway<') +
      '<div>Book with FlightHubTravel agency<button aria-label="Continue to book with FlightHub for 3207 US dollars">Continue</button></div>',
  );
  assert.deepEqual(
    F.directOffers(doc, seoul, delta).map((o) => o.cash),
    [3373, 3823],
  );
  const summary = element(doc, 'p');
  summary.textContent = summary.innerText.replace('Business Class', 'Economy');
  assert.deepEqual(F.directOffers(doc, { ...seoul, cabin: 'economy' }, delta), []);
});

test('Shanghai requires the exact single airline offer and full business itinerary before accepting the price', () => {
  const doc = shanghaiBooking();
  assert.deepEqual(F.directOffers(doc, shanghai, connection), []);
  for (const card of [
    unnamedBusinessCard.repeat(2),
    unnamedBusinessCard.replace('$5,314', '$5,410'),
    unnamedBusinessCard.replace('Airline', 'Travel agency'),
    unnamedBusinessCard.replace('>Continue<', '>Continue anyway<'),
  ]) {
    assert.equal(F.detailsCheck(shanghaiBooking(card), shanghai, connection), undefined);
  }
  assert.equal(F.detailsCheck(doc, { ...shanghai, to: 'ICN' }, connection), undefined);
  const check = F.detailsCheck(doc, shanghai, connection);
  assert.ok(check);
  check.button.setAttribute('aria-expanded', 'true');
  const trip = element(doc, '#trip');
  for (const invalid of [
    expandedTrip.replace('Business Class', 'Economy'),
    expandedTrip.replace('Business Class', ''),
    expandedTrip.replace('(YYZ)', '(YUL)'),
    expandedTrip.replace('(PVG)', '(ICN)'),
    expandedTrip.replace('Jan 7', 'Jan 8'),
    expandedTrip.replace('6:00 AM', '8:00 AM'),
  ]) {
    trip.textContent = invalid;
    assert.equal(F.expandedBusiness(doc, shanghai, connection, check), undefined);
  }
  trip.textContent = expandedTrip;
  assert.equal(F.expandedBusiness(doc, shanghai, connection, check)?.cash, 5314);
  const card = element(doc, 'button[aria-label^="Continue to book with Air Canada"]').parentElement;
  assert.ok(card);
  card.innerHTML = card.innerHTML.replace('5314', '5100').replace('5,314', '5,100');
  setRendered(
    element(card.ownerDocument, 'button[aria-label^="Continue to book with Air Canada"]'),
  );
  assert.equal(F.expandedBusiness(doc, shanghai, connection, check), undefined);
});

test('the comparison opens only the itinerary details once for an unnamed business fare', async () => {
  const doc = list();
  setCabin(doc, 'Business');
  element(doc, '[aria-label^="Where from"]').setAttribute('aria-label', 'Where from? New York LGA');
  element(doc, '[aria-label^="Where to"]').setAttribute('aria-label', 'Where to? Shanghai PVG');
  const result = element(doc, '[role="link"]');
  result.setAttribute(
    'aria-label',
    'From 5314 US dollars. 1 stop flight with Air Canada. Leaves LaGuardia Airport at 6:00 AM on Thursday, January 7 and arrives at Shanghai Pudong International Airport at 4:25 PM on Friday, January 8. Total duration 21 hr 25 min. Select flight',
  );
  const clicks: string[] = [];
  doc.addEventListener('click', (event) => {
    const target = event.target as Element;
    if (target.tagName === 'BUTTON') clicks.push(target.id);
  });
  result.onclick = () => {
    doc.body.innerHTML = shanghaiBooking().body.innerHTML;
    const button = element(doc, '#details');
    button.onclick = () => {
      button.setAttribute('aria-expanded', 'true');
      element(doc, '#trip').textContent = expandedTrip;
    };
  };
  const messages = await runLookup(doc, shanghai);
  assert.deepEqual(clicks, ['details']);
  assert.deepEqual(structuredClone(messages.at(-1)?.offer), {
    seller: 'Air Canada',
    fare: 'Business Class',
    cash: 5314,
    time: '6:00 AM',
    stops: 1,
  });
});
