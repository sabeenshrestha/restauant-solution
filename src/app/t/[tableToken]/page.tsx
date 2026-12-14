import { createHash } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { staffDatabase } from '../../../server/staff-db.mjs';
import { isTableQrToken } from '../../../server/table-qr.mjs';
import { readGuestMenu } from '../../../server/menu.mjs';
import { GuestCart } from './guest-cart';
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
  let result: Awaited<ReturnType<typeof readGuestMenu>>;
  try {
    result = await readGuestMenu(await staffDatabase(), tableToken);
  } catch {
    return <main className="table-entry"><h1>Table lookup temporarily unavailable</h1>
      <p>Try opening this link again, or ask a staff member for help.</p></main>;
  }
  if (!result) notFound();
  const { table, menu } = result;
  const cartScope = createHash('sha256').update(`guest-cart-v1:${tableToken}`).digest('hex');
  return (
    <main className="table-entry">
      <p>{table.venueName}</p>
      <h1>{table.tableLabel}</h1>
      <p>{table.floorName}</p>
      <GuestCart key={cartScope} scope={cartScope} menu={menu} table={table} />
    </main>
  );
}
