import { afterAll, describe, expect, it, vi } from 'vitest';
import { scanText } from '@pp/schema';
import type { ScanRule } from '@pp/schema';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { guardText } from '../../src/services/content-guard.ts';

afterAll(dropTestDbs);

// Samples are assembled from fragments at run time so that no test file holds a literal that the repository secret scan
// (SEC-651) would flag: nothing here is a real credential or identifier.
const join = (...parts: string[]): string => parts.join('');
const SAMPLES: Record<string, { text: string; rule: ScanRule }> = {
  pp_token: { text: join('use pp', '_', 'a'.repeat(40), ' please'), rule: 'pp_token' },
  private_key: { text: join('-----', 'BEGIN RSA PRIVATE KEY', '-----'), rule: 'private_key' },
  jwt: { text: join('eyJ', 'hbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxMjM0NTY', '.', 'c2lnbmF0dXJlMTIzNDU2'), rule: 'jwt' },
  aws_access_key: { text: join('key AKIA', 'ABCDEFGHIJKLMNOP'), rule: 'aws_access_key' },
  connection_string: { text: join('postgres', '://', 'admin', ':', 'hunter2', '@', 'db.example.test/app'), rule: 'connection_string' },
  ssn_shaped: { text: join('ssn ', '123', '-', '45', '-', '6789'), rule: 'ssn_shaped' },
  card_number: { text: join('card ', '4111', ' ', '1111', ' ', '1111', ' ', '1111'), rule: 'card_number' },
};
const NEGATIVE = [
  join('000', '-12-', '3456'), join('666', '-12-', '3456'), join('900', '-12-', '3456'), join('123', '-00-', '6789'), join('123', '-45-', '0000'),
  join('4111', ' ', '1111', ' ', '1111', ' ', '1112'), // Luhn-invalid
  'order 12345678 shipped', 'See https://example.test/path and user@example.test', 'no credentials here: eyJ.short', join('pp', '_', 'tooshort'),
  join('mongodb', '://', 'db.example.test:27017/app'), // a host with no credentials is not a connection string finding
];

/** The exact characters a rule matches in a sample, as `scanText` reports them. */
function matchedOf(text: string, rule: ScanRule): string {
  const hit = scanText(text).find((finding) => finding.rule === rule);
  return hit ? text.slice(hit.originalStart, hit.originalEnd) : '#unmatched#';
}

describe('content guard', () => {
  it('P02-AC-10 [api] secret patterns, SSN-shaped and Luhn-valid strings are sensitive_content 422 on any free-text field; pay-figure and date-of-birth patterns are warnings; there is no bypass; scanText is pure and logs nothing', async () => {
    const r = await refApp({ label: 'guard' });
    const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(process.stdout, 'write'), vi.spyOn(process.stderr, 'write')];
    try {
      // every reject rule refuses a write on each kind of free-text field, names the field and the rule, and never echoes the text
      const fields: [string, string, (text: string) => Record<string, unknown>][] = [
        ['/goals', 'outcome', (text) => ({ name: 'G', color: '#2a6f97', outcome: text })],
        ['/groups', 'description', (text) => ({ name: 'Grp', description: text })],
        ['/events', 'description', (text) => ({ name: 'Ev', kind: 'holiday', scope: 'all', start: '2027-01-04', finish: '2027-01-05', description: text })],
        ['/people', 'team', (text) => ({ name: 'Pat', kind: 'team', team: text })],
        ['/goals', 'name', (text) => ({ name: text, color: '#2a6f97' })],
      ];
      for (const [name, sample] of Object.entries(SAMPLES)) {
        for (const [url, field, body] of fields) {
          const response = await r.call('POST', url, { body: body(sample.text) });
          expect(response.status, `${name} on ${url} ${field}`).toBe(422);
          expect(response.body.code, `${name} on ${url} ${field}: ${JSON.stringify(response.body.errors)}`).toBe('sensitive_content');
          expect(response.body.errors[0]).toMatchObject({ code: sample.rule, path: expect.stringContaining(field) });
          expect(JSON.stringify(response.body), `${name} is echoed`).not.toContain(matchedOf(sample.text, sample.rule));
        }
        // the change reason is scanned too (SEC-211), and so is a token's reason
        const viaReason = await r.call('POST', '/groups', { token: true, body: { name: `R${name}`, reason: `because ${sample.text}` } });
        expect(viaReason.status, `${name} in a reason`).toBe(422);
        expect(viaReason.body.code).toBe('sensitive_content');
        expect(viaReason.body.errors[0].path).toContain('reason');
      }
      expect(await r.db.collection('goals').countDocuments({})).toBe(0);
      expect(await r.db.collection('people').countDocuments({})).toBe(0);
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(0);
      // lookalikes that are not findings are stored
      for (const [index, text] of NEGATIVE.entries()) {
        const ok = await r.call('POST', '/groups', { body: { name: `Neg ${index}`, description: text } });
        expect(ok.status, text).toBe(201);
        expect(ok.body.warnings).toEqual([]);
      }

      // warn rules never block: the write succeeds and names the field and the rule
      const pay = await r.call('POST', '/goals', { body: { name: 'Pay', color: '#2a6f97', outcome: 'Raise the team salary to $120,000 next year' } });
      expect(pay.status).toBe(201);
      expect(pay.body.warnings).toEqual([expect.objectContaining({ code: 'possible_pay_figure', severity: 'warning', path: expect.stringContaining('outcome') })]);
      const dob = await r.call('POST', '/people', { body: { name: 'Dee', kind: 'team', team: 'Born 1990-05-17 in town' } });
      expect(dob.status).toBe(201);
      expect(dob.body.warnings.map((w: { code: string }) => w.code)).toContain('possible_dob');
      expect(JSON.stringify(dob.body.warnings)).not.toContain('1990-05-17');

      // no bypass: no parameter, header, channel or actor changes the answer
      const sample = SAMPLES.ssn_shaped?.text ?? '';
      const attempts = [
        r.call('POST', '/groups', { query: { allowSensitive: 'true' }, body: { name: 'B1', description: sample } }),
        r.call('POST', '/groups', { headers: { 'x-pp-skip-guard': '1', 'x-allow-sensitive': 'true' }, body: { name: 'B2', description: sample } }),
        r.call('POST', '/groups', { token: true, body: { name: 'B3', description: sample, reason: 'Trying the token channel.' } }),
        r.call('POST', '/groups', { body: { name: 'B4', description: sample, allowSensitive: true } }),
      ];
      for (const response of await Promise.all(attempts)) expect([422]).toContain(response.status);
      // the in-process system actor passes through the same function (SEC-424)
      expect(() => guardText({ '/note': sample })).toThrowError(expect.objectContaining({ code: 'sensitive_content' }));
    } finally {
      spies.forEach((spy) => spy.mockRestore());
      await r.close();
    }
  });

  it('scanText finds each rule once per occurrence, redacts exactly the span, and is deterministic and linear-time', () => {
    const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(process.stdout, 'write')];
    try {
      for (const [name, sample] of Object.entries(SAMPLES)) {
        const found = scanText(`before ${sample.text} after`);
        expect(found.filter((finding) => finding.rule === sample.rule), name).toHaveLength(1);
        expect(scanText(`before ${sample.text} after`), name).toEqual(found);
        const hit = found.find((finding) => finding.rule === sample.rule);
        const text = `before ${sample.text} after`;
        const matched = text.slice(hit?.originalStart, hit?.originalEnd);
        expect(matched.length, name).toBeGreaterThan(5);
        expect(text.slice(0, hit?.originalStart) + text.slice(hit?.originalEnd), name).not.toContain(matched);
        expect(hit?.severity).toBe('reject');
      }
      for (const text of NEGATIVE) expect(scanText(text).filter((finding) => finding.severity === 'reject'), text).toEqual([]);
      // full-width digits and zero-width characters do not hide a finding, and the offsets cover the input characters
      const hidden = `x ${'１２'}${'\u200b'}${'３'}-${'４５'}-${'６７８９'} y`;
      const hit = scanText(hidden).find((finding) => finding.rule === 'ssn_shaped');
      expect(hit).toBeDefined();
      expect(hidden.slice(hit?.originalStart, hit?.originalEnd)).toBe(`${'１２'}${'\u200b'}${'３'}-${'４５'}-${'６７８９'}`);
      // adversarial 1 MiB inputs finish quickly (SEC-423: no catastrophic backtracking)
      const size = 1024 * 1024;
      const hostile = [
        '9'.repeat(size), `${'-'.repeat(size / 2)}${'1'.repeat(size / 2)}`, 'a://'.repeat(size / 4), `${'pp_'}${'a'.repeat(size - 4)}`, `${'1 '.repeat(size / 2)}`, 'salary '.repeat(size / 7),
        `${'dob '.repeat(size / 4)}`, `eyJ${'a'.repeat(size - 3)}`, `${'0'.repeat(size / 2)}-${'1'.repeat(size / 2 - 1)}`,
      ];
      for (const input of hostile) {
        const started = performance.now();
        scanText(input);
        expect(performance.now() - started, `${input.slice(0, 8)}…`).toBeLessThan(200);
      }
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
});
