import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atlasDrillArgs, assertAtlasDns, atlasDrillFailure } from '../scripts/feedback-restore-atlas.mjs';

const host = 'privacy-ledger-preview.example.mongodb.net';
test('Atlas drill accepts only an explicit approved-name SRV host with distinct usernames', () => {
  assert.deepEqual(atlasDrillArgs([host, 'writer-test', 'reader-test']),
    { host, writer: 'writer-test', reader: 'reader-test' });
  for (const target of ['localhost', '127.0.0.1', 'mongodb+srv://' + host, host + ':27017',
    host + '.example.test', 'production.example.mongodb.net']) {
    assert.throws(() => atlasDrillArgs([target, 'writer', 'reader']));
  }
  assert.throws(() => atlasDrillArgs([host, 'writer', 'WRITER']));
  assert.throws(() => atlasDrillArgs([host, 'writer:password', 'reader']));
  assert.throws(() => atlasDrillArgs([host, 'writer', 'reader', 'secret']));
});
test('Atlas drill checks SRV targets before asking for passwords', async () => {
  await assertAtlasDns(host, async name => {
    assert.equal(name, '_mongodb._tcp.' + host);
    return [{name: 'node.example.mongodb.net'}];
  });
  for (const rows of [[], [{name: 'localhost'}], [{name: 'mongodb.net.example.test'}]]) {
    await assert.rejects(assertAtlasDns(host, async () => rows));
  }
});

test('Atlas drill reports fixed diagnostics for Atlas code 8000 without revealing details', () => {
  assert.equal(atlasDrillFailure({ code: 8000, message: 'bad auth: secret-atlas-user' }), 'authentication failed');
  assert.equal(atlasDrillFailure({ code: 8000, message: 'not authorized on secret-namespace' }), 'operation not permitted');
  assert.equal(atlasDrillFailure({ name: 'MongoServerSelectionError', message: 'mongodb+srv://secret' }), 'network or endpoint unavailable');
  assert.equal(atlasDrillFailure({ code: 8000, message: 'unexpected message mongodb+srv://secret' }), 'database or drill check failed');
});
