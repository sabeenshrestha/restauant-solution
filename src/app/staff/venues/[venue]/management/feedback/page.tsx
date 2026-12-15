import { VenueLabel } from '../venue-icon';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../../access';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { assertFeedbackInboxAccess, FeedbackInboxError } from '../../../../../../server/feedback-inbox.mjs';
import { FeedbackInboxPanel } from './feedback-inbox-panel';

export default async function FeedbackInboxPage({ params, searchParams }: {
  params: Promise<{ venue: string }>;
  searchParams: Promise<{ reference?: string | string[] }>;
}) {
  const [{ venue }, query, identity] = await Promise.all([params, searchParams, requireIdentity()]);
  const name = await assertFeedbackInboxAccess(await staffDatabase(), identity, venue).catch((error: unknown) => {
    if (error instanceof FeedbackInboxError && error.status === 403) notFound();
    throw error;
  });
  return <>
    <Link href={`/staff/venues/${encodeURIComponent(venue)}/management`}>Back to management</Link>
    <h1><VenueLabel icon="feedback">Feedback inbox</VenueLabel></h1>
    <p>{name}</p>
    <FeedbackInboxPanel venue={venue} initialReference={typeof query.reference === 'string' ? query.reference : ''} />
  </>;
}
