// No access to other Google pages or to any airline checkout.
// Only an inactive comparison tab identified by the extension worker proceeds.
(async()=>{
  'use strict';
  const ask=msg=>chrome.runtime.sendMessage(msg);
  const job=await ask({type:'identify'}).catch(()=>null);
  if (!job?.token || !PointLens.valid(job.q)) return;
  const {token,q,until}=job;
  let choice=job.choice, last='', since=0, stop=false, cabinMenu='closed';
  async function end(error,offer){
    if (stop) return;
    stop=true;
    await ask({type:'result',token,error,offer,page:globalThis.location?.href}).catch(()=>{});
  }
  const takeover=()=>end('cancelled');
  // On navigation the new document can report visibility before Chrome
  // finishes assigning it to the inactive tab. Only operate while hidden.
  const startupUntil=Date.now()+1800;
  let observedHidden=false;
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)takeover();});
  for (const type of ['pointerdown','keydown']) document.addEventListener(type,e=>{if(e.isTrusted)takeover();},true);
  async function step(){
    if (stop) return;
    if (Date.now()>until-3000) return end(choice?'unknown':'timeout');
    if (!document.hidden) {
      if (!observedHidden && !document.hasFocus?.() && Date.now()<startupUntil) {
        setTimeout(()=>step().catch(()=>end('unknown')),150);
        return;
      }
      return takeover();
    }
    observedHidden=true;
    const text=document.body?.innerText||'';
    if (/unusual traffic|verify you are human|not a robot|before you continue to google/i.test(text) ||
        document.querySelector('iframe[src*="recaptcha"]')) return end('blocked');
    if (!choice && q.cabin==='premium' && cabinMenu!=='selected' &&
        !FlightView.matchesQuery(document,q)) {
      if (cabinMenu==='closed' && FlightView.matchesQuery(document,{...q,cabin:'economy'})) {
        cabinMenu='open';
        document.querySelector('[aria-label="Change seating class."]').closest('[role="combobox"]').click();
      } else if (cabinMenu==='open') {
        const options=document.querySelectorAll('[role="listbox"][aria-label="Select your preferred seating class."] [role="option"]');
        const premium=[...options].find(n=>n.getClientRects().length && n.innerText.trim()===PointLens.cabins.premium);
        if (premium) {
          cabinMenu='selected';
          premium.click();
        }
      }
    } else if (!choice) {
      const candidate=FlightView.choose(document,q);
      if (candidate) {
        const sig=JSON.stringify(candidate.choice);
        if (sig!==last) {last=sig;since=Date.now();}
        else if (Date.now()-since>=1300) {
          choice=candidate.choice;
          const answer=await ask({type:'select',token,choice,page:globalThis.location?.href});
          if (stop || !document.hidden) return takeover();
          if (!answer?.ok) return end('unknown');
          // Select one result only. Never follow a booking or checkout button.
          if (!candidate.node.isConnected || candidate.node.getAttribute('role')!=='link' ||
             !FlightView.matchesQuery(document,q) ||
             JSON.stringify(FlightView.parseChoice(candidate.node.getAttribute('aria-label'),q))!==sig)
            return end('unknown');
          candidate.node.click();
          last='';
        }
      } else last='';
    } else {
      const offer=FlightView.directOffers(document,q,choice)[0];
      if (offer) {
        const sig=JSON.stringify(offer);
        if (last!==sig){last=sig;since=Date.now();}
        else if (Date.now()-since>=950) return end(null,offer);
      } else last='';
    }
    if(!stop) setTimeout(()=>step().catch(()=>end('unknown')),350);
  }
  await step().catch(()=>end('unknown'));
})();
