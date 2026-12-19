// Only proceed in the inactive comparison tab identified by the worker.
import * as PointLens from './core.ts';
import * as FlightView from './fares.ts';
import type { SearchJob, Offer, Query } from './types.ts';

type Outcome =
  | { error: 'blocked' | 'timeout' | 'unknown' | 'cancelled' }
  | { error: null; offer: Offer };
type CabinMenu = 'closed' | 'open' | 'selected';

const startupGraceMs = 1_800;
const pollMs = 350;
const choiceStableMs = 1_300;
const offerStableMs = 950;

function isSearchJob(value: unknown): value is SearchJob {
  if (
    !value ||
    typeof value !== 'object' ||
    !('token' in value) ||
    typeof value.token !== 'string' ||
    !value.token ||
    !('until' in value) ||
    typeof value.until !== 'number' ||
    !Number.isFinite(value.until) ||
    !('q' in value) ||
    !PointLens.valid(value.q)
  )
    return false;
  if (!('choice' in value)) return true;
  // Resumed searches carry only the selected itinerary, never its ranking price.
  const choice = value.choice;
  return (
    !!choice &&
    typeof choice === 'object' &&
    'time' in choice &&
    typeof choice.time === 'string' &&
    'carrier' in choice &&
    typeof choice.carrier === 'string' &&
    'stops' in choice &&
    typeof choice.stops === 'number' &&
    Number.isInteger(choice.stops) &&
    choice.stops >= 0 &&
    choice.stops <= value.q.stops &&
    (!('firstClass' in choice) || typeof choice.firstClass === 'boolean')
  );
}

function changeCabin(state: CabinMenu, q: Query): CabinMenu {
  if (state === 'closed' && FlightView.matchesQuery(document, { ...q, cabin: 'economy' })) {
    const picker = document
      .querySelector('[aria-label="Change seating class."]')
      ?.closest<HTMLElement>('[role="combobox"]');
    if (picker) {
      picker.click();
      return 'open';
    }
  } else if (state === 'open') {
    const options = document.querySelectorAll<HTMLElement>(
      '[role="listbox"][aria-label="Select your preferred seating class."] [role="option"]',
    );
    for (const option of options) {
      if (option.getClientRects().length && option.innerText.trim() === PointLens.cabins.premium) {
        option.click();
        return 'selected';
      }
    }
  }
  return state;
}

async function compare(job: SearchJob): Promise<void> {
  const { token, q, until } = job;
  const startupUntil = Date.now() + startupGraceMs;
  let stopped = false;
  let observedHidden = false;
  let cabinMenu: CabinMenu = 'closed';
  let choice = job.choice;
  let details: FlightView.DetailsCheck | undefined;
  let signature = '';
  let since = 0;

  // Require the same itinerary or offer over multiple renders.
  function stable(next: string, duration: number): boolean {
    if (signature !== next) {
      signature = next;
      since = Date.now();
      return false;
    }
    return Date.now() - since >= duration;
  }

  async function end(outcome: Outcome): Promise<void> {
    if (stopped) return;
    stopped = true;
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('pointerdown', onInput, true);
    document.removeEventListener('keydown', onInput, true);
    await chrome.runtime
      .sendMessage({
        type: 'result',
        token,
        ...outcome,
        page: globalThis.location?.href,
      })
      .catch(() => undefined);
  }

  function onVisibility(): void {
    if (!document.hidden) void end({ error: 'cancelled' });
  }

  function onInput(event: Event): void {
    if (event.isTrusted) void end({ error: 'cancelled' });
  }

  function schedule(delay: number): void {
    if (!stopped) setTimeout(() => step().catch(() => end({ error: 'unknown' })), delay);
  }

  async function step(): Promise<void> {
    if (stopped) return;
    if (Date.now() > until - 3_000) return end({ error: choice ? 'unknown' : 'timeout' });
    if (!document.hidden) {
      // A new document can initially appear visible before Chrome finishes
      // assigning it to the inactive tab. Never act on a visible document.
      if (!observedHidden && !document.hasFocus?.() && Date.now() < startupUntil) {
        return schedule(150);
      }
      return end({ error: 'cancelled' });
    }
    observedHidden = true;
    const text = document.body?.innerText ?? '';
    if (
      /unusual traffic|verify you are human|not a robot|before you continue to google/i.test(
        text,
      ) ||
      document.querySelector('iframe[src*="recaptcha"]')
    ) {
      return end({ error: 'blocked' });
    }

    if (choice) {
      const offer = details
        ? FlightView.expandedBusiness(document, q, choice, details)
        : FlightView.directOffers(document, q, choice)[0];
      if (offer) {
        if (stable(JSON.stringify(offer), offerStableMs)) return end({ error: null, offer });
      } else if (!details) {
        const check = FlightView.detailsCheck(document, q, choice);
        if (!check) signature = '';
        else if (stable(JSON.stringify([check.description, check.offer]), offerStableMs)) {
          details = check;
          // This is only the selected itinerary's disclosure, never a booking button.
          check.button.click();
          signature = '';
        }
      } else signature = '';
    } else if (
      q.cabin === 'premium' &&
      cabinMenu !== 'selected' &&
      !FlightView.matchesQuery(document, q)
    ) {
      cabinMenu = changeCabin(cabinMenu, q);
    } else {
      const candidate = FlightView.choose(document, q);
      if (!candidate) signature = '';
      else if (stable(JSON.stringify(candidate.choice), choiceStableMs)) {
        const { node } = candidate;
        choice = candidate.choice;
        const answer: unknown = await chrome.runtime.sendMessage({
          type: 'select',
          token,
          choice: candidate.choice,
          page: globalThis.location?.href,
        });
        if (stopped || !document.hidden) return end({ error: 'cancelled' });
        // The DOM may have changed while waiting for the worker. Only select
        // the same result. Never click a booking or checkout button.
        if (
          !answer ||
          typeof answer !== 'object' ||
          !('ok' in answer) ||
          answer.ok !== true ||
          !node.isConnected ||
          node.getAttribute('role') !== 'link' ||
          !FlightView.matchesQuery(document, q) ||
          JSON.stringify(FlightView.parseChoice(node.getAttribute('aria-label'), q)) !== signature
        ) {
          return end({ error: 'unknown' });
        }
        node.click();
        signature = '';
      }
    }
    schedule(pollMs);
  }

  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('pointerdown', onInput, true);
  document.addEventListener('keydown', onInput, true);
  await step().catch(() => end({ error: 'unknown' }));
}

async function start(): Promise<void> {
  const job: unknown = await chrome.runtime.sendMessage({ type: 'identify' }).catch(() => null);
  if (isSearchJob(job)) await compare(job);
}

void start();
