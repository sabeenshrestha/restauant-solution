import { CancelQuantityPanel } from './cancel-quantity-panel';

export default async function Page({ params, searchParams }: {
  params: Promise<{ venue: string }>; searchParams: Promise<{ reference?: string | string[] }>;
}) {
  const [{ venue }, { reference }] = await Promise.all([params, searchParams]);
  const order = typeof reference === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(reference) ? reference : '';
  return <CancelQuantityPanel key={order} venue={venue} reference={order} />;
}
