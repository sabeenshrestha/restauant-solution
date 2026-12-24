import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDirectoryBody } from '../src/server/directory-body.mjs';
const request = body => new Request('https://example.invalid/directory', { method: 'POST', body, duplex: 'half' });

test('directory body accepts short JSON including multi-byte staff names', async () => {
  const data = { directoryName: 'नाम', email: 'staff@example.invalid', role: 'cook' };
  assert.deepEqual(await readDirectoryBody(request(JSON.stringify(data))), data);
});
test('directory body rejects oversized chunked payload regardless of headers', async () => {
  await assert.rejects(readDirectoryBody(request(' '.repeat(8193))), { status: 413 });
});
test('directory body rejects missing, malformed or invalid UTF-8 input', async () => {
  for (const body of [null, '{', new Uint8Array([0xff])]) {
    await assert.rejects(readDirectoryBody(request(body)), { status: 400 });
  }
});
