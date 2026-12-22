import type { Query } from '../src/types.ts';

// Small synthetic public-page rows. Deliberately no real booking/session tokens.
export const route: Query = {
  from: 'EWR',
  to: 'BKK',
  date: '2027-01-19',
  cabin: 'economy',
  stops: 1,
};
const classCode = { economy: 1, premium: 2, business: 3, first: 4 };

export function leg(from: string, to: string, date: string, seat = 1, num = '30', airline = 'TK') {
  const row: unknown[] = [];
  row[3] = from;
  row[6] = to;
  row[8] = [null, 25];
  row[10] = [18];
  row[11] = 450;
  row[16] = seat;
  row[20] = row[21] = date.split('-').map(Number);
  row[22] = [airline, num];
  return row;
}
export function flight(q = route, cash = 730, stops = q.stops, currency = 'USD') {
  const detail: unknown[] = ['TK', ['Turkish Airlines']];
  const airports = [q.from, ...['IST', 'MAD', 'FRA', 'SIN', 'LHR'].slice(0, stops), q.to];
  const legs = airports
    .slice(1)
    .map((to, i) =>
      leg(airports[i]!, to, q.date, classCode[q.cabin], i === 0 ? '30' : String(63 + i)),
    );
  for (const part of legs.slice(1)) {
    part[8] = [19, 55];
    part[10] = [8, 50];
  }
  detail[2] = legs;
  detail[9] = 1225;
  detail[12] = 0;
  // Wire-format price metadata carries the currency in message 3, field 3.
  const token = btoa('\x1a\x05\x1a\x03' + currency);
  const row: unknown[] = [detail, [[null, cash], token]];
  row[10] = 0;
  return { row, detail, legs };
}
export function html(rows: unknown[] = [flight().row], more: unknown[] = []) {
  const payload = [null, null, [rows], [more]];
  return (
    "<html><script>AF_initDataCallback({key: 'ds:0', data:[[]], sideChannel:{}});AF_initDataCallback({key: 'ds:1', data:" +
    JSON.stringify(payload) +
    ', sideChannel:{}});</script></html>'
  );
}
export function page(body = html()) {
  return new Response(body, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
}

// The 21 visible comparisons on the live three-day NYC–BKK page. The
// schedules, prices and network response time here are entirely simulated.
export const nycQueries = [
  '21 EWR economy 2',
  '21 EWR premium 2',
  '21 EWR business 1',
  '20 EWR economy 2',
  '20 EWR premium 2',
  '20 EWR business 2',
  '20 JFK economy 1',
  '20 JFK business 2',
  '21 JFK economy 2',
  '21 JFK business 2',
  '19 JFK economy 2',
  '19 JFK business 2',
  '19 EWR economy 1',
  '19 EWR premium 2',
  '19 EWR business 2',
  '19 EWR economy 1',
  '19 EWR premium 1',
  '19 EWR business 1',
  '20 JFK economy 1',
  '20 JFK economy 1',
  '21 JFK economy 1',
].map((item): Query => {
  const [day, from, cabin, stops] = item.split(' ');
  return {
    ...route,
    date: '2027-01-' + day,
    from: from!,
    cabin: cabin as Query['cabin'],
    stops: Number(stops),
  };
});
