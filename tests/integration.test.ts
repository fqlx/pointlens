// Exercise the shipped scripts together. Only the browser APIs, clock, markup
// and public HTTP response are simulated. No response is fabricated by the worker.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { read, setup, owner, booking, popup, record } from './harness.ts';
import { flight, html, page, route, nycQueries } from './fixtures.ts';
import { searchURL } from '../src/search.ts';

const row = (program: string, points: number, fee: string) =>
  '<tr><td data-col-id="date">Jan 19, 2027</td>' +
  '<td data-col-id="source">' +
  program +
  '</td>' +
  '<td data-col-id="departs"><span data-slot="airport-code-badge">EWR</span></td>' +
  '<td data-col-id="arrives"><span data-slot="airport-code-badge">BKK</span></td>' +
  '<td data-col-id="economy"><button><div data-slot="cabin-price-badge"><span>1 stop</span><span>' +
  points +
  'k</span></div>' +
  '<div data-reka-popper-content-wrapper><div class="simple-tooltip__row"><span>' +
  points +
  ',000 pts</span><span>' +
  fee +
  '</span></div></div></button></td></tr>';
const seller = (cash = 790) =>
  '<p>One way Economy 1 passenger $675 Lowest total price Selected flights Tue, Jan 19 12:25 AM – 8:50 AM+1 Turkish Airlines EWR–BKK 1 stop Booking options</p>' +
  '<div>Book with AgencyTravel agency<button aria-label="Continue to book with Agency for 675 US dollars">Continue</button></div>' +
  '<div>Book with Turkish Airlines<span>Airline</span><button id="direct" aria-label="Continue to book with Turkish Airlines, Ecofly for ' +
  cash +
  ' US dollars">Continue</button></div>';

async function endToEnd(
  t: TestContext,
  other = 'EWR',
  markup?: string,
  deliveryDelay = 0,
  sortedByPremium = false,
  innerHeight = 800,
) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: Date.now() });
  // Simulate an upgrade from a copy where every legacy switch was off.
  const s = setup(
    undefined,
    {},
    { preferences: { automatic: false, background: false, verify: false } },
  );
  const advance = async (ms: number) => {
    await settle();
    while (ms > 0) {
      const step = Math.min(50, ms);
      // The renderer and MV3 worker see the same wall clock. Advance
      // both before a timer can post its next lookup to the worker.
      s.state.now += step;
      t.mock.timers.tick(step);
      await s.advance();
      ms -= step;
    }
  };
  const { window, document } = parseHTML(
    '<html><body><table>' +
      (sortedByPremium
        ? '<thead><tr><th data-col-id="premium" aria-sort="ascending">Premium</th></tr></thead>'
        : '') +
      '<tbody>' +
      (markup ??
        row('Example', 50, '+ $30 USD') + row('Other', 40, '$100 CAD').replace('EWR', other)) +
      '</tbody></table></body></html>',
  );
  document.hasFocus = () => s.state.active;
  const box = {
    x: 40,
    y: 60,
    top: 60,
    left: 40,
    bottom: 94,
    right: 175,
    width: 135,
    height: 34,
    toJSON: () => ({}),
  };
  const rows = [...document.querySelectorAll('tr')];
  for (const el of document.querySelectorAll('*')) {
    const offset = Math.max(0, rows.indexOf(el.closest('tr')!)) * 40;
    el.getBoundingClientRect = () => ({
      ...box,
      top: box.top + offset,
      bottom: box.bottom + offset,
      y: box.y + offset,
    });
  }
  const rates = () => [...document.querySelectorAll('.pl-rate')].map((el) => el.textContent);
  const chip = () => document.querySelector<HTMLElement>('.pl-rate')!;
  let lookups = 0;
  let nativeClicks = 0;
  document.querySelector('button')!.addEventListener('click', () => nativeClicks++);
  type Listener = (message: unknown, sender: { id: string }) => void;
  let notify: Listener = () => assert.fail('no confirmation listener');
  let change: (event: unknown, area: string) => void = () => assert.fail('no clear listener');
  const chrome = {
    storage: {
      local: {
        async get() {
          return { ...s.local };
        },
      },
      onChanged: {
        addListener(fn: typeof change) {
          change = fn;
        },
      },
    },
    runtime: {
      id: 'ext',
      onMessage: {
        addListener(fn: Listener) {
          notify = fn;
        },
      },
      sendMessage: async (m: unknown) => {
        if (record(m).type === 'lookup') lookups++;
        const result = await s.call(m, owner);
        if (deliveryDelay && record(m).type === 'lookup' && record(result).offer)
          await new Promise<void>((resolve) => setTimeout(resolve, deliveryDelay));
        return result;
      },
    },
  };
  const hide = (hidden: boolean) => {
    s.state.active = !hidden;
    Object.assign(document, { hidden });
    document.dispatchEvent(new window.Event('visibilitychange'));
  };
  const click = async (trusted = true, keyboard = false) => {
    const event = new window.Event(keyboard ? 'keydown' : 'click', {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, 'isTrusted', { value: trusted });
    if (keyboard) Object.assign(event, { key: 'Enter', shiftKey: true });
    (keyboard ? chip().closest('button')! : chip()).dispatchEvent(event);
    await advance(50);
    assert.equal(nativeClicks, 0, 'comparison should never activate the underlying award');
  };
  const listener = async (body: string) => {
    const url = s.created.at(-1)!.url;
    const location = { href: url };
    const view = parseHTML('<html><body>' + body + '</body></html>');
    for (const el of view.document.querySelectorAll('*'))
      Object.defineProperty(el, 'getClientRects', { value: () => [box] });
    const messages: unknown[] = [];
    let clicks = 0;
    view.document.body.addEventListener('click', () => clicks++);
    runInNewContext(read('flights.js'), {
      window: view.window,
      document: view.document,
      location,
      Date,
      setTimeout,
      clearTimeout,
      chrome: {
        runtime: {
          id: 'ext',
          sendMessage: (m: unknown) => {
            messages.push(structuredClone(m));
            return s.call(m, booking(url));
          },
        },
      },
    });
    await advance(50);
    return { location, document: view.document, messages, clicks: () => clicks };
  };
  runInNewContext(read('content.js'), {
    chrome,
    window,
    document,
    console,
    AbortController,
    Date,
    URL,
    innerHeight,
    innerWidth: 1200,
    MutationObserver: window.MutationObserver,
    setTimeout,
    clearTimeout,
    setInterval,
  });
  await advance(400);
  return {
    s,
    advance,
    lookupCount: () => lookups,
    rates,
    chip,
    click,
    document,
    hide,
    listener,
    clearPrices: async () => {
      assert.deepEqual(await s.call({ type: 'clear' }, popup), { ok: true });
      change({ cleared: { newValue: s.local.cleared } }, 'local');
    },
    sendUpdates: () => {
      for (const item of s.notices) notify(record(item).message, { id: 'ext' });
    },
  };
}

test('full journey updates shared awards with individual fees after a stable, airline-only offer', async (t) => {
  const { s, advance, rates, chip, click, hide, listener, sendUpdates } = await endToEnd(t);
  assert.equal(s.requests.length, 1);
  hide(true);
  s.requests[0]!.resolve(page());
  await advance(500);
  assert.deepEqual(rates(), ['≈1.40¢/pt', '≈1.82¢/pt*']);
  assert.match(chip().getAttribute('aria-label')!, /Estimate.*after \$30/);
  assert.equal(s.created.length, 0);
  hide(false);
  await click(false);
  assert.equal(s.created.length, 0, 'synthetic clicks are ignored');
  await click();
  assert.equal(s.created.length, 1);
  assert.equal(s.created[0]?.active, true);
  hide(true);
  const view = await listener(seller(735));
  await advance(450);
  view.document
    .getElementById('direct')!
    .setAttribute(
      'aria-label',
      'Continue to book with Turkish Airlines, Ecofly for 790 US dollars',
    );
  await advance(600);
  assert.equal(s.notices.length, 0);
  await advance(1000);
  assert.equal(s.notices.length, 1);
  assert.equal(view.clicks(), 0);
  sendUpdates();
  await advance(300);
  assert.deepEqual(rates(), ['1.52¢/pt', '1.98¢/pt*']);
  assert.match(chip().getAttribute('aria-label')!, /Airline price confirmed/);
  assert.equal(s.requests.length, 1);
  assert.equal(s.created.length, 1);
});

test('an upgrade with all former switches off still supports Shift+Enter and a passive airline check', async (t) => {
  const { s, advance, rates, click, hide, listener, sendUpdates } = await endToEnd(t);
  hide(true);
  s.requests[0]!.resolve(page());
  await advance(500);
  assert.deepEqual(rates(), ['≈1.40¢/pt', '≈1.82¢/pt*']);
  assert.equal(s.created.length, 0);
  hide(false);
  await click(true, true);
  const view = await listener(seller());
  await advance(2000);
  sendUpdates();
  await advance(500);
  assert.equal(s.created.length, 1);
  assert.equal(view.clicks(), 0);
  assert.deepEqual(rates(), ['1.52¢/pt', '1.98¢/pt*']);
});

for (const issue of [
  'agency',
  'loading',
  'navigation',
  'challenge',
  'wrong cabin',
  'different airport',
  'different carrier',
  'disabled',
]) {
  test('passive reader leaves estimate intact for ' + issue, async (t) => {
    const { s, advance, rates, click, listener } = await endToEnd(t);
    s.requests[0]!.resolve(page());
    await advance(200);
    await click();
    const body =
      issue === 'agency'
        ? seller().split('<div>Book with Turkish')[0]!
        : issue === 'challenge'
          ? seller() + '<p>Verify you are human</p>'
          : issue === 'wrong cabin'
            ? seller().replace('way Economy', 'way Business')
            : issue === 'different airport'
              ? seller().replace('EWR–BKK', 'JFK–BKK')
              : issue === 'different carrier'
                ? seller().replaceAll('Turkish Airlines', 'Another Airline')
                : issue === 'disabled'
                  ? seller().replace('id="direct"', 'id="direct" aria-disabled="true"')
                  : issue === 'loading'
                    ? seller() + '<div role="progressbar"></div>'
                    : seller();
    const view = await listener(body);
    if (issue === 'navigation') view.location.href += '&changed=1';
    await advance(31000);
    assert.equal(view.clicks(), 0);
    assert.equal(s.notices.length, 0);
    assert.deepEqual(view.messages, [{ type: 'identify' }]);
    assert.deepEqual(rates(), ['≈1.40¢/pt', '≈1.82¢/pt*']);
  });
}

const second = { ...route, from: 'JFK' };
test('two visible airports load together after switching tabs, with distinct prices and award fees', async (t) => {
  const { s, advance, rates, hide } = await endToEnd(t, 'JFK');
  assert.equal(s.requests.length, 1);
  assert.equal(s.requests[0]!.url, searchURL(route, [second]));
  hide(true);
  s.requests[0]!.resolve(page(html([flight(route, 730).row, flight(second, 500).row])));
  await advance(150);
  assert.deepEqual(rates(), ['≈1.40¢/pt', '≈1.25¢/pt*']);
  hide(false);
  await advance(20_000);
  assert.equal(s.requests.length, 1);
  assert.equal(s.created.length, 0);
});

for (const missing of ['first', 'second']) {
  test(
    'a grouped result missing the ' +
      missing +
      ' airport keeps the other price during the individual check',
    async (t) => {
      const { s, advance, rates } = await endToEnd(t, 'JFK');
      const absent = missing === 'first' ? route : second;
      const present = missing === 'first' ? second : route;
      assert.equal(s.requests[0]!.url, searchURL(route, [second]));
      s.requests[0]!.resolve(page(html([flight(present, 600).row])));
      await advance(1000);
      assert.deepEqual(rates(), missing === 'first' ? ['…', '≈1.50¢/pt*'] : ['≈1.14¢/pt', '…']);
      await advance(9300);
      assert.equal(s.requests.length, 2);
      assert.equal(s.requests[1]!.url, searchURL(absent));
      s.requests[1]!.resolve(page(html([flight(absent, 600).row])));
      await advance(400);
      assert.deepEqual(rates(), ['≈1.14¢/pt', '≈1.50¢/pt*']);
      assert.equal(s.created.length, 0);
    },
  );
}

test('a grouped provider challenge gives one dismissible notice then resumes once', async (t) => {
  const { s, advance, document, rates } = await endToEnd(t, 'JFK');
  s.requests[0]!.resolve(page('<h1>Verify you are human</h1>'));
  await advance(1000);
  assert.equal(document.querySelectorAll('.pl-notice').length, 1);
  assert.match(document.querySelector('.pl-notice')!.textContent!, /verification.*resume/);
  assert.deepEqual(rates(), ['', '']);
  document.querySelector<HTMLButtonElement>('.pl-notice button')!.click();
  await advance(898950);
  assert.equal(document.querySelectorAll('.pl-notice').length, 0);
  assert.equal(s.requests.length, 1);
  await advance(500);
  assert.equal(s.requests.length, 2);
  s.requests[1]!.resolve(page(html([flight(route, 730).row, flight(second, 500).row])));
  await advance(300);
  assert.deepEqual(rates(), ['≈1.40¢/pt', '≈1.25¢/pt*']);
});

function awardK(cabin: string, upgrade: boolean) {
  if (cabin === 'economy') return 50;
  if (cabin === 'premium') return upgrade ? 55 : 85;
  return 120;
}
function nycTable(upgrade: boolean) {
  let start = 0;
  return [3, 3, 2, 2, 2, 3, 3, 1, 1, 1]
    .map((length, idx) => {
      const group = nycQueries.slice(start, start + length);
      start += length;
      const first = group[0]!;
      const template = row('Award ' + idx, 50, '+ $30 USD')
        .replace('EWR', first.from)
        .replace('Jan 19', 'Jan ' + first.date.slice(-2));
      const cabinStart = template.indexOf('<td data-col-id="economy"');
      const cells = group.map((q) =>
        template
          .slice(cabinStart, -5)
          .replace('50k', awardK(q.cabin, upgrade) + 'k')
          .replace('50,000', awardK(q.cabin, upgrade) + ',000')
          .replace('economy', q.cabin)
          .replace('1 stop', q.stops === 1 ? '1 stop' : '2 stops'),
      );
      return template.slice(0, cabinStart) + cells.join('') + '</tr>';
    })
    .join('');
}
for (const upgrade of [false, true])
  test(
    'the 21-award NYC table finishes in the background in nine calls and survives a warm redraw, upgrade priority ' +
      upgrade,
    async (t) => {
      const markup = nycTable(upgrade);
      // At 140px only the top two rows are visible. The other eight must
      // share searches and finish without a scroll, even in the background.
      const { s, advance, rates, hide, document, lookupCount } = await endToEnd(
        t,
        'EWR',
        markup,
        0,
        false,
        upgrade ? 800 : 140,
      );
      assert.equal(rates().length, 21);
      hide(true);
      const pages = new Map<string, typeof nycQueries>();
      for (const q of nycQueries) {
        const same = nycQueries.filter((r) => r.cabin === q.cabin && r.date === q.date);
        const widest = [...new Set(same.map((r) => r.from))].map(
          (from) => same.filter((r) => r.from === from).sort((a, b) => b.stops - a.stops)[0]!,
        );
        if (!widest.some((r) => q.from === r.from && q.stops === r.stops)) continue;
        const other = widest.filter((r) => r.from !== q.from);
        pages.set(searchURL(q, other), [q, ...other]);
      }
      const time = s.state.now - 400;
      const arrivals: number[][] = [];
      for (let i = 0; i < 9; i++) {
        while (!s.requests[i] && s.state.now - time < 90_000) await advance(100);
        const request = s.requests[i];
        assert.ok(request, 'expected request ' + (i + 1));
        const group = pages.get(request.url);
        assert.ok(
          group,
          'request should cover all eligible airports in exactly one date and cabin',
        );
        const body = html(group.map((r) => flight(r, r.from === 'JFK' ? 530 : 730, 1).row));
        await advance(500);
        request.resolve(page(body));
        await advance(100);
        arrivals.push([s.state.now - time, rates().filter((r) => r?.includes('¢')).length]);
        if (i === 2)
          assert.ok(rates()[1]?.includes('¢'), 'Premium should appear in the first three searches');
        if (i === 3) {
          for (const cabin of ['economy', 'premium', 'business']) {
            assert.ok(
              nycQueries.some((r, j) => r.cabin === cabin && rates()[j]?.includes('¢')),
              cabin + ' should be represented in the first four searches',
            );
          }
        }
      }
      t.diagnostic('Time (ms) and priced rows ' + JSON.stringify(arrivals));
      const expected = nycQueries.map(
        (q) => '≈' + ((q.from === 'JFK' ? 50 : 70) / awardK(q.cabin, upgrade)).toFixed(2) + '¢/pt',
      );
      assert.deepEqual(rates(), expected);
      const halfway = arrivals.find((entry) => entry[1]! >= 11);
      assert.ok(halfway && halfway[0]! <= 7500);
      assert.ok(s.state.now - time < 7_000);
      assert.equal(s.requests.length, 9);
      assert.equal(lookupCount(), 9, 'a fast page should not poll the worker between responses');
      hide(false);
      document.querySelector('tbody')!.innerHTML = markup;
      await advance(350);
      assert.deepEqual(rates(), expected);
      assert.equal(s.requests.length, 9);
      assert.equal(s.created.length, 0);
    },
  );

test('a saved group recovers all prices before a delayed worker reply, and clearing cannot resurrect it', async (t) => {
  const { s, advance, rates, hide, clearPrices } = await endToEnd(t, 'JFK', undefined, 26000);
  hide(true);
  s.requests[0]!.resolve(page(html([flight(route, 730).row, flight(second, 500).row])));
  await advance(17_500);
  assert.deepEqual(rates(), ['≈1.40¢/pt', '≈1.25¢/pt*']);
  assert.equal(s.requests.length, 1);
  await clearPrices();
  await advance(12_000);
  assert.deepEqual(rates(), ['…', '…']);
  assert.equal(s.requests.length, 1);
  assert.equal(Object.keys(s.session).filter((k) => k.startsWith('price:')).length, 0);
});

test('updates outside the completed table do not trigger layout work or new lookups', async (t) => {
  const { s, advance, document, rates } = await endToEnd(t);
  s.requests[0]!.resolve(page());
  await advance(800);
  assert.deepEqual(rates(), ['≈1.40¢/pt', '≈1.82¢/pt*']);
  const badge = document.querySelector<HTMLElement>('[data-slot="cabin-price-badge"]')!;
  const measures = t.mock.method(badge, 'getBoundingClientRect');
  const counter = document.createElement('span');
  document.body.append(counter);
  for (let i = 0; i < 8; i++) {
    counter.textContent = String(i);
    await advance(200);
  }
  assert.equal(measures.mock.callCount(), 0);
  assert.equal(s.requests.length, 1);
});

test('an incomplete page retries automatically after switching tabs and fills both programs', async (t) => {
  const { s, advance, rates, chip, hide } = await endToEnd(t);
  s.requests[0]!.resolve(page('<html><body>Loading</body></html>'));
  await advance(500);
  assert.deepEqual(rates(), ['…', '…']);
  assert.match(chip().getAttribute('aria-label')!, /Trying again automatically.*incomplete/i);
  hide(true);
  await advance(650);
  assert.equal(s.requests.length, 1);
  await advance(350);
  assert.equal(s.requests.length, 2);
  assert.equal(s.requests[0]!.url, s.requests[1]!.url);
  s.requests[1]!.resolve(page());
  await advance(500);
  assert.deepEqual(rates(), ['≈1.40¢/pt', '≈1.82¢/pt*']);
  await advance(30000);
  assert.equal(s.requests.length, 2);
  assert.equal(s.created.length, 0);
});

test('incomplete fare pages have a shared three-attempt budget and leave a working Retry button', async (t) => {
  const { s, advance, rates, click } = await endToEnd(t);
  for (let i = 0; i < 3; i++) {
    assert.equal(s.requests.length, i + 1);
    s.requests[i]!.resolve(page('incomplete'));
    await advance(11500);
  }
  assert.deepEqual(rates(), ['Retry', 'Retry']);
  await advance(90000);
  assert.equal(s.requests.length, 3);
  await click();
  assert.equal(s.requests.length, 4);
  s.requests[3]!.resolve(page());
  await advance(200);
  assert.deepEqual(rates(), ['≈1.40¢/pt', '≈1.82¢/pt*']);
  assert.equal(s.created.length, 0);
});

test('a shared retry can recover both airports without making individual requests', async (t) => {
  const { s, advance, rates, hide } = await endToEnd(t, 'JFK');
  hide(true);
  s.requests[0]!.resolve(page('<html>Loading</html>'));
  await advance(1_500);
  assert.equal(s.requests.length, 2);
  assert.equal(s.requests[1]!.url, searchURL(route, [second]));
  s.requests[1]!.resolve(page(html([flight(route, 730).row, flight(second, 500).row])));
  await advance(30_000);
  assert.deepEqual(rates(), ['≈1.40¢/pt', '≈1.25¢/pt*']);
  assert.equal(s.requests.length, 2);
  assert.equal(s.created.length, 0);
});

test('an incomplete grouped request counts once per airport and ends with individual checks', async (t) => {
  const { s, advance, rates } = await endToEnd(t, 'JFK');
  for (let i = 0; i < 4; i++) {
    for (let ms = 0; !s.requests[i] && ms < 12_000; ms += 100) await advance(100);
    assert.equal(s.requests.length, i + 1);
    if (i < 2) assert.equal(s.requests[i]!.url, searchURL(route, [second]));
    s.requests[i]!.resolve(page('incomplete'));
  }
  await advance(60000);
  assert.deepEqual(rates(), ['Retry', 'Retry']);
  assert.equal(s.requests.length, 4);
  for (const q of [route, second])
    assert.equal(s.requests.filter((request) => request.url === searchURL(q)).length, 1);
});

test('a verification response during recovery stops all fare retries', async (t) => {
  const { s, advance, rates, document } = await endToEnd(t);
  s.requests[0]!.resolve(page('incomplete'));
  await advance(10500);
  s.requests[1]!.resolve(new Response(null, { status: 429, headers: { 'retry-after': '1800' } }));
  await advance(65000);
  assert.equal(s.requests.length, 2);
  assert.equal(document.querySelectorAll('.pl-notice').length, 1);
  assert.deepEqual(rates(), ['', '']);
});

test('a Premium sort prices the three visible Premium dates first, even in the background', async (t) => {
  const { s, advance, hide, rates } = await endToEnd(t, 'EWR', nycTable(false), 0, true);
  hide(true);
  const firsts = [nycQueries[1]!, nycQueries[4]!, nycQueries[13]!];
  for (const [i, q] of firsts.entries()) {
    assert.equal(s.requests[i]!.url, searchURL(q));
    s.requests[i]!.resolve(page(html([flight(q, 700, 1).row])));
    await advance(i < 2 ? 500 : 50);
  }
  assert.ok(nycQueries.every((q, i) => q.cabin !== 'premium' || rates()[i]?.includes('¢')));
  assert.equal(s.requests.length, 3);
  assert.equal(s.created.length, 0);
});

test('a due Premium retry keeps its priority ahead of unrelated Economy rows', async (t) => {
  const premium = { ...route, cabin: 'premium' } as const;
  const table =
    row('Premium', 50, '+ $30 USD').replace('economy', 'premium') +
    [20, 21, 22]
      .map((date) => row('Economy', 40, '$5 USD').replace('Jan 19', 'Jan ' + date))
      .join('');
  const { s, hide, rates, advance } = await endToEnd(t, 'EWR', table, 0, true);
  hide(true);
  assert.equal(s.requests[0]?.url, searchURL(premium));
  s.requests[0]!.resolve(page('<html>Loading</html>'));
  // The per-row retry runs from receipt, the queue delay from launch. An
  // Economy row can use the gap. Premium gets the next slot as soon as due.
  for (let ms = 0; !s.requests[2] && ms < 2400; ms += 50) await advance(50);
  const other = { ...route, date: '2027-01-20' };
  assert.equal(s.requests.length, 3);
  assert.equal(s.requests[1]?.url, searchURL(other));
  assert.equal(s.requests[2]?.url, searchURL(premium));
  s.requests[1]!.resolve(page(html([flight(other, 600, 1).row])));
  s.requests[2]!.resolve(page(html([flight(premium, 700, 1).row])));
  await advance(300);
  assert.equal(rates()[0], '≈1.34¢/pt');
  assert.equal(s.created.length, 0);
});

for (const hidden of [true, false]) {
  test(
    'expired quotes refresh once on a visible table, hidden during expiry ' + hidden,
    async (t) => {
      const { s, advance, hide, rates } = await endToEnd(t);
      s.requests[0]!.resolve(page());
      await advance(500);
      if (hidden) hide(true);
      await advance(599_000);
      assert.equal(s.requests.length, 1);
      assert.deepEqual(rates(), ['≈1.40¢/pt', '≈1.82¢/pt*']);
      await advance(31_000);
      if (hidden) {
        assert.equal(s.requests.length, 1, 'a hidden table cannot repeatedly spend search slots');
        hide(false);
        await advance(400);
      }
      assert.equal(s.requests.length, 2);
      s.requests[1]!.resolve(page(html([flight(route, 500).row])));
      await advance(500);
      assert.deepEqual(rates(), ['≈0.94¢/pt', '≈1.25¢/pt*']);
      assert.equal(s.created.length, 0);
    },
  );
}

for (const first of ['EWR', 'JFK']) {
  test(
    'a sparse grouped fare gets a separate airport check before it can inflate cents per point, starting at ' +
      first,
    async (t) => {
      const ewr = row('MileagePlus', 50, '+ $30 USD');
      const jfk = row('Another', 40, '+ $20 USD')
        .replace('EWR', 'JFK')
        .replace('1 stop', '2 stops');
      const other = { ...route, from: 'JFK', stops: 2 };
      const { s, hide, advance, rates } = await endToEnd(
        t,
        'EWR',
        first === 'EWR' ? ewr + jfk : jfk + ewr,
      );
      hide(true);
      s.requests[0]!.resolve(page(html([flight(route, 6744).row, flight(other, 480, 2).row])));
      await advance(2700);
      const ewrIndex = first === 'EWR' ? 0 : 1;
      assert.equal(rates()[ewrIndex], '…', 'do not display the inflated estimate even briefly');
      assert.equal(rates()[1 - ewrIndex], '≈1.15¢/pt');
      assert.equal(s.requests[1]!.url, searchURL(route));
      s.requests[1]!.resolve(page(html([flight(route, 730).row])));
      await advance(300);
      assert.equal(rates()[ewrIndex], '≈1.40¢/pt');
      assert.equal(s.requests.length, 2);
      assert.equal(s.created.length, 0);
    },
  );
}

test('an expired no-fare result can recover when a new flight appears', async (t) => {
  const { s, advance, rates } = await endToEnd(t);
  s.requests[0]!.resolve(page(html([flight({ ...route, cabin: 'business' }, 720).row])));
  await advance(599_000);
  assert.deepEqual(rates(), ['No fare', 'No fare']);
  assert.equal(s.requests.length, 1);
  await advance(32_000);
  assert.equal(s.requests.length, 2);
  s.requests[1]!.resolve(page());
  await advance(500);
  assert.deepEqual(rates(), ['≈1.40¢/pt', '≈1.82¢/pt*']);
});

test('a slower flight page overlaps with the next one and does not stall the table', async (t) => {
  const days = [19, 20, 21, 22, 23, 24];
  const queries = days.map((day) => ({ ...route, date: '2027-01-' + day }));
  const table = days
    .map((day) => row('Airline', 50, '+ $30 USD').replace('Jan 19', 'Jan ' + day))
    .join('');
  const { s, advance, rates } = await endToEnd(t, 'EWR', table, 0, false, 100);
  const starts: number[] = [];
  const pending = new Map<number, number>();
  const start = s.state.now - 400;
  while (s.state.now - start < 12_000 && rates().includes('…')) {
    const now = s.state.now - start;
    for (let index = starts.length; index < s.requests.length; index++) {
      assert.equal(s.requests[index]!.url, searchURL(queries[index]!));
      starts.push(now);
      pending.set(index, now + (index % 2 === 0 ? 2650 : 700));
      assert.ok(pending.size <= 2);
    }
    for (const [index, due] of pending) {
      if (due > now) continue;
      pending.delete(index);
      s.requests[index]!.resolve(page(html([flight(queries[index]!, 530 + index * 50).row])));
    }
    await advance(50);
  }
  assert.equal(starts.length, 6);
  assert.deepEqual(
    rates(),
    days.map((_, i) => '≈' + (1 + i / 10).toFixed(2) + '¢/pt'),
  );
  assert.equal(s.created.length, 0);
});

test('a Boston table covers 20 awards in under ten seconds with one out-of-order loading page', async (t) => {
  const airports = ['JFK', 'LGA', 'EWR'];
  const fares = new Map<string, string>();
  const rows: string[] = [];
  for (const day of [19, 20, 21]) {
    for (const from of airports) {
      const template = row(from, 10, '+ $5.60 USD')
        .replace('Jan 19', 'Jan ' + day)
        .replace('>EWR<', '>' + from + '<')
        .replace('BKK', 'BOS')
        .replace('1 stop', 'Direct');
      const business = template
        .slice(template.indexOf('<td data-col-id="economy"'))
        .replace('economy', 'business')
        .replace('10k', '20k')
        .replace('10,000', '20,000');
      rows.push(template.slice(0, -5) + business);
    }
    for (const cabin of ['economy', 'business'] as const) {
      const markets = airports.map((from) => ({
        from,
        to: 'BOS',
        date: '2027-01-' + day,
        cabin,
        stops: 0,
      }));
      const body = html(
        markets.map((q, index) => {
          const ticket = flight(
            { ...q, cabin: cabin === 'business' ? 'first' : cabin },
            (cabin === 'business' ? 180 : 95) + index,
          );
          ticket.legs[0]![22] = ['DL', '305'];
          ticket.detail[0] = 'DL';
          ticket.detail[1] = ['Delta'];
          return ticket.row;
        }),
      );
      for (const first of markets) {
        const rest = markets.filter((q) => q !== first);
        fares.set(searchURL(first, rest), body);
        fares.set(searchURL(first, rest.reverse()), body);
      }
    }
  }
  rows.push(rows[0]!.replace('>JFK<', '>Other program<'));
  const { s, advance, document, rates, hide } = await endToEnd(
    t,
    'EWR',
    rows.join(''),
    0,
    false,
    140,
  );
  hide(true);
  let sent = 0;
  const started = s.state.now - 400;
  assert.equal(rates().length, 20);
  while (s.state.now - started < 10_000 && rates().some((value) => !value?.includes('¢'))) {
    while (sent < s.requests.length) {
      const request = s.requests[sent++]!;
      const body = fares.get(request.url);
      assert.ok(body, 'expected a single grouped request for the three airports');
      // The second page returns a shell before the slower first page succeeds.
      const partial = sent === 2;
      setTimeout(
        () => request.resolve(page(partial ? '<html>Loading</html>' : body)),
        partial ? 100 : 1050,
      );
    }
    await advance(50);
  }
  assert.ok(s.state.now - started < 10_000);
  assert.equal(s.requests.length, 7);
  assert.equal(document.querySelectorAll('.pl-rate[aria-label*="Domestic First"]').length, 10);
  assert.equal(s.created.length, 0);
});

test('a named airline ticket confirms the pinned domestic First connection and leaves the downgrade alone', async (t) => {
  const markup = row('Example', 20, '+ $5.60 USD')
    .replace('EWR', 'MSY')
    .replace('BKK', 'JFK')
    .replace('economy', 'business');
  const { s, advance, chip, click, listener, sendUpdates } = await endToEnd(t, 'MSY', markup);
  const trip = flight({ ...route, from: 'MSY', to: 'JFK', cabin: 'first' }, 316);
  trip.legs[0]![6] = trip.legs[1]![3] = 'CLT';
  trip.legs[0]![22] = ['AA', '1278'];
  trip.legs[1]![22] = ['AA', '2864'];
  trip.detail[0] = 'AA';
  trip.detail[1] = ['American'];
  s.requests[0]!.resolve(page(html([trip.row])));
  await advance(400);
  assert.match(chip().getAttribute('aria-label')!, /Estimate.*Domestic First/);
  await click();
  const view =
    await listener(`<p>One wayBusiness Class 1 passenger Selected flights Tue, Jan 19 12:25 AM – 8:50 AM American MSY–JFK 1 stop First Class Book with points</p>
    <div>Book with AmericanAirline
    <div>Not included: Business<button aria-label="Continue to book with American, Main Select for 266 US dollars">Continue anyway</button></div>
    <div>Cheapest option matching your search<button aria-label="Continue to book with American, First for 316 US dollars">Continue</button></div></div>`);
  await advance(1600);
  assert.equal(view.clicks(), 0);
  assert.equal(s.notices.length, 1);
  sendUpdates();
  await advance(300);
  assert.match(
    chip().getAttribute('aria-label')!,
    /316 USD.*Domestic First.*Airline price confirmed/,
  );
  assert.equal(s.requests.length, 1);
});
