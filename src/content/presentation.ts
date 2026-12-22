import { cabins, cpp, money } from '../core.ts';
import type { FareError, Quote } from '../types.ts';
import type { Award, AwardDetails } from './awards.ts';

export type CachedResult = Quote | { error: FareError; offer?: never; expires: number };

export interface BadgeDisplay {
  label: string;
  status: 'priced' | 'empty' | 'loading' | 'shared' | 'queued' | 'next' | 'waiting';
  lines: [string, ...string[]];
}

const problems: Record<FareError, string> = {
  'no-match': 'No comparable USD fare matched the cabin, airports and stop limit.',
  unavailable: 'Google Flights returned an incomplete search page.',
  timeout: 'No matching fare confirmed in time.',
  'no-results': 'No matching flights found.',
  blocked:
    'Google requested verification, consent or a slower search rate. Searches paused for 15 minutes.',
  invalid: 'Check the airports and date.',
  failed: 'Search unavailable. Check Google Flights site access.',
};

interface DisplayState {
  checkingFee?: boolean;
  entry: CachedResult | undefined;
  comparison: 'checking' | 'finished' | undefined;
  retry?: { failures: number; error: FareError; repeatedMiss?: boolean } | undefined;
  pending: 'loading' | 'shared' | undefined;
  next: boolean;
  paused: boolean;
}

export function displayFor(
  award: Award & { details: AwardDetails | null; linkError?: boolean; inactive?: boolean },
  state: DisplayState,
): BadgeDisplay {
  const { entry, pending, paused } = state;
  if (entry?.offer) {
    const { offer } = entry;
    const price = money(offer.cash) + ' USD · ' + offer.seller;
    const heading = offer.estimated ? price + ' · Estimate' : price;
    if (state.checkingFee) {
      return {
        label: '…',
        status: 'loading',
        lines: [heading, 'Checking award fees'],
      };
    }
    const fee = award.details?.fee ?? null;
    const points = award.details?.points ?? award.points;
    const cents = cpp(offer.cash, fee, points).toFixed(2) + '¢/pt';
    const exact = points === award.points ? '' : ` · ${points.toLocaleString('en-US')} points`;
    const feeText =
      fee == null ? 'before fees · USD fee unavailable' : `after ${money(fee)} in award fees`;
    const stops =
      offer.stops === 0 ? 'Nonstop' : `${offer.stops} ${offer.stops === 1 ? 'stop' : 'stops'}`;
    return {
      label: (offer.estimated ? '≈' : '') + cents + (fee == null ? '*' : ''),
      status: 'priced',
      lines: [
        heading,
        `${cents}${exact} · ${feeText}`,
        [
          offer.time,
          state.comparison ? stops + ' comparison' : stops,
          offer.fare || cabins[award.q.cabin],
        ].join(' · '),
        ...(state.comparison && award.q.stops > 0
          ? [
              state.comparison === 'checking'
                ? 'Checking for a cheaper connecting fare.'
                : 'Connecting fare unavailable. It may cost less.',
            ]
          : []),
        offer.estimated
          ? 'Open to check the airline price when available'
          : 'Airline price confirmed',
        award.linkError
          ? award.inactive
            ? 'Return to this tab and click again.'
            : 'Could not open Google Flights. Try again.'
          : 'Open Google Flights · flight may differ',
      ],
    };
  }
  if (pending)
    return {
      label: '…',
      status: pending,
      lines: ['Checking Google Flights', 'Looking for a comparable USD fare'],
    };
  if (paused) return { label: '', status: 'waiting', lines: [''] };
  if (entry) {
    const message = problems[entry.error];
    if (entry.error === 'no-results' || entry.error === 'no-match')
      return { label: 'No fare', status: 'empty', lines: [message, 'No price used.'] };
    if (entry.error === 'invalid') return { label: 'No fare', status: 'empty', lines: [message] };
    return {
      label: 'Retry',
      status: 'empty',
      lines: ['No price after 3 attempts', message, 'Click to retry.'],
    };
  }
  const automatic = 'Automatic checks continue for this page when you switch tabs.';
  if (state.next)
    return {
      label: '…',
      status: 'next',
      lines: ['Queued for Google Flights', automatic],
    };
  if (state.retry)
    return {
      label: '…',
      status: 'queued',
      lines: [
        'Trying again automatically',
        problems[state.retry.error],
        `Attempt ${state.retry.failures + 1} of 3 for this row.`,
      ],
    };
  return {
    label: '…',
    status: 'queued',
    lines: ['Queued for Google Flights', automatic, 'Click to move this fare up.'],
  };
}
