import { notFound } from 'next/navigation';
import { staffDatabase } from '../../../server/staff-db.mjs';
import { readStaffProfile, staffProfileAccess, StaffProfileError } from '../../../server/staff-profile.mjs';
import { staffScope } from '../../../server/staff-scope.mjs';
import { requireIdentity } from '../access';
import { ProfileForm } from './profile-form';

export default async function StaffProfilePage() {
  const identity = await requireIdentity();
  const db = await staffDatabase();
  try { await staffProfileAccess(db, identity); }
  catch (error) {
    if (error instanceof StaffProfileError && error.status === 403) notFound();
    throw error;
  }
  const profile = await readStaffProfile(db, identity);
  if (!profile || !('name' in profile)) notFound();
  return <section className="staff-operation" aria-labelledby="staff-profile-heading">
    <h1 id="staff-profile-heading">My profile</h1>
    <p>Update your display name and photo. Your sign-in email and venue access don’t change.</p>
    <ProfileForm initial={profile} scope={staffScope(identity, 'self-profile')} />
  </section>;
}
