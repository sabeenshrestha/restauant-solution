import { MongoClient } from 'mongodb';
let connection;
export async function staffDatabase() {
  const { MONGODB_URI: uri, MONGODB_DATABASE: name } = process.env;
  if (!uri || !name) throw new Error('Staff database is not configured');
  if (!connection) {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
    connection = client.connect().catch(async (error) => {
      connection = undefined;
      await client.close();
      throw error;
    });
  }
  return (await connection).db(name);
}
