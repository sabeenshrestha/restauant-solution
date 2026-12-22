import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { BSON, MongoClient, ObjectId } from 'mongodb';
import { updateFeedbackCase } from '../src/server/feedback-case-workflow.mjs';
import { writeFeedbackErasure } from '../src/server/feedback-erasure-ledger.mjs';
import { readFeedbackInbox } from '../src/server/feedback-inbox.mjs';
import { processFeedbackNotification } from '../src/server/feedback-notifications.mjs';
import { submitFeedback } from '../src/server/feedback.mjs';

import { atlasDrillArgs, atlasDrillCredentials, atlasDrillFailure } from './feedback-restore-atlas.mjs';

const mongod = process.argv[2];
const hosted = process.argv[3] === '--atlas';
if (!mongod?.startsWith('/') || (hosted ? process.argv.length !== 7 : process.argv.length !== 3)) {
  console.error('Usage: node scripts/feedback-restore-drill.mjs /absolute/path/to/mongod [--atlas ATLAS_HOST WRITER_USER READER_USER]');
  process.exit(1);
}

let atlas;
if (hosted) {
  try { atlas = await atlasDrillCredentials(atlasDrillArgs(process.argv.slice(4))); }
  catch { console.error('FAIL: Atlas preparation (check approved SRV host, separate accounts and interactive terminal).'); process.exit(1); }
}

const root = await mkdtemp('/tmp/fb04-');
await chmod(root, 0o700);
const children = [], clients = [];
const nonce = randomBytes(5).toString('hex');
const launch = (program, args, env = {}, capture = false) => {
  const proc = spawn(program, args, { env, stdio: ['ignore', capture ? 'pipe' : 'ignore', 'ignore'] });
  children.push(proc);
  const result = new Promise((resolve, reject) => {
    let out = '';
    proc.stdout?.setEncoding('utf8').on('data', chunk => { out += chunk; });
    proc.once('error', reject);
    proc.once('exit', code => resolve({ code, out }));
  });
  // Server startup errors are rethrown below without leaking driver diagnostics.
  result.catch(() => {});
  return { proc, result };
};

async function port() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const number = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return number;
}

async function start(name, replica = false) {
  const folder = join(root, name), data = join(folder, 'data'), socket = join(folder, 'restore.sock');
  await mkdir(folder, { mode: 0o700 });
  await mkdir(data, { mode: 0o700 });
  const number = await port(), set = replica ? name + '_' + nonce : undefined;
  const bind = replica ? '127.0.0.1' : socket;
  const child = launch(mongod, ['--dbpath', data, '--bind_ip', bind, '--port', String(number),
    '--unixSocketPrefix', folder, '--logpath', join(folder, 'mongo.log'), ...(set ? ['--replSet', set] : [])]);
  const uri = 'mongodb://' + (replica ? '127.0.0.1:' + number : encodeURIComponent(socket)) + '/?directConnection=true';
  const initSocket = replica ? join(folder, 'mongodb-' + number + '.sock') : socket;
  const privateUri = 'mongodb://' + encodeURIComponent(initSocket) + '/?directConnection=true';
  let client, startupError;
  let ready = false;
  for (let tries = 0; tries < 50; tries++) {
    if (child.proc.exitCode !== null) break;
    client = new MongoClient(privateUri, { serverSelectionTimeoutMS: 1000, retryWrites: false });
    try { await client.connect(); ready = Boolean((await client.db('admin').command({ hello: 1 })).ok); if (ready) break; }
    catch (error) { startupError = error; await client.close(); }
    await setTimeout(100);
  }
  assert.equal(ready, true, 'disposable Mongo started: ' + name + ' (' + startupError?.message + ')');
  clients.push(client);
  if (replica) {
    const admin = client.db('admin');
    await admin.command({ replSetInitiate: { _id: set, members: [{ _id: 0, host: '127.0.0.1:' + number }] } });
    ready = false;
    for (let tries = 0; tries < 50; tries++) {
      try { ready = (await admin.command({ hello: 1 })).isWritablePrimary; if (ready) break; } catch {}
      await setTimeout(100);
    }
    assert.equal(ready, true, 'disposable replica became primary: ' + name);
  }
  return { uri, client, set, socket, number };
}

const collections = ['venues', 'staffIdentities', 'memberships', 'feedbackCases', 'jobs', 'auditEvents'];
async function snapshot(db, file) {
  const all = Object.fromEntries(await Promise.all(collections.map(async key => [key, await db.collection(key).find({}).toArray()])));
  await writeFile(file, BSON.serialize(all), { mode: 0o600 });
}
async function restore(db, file) {
  const docs = BSON.deserialize(await readFile(file));
  for (const [name, rows] of Object.entries(docs)) if (rows.length) await db.collection(name).insertMany(rows);
}
async function copyReadback(from, to) {
  for (const name of collections) {
    const rows = await from.collection(name).find({}).toArray();
    if (rows.length) await to.collection(name).insertMany(rows);
  }
}

let stage = 'start independent source, ledger, and private restore';
try {
  const source = await start('source', true), isolated = await start('isolated');
  let ledger;
  if (atlas) {
    stage = 'authenticate Atlas reader';
    const client = new MongoClient(atlas.readerUri, { serverSelectionTimeoutMS: 6000 });
    clients.push(client);
    await client.connect();
    stage = 'verify Atlas reader replica-set identity';
    const status = await client.db('admin').command({ hello: 1 });
    if (!status.isWritablePrimary || !status.setName || status.setName === source.set) throw Error('Expected independent Atlas primary.');
    stage = 'read the empty Atlas marker collection as reader';
    const markers = client.db('restaurant_feedback_erasure').collection('caseErasures');
    if (await markers.findOne({}, { projection: { _id: 1 }, readConcern: { level: 'majority' } })) throw Error('Atlas ledger must begin empty.');
    stage = 'authenticate Atlas writer';
    const writerClient = new MongoClient(atlas.writerUri, { serverSelectionTimeoutMS: 6000 });
    clients.push(writerClient);
    await writerClient.connect();
    stage = 'verify Atlas writer replica-set identity';
    const writerStatus = await writerClient.db('admin').command({ hello: 1 });
    if (!writerStatus.isWritablePrimary || writerStatus.setName !== status.setName) throw Error('Writer does not connect to reader primary.');
    stage = 'read the empty Atlas marker collection as writer';
    if (await writerClient.db('restaurant_feedback_erasure').collection('caseErasures')
      .findOne({}, { projection: { _id: 1 }, readConcern: { level: 'majority' } })) throw Error('Atlas ledger must begin empty.');
    await writerClient.close();
    ledger = { client, uri: atlas.readerUri, set: status.setName };
  } else {
    ledger = await start('ledger', true);
  }
  assert.notEqual(source.set, ledger.set);
  assert.notEqual(source.number, ledger.number);
  const tcpProbe = new MongoClient('mongodb://127.0.0.1:' + isolated.number + '/?directConnection=true', { serverSelectionTimeoutMS: 500 });
  clients.push(tcpProbe);
  await assert.rejects(tcpProbe.db('admin').command({ ping: 1 }));

  // Only generated local test values go into the runtime ledger writer.
  process.env.FEEDBACK_ERASURE_LEDGER_URI = atlas?.writerUri ?? ledger.uri;
  process.env.FEEDBACK_ERASURE_LEDGER_VERIFIED = 'true';
  const db = source.client.db('feedback_drill_source');
  const publicId = 'feedback-drill';
  const venueId = new ObjectId(), staffId = new ObjectId(), runnerId = new ObjectId(), membershipId = new ObjectId();
  const token = randomBytes(32).toString('base64url');
  const identity = { issuer: 'drill', subject: 'manager' }, runner = { issuer: 'drill', subject: 'runner' };
  const now = new Date();
  const privateEmail = 'feedback-drill-guest@example.invalid';
  const message = 'Synthetic Guestname — call 0412 000 001 about this meal.';
  const oldTable = 'Table Private Label', privateOrder = 'ORDER-PRIVATE-FB04';
  const secrets = [privateEmail, message, oldTable, privateOrder];
  const reviewed = 'Serving temperatures were checked and the kitchen process was updated.';
  const filtered = value => secrets.every(s => !JSON.stringify(value).includes(s));

  stage = 'submit and snapshot synthetic assigned cases with private details';
  await db.collection('venues').insertOne({ _id: venueId, publicId, name: 'Synthetic Restore QA',
    feedbackTokenDigest: createHash('sha256').update(token, 'ascii').digest('hex'),
    feedbackRecipient: 'staff@example.invalid' });
  await db.collection('staffIdentities').insertMany([
    { _id: staffId, identityIssuer: identity.issuer, identitySubject: identity.subject, displayName: 'Synthetic Manager' },
    { _id: runnerId, identityIssuer: runner.issuer, identitySubject: runner.subject, displayName: 'Synthetic Runner' },
  ]);
  await db.collection('memberships').insertMany([
    { _id: membershipId, venueId, staffId, active: true, role: 'manager', version: 0 },
    { venueId, staffId: runnerId, active: true, role: 'runner', version: 0 },
  ]);
  const body = { category: 'food_complaint', message, tableLabel: oldTable, orderReference: privateOrder };
  const aKey = randomUUID();
  const a = (await submitFeedback(db, token, aKey, body, now)).reference;
  const b = (await submitFeedback(db, token, randomUUID(), body, now)).reference;
  const open = (await submitFeedback(db, token, randomUUID(), { category: 'compliment', message: 'Open unrelated fixture.' }, now)).reference;
  // Model legacy contact fields found in backups, independent of current intake gates.
  await db.collection('feedbackCases').updateMany({ venueId, reference: { $in: [a, b] } },
    { $set: { 'sensitive.contactEmail': privateEmail } });
  const assign = { kind: 'assign', assigneeId: membershipId.toHexString(), assigneeVersion: 0 };
  const update = (ref, version, change, writer) => updateFeedbackCase(db, identity, publicId, ref, version, change, writer, now);
  await update(a, 0, assign);
  await update(b, 0, assign);
  const pre = join(root, 'pre-closure.bson');
  const interrupted = join(root, 'interruption.bson');
  await snapshot(db, pre);

  stage = 'real closure and simulated interruption after majority marker';
  const close = { kind: 'close', confirmed: true, summary: reviewed };
  const record = marker => writeFeedbackErasure(db, marker);
  await update(a, 1, close, record);
  await assert.rejects(update(b, 1, close, async marker => {
    await record(marker);
    throw Error('simulated interruption after marker');
  }), { status: 503 });
  await snapshot(db, interrupted);
  const ledgerRows = await ledger.client.db('restaurant_feedback_erasure').collection('caseErasures').find({}).toArray();
  assert.equal(ledgerRows.length, 2);
  if (atlas && ledgerRows.some(marker => !marker.venueId?.equals?.(venueId))) throw Error('Unexpected Atlas fixtures.');
  for (const marker of ledgerRows) assert.deepEqual(Object.keys(marker).sort(), ['_id', 'caseId', 'resolvedAt', 'venueId']);
  assert(!await db.listCollections({ name: 'caseErasures' }).hasNext());
  assert(filtered(ledgerRows));

  const restoreCase = async (name, file, modified, keepSummary) => {
    const dbName = 'feedback_restore_' + name;
    const restoreDb = isolated.client.db(dbName);
    await restore(restoreDb, file);
    assert.equal((await restoreDb.collection('feedbackCases').findOne({ reference: b })).sensitive.contactEmail, privateEmail);
    const env = {
      FEEDBACK_RESTORE_SOCKET: isolated.socket, FEEDBACK_RESTORE_DB: dbName,
      FEEDBACK_RESTORE_LEDGER_URI: ledger.uri, FEEDBACK_RESTORE_LEDGER_SET: ledger.set,
      FEEDBACK_RESTORE_EXPECTED_MARKERS: '2',
    };
    const run = (args, vars = {}) => launch(process.execPath, ['scripts/feedback-restore-replay.mjs', ...args], { ...env, ...vars }, true).result;
    assert.equal((await run(['--apply'], { FEEDBACK_RESTORE_EXPECTED_MARKERS: '3' })).code, 1);
    assert.equal((await run(['--apply'], { FEEDBACK_RESTORE_LEDGER_SET: source.set })).code, 1);
    assert.equal((await run(['--apply'], { FEEDBACK_RESTORE_LEDGER_URI: isolated.uri })).code, 1);
    assert.equal((await run(['--apply'], { FEEDBACK_RESTORE_DB: 'restaurant_solution' })).code, 1);
    const dry = await run([]);
    assert.equal(dry.code, 0);
    assert.deepEqual(JSON.parse(dry.out), { mode: 'check', checked: 2, matched: 2, needsPurge: modified, changed: 0, releaseReady: false });
    assert.equal((await restoreDb.collection('feedbackCases').findOne({ reference: b })).sensitive.contactEmail, privateEmail);

    const applied = await run(['--apply']);
    assert.equal(applied.code, 0);
    assert.deepEqual(JSON.parse(applied.out), { mode: 'applied', checked: 2, matched: 2, needsPurge: modified, changed: modified, releaseReady: false });
    const repeated = await run(['--apply']);
    assert.equal(repeated.code, 0);
    assert.equal(JSON.parse(repeated.out).changed, 0);
    assert((await restoreDb.collection('feedbackCases').findOne({ reference: open })).state === 'new');
    for (const ref of [a, b]) {
      const doc = await restoreDb.collection('feedbackCases').findOne({ reference: ref });
      assert.equal(doc.state, 'resolved');
      assert.equal(doc.sensitive, undefined);
      assert.equal(doc.pendingClosure, undefined);
      assert(filtered(doc));
      assert.equal(doc.summary === reviewed, ref === a && keepSummary);
    }

    // Read the reconciled records through the same transaction-backed server
    // path after a synthetic cutover to a disposable replica, never a live app.
    const readback = source.client.db('feedback_readback_' + name);
    await copyReadback(restoreDb, readback);
    const inbox = await readFeedbackInbox(readback, identity, publicId, b);
    assert.equal(inbox.cases[0].state, 'resolved');
    assert(filtered(inbox));
    assert(!('contactEmail' in inbox.cases[0]));
    assert(!('orderReference' in inbox.cases[0]));
    await assert.rejects(readFeedbackInbox(readback, runner, publicId, b), { status: 403 });
    // Retrying the original submission does not recreate the report or guest link.
    assert.deepEqual(await submitFeedback(readback, token, aKey, body, now), { received: true, reference: a });
    assert.equal((await readback.collection('feedbackCases').findOne({ reference: a })).sensitive, undefined);
    const sent = [];
    const mail = {
      origin: 'https://fixture.invalid', from: 'noreply@example.invalid', send: async payload => {
        sent.push(payload);
        return { ok: true };
      },
    };
    const mailTime = new Date(now.getTime() + 1000);
    const caseJob = ref => async session => ({ resourceId: (await readback.collection('feedbackCases')
      .findOne({ reference: ref }, { session, projection: { _id: 1 } }))._id });
    assert.equal(await processFeedbackNotification(readback, mail, mailTime, caseJob(b)), true);
    assert.equal(sent.length, 0, 'a resolved restored case must not notify');
    assert.equal(await processFeedbackNotification(readback, mail, mailTime, caseJob(open)), true);
    assert.equal(sent.length, 1, 'the unrelated open test case must notify to the fake sender');
    assert(filtered(sent));
    assert(filtered(await readback.collection('jobs').find({}).toArray()));
    const audit = await readback.collection('auditEvents').find({}).toArray();
    assert(audit.some(event => event.action === 'feedback-case-assigned'));
    assert(filtered(audit));
  };

  stage = 'dry-run, replay, replay twice, and read pre-closure backup';
  await restoreCase('pre', pre, 2, false);
  stage = 'reconcile interrupted closure backup without replacing safe reviewed summary';
  await restoreCase('interrupted', interrupted, 1, true);
  assert.equal(await ledger.client.db('restaurant_feedback_erasure').collection('caseErasures').countDocuments(), 2);
  console.log('PASS: ' + (atlas ? 'hosted Atlas' : 'local') + ' independent synthetic ledger, two backup versions, guarded replay, closed role projection, notification/audit minimisation and idempotency.');
} catch (error) {
  console.error('FAIL: ' + stage + ' (' + (atlas ? atlasDrillFailure(error) : (error.code ?? error.status ?? error.name ?? 'unknown')) + ')' +
    (!atlas && error.code === 'ERR_ASSERTION' ? ': ' + error.message : ''));
  process.exitCode = 1;
} finally {
  if (atlas) delete process.env.FEEDBACK_ERASURE_LEDGER_URI;
  await Promise.allSettled(clients.map(client => client.close()));
  for (const proc of children) if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGTERM');
  for (const proc of children) {
    if (proc.exitCode === null && proc.signalCode === null) {
      await Promise.race([new Promise(resolve => proc.once('exit', resolve)), setTimeout(5000)]);
      if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
    }
  }
  await rm(root, { recursive: true, force: true });
}
// Production ledger writer keeps a cached client by design; stop this disposable process.
process.exit(process.exitCode ?? 0);
