import { venueSettingsRequest } from '../../../../../../server/venue-settings-api';

export async function POST(req: Request, { params }: { params: Promise<{ venueId: string }> }) {
  return venueSettingsRequest(req, (await params).venueId);
}
