// R4-PASTE (OWN-D153): the parser of pasted tasks and what it sends. Synthetic names only.
import { describe, expect, it } from 'vitest';
import { PASTE_MAX_ROWS, addedText, doneLine, leftOver, parsePaste, pasteOperations, pickOptions, refusalOf, rowValues, sizeLine, splitCells, summaryText, tickedRows, tooManyText, warningLines, withPicks } from './paste.ts';
import type { PasteContext } from './paste.ts';

const milestones: PasteContext['milestones'] = [
  { id: 'mil_design', kind: 'milestone', number: 1, name: 'Design agreed', date: '2027-01-15' },
  { id: 'mil_build', kind: 'milestone', number: 2, name: 'Built', date: null },
  { id: 'mil_twin_a', kind: 'milestone', number: 3, name: 'Go-live', date: null },
  { id: 'mil_twin_b', kind: 'milestone', number: 4, name: 'go-live', date: null },
  { id: 'mil_deadline', kind: 'deadline', number: null, name: 'Audit', date: '2027-03-01' },
];
const context: PasteContext = { tasks: [{ name: 'Write the plan' }], milestones, units: { units: 'days', hoursPerDay: 7.5 } };
const read = (text: string, over: Partial<PasteContext> = {}) => parsePaste(text, { ...context, ...over });
const kinds = (text: string) => read(text).rows.map((row) => row.problems.map((problem) => problem.kind));

describe('splitCells: rows and cells as a spreadsheet copies them', () => {
  it('OWN-D153-AC-01 [unit] splits cells by tabs and rows by LF, CRLF and CR, and leaves blank rows out', () => {
    expect(splitCells('a\tb\nc\td')).toEqual([['a', 'b'], ['c', 'd']]);
    expect(splitCells('a\tb\r\nc\td\r\n')).toEqual([['a', 'b'], ['c', 'd']]);
    expect(splitCells('a\rb')).toEqual([['a'], ['b']]);
    expect(splitCells('\n\na\n \t \n\nb\n\n')).toEqual([['a'], ['b']]);
    expect(splitCells('')).toEqual([]);
    expect(splitCells(' \n\t\n')).toEqual([]);
  });

  it('OWN-D153-AC-01 [unit] keeps empty cells in their place and trims each cell', () => {
    expect(splitCells('a\t\t done \t')).toEqual([['a', '', 'done', '']]);
    expect(splitCells('\tb')).toEqual([['', 'b']]);
  });

  it('OWN-D153-AC-01 [unit] reads a quoted cell with a tab, a line end and a doubled quote in it; the white space inside becomes one space', () => {
    expect(splitCells('"Line one\nline two"\t3\nnext')).toEqual([['Line one line two', '3'], ['next']]);
    expect(splitCells('"With\ta tab"\t2')).toEqual([['With a tab', '2']]);
    expect(splitCells('"Say ""hello"" twice"\t1')).toEqual([['Say "hello" twice', '1']]);
    expect(splitCells('a\t"last\r\ncell"')).toEqual([['a', 'last cell']]);
    expect(splitCells('""\tb')).toEqual([['', 'b']]);
  });

  it('OWN-D153-AC-01 [unit] takes a quote that does not close before a tab or a line end as an ordinary character', () => {
    expect(splitCells('"Quoted" start of a name\t2')).toEqual([['"Quoted" start of a name', '2']]);
    expect(splitCells('"never closed\t2\nb')).toEqual([['"never closed', '2'], ['b']]);
    expect(splitCells('Review the "final" draft')).toEqual([['Review the "final" draft']]);
  });
});

describe('parsePaste: columns, header and plain lines', () => {
  it('OWN-D153-AC-01 [unit] reads the columns in the order name, days, status, milestone, Jira keys; only the name is needed', () => {
    const paste = read('Build the form\t3\tIn progress\tBuilt\tabc-12, ABC-13\nTest it');
    expect(paste.header).toBeNull();
    expect(paste.rows).toMatchObject([
      { number: 1, name: 'Build the form', days: 3, status: 'in-progress', milestoneId: 'mil_build', jiraKeys: ['ABC-12', 'ABC-13'], problems: [], notes: [] },
      { number: 2, name: 'Test it', days: null, status: 'not-started', milestoneId: null, jiraKeys: [], problems: [] },
    ]);
  });

  it('OWN-D153-AC-01 [unit] reads the days with the grammar of the task form: 2, 2d, 1.5, 16h; hours when the page shows hours', () => {
    expect(read('a\t2\nb\t2d\nc\t1.5\nd\t15h\ne\t0').rows.map((row) => row.days)).toEqual([2, 2, 1.5, 2, 0]);
    expect(read('a\t15', { units: { units: 'hours', hoursPerDay: 7.5 } }).rows[0]?.days).toBe(2);
  });

  it('OWN-D166-AC-10 [unit] under a header that says days a bare number is days, also when the site shows hours; an h still says hours, and a header that names no unit follows the site', () => {
    const units = { units: 'hours' as const, hoursPerDay: 7.5 };
    const days = (header: string, cell: string) => read(`Name\t${header}\na\t${cell}`, { units }).rows[0]?.days;
    expect([days('Days', '2'), days('EFFORT days', '2'), days('Days', '15h')]).toEqual([2, 2, 2]);
    expect([days('LOE', '15'), days('Effort', '15')]).toEqual([2, 2]);
    expect(read('a\t15', { units }).rows[0]?.days).toBe(2);
  });

  it('OWN-D153-AC-01 [unit] reads a status by its label, its stored value or "To do", whatever the case, spaces and hyphens', () => {
    expect(read('a\t\tNot started\nb\t\tin-progress\nc\t\tDONE\nd\t\tTo Do\ne\t\tin_progress\nf\t\t').rows.map((row) => row.status)).toEqual(['not-started', 'in-progress', 'done', 'not-started', 'in-progress', 'not-started']);
  });

  it('OWN-D153-AC-01 [unit] finds a milestone by its name whatever the case, by its label, or by its number; never a deadline', () => {
    expect(read('a\t\t\tdesign AGREED\nb\t\t\t2. Built\nc\t\t\t2\nd\t\t\t#1').rows.map((row) => row.milestoneId)).toEqual(['mil_design', 'mil_build', 'mil_build', 'mil_design']);
    expect(kinds('a\t\t\tAudit')).toEqual([['milestone-none']]);
  });

  it('OWN-D153-AC-01 [unit] recognises a header row by the Name column, reads the columns in its order and lists the others as ignored', () => {
    const paste = read('Status\tOwner\tTask\tLOE\tStart\tFor milestone\tKey\nDone\tAvery\tShip it\t2\t1/4/27\tBuilt\tabc-1\n');
    expect(paste.header).toEqual(['status', 'name', 'days', 'milestone', 'jira']);
    expect(paste.ignored).toEqual(['Owner', 'Start']);
    expect(paste.rows).toMatchObject([{ number: 1, name: 'Ship it', days: 2, status: 'done', milestoneId: 'mil_build', jiraKeys: ['ABC-1'], problems: [] }]);
    expect(paste.extraCells).toBe(0);
  });

  it('OWN-D153-AC-01 [unit] takes a header of one cell, and a second column of the same name as ignored', () => {
    expect(read('Name\nOne\nTwo')).toMatchObject({ header: ['name'], rows: [{ name: 'One' }, { name: 'Two' }] });
    expect(read('Name\tDays\tDays\nOne\t1\t9')).toMatchObject({ header: ['name', 'days'], ignored: ['Days'], rows: [{ name: 'One', days: 1 }] });
  });

  it('OWN-D153-AC-01 [unit] does not take a first row without a Name column for a header', () => {
    const paste = read('Days\tStatus\nOne\t2');
    expect(paste.header).toBeNull();
    expect(paste.rows.map((row) => row.name)).toEqual(['Days', 'One']);
    expect(paste.rows[0]?.problems.map((problem) => problem.kind)).toEqual(['days']);
  });

  it('OWN-D153-AC-01 [unit] counts the rows that hold more cells than are read', () => {
    expect(read('a\t1\tdone\tBuilt\tABC-1\textra\nb').extraCells).toBe(1);
    expect(read('Name\tDays\nOne\t1\tmore').extraCells).toBe(1);
  });

  it('OWN-D153-AC-01 [unit] takes a plain line as a name and nothing else: a number at its end is not read as days; a list mark at its start is dropped', () => {
    expect(read('Write the report 3d\n- Call the vendor 2.5\n* Book the room\n• Order 12 chairs\n3 more tests').rows.map((row) => [row.name, row.days])).toEqual([
      ['Write the report 3d', null], ['Call the vendor 2.5', null], ['Book the room', null], ['Order 12 chairs', null], ['3 more tests', null],
    ]);
    expect(read('- Not a bullet in a table\t1').rows[0]?.name).toBe('- Not a bullet in a table');
  });

  it('OWN-D153-AC-01 [unit] gives each row a key that stays when another row changes, also for rows that read the same', () => {
    const before = read('One\nTwo\nOne');
    const after = read('One\nTwo and more\nOne');
    expect(before.rows.map((row) => row.key)).toEqual(['One#1', 'Two#1', 'One#2']);
    expect(after.rows.map((row) => row.key)).toEqual(['One#1', 'Two and more#1', 'One#2']);
  });
});

describe('the rows that were not added', () => {
  const rest = (text: string, off: string[] = []) => { const paste = read(text); return leftOver(paste, paste.rows, new Set(off)); };

  it('OWN-D166-AC-14 [unit] stay as text that reads the same: with their header, a quote at the start of a cell, and what was unticked; the added ones are gone; nothing stays when each row was added or left out by hand', () => {
    const left = rest('Name\tDays\tOwner\nGood\t1\tAvery\n"""Odd"" one"\tsoon\tBlake\nOff\t2\tCasey', ['Off\t2\tCasey#1']);
    expect(left?.text).toBe('Name\tDays\tOwner\n"""Odd"" one"\tsoon\tBlake\nOff\t2\tCasey');
    const again = read(left?.text ?? '');
    expect(again.header).toEqual(['name', 'days']);
    expect(again.rows.map((row) => [row.name, row.problems.map((problem) => problem.kind)])).toEqual([['"Odd" one', ['days']], ['Off', []]]);
    expect(tickedRows(again.rows, left?.unticked ?? new Set())).toEqual([]);
    expect(rest('One\nTwo', ['Two#1'])).toBeNull();
    expect(rest('One\nTwo')).toBeNull();
  });

  it('OWN-D172-AC-04 [unit] a first row left over that is a task named "Title", "Task" or "Name" stays a task, also after it was put right; under a header it is under it', () => {
    for (const name of ['Title', 'Task', 'name']) {
      const left = rest(`Good\t1\n${name}\tsoon\nOff\t2`, ['Off\t2#1']);
      const again = read(left?.text ?? '');
      expect([again.header, again.rows.map((row) => row.name)]).toEqual([null, [name, 'Off']]);
      expect(again.rows).toHaveLength(left?.rows ?? 0);
      expect(tickedRows(again.rows, left?.unticked ?? new Set())).toEqual([]);
      const right = read((left?.text ?? '').replace('soon', '3'));
      expect([right.header, right.rows[0]]).toEqual([null, expect.objectContaining({ name, days: 3, problems: [] })]);
    }
    const alone = rest('Good\nTitle\n\t3', ['Title#1']);
    const again = read(alone?.text ?? '');
    expect([again.header, again.rows.map((row) => row.name), [...(alone?.unticked ?? [])]]).toEqual([null, ['Title', ''], [again.rows[0]?.key]]);
    expect(read(rest('Fix it\t1\nFix that\t1\tdone\tTask')?.text ?? '').header).toBeNull(); // the word in another column
    expect(rest('Name\tDays\nTitle\tsoon')?.text).toBe('Name\tDays\nTitle\tsoon');
  });

  it('OWN-D172-AC-04 [unit] a header that a program wrote in quotes is a header still: every cell quoted, or a line end in it', () => {
    expect(read('"Name"\t"Days"\n"One"\t"2"')).toMatchObject({ header: ['name', 'days'], rows: [{ name: 'One', days: 2 }] });
    expect(read('"Task\nname"\tDays\nOne\t2')).toMatchObject({ header: ['name', 'days'], rows: [{ name: 'One', days: 2 }] });
  });

  it('OWN-D173-AC-06 [unit] so is one of a single column, and one with an empty cell that has no quotes; a word in quotes among cells without them is a task', () => {
    expect(read('"Name"\n"One"\n"Two"')).toMatchObject({ header: ['name'], rows: [{ name: 'One' }, { name: 'Two' }] });
    expect(read('"Name"\t"Days"\t\n"One"\t"2"\t')).toMatchObject({ header: ['name', 'days'], ignored: [], rows: [{ name: 'One', days: 2 }] });
    expect(read('"Title"\t2')).toMatchObject({ header: null, rows: [{ name: 'Title', days: 2 }] });
  });

  it('OWN-D166-AC-14 [unit] a row that reads the same as one that was added keeps its own state', () => {
    const left = rest('Same\nSame\n\t3', ['Same#2']);
    expect(left?.text).toBe('Same\n\t3');
    expect([...(left?.unticked ?? [])]).toEqual(['Same#1']);
  });

  it('OWN-D166-AC-14 [unit] the toast says how many rows were not added and which tasks have no days', () => {
    const rows = (text: string) => read(text).rows;
    expect(addedText(rows('One\t1'), 0)).toBe('1 task added.');
    expect(addedText(rows('One\t1\nTwo'), 1)).toBe('2 tasks added. 1 row was not added. "Two" has no days: it counts 0 days.');
    expect(addedText(rows('One\nTwo\nThree\t1'), 3)).toBe('3 tasks added. 3 rows were not added. 2 tasks have no days and count 0 days: "One", "Two".');
    expect(addedText(rows('A\nB\nC\nD'), 0)).toBe('4 tasks added. 4 tasks have no days and count 0 days: "A", "B", "C" and 1 more.');
  });
});

describe('parsePaste: what is wrong with a row', () => {
  it('OWN-D153-AC-01 [unit] names each kind of problem', () => {
    expect(kinds('\t3')).toEqual([['name-missing']]);
    expect(kinds(`${'x'.repeat(121)}`)).toEqual([['name-long']]);
    expect(kinds(`${'x'.repeat(120)}`)).toEqual([[]]);
    expect(kinds('a\tsoon\nb\t90m\nc\t-1\nd\t1001\ne\t1.2345')).toEqual([['days'], ['days'], ['days'], ['days'], ['days']]);
    expect(kinds('a\t\tblocked')).toEqual([['status']]);
    expect(kinds('a\t\t\tDesign agred')).toEqual([['milestone-none']]);
    expect(kinds('a\t\t\tGo-live')).toEqual([['milestone-many']]);
    expect(kinds('a\t\t\t\tnot a key')).toEqual([['jira']]);
    expect(kinds('\tx\ty\tz\t1')).toEqual([['name-missing', 'days', 'status', 'milestone-none', 'jira']]);
  });

  it('OWN-D153-AC-01 [unit] says them in plain words, with the limit of the server for a name', () => {
    const text = (line: string) => read(line).rows[0]?.problems[0]?.text;
    expect(text(`${'x'.repeat(125)}`)).toBe('The name has 125 characters; it can be at most 120.');
    expect(text('a\t\tblocked')).toBe('"blocked" is not a status. Use Not started, In progress or Done.');
    expect(text('a\t\t\tDesign agred')).toBe('This project has no milestone "Design agred". Choose one, or correct the text.');
    expect(text('a\t\t\tGo-live')).toBe('2 milestones of this project are named "Go-live". Choose one.');
    expect(text('a\tsoon')).toBe('"soon": Days is a number of days such as 2, 2d or 1.5, or hours such as 16h.');
    expect(text('a\t\t\t\tnot a key')).toBe('"not a key": Enter Jira keys such as ABC-123, separated by commas.');
  });

  it('OWN-D153-AC-01 [unit] notes a name used twice, in the text or by a task of the project: a note, not a problem', () => {
    const paste = read('Plan it\nwrite the PLAN\n plan it ');
    expect(paste.rows.map((row) => [row.problems.length, row.notes])).toEqual([[0, []], [0, ['The project already has a task with this name.']], [0, ['Same name as row 1.']]]);
  });

  it('OWN-D153-AC-01 [unit] refuses more than 200 rows with their count, and takes exactly 200', () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `Task ${i + 1}`).join('\n');
    expect(read(lines(PASTE_MAX_ROWS)).tooMany).toBe(false);
    const paste = read(`Name\n${lines(231)}`); // the header row is not counted
    expect(paste.tooMany).toBe(true);
    expect(tooManyText(paste.rows.length)).toBe('This text has 231 rows. At most 200 can be pasted at once, so nothing is added. Remove 31 rows, or paste it in parts.');
    expect(tooManyText(201)).toContain('Remove 1 row,');
  });
});

describe('what is ticked, picked and sent', () => {
  const paste = read('Good one\t2\tdone\tBuilt\tABC-7\nBad one\t\t\tGo-live\nPlain');

  it('OWN-D153-AC-02 [unit] a milestone picked in the preview settles the row; "No milestone" too; a milestone that is gone or a deadline does not', () => {
    const pick = (value: string) => withPicks(paste.rows, new Map([[paste.rows[1]?.key ?? '', value]]), milestones)[1];
    expect(pick('mil_twin_b')).toMatchObject({ milestoneId: 'mil_twin_b', problems: [] });
    expect(pick('')).toMatchObject({ milestoneId: null, problems: [] });
    expect(pick('mil_gone')?.problems.map((problem) => problem.kind)).toEqual(['milestone-many']);
    expect(pick('mil_deadline')?.problems.map((problem) => problem.kind)).toEqual(['milestone-many']);
    expect(pickOptions(milestones).map((option) => option.label)).toEqual(['No milestone', '1. Design agreed', '2. Built', '3. Go-live', '4. go-live']);
  });

  it('OWN-D153-AC-02 [unit] adds the rows without a problem that are not unticked, in the pasted order', () => {
    expect(tickedRows(paste.rows, new Set()).map((row) => row.name)).toEqual(['Good one', 'Plain']);
    expect(tickedRows(paste.rows, new Set([paste.rows[0]?.key ?? ''])).map((row) => row.name)).toEqual(['Plain']);
    expect(summaryText(paste.rows, 2)).toBe('3 rows · 1 needs attention · 2 will be added');
    expect(summaryText(read('One').rows, 1)).toBe('1 row · 1 will be added');
  });

  it('OWN-D153-AC-02 [unit] sends one create per row; a Done row gets today as its finish date; no order is sent, so the server appends them in this order', () => {
    expect(pasteOperations(tickedRows(paste.rows, new Set()), 'prj_alpha', '2026-12-04')).toEqual([
      { op: 'create', entity: 'tasks', data: { projectId: 'prj_alpha', name: 'Good one', effortDays: 2, milestoneId: 'mil_build', status: 'done', actualFinish: '2026-12-04', externalRefs: [{ system: 'jira', key: 'ABC-7', url: null, note: null }] } },
      { op: 'create', entity: 'tasks', data: { projectId: 'prj_alpha', name: 'Plain', effortDays: null, milestoneId: null } },
    ]);
  });

  it('OWN-D153-AC-02 [unit] says what a row holds, what was added, and that a Done row is finished today', () => {
    expect(rowValues(paste.rows[0] as never, context)).toBe('2 d · Done · 2. Built · ABC-7');
    expect(rowValues(paste.rows[2] as never, context)).toBe('No days: counts 0 days · Not started · No milestone');
    expect(doneLine(paste.rows.slice(0, 1), '12/4/26')).toBe('1 task is Done: its finish date is set to today, 12/4/26.');
    expect(doneLine([...paste.rows.slice(0, 1), ...paste.rows.slice(0, 1)], '12/4/26')).toBe('2 tasks are Done: their finish date is set to today, 12/4/26.');
    expect(doneLine(paste.rows.slice(2), '12/4/26')).toBeNull();
  });

  it('OWN-D153-AC-02 [unit] says in words that the first tasks with days replace the entered size, from the side effects of the server only', () => {
    const units = context.units;
    expect(sizeLine([{ entity: 'projects', id: 'prj_alpha', field: 'sizeDays', before: 30, after: null }, { entity: 'projects', id: 'prj_alpha', field: 'remainingDays', before: 12, after: null }] as never, 'prj_alpha', units))
      .toBe("These are the project's first tasks with days: its entered Scope of 30 d is replaced by the sum of the tasks' days, and its remaining days (12 d) are cleared.");
    expect(sizeLine([{ entity: 'projects', id: 'prj_alpha', field: 'sizeDays', before: 30, after: null }] as never, 'prj_alpha', units)).toBe("These are the project's first tasks with days: its entered Scope of 30 d is replaced by the sum of the tasks' days.");
    expect(sizeLine([{ entity: 'projects', id: 'prj_other', field: 'sizeDays', before: 30, after: null }] as never, 'prj_alpha', units)).toBeNull();
    expect(sizeLine([], 'prj_alpha', units)).toBeNull();
  });

  it('OWN-D153-AC-02 [unit] keeps the warnings of the dry run that the rows do not say already, each once', () => {
    expect(warningLines([
      { code: 'task.unsized', message: 'The task has no days; it counts 0 days.' },
      { code: 'task.name_duplicate', message: 'Two tasks of this project share a name.' },
      { code: 'milestone.all_tasks_done', message: 'Every task that leads to milestone "Built" is now done; the milestone is not marked done.' },
      { code: 'milestone.all_tasks_done', message: 'Every task that leads to milestone "Built" is now done; the milestone is not marked done.' },
    ] as never)).toEqual(['Every task that leads to milestone "Built" is now done; the milestone is not marked done.']);
  });

  it("OWN-D153-AC-02 [unit] puts a refusal of the server at the row its operation names, in the form's words for a text shaped like a secret; the rest is said for the set", () => {
    const sent = tickedRows(paste.rows, new Set());
    const refusal = refusalOf([
      { path: '/operations/1/data/name', code: 'private_key', message: 'The text contains something shaped like a credential or personal identifier.' },
      { path: '/operations/0/data/externalRefs/0', code: 'duplicate_external_ref', message: 'Another task holds this reference.', operationIndex: 0 },
      { path: '', code: 'limits_exceeded', message: 'A change set may write at most 500 documents.' },
    ], 'ignored', sent);
    expect([...refusal.rows]).toEqual([[sent[1]?.key, ['This text looks like a private key. Remove it and save again.']], [sent[0]?.key, ['Another task holds this reference.']]]);
    expect(refusal.general).toEqual(['A change set may write at most 500 documents.']);
    expect(refusalOf([], 'The data is not valid as of 2026-12-04.', sent)).toEqual({ rows: new Map(), general: ['The data is not valid as of 12/4/26.'] });
    expect(refusalOf(undefined, '', sent).general).toEqual(['The server did not accept these tasks.']);
  });
});
