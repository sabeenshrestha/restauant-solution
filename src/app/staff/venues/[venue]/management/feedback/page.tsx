import { VenueLabel } from '../venue-icon';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../../access';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { assertFeedbackInboxAccess, FeedbackInboxError } from '../../../../../../server/feedback-inbox.mjs';
import { FeedbackInboxPanel } from './feedback-inbox-panel';

export default async function FeedbackInboxPage({ params, searchParams }: {
  params: Promise<{ venue: string }>;
  searchParams: Promise<{ reference?: string | string[]; view?: string | string[] }>;
}) {
  const [{ venue }, query, identity] = await Promise.all([params, searchParams, requireIdentity()]);
  const name = await assertFeedbackInboxAccess(await staffDatabase(), identity, venue).catch((error: unknown) => {
    if (error instanceof FeedbackInboxError && error.status === 403) notFound();
    throw error;
  });
  const reference = typeof query.reference === 'string' ? query.reference : '';
  return <>
    <Link href={`/staff/venues/${encodeURIComponent(venue)}/management`}>Back to management</Link>
    <h1><VenueLabel icon="feedback">Feedback inbox</VenueLabel></h1>
    <p>{name}</p>
    <FeedbackInboxPanel key={reference || String(query.view)} venue={venue} initialReference={reference} initialAttention={!reference && query.view === 'attention'} />
  </>;
}
