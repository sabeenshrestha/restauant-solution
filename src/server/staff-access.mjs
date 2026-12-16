// The caller supplies issuer and subject from its verified server-side session.
const workspaces = new Map([
  ['cook', 'kitchen'],
  ['runner', 'runner'],
  ['manager', 'management'],
  ['super_admin', 'management'],
]);

// Venues created before the active flag was introduced remain available.
export const activeVenue = Object.freeze({ $ne: false });

// venueId is the resolved internal venue ObjectId, never a request query object.
export async function staffVenueAccess(db, identity, venueId, session = undefined) {
  if (venueId?._bsontype !== 'ObjectId') return null;
  if (![identity?.issuer, identity?.subject].every(
    value => typeof value === 'string' && value.trim().length > 0
  )) return null;

  const staff = await db.collection('staffIdentities').findOne({
    identityIssuer: identity.issuer,
    identitySubject: identity.subject,
  }, { projection: { _id: 1 }, session });
  if (!staff) return null;

  const membership = await db.collection('memberships').findOne({
    staffId: staff._id, venueId, active: true,
  }, { projection: { role: 1 }, session });
  const workspace = workspaces.get(membership?.role);
  if (!workspace) return null;
  const venue = await db.collection('venues').findOne({ _id: venueId, active: activeVenue },
    { projection: { _id: 1 }, session });
  if (!venue) return null;

  const managesVenue = membership.role === 'manager' || membership.role === 'super_admin';
  return {
    staffId: staff._id, venueId, role: membership.role, workspace,
    canIssueRefund: managesVenue,
    canViewFeedbackContact: managesVenue,
  };
}

// Only public venue identifiers cross the server/UI boundary.
export async function availableVenues(db, identity) {
  const staff = await db.collection('staffIdentities').findOne({
    identityIssuer: identity.issuer, identitySubject: identity.subject,
  }, { projection: { _id: 1 } });
  if (!staff) return [];
  const memberships = await db.collection('memberships').find({
    staffId: staff._id, active: true, role: { $in: [...workspaces.keys()] },
  }, { projection: { venueId: 1, role: 1 } }).toArray();
  if (!memberships.length) return [];
  const venues = await db.collection('venues').find({ _id: { $in: memberships.map(m => m.venueId) }, active: activeVenue },
    { projection: { publicId: 1, name: 1 } }).sort({ name: 1, publicId: 1 }).toArray();
  const roles = new Map(memberships.map(m => [String(m.venueId), m.role]));
  return venues.filter(v => typeof v.publicId === 'string' && v.publicId.length > 0)
    .map(v => ({ id: v.publicId, name: v.name, workspace: workspaces.get(roles.get(String(v._id))) }));
}

export async function workspaceVenue(db, identity, publicId, workspace) {
  const venue = await db.collection('venues').findOne({ publicId }, { projection: { name: 1, timeZone: 1 } });
  if (!venue) return null;
  const grant = await staffVenueAccess(db, identity, venue._id);
  return grant?.workspace === workspace ? { name: venue.name, role: grant.role, timeZone: venue.timeZone } : null;
}
