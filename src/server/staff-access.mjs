// The caller supplies issuer and subject from its verified server-side session.
const workspaces = new Map([
  ['cook', 'kitchen'],
  ['runner', 'runner'],
  ['manager', 'management'],
  ['super_admin', 'management'],
]);

// venueId is the resolved internal venue ObjectId, never a request query object.
export async function staffVenueAccess(db, identity, venueId) {
  if (venueId?._bsontype !== 'ObjectId') return null;
  if (![identity?.issuer, identity?.subject].every(
    value => typeof value === 'string' && value.trim().length > 0
  )) return null;

  const staff = await db.collection('staffIdentities').findOne({
    identityIssuer: identity.issuer,
    identitySubject: identity.subject,
  }, { projection: { _id: 1 } });
  if (!staff) return null;

  const membership = await db.collection('memberships').findOne({
    staffId: staff._id, venueId, active: true,
  }, { projection: { role: 1 } });
  const workspace = workspaces.get(membership?.role);
  if (!workspace) return null;

  const managesVenue = membership.role === 'manager' || membership.role === 'super_admin';
  return {
    staffId: staff._id, venueId, role: membership.role, workspace,
    canIssueRefund: managesVenue,
    canViewFeedbackContact: managesVenue,
  };
}
