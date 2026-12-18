'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'../PointLens-Auto',name),'utf8');
const seats={id:'ext',url:'https://seats.aero/search',frameId:0,tab:{id:12}};
const google={id:'ext',url:'https://www.google.com/travel/flights?q=JFK',frameId:0,tab:{id:45,active:false}};
const q={from:'JFK',to:'HKG',date:'2027-01-07',cabin:'economy',stops:0};
const offer={cash:694,time:'1:40 PM',stops:0,seller:'Cathay Pacific',fare:''};
function setup() {
  const session={},s={created:[],removed:[],session,mode:'click',activeId:12};
  const event=name=>({addListener(fn){s[name]=fn;}});
  const chrome={
    storage:{local:{async get(){return {mode:s.mode};},async set(){}},session:{
      async set(values){Object.assign(session,values);},
      async get(){return {...session};},
      async remove(keys){for(const k of [keys].flat()) delete session[k];}
    },onChanged:event('change')},
    runtime:{id:'ext',getURL:file=>'chrome-extension://ext/'+file,onMessage:event('message')},
    tabs:{
      async get(id){s.onGet?.(id);return {id,active:id===s.activeId,windowId:8};},
      async create(opts){s.created.push(opts);s.onCreate?.();return {id:45};},
      async remove(id){s.removed.push(id);},
      onActivated:event('active'),onRemoved:event('close')
    },
    alarms:{create(){},clear:async()=>{},onAlarm:event('alarm')}
  };
  const ctx=vm.createContext({URL,chrome,crypto:require('node:crypto').webcrypto,importScripts(){},setTimeout(){},clearTimeout(){}});
  for(const f of ['core.js','worker.js'])vm.runInContext(read(f),ctx,{filename:f});
  s.call=(data,from=google)=>new Promise(resolve=>{
    if(!s.message(data,from,resolve))resolve(false);
  });
  s.start=(trigger='click')=>s.call({type:'lookup',q,trigger},seats);
  s.job=()=>s.call({type:'identify'});
  return s;
}
test('one inactive tab, only its own messages accepted, then reuse cached quote',async()=>{
  const s=setup();
  const lookup=s.start(),job=await s.job();
  assert.equal(s.created.length,1);
  assert.equal(s.created[0].active,false);
  assert.equal(new URL(s.created[0].url).hostname,'www.google.com');
  assert.equal((await s.start()).error,'busy');
  assert.equal(await s.call({type:'identify'},{...google,tab:{id:67}}),null);
  assert.equal(await s.call({type:'result',token:'wrong',offer}),null);
  const choice={...offer,carrier:offer.seller};
  assert.ok((await s.call({type:'select',choice,token:job.token})).ok);
  assert.equal(await s.call({type:'select',choice,token:job.token}),null);
  await s.call({type:'result',token:job.token,offer});
  assert.equal((await lookup).offer.cash,694);
  assert.deepEqual(s.removed,[45]);
  assert.equal((await s.start()).offer.cash,694);
  assert.equal(s.created.length,1);
});
test('taking over the comparison tab leaves it open',async()=>{
  const s=setup();
  const lookup=s.start();await s.job();
  await s.active({tabId:45});
  assert.equal((await lookup).error,'cancelled');
  assert.deepEqual(s.removed,[]);
  assert.equal(await s.job(),null);
});
test('a visible page or an active sender releases only the comparison tab',async()=>{
  for(const active of [false,true]){
    const s=setup(),lookup=s.start(),job=await s.job();
    const takeover={type:'result',token:job.token,error:'cancelled'};
    assert.equal(await s.call(takeover,{...google,tab:{id:99,active:true}}),null);
    assert.equal(await s.call({...takeover,token:'stale'}),null);
    assert.equal((await s.job()).token,job.token);
    if(active) await s.call({type:'identify'},{...google,tab:{id:45,active:true}});
    else await s.call(takeover);
    assert.equal((await lookup).error,'cancelled');
    assert.deepEqual(s.removed,[]);
    assert.equal(await s.job(),null);
  }
});
test('takeover during cleanup protects a tab even after the user switches back',async()=>{
  const s=setup(),lookup=s.start(),job=await s.job();
  s.onGet=id=>{
    if(id!==45) return;
    s.active({tabId:45});
    s.active({tabId:12});
  };
  await s.call({type:'result',token:job.token,error:'timeout'});
  assert.equal((await lookup).error,'cancelled');
  assert.deepEqual(s.removed,[]);
  assert.equal(await s.job(),null);
});
test('closing Seats or clearing fares stops the lookup without reporting takeover',async()=>{
  for(const clear of [false,true]){
    const s=setup(),lookup=s.start();await s.job();
    if(clear) await s.call({type:'clear'},{id:'ext',url:'chrome-extension://ext/popup.html'});
    else await s.close(12);
    assert.equal((await lookup).error,'off');
    assert.deepEqual(s.removed,[45]);
    assert.equal(await s.job(),null);
  }
});
test('the selected flight survives navigation with a strict business-only first class flag',async()=>{
  for(const [cabin,firstClass,expected] of [['business',true,true],['economy',true,false],['business','true',false]]){
    const s=setup(),lookup=s.call({type:'lookup',q:{...q,cabin},trigger:'click'},seats);
    const job=await s.job(),choice={...offer,carrier:offer.seller,firstClass};
    const select={type:'select',token:job.token,choice};
    assert.ok((await s.call(select)).ok);
    const booking={...google,url:pageBase+'booking?tfs=selected'};
    const resumed=await s.call({type:'identify'},booking);
    assert.equal(resumed.token,job.token);
    assert.equal(resumed.choice.firstClass,expected);
    assert.equal(resumed.choice.time,offer.time);
    assert.equal(await s.call(select,booking),null);
    await s.call({type:'result',token:resumed.token,offer},booking);
    assert.equal((await lookup).offer.cash,offer.cash);
    assert.equal(s.created.length,1);
  }
});
test('reject unauthorized triggers and pause on a challenge',async()=>{
  const s=setup();
  assert.equal((await s.start('hover')).error,'off');
  assert.equal(await s.call({type:'lookup',q,trigger:'click'},{...seats,id:'other'}),false);
  assert.equal((await s.start('auto')).error,'invalid');
  assert.equal(s.created.length,0);
  s.mode='hover';
  const lookup=s.start('hover'),job=await s.job();
  await s.call({type:'result',token:job.token,error:'blocked'});
  assert.equal((await lookup).error,'blocked');
  assert.equal((await s.start()).error,'blocked');
  assert.equal(s.created.length,1);
});
test('timeout and a closed tab both finish the pending request',async()=>{
  for(const close of [false,true]){
    const s=setup(),lookup=s.start();await s.job();
    if(close)await s.close(45);
    else {s.session.job.until=1;await s.alarm({name:'lookup-timeout'});}
    assert.equal((await lookup).error,close?'closed':'timeout');
    assert.deepEqual(s.removed,close?[]:[45]);
  }
});
test('no host-wide permissions or separate network clients',()=>{
  const m=JSON.parse(read('manifest.json'));
  assert.deepEqual(m.permissions.sort(),['alarms','storage']);
  assert.equal(m.host_permissions,undefined);
  assert.deepEqual(m.content_scripts.flatMap(section=>section.matches),[
    'https://seats.aero/*','https://www.seats.aero/*',
    'https://www.google.com/travel/flights','https://www.google.com/travel/flights?*','https://www.google.com/travel/flights/*'
  ]);
  const scripts=new Set([...m.content_scripts.flatMap(section=>section.js),m.background.service_worker,'popup.js']);
  for(const file of scripts) assert.doesNotMatch(read(file),/fetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/i);
  for(const file of [m.background.service_worker,m.action.default_popup,...Object.values(m.icons)])
    assert.ok(fs.statSync(path.join(__dirname,'../PointLens-Auto',file)).size);
});
test('visible lookups require visible mode and stop on mode change',async()=>{
  const s=setup();
  assert.equal((await s.start('visible')).error,'off');
  s.mode='hover';
  assert.equal((await s.start('visible')).error,'off');
  s.mode='visible';
  assert.equal((await s.start('hover')).error,'off');
  const lookup=s.start('visible'),job=await s.job();
  assert.equal(job.trigger,'visible');
  assert.equal(s.created.length,1);
  const busy=await s.start('visible');
  assert.equal(busy.error,'busy');
  assert.ok(busy.waitMs>0);
  s.mode='click';
  s.change({mode:{newValue:'click'}},'local');
  assert.equal((await lookup).error,'off');
  assert.deepEqual(s.removed,[45]);
  assert.equal(await s.job(),null);
});
test('switching away before tab creation defers only automatic visible searches',async()=>{
  const s=setup();
  s.mode='visible';
  const pending=s.start('visible');
  s.activeId=99;
  const deferred=await pending;
  assert.equal(deferred.error,'busy');
  assert.ok(deferred.waitMs>0);
  assert.equal((await s.start('click')).error,'inactive');
  assert.equal(s.created.length,0);
  assert.equal(s.session.lastOpen,undefined);
  assert.equal(s.session.job,undefined);

  s.activeId=12;
  const lookup=s.start('visible'),job=await s.job();
  await s.call({type:'select',token:job.token,choice:{...offer,carrier:offer.seller}});
  await s.call({type:'result',token:job.token,offer});
  assert.equal((await lookup).offer.cash,694);
  assert.equal(s.created.length,1);
});
test('visible checks respect the gap between background tabs and verification pause',async()=>{
  const s=setup();
  s.mode='visible';
  s.session.lastOpen=Date.now();
  const waiting=await s.start('visible');
  assert.equal(waiting.error,'busy');
  assert.ok(waiting.waitMs>0 && waiting.waitMs<=2500);
  s.session.lastOpen=0;
  const lookup=s.start('visible'),job=await s.job();
  await s.call({type:'result',token:job.token,error:'blocked'});
  const blocked=await lookup;
  assert.ok(blocked.until>Date.now());
  assert.equal((await s.start('visible')).until,blocked.until);
  assert.equal(s.created.length,1);
});
test('visible queue pauses on a lookup redirected outside site access',async()=>{
  const s=setup();
  s.mode='visible';
  const lookup=s.start('visible');
  await s.job();
  s.session.job.until=1;
  await s.alarm({name:'lookup-timeout'});
  assert.equal((await lookup).error,'blocked');
  assert.equal((await s.start('visible')).error,'blocked');
  assert.equal(s.created.length,1);
  assert.deepEqual(s.removed,[]);
});
test('a timeout reported by the Flights page does not pause the other cabins',async()=>{
  const s=setup();
  s.mode='visible';
  const lookup=s.start('visible'),job=await s.job();
  await s.call({type:'result',token:job.token,error:'timeout'});
  assert.equal((await lookup).error,'timeout');
  assert.equal(s.session.pause,undefined);
  assert.deepEqual(s.removed,[45]);
});
const owner={...seats,tab:{id:12,active:true,windowId:8}};
const pageBase='https://www.google.com/travel/flights/';
async function priced(s,query,resultPage,resultsPage=pageBase+'search?tfs=chosen') {
  const pending=s.call({type:'lookup',trigger:'click',q:query},owner);
  const job=await s.job();
  await s.call({type:'select',token:job.token,choice:{...offer,carrier:offer.seller},page:resultsPage});
  await s.call({type:'result',token:job.token,offer,page:resultPage});
  return await pending;
}
test('the click opens the stored itinerary in its own active tab without running another search',async()=>{
  const s=setup(),premium={...q,cabin:'premium'};
  const quote=await priced(s,premium,pageBase+'booking?tfs=selected&tfu=flight&authuser=123&gl=GB#other');
  assert.equal(quote.link,undefined);
  assert.equal(s.created.length,1);
  assert.equal((await s.call({type:'openComparison',q:premium,expires:quote.expires,url:'https://invalid.example/'},owner)).ok,true);
  const opened=s.created[1],url=new URL(opened.url);
  assert.equal(opened.active,true);
  assert.equal(opened.openerTabId,12);
  assert.equal(opened.windowId,8);
  assert.equal(url.origin+url.pathname,pageBase+'booking');
  assert.equal(url.searchParams.get('tfs'),'selected');
  assert.equal(url.searchParams.get('tfu'),'flight');
  assert.equal(url.searchParams.get('curr'),'USD');
  assert.equal(url.searchParams.has('authuser'),false);
  assert.equal(url.hash,'');
  assert.equal(s.created.length,2);
  assert.deepEqual(s.removed,[45]);
  assert.equal(await s.job(),null);
});
test('a missing itinerary falls back to its exact cabin search and rejects unsafe destinations',async()=>{
  const s=setup(),premium={...q,cabin:'premium'};
  const quote=await priced(s,premium,'https://www.google.com.evil.invalid/travel/flights/booking?tfs=wrong',pageBase+'search?tfs=premium');
  const open={type:'openComparison',q:premium,expires:quote.expires};
  assert.equal((await s.call(open,owner)).ok,true);
  assert.equal(new URL(s.created[1].url).searchParams.get('tfs'),'premium');
  assert.equal((await s.call(open,{...owner,tab:{id:12,active:false}})).error,'invalid');
  assert.equal((await s.call({...open,q},owner)).error,'expired');
  assert.equal((await s.call({...open,expires:1},owner)).error,'expired');
  const priceKey=Object.keys(s.session).find(k=>k.startsWith('price:'));
  s.session[priceKey].link='https://www.google.com/travel/flights/other?tfs=bad';
  assert.equal((await s.call(open,owner)).error,'missing');
  assert.equal(s.created.length,2);
});
test('without a reusable URL, open the requested route and cabin on Google Flights',async()=>{
  const s=setup(),premium={...q,cabin:'premium'};
  const quote=await priced(s,premium,null,null);
  const res=await s.call({type:'openComparison',q:premium,expires:quote.expires},owner);
  assert.equal(res.ok,true);
  const url=new URL(s.created[1].url);
  assert.equal(url.origin,'https://www.google.com');
  assert.equal(url.pathname,'/travel/flights');
  assert.match(url.searchParams.get('q'),/JFK to HKG on 2027-01-07 Premium economy nonstop/);
});
test('an immediately loaded Google tab can identify its job without an intermediate navigation',async()=>{
  const s=setup();
  let resolve;
  const early=new Promise(r=>resolve=r);
  s.onCreate=()=>resolve(s.job());
  const lookup=s.start();
  const job=await early;
  assert.equal(job.tab,45);
  assert.equal(job.owner,12);
  assert.equal(s.created.length,1);
  assert.equal(s.created[0].active,false);
  assert.match(s.created[0].url,/^https:\/\/www\.google\.com\/travel\/flights\?/);
  await s.call({type:'result',token:job.token,error:'unknown'});
  assert.equal((await lookup).error,'unknown');
  assert.deepEqual(s.removed,[45]);
});

// Replay a real regional route through the unmodified extension scripts with
// simulated tab events, Google Flights labels, and the native award tooltip.
test('visible award to airline price, automatic fee, tab cleanup and itinerary link', {timeout:11000}, async t=>{
  const {parseHTML}=require('linkedom');
  const pause=require('node:timers/promises').setTimeout;
  const s=setup();
  s.mode='visible';
  const {window,document}=parseHTML('<html><body><table><tr>'+
    '<td data-col-id="date">Jan 7, 2027</td><td data-col-id="source">Atmos</td>'+
    '<td data-col-id="departs"><span data-slot="airport-code-badge">LGA</span></td>'+
    '<td data-col-id="arrives"><span data-slot="airport-code-badge">CAE</span></td>'+
    '<td data-col-id="economy"><button class="st-cabin-badge-host">'+
    '<div data-slot="cabin-price-badge" data-state="closed" data-grace-area-trigger=""><span>Direct</span><span>4.5k</span></div>'+
    '</button></td></tr></table></body></html>');
  const badge=document.querySelector('[data-slot="cabin-price-badge"]');
  badge.getBoundingClientRect=()=>({top:30,bottom:60,left:12,right:130,width:118,height:30});
  document.hidden=false;
  document.hasFocus=()=>true;
  badge.addEventListener('focus',()=>{
    badge.dataset.state='instant-open';
    badge.parentElement.insertAdjacentHTML('beforeend','<div data-reka-popper-content-wrapper=""><span class="simple-tooltip__row"><span>4,500 pts</span><span>+ $25.60 USD</span></span></div>');
  });
  badge.addEventListener('blur',()=>{
    badge.dataset.state='closed';
    document.querySelector('[data-reka-popper-content-wrapper]')?.remove();
  });
  const storage={local:{get:async()=>({mode:'visible'})},onChanged:{addListener(){}}};
  const ui=vm.createContext({document,window,chrome:{storage,runtime:{sendMessage:msg=>s.call(msg,owner)}},
    innerWidth:1440,innerHeight:850,URL,AbortController,FocusEvent:window.Event,PointerEvent:window.Event,
    MutationObserver:window.MutationObserver,setTimeout,clearTimeout,setInterval(){}});
  const run=(ctx,...files)=>files.map(file=>vm.runInContext(read(file),ctx,{filename:file})).at(-1);
  const label='From 379 US dollars. Nonstop flight with American. Operated by Republic Airways as American Eagle. Leaves LaGuardia Airport at 12:29 PM on Thursday, January 7 and arrives at Columbia Metropolitan Airport at 2:47 PM on Thursday, January 7. Total duration 2 hr 18 min. Select flight';
  const listing='<div role="combobox"><span aria-label="Change ticket type."></span>One way</div>'+
    '<div role="combobox"><span aria-label="Change seating class."></span>Economy (include Basic)</div>'+
    '<input aria-label="Where from? New York LGA"><input aria-label="Where to? Columbia CAE">'+
    '<input aria-label="Departure" value="Thu, Jan 7"><button aria-label="1 passenger"></button>'+
    '<div aria-label="Track prices from New York to Columbia departing 2027-01-07"></div>'+
    '<div role="link" aria-label="'+label+'"></div>';
  const flights=parseHTML('<html><body>'+listing+'</body></html>').document;
  flights.hidden=true;
  const location={href:pageBase+'search?tfs=regional'};
  const show=()=>{for(const e of flights.querySelectorAll('*'))e.getClientRects=()=>[{}];};
  show();
  flights.querySelector('[role="link"]').onclick=()=>{
    location.href=pageBase+'booking?tfs=regional';
    flights.body.innerHTML='<p>One wayEconomy (include Basic) 1 passenger Selected flights Track prices Thu, Jan 7 12:29 PM – 2:47 PM AmericanOperated by Republic Airways as American Eagle 2 hr 18 min LGA–CAE Nonstop Booking options</p>'+
      '<div>Book with AmericanAirline<button aria-label="Continue to book with American, Main Cabin for 379 US dollars">Continue</button></div>';
    show();
  };
  const bg=vm.createContext({document:flights,location,URL,setTimeout,clearTimeout,
    chrome:{runtime:{sendMessage:msg=>s.call(msg,{...google,url:location.href})}}});
  s.onCreate=()=>{
    if(!s.created.at(-1).active) run(bg,'core.js','fares.js','flights.js');
  };
  run(ui,'core.js','content.js');
  await pause(0); // Let the initial storage read install the badges.
  const chip=badge.querySelector('.pl-rate');
  assert.ok(chip);
  const end=Date.now()+8500;
  while(chip?.dataset.status!=='priced' && Date.now()<end)await pause(50);
  assert.equal(chip?.textContent,'7.85¢');
  assert.match(chip.getAttribute('aria-label'),/\$379 USD · American.*after \$25\.60 in award fees/);
  assert.equal(s.created.length,1);
  assert.equal(new URL(s.created[0].url).searchParams.get('q'),'One way flights from LGA to CAE on 2027-01-07 Economy nonstop');
  assert.deepEqual(s.removed,[45]);
  const click=new window.Event('click',{bubbles:true,cancelable:true});
  Object.defineProperty(click,'isTrusted',{value:true});
  chip.dispatchEvent(click);
  await pause(50);
  assert.equal(s.created[1]?.active,true);
  assert.ok(s.created[1]?.url.startsWith(pageBase+'booking?tfs=regional&'));
});
