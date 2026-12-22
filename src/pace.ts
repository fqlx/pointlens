import { incompleteRetryMs, lookupSpacingMs } from './core.ts';

// Share one allowance across tabs. A healthy queue replenishes one start
// every six seconds. Failures and provider recovery have separate limits.
const interval = 6_000;
const failureGap = 10_000;
const reserve = 18 * interval;
export const paceKeys = ['lastOpen', 'previousOpen', 'lastSuccess', 'lastPartial', 'nextSlot'];

export function pace(
  data: Record<string, unknown>,
  recovering: boolean,
  now: number,
  running: number[] = [],
) {
  const last = data.lastOpen;
  const slot = typeof data.nextSlot === 'number' ? data.nextSlot : now;
  const healthyGap = recovering ? 2 * failureGap : lookupSpacingMs;
  // A single loading page can recover quickly on an idle or healthy queue.
  // A second miss, a lost worker or a transport failure keeps the full delay.
  const previous = data.previousOpen;
  const isolated =
    typeof last === 'number' &&
    data.lastPartial === last &&
    typeof previous === 'number' &&
    (previous === 0 ||
      previous === data.lastSuccess ||
      // The earlier response can still succeed. Wake once at the short
      // deadline to recheck it. Never start early on an unresolved result.
      (now < last + incompleteRetryMs && running.includes(previous)));
  const gap =
    typeof last !== 'number' || running.includes(last) || data.lastSuccess === last
      ? healthyGap
      : Math.max(healthyGap, isolated ? incompleteRetryMs : failureGap);
  const nextSlot = Math.max(slot, now) + interval;
  const earliest = typeof last === 'number' ? last + gap : now;
  return {
    waitMs: Math.max(0, earliest - now, slot - reserve - now),
    nextSlot,
    nextStart: Math.max(now + healthyGap, nextSlot - reserve),
  };
}
