export async function ensureTableQrIndex(db) {
  await db.collection('diningTables').createIndex({ orderingTokenDigest: 1 }, {
    unique: true, partialFilterExpression: { orderingTokenDigest: { $type: 'string' } },
  });
}
