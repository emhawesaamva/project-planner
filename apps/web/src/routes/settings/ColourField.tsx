// OWN-D111 (UI-032, UI-919): the goal colour picker: the seven palette colours, each with its name, and a custom value with a contrast check.
import { useState } from 'react';
import type { CustomControl } from '../../components/entry/index.ts';
import { NOT_A_CREDENTIAL } from '../../components/notACredential.ts';
import { GOAL_PALETTE } from '../../styles/tokens.ts';
import { contrastText, isPalette, parseColour } from './reference.ts';

export function Swatch({ color }: { color: string }) {
  const parsed = parseColour(color);
  return <span className="swatch" style={{ ['--swatch' as string]: parsed.ok ? parsed.value : 'transparent' }} aria-hidden="true" />;
}

export function ColourField({ id, value, onChange, testId }: CustomControl) {
  const [custom, setCustom] = useState(!isPalette(value));
  const contrast = contrastText(value);
  const tid = (suffix: string): string => `${testId}-${suffix}`; // the caller's `testId` follows the pattern (UI-062)
  return (
    <>
      <div className="settings-colours">
        {GOAL_PALETTE.map((entry, index) => (
          <label key={entry.color} className="entry-check">
            <input type="radio" name={id} checked={!custom && entry.color.toLowerCase() === value.toLowerCase()} data-testid={tid(String(index + 1))} onChange={() => { setCustom(false); onChange(entry.color); }} />
            <Swatch color={entry.color} />
            <span>{entry.name}</span>
          </label>
        ))}
        <label className="entry-check">
          <input type="radio" name={id} checked={custom} data-testid={tid(`custom`)} onChange={() => setCustom(true)} />
          <span>Custom</span>
        </label>
      </div>
      {custom ? (
        <>
          <span className="settings-custom">
            <Swatch color={value} />
            <input {...NOT_A_CREDENTIAL} id={id} type="text" aria-label="Custom colour" aria-invalid={parseColour(value).ok ? undefined : true} aria-describedby={`${id}-contrast`} value={value} data-testid={tid(`value`)} onChange={(event) => onChange(event.target.value)} />
          </span>
          <p id={`${id}-contrast`} role="status" className={contrast?.low ? 'field-error entry-line' : 'muted entry-line'} data-testid={tid(`contrast`)}>{contrast?.text ?? 'Type # and six digits or letters a to f.'}</p>
        </>
      ) : null}
    </>
  );
}
