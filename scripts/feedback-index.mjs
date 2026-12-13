export async function ensureFeedbackIndexes(db) {
  await db.collection('venues').createIndex({ feedbackTokenDigest: 1 }, {
    unique: true, partialFilterExpression: { feedbackTokenDigest: { $type: 'string' } },
  });
  await db.collection('feedbackCases').createIndex({ venueId: 1, reference: 1 }, { unique: true });
  await db.collection('feedbackCases').createIndex({ venueId: 1, receivedAt: -1, reference: -1 });
  await db.collection('feedbackCases').createIndex({ venueId: 1, emailState: 1, receivedAt: -1, reference: -1 });
  await db.collection('jobs').createIndex({ kind: 1, state: 1, dueAt: 1 });
  await db.collection('jobs').createIndex({ kind: 1, state: 1, leaseUntil: 1 });
  await db.collection('feedbackIntakeWindows').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
}
