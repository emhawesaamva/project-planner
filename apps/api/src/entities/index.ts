// The production entity registry: the operation entities the change-set core knows (DM-800). Slices add theirs here.
import { createEntityRegistry } from '../services/changes/entity-def.ts';
import { PROJECT_ENTITIES } from './projects.ts';
import { CHILD_ENTITIES } from './children.ts';
import { LINK_ENTITIES } from './links.ts';
import { WAIT_ENTITIES } from './waits.ts';
import { REFERENCE_ENTITIES } from './reference.ts';

export const PRODUCTION_ENTITIES = createEntityRegistry([...REFERENCE_ENTITIES, ...PROJECT_ENTITIES, ...CHILD_ENTITIES, ...LINK_ENTITIES, ...WAIT_ENTITIES]);
