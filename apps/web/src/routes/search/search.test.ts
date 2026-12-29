// R3-NAV (OWN-D147, UI-140): the search page's rules without a screen: where a hit leads, its words, the pieces of the matched text, the address.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { rowHashTarget } from '../project/project.ts';
import { GROUP_TITLE, KINDS, askable, countText, cutText, fieldLabel, hitHref, inName, parseAll, pieces, searchHref, summaryText } from './search.ts';
import type { Hit } from './search.ts';

const project = { id: 'prj_1', key: 'alpha-upgrade', title: 'Alpha Upgrade', closed: false };
const hit = (over: Partial<Hit>): Hit => ({ kind: 'task', id: 'tsk_1', title: 'Vendor sign-off', field: 'name', snippet: 'Vendor sign-off', marks: [{ start: 0, end: 6 }], exact: false, project, milestoneKind: null, ...over });

describe('search results', () => {
  it('OWN-D147-AC-10 [unit] a hit leads to the row it names: a project to its page, a person to the Person page, a milestone, deadline, task, wait or dependency to its row on the project page, which that page knows how to open', () => {
    expect(hitHref(hit({ kind: 'project', id: 'prj_1' }))).toBe('/projects/alpha-upgrade');
    expect(hitHref(hit({ kind: 'person', id: 'per_9', project: null }))).toBe('/people/per_9');
    const rows: [Partial<Hit>, string, string][] = [
      [{ kind: 'milestone', id: 'mil_1', milestoneKind: 'milestone' }, 'project-row-milestone-mil_1', 'project-section-milestones'],
      [{ kind: 'milestone', id: 'mil_2', milestoneKind: 'deadline' }, 'project-row-deadline-mil_2', 'project-section-milestones'],
      [{ kind: 'task', id: 'tsk_1' }, 'project-row-task-tsk_1', 'project-section-tasks'],
      [{ kind: 'wait', id: 'wat_1' }, 'project-row-wait-wat_1', 'project-section-waits'],
      [{ kind: 'dependency', id: 'dep_1' }, 'project-row-dependency-dep_1', 'project-section-dependencies'],
    ];
    for (const [over, rowId, sectionId] of rows) {
      const href = hitHref(hit(over));
      expect(href, rowId).toBe(`/projects/alpha-upgrade#${rowId}`);
      expect(rowHashTarget(new URL(href, 'http://x').hash), rowId).toEqual({ rowId, sectionId });
    }
  });

  it('OWN-D147-AC-11 [unit] the matched text is cut at its marks and drawn as text: markup in it stays text, and marks that are out of order, overlap or lie outside are dropped without losing a character', () => {
    expect(pieces('Vendor sign-off', [{ start: 0, end: 6 }])).toEqual([{ text: 'Vendor', marked: true }, { text: ' sign-off', marked: false }]);
    expect(pieces('go go', [{ start: 0, end: 2 }, { start: 3, end: 5 }])).toEqual([{ text: 'go', marked: true }, { text: ' ', marked: false }, { text: 'go', marked: true }]);
    expect(pieces('plain', [])).toEqual([{ text: 'plain', marked: false }]);
    expect(pieces('', [])).toEqual([]);
    const text = 'abcdefgh';
    for (const marks of [[{ start: 4, end: 6 }, { start: 1, end: 3 }], [{ start: 0, end: 4 }, { start: 2, end: 6 }], [{ start: 6, end: 20 }], [{ start: -1, end: 2 }], [{ start: 3, end: 3 }], [{ start: 1.5, end: 3 }]]) {
      expect(pieces(text, marks).map((piece) => piece.text).join(''), JSON.stringify(marks)).toBe(text);
    }
    expect(pieces(text, [{ start: 4, end: 6 }, { start: 1, end: 3 }])).toEqual([{ text: 'abcd', marked: false }, { text: 'ef', marked: true }, { text: 'gh', marked: false }]);
    // as the page draws it: `<mark>` around the match, the text itself escaped
    const hostile = '<img src=x onerror="window.__xss=1"> check';
    const drawn = renderToStaticMarkup(createElement('span', null, pieces(hostile, [{ start: 0, end: 4 }]).map((piece, index) => createElement(piece.marked ? 'mark' : 'span', { key: index }, piece.text))));
    expect(drawn).toBe('<span><mark>&lt;img</mark><span> src=x onerror=&quot;window.__xss=1&quot;&gt; check</span></span>');
  });

  it('OWN-D147-AC-12 [unit] the words of a result: a match in the name is marked in the name, any other field is named; counts, the line above, and what is said when more matched than can be shown', () => {
    expect(inName(hit({}))).toBe(true);
    expect(inName(hit({ kind: 'project', field: 'title', title: 'Alpha Upgrade', snippet: 'Alpha Upgrade' }))).toBe(true);
    expect(inName(hit({ kind: 'project', field: 'summary', snippet: 'Upgrade the platform.' }))).toBe(false);
    expect(inName(hit({ title: `${'x'.repeat(200)}`, snippet: `${'x'.repeat(158)}…` }))).toBe(false); // a name cut to a snippet is shown as the match under the whole name
    expect(inName(hit({ kind: 'person', field: 'title', title: 'Avery', snippet: 'Analyst' }))).toBe(false);
    expect([fieldLabel(hit({ kind: 'project', field: 'brief' })), fieldLabel(hit({ field: 'jiraKey' })), fieldLabel(hit({ kind: 'person', field: 'title' })), fieldLabel(hit({ kind: 'person', field: 'aliases' })), fieldLabel(hit({ kind: 'dependency', field: 'ownerText' })), fieldLabel(hit({ field: 'somethingNew' }))])
      .toEqual(['Plan brief', 'Jira key', 'Job title', 'Also known as', 'Waiting on', 'Text']);
    expect(KINDS.map((kind) => GROUP_TITLE[kind])).toEqual(['Projects', 'Milestones and deadlines', 'Tasks', 'Waits', 'Dependencies', 'People']);
    expect([countText('task', 1), countText('task', 12), countText('person', 1), countText('person', 3), countText('milestone', 2)]).toEqual(['1 task', '12 tasks', '1 person', '3 people', '2 milestones and deadlines']);
    expect([summaryText(0, 'zzz'), summaryText(1, 'go'), summaryText(8, 'vendor')]).toEqual(['Nothing matches "zzz".', '1 result for "go"', '8 results for "vendor"']);
    expect(cutText('task', 100, 1200)).toBe('The first 100 of 1200 tasks are shown. Add a word to find the rest.');
  });

  it('OWN-D147-AC-13 [unit] the address holds the query and the kinds shown whole; a query of fewer than 2 or more than 200 characters is not asked', () => {
    expect([askable(null), askable(''), askable(' a '), askable(' go '), askable('x'.repeat(200)), askable('x'.repeat(201))]).toEqual([null, null, null, 'go', 'x'.repeat(200), null]);
    expect(searchHref('')).toBe('/search');
    expect(searchHref('  go live ')).toBe('/search?q=go+live');
    expect(searchHref('a&b=c#d')).toBe('/search?q=a%26b%3Dc%23d');
    expect(new URL(searchHref('a&b=c#d'), 'http://x').searchParams.get('q')).toBe('a&b=c#d');
    expect(searchHref('go', ['task', 'project'])).toBe('/search?q=go&all=project%2Ctask'); // in the order of the page
    expect(parseAll('task,project,goal,,task')).toEqual(['project', 'task']);
    expect(parseAll(null)).toEqual([]);
  });
});
