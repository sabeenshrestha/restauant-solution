import { MongoClient } from 'mongodb';

const { MONGODB_URI: uri, MONGODB_DATABASE: name } = process.env;
if (!uri || !name) throw new Error('Set the MongoDB connection and database before creating floor request indexes.');
const client = new MongoClient(uri);
try {
  await client.db(name).collection('serviceRequests').createIndexes([
    { key: { venueId: 1, kind: 1, state: 1, createdAt: 1, _id: 1 }, name: 'floor_request_queue' },
    { key: { venueId: 1, tableId: 1, state: 1, completedAt: 1 }, name: 'floor_request_table_status' },
    { key: { completedAt: 1 }, expireAfterSeconds: 604800, name: 'floor_request_completed_retention' },
  ]);
  console.log('Floor request indexes are ready.');
} finally {
  await client.close();
}
