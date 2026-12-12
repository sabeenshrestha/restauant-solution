import { runnerAssignmentsRequest } from '../../../../../../../server/runner-assignments-api';

export async function GET(req: Request, { params }: { params: Promise<{ venueId: string }> }) {
  return runnerAssignmentsRequest(req, (await params).venueId);
}
