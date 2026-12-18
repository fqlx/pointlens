import { cabins, cpp, money } from '../core.ts';
import type { LookupError, Mode, Quote } from '../types.ts';
import type { Award, AwardDetails } from './awards.ts';

export type CachedResult = Quote | { error: LookupError; expires: number };

export interface BadgeDisplay {
  label: string;
  status: 'priced' | 'empty' | 'loading' | 'ready';
  lines: [string, ...string[]];
}

const problems: Record<LookupError, string> = {
  unknown: 'No matching airline seller confirmed.',
  timeout: 'No matching fare confirmed in time.',
  blocked: 'Google Flights unavailable or needs verification. Searches paused for 15 minutes.',
  cancelled: 'The comparison tab became active. Leave it in the background and retry.',
  closed: 'The comparison tab closed before a fare was confirmed. Click Retry to check again.',
  inactive: 'Return to this Seats.aero tab and click Retry.',
  busy: 'Another lookup just started. Try again shortly.',
  invalid: 'Check the airports and date.',
  failed: 'Search unavailable. Check Google Flights site access.',
  off: 'Searches paused in PointLens.',
  missing: 'The Google Flights comparison link is unavailable.',
  expired: 'Click Retry for a fresh comparison.',
};

interface DisplayState {
  entry: CachedResult | undefined;
  mode: Mode;
  pending: boolean;
  paused: boolean;
  attempted: boolean;
}

export function displayFor(
  award: Award & { details: AwardDetails | null; linkError?: boolean },
  state: DisplayState,
): BadgeDisplay {
  const { entry, mode, pending, attempted, paused } = state;
  if (entry && 'offer' in entry) {
    const { offer } = entry;
    const fee = award.details?.fee ?? null;
    const points = award.details?.points ?? award.points;
    const cents = cpp(offer.cash, fee, points).toFixed(2) + '¢';
    const feeText =
      fee == null ? 'before fees · USD fee unavailable' : `after ${money(fee)} in award fees`;
    const stops =
      offer.stops === 0 ? 'Nonstop' : `${offer.stops} ${offer.stops === 1 ? 'stop' : 'stops'}`;
    return {
      label: fee == null ? cents + '*' : cents,
      status: 'priced',
      lines: [
        `${money(offer.cash)} USD · ${offer.seller}`,
        `${cents}/pt · ${feeText}`,
        [offer.time, stops, offer.fare || cabins[award.q.cabin]].join(' · '),
        award.linkError
          ? 'Could not open Google Flights. Try again.'
          : 'Open Google Flights · flight may differ',
      ],
    };
  }
  if (mode === 'off') return { label: 'Off', status: 'empty', lines: [problems.off] };
  if (pending) {
    return {
      label: '…',
      status: 'loading',
      lines: ['Checking Google Flights…', 'Looking for an airline seller in USD.'],
    };
  }
  if (mode === 'visible' && paused) {
    return { label: 'Pause', status: 'empty', lines: [problems.blocked] };
  }
  if (entry) {
    return {
      label: entry.error === 'blocked' ? 'Pause' : 'Retry',
      status: 'empty',
      lines: [problems[entry.error] ?? problems.failed, 'No price used.'],
    };
  }
  if (mode === 'visible') {
    if (attempted) return { label: 'Retry', status: 'empty', lines: [problems.expired] };
    return {
      label: '¢/pt',
      status: 'ready',
      lines: ['Queued for Google Flights.', 'Visible awards are checked one at a time.'],
    };
  }
  return {
    label: mode === 'click' ? 'Check $' : '¢/pt',
    status: 'ready',
    lines: [
      mode === 'hover' ? 'Hover to compare a cash fare.' : 'Click Check $ to compare a cash fare.',
      'One Google Flights tab will open in the background.',
    ],
  };
}
