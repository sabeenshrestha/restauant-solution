import { MongoClient } from 'mongodb';
import { ensureFeedbackIndexes } from './feedback-index.mjs';

const { MONGODB_URI: uri, MONGODB_DATABASE: database } = process.env;
if (!uri || !database) throw new Error('Configure MONGODB_URI and MONGODB_DATABASE.');
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
try {
  await client.connect();
  await ensureFeedbackIndexes(client.db(database));
  console.log('Feedback indexes are ready.');
} finally {
  await client.close();
}
