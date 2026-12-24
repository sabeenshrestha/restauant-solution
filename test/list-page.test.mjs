import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listPage } from '../src/server/list-page.mjs';

test('paged queries copy only declared filters and keep controls separate', () => {
  const read = query => listPage(new URLSearchParams(query), {
    fields: { role: ['cook', 'runner'], status: ['active'] }, sort: 'name', invalid: () => Error('Invalid page'),
  });
  assert.deepEqual(read('role=cook&limit=3&offset=6&sort=-name'), {
    filters: { role: 'cook' }, limit: 3, offset: 6, direction: -1,
  });
  assert.deepEqual(read(''), { filters: {}, limit: 100, offset: 0, direction: 1 });
  for (const query of ['unknown=1', 'limit=2&limit=3', 'role=manager', 'status=', 'role=cook&role=runner'])
    assert.throws(() => read(query), /Invalid page/);
});
