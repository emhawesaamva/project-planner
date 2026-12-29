// API-170 item 2, SEC-123: the context of `usr_system` is built only in-process (CLI, migration runner, importer,
// fixture seeder, tests). The HTTP adapter and the registry never import this module: a static test enforces it
// (P01-AC-14), and the adapter additionally refuses any resolved principal that names `usr_system` or a channel that
// only in-process callers may use.
import type { AccessContext, Actor, Principal } from './context.ts';
import { USR_SYSTEM } from './context.ts';

export type SystemActorName = 'system' | 'cli' | 'migration';

export function systemPrincipal(name: SystemActorName = 'system'): Principal {
  const access: AccessContext = {
    userId: USR_SYSTEM,
    role: 'owner',
    tokenId: null,
    scopes: new Set(['read', 'propose', 'status', 'plan:write', 'admin']),
    includeRestricted: true,
    restrictedProjectIds: 'all',
    channel: name === 'migration' ? 'migration' : 'system',
  };
  const actor: Actor = { userId: USR_SYSTEM, tokenId: null, name, tool: null };
  return { access, actor };
}
