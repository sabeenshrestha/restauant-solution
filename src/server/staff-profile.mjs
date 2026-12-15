import { Binary } from 'mongodb';
import { availableVenues } from './staff-access.mjs';

export const profilePhotoMax = 128 * 1024;
export class StaffProfileError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const ownIdentity = identity => ({ identityIssuer: identity.issuer, identitySubject: identity.subject });

export async function staffProfileAccess(db, identity) {
  const venues = await availableVenues(db, identity);
  if (!venues.length) throw new StaffProfileError(403, 'No active staff access.');
  return venues;
}

function profileView(row) {
  return {
    name: row?.profile?.name || row?.displayName || '',
    hasPhoto: row?.profile?.photo instanceof Binary,
    version: row?.profile?.version ?? 0,
  };
}

export async function readStaffProfile(db, identity, withPhoto = false) {
  const row = await db.collection('staffIdentities').findOne(ownIdentity(identity), { projection: withPhoto
    ? { 'profile.photo': 1 } : { displayName: 1, profile: 1 } });
  return withPhoto ? row?.profile?.photo : profileView(row);
}

export function validateProfileUpdate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !['name', 'photo', 'version'].includes(key)) ||
      !Number.isSafeInteger(value.version) || value.version < 0 || value.version >= Number.MAX_SAFE_INTEGER ||
      typeof value.name !== 'string' || /[\p{Cc}\p{Cf}]/u.test(value.name))
    throw new StaffProfileError(400, 'Enter a valid display name and profile version.');
  const name = value.name.trim().replace(/\s+/gu, ' ');
  if (!name || name.length > 80) throw new StaffProfileError(400, 'Use a display name between 1 and 80 characters.');
  if (value.photo === null || value.photo === undefined) return { name, version: value.version, photo: value.photo };
  const prefix = 'data:image/jpeg;base64,';
  if (typeof value.photo !== 'string' || !value.photo.startsWith(prefix) || value.photo.length > prefix.length + Math.ceil(profilePhotoMax / 3) * 4)
    throw new StaffProfileError(400, 'Choose a valid JPEG profile photo up to 128 KB after resizing.');
  const encoded = value.photo.slice(prefix.length);
  const photo = Buffer.from(encoded, 'base64');
  const checked = photo.toString('base64') === encoded && photo.length >= 20 && photo.length <= profilePhotoMax ? smallJpeg(photo) : null;
  if (!checked)
    throw new StaffProfileError(400, 'The photo could not be verified. Try a different image.');
  return { name, version: value.version, photo: checked };
}

// Accept the bounded baseline JPEG subset; strip comments and application metadata.
// Reject progressive/multi-scan images and trailing bytes.
function smallJpeg(b) {
  if (b.readUInt16BE(0) !== 0xffd8 || b.readUInt16BE(b.length - 2) !== 0xffd9) return false;
  let sizeSeen = false;
  const parts = [b.subarray(0, 2)];
  for (let i = 2; i + 4 < b.length;) {
    if (b[i] !== 0xff) return false;
    const type = b[i + 1];
    const length = b.readUInt16BE(i + 2);
    const end = i + 2 + length;
    if (length < 2 || end >= b.length - 1) return false;
    if (type === 0xc0) {
      if (sizeSeen || length < 8 || b[i + 4] !== 8) return false;
      const h = b.readUInt16BE(i + 5), w = b.readUInt16BE(i + 7);
      if (!h || !w || h > 256 || w > 256) return false;
      sizeSeen = true;
    } else if (type === 0xda) {
      if (!sizeSeen || length < 6) return false;
      for (let j = end; j < b.length - 2; j++) {
        if (b[j] === 0xff && ![0, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7].includes(b[++j])) return false;
      }
      return Buffer.concat([...parts, b.subarray(i)]);
    } else if (!(type >= 0xe0 && type <= 0xef) && type !== 0xfe && ![0xdb, 0xc4, 0xdd].includes(type)) return false;
    if (!(type >= 0xe0 && type <= 0xef) && type !== 0xfe) parts.push(b.subarray(i, end));
    i = end;
  }
  return false;
}

export async function saveStaffProfile(db, identity, input) {
  const data = validateProfileUpdate(input);
  await staffProfileAccess(db, identity);
  const set = { 'profile.name': data.name, 'profile.version': data.version + 1 };
  if (data.photo) set['profile.photo'] = new Binary(data.photo);
  const match = data.version === 0 ? { $or: [{ 'profile.version': 0 }, { 'profile.version': { $exists: false } }] }
    : { 'profile.version': data.version };
  const row = await db.collection('staffIdentities').findOneAndUpdate({ ...ownIdentity(identity), ...match }, {
    $set: set, ...(data.photo === null && { $unset: { 'profile.photo': '' } }),
  }, { returnDocument: 'after', projection: { profile: 1 } });
  if (!row) throw new StaffProfileError(409, 'Your profile changed in another tab. Reload it before saving.');
  return profileView(row);
}
