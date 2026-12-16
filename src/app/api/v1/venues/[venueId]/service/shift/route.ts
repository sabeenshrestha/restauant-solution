import { serviceQueueRequest } from '../../../../../../../server/service-queue-api';

export async function POST(req: Request, { params }: { params: Promise<{ venueId: string }> }) {
  return serviceQueueRequest(req, (await params).venueId, { shift: true });
}

export const GET = POST;
