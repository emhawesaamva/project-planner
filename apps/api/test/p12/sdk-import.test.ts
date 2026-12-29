// MCP-061: only `apps/api/src/mcp/adapter.ts` imports an MCP SDK package. Tests may import the SDK client and server
// (the spike stub and the clients are tests); application sources may not, apart from the adapter.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));
const SOURCE_DIRS = ['apps/api/src', 'apps/web/src', 'packages/schema/src', 'packages/engine/src'];
const ALLOWED = new Set(['apps/api/src/mcp/adapter.ts']);

function sources(dir: string): string[] {
  const absolute = join(ROOT, dir);
  try {
    statSync(absolute);
  } catch {
    return [];
  }
  return readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return /\.(ts|tsx|mts|js|mjs)$/.test(entry.name) ? [path] : [];
  });
}

describe('MCP SDK import boundary', () => {
  it('MCP-061 only apps/api/src/mcp/adapter.ts imports @modelcontextprotocol/*', () => {
    const files = SOURCE_DIRS.flatMap(sources);
    expect(files.length).toBeGreaterThan(50);
    const importers = files.filter((file) => /from\s+['"]@modelcontextprotocol\/|import\(\s*['"]@modelcontextprotocol\/|require\(\s*['"]@modelcontextprotocol\//.test(readFileSync(join(ROOT, file), 'utf8')));
    expect(importers.map((file) => relative('.', file)).filter((file) => !ALLOWED.has(file))).toEqual([]);
    expect(importers).toContain('apps/api/src/mcp/adapter.ts');
  });
});
