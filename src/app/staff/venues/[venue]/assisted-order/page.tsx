import { notFound } from 'next/navigation';
import { assistedOrderingWorkspace, previewCheckoutConfig } from '../../../../../server/guest-checkout.mjs';
import { staffDatabase } from '../../../../../server/staff-db.mjs';
import { requireIdentity } from '../../../access';
import { AssistedOrder } from './assisted-order';

export const dynamic = 'force-dynamic';

export default async function AssistedOrderPage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const identity = await requireIdentity();
  if (previewCheckoutConfig()?.dispatchVenue !== venue) notFound();
  const workspace = await assistedOrderingWorkspace(await staffDatabase(), identity, venue);
  if (!workspace) notFound();
  return <AssistedOrder workspace={workspace} venueId={venue} />;
}
