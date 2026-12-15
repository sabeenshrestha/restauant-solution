import { VenueLabel } from '../venue-icon';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../../access';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { listTableQr, TableQrError } from '../../../../../../server/table-qr.mjs';
import TableQrPanel from './table-qr-panel';

export default async function TableQrPage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const identity = await requireIdentity();
  const tables = await listTableQr(await staffDatabase(), identity, venue).catch((error: unknown) => {
    if (error instanceof TableQrError && error.status === 403) notFound();
    throw error;
  });
  return <>
    <Link href={`/staff/venues/${encodeURIComponent(venue)}/management`}>Back to management</Link>
    <h1><VenueLabel icon="qr">Table ordering QR codes</VenueLabel></h1>
    <TableQrPanel venue={venue} tables={tables} />
  </>;
}
