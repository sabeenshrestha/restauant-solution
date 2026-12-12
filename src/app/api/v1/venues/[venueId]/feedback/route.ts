import { feedbackInboxRequest } from '../../../../../../server/feedback-inbox-api';

export async function GET(req: Request, { params }: { params: Promise<{ venueId: string }> }) {
  return feedbackInboxRequest(req, (await params).venueId);
}
