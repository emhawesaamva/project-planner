// SEC-300 (OWN-D160): every argument of the `pp` commands is parsed by a schema before anything is opened. A refusal is exit code 2 and
// never repeats what was typed.
import { describe, expect, it } from 'vitest';
import { runBackup } from '../../cli/backup.ts';
import { runImport } from '../../cli/import.ts';
import { runVerify } from '../../cli/verify.ts';

const CANARY = 'canary-value';

describe('SEC-300: the arguments of the commands', () => {
  it('OWN-D160-AC-19 [api] SEC-300: pp verify, the backup commands and import-json refuse an unknown option, a wrong value, a missing pair and a connection string with exit code 2, before a database is opened and without repeating the value', async () => {
    const lines: string[] = [];
    let opened = 0;
    const open = async (): Promise<never> => { opened += 1; throw new Error('opened'); };
    const err = (line: string): void => void lines.push(line);
    const verify = (...argv: string[]): Promise<number> => runVerify(argv, {}, { open, err, out: err } as never);
    const backup = (command: string, ...argv: string[]): Promise<number> => runBackup(command, argv, {}, { open, err, write: async () => undefined } as never);
    const load = (...argv: string[]): Promise<number> => runImport(argv, { PP_MONGODB_URI: 'x', PP_MONGODB_DB: 'x' }, { open, err, out: err, readStdin: async () => '' } as never);
    const cases: [string, () => Promise<number>][] = [
      ['an unknown option', () => verify('--undeclared', '1')],
      ['a URI of another scheme', () => verify('--uri', `http://${CANARY}`)],
      ['a number that is none', () => verify('--manifest', 'package.json', '--restore-exit', CANARY, '--restore-failed', '0')],
      ['a negative time', () => verify('--manifest', 'package.json', '--started-at=-5')],
      ['a NUL in a file name', () => verify('--manifest', `${CANARY}\\0`.replace('\\0', '\u0000'))],
      ['an empty file name', () => verify('--manifest', '')],
      ['both actions', () => backup('backup:scratch', '--check', '--drop')],
      ['no action', () => backup('backup:scratch')],
      ['an option of another command', () => backup('export-json', '--drop')],
      ['no file', () => load()],
      ['two files', () => load('a', 'b')],
      ['an option for a file', () => load('--force')],
      ['a connection string for a file', () => load(['mongodb', `://${CANARY}`].join(''))],
    ];
    for (const [name, run] of cases) expect(await run(), name).toBe(2);
    expect(opened).toBe(0);
    expect(lines.join('\n')).not.toContain(CANARY);
    expect(lines.length).toBe(cases.length);
  });
});
