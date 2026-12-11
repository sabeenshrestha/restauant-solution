import { MongoClient } from 'mongodb';

const [subject, rawName] = process.argv.slice(2);
const displayName = rawName?.trim();
const { STAFF_ISSUER: identityIssuer, MONGODB_URI, MONGODB_DATABASE } = process.env;
if (!subject?.trim() || !displayName || !identityIssuer || !MONGODB_URI || !MONGODB_DATABASE) {
  throw new Error('Configure staff issuer and database, then provide a verified subject and a staff display name.');
}

const client = new MongoClient(MONGODB_URI);
try {
  const identity = await client.db(MONGODB_DATABASE).collection('staffIdentities').findOneAndUpdate(
    { identityIssuer, identitySubject: subject }, { $set: { displayName } }, { upsert: true, returnDocument: 'after' },
  );
  console.log('Staff identity ID for membership provisioning:', identity._id.toHexString());
} finally {
  await client.close();
}
