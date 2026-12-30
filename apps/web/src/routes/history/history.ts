// R3-UNDO (OWN-D138, UI-147): what the Undo history says of a change set. Pure logic only (no React, no I/O). The names and the changed paths are the
// server's (`expand=labels`); whether an undo is possible is the server's to say, so the screen offers it for every change that was not undone yet.
import type { components } from '../../api/generated/schema';
import { entityName, entityNoun } from '../../components/undo/entityName.ts';
import { formatDate } from '../../dates.ts';

export type ChangeSet = components['schemas']['ChangesListData'][number];
type Entity = Pick<ChangeSet['entities'][number], 'entityType' | 'action' | 'lifecycle' | 'archived'> & { versionAfter?: number | null; label?: string | null; labelBefore?: string | null; projectId?: string | null; projectKey?: string | null; projectTitle?: string | null; changedPaths?: string[] };

/** The channels listed: what people did on screen and through a token. The import and the server's own maintenance are not changes anyone here made. */
export const CHANNELS = ['ui', 'mcp', 'api'] as const;
const CHANNEL_WORDS: Readonly<Record<string, string>> = { ui: 'On screen', mcp: 'Connector', api: 'API' };
export const channelText = (channel: string): string => CHANNEL_WORDS[channel] ?? channel;

const VERBS: Readonly<Record<Entity['action'], string>> = { create: 'added', update: 'changed', delete: 'deleted', restore: 'restored' };

/** Members the server keeps for itself: a record that changed nothing else was only carried along. */
const HIDDEN = new Set(['nextMilestoneNumber', 'remainingAsOf', 'externalRefKeys', 'deletedAt', 'deletedPreviousRank', 'sortOrder']);
const FIELDS: Readonly<Record<string, string>> = {
  startDate: 'start date', finishDate: 'end date', sizeDays: 'scope', remainingDays: 'remaining days', goalIds: 'goals', groupId: 'group', healthNote: 'health note', brief: 'plan brief', lifecycle: 'status', closure: 'closure',
  doneWhen: 'done when', deadlineType: 'type', effortDays: 'days', milestoneId: 'milestone', actualFinish: 'finished on', externalRefs: 'references', allocationPercent: 'allocation', personId: 'person', needBy: 'needed by', ownerId: 'owner', ownerText: 'owner',
  resolvedOn: 'resolved on', blocksMilestones: 'schedule notes', projectIds: 'projects', installationName: 'installation name', timezone: 'time zone', unitDisplay: 'unit', jiraBaseUrl: 'Jira address', fiscalYearStartMonth: 'fiscal year',
  windowMonths: 'months shown', hoursPerDay: 'hours per day', dependencySoonDays: 'due soon', sizeBands: 'sizes', loadBands: 'load colours', color: 'colour', peopleOrder: 'order of people',
};
const FIELDS_NAMED = 3;
/** "date, name": the changed members in the words of the screens, each once. */
export function fieldsText(paths: readonly string[] | undefined): string {
  const names = [...new Set((paths ?? []).map((path) => path.split('/')[1] ?? '').filter((name) => name !== '' && !HIDDEN.has(name)).map((name) => FIELDS[name] ?? name.replace(/([A-Z])/g, ' $1').toLowerCase()))];
  return names.length > FIELDS_NAMED ? `${names.slice(0, FIELDS_NAMED).join(', ')} and ${names.length - FIELDS_NAMED} more` : names.join(', ');
}

/**
 * OWN-D178: which way a project was archived or closed, by the values the server gives of its lifecycle and archived value before and after. A deferred project
 * that is cancelled stays closed and is neither. Without the values (the audit does not hold them) the changed fields alone do not say which it was, so both are said.
 */
const CLOSED = new Set(['complete', 'deferred', 'cancelled']);
/** "archived", "reopened", "closed, and changed: health note"; null for a change that did neither. */
function turnText(entity: Entity): string | null {
  const paths = entity.changedPaths ?? [];
  if (paths.includes('/archived')) return entity.archived === undefined ? 'archived or unarchived' : entity.archived.after ? 'archived' : 'unarchived';
  const { lifecycle } = entity;
  const was = lifecycle && CLOSED.has(lifecycle.before);
  const is = lifecycle && CLOSED.has(lifecycle.after);
  if (lifecycle ? was === is : !(paths.includes('/closure') && paths.includes('/lifecycle'))) return null;
  const rest = fieldsText(paths.filter((path) => path.split('/')[1] !== 'closure' && path !== '/lifecycle'));
  return `${lifecycle ? (is ? 'closed' : 'reopened') : 'closed or reopened'}${rest === '' ? '' : `, and changed: ${rest}`}`;
}

/** Owner 2026-12-30: a project or a person that is deleted goes to Trash and keeps a version there; one without a version after it was deleted permanently. */
const permanent = (entity: Entity): boolean => (entity.entityType === 'projects' || entity.entityType === 'people') && entity.action === 'delete' && entity.versionAfter === null;

const carriedOnly = (entity: Entity): boolean => entity.action === 'update' && (entity.changedPaths?.length ?? 0) > 0 && fieldsText(entity.changedPaths) === '';
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** `Milestone "Design" changed: date`; of several records the first two, then how many more. */
export function describe(change: Pick<ChangeSet, 'summary'> & { entities: readonly Entity[] }): string {
  const own = change.entities.filter((entity) => !carriedOnly(entity));
  const entities = own.length > 0 ? own : change.entities;
  if (entities.length === 0) return change.summary;
  const purged = entities.find(permanent); // what went with it is a number: the record itself is what was asked for
  if (purged !== undefined) return `${capital(entityName(purged.entityType, purged.label ?? null))} deleted permanently${entities.length === 1 ? '' : `, with ${entities.length - 1} more ${entities.length === 2 ? 'record' : 'records'}`}`;
  const one = (entity: Entity): string => {
    // an allocation that changed hands (a hand-over) names both people; what else changed with it follows
    if (entity.entityType === 'assignments' && entity.action === 'update' && entity.labelBefore && entity.label) {
      const rest = fieldsText(entity.changedPaths?.filter((path) => path !== '/personId'));
      return `allocation moved from ${entity.labelBefore} to ${entity.label}${rest === '' ? '' : `: ${rest}`}`;
    }
    const turn = entity.entityType === 'projects' && entity.action === 'update' ? turnText(entity) : null;
    if (turn !== null) return `${entityName(entity.entityType, entity.label ?? null)} ${turn}`;
    const fields = entity.action === 'update' ? fieldsText(entity.changedPaths) : '';
    return `${entity.entityType === 'assignments' && entity.label ? `allocation of ${entity.label}` : entityName(entity.entityType, entity.label ?? null)} ${VERBS[entity.action]}${fields === '' ? '' : `: ${fields}`}`;
  };
  // many records of one kind and one action (a bulk edit, "Pin all") read as a count
  const first = entities[0] as Entity;
  if (entities.length > 2 && entities.every((entity) => entity.entityType === first.entityType && entity.action === first.action)) {
    const names = entities.slice(0, 2).map((entity) => `"${entity.label ?? entityNoun(entity.entityType)}"`).join(', ');
    return `${entities.length} ${plural(first.entityType)} ${VERBS[first.action]}: ${names} and ${entities.length - 2} more`;
  }
  const rest = entities.length - 2;
  return `${capital(entities.slice(0, 2).map(one).join('; '))}${rest > 0 ? `; and ${rest} more ${rest === 1 ? 'record' : 'records'}` : ''}`;
}
const plural = (entityType: string): string => (entityType === 'dependencies' ? 'dependencies' : entityType === 'assignments' ? 'allocations' : entityType === 'events' ? 'calendar windows' : entityType);

/** The projects a change touched, each once, for the links beside it. */
export function projectsOf(change: { entities: readonly Entity[] }): { key: string; title: string }[] {
  const found = new Map<string, string>();
  for (const entity of change.entities) if (entity.projectKey) found.set(entity.projectKey, entity.projectTitle ?? entity.projectKey);
  return [...found].map(([key, title]) => ({ key, title }));
}

/** The reason a change carries; not the one the server words for an undo or a redo, which holds only an id. */
export const reasonText = (reason: string | null): string | null => {
  if (reason === null) return null;
  const given = /^(?:Undo|Redo) of chs_\w+(?::\s*(.*))?$/s.exec(reason);
  const text = (given ? given[1] ?? '' : reason).trim();
  return text === '' ? null : text;
};

export interface HistoryRow { change: ChangeSet; text: string; projects: { key: string; title: string }[]; reason: string | null; again: boolean; offer: 'undo' | 'redo' | null; /** Null while the change stands. */ undone: { at: string; channel: string } | null; redone: boolean }

/**
 * One row per change, newest first. An undo is not a row of its own: it is the state of the change it undid, which is always older and so further down
 * the same list. A redo is a change of its own.
 */
export function historyRows(changes: readonly ChangeSet[]): HistoryRow[] {
  const byId = new Map(changes.map((change) => [change.id, change] as const));
  return changes.filter((change) => change.undoes === null).map((change) => {
    const undo = change.undoneBy === null ? null : byId.get(change.undoneBy);
    return {
      change, text: describe(change), projects: projectsOf(change), reason: reasonText(change.reason), again: change.redoes !== null,
      offer: change.entities.some(permanent) ? null : change.undoneBy === null ? 'undo' : change.redoneBy === null ? 'redo' : null,
      undone: change.undoneBy === null ? null : { at: undo?.at ?? '', channel: undo?.channel ?? '' },
      redone: change.redoneBy !== null,
    };
  });
}

/** `12/26/26, 2:30 PM` in the time zone of the settings. */
export function timeText(stamp: string, timezone: string): string {
  const at = new Date(stamp);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  return `${formatDate(day)}, ${new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', minute: '2-digit' }).format(at).replace(/\s/g, ' ')}`;
}

export function stateText(row: Pick<HistoryRow, 'undone' | 'redone'>, timezone: string): string {
  if (row.undone === null) return '';
  const when = row.undone.at === '' ? '' : ` ${timeText(row.undone.at, timezone)}`;
  const where = row.undone.channel === '' || row.undone.channel === 'ui' ? '' : ` (${channelText(row.undone.channel)})`;
  return `Undone${when}${where}${row.redone ? ', then redone' : ''}`;
}
