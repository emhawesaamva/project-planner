// MCP-301, MCP-304, API `guide.get`: the agent guide served from the verbatim text of Part 6 section 9, after the tagged
// units are resolved against the registered tools. A unit is dropped (rule numbers of the others unchanged, so a removed
// rule leaves a gap) unless every tool it names is registered; `[accounts]` names no tool and is served only once
// R4-ACCOUNTS is built (`accountsBuilt`, false in Releases 1-3, ruling Q3).
import { GUIDE_SOURCE } from './guide-text.ts';

export interface GuideOptions {
  registeredTools: ReadonlySet<string>;
  accountsBuilt?: boolean;
}

const MARKER = /^(\s*(?:\d+\.\s+|[-*]\s+)?)\[([a-z_|]+)\]\s?/;
const NUMBERED = /^\d+\.\s/;
const BULLET = /^\s*[-*]\s/;

function served(names: string, options: GuideOptions): boolean {
  if (names === 'accounts') return options.accountsBuilt === true;
  return names.split('|').every((name) => options.registeredTools.has(name));
}

/** Resolves the tagged units of one text; the marker of a served unit is removed. */
export function resolveUnits(text: string, options: GuideOptions): string {
  const out: string[] = [];
  const lines = text.split('\n');
  let dropping = false;
  for (const line of lines) {
    // MCP-304: a unit runs until the next marker, numbered rule or step, bullet, blank line or the end of the text
    if (line.trim() === '' || ((NUMBERED.test(line) || BULLET.test(line)) && !MARKER.test(line))) dropping = false;
    const marker = MARKER.exec(line);
    if (marker) {
      // a marker at the start of a numbered rule drops the whole rule; at the start of a continuation line, that unit
      dropping = !served(marker[2] as string, options);
      if (dropping) continue;
      out.push(line.replace(MARKER, '$1'));
      continue;
    }
    if (dropping) continue;
    out.push(line);
  }
  return out.join('\n');
}

export interface Guide {
  version: string;
  text: string;
}

/** The served guide (`section` absent) or one section (its heading, with or without the leading number); null when unknown. */
export function guide(options: GuideOptions, section?: string): Guide | null {
  const text = resolveUnits(GUIDE_SOURCE, options);
  const version = /^version:\s*(\S+)/.exec(text)?.[1] ?? '';
  if (section === undefined) return { version, text };
  const wanted = section.trim().toLowerCase().replace(/^#+\s*/, '').replace(/^\d+\.\s*/, '');
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.startsWith('## ') && line.slice(3).trim().toLowerCase().replace(/^\d+\.\s*/, '') === wanted);
  if (start < 0) return null;
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  return { version, text: lines.slice(start, end < 0 ? undefined : end).join('\n') };
}
