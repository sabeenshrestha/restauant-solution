import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { staffDatabase } from '../../../server/staff-db.mjs';
import { isTableQrToken } from '../../../server/table-qr.mjs';
import { readGuestMenu } from '../../../server/menu.mjs';
import { RestaurantBrand } from '../../restaurant-brand';
import { MenuDisplay } from '../../menu-display';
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
  return (
    <main className="table-entry">
      <RestaurantBrand context="Table menu" />
      <header className="rs-guest-card">
        <p className="rs-eyebrow">{table.venueName}</p>
        <h1>{table.tableLabel}</h1>
        <p>{table.floorName}</p>
      </header>
      <MenuDisplay menu={menu} />
    </main>
  );
}
