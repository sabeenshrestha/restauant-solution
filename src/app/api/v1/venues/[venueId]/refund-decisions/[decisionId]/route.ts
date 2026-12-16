import { refundDecisionsRequest } from '../../../../../../../server/refund-decisions-api';

export async function POST(request: Request, { params }: { params: Promise<{ venueId: string; decisionId: string }> }) {
  const { venueId, decisionId } = await params;
  return refundDecisionsRequest(request, venueId, decisionId);
}
