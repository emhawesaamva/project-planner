// OPS-410 (OWN-D158): which commit the running code was built from. `deploy/deploy.sh` writes the short commit id into
// the file `.build` at the top of the tree it copies to the server (the tree itself carries no `.git`). A tree without
// the file, a development checkout, answers `dev`. Only a commit id is believed: anything else in the file reads as `dev`.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BUILD_FILE = fileURLToPath(new URL('../../../../.build', import.meta.url));
const COMMIT = /^[0-9a-f]{7,40}(?:-dirty)?$/;

export function readBuild(file: string = BUILD_FILE): string {
  try {
    const text = readFileSync(file, 'utf8').trim();
    return COMMIT.test(text) ? text : 'dev';
  } catch {
    return 'dev';
  }
}
