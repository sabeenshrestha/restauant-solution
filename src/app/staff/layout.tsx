import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { RestaurantBrand } from '../restaurant-brand';
import { staffDatabase } from '../../server/staff-db.mjs';
import { readIdentity, sessionCookie, settings } from '../../server/staff-session.mjs';
import { availableVenues } from '../../server/staff-access.mjs';
import { readStaffProfile } from '../../server/staff-profile.mjs';
import { staffRevisionCookie } from '../../state/staff-session-revision';
import { signOut } from './actions';
import { StaffHeader } from './staff-header';
import { StaffSessionWatch } from './venues/session-watch';
import { OfflineRetentionWatch } from './offline-retention-watch';
import './staff.css';
import './staff-header.css';

export default async function StaffLayout({ children }: { children: ReactNode }) {
  const jar = await cookies();
  const cookie = jar.get(sessionCookie)?.value;
  const workspace = <main className="staff-shell"><div className="staff-card">{children}</div></main>;
  if (cookie) {
    try {
      const identity = await readIdentity(settings(), cookie);
      if (identity) {
        const db = await staffDatabase();
        const venues = await availableVenues(db, identity);
        const profile = venues.length ? await readStaffProfile(db, identity) : undefined;
        if (profile && 'name' in profile) return <StaffHeader profile={profile} venues={venues} signOutAction={signOut}>
          <StaffSessionWatch revision={jar.get(staffRevisionCookie)?.value ?? null} /><OfflineRetentionWatch />{workspace}
        </StaffHeader>;
      }
    } catch { /* Preserve sign-in and existing workspace error handling. */ }
  }
  return <main className="staff-shell"><OfflineRetentionWatch /><div className="staff-card"><RestaurantBrand context="Staff workspace" />{children}</div></main>;
}
