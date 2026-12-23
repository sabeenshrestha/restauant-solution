import { serviceQueueRequest } from '../../../../../../../server/service-queue-api';

export async function POST(request: Request, { params }: { params: Promise<{ venueId: string }> }) {
  return serviceQueueRequest(request, (await params).venueId, { replay: true });
}
