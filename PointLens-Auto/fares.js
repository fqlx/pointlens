// Strict English/USD parsing of the rendered, accessible Google Flights UI.
globalThis.FlightView=(()=>{
  'use strict';
  const clean=s=>String(s??'').replace(/[\u200b-\u200f\u2060\ufeff]/g,'').replace(/\s+/g,' ').trim();
  const label=n=>clean(n?.getAttribute('aria-label'));
  // Google can leave aria-hidden on the entire visible result list after a
  // cabin change. Check layout and the open picker, excluding hidden copies.
  const rendered=n=>n && n.getClientRects().length>0 && !n.closest('[hidden],[inert]') &&
    n.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})!==false;
  const usd=s=>Number(s.replaceAll(',',''));
  const moneyOK=n=>Number.isFinite(n)&&n>0&&n<1e6;
  const same=(a,b)=>clean(a).toLowerCase()===clean(b).toLowerCase();
  const hasCabin=(s,q)=>same(clean(s).replace(/\s*\(.*$/,''),PointLens.cabins[q.cabin]);
  function dayParts(q) {
    const date=new Date(q.date+'T12:00:00Z');
    const as=month=>date.toLocaleDateString('en-US',{month,day:'numeric',timeZone:'UTC'});
    return {long:as('long'),short:as('short')};
  }
  function matchesQuery(doc,q) {
    const one=sel=>[...doc.querySelectorAll(sel)].find(rendered);
    if(one('[role="dialog"],[aria-modal="true"],[role="listbox"][aria-label="Select your preferred seating class."]')) return false;
    const box=name=>clean(doc.querySelector('[aria-label="'+name+'."]')?.closest('[role="combobox"]')?.innerText);
    const track=one('[aria-label^="Track prices from "][aria-label*=" departing "]');
    const departure=one('input[aria-label="Departure"]');
    return label(one('input[aria-label^="Where from?"]')).endsWith(' '+q.from) &&
      label(one('input[aria-label^="Where to?"]')).endsWith(' '+q.to) &&
      box('Change ticket type')==='One way' && hasCabin(box('Change seating class'),q) &&
      !!one('button[aria-label="1 passenger"],button[aria-label^="1 passenger,"]') &&
      clean(departure?.value).endsWith(dayParts(q).short) &&
      (!track || label(track).endsWith('departing '+q.date));
  }
  function parseChoice(text,q) {
    // Headline prices can be from agencies. Use them only to select a
    // comparable itinerary. Do not carry this price into the final offer.
    const m=clean(text).match(/^From ([\d,]+(?:\.\d{1,2})?) US dollars?\. (Nonstop|[1-5][ -]stops?) flight with (.+?)\. Leaves .+? at (\d{1,2}:\d{2} [AP]M) on [A-Za-z]+, ([A-Za-z]+ \d{1,2}) and arrives .+?Select flight\.?$/i);
    if (!m || !moneyOK(usd(m[1])) || m[5]!==dayParts(q).long || /self.transfer|separate tickets|mixed cabin/i.test(text)) return null;
    const stops=m[2].toLowerCase()==='nonstop'?0:parseInt(m[2],10);
    // An "Operated by" note describes the operator, not the airline seller.
    const carrier=m[3].split(/\. Operated by /i)[0].trim();
    if (stops>q.stops || !carrier || carrier.length>100) return null;
    const choice={rank:usd(m[1]),stops,carrier,time:m[4]};
    if (q.cabin==='business' && stops===0 && /\bFirst Class\b/i.test(text))
      choice.firstClass=true;
    return choice;
  }
  function choose(doc,q) {
    if (!matchesQuery(doc,q)) return null;
    return [...doc.querySelectorAll('[role="link"][aria-label^="From "]')].filter(rendered)
      .map(node=>({node,choice:parseChoice(label(node),q)})).filter(v=>v.choice)
      .sort((a,b)=>a.choice.rank-b.choice.rank||a.choice.stops-b.choice.stops)[0]||null;
  }
  function parseOffer(text,section) {
    const m=clean(text).match(/^Continue to book with (.+?) for ([\d,]+(?:\.\d{1,2})?) US dollars?$/i);
    if (!m || !moneyOK(usd(m[2]))) return null;
    const [raw,...parts]=m[1].split(', ');
    const seller=raw.replace(/ airline$/i,'');
    const fare=parts.join(', ');
    if (seller.length>65 || fare.length>80 || /separate tickets|self.transfer|mixed cabin/i.test(m[1])) return null;
    // Require the seller's own Airline tag, never a paid result's price or
    // a generic 'Lowest total price'. The airline label can abut the name.
    const line=clean(section).replace(/\s/g,'').toLowerCase();
    if (!line.startsWith('bookwith'+seller.replace(/\s/g,'').toLowerCase()+'airline')) return null;
    return {seller,fare,cash:usd(m[2])};
  }
  function directOffers(doc,q,choice) {
    const body=clean(doc.body.innerText);
    const prefix=body.split('Selected flights')[0];
    const trip=body.split('Selected flights')[1]?.split(/Book with points|Booking options|Book with /)[0]||'';
    const match=prefix.match(/One way\s*(Premium economy|Economy|Business|First)\b/i);
    if (!match || !hasCabin(match[1],q) || !/\b1 passenger\b/.test(prefix)) return [];
    const departure=trip.match(/\b([A-Za-z]{3} \d{1,2})\s+(\d{1,2}:\d{2} [AP]M)\b/);
    const stopCount=trip.match(/\b(nonstop|[1-5] stops?)\b/i);
    if (!departure || departure[1]!==dayParts(q).short || departure[2]!==choice.time ||
        !new RegExp('\\b'+q.from+'\\s*[–—→-]\\s*'+q.to+'\\b').test(trip) ||
        PointLens.stops(stopCount?.[1])!==choice.stops ||
        /self.transfer|separate tickets|mixed cabin/i.test(trip)) return [];
    // Google also lists domestic first under Business. Require independent
    // First Class labels on the search result and selected nonstop itinerary.
    const firstInBusiness=q.cabin==='business' && choice.stops===0 && choice.firstClass===true &&
      /\bFirst Class\b/i.test(trip) && !/\b(?:Economy|Premium)\b/i.test(trip);
    const found=[];
    for (const button of doc.querySelectorAll('button[aria-label^="Continue to book with "]')) {
      if (!rendered(button) || button.closest('[aria-hidden="true"]') || button.disabled) continue;
      for (let n=button.parentElement;n&&n!==doc.body;n=n.parentElement) {
        const section=n.innerText||'';
        if (!/Book with /i.test(section)) continue;
        const offer=parseOffer(label(button),section.split('\n')[0]+ ' '+ (section.split('\n')[1]||''));
        if (offer && choice.carrier.split(/, | and | \/ /).some(c=>same(c,offer.seller))) {
          // A premium search can still offer economy downgrades in the
          // same airline card. Require an explicit higher cabin on its fare.
          const cabin=offer.fare.match(/\b(Premium Economy|Economy|Business|First)\b/i);
          if (firstInBusiness && (cabin?.[1].toLowerCase()==='first' ||
             (!offer.fare && / airline for /i.test(label(button)) &&
              n.querySelectorAll('button[aria-label^="Continue to book with "]').length===1)))
            found.push({...offer,fare:offer.fare||'First Class',time:choice.time,stops:0});
          else if (cabin ? hasCabin(cabin[1],q) : q.cabin==='economy')
            found.push({...offer,time:choice.time,stops:choice.stops});
        }
        break;
      }
    }
    return found.sort((a,b)=>a.cash-b.cash);
  }
  return {matchesQuery,parseChoice,choose,parseOffer,directOffers};
})();
if(typeof module!=='undefined')module.exports=globalThis.FlightView;
