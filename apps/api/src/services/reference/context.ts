// The context of the reference-data services: who is acting, on which channel, and the open transaction (API-008).
import type { ClientSession } from 'mongodb';
import type { ChangeContext, ChangeService } from '../changes/change-set.ts';
import type { ReferenceRepository } from '../../repositories/reference.ts';
import type { OpWarning } from '../../registry/types.ts';
import type { Clock } from '../clock.ts';

export interface RefContext extends ChangeContext {
  today: string;
  session?: ClientSession;
}

export interface RefDeps {
  changes: ChangeService;
  repo: ReferenceRepository;
  clock: Clock;
}

/** What a write returns: the view, its version for the ETag, and the change set it made. */
export interface Written<T = Record<string, unknown>> {
  view: T;
  etag: number;
  changeSetId: string | null;
  warnings: OpWarning[];
  /** The documents a cascade of the same change set changed (an event delete that clears a dependency's `eventId`). */
  sideEffects?: { entity: string; id: string; field: string; before: unknown; after: unknown }[];
  /** `meta.loadImpact` of an availability write (API-183): the load cells it changed, computed by the engine before and after (P07-AC-01). */
  loadImpact?: { value: Record<string, unknown>; truncated: boolean };
}
