import { VenueLabel } from '../venue-icon';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../../access';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { FeedbackError, feedbackEnabled, readFeedbackQr } from '../../../../../../server/feedback.mjs';
import { FeedbackQrPanel } from './feedback-qr-panel';

export default async function FeedbackQrPage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  if (!feedbackEnabled()) notFound();
  const identity = await requireIdentity();
  const qr = await readFeedbackQr(await staffDatabase(), identity, venue).catch((error: unknown) => {
    if (error instanceof FeedbackError && error.status === 403) notFound();
    throw error;
  });
  return <>
    <Link href={`/staff/venues/${encodeURIComponent(venue)}/management`}>Back to management</Link>
    <h1><VenueLabel icon="feedbackQr">Feedback QR code</VenueLabel></h1>
    <p>{qr.name}</p>
    <p>This code is for feedback, not table orders. Use synthetic feedback in the test venue until the feedback inbox and email notifications are ready.</p>
    <FeedbackQrPanel venue={venue} venueName={qr.name} initialVersion={qr.version} />
  </>;
}
