import test from 'node:test';
import assert from 'node:assert/strict';
import { verifySecuritySbom } from '../scripts/verify-security-sbom.mjs';

const manifest = { name: 'app', dependencies: { '@vendor/runtime': '2.0.0' }, devDependencies: { testTool: '3.0.0' } };
const component = (name, version) => ({ version, purl: `pkg:npm/${name}@${version}` });
const runtime = component('%40vendor/runtime', '2.0.0');
const dev = component('testTool', '3.0.0');
const transitive = component('overridden-child', '11.0.12');
const bom = (...components) => ({ bomFormat: 'CycloneDX', specVersion: '1.6', components });

test('accepts exact runtime, development and overridden transitive component identities', () => {
  assert.deepEqual(verifySecuritySbom(manifest, bom(runtime, dev, transitive), bom(runtime)),
    { fullComponents: 3, runtimeComponents: 1 });
});
test('rejects a partial or wrong-scope report rather than publishing misleading evidence', () => {
  assert.throws(() => verifySecuritySbom(manifest, bom(runtime, transitive), bom(runtime)), /development pin/);
  assert.throws(() => verifySecuritySbom(manifest, bom(runtime, dev), bom(component('%40vendor/runtime', '2.0.1'))), /runtime pin/);
  assert.throws(() => verifySecuritySbom(manifest, bom(runtime, dev), bom(runtime, transitive)), /missing from full/);
  assert.throws(() => verifySecuritySbom(manifest, bom(runtime, dev), bom(runtime, dev)), /additional development/);
  assert.throws(() => verifySecuritySbom(manifest, bom(runtime, dev), bom()), /Missing CycloneDX/);
});
test('rejects malformed npm component identity and supports no-development relay inventories', () => {
  assert.throws(() => verifySecuritySbom(manifest, bom(runtime, { ...dev, version: '4.0.0' }), bom(runtime)), /Invalid npm identity/);
  assert.deepEqual(verifySecuritySbom({ name: 'relay', dependencies: { '@vendor/runtime': '2.0.0' } },
    bom(runtime), bom(runtime)), { fullComponents: 1, runtimeComponents: 1 });
});
