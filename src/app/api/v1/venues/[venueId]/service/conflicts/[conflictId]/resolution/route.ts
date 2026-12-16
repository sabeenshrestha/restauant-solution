import { serviceQueueRequest } from '../../../../../../../../../server/service-queue-api';

export async function POST(request: Request, { params }: { params: Promise<{ venueId: string; conflictId: string }> }) {
  const { venueId, conflictId } = await params;
  return serviceQueueRequest(request, venueId, { conflictId });
}
