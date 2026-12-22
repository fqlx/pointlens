// Agency-only pages and unavailable airlines must leave estimates intact.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { directOffer } from '../src/fares.ts';
import type { Query } from '../src/types.ts';

const q: Query = { from: 'JFK', to: 'PVG', date: '2027-01-19', cabin: 'business', stops: 1 };
for (const carrier of [
  'Alaska',
  'Icelandair',
  'Air India',
  'Philippine Airlines',
  'Air Premia',
  'Singapore Airlines',
]) {
  test('agency prices and a missing ' + carrier + ' fare cannot confirm a comparison', () => {
    const options = ['Booking.com', 'Mytrip', 'Trip.com', 'FlightHub', 'Unknown seller', carrier]
      .map(
        (name) =>
          '<div>Book with ' +
          name +
          '<span>Travel agency</span><button aria-label="Continue to book with ' +
          name +
          ', Business for 730 US dollars">Continue</button></div>',
      )
      .join('');
    const { document } = parseHTML(
      '<html><body><p>One way Business 1 passenger Selected flights Tue, Jan 19 1:20 PM ' +
        carrier +
        ' JFK–PVG 1 stop Booking options</p>' +
        options +
        '<div>Book with ' +
        carrier +
        '<span>Airline</span>Price unavailable</div></body></html>',
    );
    for (const el of document.querySelectorAll('*'))
      Object.defineProperty(el, 'getClientRects', { value: () => [{ width: 200, height: 40 }] });
    const choice = { carrier, time: '1:20 PM', stops: 1 };
    assert.equal(directOffer(document, q, choice), undefined);
    // The exact same flight can be confirmed if an actual airline fare arrives.
    document.querySelector('div:last-child')!.innerHTML =
      'Book with ' +
      carrier +
      '<span>Airline</span><button aria-label="Continue to book with ' +
      carrier +
      ', Business for 910 US dollars">Continue</button>';
    for (const el of document.querySelectorAll('div:last-child *'))
      Object.defineProperty(el, 'getClientRects', { value: () => [{ width: 200, height: 40 }] });
    assert.equal(directOffer(document, q, choice)?.cash, 910);
  });
}
