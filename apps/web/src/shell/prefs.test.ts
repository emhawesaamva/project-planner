// OWN-D20: the rail preference (`pp.rail`) is per browser, defaults to expanded, falls back to the page's memory when storage is blocked,
// and is echoed to <html> as `data-rail`. The test environment is node, so `window` and `document` are small stand-ins.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Prefs = typeof import('./prefs.ts');
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function stubBrowser(storage: Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>): Record<string, string> {
  const dataset: Record<string, string> = {};
  vi.stubGlobal('window', { localStorage: storage });
  vi.stubGlobal('document', { documentElement: { dataset } });
  return dataset;
}
function workingStorage(initial: Record<string, string> = {}): { storage: Store; data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return { data, storage: { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); }, removeItem: (key) => { data.delete(key); } } };
}
const load = async (): Promise<Prefs> => { vi.resetModules(); return import('./prefs.ts'); };

describe('rail preference (OWN-D20)', () => {
  beforeEach(() => { vi.resetModules(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('OWN-D20 [unit] the default is expanded and any other stored value is read as expanded', async () => {
    const { storage } = workingStorage();
    const dataset = stubBrowser(storage);
    const prefs = await load();
    expect(prefs.getRail()).toBe('expanded');
    prefs.applyPrefs();
    expect(dataset.rail).toBe('expanded');
    stubBrowser(workingStorage({ 'pp.rail': 'sideways' }).storage);
    expect((await load()).getRail()).toBe('expanded');
  });

  it('OWN-D20 [unit] setRail stores under pp.rail, echoes data-rail to <html>, notifies subscribers and a later start reads it back', async () => {
    const { storage, data } = workingStorage();
    const dataset = stubBrowser(storage);
    const prefs = await load();
    prefs.setRail('collapsed');
    expect(data.get('pp.rail')).toBe('collapsed');
    expect(prefs.getRail()).toBe('collapsed');
    expect(dataset.rail).toBe('collapsed');
    prefs.setRail('expanded');
    expect(data.get('pp.rail')).toBe('expanded');
    expect(dataset.rail).toBe('expanded');
    prefs.setRail('collapsed');

    const again = stubBrowser(storage); // a reload: new module state, same storage
    const reloaded = await load();
    reloaded.applyPrefs();
    expect(reloaded.getRail()).toBe('collapsed');
    expect(again.rail).toBe('collapsed');
  });

  it('OWN-D20 [unit] blocked storage: reads and writes do not throw, the choice lasts for the page only and the default applies after a reload', async () => {
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    const dataset = stubBrowser(blocked);
    const prefs = await load();
    expect(prefs.getRail()).toBe('expanded');
    expect(() => prefs.setRail('collapsed')).not.toThrow();
    expect(prefs.getRail()).toBe('collapsed');
    expect(dataset.rail).toBe('collapsed');
    stubBrowser(blocked);
    expect((await load()).getRail()).toBe('expanded');
  });
});
