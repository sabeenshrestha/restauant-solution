import { OrderLookupPanel } from './order-lookup-panel';

export default async function OrderLookupPage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  return <OrderLookupPanel venue={venue} anchor={Date.now()} />;
}
