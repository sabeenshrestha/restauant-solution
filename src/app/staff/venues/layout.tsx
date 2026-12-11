import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { staffRevisionCookie } from '../../../state/staff-session-revision';
import { StaffSessionWatch } from './session-watch';

export default async function VenuesLayout({ children }: { children: ReactNode }) {
  const revision = (await cookies()).get(staffRevisionCookie)?.value ?? null;
  return <><StaffSessionWatch revision={revision} />{children}</>;
}
