export async function migrateInvitationIndex(members) {
  // Build the replacement first so outstanding invitations stay unique throughout.
  await members.createIndex(
    { venueId: 1, inviteIssuer: 1, inviteEmail: 1, pending: 1 },
    { name: 'unique_pending_invitation', unique: true, partialFilterExpression: { pending: true, inviteEmail: { $type: 'string' } } },
  );
  const legacyName = 'venueId_1_inviteIssuer_1_inviteEmail_1';
  if (await members.indexExists(legacyName)) {
    try {
      await members.dropIndex(legacyName);
    } catch (error) {
      if (error.codeName !== 'IndexNotFound') throw error;
    }
  }
}
