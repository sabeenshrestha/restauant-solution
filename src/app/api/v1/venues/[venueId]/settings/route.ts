import { venueSettingsRequest } from '../../../../../../server/venue-settings-api';

export async function GET(req: Request, ctx: RouteContext<'/api/v1/venues/[venueId]/settings'>) {
  return venueSettingsRequest(req, (await ctx.params).venueId);
}

export const PUT = GET;
