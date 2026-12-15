import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../access';
import { staffDatabase } from '../../../../../server/staff-db.mjs';
import { workspaceVenue } from '../../../../../server/staff-access.mjs';
import { feedbackEnabled } from '../../../../../server/feedback.mjs';
import { ManagementFrame } from './venue-navigation';

export default async function ManagementLayout({ children, params }: {
  children: ReactNode;
  params: Promise<{ venue: string }>;
}) {
  const { venue } = await params;
  const grant = await workspaceVenue(await staffDatabase(), await requireIdentity(), venue, 'management');
  if (!grant) notFound();
  return <ManagementFrame venue={venue} venueName={grant.name} feedbackQr={feedbackEnabled()}
    roleLabel={grant.role === 'super_admin' ? 'Super Admin' : 'Manager'}>
    {children}
  </ManagementFrame>;
}
