import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { ulidFor } from '@pp/schema';
import { dropTestDbs } from '../support/testdb.ts';
import { fixtureApp } from '../support/projects.ts';
import { AS_VIEWER } from '../support/ref.ts';

afterAll(dropTestDbs);

const MARKER = 'INTERNAL-MARKER';

describe('presentation redaction across surfaces', () => {
  it('P13-AC-08 [api] audience=presentation plan read models, and the viewer role, contain no INTERNAL-MARKER-* string (SEC-122; the exports leg is carried to R4)', async () => {
    const r = await fixtureApp('p13present');
    try {
      const planOperations = PRODUCTION_OPERATIONS.filter((operation) => operation.name.startsWith('plan.'));
      expect(planOperations).toHaveLength(14); // OWN-D145: + plan.finishBy
      const concrete = (path: string): string => path.replace('{projectRef}', 'alpha-upgrade').replace('{personId}', ulidFor('per', 'avery', 0));
      const paths = planOperations.map((operation) => concrete(operation.rest.path));
      expect(paths.every((path) => !path.includes('{'))).toBe(true);


      // non-vacuity: the internal audience does carry markers on the surfaces that hold internal fields
      const internalProjects = await r.call('GET', '/plan/projects');
      expect(JSON.stringify(internalProjects.body)).toContain(`${MARKER}-healthNote`);

      for (const path of paths) {
        const asked: Record<string, string> = path.endsWith('/finish-by') ? { date: '2027-02-19' } : {}; // the one read that needs a parameter
        const presentation = await r.call('GET', path, { query: { ...asked, audience: 'presentation' } });
        expect(presentation.status, `${path} ${JSON.stringify(presentation.body)}`).toBe(200);
        { const text = JSON.stringify(presentation.body); const at = text.indexOf(MARKER); expect(at < 0 ? '' : text.slice(Math.max(0, at - 200), at + 60), path).toBe(''); }
        const viewer = await r.call('GET', path, { query: asked, headers: AS_VIEWER });
        expect(viewer.status, `viewer ${path}`).toBe(200);
        expect(JSON.stringify(viewer.body), `viewer ${path}`).not.toContain(MARKER);
      }
    } finally {
      await r.close();
    }
  }, 60_000);
});
