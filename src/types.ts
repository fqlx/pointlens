/** Shared data contracts between the award table, the worker and Google Flights. */
export type Cabin = 'economy' | 'premium' | 'business' | 'first';
export type Mode = 'click' | 'hover' | 'visible' | 'off';
export type Trigger = Exclude<Mode, 'off'>;
export interface Query {
  from: string;
  to: string;
  date: string;
  cabin: Cabin;
  stops: number;
}
export interface Choice {
  rank: number;
  carrier: string;
  time: string;
  stops: number;
  firstClass?: boolean;
}
/** A resumed lookup carries only itinerary identity. The result-card price is excluded. */
export interface SearchJob {
  readonly token: string;
  readonly q: Query;
  readonly until: number;
  readonly choice?: Omit<Choice, 'rank'>;
}
export interface Offer {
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
export type LookupError =
  | 'invalid'
  | 'off'
  | 'blocked'
  | 'cancelled'
  | 'closed'
  | 'inactive'
  | 'failed'
  | 'busy'
  | 'timeout'
  | 'unknown'
  | 'missing'
  | 'expired';
export type LookupResult =
  | Quote
  | { error: LookupError; waitMs?: number; until?: number; offer?: never; expires?: never };

export function isMode(value: unknown): value is Mode {
  return value === 'click' || value === 'hover' || value === 'visible' || value === 'off';
}
