import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { apiBudget } from '../src/server/api-admission.mjs';

test('every application API method has a reviewed path, retry contract and admission budget', () => {
  const root = new URL('../src/app/api/', import.meta.url);
  const doc = readFileSync(new URL('../DOC/API_ROUTE_REVIEW.md', import.meta.url), 'utf8');
  const registered = new Map([...doc.matchAll(/^\| `(\/api\/[^\x60]+)` \| ([A-Z, ]+) \| (.+) \|$/gm)]
    .map(([, path, methods, policy]) => [path, { methods, policy }]));
  for (const file of readdirSync(root, { recursive: true }).filter(name => name.endsWith('/route.ts'))) {
    const path = '/api/' + file.slice(0, -'/route.ts'.length);
    assert.match(path, /^\/api\/(v[1-9]\d*|internal)\//);
    const source = readFileSync(new URL(file, root), 'utf8');
    const methods = [...source.matchAll(/export (?:(?:async )?function |const |\{ )(GET|POST|PUT|DELETE|PATCH|OPTIONS|HEAD)\b/g)].map(match => match[1]);
    assert.ok(methods.length && registered.get(path)?.policy, path);
    assert.equal(methods.join(', '), registered.get(path).methods, path);
    for (const method of methods) {
      const [group, limit] = apiBudget(path, method);
      assert.ok(group && Number.isSafeInteger(limit) && limit > 0, path);
    }
    registered.delete(path);
  }
  assert.deepEqual([...registered.keys()], []);
});
