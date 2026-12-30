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

  test('owner 2026-12-30 [e2e] on a phone (320, 375 and 599 px) the installation name stands under the name of the app, a long one is cut with an ellipsis, and nothing of the header overlaps', async ({ page, request, nameSite, bearer }) => {
    const LONG = 'Example Team of the Northern and Southern Regions';
    interface Box { left: number; right: number; top: number; bottom: number }
    try {
      for (const name of ['Example Team', LONG]) {
        await setName(request, nameSite, bearer, name);
        for (const width of [320, 375, 599]) {
          await page.setViewportSize({ width, height: 800 });
          await visit(page, nameSite, '/goals', 'shell-title');
          await expect(page.getByTestId('shell-today')).not.toHaveText('—');
          await expect(page.getByTestId('shell-installation')).toBeVisible();
          const seen = (await page.evaluate(`(() => {
            const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
            const header = document.querySelector('[data-testid="shell-header"]');
            const title = document.querySelector('[data-testid="shell-title"]');
            const name = document.querySelector('[data-testid="shell-installation"]');
            const words = document.createRange();
            words.selectNodeContents(title.firstChild);
            return {
              header: box(header), app: box(words), title: box(title), name: box(name), today: box(document.querySelector('.app-today')),
              controls: [...header.children].filter((el) => !el.matches('.app-title, .app-today') && el.getBoundingClientRect().width > 0).map(box),
              cut: name.scrollWidth > name.clientWidth, ellipsis: getComputedStyle(name).textOverflow, sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            };
          })()`)) as { header: Box; app: Box; title: Box; name: Box; today: Box; controls: Box[]; cut: boolean; ellipsis: string; sideways: number };
          const at = `${name} at ${width} px`;
          await page.screenshot({ path: test.info().outputPath(`header-${name.length}-${width}.png`), clip: { x: 0, y: 0, width, height: 80 } });
          expect(seen.sideways, at).toBe(0);
          expect(seen.app.right, `${at}: the name of the app is whole`).toBeLessThanOrEqual(seen.title.right + 0.5);
          expect(seen.name.right - seen.name.left, at).toBeGreaterThan(40);
          expect(seen.name.top, at).toBeGreaterThanOrEqual(seen.app.bottom - 2); // the line boxes of two lines may touch
          expect(seen.today.top, at).toBeGreaterThanOrEqual(seen.name.bottom - 0.5);
          expect(seen.app.top, at).toBeGreaterThanOrEqual(seen.header.top - 0.5);
          expect(seen.today.bottom, at).toBeLessThanOrEqual(seen.header.bottom + 0.5);
          for (const control of seen.controls) for (const text of [seen.app, seen.name, seen.today]) expect(control.left, at).toBeGreaterThanOrEqual(text.right - 0.5);
          expect(seen.ellipsis).toBe('ellipsis');
          if (name === LONG && width === 320) expect(seen.cut, at).toBe(true);
          await expectNoSeriousViolations(page, `the header, ${at}`);
        }
      }
    } finally {
      await setName(request, nameSite, bearer, null);
    }
  });

  test('OWN-D15 [e2e] the sign-in page says Project Planner in its text and the HTML title is Project Planner', async ({ page, nameSite }) => {
    await page.goto(`${nameSite.api.baseUrl}/goals`);
    await expect(page.getByTestId('auth-gate')).toContainText('Project Planner');
    await expect(page.getByTestId('auth-notice')).toContainText('Keep Project Planner to project planning.');
    await expect(page).toHaveTitle('Project Planner');
  });
});
