import { backfillSupersededInvitations } from '../src/server/staff-directory.mjs';
import { MongoClient } from 'mongodb';
import { migrateInvitationIndex } from './invitation-index.mjs';

if (!process.env.MONGODB_URI || !process.env.MONGODB_DATABASE) {
  throw new Error(
    'Set MONGODB_URI and MONGODB_DATABASE before creating staff access indexes.',
  );
}
const client = new MongoClient(process.env.MONGODB_URI);
try {
  const db = client.db(process.env.MONGODB_DATABASE);
  await db.collection('staffSessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await db
    .collection('staffIdentities')
    .createIndex({ identityIssuer: 1, identitySubject: 1 }, { unique: true });
  await db
    .collection('memberships')
    .createIndex({ venueId: 1, staffId: 1 }, { unique: true });
  await db.collection('memberships').createIndex({ staffId: 1, active: 1 });
  await migrateInvitationIndex(db.collection('memberships'));
  await db.collection('memberships').createIndex({ inviteIssuer: 1, inviteEmail: 1, pending: 1 });
  await db.collection('venues').createIndex(
    { publicId: 1 },
    {
      unique: true,
      partialFilterExpression: { publicId: { $type: 'string' } },
    },
  );
  await backfillSupersededInvitations(db);
} finally {
  await client.close();
}
