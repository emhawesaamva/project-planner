// The operator CLI of the api container: `pp <command> [options]`. `verify` is the read-only
// data-integrity check (OPS-331); `export-json` and `backup:*` serve the backup scripts (deploy/backup, R4-BACKUP); `import-json` loads an export
// into an empty database (OWN-D133). The importer entry points arrive with their own slices. In-process as `usr_system`, never over HTTP.
import { runBackup, USAGE as BACKUP_USAGE } from './backup.ts';
import { runImport, USAGE as IMPORT_USAGE } from './import.ts';
import { runVerify, USAGE as VERIFY_USAGE } from './verify.ts';

const [command, ...rest] = process.argv.slice(2);
const io = { out: (line: string) => process.stdout.write(`${line}\n`), err: (line: string) => process.stderr.write(`${line}\n`) };

if (command === 'verify') {
  process.exitCode = await runVerify(rest, process.env, io);
} else if (command === 'export-json' || command === 'backup:describe' || command === 'backup:scratch') {
  const write = (text: string): Promise<void> => new Promise((resolve, reject) => process.stdout.write(text, (error) => (error ? reject(error) : resolve())));
  process.exitCode = await runBackup(command, rest, process.env, { write, err: io.err });
} else if (command === 'import-json') {
  const readStdin = async (): Promise<string> => {
    if (process.stdin.isTTY) throw new Error('standard input is a terminal');
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString('utf8');
  };
  process.exitCode = await runImport(rest, process.env, { ...io, readStdin });
} else {
  io.err(`pp: ${command === undefined ? 'no command given' : `unknown command "${command}"`}\ncommands: verify, export-json, import-json, backup:describe, backup:scratch\n${VERIFY_USAGE}\n${BACKUP_USAGE}\n${IMPORT_USAGE}`);
  process.exitCode = 2;
}
