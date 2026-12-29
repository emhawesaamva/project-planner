// OWN-D85 (2026-12-22, replaces OWN-D7): the number a screen shows for a milestone is the stored one, which is its place in the project's order, not its position by date.
// A synthetic project is given six milestones that are deleted again; its two real milestones are then 1 and 2 in the order they were added, although 1 is the later
// date. The project page and the Roadmap must say so. Fixed clock 2026-12-04.
import { test, expect, read, write, open, text } from '../support/project-page.ts';

test.describe('Milestone numbers on the screens (OWN-D85)', () => {
  test('OWN-D85 [e2e] the project page and the Roadmap show the stored numbers, 1 and 2 after six deleted ones, for milestones whose dates run the other way', async ({ page, request, site, bearer }) => {
    const auth = { authorization: `Bearer ${bearer}` };
    const base = `${site.api.baseUrl}/api/v1`;
    // in the plan, at the END of the ranking so no fixture project moves (it is deleted again below)
    const inPlan = await read<unknown[]>(request, site, bearer, '/plan/projects');
    const made = await write(request, site, bearer, '/projects', { key: 'omega-position', title: 'Omega Position', startDate: '2027-02-01', sizeDays: 20, lifecycle: 'active', rank: inPlan.length + 1 });
    try {
      for (let i = 0; i < 6; i += 1) {
        const filler = await write(request, site, bearer, `/projects/${made.key}/milestones`, { name: `Filler ${i}`, date: '2027-02-15' });
        const fetched = await request.get(`${base}/milestones/${filler.id}`, { headers: auth });
        const version = ((await fetched.json()) as { data: { version: number } }).data.version;
        const del = await request.delete(`${base}/milestones/${filler.id}`, { headers: { ...auth, 'if-match': `"${version}"` }, params: { reason: 'R1-PAGE e2e fixture data (synthetic)' } });
        expect(del.status(), await del.text()).toBe(200);
      }
      const later = await write(request, site, bearer, `/projects/${made.key}/milestones`, { name: 'Later gate', date: '2027-06-01' });
      const earlier = await write(request, site, bearer, `/projects/${made.key}/milestones`, { name: 'Earlier gate', date: '2027-03-01' });

      // the project page
      await open(page, site, `/projects/${made.key}`);
      expect(await text(page, 'project-milestone-1-number')).toBe('1');
      expect(await text(page, 'project-milestone-1-name')).toBe('Later gate');
      expect(await text(page, 'project-milestone-2-number')).toBe('2');
      expect(await text(page, 'project-milestone-2-name')).toBe('Earlier gate');
      await expect(page.getByTestId('project-milestone-7-number')).toHaveCount(0);
      await expect(page.getByTestId('project-milestone-8-number')).toHaveCount(0);

      // the Roadmap, with the project expanded: the milestone marks name their number
      await page.goto(`${site.api.baseUrl}/roadmap?open=${made.key}`); // already signed in by the project page above
      await expect(page.getByTestId('roadmap-ready')).toBeAttached();
      await expect(page.getByTestId(`roadmap-milestone-${earlier.id}`)).toHaveAttribute('aria-label', /^Milestone 2, Earlier gate/);
      await expect(page.getByTestId(`roadmap-milestone-${later.id}`)).toHaveAttribute('aria-label', /^Milestone 1, Later gate/);
    } finally {
      // the worker's database is shared with the other project-page specs: take the synthetic project out again
      const current = await request.get(`${base}/projects/${made.key}`, { headers: auth });
      const version = ((await current.json()) as { data: { version: number } }).data.version;
      await request.delete(`${base}/projects/${made.key}`, { headers: { ...auth, 'if-match': `"${version}"` }, params: { reason: 'R1-PAGE e2e fixture data (synthetic)' } });
    }
  });
});
