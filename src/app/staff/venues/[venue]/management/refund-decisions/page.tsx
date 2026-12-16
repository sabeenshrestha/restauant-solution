import { RefundDecisionsPanel } from './refund-decisions-panel';

export default async function Page({ params, searchParams }: {
  params: Promise<{ venue: string }>; searchParams: Promise<{ decision?: string | string[] }>;
}) {
  const [{ venue }, { decision }] = await Promise.all([params, searchParams]);
  const initial = typeof decision === 'string' && /^[a-f0-9]{64}$/.test(decision) ? decision : undefined;
  return <RefundDecisionsPanel key={initial} venue={venue} initial={initial} />;
}
