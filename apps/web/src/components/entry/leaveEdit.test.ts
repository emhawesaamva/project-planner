// OWN-D141-AC-01 [unit]: closing a drawer that holds an edit asks first, in the page's one question (OWN-D71).
import { describe, expect, it, vi } from 'vitest';
import { createDirtyRegistry, leaveEdit } from './dirty.ts';

describe('leaveEdit (OWN-D141)', () => {
  it('OWN-D141-AC-01 goes at once with nothing changed', () => {
    const go = vi.fn();
    leaveEdit(go, createDirtyRegistry());
    expect(go).toHaveBeenCalledOnce();
  });

  it('OWN-D141-AC-01 Keep editing goes back to the edit and stays; Discard drops every edit and goes', () => {
    const registry = createDirtyRegistry();
    const edit = { focus: vi.fn(), discard: vi.fn(), hold: vi.fn() };
    const go = vi.fn();
    registry.add(edit);
    leaveEdit(go, registry);
    expect(go).not.toHaveBeenCalled();
    expect(edit.hold).toHaveBeenCalledOnce();
    let asked = registry.asked();
    registry.answered();
    asked?.focus?.();
    expect(edit.focus).toHaveBeenCalledOnce();
    expect(registry.latest()).toBe(edit); // the question is no edit of its own
    leaveEdit(go, registry);
    asked = registry.asked();
    registry.answered();
    asked?.discard?.();
    expect(edit.discard).toHaveBeenCalledOnce();
    expect(go).toHaveBeenCalledOnce();
    expect(registry.latest()).toBe(edit); // the edit takes itself out when it closes
  });
});
