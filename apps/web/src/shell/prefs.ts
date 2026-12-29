// UI-914, UI-027: display preferences are per browser, kept in localStorage under `pp.<name>` and never sent to the
// server (Release 1). `data-density` and `data-reduce-motion` on <html> are what the stylesheet reads.
import { useSyncExternalStore } from 'react';

export type Density = 'comfortable' | 'compact';
export type Units = 'days' | 'hours';
/** OWN-D20: the navigation rail at widths that show it in full (>= 1280 px): labels beside the icons, or icons only. */
export type RailMode = 'expanded' | 'collapsed';

const KEY = { density: 'pp.density', units: 'pp.units', reduceMotion: 'pp.reduceMotion', rail: 'pp.rail', lastRoute: 'pp.lastRoute' } as const;
const listeners = new Set<() => void>();

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // storage blocked: preferences then last for the page only
  }
}
const memory = new Map<string, string>();
function get(key: string): string | null {
  return read(key) ?? memory.get(key) ?? null;
}
function set(key: string, value: string): void {
  memory.set(key, value);
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // see read()
  }
  applyPrefs();
  listeners.forEach((listener) => listener());
}

export function getDensity(): Density {
  return get(KEY.density) === 'compact' ? 'compact' : 'comfortable';
}
export function getUnits(): Units | null {
  const value = get(KEY.units);
  return value === 'days' || value === 'hours' ? value : null;
}
export function getReduceMotion(): boolean {
  return get(KEY.reduceMotion) === 'true';
}
export function getRail(): RailMode {
  return get(KEY.rail) === 'collapsed' ? 'collapsed' : 'expanded';
}
export const setDensity = (value: Density): void => set(KEY.density, value);
export const setUnits = (value: Units): void => set(KEY.units, value);
export const setReduceMotion = (value: boolean): void => set(KEY.reduceMotion, String(value));
export const setRail = (value: RailMode): void => set(KEY.rail, value);

/** UI-103: the last visited route, without its query. */
export const getLastRoute = (): string | null => get(KEY.lastRoute);
export const setLastRoute = (path: string): void => {
  memory.set(KEY.lastRoute, path);
  try {
    window.localStorage.setItem(KEY.lastRoute, path);
  } catch {
    // see read()
  }
};

/** Echoes the stored choices to <html> (UI-027); called at start so the first paint has no flash. */
export function applyPrefs(): void {
  const root = document.documentElement;
  root.dataset.density = getDensity();
  root.dataset.reduceMotion = String(getReduceMotion());
  root.dataset.rail = getRail(); // OWN-D20: read by base.css, which applies it at >= 1280 px only
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function usePrefs(): { density: Density; units: Units | null; reduceMotion: boolean; rail: RailMode } {
  const density = useSyncExternalStore(subscribe, getDensity);
  const units = useSyncExternalStore(subscribe, getUnits);
  const reduceMotion = useSyncExternalStore(subscribe, getReduceMotion);
  const rail = useSyncExternalStore(subscribe, getRail);
  return { density, units, reduceMotion, rail };
}
