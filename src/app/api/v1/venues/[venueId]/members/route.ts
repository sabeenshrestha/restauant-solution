import { directoryRequest } from '../../../../../../server/directory-api';
export async function GET(
  req: Request,
  ctx: RouteContext<'/api/v1/venues/[venueId]/members'>,
) {
  return directoryRequest(req, (await ctx.params).venueId);
}
export const POST = GET;
