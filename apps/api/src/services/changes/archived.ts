// OWN-D148 (2026-12-28): the words and the filters of an archived project, shared by the change-set core, the entities and the read services.
/** The refusal of a write to an archived project or to anything it holds (422 `validation`, `errors[].code`). */
export const ARCHIVED_CODE = 'project.archived';
export const ARCHIVED_MESSAGE = 'This project is archived. An owner can unarchive it in Settings.';
/** What stands for the name of an archived project wherever another record still points at it. */
export const ARCHIVED_NAME = 'Archived project';
/** The filter of the projects the application shows: not deleted and not archived. */
export const IN_THE_APP = { deletedAt: null, archived: { $ne: true } } as const;
/** The filter of the projects the application does not show: deleted or archived. */
export const OUT_OF_THE_APP = { $or: [{ deletedAt: { $ne: null } }, { archived: true }] };
