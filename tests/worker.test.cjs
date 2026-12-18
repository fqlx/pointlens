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
    storage:{local:{async get(){return {mode:s.mode};}},session:{
      async set(values){Object.assign(session,values);},
      async get(){return {...session};},
      async remove(keys){for(const k of [keys].flat()) delete session[k];}
    },onChanged:event('change')},
    runtime:{id:'ext',getURL:file=>'chrome-extension://ext/'+file,onMessage:event('message')},
    tabs:{
      async get(id){return {id,active:id===s.activeId,windowId:8};},
      async create(opts){s.created.push(opts);return {id:45};},
      async update(id,opts){s.url=opts.url;},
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
  assert.equal(new URL(s.url).hostname,'www.google.com');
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
    assert.equal((await lookup).error,close?'cancelled':'timeout');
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
  for(const file of [m.background.service_worker,m.action.default_popup,...Object.values(m.icons),'pending.html'])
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
  assert.equal((await s.start('click')).error,'cancelled');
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
