import { directoryRequest } from '../../../../../../../../server/directory-api';
export async function GET(
  req: Request,
  ctx: RouteContext<'/api/v1/venues/[venueId]/members/[staffId]/review'>,
) {
  const { venueId, staffId } = await ctx.params;
  return directoryRequest(req, venueId, staffId);
}
