import { randomBytes } from 'node:crypto';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { previewCheckoutConfig, validCheckoutKey } from '../../../../server/guest-checkout.mjs';
import { readSandboxReceipt, receiptCookieName } from '../../../../server/guest-sandbox-receipt.mjs';
import { staffDatabase } from '../../../../server/staff-db.mjs';
import { isTableQrToken } from '../../../../server/table-qr.mjs';
import { GuestReceipt } from './guest-receipt';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your receipt', referrer: 'no-referrer',
  robots: { index: false, follow: false } };

export default async function ReceiptPage({ params, searchParams }: {
  params: Promise<{ tableToken: string }>; searchParams: Promise<{ attempt?: string }>;
}) {
  const { tableToken } = await params;
  const { attempt } = await searchParams;
  const config = previewCheckoutConfig();
  if (!config || !isTableQrToken(tableToken) || typeof attempt !== 'string' || !validCheckoutKey(attempt)) notFound();
  const device = (await cookies()).get(receiptCookieName(tableToken, attempt, config.origin.startsWith('https://')))?.value;
  if (!device) notFound();
  const receipt = await readSandboxReceipt(await staffDatabase(), tableToken, attempt, device);
  if (!receipt) notFound();
  const menuHref = `/t/${tableToken}`;
  const roundHref = `${menuHref}?round=${randomBytes(16).toString('hex')}`;
  return <GuestReceipt receipt={receipt} menuHref={menuHref} roundHref={roundHref} />;
}
