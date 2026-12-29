// DM-030, DM-029 (OWN-D162): what a token never reads of a record (`people.email`, `projects.restrictedTo`) is not in the history it reads
// either: the feed with `detail=diff`, `changes.get` with `expand=audit|operations`, `audit.query` and `audit.get`. A browser session reads it.
import type { AccessContext } from '../context.ts';
import { isToken } from '../reference/views.ts';
import type { EntityRegistry } from './entity-def.ts';

/** An entity type that is no longer built (its history stays) has no definition to ask: every path that is hidden anywhere is hidden in it. */
const RETIRED = ['/email', '/restrictedTo'] as const;

export const tokenHidden = (access: AccessContext, entities: EntityRegistry) => (entity: string): readonly string[] => {
  if (!isToken(access)) return [];
  const def = entities.get(entity);
  return def === undefined ? RETIRED : (def.tokenHiddenPaths ?? []);
};
