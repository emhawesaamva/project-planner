// R3-POLISH (P14a, OWN-D138, OWN-D150): the accessibility sweep of the light theme. Every route of the router is opened at 1440, 900 and 390 px in four states:
// ready (the plan fixture), empty (no plan), error (the server answers 500) and with one overlay of its own open; each passes axe (no serious or critical
// violation) and does not scroll the page sideways. At 320 CSS px, the width of a 200% zoom, the page still does not scroll sideways. With reduced motion asked
// for, nothing is animated. By keyboard alone every control is reached, shows its focus, has a name, and lets the keyboard go on. The dark theme is Release 4.
import type { Page } from '@playwright/test';
import { test, expect, expectNoSeriousViolations, read, visit } from '../support/screens.ts';
import type { Site } from '../support/site.ts';
import { ROUTES, expectNoSidewaysScroll, idsOf, pathOf } from './routes.ts';
import type { Walked } from './routes.ts';

const WIDTHS = [[1440, 900], [900, 800], [390, 844]] as const;
const problem500 = { status: 500, contentType: 'application/problem+json', body: JSON.stringify({ type: 'about:blank', title: 'Something went wrong', status: 500, code: 'internal_error', detail: 'The server could not answer.', instance: '/api/v1/x', requestId: 'req_synthetic' }) };

/** Opens the route; on a site without the plan the page may show its empty state in place of its marker. */
async function open(page: Page, site: Site, route: Walked, path: string, settled: 'ready' | 'state'): Promise<void> {
  if (settled === 'ready') { await visit(page, site, path, route.ready); return; }
  await visit(page, site, path, 'shell-user-menu');
  await expect(page.locator(`[data-testid="${route.ready}"], [data-testid^="state-empty-"], [data-testid^="state-error-"], [data-testid^="state-restricted-"]`).first()).toBeAttached();
}

for (const [width, height] of WIDTHS) {
  test.describe(`accessibility sweep at ${width} px`, () => {
    test.use({ viewport: { width, height } });
    test.setTimeout(180_000); // some twenty routes, each read and scanned: a walk, not one screen

    test(`${width === 1440 ? 'P14-AC-02' : 'P14/AC-02'} [e2e] every route in its ready state at ${width} px passes axe and does not scroll the page sideways (light theme)`, async ({ page, site }) => {
      await visit(page, site, '/goals', 'goals-ready');
      const ids = await idsOf(page, site);
      for (const route of ROUTES) {
        await open(page, site, route, pathOf(route, ids), 'ready');
        await expectNoSeriousViolations(page, `${route.name}, ready, ${width} px`);
        await expectNoSidewaysScroll(page, width, `${route.name}, ready`);
      }
      // a route the router does not have, and a record that does not exist
      for (const path of ['/no-such-route', '/projects/no-such-project', '/people/per_00000000000000000000000000']) {
        await page.goto(`${site.api.baseUrl}${path}`);
        await expect(page.locator('[data-testid^="state-"]').first()).toBeVisible();
        await expectNoSeriousViolations(page, `${path}, not found, ${width} px`);
        await expectNoSidewaysScroll(page, width, `${path}, not found`);
      }
    });

    test(`P14/AC-02 [e2e] every route on an empty plan at ${width} px passes axe and does not scroll the page sideways`, async ({ page, emptySite }) => {
      for (const route of ROUTES.filter((one) => one.onEmpty)) {
        await open(page, emptySite, route, pathOf(route, { person: 'per_none' }), 'state');
        await expectNoSeriousViolations(page, `${route.name}, empty, ${width} px`);
        await expectNoSidewaysScroll(page, width, `${route.name}, empty`);
      }
    });

    test(`P14/AC-02 [e2e] every route whose reads fail at ${width} px shows its error state, which passes axe and does not scroll the page sideways`, async ({ page, site }) => {
      await visit(page, site, '/goals', 'goals-ready');
      const ids = await idsOf(page, site);
      // every read fails but the one that says who is signed in, so the shell stands and each page has only its error to show
      await page.route('**/api/v1/**', (route) => {
        const url = new URL(route.request().url());
        return route.request().method() === 'GET' && url.pathname !== '/api/v1/auth/session' ? route.fulfill(problem500) : route.continue();
      });
      for (const route of ROUTES) {
        await page.goto(`${site.api.baseUrl}${pathOf(route, ids)}`);
        await expect(page.locator('[data-testid^="state-error-"]').first(), `${route.name}: an error state`).toBeVisible();
        await expect(page.getByTestId('shell-user-menu')).toBeVisible();
        await expectNoSeriousViolations(page, `${route.name}, error, ${width} px`);
        await expectNoSidewaysScroll(page, width, `${route.name}, error`);
      }
    });

    test(`P14/AC-02 [e2e] every route with one overlay open at ${width} px passes axe and does not scroll the page sideways`, async ({ page, site }) => {
      await visit(page, site, '/goals', 'goals-ready');
      const ids = await idsOf(page, site);
      for (const route of ROUTES) {
        await open(page, site, route, pathOf(route, ids), 'ready');
        await route.overlay(page);
        await expectNoSeriousViolations(page, `${route.name}, overlay, ${width} px`);
        await expectNoSidewaysScroll(page, width, `${route.name}, overlay`);
      }
    });

    test(`P14/AC-02 [e2e] the other overlays of Release 3 at ${width} px pass axe and do not scroll the page sideways: the people panel and the hover card of the Roadmap, Duplicate, mark done with follow-ups, the capacity of the Person page, the shortcut map`, async ({ page, site, bearer, request }) => {
      await visit(page, site, '/roadmap', 'roadmap-ready');
      const ids = await idsOf(page, site);
      const check = async (what: string): Promise<void> => {
        await expectNoSeriousViolations(page, `${what}, ${width} px`);
        await expectNoSidewaysScroll(page, width, what);
      };
      await page.getByTestId('roadmap-bar-alpha-upgrade').hover();
      await expect(page.getByTestId('roadmap-card-alpha-upgrade')).toBeVisible();
      await check('the hover card of a Roadmap bar');
      await page.getByTestId('roadmap-people-alpha-upgrade').click();
      await expect(page.getByTestId('roadmap-people-panel')).toBeVisible();
      await check('the people panel of the Roadmap');

      await visit(page, site, '/projects/gamma-hand-over', 'project-ready');
      await page.getByTestId('project-button-duplicate').click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await check('Duplicate project');
      await visit(page, site, '/projects/gamma-hand-over', 'project-ready');
      const milestones = await read<{ id: string; kind: string; status: string }[]>(request, site, bearer, '/projects/gamma-hand-over/milestones');
      const open = milestones.find((one) => one.kind === 'milestone' && one.status !== 'done');
      await page.getByTestId(`project-milestone-status-${open?.id}`).click();
      await page.getByRole('menuitemradio', { name: 'Done' }).click();
      await expect(page.getByRole('dialog', { name: 'Mark milestone done' })).toBeVisible();
      await check('Mark milestone done with its follow-ups');

      await visit(page, site, `/people/${ids.person}`, 'person-ready');
      await page.getByTestId('person-button-capacity').click();
      await expect(page.getByTestId('person-capacityform')).toBeVisible();
      await check('the capacity dialog of the Person page');
      await visit(page, site, '/history', 'history-ready');
      await page.getByRole('heading', { level: 1 }).focus();
      await page.keyboard.press('?');
      await expect(page.getByTestId('dialog-shortcuts')).toBeVisible();
      await check('the shortcut map');
    });
  });
}

test.describe('accessibility sweep: zoom, motion and the keyboard', () => {
  test.setTimeout(240_000);

  test('P14/AC-02 [e2e] at 320 CSS px, the width of a 200% zoom at 640 px, no route scrolls the page in two directions: what is wider scrolls in a region of its own, which the keyboard reaches (axe)', async ({ page, site }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await visit(page, site, '/goals', 'goals-ready');
    const ids = await idsOf(page, site);
    for (const route of ROUTES) {
      await open(page, site, route, pathOf(route, ids), 'ready');
      await expectNoSidewaysScroll(page, 320, `${route.name} at 320 px`);
      await expectNoSeriousViolations(page, `${route.name} at 320 px`);
    }
  });

  test('P14/AC-02 [e2e] with reduced motion asked for nothing moves: no animation runs and no transition is set, on any route and with an overlay open', async ({ page, site }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await visit(page, site, '/goals', 'goals-ready');
    const ids = await idsOf(page, site);
    const moving = (): Promise<string[]> => page.evaluate<string[]>(`(() => {
      const out = [];
      for (const animation of document.getAnimations()) if (animation.playState === 'running') out.push('animation on ' + (animation.effect && animation.effect.target ? animation.effect.target.tagName : '?'));
      for (const el of document.querySelectorAll('*')) {
        const style = getComputedStyle(el);
        if (style.transitionDuration.split(',').some((part) => parseFloat(part) > 0)) out.push('transition on ' + el.tagName + '.' + el.className);
        if (style.animationName !== 'none') out.push('animation ' + style.animationName + ' on ' + el.tagName + '.' + el.className);
        if (style.scrollBehavior === 'smooth') out.push('smooth scroll on ' + el.tagName);
      }
      return out.slice(0, 5);
    })()`);
    for (const route of ROUTES) {
      await open(page, site, route, pathOf(route, ids), 'ready');
      expect(await moving(), `${route.name}`).toEqual([]);
      await route.overlay(page);
      expect(await moving(), `${route.name} with its overlay`).toEqual([]);
    }
  });

  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    test(`P14/AC-02 [e2e] by keyboard alone at ${width} px: Tab reaches control after control on every route, each shows its focus and has a name, and the keyboard is never held (the walk comes round to where it began)`, async ({ page, site }) => {
      await page.setViewportSize({ width, height });
      await visit(page, site, '/goals', 'goals-ready');
      const ids = await idsOf(page, site);
      /** What has the keyboard: a key that tells one control from another, whether its focus shows, and its name. */
      const focused = (): Promise<{ key: string; shown: boolean; named: boolean; what: string }> => page.evaluate(`(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return { key: 'body', shown: true, named: true, what: 'body' };
        const style = getComputedStyle(el);
        const ring = (s) => (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none';
        // an SVG mark shows its focus on the shape drawn inside it
        const inner = el.querySelector && el.querySelector('.load-bar-hit');
        const shown = ring(style) || (inner !== null && inner !== undefined && getComputedStyle(inner).strokeWidth !== '0px');
        const labelled = (el.getAttribute('aria-labelledby') || '').split(' ').map((id) => document.getElementById(id)).filter(Boolean).map((n) => n.textContent).join(' ');
        const name = (el.getAttribute('aria-label') || labelled || (el.labels && el.labels.length ? Array.from(el.labels).map((l) => l.textContent).join(' ') : '') || el.textContent || el.getAttribute('title') || el.getAttribute('alt') || el.getAttribute('placeholder') || '').trim();
        const all = Array.from(document.querySelectorAll('*'));
        return { key: String(all.indexOf(el)), shown, named: name !== '', what: el.tagName.toLowerCase() + '[' + (el.getAttribute('data-testid') || el.id || el.className || '') + ']' };
      })()`);
      for (const route of ROUTES) {
        await open(page, site, route, pathOf(route, ids), 'ready');
        await page.evaluate('document.activeElement && document.activeElement.blur && document.activeElement.blur()');
        const seen: string[] = [];
        let last = '';
        let wrapped = false;
        for (let presses = 0; presses < 600; presses += 1) {
          await page.keyboard.press('Tab');
          const now = await focused();
          if (now.key === 'body') { wrapped = true; break; } // the walk left the page for the browser's own controls: no trap
          expect(now.key, `${route.name}: Tab moved on from ${now.what}`).not.toBe(last);
          if (seen.includes(now.key)) { wrapped = true; break; } // back at a control it has been on: it came round
          expect(now.shown, `${route.name}: ${now.what} shows its focus`).toBe(true);
          expect(now.named, `${route.name}: ${now.what} has a name`).toBe(true);
          seen.push(now.key);
          last = now.key;
        }
        expect(wrapped, `${route.name}: the walk came round after ${seen.length} controls`).toBe(true);
        expect(seen.length, `${route.name}: controls reached`).toBeGreaterThan(5);
      }
    });
  }
});
