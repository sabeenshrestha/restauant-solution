import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Verify the generated inventories without inspecting lockfile contents. The
// dependency versions are exact pins in the reviewed project manifests.
function inventoryPackages(bom, rootName, scope) {
  if (bom?.bomFormat !== 'CycloneDX' || typeof bom.specVersion !== 'string' ||
      !Array.isArray(bom.components) || !bom.components.length)
    throw new Error(`Missing CycloneDX components: ${scope}`);
  const packages = new Set();
  for (const item of bom.components) {
    // A versionless private root package is not an installed dependency.
    if (item?.name === rootName) continue;
    const purl = item?.purl;
    const match = typeof purl === 'string' && /^pkg:npm\/(.+)@([^?#]+)(?:[?#].*)?$/.exec(purl);
    if (!match || typeof item.version !== 'string' || !item.version)
      throw new Error(`Non-versioned npm component: ${scope} (type=${item?.type ?? 'unknown'}, name=${typeof item?.name === 'string' && /^[a-zA-Z0-9@._/-]{1,200}$/.test(item.name) ? item.name : 'unknown'})`);
    const name = decodeURIComponent(match[1]);
    const version = decodeURIComponent(match[2]);
    if (!name || version !== item.version) throw new Error(`Invalid npm identity: ${scope}`);
    packages.add(`${name}@${version}`);
  }
  if (!packages.size) throw new Error(`Empty npm dependency set: ${scope}`);
  return packages;
}

export function verifySecuritySbom(manifest, fullBom, runtimeBom) {
  if (typeof manifest?.name !== 'string') throw new Error('Manifest has no project identity');
  const full = inventoryPackages(fullBom, manifest.name, 'all');
  const runtime = inventoryPackages(runtimeBom, manifest.name, 'runtime');
  for (const [name, version] of Object.entries(manifest.dependencies ?? {})) {
    if (!runtime.has(`${name}@${version}`)) throw new Error(`Missing exact runtime pin: ${name}`);
  }
  for (const [name, version] of Object.entries(manifest.devDependencies ?? {})) {
    if (!full.has(`${name}@${version}`)) throw new Error(`Missing exact development pin: ${name}`);
  }
  for (const identity of runtime) {
    if (!full.has(identity)) throw new Error('Runtime inventory contains a component missing from full inventory');
  }
  if (Object.keys(manifest.devDependencies ?? {}).length && full.size <= runtime.size)
    throw new Error('Full inventory must include additional development components');
  return { fullComponents: full.size, runtimeComponents: runtime.size };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const inputs = process.argv.slice(2);
  if (inputs.length !== 3) throw new Error('Usage: verify-security-sbom.mjs manifest full-bom runtime-bom');
  const result = verifySecuritySbom(...inputs.map(path => JSON.parse(readFileSync(path, 'utf8'))));
  console.log('Validated inventory component counts:', result);
}
