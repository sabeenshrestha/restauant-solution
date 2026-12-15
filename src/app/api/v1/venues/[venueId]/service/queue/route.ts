import { serviceQueueRequest } from '../../../../../../../server/service-queue-api';

export async function GET(req: Request, { params }: { params: Promise<{ venueId: string }> }) {
  return serviceQueueRequest(req, (await params).venueId, false);
}
