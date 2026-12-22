import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessSarif } from '../scripts/check-codeql-sarif.mjs';

const rule = (id, severity) => ({ id, properties: { 'security-severity': severity } });
const record = (tool, results) => [{ version: '2.1.0', runs: [{ tool, results }] }];
const driver = { name: 'CodeQL', rules: [rule('js/example', '8.0'), rule('js/low', '3.5')] };

test('blocks high and critical severity (and accepts medium/low)', () => {
  assert.deepEqual(assessSarif(record({ driver }, [{ ruleId: 'js/example', ruleIndex: 0 }, { ruleId: 'js/low', ruleIndex: 1 }])), { runs: 1, findings: 2, blocked: 1 });
  assert.equal(assessSarif(record({ driver: { rules: [rule('js/critical', 10)] } }, [{ ruleId: 'js/critical' }])).blocked, 1);
});

test('resolves results defined in a CodeQL tool extension', () => {
  const tool = { driver: { name: 'CodeQL', rules: [] }, extensions: [{ name: 'pack', rules: [rule('js/extension', '7.0')] }] };
  assert.equal(assessSarif(record(tool, [{ rule: { id: 'js/extension', index: 0, toolComponent: { index: 0, name: 'pack' } } }])).blocked, 1);
  assert.equal(assessSarif(record(tool, [{ ruleId: 'js/extension', ruleIndex: 0 }])).blocked, 1);
});

test('fails closed for missing, conflicting or ambiguous rule metadata', () => {
  assert.throws(() => assessSarif(record({ driver }, [{ ruleId: 'unknown' }])), /metadata/);
  assert.throws(() => assessSarif(record({ driver }, [{ ruleId: 'js/example', rule: { id: 'js/low' } }])), /identifiers/);
  assert.throws(() => assessSarif(record({ driver }, [{ ruleId: 'js/example', ruleIndex: 1 }])), /metadata/);
  assert.throws(() => assessSarif(record({ driver, extensions: [driver] }, [{ ruleId: 'js/example' }])), /metadata/);
  assert.throws(() => assessSarif(record({ driver: { rules: [rule('js/bad', 'NaN')] } }, [{ ruleId: 'js/bad' }])), /severity/);
});

test('blocks an error-level non-security result and rejects incomplete runs', () => {
  assert.equal(assessSarif(record({ driver: { rules: [{ id: 'js/err', defaultConfiguration: { level: 'error' } }] } }, [{ ruleId: 'js/err' }])).blocked, 1);
  assert.throws(() => assessSarif([]), /no SARIF/);
  assert.throws(() => assessSarif([{ version: '2.1.0', runs: [] }]), /no analysis/);
  assert.throws(() => assessSarif([{ version: '2.1.0', runs: [{ tool: { driver } }] }]), /Incomplete/);
  assert.deepEqual(assessSarif(record({ driver }, [])), { runs: 1, findings: 0, blocked: 0 });
});
