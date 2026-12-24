import { createHash } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { staffDatabase } from '../../../server/staff-db.mjs';
import { isTableQrToken } from '../../../server/table-qr.mjs';
import { readGuestMenu } from '../../../server/menu.mjs';
import { previewCheckoutConfig, requiresKitchenDispatch } from '../../../server/guest-checkout.mjs';
import { GuestCart } from './guest-cart';
import '../table-entry.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Your table',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function TableEntry({ params, searchParams }: {
  params: Promise<{ tableToken: string }>; searchParams?: Promise<{ round?: string }>;
}) {
  const { tableToken } = await params;
  if (!isTableQrToken(tableToken)) notFound();
  let result: Awaited<ReturnType<typeof readGuestMenu>>;
  try {
    result = await readGuestMenu(await staffDatabase(), tableToken, new Date(), true);
  } catch {
    return <main className="table-entry"><h1>Table lookup temporarily unavailable</h1>
      <p>Try opening this link again, or ask a staff member for help.</p></main>;
  }
  if (!result) notFound();
  const { table, menu, nextService, ordering = 'hours_unavailable' } = result;
  const round = (await searchParams)?.round;
  const roundScope = typeof round === 'string' && /^[a-f0-9]{32}$/.test(round) ? `:${round}` : '';
  const scope = createHash('sha256').update(`guest-cart-v1:${tableToken}${roundScope}`).digest('hex');
  const root = `/api/v1/tables/${encodeURIComponent(tableToken)}`;
  const checkout = previewCheckoutConfig();
  const dispatchPreview = checkout?.dispatchVenue === table.venueId;
  const canPay = checkout && (dispatchPreview || !requiresKitchenDispatch(table.venueId));
  return <main className="table-entry">
    <GuestCart key={scope} scope={scope} menu={menu} table={table} ordering={ordering} nextService={nextService} statusUrl={`${root}/menu?view=status`} reviewUrl={`${root}/cart-review`} helpUrl={`${root}/requests`} checkoutUrl={canPay ? `${root}/checkout` : undefined} dispatchPreview={dispatchPreview} />
  </main>;
}
