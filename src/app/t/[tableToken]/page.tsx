import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { staffDatabase } from '../../../server/staff-db.mjs';
import { isTableQrToken, resolveTableQr } from '../../../server/table-qr.mjs';
import '../table-entry.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Your table',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function TableEntry({ params }: { params: Promise<{ tableToken: string }> }) {
  const { tableToken } = await params;
  if (!isTableQrToken(tableToken)) notFound();
  let table: Awaited<ReturnType<typeof resolveTableQr>>;
  try {
    table = await resolveTableQr(await staffDatabase(), tableToken);
  } catch {
    return <main className="table-entry"><h1>Table lookup temporarily unavailable</h1>
      <p>Try opening this link again, or ask a staff member for help.</p></main>;
  }
  if (!table) notFound();
  return (
    <main className="table-entry">
      <p>{table.venueName}</p>
      <h1>{table.tableLabel}</h1>
      <p>{table.floorName}</p>
      <p>Menu browsing isn’t available yet. Please ask a staff member to order.</p>
    </main>
  );
}
