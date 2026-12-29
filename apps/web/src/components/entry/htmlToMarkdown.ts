// R2-PAGE step 1 (P03-AC-14, SEC-317): pasted HTML becomes Markdown; the HTML itself is never stored. Only the elements of the SEC-312 allow-list
// are turned into Markdown (headings, paragraphs, emphasis, code, quotes, lists, links, tables, rules, line breaks); every other element keeps its
// text only; `script`, `style` and their like are dropped with their content. A link keeps its address only when `safeLink` accepts it (SEC-313).
// Pure and DOM-free (a small tolerant tokenizer), so a unit test drives it and nothing is ever parsed by the browser as HTML.
import { safeLink } from '../Markdown.tsx';

interface El { tag: string; attrs: Record<string, string>; children: Node[] }
type Node = El | string;

const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'col', 'wbr', 'area', 'base', 'embed', 'source', 'track']);
const DROPPED = new Set(['script', 'style', 'head', 'title', 'iframe', 'object', 'embed', 'svg', 'math', 'noscript', 'template', 'select', 'textarea', 'button', 'input', 'audio', 'video', 'canvas', 'meta', 'link']);
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title']);
const BLOCK = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'figure', 'figcaption', 'address', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'ul', 'ol', 'li', 'pre', 'hr', 'table', 'dl', 'dt', 'dd', 'details', 'summary']);

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rarr: '→', larr: '←', copy: '©', reg: '®', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (all, name: string) => {
    if (name.startsWith('#')) {
      const code = name[1]?.toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[name.toLowerCase()] ?? all;
  });
}

function attributes(source: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of source.matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    const name = (match[1] ?? '').toLowerCase();
    if (name && out[name] === undefined) out[name] = decode(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return out;
}

/** A tolerant tree of the fragment: unknown and unbalanced tags never throw. */
function parse(html: string): Node[] {
  const root: El = { tag: '#root', attrs: {}, children: [] };
  const stack: El[] = [root];
  const top = (): El => stack[stack.length - 1] as El;
  const tagAt = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\?[^>]*>|<\/([a-zA-Z][^\s>/]*)[^>]*>|<([a-zA-Z][^\s>/]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = tagAt.exec(html)) !== null) {
    if (match.index > last) top().children.push(html.slice(last, match.index));
    last = tagAt.lastIndex;
    if (match[1] !== undefined) {
      const name = match[1].toLowerCase();
      const at = stack.map((el) => el.tag).lastIndexOf(name);
      if (at > 0) stack.length = at; // closes it and anything left open inside it
    } else if (match[2] !== undefined) {
      const name = match[2].toLowerCase();
      const el: El = { tag: name, attrs: attributes(match[3] ?? ''), children: [] };
      if (name === 'li') { const open = stack.map((e) => e.tag).lastIndexOf('li'); const list = Math.max(stack.map((e) => e.tag).lastIndexOf('ul'), stack.map((e) => e.tag).lastIndexOf('ol')); if (open > list) stack.length = open; }
      if (BLOCK.has(name)) { const para = stack.map((e) => e.tag).lastIndexOf('p'); if (para > 0) stack.length = para; } // a block ends an open paragraph
      if ((name === 'td' || name === 'th') && (top().tag === 'td' || top().tag === 'th')) stack.pop();
      if (name === 'tr' && top().tag === 'tr') stack.pop();
      top().children.push(el);
      if (RAW_TEXT.has(name)) {
        const close = new RegExp(`</${name}\\s*>`, 'i').exec(html.slice(last));
        last = close ? last + close.index + close[0].length : html.length; // its content is not HTML and is dropped
        tagAt.lastIndex = last;
      } else if (!VOID.has(name) && !(match[3] ?? '').trimEnd().endsWith('/')) {
        stack.push(el);
      }
    }
  }
  if (last < html.length) top().children.push(html.slice(last));
  return root.children;
}

const isEl = (node: Node): node is El => typeof node !== 'string';
const plainText = (nodes: Node[]): string => nodes.map((node) => (isEl(node) ? (DROPPED.has(node.tag) ? '' : node.tag === 'br' ? '\n' : plainText(node.children)) : decode(node))).join('');

/** Markdown's own characters in running text, so pasted text is never read as markup. `[` and `]` stay: `[[wiki]]` must survive. */
function escapeText(text: string): string {
  return text
    .replace(/([\\`*<])/g, '\\$1')
    .replace(/(^|[^A-Za-z0-9])_|_(?![A-Za-z0-9])/g, (all) => all.replace('_', '\\_'));
}

const wrap = (mark: string, body: string): string => {
  const inner = body.trim();
  if (inner === '') return body;
  return `${/^\s/.test(body) ? ' ' : ''}${mark}${inner}${mark}${/\s$/.test(body) ? ' ' : ''}`;
};

function inline(nodes: Node[], cell = false): string {
  let out = '';
  for (const node of nodes) {
    if (!isEl(node)) {
      const text = escapeText(decode(node).replace(/\s+/g, ' '));
      out += cell ? text.replace(/\|/g, '\\|') : text;
      continue;
    }
    if (DROPPED.has(node.tag)) continue;
    const body = (): string => inline(node.children, cell);
    switch (node.tag) {
      case 'strong': case 'b': out += wrap('**', body()); break;
      case 'em': case 'i': out += wrap('*', body()); break;
      case 'del': case 's': case 'strike': out += wrap('~~', body()); break;
      case 'code': case 'kbd': case 'samp': { const text = plainText(node.children).replace(/\s+/g, ' ').trim(); if (text) out += text.includes('`') ? `\`\` ${text} \`\`` : `\`${cell ? text.replace(/\|/g, '\\|') : text}\``; break; }
      case 'br': out += cell ? ' ' : '  \n'; break;
      case 'a': {
        const text = body().trim();
        const link = node.attrs.href ? safeLink(node.attrs.href) : null;
        out += link && text ? `[${text}](${link.href.replace(/[()\s]/g, (c) => encodeURIComponent(c))})` : text; // an unsafe address leaves the text
        break;
      }
      case 'img': {
        const alt = escapeText(node.attrs.alt ?? '');
        const link = node.attrs.src ? safeLink(node.attrs.src) : null;
        out += link ? `![${alt}](${link.href.replace(/[()\s]/g, (c) => encodeURIComponent(c))})` : alt; // SEC-314: shown as a link, never loaded
        break;
      }
      case 'span':
        // a wiki chip of the app's own pages copies as its text; put the brackets back
        if (node.attrs['data-wiki'] !== undefined || /(^|\s)wiki-chip(\s|$)/.test(node.attrs.class ?? '')) { out += `[[${plainText(node.children).trim()}]]`; break; }
        out += body();
        break;
      default: out += BLOCK.has(node.tag) ? ` ${body()} ` : body();
    }
  }
  return out;
}

const tidy = (text: string): string => text.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
const indent = (text: string, prefix: string): string => text.split('\n').map((line, i) => (i === 0 ? line : line === '' ? '' : `${prefix}${line}`)).join('\n');

function table(el: El): string {
  const rows: El[] = [];
  const collect = (nodes: Node[]) => { for (const node of nodes) if (isEl(node)) { if (node.tag === 'tr') rows.push(node); else if (['thead', 'tbody', 'tfoot'].includes(node.tag)) collect(node.children); } };
  collect(el.children);
  const cells = rows.map((row) => row.children.filter(isEl).filter((c) => c.tag === 'td' || c.tag === 'th').map((c) => tidy(inline(c.children, true)).replace(/\n/g, ' ')));
  const width = Math.max(0, ...cells.map((row) => row.length));
  if (width === 0) return '';
  const line = (row: string[]): string => `| ${Array.from({ length: width }, (_, i) => row[i] ?? '').join(' | ')} |`;
  const [head, ...body] = cells;
  return [line(head ?? []), `| ${Array.from({ length: width }, () => '---').join(' | ')} |`, ...body.map(line)].join('\n');
}

function list(el: El): string {
  const ordered = el.tag === 'ol';
  let number = Number(el.attrs.start ?? '1') || 1;
  const items: string[] = [];
  for (const child of el.children) {
    if (!isEl(child) || child.tag !== 'li') continue;
    const marker = ordered ? `${number}. ` : '- ';
    number += 1;
    const body = blocks(child.children).join('\n');
    items.push(`${marker}${indent(body, ' '.repeat(marker.length))}`);
  }
  return items.join('\n');
}

/** The block-level Markdown of a run of nodes: one string per block. */
function blocks(nodes: Node[]): string[] {
  const out: string[] = [];
  let run: Node[] = [];
  const flush = () => { const text = tidy(inline(run)); if (text) out.push(text); run = []; };
  for (const node of nodes) {
    if (!isEl(node) || !BLOCK.has(node.tag)) { if (!isEl(node) || !DROPPED.has(node.tag)) run.push(node); continue; }
    flush();
    switch (node.tag) {
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': { const text = tidy(inline(node.children)).replace(/\n/g, ' '); if (text) out.push(`${'#'.repeat(Number(node.tag[1]))} ${text}`); break; }
      case 'blockquote': { const inner = blocks(node.children).join('\n\n'); if (inner) out.push(inner.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n')); break; }
      case 'ul': case 'ol': { const text = list(node); if (text) out.push(text); break; }
      case 'pre': { const code = plainText(node.children).replace(/^\n/, '').replace(/\n$/, ''); if (code.trim()) { const fence = code.includes('```') ? '~~~~' : '```'; out.push(`${fence}\n${code}\n${fence}`); } break; }
      case 'hr': out.push('---'); break;
      case 'table': { const text = table(node); if (text) out.push(text); break; }
      default: out.push(...blocks(node.children));
    }
  }
  flush();
  return out;
}

/** Markdown of a pasted HTML fragment. Empty when the fragment holds no text. */
export function htmlToMarkdown(html: string): string {
  const body = /<body[^>]*>([\s\S]*?)(?:<\/body>|$)/i.exec(html);
  return blocks(parse(body ? body[1] ?? '' : html)).join('\n\n');
}
