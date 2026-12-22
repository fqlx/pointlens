// Only observe the exact booking page opened by the user. Never select
// a result, expand a control, follow a booking link, or alter the page.
import {
  blocked,
  loading,
  directOffer,
  detailsCheck,
  expandedOffer,
  type DetailsCheck,
} from './fares.ts';
import type { Verification } from './types.ts';

function observe({ q, choice, until, token }: Verification) {
  const page = location.href;
  let check: DetailsCheck | undefined;
  let previous = '',
    since = 0;
  let timer: ReturnType<typeof setTimeout>;
  function stop() {
    clearTimeout(timer);
    window.removeEventListener('pagehide', stop);
  }
  function inspect() {
    const now = Date.now();
    if (now >= until || page !== location.href || !chrome.runtime?.id || blocked(document))
      return stop();
    const ready = !loading(document);
    const offer =
      ready &&
      (directOffer(document, q, choice) ?? (check && expandedOffer(document, q, choice, check)));
    // A user may expand details on a fare whose cabin wasn't on the seller card.
    if (ready && !offer) check = detailsCheck(document, q, choice) ?? check;
    const signature = offer ? JSON.stringify(offer) : '';
    if (signature !== previous) {
      previous = signature;
      since = now;
    }
    if (offer && now - since >= 750) {
      stop();
      void chrome.runtime.sendMessage({ type: 'confirm', token, offer }).catch(() => {});
      return;
    }
    timer = setTimeout(inspect, offer ? 400 : 650);
  }
  window.addEventListener('pagehide', stop);
  inspect();
}
void chrome.runtime
  .sendMessage({ type: 'identify' })
  .then((job) => {
    if (job?.token && job.choice && job.until > Date.now()) observe(job);
  })
  .catch(() => {});
