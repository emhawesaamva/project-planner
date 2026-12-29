// UI-101 (Read): the user menu shows the name, the per-browser display preferences (density, units, reduce motion) and
// Sign out, and the list of keyboard shortcuts (R3-UNDO). Nothing else: no profile, tokens or theme items before their release (REL-119, REL-051).
import { useQueryClient } from '@tanstack/react-query';
import { Button, Popover, usePopoverClose, useToasts, useUndo } from '../components/index.ts';
import { setDensity, setReduceMotion, setUnits, usePrefs } from './prefs.ts';
import type { Density, Units } from './prefs.ts';
import { signOut } from '../api/queries.ts';
import { setCsrfToken } from '../api/client.ts';
import { ApiError } from '../api/errors.ts';
import { whatIfDraft } from '../routes/whatif/draft.ts';

/** R3-UNDO (UI-101, UI-130): the shortcut map without its key. The menu closes first, so the keyboard comes back to the menu's button. */
function ShortcutsItem({ onOpen }: { onOpen: () => void }) {
  const close = usePopoverClose();
  return <Button variant="secondary" testId="shell-button-shortcuts" onClick={() => { close(); onOpen(); }}>Keyboard shortcuts</Button>;
}

export function UserMenu({ name, defaultUnits, onShortcuts }: { name: string; defaultUnits: Units; onShortcuts: () => void }) {
  const queryClient = useQueryClient();
  const toasts = useToasts();
  const undo = useUndo();
  const prefs = usePrefs();
  const units = prefs.units ?? defaultUnits;

  async function leave() {
    try {
      await signOut();
    } catch (failure) {
      // An answer of 401 means the session was already gone; any other failure keeps the user signed in and says so.
      if (!(failure instanceof ApiError && failure.status === 401)) {
        toasts.push({ kind: 'error', body: "Couldn't sign out. The server could not be reached. Try again.", testId: 'toast-signout-failed' });
        return;
      }
    }
    setCsrfToken(null);
    undo.forget(); // R3-UNDO: the next person to sign in does not undo what this one did
    whatIfDraft.clear(); // R3-WHATIF: nor finds what this one was trying out
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'session' });
    queryClient.setQueryData(['session'], { authenticated: false });
  }

  return (
    <Popover align="end" wrapClass="menu-wrap" panelClass="menu-panel" trigger={name} triggerLabel={`User menu, ${name}`} triggerTestId="shell-user-menu" testId="shell-menu-user" panelLabel="User menu">
      <h2>Display on this browser</h2>
      <fieldset className="menu-group">
        <legend>Density</legend>
        {(['comfortable', 'compact'] as const).map((value: Density) => (
          <label key={value} className="menu-row">
            <input type="radio" name="density" data-testid={`shell-input-density-${value}`} checked={prefs.density === value} onChange={() => setDensity(value)} />
            <span>{value === 'comfortable' ? 'Comfortable' : 'Compact'}</span>
          </label>
        ))}
      </fieldset>
      <fieldset className="menu-group">
        <legend>Units</legend>
        {(['days', 'hours'] as const).map((value: Units) => (
          <label key={value} className="menu-row">
            <input type="radio" name="units" data-testid={`shell-input-units-${value}`} checked={units === value} onChange={() => setUnits(value)} />
            <span>{value === 'days' ? 'Days' : 'Hours'}</span>
          </label>
        ))}
      </fieldset>
      <label className="menu-row">
        <input type="checkbox" data-testid="shell-input-reducemotion" checked={prefs.reduceMotion} onChange={(event) => setReduceMotion(event.target.checked)} />
        <span>Reduce motion</span>
      </label>
      <ShortcutsItem onOpen={onShortcuts} />
      <Button variant="secondary" testId="shell-button-signout" onClick={() => void leave()}>Sign out</Button>
    </Popover>
  );
}
