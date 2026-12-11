import { venueSettingsRequest } from '../../../../../../server/venue-settings-api';

type VenueSettingsContext = { params: Promise<{ venueId: string }> };

export async function GET(req: Request, { params }: VenueSettingsContext) {
  const { venueId } = await params;
  return venueSettingsRequest(req, venueId);
}

export const PUT = GET;
