'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
require('../PointLens-Auto/core.js');
const F=require('../PointLens-Auto/fares.js');
let dom;
try {dom=require('linkedom');} catch {}
const q={from:'JFK',to:'HKG',date:'2027-01-07',cabin:'economy',stops:0};
const flight='From 694 US dollars. Nonstop flight with Cathay Pacific. Leaves John F. Kennedy International Airport at 1:40 PM on Thursday, January 7 and arrives at Hong Kong International Airport at 6:55 PM on Friday, January 8. Total duration 16 hr 15 min. 1 carry-on bag included. 1 checked bag included. Select flight';
const choice={rank:694,carrier:'Cathay Pacific',stops:0,time:'1:40 PM'};
const agency='Continue to book with Travomint for 666 US dollars';
const airline='Continue to book with Cathay Pacific airline for 694 US dollars';
const group='Book with Cathay PacificAirline';
test('select an eligible itinerary only using the advertised price to rank candidates',()=>{
  assert.deepEqual(F.parseChoice(flight,q),choice);
  assert.equal(F.parseChoice(flight.replace('Nonstop','1 stop'),q),null);
  assert.equal(F.parseChoice(flight.replace('Nonstop','1 stop'),{...q,stops:1}).stops,1);
  for(const bad of [flight.replace('January 7','January 8'),flight.replace('US dollars','Canadian dollars'),flight.replace('16 hr','Self-transfer 16 hr')])
    assert.equal(F.parseChoice(bad,q),null);
});
test('airline seller is mandatory for both expanded and collapsed offers',()=>{
  assert.deepEqual(F.parseOffer(airline,group),{cash:694,seller:'Cathay Pacific',fare:''});
  assert.equal(F.parseOffer(agency,'Book with TravomintTravel agency'),null);
  assert.equal(F.parseOffer(agency,group),null);
  assert.equal(F.parseOffer(airline,'Book with Cathay Pacific'),null);
  assert.equal(F.parseOffer(airline.replace('US dollars','euros'),group),null);
  assert.deepEqual(F.parseOffer('Continue to book with American, Basic Economy for 132 US dollars','Book with AmericanAirline'),
    {seller:'American',fare:'Basic Economy',cash:132});
});
function page(raw) {
  const {document}=dom.parseHTML('<html><body>'+raw+'</body></html>');
  for(const n of document.querySelectorAll('*')) n.getClientRects=()=>[{}];
  return document;
}
function list(){
  return page('<div role="combobox"><span aria-label="Change ticket type."></span>One way</div>'+
    '<div role="combobox"><span aria-label="Change seating class."></span>Economy (include Basic)</div>'+
    '<input aria-label="Where from? New York JFK"><input aria-label="Where to? Hong Kong HKG">'+
    '<input aria-label="Departure" value="Thu, Jan 7"><button aria-label="1 passenger, change number of passengers."></button>'+
    '<div aria-label="Track prices from New York to Hong Kong departing 2027-01-07"></div>'+
    '<div role="link" aria-label="'+flight+'"></div>');
}
test('a one-stop search ranks only nonstop and one-stop options, even with cheaper two-stop results', {skip:!dom},()=>{
  const doc=list();
  const nonstop=doc.querySelector('[role="link"]');
  const one=nonstop.cloneNode(true),two=nonstop.cloneNode(true);
  one.getClientRects=two.getClientRects=()=>[{}];
  one.setAttribute('aria-label',flight.replace('Nonstop','1 stop').replace('694','570'));
  two.setAttribute('aria-label',flight.replace('Nonstop','2 stops').replace('694','320'));
  nonstop.after(one,two);
  const query={...q,stops:1};
  assert.equal(F.choose(doc,query).choice.rank,570);
  assert.equal(F.choose(doc,q).choice.rank,694);
  one.remove();
  assert.equal(F.choose(doc,query).choice.rank,694);
  nonstop.remove();
  assert.equal(F.choose(doc,query),null);
});
test('rendered airports, one-way, full date and cabin must match', {skip:!dom},()=>{
  const doc=list();
  assert.equal(F.choose(doc,q).choice.carrier,'Cathay Pacific');
  for(const change of [{from:'LGA'},{to:'SIN'},{date:'2028-01-07'},{cabin:'business'}])
    assert.equal(F.choose(doc,{...q,...change}),null);
});
const makeBooking=(body='')=>page('<p>Itinerary summary One wayEconomy 1 passenger $666 Lowest total price Selected flights Track prices Thu, Jan 7 1:40 PM – 6:55 PM+1 Cathay Pacific 16 hr 15 min JFK–HKG Nonstop Booking options</p><div>Book with TravomintTravel agency<button aria-label="'+agency+'">Continue</button></div>'+body);
test('ignore a $666 agency offer, use the $694 airline listing and reject other dates or airports',{skip:!dom},()=>{
  const doc=makeBooking('<div>Book with Cathay Pacific<span>Airline</span><button aria-label="'+airline+'">Continue</button></div>');
  assert.equal(F.directOffers(doc,q,choice)[0].cash,694);
  assert.deepEqual(F.directOffers(makeBooking(),q,choice),[]);
  for (const change of [{from:'LGA'},{to:'SIN'},{date:'2027-01-08'},{cabin:'premium'}])
    assert.deepEqual(F.directOffers(doc,{...q,...change},choice),[]);
  for (const change of [{carrier:'Delta'},{time:'6:31 AM'},{stops:1}])
    assert.deepEqual(F.directOffers(doc,q,{...choice,...change}),[]);
});
test('background script follows a single comparison and returns the airline quote without using the booking link',{skip:!dom},async()=>{
  const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
  const doc=list(),actions=[],timers=[];
  let now=0,clicked=0;
  const booking=makeBooking('<div>Book with Cathay Pacific<span>Airline</span><button aria-label="'+airline+'">Continue</button></div>');
  doc.hidden=true;
  doc.querySelector('[role="link"]').onclick=()=>{clicked++;doc.body.innerHTML=booking.body.innerHTML;};
  doc.addEventListener('click',e=>{if(e.target.tagName==='BUTTON')throw Error('Never start checkout');});
  const runtime={async sendMessage(msg){
    actions.push(msg);
    if(msg.type==='identify')return {q,token:'job',until:26000};
    return {ok:true};
  }};
  const ctx=vm.createContext({document:doc,chrome:{runtime},PointLens:global.PointLens,
    FlightView:F,Date:{now:()=>now},setTimeout:fn=>timers.push(fn)});
  await vm.runInContext(fs.readFileSync(path.join(__dirname,'../PointLens-Auto/flights.js'),'utf8'),ctx);
  while (timers.length && now<30000) {
    now+=1000;
    doc.querySelectorAll('*').forEach(n=>n.getClientRects=()=>[{}]);
    await timers.shift()();
  }
  assert.equal(clicked,1);
  assert.deepEqual(actions.map(a=>a.type),['identify','select','result']);
  assert.equal(actions.at(-1).offer?.cash,694);
});
test('premium picker requires the correct route and never values an economy result as premium', {skip:!dom},async()=>{
  const vm=require('node:vm'), fs=require('node:fs'), path=require('node:path');
  const premium={...q,cabin:'premium'};
  const doc=list(), timers=[],actions=[];
  doc.hidden=true;
  let now=0;
  const picker=doc.querySelector('[aria-label="Change seating class."]').parentElement;
  picker.onclick=()=>{
    actions.push('open');
    doc.body.insertAdjacentHTML('beforeend','<ul role="listbox" aria-label="Select your preferred seating class."><li role="option">Economy</li><li role="option">Premium economy</li></ul>');
    doc.querySelector('li:last-child').onclick=()=>{
      actions.push('premium');
      picker.lastChild.textContent='Premium economy';
      doc.querySelector('ul').remove();
    };
  };
  doc.querySelector('[role="link"]').onclick=()=>{
    actions.push('itinerary');
    const booking=makeBooking('<div>Book with Cathay Pacific<span>Airline</span><button aria-label="'+airline+'">Continue</button></div>');
    doc.body.innerHTML=booking.body.innerHTML;
  };
  const runtime={async sendMessage(msg){
    actions.push(msg.type);
    if(msg.type==='identify')return {q:premium,token:'job',until:26000};
    if(msg.type==='result')assert.equal(msg.offer,undefined);
    return {ok:true};
  }};
  const ctx=vm.createContext({document:doc,chrome:{runtime},PointLens:global.PointLens,FlightView:F,
    Date:{now:()=>now},setTimeout:fn=>timers.push(fn)});
  assert.equal(F.choose(doc,premium),null);
  await vm.runInContext(fs.readFileSync(path.join(__dirname,'../PointLens-Auto/flights.js'),'utf8'),ctx);
  while (timers.length && now<30000) {
    now+=1000;
    doc.querySelectorAll('*').forEach(n=>n.getClientRects=()=>[{}]);
    await timers.shift()();
  }
  assert.deepEqual(actions,['identify','open','premium','select','itinerary','result']);
});
test('after a cabin change only rendered results for one passenger qualify', {skip:!dom},()=>{
  const doc=list();
  const premium={...q,cabin:'premium'};
  doc.querySelector('[aria-label="Change seating class."]').parentElement.lastChild.textContent='Premium economy';
  doc.querySelector('button').setAttribute('aria-label','1 passenger');
  doc.body.setAttribute('aria-hidden','true');
  const card=doc.querySelector('[role="link"]');
  const duplicate=card.cloneNode(true);
  duplicate.getClientRects=()=>[];
  duplicate.setAttribute('aria-label',flight.replace('694','500'));
  card.before(duplicate);
  assert.equal(F.choose(doc,premium).choice.rank,694);
  assert.equal(F.choose(doc,q),null);
  const dialog=doc.createElement('div');
  dialog.setAttribute('role','dialog');
  dialog.getClientRects=()=>[{}];
  doc.body.append(dialog);
  assert.equal(F.choose(doc,premium),null);
  dialog.remove();
  doc.querySelector('button').setAttribute('aria-label','2 passengers');
  assert.equal(F.choose(doc,premium),null);
});
test('premium search ignores cheaper Main Plus, unlabelled and wrong-cabin airline offers', {skip:!dom},()=>{
  const offer=(name,amount)=>'<div>Book with Cathay Pacific<span>Airline</span><button aria-label="Continue to book with Cathay Pacific'+(name?', '+name:'')+' for '+amount+' US dollars">Continue</button></div>';
  const booking=makeBooking(offer('Main Plus',1298)+offer('Economy',1028)+offer('',1102)+offer('Premium Economy',1743));
  booking.querySelector('p').firstChild.textContent=booking.querySelector('p').innerText.replace('One wayEconomy','One wayPremium economy');
  const premium={...q,cabin:'premium'};
  assert.deepEqual(F.directOffers(booking,premium,choice).map(o=>o.cash),[1743]);
  booking.querySelector('div:last-child').remove();
  assert.deepEqual(F.directOffers(booking,premium,choice),[]);
});
test('one-stop limit accepts a qualifying nonstop airline offer and excludes downgrades and agencies', {skip:!dom},()=>{
  const query={from:'EWR',to:'NRT',date:'2026-12-31',cabin:'business',stops:1};
  const itinerary=F.parseChoice('From 3499 US dollars. Nonstop flight with United. Leaves Newark Liberty International Airport at 10:55 AM on Thursday, December 31 and arrives at Narita International Airport at 3:15 PM on Friday, January 1. Total duration 14 hr 20 min. Select flight',query);
  const booking=page('<p>One wayBusiness Class 1 passenger $3,289 Lowest total price Selected flights Track prices Thu, Dec 31 10:55 AM – 3:15 PM+1 UnitedANA 14 hr 20 min EWR–NRT Nonstop Booking options</p>'+
    '<div>Book with UnitedAirline<button aria-label="Continue to book with United, Premium Economy for 1968 US dollars">Continue</button>'+
    '<button aria-label="Continue to book with United, Business for 3565 US dollars">Continue</button></div>'+
    '<div>Book with FlightHubTravel agency<button aria-label="Continue to book with FlightHub for 3289 US dollars">Continue</button></div>');
  assert.deepEqual(F.directOffers(booking,query,itinerary).map(x=>x.cash),[3565]);
});
