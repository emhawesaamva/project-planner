import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENUM_CATALOGUE, LABELS, ALLOCATION_BASIS_LABELS, COLLECTION_NAMES } from '../../src/index.ts';

/** The rows of the enum catalogue: each enum's key, and its cell of values and labels. */
function specRows(): { key: string; cell: string }[] {
  return (JSON.parse(readFileSync(new URL('./enum-catalogue.expected.json', import.meta.url), 'utf8')) as { rows: { key: string; cell: string }[] }).rows;
}

interface SpecLabel { value: string; ui: string; legacy: string | null }

const capitalise = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * Values and labels of one row: backticked words at the head of each ` · ` segment (several words may share a segment),
 * then `= <ui label>` up to `;` or ` (`, then `; <legacy label>`: the quoted text(s) before any ` (`, or the unquoted text,
 * `—` meaning none. "same text" and "same word capitalised" are the table's shorthand for the value itself.
 */
function specLabels(cell: string): SpecLabel[] {
  const out: SpecLabel[] = [];
  for (const segment of cell.split(' · ')) {
    const head = /^((?:`[^`]+`\s*)+)(.*)$/s.exec(segment.trim());
    if (!head?.[1]) continue;
    const tokens = [...head[1].matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '').filter((t) => t !== 'null');
    if (tokens.length === 0) continue;
    const rest = (head[2] ?? '').trim();
    const [uiRaw = '', ...legacyParts] = rest.startsWith('=') ? rest.slice(1).split(';') : ['', ...(rest.startsWith(';') ? [rest.slice(1)] : [])];
    const uiText = uiRaw.split(' (')[0]?.trim() ?? '';
    const legacyText = (legacyParts.join(';').split(' (')[0] ?? '').trim();
    const quoted = [...legacyText.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? '');
    tokens.forEach((value, index) => {
      const ui = uiText === '' ? value : uiText === 'same text' ? value : uiText === 'same word capitalised' ? capitalise(value) : uiText;
      let legacy: string | null = null;
      if (quoted.length > 0) legacy = quoted[quoted.length === tokens.length ? index : 0] ?? null;
      else if (legacyText === 'same') legacy = value;
      else if (legacyText !== '' && legacyText !== '—' && !legacyText.includes('`')) legacy = legacyText;
      out.push({ value, ui, legacy });
    });
    void tokens;
  }
  // `proposal.suggestion`: the legacy review table maps `new` -> `apply`, `keep` -> `keep`, `unsure` -> `unsure`
  for (const pair of cell.matchAll(/`(\w+)` → `(\w+)`/g)) {
    const entry = out.find((label) => label.value === pair[2]);
    if (entry) entry.legacy = pair[1] ?? null;
  }
  return out;
}

const headTokens = (cell: string): string[] => specLabels(cell).map((label) => label.value);

// Rows whose cell is prose or adds a value after a semicolon, not a head token (documented; the test says why).
const EXTRA_VALUES: Record<string, string[]> = { '`origin` (proposal)': ['system'] }; // "audit and change sets add `system`"
const PROSE_ROWS = new Set(['`audit.entityType`']); // derived from the collection registry below

describe('enum catalogue', () => {
  it('P00-AC-09 [unit] exports every enum of Part 3 section 1.10 with its UI and legacy labels, diffed against the table parsed from the spec', () => {
    const rows = specRows();
    expect(rows.length).toBeGreaterThanOrEqual(35);
    const matched = new Set<string>();
    for (const row of rows) {
      const entries = Object.entries(ENUM_CATALOGUE).filter(([, entry]) => row.key.startsWith(entry.specRow) || entry.specRow === row.key);
      if (row.key.startsWith('assignment allocation basis')) {
        // derived and never stored: labels only, no Zod enum (the row has no value tokens)
        expect(Object.values(ALLOCATION_BASIS_LABELS).map((l) => l.ui).sort()).toEqual(['No allocation set', 'Set']);
        matched.add(row.key);
        continue;
      }
      expect(entries.length, `no catalogue entry for the spec row ${row.key}`).toBeGreaterThan(0);
      matched.add(row.key);
      if (PROSE_ROWS.has(row.key)) continue;
      const expected = new Set([...headTokens(row.cell), ...Object.entries(EXTRA_VALUES).filter(([k]) => row.key.startsWith(k)).flatMap(([, v]) => v)]);
      const actual = new Set(entries.flatMap(([, entry]) => [...entry.schema.options]));
      expect([...actual].sort(), `values of ${row.key}`).toEqual([...expected].sort());
      const fromSpec = specLabels(row.cell);
      for (const [name] of entries) {
        const labels = LABELS[name as keyof typeof LABELS] as Record<string, { ui: string; legacy: string | null }>;
        // UI and legacy labels equal the table's, value by value (the row's extra values, such as `system`, carry no label)
        for (const label of fromSpec) {
          if (labels[label.value] === undefined) continue; // belongs to the other enum sharing the row
          expect(labels[label.value], `${name}.${label.value} labels`).toEqual({ ui: label.ui, legacy: label.legacy });
        }
        expect(Object.keys(labels).sort(), `labels of ${name}`).toEqual([...(ENUM_CATALOGUE[name as keyof typeof ENUM_CATALOGUE].schema.options as string[])].sort());
        for (const value of Object.keys(labels)) expect(labels[value]?.ui, `${name}.${value}`).toBeTruthy();
      }
    }
    // every catalogue entry maps to a row that exists
    for (const [name, entry] of Object.entries(ENUM_CATALOGUE)) {
      expect(rows.some((row) => row.key.startsWith(entry.specRow)), `${name} has no spec row`).toBe(true);
    }
    // audit.entityType is the collection names minus the never-audited ones, plus the three event types
    const entity = ENUM_CATALOGUE['audit.entityType'].schema.options as string[];
    expect(entity).toHaveLength(COLLECTION_NAMES.length - 8 + 3 + 2); // OWN-D120, OWN-D121: and the retired `briefings` and `baselines`, which kept records name
    for (const extra of ['export', 'backup', 'migration', 'briefings', 'baselines']) expect(entity).toContain(extra);
    for (const never of ['auditLog', 'changeSets', 'changeFeed', 'counters', 'idempotencyKeys', 'loginAttempts', 'systemEvents', 'migrations']) {
      expect(entity).not.toContain(never);
    }
    // labels: spot-check the three that carry a legacy mapping the importer reads
    expect(LABELS['person.kind'].placeholder).toEqual({ ui: 'Planned hire', legacy: 'New Hire' });
    expect(LABELS.health['off-track']).toEqual({ ui: 'Off track', legacy: 'At risk' });
    expect(LABELS['proposal.suggestion'].apply.legacy).toBe('new');
    expect(matched.size).toBe(rows.length);
  });
});
