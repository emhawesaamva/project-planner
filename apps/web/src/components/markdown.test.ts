// P02-AC-12 [unit] `<Markdown>`: raw HTML shows as text, the allow-list of SEC-312, link schemes per SEC-313, images become
// links, `[[wiki]]` is an inert chip, a 100 000-character string renders in 200 ms or less (SEC-310..316, UI-917).
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown, safeLink } from './Markdown.tsx';

const render = (source: string): string => renderToStaticMarkup(createElement(Markdown, { source }));

const ALLOWED_TAGS = new Set(['div', 'p', 'br', 'hr', 'strong', 'em', 'del', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'span']);
const ALLOWED_ATTRIBUTES: Record<string, string[]> = { div: ['class', 'data-testid'], th: ['align'], td: ['align'], a: ['href', 'title', 'rel', 'target'], span: ['class', 'data-wiki'], ol: ['start'] };

/** The DOM of the output holds no element or attribute outside SEC-312 (a scan of the serialised markup). */
function assertAllowList(html: string): void {
  for (const match of html.matchAll(/<([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*\/?>/g)) {
    const tag = (match[1] ?? '').toLowerCase();
    expect(ALLOWED_TAGS.has(tag), `tag <${tag}> in ${html}`).toBe(true);
    for (const attribute of (match[2] ?? '').matchAll(/\s+([^\s="]+)(?:="[^"]*")?/g)) {
      const name = attribute[1] ?? '';
      expect(ALLOWED_ATTRIBUTES[tag]?.includes(name), `attribute ${name} on <${tag}> in ${html}`).toBe(true);
    }
  }
}

describe('<Markdown>', () => {
  it('P02-AC-12 [unit] raw HTML shows as text, the allow-list holds, links obey SEC-313, images become links, wiki links are inert chips, 100 000 characters render in 200 ms', () => {
    // SEC-311: raw HTML is literal text, never an element
    const corpus = [
      '<script>window.__xss=1</script>',
      '<img src=x onerror="window.__xss=1">',
      '<svg onload=window.__xss=1>',
      '<iframe srcdoc="<script>window.__xss=1</script>"></iframe>',
      '<style>@import url(//evil.example/x.css)</style>',
      '<form action=//evil.example><button>go</button></form>',
      '"><svg/onload=window.__xss=1>',
      '<a href="x" onclick="window.__xss=1">x</a>',
      '| h |\n|---|\n| <b onmouseover=1>cell</b> |',
    ];
    for (const source of corpus) {
      const html = render(source);
      assertAllowList(html);
      expect(html, source).not.toMatch(/<(script|img|svg|iframe|style|form|button|b|object|embed)[\s>/]/i);
    }
    expect(render('<script>alert(1)</script>')).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');

    // SEC-313: schemes are judged on the decoded, stripped, lower-cased value
    for (const bad of ['javascript:alert(1)', 'JaVa&#x09;ScRiPt:alert(1)', 'java\tscript:alert(1)', '&#106;avascript:alert(1)', 'data:text/html;base64,PHNjcmlwdD4=', 'vbscript:x', 'file:///etc/passwd', 'blob:https://x/y', '//evil.example/', '/\\evil.example', '\\\\evil.example', '%6Aavascript:alert(1)', ' javascript:alert(1)', 'relative/path', '#frag']) {
      const html = render(`[x](<${bad}>)`);
      expect(html, bad).not.toContain('<a ');
      expect(html, bad).toContain('[x]');
    }
    expect(render('[x](javascript:alert(1))')).toContain('[x]');
    for (const good of ['https://example.test/a', 'http://example.test/a', 'mailto:avery@example.test', '/projects/alpha-upgrade']) expect(safeLink(good), good).not.toBeNull();
    expect(safeLink('//host')).toBeNull();
    const external = render('[a](https://example.test/p?q=1 "title")');
    expect(external).toContain('href="https://example.test/p?q=1"');
    expect(external).toContain('rel="noopener noreferrer nofollow"');
    expect(external).toContain('target="_blank"');
    expect(external).toContain('title="title"');
    const internal = render('[p](/projects/alpha-upgrade)');
    expect(internal).toContain('href="/projects/alpha-upgrade"');
    expect(internal).not.toContain('target=');
    for (const html of [external, internal, render('[m](mailto:a@example.test)')]) assertAllowList(html);

    // SEC-314: an image is never an <img>; it is a link [image: alt] that obeys SEC-313
    const image = render('![a](https://example.test/p.png)');
    expect(image).not.toContain('<img');
    expect(image).toContain('>[image: a]</a>');
    expect(image).toContain('rel="noopener noreferrer nofollow"');
    expect(render('![a](javascript:alert(1))')).not.toContain('<a ');
    expect(render('![a](javascript:alert(1))')).toContain('[image: a]');

    // SEC-315: [[wiki]] is an inert chip, escaped
    expect(render('see [[Alpha Upgrade]] now')).toContain('<span class="wiki-chip" data-wiki="Alpha Upgrade">Alpha Upgrade</span>');
    const hostile = render('[[wiki<script>window.__xss=1</script>]]');
    assertAllowList(hostile);
    expect(hostile).not.toContain('<script');

    // SEC-312: headings one level lower, minimum h3; tables keep align; code is text; task-list boxes are not inputs
    expect(render('# one')).toContain('<h3>one</h3>');
    expect(render('## two')).toContain('<h3>two</h3>');
    expect(render('### three')).toContain('<h4>three</h4>');
    expect(render('###### six')).toContain('<h6>six</h6>');
    const table = render('| a | b |\n|:-:|--:|\n| 1 | 2 |');
    expect(table).toContain('<th align="center">a</th>');
    expect(table).toContain('<td align="right">2</td>');
    assertAllowList(table);
    expect(render('- [x] done\n- [ ] open')).not.toContain('<input');
    expect(render('`<b>x</b>` and\n\n```\n<i>y</i>\n```')).toContain('&lt;b&gt;x&lt;/b&gt;');
    const rich = render('**bold** *em* ~~del~~ > not a quote\n\n> quoted\n\n1. one\n2. two\n\n---\n\nline  \nbreak');
    assertAllowList(rich);
    expect(rich).toContain('<strong>bold</strong>');
    expect(rich).toContain('<blockquote>');
    expect(rich).toContain('<hr/>');

    // performance: 100 000 characters in 200 ms or less, for three shapes
    const shapes = ['x'.repeat(100_000), 'word '.repeat(20_000), 'line **bold** [l](https://example.test/a) `c`\n\n'.repeat(2_500).slice(0, 100_000)];
    for (const shape of shapes) {
      // Median of three runs: the first run pays JIT warm-up and the suite runs in parallel with other files,
      // so a single sample flaps by tens of milliseconds. The 200 ms threshold itself is unchanged.
      render(shape); // warm-up, unmeasured
      const samples: number[] = [];
      for (let run = 0; run < 3; run += 1) {
        const started = performance.now();
        render(shape);
        samples.push(performance.now() - started);
      }
      const elapsed = [...samples].sort((a, b) => a - b)[1] ?? Infinity;
      expect(elapsed, `shape of ${shape.length} characters`).toBeLessThanOrEqual(200);
    }
  });
});
