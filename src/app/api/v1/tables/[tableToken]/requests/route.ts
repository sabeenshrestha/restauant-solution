import { guestTableHelpRequest } from '../../../../../../server/floor-request-api';

export async function POST(req: Request, { params }: { params: Promise<{ tableToken: string }> }) {
  return guestTableHelpRequest(req, (await params).tableToken);
}
