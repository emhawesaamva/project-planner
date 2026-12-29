// REL-117: in Releases 1-3 `authorize()` allows every operation for `usr_owner` and for the in-process `usr_system`
// context and throws for any other actor id, so the test that no other actor exists is meaningful. The operation
// metadata (role, scopes, group) is recorded in the registry and read by nothing until R4-ACCOUNTS.
import { DomainError } from '../problem/problem.ts';
import type { Actor } from './context.ts';
import { USR_OWNER, USR_SYSTEM } from './context.ts';

export function authorize(actor: Actor, operation: string, resource?: unknown): void {
  void operation; // recorded in the signature for R4-ACCOUNTS, which reads the registry metadata here (REL-118)
  void resource;
  if (actor.userId === USR_OWNER || actor.userId === USR_SYSTEM) return;
  throw new DomainError('forbidden', { detail: 'This caller is not permitted.' });
}
