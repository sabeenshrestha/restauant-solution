import { feedbackInboxRequest } from '../../../../../../../../server/feedback-inbox-api';

export async function POST(req: Request, { params }: { params: Promise<{ venueId: string; reference: string }> }) {
  const { venueId, reference } = await params;
  return feedbackInboxRequest(req, venueId, reference, 'preview-send');
}
