// R2-PAGE step 1 (P03-AC-14, SEC-317): the Markdown editor is a plain text area with a preview. Pasted HTML is turned into Markdown before it
// reaches the text (`htmlToMarkdown`); the HTML is never kept. The preview is the one `<Markdown>` renderer every screen uses.
import { useState } from 'react';
import type { ClipboardEvent, KeyboardEvent } from 'react';
import { Button } from '../Button.tsx';
import { Markdown } from '../Markdown.tsx';
import { NOT_A_CREDENTIAL } from '../notACredential.ts';
import { htmlToMarkdown } from './htmlToMarkdown.ts';

interface Props {
  id: string;
  value: string;
  onChange: (text: string) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  rows?: number;
  testId: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string | undefined;
  label?: string;
  inputRef?: (element: HTMLTextAreaElement | null) => void;
}

/** The text after a paste: the clipboard's HTML as Markdown in place of the selection. Null when the clipboard holds no HTML worth converting. */
export function pasteInto(value: string, start: number, end: number, html: string): { text: string; caret: number } | null {
  if (html.trim() === '') return null;
  const markdown = htmlToMarkdown(html);
  if (markdown === '') return null;
  return { text: `${value.slice(0, start)}${markdown}${value.slice(end)}`, caret: start + markdown.length };
}

export function MarkdownEditor({ id, value, onChange, onKeyDown, rows = 8, testId, disabled, invalid, describedBy, label, inputRef }: Props) {
  const [preview, setPreview] = useState(false);
  const paste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const area = event.currentTarget;
    const next = pasteInto(value, area.selectionStart, area.selectionEnd, event.clipboardData.getData('text/html'));
    if (next === null) return; // plain text pastes as it is
    event.preventDefault();
    onChange(next.text);
    requestAnimationFrame(() => { area.selectionStart = next.caret; area.selectionEnd = next.caret; });
  };
  return (
    <div className="entry-markdown">
      <textarea
        {...NOT_A_CREDENTIAL}
        id={id}
        ref={inputRef}
        rows={rows}
        value={value}
        disabled={disabled}
        aria-label={label}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        data-testid={testId}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onPaste={paste}
      />
      <p className="entry-markdown-bar">
        <span className="muted">Markdown. </span>
        <Button size="sm" variant="ghost" aria-pressed={preview} testId={`${testId}-preview-toggle`} onClick={() => setPreview((shown) => !shown)}>{preview ? 'Hide preview' : 'Preview'}</Button>
      </p>
      {preview ? <div className="entry-markdown-preview quote-bg"><Markdown source={value} testId={`${testId}-preview`} /></div> : null}
    </div>
  );
}
