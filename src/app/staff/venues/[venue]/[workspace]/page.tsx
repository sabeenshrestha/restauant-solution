import { VenueLabel } from '../management/venue-icon';
import { StaffWorkspaceFrame, VenueNavigation, VenueRailIdentity } from '../management/venue-navigation';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { feedbackEnabled } from '../../../../../server/feedback.mjs';
import { readWorkspaceDestinations } from '../../../../../server/venue-settings.mjs';
import { staffDatabase } from '../../../../../server/staff-db.mjs';
import { requireIdentity, workspaceLabels } from '../../../access';
import { signOut } from '../../../actions';
import { StaffSignOutFallback } from '../../../staff-header';
import { QueueViewButton, ServiceFilters } from '../service-filters';
import { ServiceBoard } from '../service-board';
import { RunnerNavigation } from '../runner-navigation';
import { FloorRequestsPanel } from '../floor-requests-panel';
import { RunnerAssignmentPanel } from '../runner-assignment-panel';

export default async function Workspace({
  params,
}: {
  params: Promise<{ venue: string; workspace: string }>;
}) {
  const identity = await requireIdentity();
  const { venue, workspace } = await params;
  const authorised = await readWorkspaceDestinations(
    await staffDatabase(),
    identity,
    venue,
    workspace,
  );
  if (!authorised) notFound();
  const content = (
    <div className="staff-workspace">
      <h1>{workspace === 'management' ? <VenueLabel icon="overview">{workspaceLabels[workspace]}</VenueLabel> : workspaceLabels[workspace]}</h1>
      <p>{authorised.name}</p>
      {(workspace === 'kitchen' || workspace === 'runner' || workspace === 'management') &&
        <div id="work-queue"><ServiceBoard venue={venue} mode={workspace} /></div>}
      {workspace !== 'runner' && (
        <section id="preparation-stations" aria-label="Preparation stations">
          <h2><VenueLabel icon="stations">Preparation stations</VenueLabel></h2>
          {authorised.stations.length ? <ul>{authorised.stations.map(row =>
            <li key={row.id}>{row.name} ({row.type})</li>)}</ul> : <p>No stations configured.</p>}
        </section>
      )}
      {workspace === 'runner' && <div id="runner-tables"><RunnerAssignmentPanel venue={venue} manage={false} /></div>}
      {workspace === 'management' && (
        <section aria-label="Table destinations">
          <h2><VenueLabel icon="tables">Table destinations</VenueLabel></h2>
          {authorised.floors.length ? <ul>{authorised.floors.map(floor =>
            <li key={floor.id}><strong>{floor.name}</strong>: {authorised.tables
              .filter(row => row.floorId === floor.id).map(row => row.label).join(', ') || 'No tables'}</li>)}</ul>
            : <p>No tables configured.</p>}
        </section>
      )}
      {workspace !== 'management' && <FloorRequestsPanel venue={venue} />}
      <StaffSignOutFallback action={signOut} />
    </div>
  );
  if (workspace === 'kitchen') return <ServiceFilters><StaffWorkspaceFrame navigation={
    <aside className="s08-sidebar">
      <VenueRailIdentity venueName={authorised.name} roleLabel="Cook" />
      <nav aria-label="Station navigation">
        <QueueViewButton view="active"><VenueLabel icon="menu">Station board</VenueLabel></QueueViewButton>
        <QueueViewButton view="completed"><VenueLabel icon="assignments">Completed view</VenueLabel></QueueViewButton>
        <QueueViewButton view="offline"><VenueLabel icon="audit">Offline Cache</VenueLabel></QueueViewButton>
        <QueueViewButton view="stations"><VenueLabel icon="stations">All stations</VenueLabel></QueueViewButton>
        <a href="#floor-requests"><VenueLabel icon="water">Floor requests</VenueLabel></a>
        <Link href="/staff/venues"><VenueLabel icon="access">Venue access</VenueLabel></Link>
      </nav>
    </aside>
  }>{content}</StaffWorkspaceFrame></ServiceFilters>;
  if (workspace === 'runner') return <ServiceFilters>
    <StaffWorkspaceFrame mode="bottom" navigation={<RunnerNavigation venue={venue} />}>{content}</StaffWorkspaceFrame>
  </ServiceFilters>;
  return <StaffWorkspaceFrame navigation={
    <VenueNavigation venue={venue} venueName={authorised.name} current="" feedbackQr={feedbackEnabled()}
      roleLabel={authorised.role === 'super_admin' ? 'Super Admin' : 'Manager'} />
  }>{content}</StaffWorkspaceFrame>;
}
