(() => {
  'use strict';
  const P = globalThis.PointLens;
  const badgeSelector = '[data-slot="cabin-price-badge"]';
  const records=new Map(), answers=new Map(), pending=new Set();
  let probe=null;
  let mode='click',epoch=0,scanTimer,float,active,hoverTimer,lookupTimer,leaveTimer;
  const attempted=new Set();
  let queueTimer,settleUntil=0,waitUntil=0,pausedUntil=0;
  const viewport=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
    for(const entry of entries) {
      const r=records.get(entry.target);
      if(r) r.inView=entry.isIntersecting && entry.intersectionRatio>0;
    }
    schedule();
  },{threshold:[0,0.01]}):null;
  function canStart() {
    return mode==='visible' && !document.hidden && document.hasFocus();
  }
  function schedule(settle=false) {
    if(settle) settleUntil=Date.now()+400;
    if(!canStart() || queueTimer) return;
    queueTimer=setTimeout(nextVisible,Math.max(70,settleUntil-Date.now()));
  }
  function position(r) {
    if((viewport && !r.inView) || !r.badge.isConnected || !r.chip.isConnected || records.get(r.badge)!==r) return;
    const a=r.badge.getBoundingClientRect();
    if(a.width<=0 || a.height<=0 || a.bottom<=0 || a.right<=0 || a.top>=innerHeight || a.left>=innerWidth) return;
    if(r.badge.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})===false) return;
    if(queryFor(r.badge)?.id===r.id) return {r,top:a.top,left:a.left};
  }
  function nextVisible() {
    queueTimer=null;
    if(!canStart()) return;
    if(Date.now()<settleUntil) return schedule();
    // Rebuild the shortlist after each response. Scrolling and sorting can
    // remove rows or reuse the same badge for a completely different fare.
    const rows=[];
    for(const r of records.values()) {
      const wantCash=!attempted.has(r.key) && !value(r).entry;
      const wantFee=!r.feeChecked && r.award?.fee==null &&
        (r.badge.hasAttribute('data-grace-area-trigger') || !!r.badge.closest('button.st-cabin-badge-host'));
      if(!wantCash && !wantFee) continue;
      const pos=position(r);
      if(pos) rows.push({...pos,wantCash,wantFee});
    }
    rows.sort((a,b)=>a.top-b.top || a.left-b.left);
    // Local award fees belong to individual badges. Only cash searches share a key.
    const cash=rows.find(item=>item.wantCash);
    if(cash && !pending.size && pausedUntil<=Date.now()) {
      if(Date.now()>=waitUntil) lookup(cash.r,'visible');
      else if(!queueTimer) queueTimer=setTimeout(nextVisible,waitUntil-Date.now());
    }
    if(probe || active) return;
    const fee=rows.find(({wantFee,r})=>wantFee && r.badge.getAttribute('data-state')==='closed' &&
      !r.badge.closest('button')?.contains(document.activeElement));
    if(fee && !document.querySelector('[data-grace-area-trigger][data-state$="open"],[role="dialog"][aria-modal="true"]'))
      readVisibleFee(fee.r);
  }
  const el = (tag,text,cls) => {
    const node = document.createElement(tag);
    if (text) node.textContent=text;
    if (cls) node.className=cls;
    return node;
  };
  function tell(node,text) {
    if (node.textContent !== text) node.textContent=text;
  }
  function queryFor(badge) {
    const row = badge.closest('tr');
    if (!row) return;
    const col = name => row.querySelector('td[data-col-id="'+name+'"]');
    const airport = name => col(name)?.querySelector('[data-slot="airport-code-badge"]')?.textContent.trim();
    const q = {
      from:airport('departs'), to:airport('arrives'), date:P.day(col('date')?.textContent),
      cabin:badge.closest('td')?.getAttribute('data-col-id'), stops:P.stops(badge.children[0]?.textContent)
    };
    const points = P.points(badge.children[1]?.textContent);
    if (!P.valid(q) || !points) return;
    const program = col('source')?.textContent.trim() || '';
    const key = P.key(q);
    return {q,points,key,id:JSON.stringify([key,program,points])};
  }
  const problems={
    unknown:'No matching airline seller confirmed.',timeout:'No matching fare confirmed in time.',
    blocked:'Google Flights unavailable or needs verification. Searches paused for 15 minutes.',
    cancelled:'The comparison tab became active. Leave it in the background and retry.',
    closed:'The comparison tab closed before a fare was confirmed. Click Retry to check again.',
    inactive:'Return to this Seats.aero tab and click Retry.',
    busy:'Another lookup just started. Try again shortly.',
    invalid:'Check the airports and date.',failed:'Search unavailable. Check Google Flights site access.',
    off:'Searches paused in PointLens.'
  };
  function value(r) {
    const cached=answers.get(r.key);
    const entry=cached?.expires>Date.now()?cached:null;
    const offer=entry?.offer, seen=r.award;
    const points=seen?.points || r.points, charge=seen?.fee??null;
    const cents=offer?P.cpp(offer.cash,charge,points).toFixed(2)+'¢':'';
    return {charge,cents,offer,entry};
  }
  function state(r,v) {
    if (v.cents) return [v.cents+(v.charge==null?'*':''),'priced'];
    if (mode==='off') return ['Off','empty'];
    if (pending.has(r.key)) return ['…','loading'];
    if (mode==='visible' && pausedUntil>Date.now()) return ['Pause','empty'];
    if (v.entry?.error) return [v.entry.error==='blocked'?'Pause':'Retry','empty'];
    if (mode==='visible' && attempted.has(r.key)) return ['Retry','empty'];
    return [mode==='click'?'Check $':'¢/pt','ready'];
  }
  function detail(r,v) {
    const {offer,entry}=v;
    if (!offer) {
      if (mode==='off') return [problems.off];
      if (pending.has(r.key)) return ['Checking Google Flights…','Looking for an airline seller in USD.'];
      if (mode==='visible' && pausedUntil>Date.now()) return [problems.blocked];
      if (entry?.error) return [problems[entry.error]||problems.failed,'No price used.'];
      if (mode==='visible') return attempted.has(r.key)?['Click Retry for a fresh comparison.']:
        ['Queued for Google Flights.','Visible awards are checked one at a time.'];
      return [mode==='hover'?'Hover to compare a cash fare.':'Click Check $ to compare a cash fare.',
        'One Google Flights tab will open in the background.'];
    }
    const fee=v.charge==null?'before fees · USD fee unavailable':'after '+P.money(v.charge)+' in award fees';
    const stops=offer.stops===0?'Nonstop':offer.stops+(offer.stops===1?' stop':' stops');
    const description=[offer.time,stops,offer.fare||P.cabins[r.q.cabin]].join(' · ');
    return [P.money(offer.cash)+' USD · '+offer.seller,v.cents+'/pt · '+fee,description,
      r.linkError?'Could not open Google Flights. Try again.':'Open Google Flights · flight may differ'];
  }
  async function lookup(r,trigger) {
    if (pending.has(r.key) || mode==='off' || !r.badge.isConnected ||
        queryFor(r.badge)?.id!==r.id || document.hidden || value(r).offer) return;
    const curr=epoch;
    pending.add(r.key);repaint();
    let result;
    try { result=await chrome.runtime.sendMessage({type:'lookup',trigger,q:r.q}); }
    catch { result={error:'failed'}; }
    if (curr!==epoch) return;
    pending.delete(r.key);
    if (mode==='visible' && result?.error==='busy') {
      // The worker has not sent a search. Another tab may own the lookup.
      waitUntil=Date.now()+(result.waitMs||1200);
    } else if (result?.error!=='off') {
      if (trigger==='visible') attempted.add(r.key);
      if (result?.error==='blocked') pausedUntil=result.until || Date.now()+900000;
      if (!result?.offer) result={error:result?.error||'unknown',expires:Date.now()+60000};
      answers.set(r.key,result);
    }
    repaint();
    schedule();
  }
  function readTooltip(r) {
    const ids=(r.badge.getAttribute('aria-describedby')||'').trim().split(/\s+/).filter(Boolean);
    const root = r.badge.closest('button')?.querySelector('[data-reka-popper-content-wrapper]') ||
      ids.map(id=>document.getElementById(id)).map(n=>n?.closest('[data-reka-popper-content-wrapper]')||n)
        .find(n=>n?.querySelector('.simple-tooltip__row,[data-dismissable-layer]'));
    if(!root || r.badge.getAttribute('data-state')==='closed' || queryFor(r.badge)?.id!==r.id) return null;
    // Explore uses a plain flex row, Quick Compare may also have a named row.
    // Only attach to the visible row whose first child holds the award points.
    const row = root?.querySelector('.simple-tooltip__row') ||
      Array.from(root?.querySelectorAll('[data-dismissable-layer] > span') || []).find(node=>
        !node.classList.contains('pl-summary') && /[0-9]\s*(?:pts?\.?|points|miles)$/i.test(node.firstElementChild?.textContent.trim() || ''));
    if (!row) return null;
    const pts = P.points(row.children[0]?.textContent);
    // Use the precision of the abbreviated badge, e.g. 36.3k for 36,250.
    const compact=r.badge.children[1]?.textContent.trim().match(/(?:\.(\d+))?([km])$/i);
    const unit=compact ? (/m/i.test(compact[2])?1e6:1000)/10**(compact[1]?.length||0) : 1;
    if(!pts || Math.abs(pts-r.points)>unit/2) return null;
    const raw=row.children[1]?.textContent;
    const unknown=/unknown|unavailable|not (?:available|provided|reported|included)/i.test(row.textContent) ||
      [...row.parentElement.children].some(node=>!node.classList.contains('pl-summary') &&
        /(?:taxes|fees).{0,16}(?:unknown|unavailable|not (?:available|provided|reported|included))/i.test(node.textContent));
    const fee=unknown?null:P.fee(raw);
    // A zero can be a placeholder for unreported taxes. Require an explicit waiver.
    const waived=/^\+?\s*(?:no (?:award |additional )?(?:fees|taxes (?:or|and) fees)|fees waived)\s*$/i.test(raw||'');
    r.award={points:pts,fee:!unknown && waived ? 0 : (fee>0?fee:null)};
    return row;
  }
  function endProbe(completed=false,keepOpen=false) {
    if(!probe) return;
    const {r,host,timer,moved}=probe;
    probe=null;
    clearTimeout(timer);
    r.feeChecked=completed;
    if(!keepOpen && r.badge.isConnected) {
      if(moved) r.badge.dispatchEvent(new PointerEvent('pointerleave',{pointerType:'mouse'}));
      r.badge.dispatchEvent(new FocusEvent('blur'));
    }
    // Let the native closing transition finish without flashing a tooltip.
    const restore=()=>{if(probe?.host!==host) host.removeAttribute('data-pl-reading');};
    if(keepOpen) restore(); else setTimeout(restore,180);
    schedule();
  }
  function readVisibleFee(r) {
    const host=r.badge.closest('button');
    if(!host || typeof FocusEvent!=='function') return;
    const job=probe={r,host,start:Date.now(),moved:false};
    host.setAttribute('data-pl-reading','');
    // Notify only the site's tooltip trigger. Never focus or click a control.
    r.badge.dispatchEvent(new FocusEvent('focus'));
    function check() {
      if(probe!==job) return;
      if(!canStart() || active || !position(r)) return endProbe(false,active===r);
      const row=readTooltip(r);
      const age=Date.now()-job.start;
      if(r.award?.fee!=null || (row && age>=250) || age>=1100) {
        endProbe(true);
        paint(r);
        return;
      }
      // Some tooltips are pointer-only. Use a single local notification.
      if(!row && !job.moved && age>=100 && typeof PointerEvent==='function') {
        job.moved=true;
        const box=r.badge.getBoundingClientRect();
        r.badge.dispatchEvent(new PointerEvent('pointermove',{pointerType:'mouse',
          clientX:box.left+box.width/2,clientY:box.top+box.height/2}));
      }
      job.timer=setTimeout(check,40);
    }
    job.timer=setTimeout(check,35);
  }
  async function activatePrice(r) {
    if(document.hidden || r.opening || !r.badge.isConnected || records.get(r.badge)!==r ||
       queryFor(r.badge)?.id!==r.id) return;
    const {entry,offer}=value(r);
    if(!offer) return lookup(r,'click');
    r.opening=true;
    try {
      const response=await chrome.runtime.sendMessage({type:'openComparison',q:r.q,expires:entry.expires});
      if(response?.error==='expired' && answers.get(r.key)===entry) {
        answers.delete(r.key);
        return lookup(r,'click');
      }
      r.linkError=!response?.ok;
    } catch { r.linkError=true; }
    finally { r.opening=false;paint(r); }
  }
  function priceTarget(node,r) {
    // Do not let the enclosing Seats.aero award button handle a price click.
    node.addEventListener('pointerdown',e=>{e.stopPropagation();if(e.button===0)e.preventDefault();});
    node.addEventListener('click',e=>{
      e.preventDefault();e.stopPropagation();
      if(e.isTrusted) activatePrice(r);
    });
  }
  function summary(container,lines,r,priced) {
    const signature = lines.join('\n');
    if (container.dataset.summary === signature) return;
    container.dataset.summary=signature;
    const first=el('strong',lines[0]);
    if(priced) {
      first.className='pl-price';
      first.setAttribute('role','link');
      first.setAttribute('aria-label',lines[0]+'. Open Google Flights in a new tab.');
      first.tabIndex=0;
      priceTarget(first,r);
      first.addEventListener('keydown',e=>{
        if(e.key!=='Enter' || !e.isTrusted) return;
        e.preventDefault();e.stopPropagation();
        if(!e.repeat) activatePrice(r);
      });
    }
    container.replaceChildren(first,...lines.slice(1).map(line=>el('span',line)));
  }
  function paint(r) {
    if (!r.badge.isConnected || !r.chip.isConnected) return;
    const row = probe?.r===r?null:readTooltip(r);
    const v = value(r);
    const [text,status] = state(r,v);
    tell(r.chip,text);
    r.chip.dataset.status=status;
    const lines=detail(r,v);
    r.chip.setAttribute('aria-label',lines.join('. ')+(v.offer?'. Shift Enter opens Google Flights in a new tab.':'. Shift Enter to check.'));
    if (row) {
      if (r.tip?.parentNode !== row.parentNode) {
        r.tip?.remove();
        r.tip=el('span',null,'pl-summary');
        row.after(r.tip);
      }
      summary(r.tip,lines,r,!!v.offer);
    } else if (r.tip) {
      r.tip.remove();
      r.tip=null;
    }
    if (active !== r) return;
    if (row || !r.showFloat) { float?.remove(); float=null; return; }
    if (!float) {
      float=el('div',null,'pl-float pl-summary');
      float.setAttribute('role','tooltip');
      float.addEventListener('pointerenter',()=>clearTimeout(leaveTimer));
      float.addEventListener('pointerleave',()=>leave(r));
      float.addEventListener('focusin',()=>clearTimeout(leaveTimer));
      float.addEventListener('focusout',()=>leave(r));
      float.addEventListener('keydown',e=>{if(e.key==='Escape') dismiss();});
      document.body.append(float);
    }
    summary(float,lines,r,!!v.offer);
    float.classList.toggle('pl-interactive',!!v.offer);
    const a = r.badge.getBoundingClientRect(), b = float.getBoundingClientRect();
    float.style.left=Math.max(6,Math.min(innerWidth-b.width-6,a.left+(a.width-b.width)/2))+'px';
    float.style.top=(a.top>b.height+12?a.top-b.height-7:a.bottom+7)+'px';
  }
  function repaint() { records.forEach(paint); }
  function dismiss() {
    clearTimeout(hoverTimer);clearTimeout(lookupTimer);clearTimeout(leaveTimer);
    if (active) active.showFloat=false;
    active=null;
    float?.remove(); float=null;
  }
  function enter(r) {
    clearTimeout(leaveTimer);
    if (active===r) return;
    if(probe) endProbe(false,probe.r===r);
    r.badge.closest('button')?.removeAttribute('data-pl-reading');
    dismiss();
    active=r;
    paint(r);
    if (mode==='hover') lookupTimer=setTimeout(()=>{
      if (active===r && document.hasFocus() && mode==='hover' && !value(r).entry) lookup(r,'hover');
    },850);
    hoverTimer=setTimeout(()=>{if (active===r) {r.showFloat=true;paint(r);}},350);
  }
  function leave(r) {
    if(active!==r) return;
    clearTimeout(lookupTimer);clearTimeout(hoverTimer);clearTimeout(leaveTimer);
    const close=()=>{if(active===r) {dismiss();schedule(true);}};
    if((float || r.tip) && value(r).offer) leaveTimer=setTimeout(close,250);
    else close();
  }
  function decorate(badge,info) {
    const chip=el('span',null,'pl-rate');
    const r={...info,badge,chip};
    const host=badge.closest('button') || badge;
    const controller=new AbortController();
    const options={signal:controller.signal};
    r.controller=controller;
    records.set(badge,r);
    badge.classList.add('pl-fare');
    badge.append(chip);
    viewport?.observe(badge);
    host.addEventListener('pointerenter',e=>{if(e.isTrusted) enter(r);},options);
    host.addEventListener('pointerleave',()=>leave(r),options);
    host.addEventListener('focus',e=>{if(e.isTrusted && document.hasFocus() && host.matches(':focus-visible') && Date.now()-lastKeyboard<1500) enter(r);},options);
    host.addEventListener('blur',()=>leave(r),options);
    host.addEventListener('keydown',event=>{
      if (!event.isTrusted) return;
      if (event.key==='Escape') dismiss();
      if (event.shiftKey && event.key==='Enter') {
        event.preventDefault(); event.stopPropagation();
        if(!event.repeat) activatePrice(r);
      }
    },{...options,capture:true});
    priceTarget(chip,r);
  }
  function remove(r) {
    if(probe?.r===r) endProbe();
    if(active===r) dismiss();
    viewport?.unobserve(r.badge);
    r.controller.abort();
    r.chip.remove();r.tip?.remove();
    r.badge.classList.remove('pl-fare');
    records.delete(r.badge);
  }
  function scan() {
    for (const r of records.values()) {
      if (!r.badge.isConnected || !r.chip.isConnected || queryFor(r.badge)?.id!==r.id) remove(r);
    }
    for (const badge of document.querySelectorAll(badgeSelector)) {
      if (records.has(badge)) continue;
      const info=queryFor(badge);
      if (info) decorate(badge,info);
    }
    repaint();
    schedule();
  }
  const watch = new MutationObserver(list=>{
    if (list.every(m=>m.target.parentElement?.closest('.pl-summary,.pl-rate') ||
        m.target.closest?.('.pl-summary,.pl-rate') ||
        (m.type==='childList' && [...m.addedNodes,...m.removedNodes].every(n=>n.matches?.('.pl-summary,.pl-rate'))))) return;
    if (active) paint(active);
    if (!scanTimer) scanTimer=setTimeout(()=>{scanTimer=null;scan();},100);
  });
  let lastKeyboard=0;
  document.addEventListener('keydown',e=>{if (e.isTrusted && e.key==='Tab') lastKeyboard=Date.now();},true);
  document.addEventListener('visibilitychange',()=>{if (document.hidden) {endProbe();dismiss();}else scan();});
  window.addEventListener('blur',()=>endProbe());
  window.addEventListener('scroll',()=>{endProbe();if(float) dismiss();schedule(true);},{capture:true,passive:true});
  window.addEventListener('resize',()=>schedule(true));
  window.addEventListener('focus',()=>schedule(true));
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area!=='local') return;
    if(changes.mode) {mode=changes.mode.newValue||'click';endProbe();dismiss();}
    if(changes.cleared){
      endProbe();epoch++;answers.clear();pending.clear();attempted.clear();dismiss();
      records.forEach(r=>{r.award=null;r.feeChecked=false;});
    }
    repaint();
    schedule(true);
  });
  chrome.storage.local.get('mode').then(settings=>{
    mode=settings.mode || 'click';
    watch.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['data-col-id','aria-describedby','data-state']});
    schedule(true);
    scan();
    setInterval(()=>{
      if(document.hidden) return;
      repaint();
      if(pausedUntil && pausedUntil<=Date.now()) {
        pausedUntil=0;
        schedule();
      }
    },30000);
  });
})();
