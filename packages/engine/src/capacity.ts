// BR-CAPACITY-1..3: a person's availability on a day. `percent` is stored as a percentage (80 = 80 %); the result is a
// fraction (0.8), or null when no row applies or the last applicable row is "not set".
export interface CapacityRowLike {
  from: string | null;
  percent: number | null;
}

/** DM-140 order: `from` ascending, the null row first; stable for equal keys. */
export function sortCapacity<T extends { from: string | null }>(rows: readonly T[]): T[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      if (a.row.from === b.row.from) return a.index - b.index;
      if (a.row.from === null) return -1;
      if (b.row.from === null) return 1;
      return a.row.from < b.row.from ? -1 : 1;
    })
    .map((entry) => entry.row);
}

/** BR-CAPACITY-1: a later null row overrides an earlier number. */
export function capacityAt(person: { capacity: readonly CapacityRowLike[] }, day: string): number | null {
  let value: number | null = null;
  for (const row of sortCapacity(person.capacity)) {
    if (row.from === null || row.from <= day) value = row.percent;
  }
  return value === null ? null : value / 100;
}

/** BR-CAPACITY-2: an unset availability counts as 100 %. */
export const capacityOrFull = (person: { capacity: readonly CapacityRowLike[] }, day: string): number => capacityAt(person, day) ?? 1;
