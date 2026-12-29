// OWN-D132 (OWN-D124): the writes of the Team page and the Capacity dialog, through the generated client. An update and a delete carry the person's version
// as `If-Match`. The server decides who may write (owner and planner; delete: owner).
import { api, unwrap } from '../../api/client';
import type { Written } from '../../api/writes.ts';
import { addOnce, changeOnce } from '../../components/entry/attempt.ts';
import type { CapacityRow } from './capacityForm.ts';
import type { PersonBody, PersonPatch } from './personForm.ts';

interface Versioned { id: string; version: number }
const at = (person: Versioned) => ({ personId: person.id });

/** What Team does not show (the full name, the e-mail ...) starts empty; the connector and the API can fill it. */
const NOT_ASKED = { fullName: null, title: null, team: null, email: null, color: null, wikiPage: null };
export const createPerson = async (body: PersonBody): Promise<Written> => addOnce('/people', body, (header) => unwrap(api.POST('/people', { params: { header }, body: { ...NOT_ASKED, ...body } })));
export const updatePerson = async (person: Versioned, patch: PersonPatch): Promise<Written> => changeOnce(`PATCH /people/${person.id}`, person, patch, (header) => unwrap(api.PATCH('/people/{personId}', { params: { path: at(person), header }, body: patch })));
export const deletePerson = async (person: Versioned): Promise<Written> => changeOnce(`DELETE /people/${person.id}`, person, null, (header) => unwrap(api.DELETE('/people/{personId}', { params: { path: at(person), header } })));
/** The whole history: the server sorts it and replaces what was there. */
export const replaceCapacity = async (person: Versioned, capacity: CapacityRow[]): Promise<Written> => changeOnce(`PUT /people/${person.id}/capacity`, person, capacity, (header) => unwrap(api.PUT('/people/{personId}/capacity', { params: { path: at(person), header }, body: { capacity } })));
