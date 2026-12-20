import { notFound } from 'next/navigation';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { readVenueSetupChecklist } from '../../../../../../server/venue-settings.mjs';
import { requireIdentity } from '../../../../access';
import { SetupChecklist } from './setup-checklist';

export const dynamic = 'force-dynamic';

export default async function SetupChecklistPage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const identity = await requireIdentity();
  const data = await readVenueSetupChecklist(await staffDatabase(), identity, venue);
  if (!data) notFound();
  return <SetupChecklist venue={venue} data={data} />;
}
