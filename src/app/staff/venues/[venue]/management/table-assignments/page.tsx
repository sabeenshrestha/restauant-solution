import { VenueLabel } from '../venue-icon';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../../access';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { readRunnerAssignments, RunnerAssignmentError } from '../../../../../../server/runner-assignments.mjs';
import { RunnerAssignmentPanel } from '../../runner-assignment-panel';

export default async function TableAssignmentsPage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const identity = await requireIdentity();
  const initial = await readRunnerAssignments(await staffDatabase(), identity, venue).catch((error: unknown) => {
    if (error instanceof RunnerAssignmentError && error.status === 403) notFound();
    throw error;
  });
  if (!initial.canManage) notFound();
  return <>
    <Link href={`/staff/venues/${encodeURIComponent(venue)}/management`}>Back to management</Link>
    <h1><VenueLabel icon="assignments">Table assignments</VenueLabel></h1>
    <p>{initial.venueName}</p>
    <RunnerAssignmentPanel venue={venue} manage />
  </>;
}
