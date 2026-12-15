import { staffFloorRequest } from '../../../../../../../server/floor-request-api';

export async function PATCH(req: Request, { params }: { params: Promise<{ venueId: string; requestId: string }> }) {
  const { venueId, requestId } = await params;
  return staffFloorRequest(req, venueId, requestId);
}
