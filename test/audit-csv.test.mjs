import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditCsv } from '../src/state/audit-csv.mjs';

test('audit CSV quotes delimiters, repeats safe metadata and neutralises spreadsheet formulas', () => {
  const csv = auditCsv([{ at: '2026-12-16T03:00:00.000Z', action: 'Updated, reviewed', actor: 'Staff',
    role: 'Manager', changes: [{ label: 'Table', before: 'Old "table"', after: '  =1+1' },
      { label: 'Amount', after: '-10' }] }], 'Australia/Sydney');
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.ok(csv.includes('"Updated, reviewed"'));
  assert.ok(csv.includes('"Old ""table"""'));
  assert.ok(csv.includes('"\'  =1+1"'));
  assert.ok(csv.includes('"\'-10"'));
  assert.equal(csv.trim().split('\r\n').length, 3);
});
