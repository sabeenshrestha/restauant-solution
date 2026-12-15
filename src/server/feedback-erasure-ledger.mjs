import { MongoClient } from 'mongodb';

// Release owners must provision and verify a deployment outside the application's
// backup/restore boundary. The app must never fall back to its own database.
let ledger;
export function feedbackClosureConfigured(env = process.env) {
  return typeof env.FEEDBACK_ERASURE_LEDGER_URI === 'string' &&
    /^mongodb(?:\+srv)?:\/\//.test(env.FEEDBACK_ERASURE_LEDGER_URI) && env.FEEDBACK_ERASURE_LEDGER_VERIFIED === 'true';
}

export async function writeFeedbackErasure(app, marker) {
  if (!feedbackClosureConfigured()) throw Error('Erasure ledger is not configured.');
  ledger ??= new MongoClient(process.env.FEEDBACK_ERASURE_LEDGER_URI, { serverSelectionTimeoutMS: 3500 });
  const [appStatus, ledgerStatus] = await Promise.all([
    app.client.db('admin').command({ hello: 1 }), ledger.db('admin').command({ hello: 1 }),
  ]);
  if (!appStatus.setName || !ledgerStatus.setName || appStatus.setName === ledgerStatus.setName)
    throw Error('Erasure ledger must be on a different replica set.');
  const { venueId, caseId, resolvedAt } = marker;
  const _id = `${venueId.toHexString()}:${caseId.toHexString()}`;
  await ledger.db('restaurant_feedback_erasure').collection('caseErasures').updateOne(
    { _id }, { $setOnInsert: { venueId, caseId, resolvedAt } },
    { upsert: true, writeConcern: { w: 'majority', wtimeoutMS: 4000 } },
  );
}
