import { valid } from './core.ts';
import type { Query } from './types.ts';

// Use one departure OR arrival list. Varying both would request routes the
// user never saw. Small groups leave room for less common airports in the
// first page of results. A missing airport gets its own turn afterwards.
export const maxExtras = 2;
export function groupWith(first: Query, candidates: Query[]): Query[] {
  const from = new Map<string, Query>();
  const to = new Map<string, Query>();
  for (const q of candidates) {
    if (q.date !== first.date || q.cabin !== first.cabin) continue;
    const sameFrom = q.from === first.from;
    if (sameFrom === (q.to === first.to)) continue;
    const options = sameFrom ? to : from;
    const code = sameFrom ? q.to : q.from;
    if ((options.get(code)?.stops ?? -1) < q.stops) options.set(code, q);
  }
  return [...(from.size >= to.size ? from : to).values()].slice(0, maxExtras);
}

export function validGroup(primary: Query, value: unknown): value is Query[] {
  return (
    Array.isArray(value) &&
    value.length <= maxExtras &&
    value.every(valid) &&
    groupWith(primary, value).length === value.length
  );
}
