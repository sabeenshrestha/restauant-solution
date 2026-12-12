import { MongoClient } from 'mongodb';
import { ensureTableQrIndex } from './table-qr-index.mjs';

const { MONGODB_URI: uri, MONGODB_DATABASE: name } = process.env;
if (!uri || !name) throw new Error('Set the MongoDB connection and database before creating the table QR index.');
const client = new MongoClient(uri);
try {
  await ensureTableQrIndex(client.db(name));
  console.log('Table ordering QR digest index is ready.');
} finally {
  await client.close();
}
