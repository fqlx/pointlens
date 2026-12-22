import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';
import * as PointLens from '../src/core.ts';
import * as F from '../src/fares.ts';
import type { Query, Itinerary } from '../src/types.ts';

const q: Query = { from: 'JFK', to: 'HKG', date: '2027-01-07', cabin: 'economy', stops: 0 };
const choice: Itinerary = { carrier: 'Cathay Pacific', stops: 0, time: '1:40 PM' };
const agency = 'Continue to book with Travomint for 666 US dollars';
const airline = 'Continue to book with Cathay Pacific airline for 694 US dollars';
const group = 'Book with Cathay PacificAirline';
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
    value: () => (visible ? [{ width: 160, height: 24 }] : []),
  });
}

function page(raw: string) {
  const { document } = parseHTML('<html><body>' + raw + '</body></html>');
  for (const n of document.querySelectorAll('*')) setRendered(n);
  return document;
}
const dfw: Query = { from: 'DFW', to: 'MIA', date: '2027-02-24', cabin: 'economy', stops: 0 };
test('the airline booking must confirm DFW again, using its own cash price', () => {
  const selected = { carrier: 'American', time: '9:40 AM', stops: 0 };
  const booking = (origin: string) =>
    page(`
    <p>One way Economy 1 passenger Selected flights Wed, Feb 24 9:40 AM – 1:34 PM American 2 hr 54 min ${origin}–MIA Nonstop Booking options</p>
    <div>Book with American<span>Airline</span><button aria-label="Continue to book with American, Main Cabin for 96 US dollars">Continue</button></div>`);
  assert.equal(F.directOffer(booking('DAL'), dfw, selected), undefined);
  assert.equal(F.directOffer(booking('DFW'), dfw, selected)?.cash, 96);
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
  assert.equal(F.directOffer(doc, q, choice)?.cash, 694);
  assert.equal(F.directOffer(makeBooking(), q, choice), undefined);
  for (const change of [
    { from: 'LGA' },
    { to: 'SIN' },
    { date: '2027-01-08' },
    { cabin: 'premium' },
  ] as const)
    assert.equal(F.directOffer(doc, { ...q, ...change }, choice), undefined);
  for (const change of [{ carrier: 'Delta' }, { time: '6:31 AM' }, { stops: 1 }])
    assert.equal(F.directOffer(doc, q, { ...choice, ...change }), undefined);
});
const sellerPage = () =>
  makeBooking(
    '<div>Book with Cathay Pacific<span>Airline</span><button aria-label="' +
      airline +
      '">Continue</button></div>',
  );

test('disabled airline offers are ignored until the booking control is enabled', () => {
  const doc = sellerPage();
  const button = element(doc, 'button[aria-label*="Cathay Pacific"]');
  const card = element(doc, 'div:last-child');
  for (const disabled of [button, card]) {
    disabled.setAttribute('aria-disabled', 'true');
    assert.equal(F.directOffer(doc, q, choice), undefined);
    disabled.setAttribute('aria-disabled', 'false');
    assert.equal(F.directOffer(doc, q, choice)?.cash, 694);
  }
});

test('overlapping booking summaries cannot mix an old selection with new airline prices', () => {
  for (const [before, after] of [
    ['Selected flights', 'Selected flights Selected flights'],
    ['JFK–HKG', 'JFK–HKG EWR–HKG'],
    ['One wayEconomy', 'One wayEconomy One wayBusiness Class'],
    ['Nonstop', 'Nonstop 1 stop'],
    ['1 passenger', '1 passenger 2 passengers'],
  ] as const) {
    const doc = sellerPage();
    const summary = element(doc, 'p');
    summary.textContent = summary.innerText.replace(before, after);
    assert.equal(F.directOffer(doc, q, choice), undefined, after);
  }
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
  assert.equal(F.directOffer(booking, premium, choice)?.cash, 1743);
  element(booking, 'div:last-child').remove();
  assert.equal(F.directOffer(booking, premium, choice), undefined);
});
test('JFK–LHR uses the Virgin Atlantic Premium price, excluding Economy and the agency headline', () => {
  const query: Query = { from: 'JFK', to: 'LHR', date: '2027-05-11', cabin: 'premium', stops: 0 };
  const selected = { carrier: 'Virgin Atlantic', time: '8:05 AM', stops: 0 };
  const html = `
    <p>One wayPremium Economy 1 passenger $899 Lowest total price Selected flights Track prices Tue, May 11 8:05 AM – 8:10 PM Virgin AtlanticAir France, Delta, KLM 7 hr 5 min JFK–LHR Nonstop Book with points</p>
    <div>Book with Virgin Atlantic<span>Airline</span>
      <section>Not included: Premium economy<button aria-label="Continue to book with Virgin Atlantic, Economy Delight Flex for 680 US dollars">Continue anyway</button></section>
      <section>Cheapest option matching your search<button aria-label="Continue to book with Virgin Atlantic, Premium for 915 US dollars">Continue</button></section>
      <section><button aria-label="Continue to book with Virgin Atlantic, Premium Flex for 1155 US dollars">Continue</button></section>
    </div>
    <div>Book with BudgetAir<button aria-label="Continue to book with BudgetAir for 899 US dollars">Continue</button></div>`;
  const read = (source: string, carrier = selected.carrier) =>
    F.directOffer(page(source), query, { ...selected, carrier });
  assert.deepEqual(read(html), {
    seller: 'Virgin Atlantic',
    fare: 'Premium',
    cash: 915,
    stops: 0,
    time: '8:05 AM',
  });
  assert.equal(
    read(html.replace('915 US dollars">Continue', '915 US dollars">Continue anyway'))?.cash,
    1155,
  );
  assert.equal(read(html.replaceAll('Virgin Atlantic', 'Example Air'), 'Example Air'), undefined);
  assert.equal(
    read(html.replace('Virgin Atlantic<span>Airline', 'Virgin Atlantic<span>Travel agency')),
    undefined,
  );
  assert.equal(read(html.replace('One wayPremium Economy', 'One wayEconomy')), undefined);
  assert.equal(read(html.replace('JFK–LHR', 'JFK–LGW')), undefined);
});

test('JFK–LHR confirms Icelandair Saga Premium as Business on the booking page', () => {
  const query: Query = { from: 'JFK', to: 'LHR', date: '2027-05-11', cabin: 'business', stops: 1 };
  const html = `
    <p>One wayBusiness Class 1 passenger $1,235 Lowest total price Selected flights Track prices Tue, May 11 8:30 PM – 11:55 AM+1 Icelandair JFK–LHR 1 stop 1 hr 20 min KEF Book with points</p>
    <div>Book with Icelandair<span>Airline</span>
      <section>Not included: Business<button aria-label="Continue to book with Icelandair, Economy Flex for 531 US dollars">Continue anyway</button></section>
      <section>Cheapest option matching your search<button aria-label="Continue to book with Icelandair, Saga Premium for 1356 US dollars">Continue</button></section>
      <section><button aria-label="Continue to book with Icelandair, Saga Premium Flex for 1561 US dollars">Continue</button></section>
    </div>
    <div>Book with BudgetAir<button aria-label="Continue to book with BudgetAir for 1235 US dollars">Continue</button></div>`;
  const trip = { carrier: 'Icelandair', time: '8:30 PM', stops: 1 };
  assert.equal(F.directOffer(page(html), query, trip)?.cash, 1356);
  assert.equal(F.directOffer(page(html), query, trip)?.fare, 'Saga Premium');
  assert.equal(
    F.directOffer(
      page(html.replace('1356 US dollars">Continue', '1356 US dollars">Continue anyway')),
      query,
      trip,
    )?.cash,
    1561,
  );
  assert.equal(
    F.directOffer(page(html.replaceAll('Icelandair', 'Example Air')), query, {
      ...trip,
      carrier: 'Example Air',
    }),
    undefined,
  );
  assert.equal(
    F.directOffer(
      page(html.replace('Business Class', 'Premium Economy')),
      { ...query, cabin: 'premium' },
      trip,
    ),
    undefined,
  );
});

test('one-stop limit accepts a qualifying nonstop airline offer and excludes downgrades and agencies', () => {
  const query: Query = { from: 'EWR', to: 'NRT', date: '2026-12-31', cabin: 'business', stops: 1 };
  const itinerary = { carrier: 'United', time: '10:55 AM', stops: 0 };
  const booking = page(
    '<p>One wayBusiness Class 1 passenger $3,289 Lowest total price Selected flights Track prices Thu, Dec 31 10:55 AM – 3:15 PM+1 UnitedANA 14 hr 20 min EWR–NRT Nonstop Booking options</p>' +
      '<div>Book with UnitedAirline<button aria-label="Continue to book with United, Premium Economy for 1968 US dollars">Continue</button>' +
      '<button aria-label="Continue to book with United, Business for 3565 US dollars">Continue</button></div>' +
      '<div>Book with FlightHubTravel agency<button aria-label="Continue to book with FlightHub for 3289 US dollars">Continue</button></div>',
  );
  assert.equal(F.directOffer(booking, query, itinerary)?.cash, 3565);
});

const regional: Query = { from: 'LGA', to: 'CAE', date: '2027-01-07', cabin: 'economy', stops: 0 };
const american = { carrier: 'American', time: '12:29 PM', stops: 0 };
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
  const choice = american;
  const booking = domesticPage(
    'Economy (include Basic)',
    '',
    airlineCard('Republic Airways', 'Economy', 187) +
      airlineCard('American', 'Main Cabin', 379) +
      airlineCard('American', 'First', 460),
  );
  assert.equal(F.directOffer(booking, regional, choice)?.cash, 379);
  element(booking, 'button[aria-label*="Main Cabin"]').remove();
  assert.equal(F.directOffer(booking, regional, choice), undefined);
  assert.equal(PointLens.cpp(379, 25.6, 4500).toFixed(2), '7.85');
});

test('equal airline prices keep the first eligible fare in display order', () => {
  const booking = domesticPage(
    'Economy',
    '',
    airlineCard('American', 'Main Cabin', 379) + airlineCard('American', 'Basic Economy', 379),
  );
  assert.equal(F.directOffer(booking, regional, american)?.fare, 'Main Cabin');
});

test('a single unnamed seller cannot confirm a First Class fare under Business', () => {
  const req: Query = { ...regional, cabin: 'business' };
  const chosen = american;
  const seller = airlineCard('American', '', 460);
  const first = domesticPage('Business Class', 'First Class', seller);
  assert.equal(F.directOffer(first, req, chosen), undefined);
  assert.equal(F.directOffer(domesticPage('Business Class', '', seller), req, chosen), undefined);
  assert.equal(
    F.directOffer(
      domesticPage('Business Class', 'First Class', airlineCard('American', 'Main Cabin', 379)),
      req,
      chosen,
    ),
    undefined,
  );
  assert.equal(
    F.directOffer(
      domesticPage(
        'Business Class',
        'First Class',
        airlineCard('American', 'Premium Economy', 379),
      ),
      req,
      chosen,
    ),
    undefined,
  );
  assert.equal(
    F.directOffer(
      domesticPage('Business Class', 'First Class', airlineCard('Delta', '', 460)),
      req,
      chosen,
    ),
    undefined,
  );
});
test('a named first class offer and selected nonstop flight can corroborate Business without a search label', () => {
  const req: Query = { ...regional, cabin: 'business' };
  const selected = american;
  const seller = airlineCard('American', 'First', 460);
  const quote = (marker: string) =>
    F.directOffer(domesticPage('Business Class', marker, seller), req, selected);
  assert.equal(quote('First Class')?.cash, 460);
  for (const marker of [
    '',
    'Economy First Class',
    'Premium First Class',
    'Mixed cabin First Class',
  ])
    assert.equal(quote(marker), undefined);
  const connecting = domesticPage('Business Class', 'First Class', seller);
  const summary = element(connecting, 'p');
  summary.textContent = summary.innerText.replace('Nonstop', '1 stop');
  assert.equal(
    F.directOffer(connecting, { ...req, stops: 1 }, { ...selected, stops: 1 }),
    undefined,
  );
});

test('premium brands never stand in for an economy price', () => {
  for (const [carrier, fare] of [
    ['Icelandair', 'Saga Premium'],
    ['Virgin Atlantic', 'Premium'],
    ['Virgin Atlantic', 'Premium Flex'],
    ['United', 'United Premium Plus'],
    ['United', 'United Polaris'],
    ['JetBlue', 'Mint'],
    ['American', 'Flagship'],
    ['Delta', 'Delta One Basic'],
    ['Aeromexico', 'Premier Basica'],
  ] as const) {
    const booking = domesticPage(
      'Economy',
      '',
      airlineCard(carrier, fare, 670) + airlineCard(carrier, 'Standard', 710),
    );
    const summary = element(booking, 'p');
    summary.textContent = summary.innerText.replaceAll('American', carrier);
    assert.equal(F.directOffer(booking, regional, { ...american, carrier })?.cash, 710, fare);
  }
});

test('one-stop pricing matches Air Canada instead of Jazz and excludes a cheaper agency', () => {
  const req: Query = { from: 'EWR', to: 'NRT', date: '2026-12-31', cabin: 'economy', stops: 1 };
  const booking = page(
    '<p>One wayEconomy 1 passenger $1,048 Lowest total price Selected flights Track prices Thu, Dec 31 8:00 AM – 4:30 PM+1 Air CanadaUnited, ANAOperated by Air Canada Express - Jazz 18 hr 30 min EWR–NRT 1 stop 2 hr 52 min YYZ Booking options</p>' +
      airlineCard('Air Canada', 'Flex', 1165) +
      airlineCard('Air Canada', 'Standard', 1071) +
      '<div>Book with CheapOairTravel agency<button aria-label="Continue to book with CheapOair for 1048 US dollars">Continue</button></div>',
  );
  const chosen = { carrier: 'Air Canada', time: '8:00 AM', stops: 1 };
  assert.equal(F.directOffer(booking, req, chosen)?.cash, 1071);
  element(booking, 'button[aria-label*="Standard"]').remove();
  assert.equal(F.directOffer(booking, req, chosen)?.cash, 1165);
  assert.equal(PointLens.fee('+ $80.90 CAD'), null);
  assert.equal(PointLens.cpp(1052, null, 55000).toFixed(2), '1.91');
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

const mexico: Query = { from: 'ORD', to: 'MEX', date: '2027-02-13', cabin: 'business', stops: 1 };
const matchingFare = 'Cheapest option matching your search';
const deltaMexico = `
  <p>One wayBusiness Class 1 passenger $385 Lowest total price Selected flights Track prices Sat, Feb 13 5:46 PM – 11:15 AM+1 Delta 17 hr 29 min ORD–MEX 1 stop 11 hr 37 min ATL First Class + Business Class</p>
  <p>Book with points Flight details Economy Premium Business First Booking Options</p>
  <div>Book with DeltaAirline
    <div>Delta Comfort Extra $345 Not included: Business<button aria-label="Continue to book with Delta, Delta Comfort Extra for 345 US dollars">Continue anyway</button></div>
    <div>Delta First Classic $385<div>${matchingFare}<div><button aria-label="Continue to book with Delta, Delta First Classic for 385 US dollars">Continue</button></div></div></div>
    <div>Delta First Extra $530<button aria-label="Continue to book with Delta, Delta First Extra for 530 US dollars">Continue</button></div>
  </div>`;

test('ORD–MEX confirms the matching First + Business ticket', () => {
  assert.deepEqual(
    F.directOffer(page(deltaMexico), mexico, { carrier: 'Delta', stops: 1, time: '5:46 PM' }),
    {
      seller: 'Delta',
      fare: 'Delta First Classic · First + Business',
      cash: 385,
      time: '5:46 PM',
      stops: 1,
    },
  );
});

test('a connecting First offer requires both cabin names and a match on that exact fare', () => {
  const selected = { carrier: 'Delta', time: '5:46 PM', stops: 1 };
  const read = (html: string) => F.directOffer(page(html), mexico, selected);
  const cabins = 'First Class + Business Class';
  assert.equal(read(deltaMexico.replace(cabins, 'Business Class + First Class'))?.cash, 385);
  for (const wrong of [
    'First Class',
    'Business Class',
    'Economy + Business Class',
    'Premium Economy + ' + cabins,
    'Mixed cabin ' + cabins,
  ]) {
    assert.equal(read(deltaMexico.replace(cabins, wrong)), undefined, wrong);
  }
  for (const invalid of [
    deltaMexico.replace(matchingFare, ''),
    deltaMexico.replace(matchingFare, 'Not included: Business'),
    deltaMexico.replace(matchingFare, '').replace('Delta Comfort Extra $345', matchingFare),
    deltaMexico.replace('385 US dollars">Continue', '385 US dollars">Continue anyway'),
    deltaMexico.replace('DeltaAirline', 'DeltaTravel agency'),
    deltaMexico.replace('ORD–MEX', 'MDW–MEX'),
  ])
    assert.equal(read(invalid), undefined);
});

test('a named Business fare cannot override an explicit lower cabin on a connection', () => {
  const selected = { carrier: 'Delta', time: '5:46 PM', stops: 1 };
  const booking = deltaMexico.replaceAll('Delta First Classic', 'Delta One Classic');
  const cabins = 'First Class + Business Class';
  assert.equal(
    F.directOffer(page(booking.replace(cabins, 'Business Class')), mexico, selected)?.cash,
    385,
  );
  for (const mixed of [
    'Economy + Business Class',
    'Business Class + Premium Economy',
    'Premium Economy + ' + cabins,
  ]) {
    assert.equal(
      F.directOffer(page(booking.replace(cabins, mixed)), mexico, selected),
      undefined,
      mixed,
    );
  }
});

test('ORD–MEX prices Aeromexico Premier using the airline card', () => {
  const query = { ...mexico, stops: 0 };
  const doc = page(
    '<p>One wayBusiness Class 1 passenger $292 Lowest total price Selected flights Track prices Sat, Feb 13 3:35 PM – 8:15 PM AeromexicoDelta 4 hr 40 min ORD–MEX Nonstop</p>' +
      '<p>Book with points Flight details Economy Premium Business First Booking Options AM 687 Direct 27k Booking options</p>' +
      '<div>Book with AeromexicoAirline' +
      '<button aria-label="Continue to book with Aeromexico, Premier Basica for 399 US dollars">Continue</button>' +
      '<button aria-label="Continue to book with Aeromexico, Premier Clasica for 484 US dollars">Continue</button>' +
      '<button aria-label="Continue to book with Aeromexico, Premier Flex for 639 US dollars">Continue</button></div>' +
      '<div>Book with eDreams<button aria-label="Continue to book with eDreams for 292 US dollars">Continue</button></div>',
  );
  const chosen = { carrier: 'Aeromexico', time: '3:35 PM', stops: 0 };
  assert.deepEqual(F.directOffer(doc, query, chosen), {
    seller: 'Aeromexico',
    fare: 'Premier Basica',
    cash: 399,
    time: '3:35 PM',
    stops: 0,
  });
  for (const price of [399, 484, 639]) {
    assert.equal(F.directOffer(doc, { ...query, stops: 1 }, chosen)?.cash, price);
    element(doc, `button[aria-label*="${price} US dollars"]`).remove();
  }
  assert.equal(F.directOffer(doc, query, chosen), undefined);
});

test('Premier is not a general business cabin label', () => {
  const request: Query = { ...regional, cabin: 'business' };
  const chosen = american;
  for (const [carrier, fare] of [
    ['American', 'Premier Flex'],
    ['Aeromexico', 'Premier Access'],
  ] as const) {
    const booking = domesticPage('Business Class', '', airlineCard(carrier, fare, 380));
    assert.equal(F.directOffer(booking, request, { ...chosen, carrier }), undefined);
  }
});

test('international fare brands match only the selling airline and the requested cabin', () => {
  for (const [airline, fare, cabin] of [
    ['Virgin Atlantic', 'Upper Class', 'business'],
    ['British Airways', 'Club World', 'business'],
    ['British Airways', 'World Traveller Plus', 'premium'],
    ['Korean Air', 'Prestige Class', 'business'],
    ['United', 'United Polaris', 'business'],
    ['United', 'United Premium Plus', 'premium'],
  ] as const) {
    const to = airline === 'Korean Air' ? 'ICN' : 'LHR';
    const from = airline === 'United' ? 'EWR' : 'JFK';
    const read = (requested: Query['cabin'], carrier: string) =>
      F.directOffer(
        page(
          `<p>One way${PointLens.cabins[requested]} 1 passenger Selected flights Thu, Jan 7 1:40 PM ${carrier} ${from}–${to} Nonstop Booking options</p>` +
            airlineCard(carrier, fare, 2100),
        ),
        { ...q, from, to, cabin: requested },
        { ...choice, carrier },
      );
    assert.equal(read(cabin, airline)?.cash, 2100, fare);
    assert.equal(read(cabin, 'Other Airline'), undefined, fare);
    assert.equal(read('economy', airline), undefined, fare);
    assert.equal(read('economy', 'Other Airline'), undefined, fare);
    assert.equal(read(cabin === 'business' ? 'premium' : 'business', airline), undefined, fare);
  }
});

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
  assert.equal(F.directOffer(doc, seoul, delta)?.cash, 3373);
  element(doc, 'button[aria-label*="3373 US dollars"]').remove();
  assert.equal(F.directOffer(doc, seoul, delta)?.cash, 3823);
  const summary = element(doc, 'p');
  summary.textContent = summary.innerText.replace('Business Class', 'Economy');
  assert.equal(F.directOffer(doc, { ...seoul, cabin: 'economy' }, delta), undefined);
});

test('Shanghai requires the exact single airline offer and full business itinerary before accepting the price', () => {
  const doc = shanghaiBooking();
  assert.equal(F.directOffer(doc, shanghai, connection), undefined);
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
    assert.equal(F.expandedOffer(doc, shanghai, connection, check), undefined);
  }
  trip.textContent = expandedTrip;
  assert.equal(F.expandedOffer(doc, shanghai, connection, check)?.cash, 5314);
  const card = element(doc, 'button[aria-label^="Continue to book with Air Canada"]').parentElement;
  assert.ok(card);
  card.innerHTML = card.innerHTML.replace('5314', '5100').replace('5,314', '5,100');
  setRendered(
    element(card.ownerDocument, 'button[aria-label^="Continue to book with Air Canada"]'),
  );
  assert.equal(F.expandedOffer(doc, shanghai, connection, check), undefined);
});

test('JFK–PVG verifies both Premium Economy legs before using the Singapore Airlines price', () => {
  const query: Query = { from: 'JFK', to: 'PVG', date: '2027-04-21', cabin: 'premium', stops: 1 };
  const selected = { carrier: 'Singapore Airlines', time: '10:15 PM', stops: 1 };
  const html = `
    <p>One wayPremium Economy 1 passenger $1,273 Lowest total price Selected flights Track prices</p>
    <div id="trip">Wed, Apr 21 10:15 PM – 3:05 PM+2 Singapore Airlines 28 hr 50 min JFK–PVG 1 stop 4 hr SIN</div>
    <button id="details" aria-expanded="false" aria-label="Flight details. Departing flight on Wednesday, April 21. Leaves John F. Kennedy International Airport at 10:15 PM on Wednesday, April 21 and arrives at Shanghai Pudong International Airport at 3:05 PM on Friday, April 23."></button>
    <p>Book with points Flight details Economy Premium Business First Booking options</p>
    <div>Book with Singapore Airlines<span>Airline</span> $1,417 <button aria-label="Continue to book with Singapore Airlines airline for 1417 US dollars">Continue</button> View options</div>
    <div>Book with BudgetAir $1,273 <button aria-label="Continue to book with BudgetAir for 1273 US dollars">Continue</button></div>`;
  const doc = page(html);
  assert.equal(F.directOffer(doc, query, selected), undefined);
  assert.equal(
    F.detailsCheck(page(html.replace('id="details" aria-expanded="false"', '')), query, selected),
    undefined,
  );
  assert.equal(
    F.detailsCheck(page(html.replace('JFK–PVG', 'JFK–SHA')), query, selected),
    undefined,
  );
  const check = F.detailsCheck(doc, query, selected);
  assert.ok(check);
  assert.equal(F.expandedOffer(doc, query, selected, check), undefined);
  check.button.setAttribute('aria-expanded', 'true');
  const trip = element(doc, '#trip');
  const details = [
    'Departing flight Wed, Apr 21 10:15 PM John F. Kennedy International Airport (JFK)',
    'Travel time: 18 hr 50 min 5:05 AM+2 Singapore Changi Airport (SIN) Singapore Airlines Premium Economy SQ 23',
    '4 hr layover Singapore (SIN) 9:05 AM Singapore Changi Airport (SIN)',
    'Travel time: 6 hr 3:05 PM Shanghai Pudong International Airport (PVG) Singapore Airlines Premium Economy SQ 830 Change flight',
  ].join(' ');
  for (const invalid of [
    details.replace('Premium Economy', 'Economy'),
    details.replace('Premium Economy SQ 830', 'Economy SQ 830'),
    details.replace('Premium Economy SQ 830', 'SQ 830'),
    details.replace('Premium Economy', 'Business Class'),
    details.replace('Changi Airport (SIN)', 'Changi Airport (HKG)'),
    details.replace('(PVG)', '(SHA)'),
    details.replace('10:15 PM', '10:50 PM'),
  ]) {
    trip.textContent = invalid;
    assert.equal(F.expandedOffer(doc, query, selected, check), undefined, invalid);
  }
  trip.textContent = details;
  const offer = F.expandedOffer(doc, query, selected, check);
  assert.equal(offer?.cash, 1417);
  assert.equal(offer?.seller, 'Singapore Airlines');
  assert.match(offer?.fare ?? '', /^Premium Economy$/i);
  element(doc, 'button[aria-label^="Continue to book with Singapore"]').setAttribute(
    'aria-label',
    'Continue to book with Singapore Airlines airline for 1273 US dollars',
  );
  assert.equal(F.expandedOffer(doc, query, selected, check), undefined);
});

test('nonstop First requires a confirmed First Class leg on an unnamed airline card', () => {
  const query: Query = { ...q, cabin: 'first' };
  const doc = page(`
    <p>One wayFirst Class 1 passenger Selected flights</p>
    <div id="trip">Thu, Jan 7 1:40 PM – 6:55 PM+1 Cathay Pacific JFK–HKG Nonstop</div>
    <button aria-expanded="false" aria-label="Flight details. Departing flight on Thursday, January 7. Leaves John F. Kennedy International Airport at 1:40 PM on Thursday, January 7 and arrives at Hong Kong International Airport at 6:55 PM on Friday, January 8."></button>
    <p>Booking options</p>
    <div>Book with Cathay PacificAirline $9,100 <button aria-label="Continue to book with Cathay Pacific airline for 9100 US dollars">Continue</button></div>`);
  assert.equal(F.directOffer(doc, query, choice), undefined);
  const check = F.detailsCheck(doc, query, choice);
  assert.ok(check);
  check.button.setAttribute('aria-expanded', 'true');
  const trip = element(doc, '#trip');
  const details =
    'Departing flight Thu, Jan 7 1:40 PM John F. Kennedy International Airport (JFK) Travel time: 16 hr 15 min 6:55 PM+1 Hong Kong International Airport (HKG) Cathay Pacific First Class Change flight';
  for (const other of ['Business Class', 'Premium Economy', 'Economy', '']) {
    trip.textContent = details.replace('First Class', other);
    assert.equal(F.expandedOffer(doc, query, choice, check), undefined);
  }
  trip.textContent = details;
  assert.equal(F.expandedOffer(doc, query, choice, check)?.cash, 9100);
});

test('tiny progress indicators do not keep a completed fare in the loading state', () => {
  const doc = sellerPage();
  for (const html of [
    '<div role="progressbar"></div>',
    '<div aria-busy="true"></div>',
    '<p>Loading results</p>',
  ]) {
    doc.body.insertAdjacentHTML('beforeend', html);
    const indicator = element(doc, 'body > :last-child');
    for (const [width, height, expected] of [
      [1, 1, false],
      [180, 1, false],
      [1, 50, false],
      [180, 4, true],
    ] as const) {
      Object.defineProperty(indicator, 'getClientRects', {
        configurable: true,
        value: () => [{ width, height }],
      });
      assert.equal(F.loading(doc), expected);
    }
    indicator.remove();
  }
});

test('only visible verification frames halt passive verification', () => {
  const doc = page('<iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe>');
  const frame = element(doc, 'iframe');
  setRendered(frame, false);
  assert.equal(F.blocked(doc), false);
  setRendered(frame);
  frame.setAttribute('aria-hidden', 'true');
  assert.equal(F.blocked(doc), false);
  frame.removeAttribute('aria-hidden');
  assert.equal(F.blocked(doc), true);
  frame.setAttribute('hidden', '');
  assert.equal(F.blocked(doc), false);
});
test('JFK–CDG nonstop Business picks JetBlue Mint Base over a downgrade and the agency headline', () => {
  const query: Query = { from: 'JFK', to: 'CDG', date: '2027-05-26', cabin: 'business', stops: 0 };
  const selected = { carrier: 'JetBlue', time: '7:21 PM', stops: 0 };
  const cards = `
    <p>One wayBusiness Class 1 passenger $2,658 Lowest total price Selected flights Track prices Wed, May 26 7:21 PM – 9:15 AM+1 JetBlue 7 hr 54 min JFK–CDG Nonstop Book with points</p>
    <div>Book with JetBlue<span>Airline</span>
      <section>Not included: Business<button aria-label="Continue to book with JetBlue, Even More Flex for 1285 US dollars">Continue anyway</button></section>
      <section>Cheapest option matching your search<button aria-label="Continue to book with JetBlue, Mint Base for 2659 US dollars">Continue</button></section>
      <section><button aria-label="Continue to book with JetBlue, Mint for 2809 US dollars">Continue</button></section>
      <section><button aria-label="Continue to book with JetBlue, Mint Flex for 3309 US dollars">Continue</button></section>
    </div>
    <div>Book with EaseMyTrip<button aria-label="Continue to book with EaseMyTrip for 2658 US dollars">Continue</button></div>`;
  const read = (html: string, carrier = 'JetBlue') =>
    F.directOffer(page(html), query, { ...selected, carrier });
  assert.deepEqual(read(cards), {
    seller: 'JetBlue',
    time: '7:21 PM',
    stops: 0,
    fare: 'Mint Base',
    cash: 2659,
  });
  assert.equal(
    read(cards.replace('Cheapest option matching your search', 'Not included: Business'))?.cash,
    2809,
  );
  assert.equal(
    read(cards.replace('Mint Base', 'Mint upgrade').replace(', Mint for', ', Other for'))?.cash,
    3309,
  );
  assert.equal(read(cards.replaceAll('JetBlue', 'Another Air'), 'Another Air'), undefined);
  assert.equal(
    read(cards.replace('JetBlue<span>Airline', 'JetBlue<span>Travel agency')),
    undefined,
  );
  assert.equal(
    F.directOffer(
      page(cards.replace('One wayBusiness Class', 'One wayEconomy')),
      { ...query, cabin: 'economy' },
      selected,
    ),
    undefined,
  );
});

test('a domestic First connection needs the worker proof, the trip cabin and its own marked seller fare', () => {
  const query: Query = { from: 'MSY', to: 'JFK', date: '2027-01-21', cabin: 'business', stops: 1 };
  const trip: Itinerary = { carrier: 'American', time: '6:30 AM', stops: 1, domesticFirst: true };
  const data = `<p>One wayBusiness Class 1 passenger Selected flights Thu, Jan 21 6:30 AM – 12:00 PM American MSY–JFK 1 stop 34 min CLT First Class</p>
  <p>Book with points Flight details Economy Premium Business First Booking Options</p>
  <div>Book with AmericanAirline
    <div>Not included: Business<button aria-label="Continue to book with American, Main Select for 266 US dollars">Continue anyway</button></div>
    <div>${matchingFare}<button aria-label="Continue to book with American, First for 316 US dollars">Continue</button></div>
  </div>`;
  const read = (body: string, choice = trip) => F.directOffer(page(body), query, choice);
  assert.deepEqual(read(data), {
    seller: 'American',
    time: '6:30 AM',
    stops: 1,
    fare: 'Domestic First',
    cash: 316,
  });
  assert.equal(read(data, { carrier: 'American', time: '6:30 AM', stops: 1 }), undefined);
  for (const bad of [
    data.replace(matchingFare, ''),
    data.replace(matchingFare, 'Not included: Business'),
    data.replace('First Class', 'Economy + First Class'),
    data.replace('First Class', 'First Class + Business Class'),
    data.replace('First Class', ''),
    data.replace('First for', 'Business for'),
    data.replace('MSY–JFK', 'MSY–EWR'),
    data.replace('AmericanAirline', 'AmericanTravel agency'),
  ])
    assert.equal(read(bad), undefined);
});
