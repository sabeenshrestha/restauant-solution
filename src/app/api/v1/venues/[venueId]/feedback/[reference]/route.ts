import { feedbackInboxRequest } from '../../../../../../../server/feedback-inbox-api';

export async function PATCH(req: Request, { params }: { params: Promise<{ venueId: string; reference: string }> }) {
  const { venueId, reference } = await params;
  return feedbackInboxRequest(req, venueId, reference);
}
