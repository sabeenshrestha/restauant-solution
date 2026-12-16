import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../access';
import { staffDatabase } from '../../../../../server/staff-db.mjs';
import { availableVenues } from '../../../../../server/staff-access.mjs';
import ShiftControl from './shift-control';

export default async function ShiftPage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const venues = await availableVenues(await staffDatabase(), await requireIdentity());
  const current = venues.find((row: { id: string; name: string }) => row.id === venue);
  if (!current) notFound();
  return <section className="staff-operation">
    <h1>My shift</h1>
    <h2>{current.name}</h2>
    <ShiftControl venue={venue} />
  </section>;
}
