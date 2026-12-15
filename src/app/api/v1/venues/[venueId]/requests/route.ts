import { staffFloorRequest } from '../../../../../../server/floor-request-api';

export async function GET(req: Request, { params }: { params: Promise<{ venueId: string }> }) {
  return staffFloorRequest(req, (await params).venueId);
}
