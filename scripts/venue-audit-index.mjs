export function ensureVenueAuditIndex(db) {
  return db.collection('auditEvents').createIndex({ venueId: 1, at: -1, _id: -1 });
}
