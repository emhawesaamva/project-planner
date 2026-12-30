// API-001: the one registry. Operations join with the slice that builds them (REL-118: an operation is registered only
// in the slice that builds it). P1a registers the system operations; `auth.login|session|logout` and `users.preferences.*` are R1-ACCESS.
import type { OperationDef } from './types.ts';
import { systemBackupStatus, systemLive, systemReady, systemStatus, systemVersion } from './system.ts';
import { authLogin, authLogout, authSession } from './auth.ts';
import { usersPreferencesGet, usersPreferencesUpdate } from './users.ts';
import { REFERENCE_OPERATIONS } from './reference.ts';
import { PROJECT_OPERATIONS } from './projects.ts';
import { CHILD_OPERATIONS } from './children.ts';
import { LINK_OPERATIONS } from './links.ts';
import { WAIT_OPERATIONS } from './waits.ts';
import { PLAN_OPERATIONS } from './plan.ts';
import { CHANGE_OPERATIONS } from './changes.ts';
import { AUDIT_OPERATIONS } from './audit.ts';
import { guideGet } from './guide.ts';
import { SEARCH_OPERATIONS } from './search.ts';
import { TRASH_OPERATIONS } from './trash.ts';
import { withMcpBindings } from './mcp-bindings.ts';

export const PRODUCTION_OPERATIONS: readonly OperationDef[] = withMcpBindings([systemLive, systemReady, systemVersion, systemBackupStatus, systemStatus, authLogin, authSession, authLogout, usersPreferencesGet, usersPreferencesUpdate, ...REFERENCE_OPERATIONS, ...PROJECT_OPERATIONS, ...CHILD_OPERATIONS, ...LINK_OPERATIONS, ...WAIT_OPERATIONS, ...PLAN_OPERATIONS, ...CHANGE_OPERATIONS, ...AUDIT_OPERATIONS, ...SEARCH_OPERATIONS, ...TRASH_OPERATIONS, guideGet]);

export type { OperationDef } from './types.ts';
export { defineOperation } from './types.ts';
