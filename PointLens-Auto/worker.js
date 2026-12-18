'use strict';
importScripts('core.js');
const P=globalThis.PointLens, session=chrome.storage.session;
const seats=url=>/^https:\/\/(?:www\.)?seats\.aero\//.test(url||'');
const flight=url=>/^https:\/\/www\.google\.com\/travel\/flights(?:\/|[?#]|$)/.test(url||'');
const current=async()=> (await session.get('job')).job;
let lock=Promise.resolve(),timer;
function ordered(fn){
  const run=lock.then(fn);
  lock=run.catch(()=>{});
  return run;
}
// There is at most one lookup. Release the tab synchronously on takeover, even
// when its event is queued behind a pending storage read or tabs.get().
let managed;
function release(tab,error){
  if(managed && managed.tab===tab) managed.interrupted=error;
}
// Keep only the public itinerary and display parameters from the comparison.
// Seats pages get an expiry to identify the quote, never a URL to supply or change.
function itinerary(url) {
  if(!flight(url)) return;
  try {
    const page=new URL(url);
    if(!/^\/travel\/flights\/(booking|search)\/?$/.test(page.pathname) ||
       !page.searchParams.get('tfs')) return;
    const link=new URL(page.origin+page.pathname);
    for(const key of ['tfs','tfu','tft']) {
      const v=page.searchParams.get(key);
      if(v) link.searchParams.set(key,v);
    }
    link.searchParams.set('curr','USD');
    link.searchParams.set('gl','US');
    link.searchParams.set('hl','en');
    return link.href;
  } catch { return; }
}
const publicQuote=({offer,expires})=>({offer,expires});
async function openComparison(req,sender,reply) {
  if(!P.valid(req.q) || !sender.tab.active) return reply({error:'invalid'});
  const key='price:'+P.key(req.q);
  const cached=(await session.get(key))[key];
  if(!cached?.offer || cached.expires!==req.expires || !(cached.expires>Date.now()))
    return reply({error:'expired'});
  const url=cached.link ? itinerary(cached.link) : P.googleURL(req.q,false);
  if(!url) return reply({error:'missing'});
  await chrome.tabs.create({active:true,windowId:sender.tab.windowId,openerTabId:sender.tab.id,url});
  return reply({ok:true});
}
async function finish(job,result,leaveOpen=false){
  if (!job || (await current())?.token!==job.token) return;
  clearTimeout(timer);
  await session.remove('job');
  chrome.alarms.clear('lookup-timeout').catch(()=>{});
  const owner=managed && managed.token===job.token && managed.tab===job.tab ? managed : null;
  const tab=!leaveOpen && owner && !owner.interrupted && job.tab!==job.owner
    ? await chrome.tabs.get(job.tab).catch(()=>null) : null;
  if(owner) managed=undefined;
  if(owner?.interrupted) result={error:owner.interrupted};
  else if(tab?.active || tab?.pinned) result={error:'cancelled'};
  else if(tab && ((!tab.url && result.error!=='blocked') || flight(tab.url)))
    await chrome.tabs.remove(job.tab).catch(()=>{});
  if (result.offer) await session.set({[job.key]:result});
  if (result.error==='blocked') {
    result.until=Date.now()+15*60000;
    await session.set({pause:result.until});
  }
  owner?.reply(result.offer?publicQuote(result):result);
}
// A silent tab may have redirected to verification outside our site access.
// An explicit timeout from the Flights page is just one unavailable fare.
const silentTimeout=job=>finish(job,{error:job.trigger==='visible'?'blocked':'timeout'});
async function lookup(req,sender,reply){
  const {from,to,date,cabin,stops}=req.q||{};
  const q={from,to,date,cabin,stops};
  if (!P.valid(q) || !['visible','hover','click'].includes(req.trigger)) return reply({error:'invalid'});
  const key='price:'+P.key(q);
  const data=await session.get([key,'pause','lastOpen']);
  const {mode='click'}=await chrome.storage.local.get('mode');
  if (mode==='off' || (['hover','visible'].includes(req.trigger) && mode!==req.trigger)) return reply({error:'off'});
  if (data[key]?.expires>Date.now()) return reply(publicQuote(data[key]));
  if (data.pause>Date.now()) return reply({error:'blocked',until:data.pause});
  if (await current()) return reply({error:'busy',waitMs:1200});
  const waitMs=(data.lastOpen||0)+2500-Date.now();
  if(waitMs>0) return reply({error:'busy',waitMs});
  const owner=await chrome.tabs.get(sender.tab.id);
  // The user can switch tabs between the visibility check and this lookup.
  // No search started, so leave the visible row queued until Seats regains focus.
  if(!owner.active) return reply(req.trigger==='visible'?{error:'busy',waitMs:400}:{error:'inactive'});
  // Start the actual search directly. The ordered message queue holds any
  // early Flight tab identification request until its job is stored.
  const tab=await chrome.tabs.create({active:false,windowId:owner.windowId,openerTabId:owner.id,
    url:P.googleURL(q)});
  if(tab.active || tab.pinned || tab.id===owner.id) return reply({error:'cancelled'});
  const job={q,key,trigger:req.trigger,tab:tab.id,owner:owner.id,until:Date.now()+26000,token:crypto.randomUUID()};
  managed={tab:job.tab,token:job.token,reply};
  try{
    await session.set({job,lastOpen:Date.now()});
    if(managed.interrupted) return finish(job,{error:managed.interrupted},true);
    timer=setTimeout(()=>ordered(()=>silentTimeout(job)),26500);
    chrome.alarms.create('lookup-timeout',{when:job.until+1000});
  }catch{
    if ((await current().catch(()=>null))?.token===job.token) return finish(job,{error:'failed'});
    // Storage failed before this job could be recorded. Never leave the
    // source waiting indefinitely or close a tab the user might now own.
    managed=undefined;
    reply({error:'failed'});
  }
}
async function handle(msg,sender,reply){
  if (seats(sender.url)&&sender.tab && msg.type==='lookup') return lookup(msg,sender,reply);
  if (seats(sender.url)&&sender.tab && msg.type==='openComparison') return openComparison(msg,sender,reply);
  const job=await current();
  if (sender.url===chrome.runtime.getURL('popup.html') && msg.type==='clear'){
    if (job) await finish(job,{error:'off'});
    const keys=Object.keys(await session.get(null)).filter(k=>k.startsWith('price:'));
    await session.remove(keys);
    await chrome.storage.local.set({cleared:Date.now()});
    return reply({ok:true});
  }
  if (!job || !flight(sender.url) || sender.tab?.id!==job.tab || job.until<Date.now()) return reply(null);
  if (sender.tab.active) {await finish(job,{error:'cancelled'},true);return reply(null);}
  if (msg.type==='identify') return reply(job);
  if (msg.token!==job.token) return reply(null);
  if (msg.type==='select' && !job.choice){
    const {time,stops,carrier}=msg.choice||{};
    if (!/^\d{1,2}:\d\d [AP]M$/.test(time) || !Number.isInteger(stops) || stops<0 ||
        stops>job.q.stops || typeof carrier!=='string' || carrier.length>100) return reply(null);
    const search=itinerary(msg.page)||itinerary(sender.url);
    const firstClass=job.q.cabin==='business' && msg.choice.firstClass===true;
    await session.set({job:{...job,search,choice:{time,stops,carrier,firstClass}}});
    return reply({ok:true});
  }
  if (msg.type==='result'){
    const o=msg.offer;
    const valid=job.choice && o && o.time===job.choice.time && o.stops===job.choice.stops &&
      Number.isFinite(o.cash) && o.cash>0 && o.cash<1e6 &&
      typeof o.seller==='string' && o.seller.length>0 && o.seller.length<=65 &&
      typeof o.fare==='string' && o.fare.length<=80;
    const error=['blocked','timeout','unknown','cancelled'].includes(msg.error)?msg.error:'unknown';
    const link=itinerary(msg.page)||itinerary(sender.url)||job.search;
    await finish(job,valid?{offer:{cash:o.cash,seller:o.seller,fare:o.fare,time:o.time,stops:o.stops},link,expires:Date.now()+900000}:
      {error},error==='cancelled');
    return reply({ok:true});
  }
  reply(null);
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if (sender.id!==chrome.runtime.id || sender.frameId>0 || !msg) return false;
  if (flight(sender.url) && sender.tab && (sender.tab.active ||
      (msg.type==='result' && msg.error==='cancelled' && msg.token===managed?.token)))
    release(sender.tab.id,'cancelled');
  ordered(()=>handle(msg,sender,reply)).catch(()=>reply({error:'failed'}));
  return true;
});
chrome.tabs.onActivated.addListener(({tabId})=>{
  release(tabId,'cancelled');
  return ordered(async()=>{
    const job=await current();
    if (job?.tab===tabId) await finish(job,{error:'cancelled'},true);
  });
});
chrome.tabs.onRemoved.addListener(id=>{
  release(id,'closed');
  return ordered(async()=>{
    const job=await current();
    if (job?.tab===id) await finish(job,{error:'closed'},true);
    else if (job?.owner===id) await finish(job,{error:'off'});
  });
});
chrome.storage.onChanged.addListener((change,area)=>{
  if(area==='local' && change.mode) ordered(async()=>{
    const job=await current();
    if(change.mode.newValue==='off' || (job?.trigger==='visible' && change.mode.newValue!=='visible'))
      await finish(job,{error:'off'});
  });
});
chrome.alarms.onAlarm.addListener(a=>{
  if (a.name==='lookup-timeout') ordered(async()=>{
    const job=await current();
    if(job && job.until<=Date.now()) await silentTimeout(job);
  });
});
