// SEC-101, SEC-123, API-002: who is acting. `AccessContext` is built once per request by the HTTP adapter's principal
// resolver (R1-ACCESS supplies the real one); the in-process contexts live in `system-context.ts`, which no HTTP code
// imports (P01-AC-14).
import type { Channel } from '@pp/schema';
import type { Role, Scope } from '../registry/types.ts';

export interface AccessContext {
  userId: string;
  role: Role;
  tokenId?: string | null;
  scopes: ReadonlySet<Scope>;
  includeRestricted: boolean;
  restrictedProjectIds: ReadonlySet<string> | 'all';
  channel: Channel;
}

export interface Actor {
  userId: string;
  tokenId?: string | null;
  /** Copied into audit records at write time: the display name, "API token", or system | cli | migration (DM-011). */
  name: string;
  /** The MCP tool name when channel is mcp (DM-501). */
  tool?: string | null;
}

/** How the caller proved who they are; absent for in-process callers and test resolvers (REL-111, REL-112). */
export type Credential = { kind: 'session'; token: string } | { kind: 'token' };

/** What a principal resolver returns for an authenticated request. */
export interface Principal {
  access: AccessContext;
  actor: Actor;
  credential?: Credential;
}

export const USR_SYSTEM = 'usr_system';
export const USR_OWNER = 'usr_owner';

/**
 * REL-115: the one identity of simple access mode. A session acts as `usr_owner` on channel `ui` under the owner's display
 * name; the token as `usr_owner` named "API token" on channel `api` or `mcp`. `tokenId` is null for both (REL-112).
 */
export function ownerPrincipal(channel: Channel, name: string, credential?: Credential): Principal {
  return {
    access: { userId: USR_OWNER, role: 'owner', tokenId: null, scopes: new Set(['read', 'propose', 'status', 'plan:write', 'admin']), includeRestricted: true, restrictedProjectIds: 'all', channel },
    actor: { userId: USR_OWNER, tokenId: null, name, tool: null },
    ...(credential ? { credential } : {}),
  };
}
