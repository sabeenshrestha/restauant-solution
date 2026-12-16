import { TransferOrderPanel } from './transfer-order-panel';

export default async function TransferPage({ params, searchParams }: {
  params: Promise<{ venue: string }>;
  searchParams: Promise<{ reference?: string | string[] }>;
}) {
  const [{ venue }, { reference }] = await Promise.all([params, searchParams]);
  const initial = typeof reference === 'string' ? reference.slice(0, 65) : '';
  return <TransferOrderPanel key={initial} venue={venue} initial={initial} />;
}
