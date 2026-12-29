// SEC-422, SEC-640: `pp audit:content`. Runs `scanText` over every string of every document and counts findings per
// collection, field and rule. It never returns, prints or logs a matched text, a document id or a value: a finding is only
// ever a number next to a field path with array positions collapsed (`aliases.[]`).
import type { Db } from 'mongodb';
import { scanText } from '@pp/schema';
import type { AccessContext } from './context.ts';
import { stringLeaves } from './content-guard.ts';

export interface ContentFinding {
  collection: string;
  /** Field path with array indexes written `[]`. */
  field: string;
  rule: string;
  count: number;
}

const fieldOf = (pointer: string): string =>
  pointer.slice(1).split('/').map((part) => (/^\d+$/.test(part) ? '[]' : part.replaceAll('~1', '/').replaceAll('~0', '~'))).join('.');

export async function auditContent(_access: AccessContext, db: Db): Promise<{ findings: ContentFinding[]; scanned: { collection: string; documents: number }[] }> {
  const counts = new Map<string, number>();
  const scanned: { collection: string; documents: number }[] = [];
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((entry) => entry.name).filter((name) => !name.startsWith('system.')).sort();
  for (const collection of names) {
    let documents = 0;
    for await (const doc of db.collection(collection).find({}, { projection: { _id: 0 } })) {
      documents += 1;
      for (const leaf of stringLeaves(doc, '')) {
        for (const finding of scanText(leaf.text)) {
          const key = `${collection}\u0000${fieldOf(leaf.path)}\u0000${finding.rule}`;
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
      }
    }
    scanned.push({ collection, documents });
  }
  const findings = [...counts.entries()]
    .map(([key, count]) => {
      const [collection = '', field = '', rule = ''] = key.split('\u0000');
      return { collection, field, rule, count };
    })
    .sort((a, b) => a.collection.localeCompare(b.collection) || a.field.localeCompare(b.field) || a.rule.localeCompare(b.rule));
  return { findings, scanned };
}

/** The lines the CLI prints: counts only. */
export function reportLines(result: Awaited<ReturnType<typeof auditContent>>): string[] {
  const lines = result.findings.map((finding) => `audit:content ${finding.collection}.${finding.field} ${finding.rule}=${finding.count}`);
  const total = result.findings.reduce((sum, finding) => sum + finding.count, 0);
  lines.push(`audit:content scanned ${result.scanned.length} collections, ${result.scanned.reduce((sum, entry) => sum + entry.documents, 0)} documents: ${total} findings`);
  return lines;
}
