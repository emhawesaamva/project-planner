// `pnpm guard:wiki`: exit 0 only when no tracked file or script touches the legacy wiki (value of PP_LIVE_WIKI_ROOT).
import { resolve } from 'node:path';
import { guardWiki } from './lib/guard-wiki.mjs';

const result = guardWiki({ root: resolve('.'), wikiRoot: process.env.PP_LIVE_WIKI_ROOT });
if (result.code) {
  process.stderr.write(`guard:wiki: ${result.code}: set PP_LIVE_WIKI_ROOT to the wiki path for this run (no tracked file may hold a default)\n`);
  process.exit(2); // MIG-027: exit 2 for live_wiki_root_unset; 1 is a finding
}
for (const finding of result.findings) {
  process.stderr.write(`guard:wiki: ${finding.file}${finding.line ? `:${finding.line}` : ''}: ${finding.reason}\n`);
}
if (!result.ok) process.exit(1);
process.stdout.write('guard:wiki: clean\n');
