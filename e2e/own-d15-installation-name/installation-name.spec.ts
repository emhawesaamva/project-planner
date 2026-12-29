// OWN-D15 (2026-12-15): the application is "Project Planner"; the installation name is the setting `installationName` (null on a fresh database). The header reads "Project Planner"
// and, when it is set, the name beside it in the secondary style; the document title is "<page> - Project Planner" plus " · <name>". Own worker database (`nameSite`); synthetic names only.
import { test, expect, read, visit, expectNoSeriousViolations } from '../support/screens.ts';

async function setName(request: Parameters<typeof read>[0], site: Parameters<typeof read>[1], bearer: string, value: string | null): Promise<void> {
  const reason = 'OWN-D15 e2e fixture data (synthetic)';
  const settings = await read<{ version: number }>(request, site, bearer, '/settings');
  const headers = { authorization: `Bearer ${bearer}` };
  const operation = { op: 'update', entity: 'settings', id: 'settings', expectedVersion: settings.version, data: { installationName: value } };
  const preview = await request.post(`${site.api.baseUrl}/api/v1/changes/preview`, { headers, data: { operations: [operation], reason } });
  expect(preview.status(), await preview.text()).toBe(200);
  const previewHash = ((await preview.json()) as { data: { previewHash: string } }).data.previewHash;
  const patched = await request.patch(`${site.api.baseUrl}/api/v1/settings`, { headers: { ...headers, 'if-match': `"${settings.version}"` }, data: { installationName: value, reason, previewHash } });
  expect(patched.status(), await patched.text()).toBe(200);
}

test.describe('installation name (OWN-D15)', () => {
  test('OWN-D15 [e2e] with no installation name the header and the document title say Project Planner alone; once the setting holds one they add it ("Project Planner · Example Team") in the secondary style, and clearing it restores the plain form', async ({ page, request, nameSite, bearer }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await visit(page, nameSite, '/goals', 'shell-title');
    await expect(page.getByTestId('shell-title')).toHaveText('Project Planner');
    await expect(page.getByTestId('shell-installation')).toHaveCount(0);
    await expect(page).toHaveTitle(/ - Project Planner$/);
    await expectNoSeriousViolations(page, 'the header without an installation name');

    await setName(request, nameSite, bearer, 'Example Team');
    await visit(page, nameSite, '/goals', 'shell-title');
    await expect(page.getByTestId('shell-title')).toHaveText('Project Planner · Example Team');
    const installation = page.getByTestId('shell-installation');
    await expect(installation).toHaveText('· Example Team');
    // the secondary style: the muted ink and the regular weight, against the semibold product name
    const styles = (await page.evaluate(`(() => {
      const title = getComputedStyle(document.querySelector('[data-testid="shell-title"]'));
      const name = getComputedStyle(document.querySelector('[data-testid="shell-installation"]'));
      return { titleColor: title.color, nameColor: name.color, titleWeight: title.fontWeight, nameWeight: name.fontWeight };
    })()`)) as { titleColor: string; nameColor: string; titleWeight: string; nameWeight: string };
    expect(styles.nameColor).not.toBe(styles.titleColor);
    expect(Number(styles.nameWeight)).toBeLessThan(Number(styles.titleWeight));
    await expect(page).toHaveTitle(/ - Project Planner · Example Team$/);
    await expectNoSeriousViolations(page, 'the header with an installation name');

    await setName(request, nameSite, bearer, null);
    await visit(page, nameSite, '/goals', 'shell-title');
    await expect(page.getByTestId('shell-title')).toHaveText('Project Planner');
    await expect(page.getByTestId('shell-installation')).toHaveCount(0);
  });

  test('OWN-D15 [e2e] the sign-in page says Project Planner in its text and the HTML title is Project Planner', async ({ page, nameSite }) => {
    await page.goto(`${nameSite.api.baseUrl}/goals`);
    await expect(page.getByTestId('auth-gate')).toContainText('Project Planner');
    await expect(page.getByTestId('auth-notice')).toContainText('Keep Project Planner to project planning.');
    await expect(page).toHaveTitle('Project Planner');
  });
});
