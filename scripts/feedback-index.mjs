export async function ensureFeedbackIndexes(db) {
  await db.collection('venues').createIndex({ feedbackTokenDigest: 1 }, {
    unique: true, partialFilterExpression: { feedbackTokenDigest: { $type: 'string' } },
  });
  await db.collection('feedbackCases').createIndex({ venueId: 1, reference: 1 }, { unique: true });
  await db.collection('feedbackIntakeWindows').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
}
