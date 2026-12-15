import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../../access';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { listTableQr, TableQrError } from '../../../../../../server/table-qr.mjs';
import { FeedbackError, feedbackEnabled, readFeedbackQr } from '../../../../../../server/feedback.mjs';
import { VenueLabel } from '../venue-icon';
import { QrCardLibrary } from './qr-card-library';

export default async function QrCardLibraryPage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const identity = await requireIdentity();
  const db = await staffDatabase();
  try {
    // Use the existing active Super Admin authorization before loading either card type.
    const tables = await listTableQr(db, identity, venue);
    const feedback = feedbackEnabled() ? await readFeedbackQr(db, identity, venue) : undefined;
    return <>
      <h1><VenueLabel icon="cardLibrary">QR card library</VenueLabel></h1>
      <QrCardLibrary venue={venue} tables={tables} feedback={feedback} />
    </>;
  } catch (error) {
    if ((error instanceof TableQrError || error instanceof FeedbackError) && error.status === 403) notFound();
    throw error;
  }
}
