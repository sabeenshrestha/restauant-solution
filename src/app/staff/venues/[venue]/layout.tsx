import { cookies } from 'next/headers';
import { staffRevisionCookie } from '../../../../state/staff-session-revision';
import { staffScope } from '../../../../server/staff-scope.mjs';
import type { ReactNode } from 'react';
import { requireIdentity } from '../../access';
import { StaffProvider } from '../../../../state/staff-provider';

export default async function VenueLayout({ children, params }: {
  children: ReactNode;
  params: Promise<{ venue: string }>;
}) {
  const [{ venue }, identity, jar] = await Promise.all([params, requireIdentity(), cookies()]);
  const scope = staffScope(identity, venue);
  return <StaffProvider key={scope} scope={scope} revision={jar.get(staffRevisionCookie)?.value ?? null}>{children}</StaffProvider>;
}
