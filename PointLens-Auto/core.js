// Plain scripts shared by the isolated content script, MV3 worker, and offline tests.
globalThis.PointLens = (() => {
  'use strict';
  const cabins = Object.freeze({economy:'Economy', premium:'Premium economy', business:'Business', first:'First'});
  const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
  const iata = s => typeof s === 'string' && /^[A-Z]{3}$/.test(s) && s !== 'ANY';
  function day(value) {
    const text = String(value || '').trim().replace(/\s+/g,' ');
    let iso = text;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
      const m = text.match(/^(?:[a-z]+,? )?([a-z]+) (\d{1,2}),? (\d{4})$/i);
      if (!m) return null;
      const month = months.indexOf(m[1].slice(0,3).toLowerCase()) + 1;
      if (!month) return null;
      iso = [m[3], String(month).padStart(2,'0'), m[2].padStart(2,'0')].join('-');
    }
    const date = new Date(iso + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === iso ? iso : null;
  }
  function points(value) {
    const match = String(value).trim().match(/^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*([km])?(?:\s*(?:pts?\.?|points|miles))?$/i);
    if (!match) return null;
    const n = Number(match[1].replaceAll(',','') + '.' + (match[2] || '0')) *
      ({k:1000,m:1000000}[match[3]?.toLowerCase()] || 1);
    return n >= 1 && n <= 1e8 ? Math.round(n) : null;
  }
  function stops(value) {
    const text = String(value).trim();
    if (/^(non[- ]?stop|direct)$/i.test(text)) return 0;
    const m = text.match(/^([0-5])\s*stops?$/i);
    return m ? Number(m[1]) : null;
  }
  function fee(value) {
    const s = String(value).replace(/\s+/g,' ').trim().replace(/^\+\s*/, '');
    // Require explicit USD. A bare dollar can represent Canadian or Australian dollars.
    const m = s.match(/^(?:US\$\s*|USD\s*\$?\s*|\$?\s*(?=[\d,.]+\s*USD$))(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s*USD)?$/i);
    if (!m) return null;
    const n = Number(m[1].replaceAll(',','') + '.' + (m[2] || '0'));
    return n < 1e6 ? n : null;
  }
  function valid(q) {
    return !!q && iata(q.from) && iata(q.to) && q.from !== q.to && typeof q.date === 'string' &&
      day(q.date) === q.date && typeof q.cabin === 'string' && Object.hasOwn(cabins,q.cabin) &&
      Number.isInteger(q.stops) && q.stops >= 0 && q.stops <= 5;
  }
  function key(q) { return [q.from,q.to,q.date,q.cabin,q.stops].join('/'); }
  function googleURL(q, usePicker=true) {
    if (!valid(q)) throw new Error('Missing flight details');
    const url=new URL('https://www.google.com/travel/flights');
    // "up to 1 stop" can send Google Flights to an empty round-trip form.
    // Enforce every stop ceiling on each result before ranking it in fares.js.
    const limit=q.stops===0?' nonstop':'';
    // The two-word cabin can leave Google on a blank form. Use its cabin
    // picker on the results page before reading any premium comparisons.
    const cabin=usePicker && q.cabin==='premium'?cabins.economy:cabins[q.cabin];
    url.searchParams.set('q','One way flights from '+q.from+' to '+q.to+' on '+q.date+' '+cabin+limit);
    url.searchParams.set('curr','USD');
    url.searchParams.set('gl','US');
    url.searchParams.set('hl','en');
    return url.href;
  }
  const money = n => n.toLocaleString('en-US',{style:'currency',currency:'USD',minimumFractionDigits:Number.isInteger(n)?0:2,maximumFractionDigits:2});
  const cpp = (cash,fees,pts) => (Math.round(cash*100) - Math.round((fees ?? 0)*100))/pts;
  return {cabins, day, points, stops, fee, valid, key, googleURL, money, cpp};
})();
if (typeof module !== 'undefined') module.exports = globalThis.PointLens;
