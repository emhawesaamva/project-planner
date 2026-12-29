// SEC-310..316, P02-AC-12: the one `<Markdown>` renderer. Pipeline (SEC-311): CommonMark + GFM parsed by
// mdast-util-from-markdown with the micromark GFM extension (raw HTML is never interpreted: an `html` node is shown as
// literal text) -> mdast tree -> an allow-list switch that builds React elements. No HTML string is ever produced, so
// `dangerouslySetInnerHTML` is not used and a tag outside SEC-312 cannot exist in the output.
import { Fragment, useMemo } from 'react';
import type { ReactNode } from 'react';
import { Link, useInRouterContext } from 'react-router';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfm } from 'micromark-extension-gfm';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import type { Definition, PhrasingContent, Root, RootContent, TableCell } from 'mdast';

type Node = Root | RootContent;
type Align = 'left' | 'center' | 'right';

export interface SafeLink { href: string; kind: 'internal' | 'external' | 'mailto' }

// eslint-disable-next-line no-control-regex -- SEC-313: control characters are stripped before the scheme is judged
const CONTROL_OR_SPACE = /[\u0000-\u0020\u007f-\u009f\u200b-\u200d\u2028\u2029\ufeff]/g;

/** SEC-313: https, http, mailto and a relative path with a single leading `/`; judged on the decoded, stripped, lower-cased value. */
export function safeLink(raw: string): SafeLink | null {
  const stripped = raw.replace(CONTROL_OR_SPACE, '');
  let decoded = stripped;
  try {
    decoded = decodeURIComponent(stripped).replace(CONTROL_OR_SPACE, '');
  } catch {
    // a malformed escape cannot hide a scheme: the stripped form is still judged below
  }
  for (const candidate of [stripped, decoded]) {
    const lower = candidate.toLowerCase();
    const relative = lower.startsWith('/') && !lower.startsWith('//') && !lower.startsWith('/\\');
    if (!(lower.startsWith('https:') || lower.startsWith('http:') || lower.startsWith('mailto:') || relative)) return null;
  }
  const lower = stripped.toLowerCase();
  if (lower.startsWith('mailto:')) return { href: stripped, kind: 'mailto' };
  if (lower.startsWith('/')) return { href: stripped, kind: 'internal' };
  return { href: stripped, kind: 'external' };
}

const WIKI = /\[\[([^[\]]{1,200})\]\]/g;
const EXTERNAL_REL = 'noopener noreferrer nofollow';

interface Context { definitions: Map<string, Definition>; router: boolean }

function collectDefinitions(node: Node, into: Map<string, Definition>): void {
  if (node.type === 'definition') into.set(node.identifier, node);
  if ('children' in node) for (const child of node.children as Node[]) collectDefinitions(child, into);
}

function mergeText(children: PhrasingContent[]): PhrasingContent[] {
  const merged: PhrasingContent[] = [];
  for (const child of children) {
    const last = merged[merged.length - 1];
    if (child.type === 'text' && last?.type === 'text') merged[merged.length - 1] = { ...last, value: last.value + child.value };
    else merged.push(child);
  }
  return merged;
}

function textOf(node: Node): string {
  if ('value' in node && typeof node.value === 'string') return node.value;
  if ('alt' in node && typeof node.alt === 'string') return node.alt;
  return 'children' in node ? (node.children as Node[]).map(textOf).join('') : '';
}

function renderText(value: string, key: string): ReactNode {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of value.matchAll(WIKI)) {
    const at = match.index ?? 0;
    if (at > last) parts.push(value.slice(last, at));
    const text = match[1] ?? '';
    // SEC-315: an inert chip; the text is escaped by React, nothing is looked up or navigated to.
    parts.push(<span key={`${key}-w${at}`} className="wiki-chip" data-wiki={text}>{text}</span>);
    last = at + match[0].length;
  }
  if (parts.length === 0) return value;
  if (last < value.length) parts.push(value.slice(last));
  return <Fragment key={key}>{parts}</Fragment>;
}

function anchor(link: SafeLink, title: string | null | undefined, content: ReactNode, key: string, ctx: Context): ReactNode {
  const titleProp = title ? { title } : {};
  if (link.kind === 'internal') {
    return ctx.router ? <Link key={key} to={link.href} {...titleProp}>{content}</Link> : <a key={key} href={link.href} {...titleProp}>{content}</a>;
  }
  if (link.kind === 'mailto') return <a key={key} href={link.href} rel={EXTERNAL_REL} {...titleProp}>{content}</a>;
  return <a key={key} href={link.href} rel={EXTERNAL_REL} target="_blank" {...titleProp}>{content}</a>;
}

function renderChildren(children: Node[], ctx: Context, key: string): ReactNode[] {
  return children.map((child, i) => renderNode(child, ctx, `${key}.${i}`));
}

function renderPhrasing(children: PhrasingContent[], ctx: Context, key: string): ReactNode[] {
  return mergeText(children).map((child, i) => renderNode(child, ctx, `${key}.${i}`));
}

function renderNode(node: Node, ctx: Context, key: string): ReactNode {
  switch (node.type) {
    case 'root':
      return <Fragment key={key}>{renderChildren(node.children, ctx, key)}</Fragment>;
    case 'paragraph':
      return <p key={key}>{renderPhrasing(node.children, ctx, key)}</p>;
    case 'heading': {
      // SEC-312: one level lower than written, minimum h3.
      const Tag = `h${Math.min(6, Math.max(3, node.depth + 1))}` as 'h3' | 'h4' | 'h5' | 'h6';
      return <Tag key={key}>{renderPhrasing(node.children, ctx, key)}</Tag>;
    }
    case 'text':
      return renderText(node.value, key);
    case 'emphasis':
      return <em key={key}>{renderPhrasing(node.children, ctx, key)}</em>;
    case 'strong':
      return <strong key={key}>{renderPhrasing(node.children, ctx, key)}</strong>;
    case 'delete':
      return <del key={key}>{renderPhrasing(node.children, ctx, key)}</del>;
    case 'inlineCode':
      return <code key={key}>{node.value}</code>;
    case 'code':
      return <pre key={key}><code>{node.value}</code></pre>; // SEC-316: code is text; no highlighter
    case 'blockquote':
      return <blockquote key={key}>{renderChildren(node.children, ctx, key)}</blockquote>;
    case 'break':
      return <br key={key} />;
    case 'thematicBreak':
      return <hr key={key} />;
    case 'list': {
      const items = node.children.map((item, i) => (
        <li key={`${key}.${i}`}>
          {/* SEC-316: a task-list checkbox is text, never an input. */}
          {typeof item.checked === 'boolean' ? (item.checked ? '☑ ' : '☐ ') : null}
          {renderChildren(item.children, ctx, `${key}.${i}`)}
        </li>
      ));
      return node.ordered ? <ol key={key} start={node.start && node.start !== 1 ? node.start : undefined}>{items}</ol> : <ul key={key}>{items}</ul>;
    }
    case 'link': {
      const link = safeLink(node.url);
      const content = renderPhrasing(node.children, ctx, key);
      // SEC-313: any other scheme leaves plain text, shown as the bracketed label (UI-917).
      return link ? anchor(link, node.title, content, key, ctx) : <Fragment key={key}>[{content}]</Fragment>;
    }
    case 'linkReference': {
      const definition = ctx.definitions.get(node.identifier);
      const content = renderPhrasing(node.children, ctx, key);
      const link = definition ? safeLink(definition.url) : null;
      return link ? anchor(link, definition?.title, content, key, ctx) : <Fragment key={key}>[{content}]</Fragment>;
    }
    case 'image':
    case 'imageReference': {
      // SEC-314: never an <img>; a link with the text [image: alt] that obeys SEC-313.
      const label = `[image: ${node.alt ?? ''}]`;
      const url = node.type === 'image' ? node.url : ctx.definitions.get(node.identifier)?.url;
      const link = url ? safeLink(url) : null;
      return link ? anchor(link, null, label, key, ctx) : <Fragment key={key}>{label}</Fragment>;
    }
    case 'table': {
      const align = node.align ?? [];
      const [head, ...body] = node.children;
      const cell = (c: TableCell, i: number, column: number, Tag: 'th' | 'td') => {
        const a = align[column];
        return <Tag key={`${key}.${i}`} align={a ? (a as Align) : undefined}>{renderPhrasing(c.children, ctx, `${key}.${i}`)}</Tag>;
      };
      return (
        <table key={key}>
          {head ? <thead><tr>{head.children.map((c, i) => cell(c, i, i, 'th'))}</tr></thead> : null}
          <tbody>{body.map((row, r) => <tr key={`${key}.r${r}`}>{row.children.map((c, i) => cell(c, i, i, 'td'))}</tr>)}</tbody>
        </table>
      );
    }
    case 'html':
      // SEC-311: raw HTML is shown as literal text (`<script>` stays visible text); nothing is parsed or executed.
      return <Fragment key={key}>{node.value}</Fragment>;
    case 'definition':
    case 'yaml':
      return null;
    case 'footnoteReference':
      return <Fragment key={key}>[^{node.identifier}]</Fragment>;
    default:
      return 'children' in node ? <Fragment key={key}>{renderChildren(node.children as Node[], ctx, key)}</Fragment> : <Fragment key={key}>{textOf(node)}</Fragment>;
  }
}

/** Parses once per source; pure, so it is also what the unit test drives. */
export function parseMarkdown(source: string): Root {
  return fromMarkdown(source, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
}

export function Markdown({ source, testId }: { source: string; testId?: string }) {
  const router = useInRouterContext();
  const body = useMemo(() => {
    const tree = parseMarkdown(source);
    const definitions = new Map<string, Definition>();
    collectDefinitions(tree, definitions);
    return renderNode(tree, { definitions, router }, 'md');
  }, [source, router]);
  return <div className="md" data-testid={testId}>{body}</div>;
}
