import { createHash } from 'node:crypto';

const indexes = new WeakMap();
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function ensureExpiryIndex(db, collection) {
  // staffDatabase() returns a fresh Db wrapper on each call. Cache only the
  // index setup by underlying client and database, not the admission state.
  const client = db.client ?? db;
  let databases = indexes.get(client);
  if (!databases) { databases = new Map(); indexes.set(client, databases); }
  const name = JSON.stringify([db.databaseName, collection]);
  let promise = databases.get(name);
  if (!promise) {
    promise = db.collection(collection).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    databases.set(name, promise);
  }
  try { await promise; }
  catch (error) { databases.delete(name); throw error; }
}

export async function consumeQuota(db, collection, dimension, scope, maximum, now, windowMs) {
  await ensureExpiryIndex(db, collection);
  const start = Math.floor(now.getTime() / windowMs) * windowMs;
  const _id = digest([dimension, scope, start]);
  const rows = db.collection(collection);
  const filter = { _id, count: { $lt: maximum } };
  const update = { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(start + 2 * windowMs) } };
  // The unique primary key makes the quota durable across workers. A racing
  // upsert or full bucket hits the same key; retry without upsert, never reset.
  try {
    const result = await rows.updateOne(filter, update, { upsert: true });
    return Boolean(result.matchedCount || result.upsertedCount);
  } catch (error) {
    if (error?.code !== 11000) throw error;
    return Boolean((await rows.updateOne(filter, update)).matchedCount);
  }
}
