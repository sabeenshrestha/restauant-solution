import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { receiptCookieName } from '../../../../server/guest-sandbox-receipt.mjs';
import { notFound } from 'next/navigation';
import { assistedCheckoutChannel, isCheckoutChannel, guestCheckoutSummary, previewCheckoutConfig, validCheckoutKey } from '../../../../server/guest-checkout.mjs';
import { staffDatabase } from '../../../../server/staff-db.mjs';
import { PaymentHandoff } from './payment-handoff';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Review and pay your bill', referrer: 'no-referrer',
  robots: { index: false, follow: false } };

export default async function PayPage({ params, searchParams }: {
  params: Promise<{ tableToken: string }>;
  searchParams: Promise<{ attempt?: string; stripe?: string; round?: string }>;
}) {
  const { tableToken } = await params;
  const { attempt, stripe, round } = await searchParams;
  const config = previewCheckoutConfig();
  if (!config || !isCheckoutChannel(tableToken) || (tableToken === assistedCheckoutChannel && !config.dispatchVenue) || typeof attempt !== 'string' || !validCheckoutKey(attempt)) notFound();
  const cookieName = receiptCookieName(tableToken, attempt, config.origin.startsWith('https://'));
  const device = (await cookies()).get(cookieName)?.value;
  const summary = await guestCheckoutSummary(await staffDatabase(), tableToken, attempt, new Date(), device);
  if (!summary) notFound();
  const roundQuery = typeof round === 'string' && /^[a-f0-9]{32}$/.test(round) ? `?round=${round}` : '';
  return <PaymentHandoff summary={summary} endpoint={`/api/v1/tables/${tableToken}/checkout`}
    receiptHref={summary.receiptAvailable ? `/t/${tableToken}/receipt?attempt=${attempt}` : undefined}
    attempt={attempt} returned={stripe === 'returned'} cancelled={stripe === 'cancelled'} cartHref={tableToken === assistedCheckoutChannel ? undefined : `/t/${tableToken}${roundQuery}#order`} />;
}
