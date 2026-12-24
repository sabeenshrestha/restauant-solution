import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { receiptCookieName } from '../../../../server/guest-sandbox-receipt.mjs';
import { notFound } from 'next/navigation';
import { assistedCheckoutChannel, isCheckoutChannel, guestCheckoutSummary, previewCheckoutConfig, validCheckoutKey } from '../../../../server/guest-checkout.mjs';
import { staffDatabase } from '../../../../server/staff-db.mjs';
import { isWebhookOnlySandboxReturn } from '../../../../server/sandbox-webhook-qa.mjs';
import { authorizedCheckout } from '../../../../server/guest-checkout-security.mjs';
import { ClaimAssistedBill } from './claim-assisted-bill';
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
  const db = await staffDatabase();
  if (!await authorizedCheckout(db, tableToken, attempt, device)) {
    if (tableToken === assistedCheckoutChannel && !stripe)
      return <ClaimAssistedBill endpoint={`/api/v1/tables/${tableToken}/checkout`} attempt={attempt} />;
    notFound();
  }
  const summary = await guestCheckoutSummary(db, tableToken, attempt, new Date(), device);
  if (!summary) notFound();
  // Do not mount PaymentHandoff: it can settle the payment on the guest's return.
  if (isWebhookOnlySandboxReturn(config, tableToken, stripe, summary)) {
    return <main className="s13-page"><h1>Sandbox webhook test</h1>
      <p>This page does not check payment or send orders to the kitchen.</p>
      <p>You can close this tab. Verify the order separately on the Cook board.</p>
    </main>;
  }
  const cartRound = summary.round ?? round;
  const roundQuery = typeof cartRound === 'string' && /^[a-f0-9]{32}$/.test(cartRound) ? `?round=${cartRound}` : '';
  return <PaymentHandoff summary={summary} endpoint={`/api/v1/tables/${tableToken}/checkout`}
    receiptHref={tableToken !== assistedCheckoutChannel && summary.receiptAvailable ? `/t/${tableToken}/receipt?attempt=${attempt}` : undefined}
    attempt={attempt} returned={stripe === 'returned'} cancelled={stripe === 'cancelled'} cartHref={tableToken === assistedCheckoutChannel ? undefined : `/t/${tableToken}${roundQuery}#order`} />;
}
