export type RunnerOption = { id: string; name: string; version: number };
export type TableAssignment = {
  id: string; label: string; floor: string; version: number;
  status: 'mine' | 'assigned' | 'unassigned';
  runnerId?: string | null;
  previousRunnerUnavailable?: boolean;
};
export type VenueAssignments = {
  canManage: boolean; venueName: string; runners: RunnerOption[]; tables: TableAssignment[];
};
export type AssignmentInput = { runnerId: string | null; runnerVersion: number | null };
