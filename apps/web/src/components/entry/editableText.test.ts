// OWN-D137: a displayed text that opens its editor when it is clicked. The project has no DOM in unit tests, so the click is given to the element's own handler with a
// stand-in for the browser's nodes and selection; the real pointer, the keys and the focus are in `e2e/own-d137-click-text`.
import { createElement, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditableText, OWN_CLICK } from './EditableText.tsx';

const noRef = () => undefined;
const build = (onOpen: (() => void) | null, children: ReactNode = 'Some words') => EditableText({ label: 'Plan brief', testId: 'field', onOpen, openerRef: noRef, children }) as ReactElement<{ onClick?: (event: unknown) => void; onMouseDown?: (event: unknown) => void; children: ReactNode[] }>;

/** The text as the handler sees it; `inside` are the nodes it contains. */
const container = (...inside: unknown[]) => ({ contains: (node: unknown) => inside.includes(node) });
const words = { closest: () => null };
const at = (clientX: number, shiftKey = false) => ({ clientX, clientY: 5, shiftKey });
let selection: { isCollapsed: boolean; toString: () => string; containsNode: () => boolean };

beforeEach(() => {
  selection = { isCollapsed: true, toString: () => '', containsNode: () => false };
  vi.stubGlobal('window', { getSelection: () => selection });
});
afterEach(() => vi.unstubAllGlobals());

describe('a text that opens its editor (OWN-D137)', () => {
  it('OWN-D137-AC-01 [unit] a click on the words opens the editor', () => {
    const open = vi.fn();
    build(open).props.onClick?.({ target: words, currentTarget: container(), ...at(10) });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('OWN-D137-AC-01 [unit] a click on a link or a control inside the text does not; a control the text itself sits in does not count', () => {
    const open = vi.fn();
    const link = {};
    const asked: string[] = [];
    const target = { closest: (selector: string) => { asked.push(selector); return link; } };
    build(open).props.onClick?.({ target, currentTarget: container(link), ...at(10) });
    expect(open).not.toHaveBeenCalled();
    expect(asked).toEqual([OWN_CLICK]);
    expect(OWN_CLICK.split(', ')).toEqual(expect.arrayContaining(['a', 'button', 'input']));
    build(open).props.onClick?.({ target, currentTarget: container(), ...at(10) });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('OWN-D137-AC-01 [unit] a drag that selects words of the text does not; a click on words still selected, and a selection somewhere else, do not stop it', () => {
    const open = vi.fn();
    const text = build(open).props;
    const press = (from: number, to: number, shift = false) => { text.onMouseDown?.(at(from)); text.onClick?.({ target: words, currentTarget: container(), ...at(to, shift) }); };
    selection = { isCollapsed: false, toString: () => 'words', containsNode: () => true };
    press(10, 80);
    press(80, 80, true); // Shift and a click extend the selection
    expect(open).not.toHaveBeenCalled();
    press(40, 40); // the selection is still there when the click arrives
    expect(open).toHaveBeenCalledTimes(1);
    selection = { isCollapsed: false, toString: () => 'words', containsNode: () => false };
    press(10, 80);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('OWN-D137-AC-01 [unit] the keyboard has a real button named after the field, beside the content and not around it', () => {
    const open = vi.fn();
    const button = build(open).props.children.find((child): child is ReactElement<{ onClick: () => void }> => isValidElement(child) && child.type === 'button');
    button?.props.onClick();
    expect(open).toHaveBeenCalledTimes(1);
    const html = renderToStaticMarkup(createElement(EditableText, { label: 'title', testId: 'field', onOpen: open, openerRef: noRef, children: createElement('h1', null, 'Alpha') }));
    expect(html).toContain('<h1>Alpha</h1><button type="button" class="entry-text-button" aria-label="Edit title" data-testid="field"></button>');
    expect(html).toContain('title="Edit title"');
  });

  it('OWN-D137-AC-01 [unit] a text kept on the page while its editor is open is no way into it', () => {
    const kept = build(null);
    expect(kept.props.onClick).toBeUndefined();
    expect(renderToStaticMarkup(kept)).not.toMatch(/<button|title=/);
  });
});
