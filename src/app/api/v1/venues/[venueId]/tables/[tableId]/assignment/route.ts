import { runnerAssignmentsRequest } from '../../../../../../../../server/runner-assignments-api';

export async function PUT(req: Request, { params }: { params: Promise<{ venueId: string; tableId: string }> }) {
  const { venueId, tableId } = await params;
  return runnerAssignmentsRequest(req, venueId, tableId);
}
