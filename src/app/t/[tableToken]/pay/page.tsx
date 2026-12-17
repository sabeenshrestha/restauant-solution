import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { guestCheckoutSummary, previewCheckoutConfig, validCheckoutKey } from '../../../../server/guest-checkout.mjs';
import { staffDatabase } from '../../../../server/staff-db.mjs';
import { isTableQrToken } from '../../../../server/table-qr.mjs';
import { PaymentHandoff } from './payment-handoff';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Review and pay your bill', referrer: 'no-referrer',
  robots: { index: false, follow: false } };

export default async function PayPage({ params, searchParams }: {
  params: Promise<{ tableToken: string }>;
  searchParams: Promise<{ attempt?: string; stripe?: string }>;
}) {
  const { tableToken } = await params;
  const { attempt, stripe } = await searchParams;
  if (!previewCheckoutConfig() || !isTableQrToken(tableToken) || typeof attempt !== 'string' || !validCheckoutKey(attempt)) notFound();
  const summary = await guestCheckoutSummary(await staffDatabase(), tableToken, attempt);
  if (!summary) notFound();
  return <PaymentHandoff summary={summary} endpoint={`/api/v1/tables/${tableToken}/checkout`}
    attempt={attempt} returned={stripe === 'returned'} cancelled={stripe === 'cancelled'} cartHref={`/t/${tableToken}#order`} />;
}
