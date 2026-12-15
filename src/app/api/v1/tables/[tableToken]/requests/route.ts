import { guestWaterRequest } from '../../../../../../server/floor-request-api';

export async function POST(req: Request, { params }: { params: Promise<{ tableToken: string }> }) {
  return guestWaterRequest(req, (await params).tableToken);
}
