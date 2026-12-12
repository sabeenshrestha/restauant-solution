import { MongoClient } from 'mongodb';

const uri = process.env.STAFF_TEST_MONGO_URI;
if (!uri) {
  console.error('Coverage requires STAFF_TEST_MONGO_URI for a disposable local MongoDB replica set. See DOC/SYSTEM_DESIGN.md.');
  process.exit(1);
}

// Never run the regression suite against a hosted database.
const url = URL.parse(uri);
if (!url || url.protocol !== 'mongodb:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !url.port || url.username || url.password || !['', '/'].includes(url.pathname) ||
    url.searchParams.get('directConnection') !== 'true') {
  console.error('Use an isolated loopback MongoDB replica set with an explicit port and directConnection=true.');
  process.exit(1);
}
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 3000 });
try {
  const status = await client.db('admin').command({ hello: 1 });
  if (!status.setName || !status.isWritablePrimary) throw Error('Not a writable replica-set primary');
} catch {
  console.error('Start a disposable local MongoDB replica set and wait for a writable primary before running coverage.');
  process.exitCode = 1;
} finally {
  await client.close();
}
