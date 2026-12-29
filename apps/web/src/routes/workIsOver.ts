/**
 * OWN-D178: nothing remains to be done on a completed project, whatever was entered or left open when it was closed, so no screen shows remaining work for it. A
 * deferred or cancelled project has no schedule, so no figure either.
 */
export const workIsOver = (project: { lifecycle: string }): boolean => project.lifecycle === 'complete';
