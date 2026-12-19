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

// Follow the visible rows, finishing one before moving down the table.
// The selected cabin wins within each row. A user click always goes first.
export function comparePriority(a: Candidate, b: Candidate): number {
  const manual = a.requested - b.requested;
  if (manual) return manual;
  const row = a.top - b.top;
  if (row) return row;
  const selected =
    Number(b.sortedBy === b.record.q.cabin) - Number(a.sortedBy === a.record.q.cabin);
  if (selected) return selected;
  return a.record.points - b.record.points || a.left - b.left;
}
