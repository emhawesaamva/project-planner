// R2-JOURNEYS (OWN-D63, OWN-D64): dates that follow a date they were set equal to. A needed-by date that equals its milestone's date
// follows the milestone when it moves (UC-23, owner: yes); a dependency's window that equals its calendar window's dates follows the window.
// Both are cascade records of the same change set (one undo puts them back; a dry run lists them in `sideEffects`). A dependency the
// change set itself names is left alone, and so is everything during an undo or the migration.
import type { StoredDoc, WorkingSet } from '../services/changes/entity-def.ts';
import { groupBy } from '../services/changes/stored.ts';

type Loose = Record<string, unknown>;

/** Run after every hook that can move a milestone's date (the milestone's own write, and a project start move). Safe to run twice. */
export async function followMilestoneDates(ws: WorkingSet): Promise<void> {
  if (ws.channel === 'migration' || ws.reversal) return;
  const moved = ws.slotsOf('milestones').filter(({ before, after }) => typeof before?.date === 'string' && typeof after?.date === 'string' && before.date !== after.date);
  if (moved.length === 0) return;
  const held = new Set(ws.slotsOf('dependencies').filter((other) => !other.state.cascadeOnly).map((other) => other.id));
  // owner 2026-12-30: the dependencies on all of them in one read
  const rows = await ws.db.collection('dependencies').find({ milestoneId: { $in: moved.map((slot) => slot.id) } }, { session: ws.session, projection: { milestoneId: 1, needBy: 1 } }).toArray();
  const following = groupBy(rows, (row) => `${String(row.milestoneId)} ${String(row.needBy)}`);
  await ws.prefetch('dependencies', moved.flatMap((slot) => (following.get(`${slot.id} ${String(slot.before?.date)}`) ?? []).map((row) => String(row._id))));
  for (const slot of moved) {
    const before = slot.before as Loose;
    const after = slot.after as Loose;
    for (const row of following.get(`${slot.id} ${String(before.date)}`) ?? []) {
      const id = String(row._id);
      if (held.has(id)) continue;
      const target = await ws.load('dependencies', id);
      const doc = target?.after as Loose | null | undefined;
      if (!target || !doc || doc.needBy !== before.date) continue;
      target.after = { ...doc, needBy: after.date } as unknown as StoredDoc;
    }
  }
}

/** A calendar window moved: the dependencies on it whose own window equalled its dates take the new dates. */
export async function followEventDates(ws: WorkingSet): Promise<void> {
  if (ws.channel === 'migration' || ws.reversal) return;
  for (const slot of ws.slotsOf('events')) {
    const before = slot.before as Loose | null;
    const after = slot.after as Loose | null;
    if (!before || !after || (before.start === after.start && before.finish === after.finish)) continue;
    const held = new Set(ws.slotsOf('dependencies').filter((other) => !other.state.cascadeOnly).map((other) => other.id));
    const rows = await ws.db.collection('dependencies').find({ eventId: slot.id, 'window.start': before.start, 'window.finish': before.finish }, { session: ws.session, projection: { _id: 1 } }).toArray();
    for (const row of rows) {
      const id = String(row._id);
      if (held.has(id)) continue;
      const target = await ws.load('dependencies', id);
      const doc = target?.after as Loose | null | undefined;
      if (!target || !doc) continue;
      target.after = { ...doc, window: { ...(doc.window as Loose), start: after.start, finish: after.finish } } as unknown as StoredDoc;
    }
  }
}
