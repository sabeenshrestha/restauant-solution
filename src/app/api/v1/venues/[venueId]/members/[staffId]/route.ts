import { directoryRequest } from '../../../../../../../server/directory-api';
export async function PATCH(
  req: Request,
  ctx: RouteContext<'/api/v1/venues/[venueId]/members/[staffId]'>,
) {
  const { venueId, staffId } = await ctx.params;
  return directoryRequest(req, venueId, staffId);
}
