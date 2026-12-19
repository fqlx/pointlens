import type { Award } from './awards.ts';

// Read the current sort and sticky header once per table per dispatch.
// A row behind a sticky header still intersects the browser viewport.
export function tableView(table: HTMLTableElement) {
  const sort = table.querySelector('th[aria-sort="ascending"], th[aria-sort="descending"]');
  const head = table.querySelector('thead') ?? sort;
  const bottom = head?.getBoundingClientRect().bottom ?? 0;
  return { sortedBy: sort?.getAttribute('data-col-id'), top: Math.max(0, bottom) };
}

interface Candidate {
  record: Award;
  top: number;
  left: number;
  sortedBy: string | null | undefined;
  requested: number;
}

// Sort visible cells without moving the Seats.aero rows. The cash fare
// isn't known yet, so unsorted searches use date and award price.
export function comparePriority(a: Candidate, b: Candidate): number {
  const manual = a.requested - b.requested;
  if (manual) return manual;
  const selected =
    Number(b.sortedBy === b.record.q.cabin) - Number(a.sortedBy === a.record.q.cabin);
  if (selected) return selected;
  if (!a.sortedBy && !b.sortedBy) {
    const date = a.record.q.date.localeCompare(b.record.q.date);
    if (date) return date;
    const points = a.record.points - b.record.points;
    if (points) return points;
  }
  return a.top - b.top || a.left - b.left;
}
