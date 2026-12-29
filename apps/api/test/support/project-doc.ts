// A schema-valid stored project for tests that insert directly into the `projects` collection (the validator of 0003 applies).
import { PROJECT_DEFAULTS } from '@pp/schema';

const AT = new Date('2026-12-04T12:00:00.000Z');

export function projectDoc(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const key = String(overrides.key ?? `test-${id.slice(-6).toLowerCase()}`);
  return {
    _id: id,
    version: 1,
    createdAt: AT,
    createdBy: 'usr_system',
    updatedAt: AT,
    updatedBy: 'usr_system',
    title: `Project ${key}`,
    ...structuredClone(PROJECT_DEFAULTS),
    key,
    ...overrides,
  };
}
