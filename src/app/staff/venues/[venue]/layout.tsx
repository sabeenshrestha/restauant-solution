import { staffScope } from '../../../../server/staff-scope.mjs';
import type { ReactNode } from 'react';
import { requireIdentity } from '../../access';
import { StaffProvider } from '../../../../state/staff-provider';

export default async function VenueLayout({ children, params }: {
  children: ReactNode;
  params: Promise<{ venue: string }>;
}) {
  const [{ venue }, identity] = await Promise.all([params, requireIdentity()]);
  const scope = staffScope(identity, venue);
  return <StaffProvider key={scope} scope={scope}>{children}</StaffProvider>;
}
