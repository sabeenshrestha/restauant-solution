import { serviceQueueRequest } from '../../../../../../../../server/service-queue-api';

export async function POST(req: Request, { params }: { params: Promise<{ venueId: string; stationId: string }> }) {
  const { venueId, stationId } = await params;
  return serviceQueueRequest(req, venueId, { stationId });
}
