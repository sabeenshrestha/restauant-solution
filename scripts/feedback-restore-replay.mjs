import { lstat, realpath } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MongoClient, ObjectId } from 'mongodb';

const ledgerDb = 'restaurant_feedback_erasure';
const ledgerCollection = 'caseErasures';
const restoreDbPattern = /^feedback_restore_[a-z0-9_]{1,38}$/;
const stale = { $or: [
  { state: { $ne: 'resolved' } }, { sensitive: { $exists: true } }, { pendingClosure: { $exists: true } },
] };
const privateFields = { $or: [
  { sensitive: { $exists: true } }, { pendingClosure: { $exists: true } },
] };
const fallback = 'This feedback was resolved. The original details were removed during restore reconciliation.';

class RestoreError extends Error {}
const check = (value, message) => { if (!value) throw new RestoreError(message); };

export function restoreOptions(args, env) {
  check(args.length <= 1 && (!args.length || args[0] === '--apply'), 'Run with no arguments to check, or with --apply to reconcile.');
  const {
    FEEDBACK_RESTORE_SOCKET: socket,
    FEEDBACK_RESTORE_DB: database,
    FEEDBACK_RESTORE_LEDGER_URI: uri,
    FEEDBACK_RESTORE_LEDGER_SET: setName,
    FEEDBACK_RESTORE_EXPECTED_MARKERS: expected,
  } = env;
  check(typeof socket === 'string' && isAbsolute(socket) && socket.endsWith('.sock'), 'Supply the isolated restore server’s Unix socket.');
  check(typeof database === 'string' && restoreDbPattern.test(database), 'Use a dedicated feedback_restore_ database.');
  check(typeof uri === 'string' && /^mongodb(?:\+srv)?:\/\//.test(uri), 'Supply the independent ledger’s read-only connection.');
  check(typeof setName === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(setName), 'Supply the verified independent ledger replica-set name.');
  check(typeof expected === 'string' && /^[1-9]\d{0,14}$/.test(expected), 'Supply the positive marker count from the frozen authoritative ledger.');
  return { apply: args[0] === '--apply', socket, database, uri, setName, expected: Number(expected) };
}

async function privateSocket(path) {
  // No TCP target, no remote target, no socket symlink, no other-account access.
  const uid = process.getuid?.();
  check(Number.isInteger(uid), 'Run reconciliation on an isolated Unix host.');
  const socket = await lstat(path), dir = await lstat(dirname(path));
  check(socket.isSocket() && dir.isDirectory() && socket.uid === uid && dir.uid === uid &&
    (socket.mode & 0o077) === 0 && (dir.mode & 0o077) === 0, 'Use an owner-only socket and socket directory.');
  return realpath(path);
}

function markerMatch(marker) {
  check(marker.venueId instanceof ObjectId && marker.caseId instanceof ObjectId &&
    marker.resolvedAt instanceof Date && Number.isFinite(marker.resolvedAt.getTime()) &&
    marker._id === marker.venueId.toHexString() + ':' + marker.caseId.toHexString(),
  'The ledger contains a malformed marker; keep the restore offline.');
  return { _id: marker.caseId, venueId: marker.venueId };
}

async function replay(db, markers, expected, apply) {
  const cases = db.collection('feedbackCases');
  const session = markers.client.startSession({ snapshot: true });
  try {
    // The scans use one snapshot. Release owners must also stop closures and
    // freeze the source ledger until the restored environment is ready.
    const read = filter => markers.collection.find(filter, {
      session, batchSize: 200, projection: { venueId: 1, caseId: 1, resolvedAt: 1 },
    }).sort({ _id: 1 });
    let seen = 0, matched = 0, needsPurge = 0, changed = 0;
    for await (const marker of read({})) {
      const identity = markerMatch(marker);
      seen++;
      if (await cases.findOne(identity, { projection: { _id: 1 } })) matched++;
      if (await cases.findOne({ ...identity, ...stale }, { projection: { _id: 1 } })) needsPurge++;
    }
    check(seen === expected && matched > 0, 'Marker inventory or restore identity did not match; keep the restore offline.');

    // A restored closing row must have a marker. Unmarked closing rows may
    // indicate an interrupted write; a privacy owner must resolve that before release.
    for await (const row of cases.find({ state: 'closing' }, { projection: { _id: 1, venueId: 1 } })) {
      check(row._id instanceof ObjectId && row.venueId instanceof ObjectId, 'A closing case has invalid identity.');
      const id = row.venueId.toHexString() + ':' + row._id.toHexString();
      check(await markers.collection.findOne({ _id: id }, { session, projection: { _id: 1 } }),
        'A closing case has no durable marker; keep the restore offline.');
    }
    if (!apply) return { checked: seen, matched, needsPurge, changed, releaseReady: false };

    for await (const marker of read({})) {
      const identity = markerMatch(marker);
      const result = await cases.updateOne({ ...identity, ...stale }, {
        $set: { state: 'resolved', resolvedAt: marker.resolvedAt, summary: fallback },
        $unset: { sensitive: '', pendingClosure: '', resolvedBy: '' },
        $inc: { caseVersion: 1 },
      }, { writeConcern: { w: 1, j: true } });
      changed += result.modifiedCount;
    }
    check(changed === needsPurge, 'The restore changed during replay; keep it offline and reconcile again.');
    for await (const marker of read({})) {
      check(!await cases.findOne({ ...markerMatch(marker), ...stale }, { projection: { _id: 1 } }),
        'Replay verification found a stale marked case; keep the restore offline.');
    }
    check(!await cases.findOne({ state: 'resolved', ...privateFields }, { projection: { _id: 1 } }),
      'A resolved case still has private fields; keep the restore offline.');
    return { checked: seen, matched, needsPurge, changed, releaseReady: false };
  } finally {
    await session.endSession();
  }
}

export async function reconcileFeedbackRestore(options) {
  check(restoreDbPattern.test(options.database), 'Use a dedicated feedback_restore_ database.');
  const socket = await privateSocket(options.socket);
  const restored = new MongoClient('mongodb://' + encodeURIComponent(socket) + '/?directConnection=true', { serverSelectionTimeoutMS: 3000 });
  const ledger = new MongoClient(options.uri, { serverSelectionTimeoutMS: 3500, readPreference: 'primary', readConcern: { level: 'majority' } });
  try {
    const admin = restored.db('admin');
    const [{ parsed }, target] = await Promise.all([admin.command({ getCmdLineOpts: 1 }), admin.command({ hello: 1 })]);
    const bind = parsed?.net?.bindIp;
    check(typeof bind === 'string' && isAbsolute(bind) && !bind.includes(',') &&
      parsed?.net?.bindIpAll !== true && !parsed?.sharding?.clusterRole &&
      !target.setName && target.msg !== 'isdbgrid' && target.isWritablePrimary === true &&
      await realpath(bind) === socket, 'Restore must be a standalone mongod bound only to its private Unix socket.');
    const db = restored.db(options.database);
    check(await db.listCollections({ name: 'feedbackCases' }, { nameOnly: true }).hasNext(),
      'Restore the backup into the dedicated database before reconciling.');
    const status = await ledger.db('admin').command({ hello: 1 });
    check(status.setName === options.setName && status.isWritablePrimary === true && status.msg !== 'isdbgrid',
      'The configured ledger is not the expected independent replica-set primary.');
    const collection = ledger.db(ledgerDb).collection(ledgerCollection);
    return await replay(db, { client: ledger, collection }, options.expected, options.apply);
  } finally {
    await Promise.allSettled([restored.close(), ledger.close()]);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const options = restoreOptions(process.argv.slice(2), process.env);
    const result = await reconcileFeedbackRestore(options);
    console.log(JSON.stringify({ mode: options.apply ? 'applied' : 'check', ...result }));
  } catch (error) {
    // Driver exceptions may contain addresses or payloads. Print fixed messages only.
    console.error(error instanceof RestoreError ? error.message : 'Restore reconciliation could not be verified; keep the restore offline.');
    process.exitCode = 1;
  }
}
