import { FloorRequestsPanel } from '../../floor-requests-panel';

export default async function ManagementFloorRequests({ params }: { params: Promise<{ venue: string }> }) {
  return <div className="staff-workspace"><FloorRequestsPanel venue={(await params).venue} pageHeading /></div>;
}
