// The only module that interprets the contents of Seats.aero award rows.
import { day, fee, key, points, stops, valid } from '../core.ts';
import type { Query } from '../types.ts';

export const badgeSelector = '[data-slot="cabin-price-badge"]';

export interface Award {
  q: Query;
  points: number;
  /** A cash fare can be shared across programs. */
  key: string;
  /** A fee belongs to one particular program and award price. */
  id: string;
}

export interface AwardDetails {
  points: number;
  fee: number | null;
}

export function queryFor(badge: HTMLElement): Award | undefined {
  const row = badge.closest('tr');
  if (!row) return;
  const cell = (name: string) => row.querySelector(`td[data-col-id="${name}"]`);
  const airport = (name: string) =>
    cell(name)?.querySelector('[data-slot="airport-code-badge"]')?.textContent?.trim();

  const q = {
    from: airport('departs'),
    to: airport('arrives'),
    date: day(cell('date')?.textContent),
    cabin: badge.closest('td')?.getAttribute('data-col-id'),
    stops: stops(badge.children[0]?.textContent),
  };
  const amount = points(badge.children[1]?.textContent);
  if (!valid(q) || !amount) return;

  const program = cell('source')?.textContent?.trim() ?? '';
  const route = key(q);
  return { q, points: amount, key: route, id: JSON.stringify([route, program, amount]) };
}

export const tooltipSelector = '[data-reka-popper-content-wrapper]';

function tooltipRow(badge: HTMLElement): HTMLElement | undefined {
  const ids = (badge.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  const root =
    badge.closest('button')?.querySelector(tooltipSelector) ??
    ids
      .map((id) => document.getElementById(id))
      .map((node) => node?.closest(tooltipSelector) ?? node)
      .find((node) => node?.querySelector('.simple-tooltip__row,[data-dismissable-layer]'));
  if (!root) return;

  // Quick Compare can have a named row. Explore uses an unlabelled flex row.
  return (
    root.querySelector<HTMLElement>('.simple-tooltip__row') ??
    Array.from(root.querySelectorAll<HTMLElement>('[data-dismissable-layer] > span')).find(
      (node) =>
        !node.classList.contains('pl-summary') &&
        /[0-9]\s*(?:pts?\.?|points|miles)$/i.test(
          node.firstElementChild?.textContent?.trim() ?? '',
        ),
    )
  );
}

function confirmedFee(row: HTMLElement): number | null {
  const raw = row.children[1]?.textContent ?? '';
  const missing = /unknown|unavailable|not (?:available|provided|reported|included)/i;
  const siblingWarning = Array.from(row.parentElement?.children ?? []).some(
    (node) =>
      !node.classList.contains('pl-summary') &&
      /(?:taxes|fees).{0,16}(?:unknown|unavailable|not (?:available|provided|reported|included))/i.test(
        node.textContent ?? '',
      ),
  );
  if (missing.test(row.textContent ?? '') || siblingWarning) return null;

  // Zero can stand for unreported taxes. Only an explicit waiver is conclusive.
  if (
    /^\+?\s*(?:no (?:award |additional )?(?:fees|taxes (?:or|and) fees)|fees waived)\s*$/i.test(raw)
  ) {
    return 0;
  }
  const amount = fee(raw);
  return amount !== null && amount > 0 ? amount : null;
}

// The table may recycle a badge before its old tooltip closes. Equal
// rounded points alone cannot authorize applying that fee to a new award.
const openTooltips = new WeakMap<HTMLElement, { row: HTMLElement; id: string }>();

export function readTooltip(
  award: Award & { badge: HTMLElement; details: AwardDetails | null },
): HTMLElement | null {
  const { badge } = award;
  if (badge.getAttribute('data-state') === 'closed') {
    openTooltips.delete(badge);
    return null;
  }
  const row = tooltipRow(badge);
  if (!row || queryFor(badge)?.id !== award.id) return null;
  const previous = openTooltips.get(badge);
  if (previous?.row === row && previous.id !== award.id) return null;
  if (previous?.row !== row) openTooltips.set(badge, { row, id: award.id });

  // A displayed 36.3k can refer to 36,250. Reject a tooltip outside the
  // badge's rounding interval, since the site may have reused a table row.
  const exact = points(row.children[0]?.textContent);
  const compact = badge.children[1]?.textContent?.trim().match(/(?:\.(\d+))?([km])$/i);
  const unit = compact
    ? (/m/i.test(compact[2] ?? '') ? 1e6 : 1e3) / 10 ** (compact[1]?.length ?? 0)
    : 1;
  if (!exact || Math.abs(exact - award.points) > unit / 2) return null;
  award.details = { points: exact, fee: confirmedFee(row) };
  return row;
}
