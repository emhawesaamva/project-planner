// SEC-330 (OWN-D160): the XSS corpus in every text a change set can store, and every screen that draws one. The fields are not listed
// here: they are read off the entity registry (`storedTexts`), so a new field is seeded the day it is registered and fails this test
// until a screen draws it or DRAWN_NOWHERE says why none does. The application is the production build served by the API.
//
// The content security policy stops an injected handler, so "nothing ran" alone would pass on a page that does build markup from a
// text. What decides is the document itself: `SCAN` reads every element and attribute of the whole page, and its own control shows that
// it finds each payload when it is put in as HTML.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { PRODUCTION_ENTITIES } from '../../apps/api/src/entities/index.ts';
import { oneOfEach, patchFor, storedTexts } from '../../apps/api/test/support/stored-text.ts';
import type { StoredText } from '../../apps/api/test/support/stored-text.ts';
import { entryTest, expect, read, visit, write } from '../support/entry.ts';
import { ROUTES } from '../p14-hardening/routes.ts';

type Json = Record<string, unknown>;
interface Payload { name: string; value: string; markup: boolean; lines?: true }
const PAYLOADS = (JSON.parse(readFileSync(new URL('../../fixtures/xss-corpus.json', import.meta.url), 'utf8')) as { payloads: Payload[] }).payloads;

const test = entryTest('xc');

/** Fields whose shape lets no payload through at all (a key, a tag, a colour, a zone): what is refused is not stored. */
const REFUSED = ['goals.color', 'milestones.externalRefs[].system', 'people.color', 'projects.epic', 'projects.key', 'projects.tags[]', 'settings.timezone', 'tasks.externalRefs[].system'];
/** Fields with a shape that still leaves room for one: the payload inside the shape. */
const SHAPED: Record<string, (mark: string) => string> = {
  url: (mark) => `https://example.test/${mark}/"><svg/onload=window.__xss=1>`,
  jiraBaseUrl: (mark) => `https://example.test/${mark}/"><svg/onload=window.__xss=1>`,
  email: (mark) => `"><svg/onload=window.__xss=1>${mark}@example.test`,
};
/** Stored, and drawn by no screen: each with where it is used instead. A field that starts to be drawn must leave this list. */
const DRAWN_NOWHERE: Record<string, string> = {
  'attachments.note': 'API and connector only: the application says how many attachments a project has, and lists none',
  'attachments.title': 'API and connector only, as the note',
  'attachments.url': 'API and connector only, as the note',
  'milestones.externalRefs[].note': 'API and connector only: a reference is drawn as its key, linked to its address',
  'people.email': 'API only: the Team form knows whether there is one, and shows none',
  'people.team': 'API and connector only: neither Team nor the Person page has it',
  'people.wikiPage': 'API and connector only: neither Team nor the Person page has it',
  'settings.horizonNotes[].note': 'API and connector only: Settings has no field for it',
  'tasks.externalRefs[].note': 'API and connector only: a reference is drawn as its key',
  'tasks.externalRefs[].url': 'never used: the address of a Jira key is built from the settings (OWN-D130)',
};
/** Drawn only as the match of a search (OWN-D147). */
const SEARCHED = ['people.aliases[]', 'people.fullName', 'people.title'];

/** The payloads of one line, packed so that a name (120 characters) holds a mark and as many whole payloads as fit. */
function packed(values: readonly string[]): string[] {
  const out: string[] = [];
  for (const value of [...values].sort((a, b) => b.length - a.length)) {
    const at = out.findIndex((held) => held.length + 1 + value.length <= 108);
    if (at === -1) out.push(value);
    else out[at] = `${out[at]} ${value}`;
  }
  return out;
}

const lastOf = (path: string): string => (path.split('.').at(-1) as string).replace('[]', '');
const accepts = (field: StoredText, value: string): boolean => PRODUCTION_ENTITIES.get(field.entity)?.patchSchema.safeParse(patchFor(field.path, value)).success === true;

/** Two patches of one record as one: the first item of an array holds the members of both. */
function merge(a: Json, b: Json): Json {
  const out: Json = { ...a };
  for (const [key, value] of Object.entries(b)) {
    const held = out[key];
    if (Array.isArray(held) && Array.isArray(value) && typeof held[0] === 'object') out[key] = [merge(held[0] as Json, value[0] as Json)];
    else if (held && value && typeof held === 'object' && typeof value === 'object' && !Array.isArray(held)) out[key] = merge(held as Json, value as Json);
    else out[key] = value;
  }
  return out;
}

/** Puts a value at its path: two fields of one nested object are made by two patches, and the second brings its own defaults for the first. */
function putAt(data: Json, path: string, value: string): void {
  const parts = path.split('.');
  let at: Json = data;
  for (const [index, part] of parts.entries()) {
    const array = part.endsWith('[]');
    const key = array ? part.slice(0, -2) : part;
    if (index === parts.length - 1) {
      if (array) (at[key] as string[])[0] = value;
      else at[key] = value;
    } else at = (array ? (at[key] as Json[])[0] : at[key]) as Json;
  }
}

/** Reads the whole document: what is in it that no page of the application makes, and every string it shows or holds. */
const SCAN = `(() => {
  const faults = [];
  const strings = [document.title, document.body ? document.body.textContent : ''];
  const own = (url) => url.origin === location.origin;
  if (window.__xss !== undefined) faults.push('a payload ran');
  const never = new Set(['xss-probe', 'iframe', 'frame', 'object', 'embed', 'applet', 'base', 'style']);
  for (const el of document.querySelectorAll('*')) {
    const tag = el.localName;
    if (never.has(tag)) faults.push('<' + tag + '>');
    if (tag === 'script' && !el.hasAttribute('src')) faults.push('<script> without a source');
    if (tag === 'form' && el.hasAttribute('action')) faults.push('<form action>');
    for (const { name, value } of el.attributes) {
      strings.push(value);
      if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') faults.push('<' + tag + ' ' + name + '>');
      if (!['href', 'src', 'xlink:href', 'data', 'poster', 'background', 'action'].includes(name)) continue;
      let url;
      try { url = new URL(value, location.href); } catch { faults.push('<' + tag + ' ' + name + '> unreadable'); continue; }
      if (tag !== 'a' && url.protocol === 'data:') continue;
      if (!['http:', 'https:', 'mailto:'].includes(url.protocol)) faults.push('<' + tag + ' ' + name + '=' + url.protocol + '>');
      else if (url.protocol !== 'mailto:' && !own(url)) {
        const rel = (el.getAttribute('rel') || '').split(' ');
        if (tag !== 'a' || el.target !== '_blank' || !['noopener', 'noreferrer', 'nofollow'].every((word) => rel.includes(word))) faults.push('<' + tag + ' ' + name + '> to ' + url.host);
      }
    }
    if ('value' in el && typeof el.value === 'string') strings.push(el.value);
  }
  return { faults: [...new Set(faults)], text: strings.join('\\u0001') };
})()`;
const scan = (page: Page): Promise<{ faults: string[]; text: string }> => page.evaluate(SCAN);

/** The controls that open what a view does not show at once, one of each kind: forms, menus, cells, boxes to unfold. */
const OPENERS = /^(?!.*(delete|undo|redo|discard|signout)).*(edit|toggle|filter-button|expand-all|archive|-add\b|load-cell|button-more|button-add|history-button)/;

test.describe('the XSS corpus over every stored text', () => {
  test.setTimeout(540_000); // every route and every form of a set of records per pair of payloads: a walk, not one screen

  test('OWN-D160-AC-20 [e2e] SEC-330: the check of the next test finds every payload of the corpus that is markup when it is put into a page as HTML, and finds nothing in the same payload put in as text', async ({ browser }) => {
    const context = await browser.newContext(); // a page of its own, outside the application: here the payloads are meant to be markup
    await context.route('**/*', (route) => (route.request().isNavigationRequest() ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>control</title><main></main>' }) : route.abort()));
    const page = await context.newPage();
    for (const payload of PAYLOADS.filter((entry) => entry.markup)) {
      await page.goto('http://control.test/');
      await page.evaluate(`document.querySelector('main').textContent = ${JSON.stringify(payload.value)}`);
      expect((await scan(page)).faults, `${payload.name} as text`).toEqual([]);
      await page.evaluate(`document.querySelector('main').innerHTML = ${JSON.stringify(payload.value)}`);
      expect((await scan(page)).faults, `${payload.name} as HTML`).not.toEqual([]);
    }
    expect(PAYLOADS.filter((entry) => entry.markup).length).toBeGreaterThanOrEqual(15);
    await context.close();
  });

  test('OWN-D160-AC-21 [e2e] SEC-330, SEC-310 to SEC-315: every payload of the corpus is stored in every text field of the entity registry that takes it, and in the reason of a change; on every route, on the page of every record and in every form, menu and box they open, nothing runs, the policy is not violated, nothing is asked of another origin and no element, handler or address in the whole document comes from a stored text; every field is drawn on a screen, whole when it is a line, or is listed with its reason', async ({ page, entrySite, request, bearer }) => {
    const send = <T>(body: Json): Promise<T> => write<T>(request, entrySite, bearer, 'post', '/changes', body);
    const fields = storedTexts();
    const id = (field: StoredText): string => `${field.entity}.${field.path}`;
    const lines = packed(PAYLOADS.filter((entry) => !entry.lines).map((entry) => entry.value));
    const taking = fields.filter((field) => SHAPED[lastOf(field.path)] === undefined && lines.some((value) => accepts(field, value)));
    const shaped = fields.filter((field) => SHAPED[lastOf(field.path)] !== undefined);
    expect(fields.filter((field) => !taking.includes(field) && !shaped.includes(field)).map(id)).toEqual(REFUSED);
    for (const field of fields) expect(accepts(field, `${SHAPED[lastOf(field.path)]?.('m') ?? ''}${'x'.repeat(100_000)}`), `${id(field)}: a text of 100,000 characters`).toBe(false);

    // one set of records per line of payloads: a line of text holds a mark and that line, a Markdown field the mark and the whole corpus
    const rounds = lines.length;
    const markOf = (field: string, round: number): string => `zq${[...fields.map(id), 'reason'].indexOf(field)}r${round}z`;
    const valueOf = (field: StoredText, round: number): string => {
      const mark = markOf(id(field), round);
      if (shaped.includes(field)) return (SHAPED[lastOf(field.path)] as (mark: string) => string)(mark);
      return field.kind === 'markdown' ? [mark, ...PAYLOADS.map((entry) => entry.value)].join('\n\n') : `${mark} ${lines[round]}`;
    };
    const dataOf = (entity: string, round: number, keep: (field: StoredText) => boolean = () => true): Json => {
      const mine = [...taking, ...shaped].filter((field) => field.entity === entity && keep(field));
      const data = mine.reduce<Json>((held, field) => merge(held, patchFor(field.path, valueOf(field, round))), {});
      for (const field of mine) putAt(data, field.path, valueOf(field, round));
      return data;
    };
    const closing = (field: StoredText): boolean => field.path.startsWith('closure.');

    const keys: string[] = [];
    const people: string[] = [];
    for (let round = 0; round < rounds; round += 1) {
      const suffix = `-${round}`;
      const operations = oneOfEach(suffix).map((operation) => ({ ...operation, data: merge(operation.data as Json, dataOf(String(operation.entity), round, (field) => !closing(field))) }));
      const reference = operations.filter((operation) => ['goals', 'groups', 'people', 'events'].includes(String((operation as Json).entity)));
      const first = await send<{ idMap: Record<string, string> }>({ operations: reference });
      const ids = first.idMap;
      const rest = operations.filter((operation) => !reference.includes(operation)).map((operation) => {
        const data = operation.data as Json;
        if ((operation as Json).entity === 'projects') Object.assign(data, { goalIds: [ids.goals], groupId: ids.groups });
        if (data.personId === '@people') data.personId = ids.people;
        return operation;
      });
      const closed = { op: 'create', entity: 'projects', data: merge({ key: `closed${suffix}`, title: `Closed ${round}`, lifecycle: 'complete', startDate: '2026-11-02' }, dataOf('projects', round, closing)) };
      await send({ operations: [...rest, closed] });
      keys.push(`one-of-each${suffix}`, `closed${suffix}`);
      people.push(ids.people as string);
    }
    // the reason of a change, and the settings, which hold one value at a time
    const setSettings = async (round: number): Promise<void> => {
      const reason = `${markOf('reason', round)} ${lines[round]}`;
      const current = await read<{ version: number }>(request, entrySite, bearer, '/settings');
      const data = dataOf('settings', round);
      const headers = { authorization: `Bearer ${bearer}` };
      const preview = await request.post(`${entrySite.api.baseUrl}/api/v1/changes/preview`, { headers, data: { reason, operations: [{ op: 'update', entity: 'settings', id: 'settings', expectedVersion: current.version, data }] } });
      expect(preview.status(), await preview.text()).toBe(200);
      const { previewHash } = ((await preview.json()) as { data: { previewHash: string } }).data;
      const saved = await request.patch(`${entrySite.api.baseUrl}/api/v1/settings`, { headers: { ...headers, 'if-match': `"${current.version}"` }, data: { ...data, reason, previewHash } });
      expect(saved.status(), await saved.text()).toBe(200);
    };
    // one project in the trash and one in the archive, for the lists of Settings
    const versionOf = async (key: string): Promise<number> => (await read<{ version: number }>(request, entrySite, bearer, `/projects/${key}`)).version;
    const headersOf = (version: number): Record<string, string> => ({ authorization: `Bearer ${bearer}`, 'if-match': `"${version}"` });
    const removed = await request.delete(`${entrySite.api.baseUrl}/api/v1/projects/closed-1?reason=${encodeURIComponent('sent to the trash')}`, { headers: headersOf(await versionOf('closed-1')) });
    expect(removed.status(), await removed.text()).toBeLessThan(300);
    const archived = await request.post(`${entrySite.api.baseUrl}/api/v1/projects/closed-2/archive`, { headers: headersOf(await versionOf('closed-2')), data: { reason: 'sent to the archive' } });
    expect(archived.status(), await archived.text()).toBeLessThan(300);
    keys.splice(keys.indexOf('closed-1'), 1);
    keys.splice(keys.indexOf('closed-2'), 1);

    await page.addInitScript('window.__xss = undefined');
    page.setDefaultTimeout(15_000);
    let dialogs = 0;
    page.on('dialog', (dialog) => { dialogs += 1; void dialog.dismiss(); });
    const shown = new Map<string, Set<string>>(); // a mark, and the views it was seen on
    const seen: string[] = [];
    let views = 0;
    // what a click opens may ask the server first: the document is read when nothing is on its way any more
    let asked = 0;
    page.on('request', () => { asked += 1; });
    page.on('requestfinished', () => { asked -= 1; });
    page.on('requestfailed', () => { asked -= 1; });
    const look = async (where: string): Promise<void> => {
      await page.evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))');
      await expect.poll(() => asked, { intervals: [20, 50, 100] }).toBeLessThanOrEqual(0);
      const { faults, text } = await scan(page);
      expect(faults, where).toEqual([]);
      views += 1;
      for (const [mark] of text.matchAll(/zq\d+r\d+z/g)) (shown.get(mark) ?? shown.set(mark, new Set()).get(mark))?.add(where);
      seen.push(text);
    };
    const open = async (path: string, ready: string): Promise<void> => {
      await visit(page, entrySite, path, ready);
      await look(path);
      const kinds = new Map<string, string>();
      for (const testId of await page.locator('button[data-testid]:visible:enabled, [role="button"][data-testid]:visible').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid') ?? ''))) {
        if (!OPENERS.test(testId)) continue;
        const kind = testId.replace(/[a-z]{3}_[0-9A-Z]{26}/g, 'ID').replace(/(one-of-each|closed)-\d+/g, 'KEY').replace(/\d+/g, 'N');
        if (!kinds.has(kind)) kinds.set(kind, testId);
      }
      for (const testId of kinds.values()) {
        const control = page.getByTestId(testId).first();
        if (!(await control.isVisible())) await visit(page, entrySite, path, ready); // the one before it left the page changed
        // by the keyboard: a control may lie under the text it belongs to, which takes a pointer's click for itself
        await control.focus();
        await page.keyboard.press('Enter');
        await look(`${path} ${testId}`);
        await page.keyboard.press('Escape');
        if (!page.url().endsWith(path) || (await page.getByRole('dialog').count()) > 0) await visit(page, entrySite, path, ready);
      }
    };

    for (const route of ROUTES) {
      const path = typeof route.path === 'string' ? route.path.replace('alpha-upgrade', keys[0] as string).replace('q=vendor', 'q=zq') : route.path({ person: people[0] as string });
      await open(path, route.ready);
    }
    for (let round = 0; round < rounds; round += 1) {
      await setSettings(round); // the name of the installation is in the header of every page
      for (const key of keys.filter((entry) => entry.endsWith(`-${round}`))) {
        if (round === 0) await open(`/projects/${key}`, 'project-ready');
        else {
          await visit(page, entrySite, `/projects/${key}`, 'project-ready');
          await look(`/projects/${key}`);
          if (!key.startsWith('one-of-each')) continue;
          // the health note is a line that is drawn as Markdown: letter by letter it is in its editor only
          await page.getByTestId('project-edit-healthnote').focus();
          await page.keyboard.press('Enter');
          await expect(page.getByRole('textbox', { name: 'Health note' })).toBeVisible();
          await look(`/projects/${key} health note`);
        }
      }
      await visit(page, entrySite, `/people/${people[round]}`, 'person-ready');
      await look(`/people/${people[round]}`);
    }
    // the closed projects: what is recorded at the end of one is in its unfolded card, and in the form that edits it
    await visit(page, entrySite, '/projects?lifecycle=complete', 'projects-ready');
    await page.getByTestId('projects-expand-all').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('projects-closure-closed-0')).toBeVisible();
    await look('/projects?lifecycle=complete unfolded');
    await page.getByTestId('projects-closure-closed-0').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await look('/projects?lifecycle=complete closure form');
    // the texts of a person that only a search shows: the page repeats what was asked for, so the text itself is looked for in the hit
    for (const field of taking.filter((entry) => SEARCHED.includes(id(entry)))) {
      for (let round = 0; round < rounds; round += 1) {
        await visit(page, entrySite, `/search?q=${markOf(id(field), round)}`, 'search-ready');
        await expect(page.getByTestId(`search-match-${people[round]}`), id(field)).toContainText(valueOf(field, round));
        await look(`/search for ${id(field)}`);
      }
    }
    await open('/settings/general', 'settings-ready');
    await open('/history', 'history-ready');

    expect(dialogs).toBe(0);
    expect(views).toBeGreaterThan(100);
    // every field that holds a payload was on a screen, in the text or in a form
    const drawn = (field: string): boolean => [...shown.keys()].some((mark) => mark.startsWith(`zq${[...fields.map(id), 'reason'].indexOf(field)}r`));
    const undrawn = [...[...taking, ...shaped].map(id), 'reason'].filter((field) => !drawn(field));
    expect(undrawn.sort()).toEqual(Object.keys(DRAWN_NOWHERE).sort());
    // and a line was drawn whole at least once, letter by letter, so it was not dropped or cut before it could do harm
    const cut = taking.filter((field) => field.kind === 'line' && DRAWN_NOWHERE[id(field)] === undefined).flatMap((field) => {
      const drawnRounds = lines.map((_, round) => round).filter((round) => shown.has(markOf(id(field), round)));
      return drawnRounds.filter((round) => !seen.some((text) => text.includes(valueOf(field, round)))).map((round) => `${id(field)}: ${valueOf(field, round)}`);
    });
    expect(cut).toEqual([]);
  });
});
