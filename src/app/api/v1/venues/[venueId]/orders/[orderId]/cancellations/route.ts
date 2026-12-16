import { serviceQueueRequest } from '../../../../../../../../server/service-queue-api';

export async function POST(request: Request, { params }: { params: Promise<{ venueId: string; orderId: string }> }) {
  const { venueId, orderId } = await params;
  return serviceQueueRequest(request, venueId, { cancelOrderId: orderId });
}
