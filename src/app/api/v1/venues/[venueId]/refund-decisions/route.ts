import { refundDecisionsRequest } from '../../../../../../server/refund-decisions-api';

export async function GET(request: Request, { params }: { params: Promise<{ venueId: string }> }) {
  return refundDecisionsRequest(request, (await params).venueId);
}
