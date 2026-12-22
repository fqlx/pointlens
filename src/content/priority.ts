import type { Award } from './awards.ts';

// Read the current sort and sticky header once per table per dispatch.
// A row behind a sticky header still intersects the browser viewport.
export function tableView(table: HTMLTableElement) {
  const sort = table.querySelector('th[aria-sort="ascending"], th[aria-sort="descending"]');
  const head = table.querySelector('thead') ?? sort;
  const bottom = head?.getBoundingClientRect().bottom ?? 0;
  const box = table.getBoundingClientRect();
  const onPage =
    box.width > 0 &&
    box.height > 0 &&
    box.top < innerHeight &&
    box.bottom > 0 &&
    box.left < innerWidth &&
    box.right > 0;
  return { sortedBy: sort?.getAttribute('data-col-id'), top: Math.max(0, bottom), onPage };
}

export interface RowView {
  top: number;
  economyPoints?: number;
  sortedBy: string | null | undefined;
}

interface Candidate {
  record: Award;
  onScreen: boolean;
  row: RowView;
  left: number;
  requested: number;
  due: number;
}

// A small upgrade premium is a scheduling hint only. Never use points
// as a substitute for a confirmed fare or compare across rows.
function cabinPriority({ record, row: { economyPoints } }: Candidate): number {
  if (record.q.cabin === 'economy') return 1;
  return economyPoints && record.points <= economyPoints * 1.25 ? 0 : 2;
}

// Within the selected cabin, put new fares first and retry older misses first.
export function comparePriority(a: Candidate, b: Candidate): number {
  const order =
    a.requested - b.requested ||
    Number(b.onScreen) - Number(a.onScreen) ||
    a.due - b.due ||
    a.row.top - b.row.top;
  if (order) return order;
  const cabin = cabinPriority(a) - cabinPriority(b);
  if (cabin) return cabin;
  const selected =
    Number(b.row.sortedBy === b.record.q.cabin) - Number(a.row.sortedBy === a.record.q.cabin);
  if (selected) return selected;
  return a.record.points - b.record.points || a.left - b.left;
}

// Clicks win, followed by the column the user sorted. Otherwise alternate
// between two visible routes and give each available cabin a turn.
export function nextCash<T extends Candidate & { wantCash: boolean }>(
  ordered: T[],
  selectedColumn: string | null,
): T | undefined {
  const first = ordered.find((item) => item.wantCash);
  if (!first || first.requested !== Number.MAX_SAFE_INTEGER) return first;

  // A wider stop limit can price several awards in the same cabin.
  type Turn = { served: boolean; widest?: T };
  const routes = new Map<string, Map<string, Turn>>();
  const seen = new Set<string>();
  let preferred: Turn | undefined;
  let fallback: Turn | undefined;
  for (const item of ordered) {
    const { q } = item.record;
    const route = [q.from, q.to, q.date].join('/');
    // An offscreen row may widen a visible comparison, but a new route
    // waits until the visible fares have had a chance to start.
    if (
      first.onScreen &&
      !item.onScreen &&
      !(item.wantCash && routes.get(route)?.get(q.cabin)?.widest)
    )
      continue;
    const cabins = routes.get(route) ?? new Map<string, Turn>();
    routes.set(route, cabins);
    const turn = cabins.get(q.cabin) ?? { served: false };
    cabins.set(q.cabin, turn);
    if (!item.wantCash) {
      turn.served = true;
      seen.add(q.cabin);
      continue;
    }
    if (item.row.sortedBy === q.cabin && q.cabin === selectedColumn) preferred ??= turn;
    fallback ??= turn;
    if (!turn.widest || q.stops > turn.widest.record.q.stops) turn.widest = item;
  }
  if (preferred) return preferred.widest;
  const rows = Array.from(routes.values(), (route) => [...route.values()]);
  for (let i = 0; i < rows.length; i += 2) {
    const pair = rows.slice(i, i + 2);
    for (const row of pair) {
      if (!row.some((turn) => turn.served)) return row[0]?.widest;
    }
    const choices = pair
      .sort((a, b) => served(a) - served(b))
      .flat()
      .filter((turn) => !turn.served);
    if (choices.length)
      return (choices.find((turn) => !seen.has(turn.widest!.record.q.cabin)) ?? choices[0])?.widest;
  }
  return fallback?.widest;
}

function served(row: { served: boolean }[]) {
  return row.filter((turn) => turn.served).length;
}
