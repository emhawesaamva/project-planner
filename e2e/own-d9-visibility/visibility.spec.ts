// OWN-D9 (2026-12-15): an ungrouped run that follows a grouped project is headed "No group" on the Roadmap, and group members are indented.
// (Part B of OWN-D9, the "Not in the plan" marker and line for unranked projects, is superseded by OWN-D22: see e2e/own-d22-unranked.)
// The plan is built here through the API on a worker database of its own (`ownSite`), so no other spec's counts move. Synthetic names only.
import { test, expect, write, visit } from '../support/screens.ts';

test.describe('Group headings (OWN-D9)', () => {
  test('OWN-D9 [e2e] the Roadmap puts a "No group" heading before an ungrouped project that follows a group, and indents the group\'s members', async ({ page, request, ownSite, bearer }) => {
    const group = await write(request, ownSite, bearer, 'post', '/groups', { name: 'Platform renewal' });
    const plan = { sizeDays: 10, lifecycle: 'active' };
    await write(request, ownSite, bearer, 'post', '/projects', { key: 'member-one', title: 'Member One', ...plan, startDate: '2027-02-01', rank: 1, groupId: group.id });
    await write(request, ownSite, bearer, 'post', '/projects', { key: 'loose-two', title: 'Loose Two', ...plan, startDate: '2027-02-01', rank: 2 });
    await write(request, ownSite, bearer, 'post', '/projects', { key: 'loose-three', title: 'Loose Three', ...plan, startDate: '2027-03-01', rank: 1 });

    await visit(page, ownSite, '/roadmap', 'roadmap-ready');
    await expect(page.getByTestId('roadmap-row-group-' + group.id)).toContainText('Platform renewal');
    const none = page.getByTestId('roadmap-row-group-none');
    await expect(none).toHaveText(/No group\s*\(2\)/);
    // order: heading, member, heading, then the ungrouped by start date (their rank is ignored)
    const order = await page.locator('[data-testid^="roadmap-row-"]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-testid')).filter((id) => /^roadmap-row-(group-|member-one$|loose-)/.test(id ?? '')));
    expect(order).toEqual([`roadmap-row-group-${group.id}`, 'roadmap-row-member-one', 'roadmap-row-group-none', 'roadmap-row-loose-two', 'roadmap-row-loose-three']);
    // the member is indented 16 px more than an ungrouped row
    type Styled = { ownerDocument: { defaultView: { getComputedStyle(node: unknown): { paddingLeft: string } } } };
    const pad = async (key: string): Promise<number> => page.getByTestId(`roadmap-row-${key}`).locator('.gantt-label').evaluate((node) => parseFloat((node as unknown as Styled).ownerDocument.defaultView.getComputedStyle(node).paddingLeft));
    expect((await pad('member-one')) - (await pad('loose-two'))).toBe(16);
    // a `view=list` link (OWN-D18: the List view is gone) still shows the chart with the same heading
    await visit(page, ownSite, '/roadmap?view=list', 'roadmap-ready');
    await expect(page.getByTestId('roadmap-row-group-none')).toContainText('No group (2)');
    // with the group filter on, the ungrouped run is absent and so is its heading
    await visit(page, ownSite, `/roadmap?group=${group.id}`, 'roadmap-ready');
    await expect(page.getByTestId('roadmap-row-member-one')).toBeVisible();
    await expect(page.locator('[data-testid^="roadmap-row-group-none"]')).toHaveCount(0);
  });
});
