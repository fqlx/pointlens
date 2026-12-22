import type { PauseReason } from './pause.ts';
/** Shared data contracts between the award table, the worker and Google Flights. */
export type Cabin = 'economy' | 'premium' | 'business' | 'first';
/** Automatic lookup or an explicit request from a badge. */
export type Trigger = 'visible' | 'click';
export interface Query {
  from: string;
  to: string;
  date: string;
  cabin: Cabin;
  stops: number;
}
export interface Itinerary {
  /** Every leg in the pinned Business result was verified as U.S. domestic First. */
  domesticFirst?: true;
  carrier: string;
  time: string;
  stops: number;
}
export interface Verification {
  token: string;
  q: Query;
  choice: Itinerary;
  until: number;
}
export interface Offer {
  /** Search prices can come from agencies. The seller field then names the carrier only. */
  estimated?: true;
  time: string;
  stops: number;
  cash: number;
  seller: string;
  fare: string;
}
export interface Quote {
  offer: Offer;
  expires: number;
  error?: never;
}
export type FareError =
  | 'invalid'
  | 'blocked'
  | 'failed'
  | 'timeout'
  | 'no-results'
  | 'unavailable'
  | 'no-match';
export type LookupError = FareError | 'cleared' | 'busy' | 'individual';
export type LookupResult = (
  | Quote
  | {
      error: LookupError;
      waitMs?: number;
      /** Another document is pricing this market, but a different market may start. */
      marketBusy?: true;
      until?: number;
      reason?: PauseReason;
      offer?: never;
      expires?: never;
    }
) & {
  /** Optional absolute start time for a page with a queue of more fares. */
  nextStart?: number;
  /** Prices committed in the same request, keyed only by the exact route. */
  quotes?: Record<string, Quote>;
};
