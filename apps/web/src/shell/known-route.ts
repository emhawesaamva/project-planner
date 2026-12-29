import { matchPath } from 'react-router';
import { ROUTES } from './routes.tsx';

/** True for a path one of the route files or placeholders serves (the stored last route must open something, UI-103). */
export function matchesKnownRoute(pathname: string): boolean {
  return ROUTES.some((route) => matchPath({ path: route.path, end: true }, pathname) !== null);
}
