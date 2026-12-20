import Link from 'next/link';
import { VenueLabel } from '../venue-icon';

type Checklist = { venueName: string; role: string; scheduleValid: boolean; serviceHours: number;
  floorTables: number; unlinkedTables: number; validStations: number; invalidStations: number };
const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function SetupChecklist({ venue, data }: { venue: string; data: Checklist }) {
  const base = `/staff/venues/${encodeURIComponent(venue)}/management/settings`;
  const editable = data.role === 'super_admin';
  const checks = [
    { key: 'service-hours', title: 'Service hours', icon: 'hours', complete: data.scheduleValid,
      detail: data.scheduleValid ? `${counted(data.serviceHours, 'service window', 'service windows')} saved.`
        : data.serviceHours ? 'Review the saved windows and time zone.' : 'Add a service window and check the venue time zone.' },
    { key: 'floors-tables', title: 'Floors & tables', icon: 'tables', complete: data.floorTables > 0 && !data.unlinkedTables,
      detail: data.unlinkedTables ? `${counted(data.unlinkedTables, 'active table needs', 'active tables need')} a valid floor and label.`
        : data.floorTables ? `${counted(data.floorTables, 'active table', 'active tables')} on configured floors.`
          : 'Add at least one floor and an active table on it.' },
    { key: 'stations', title: 'Stations', icon: 'stations', complete: data.validStations > 0 && !data.invalidStations,
      detail: data.invalidStations ? 'Review the saved station names, types and IDs.'
        : data.validStations ? `${counted(data.validStations, 'station', 'stations')} configured.`
          : 'Add a kitchen or bar station for food or drink preparation.' },
  ] as const;
  const configured = checks.filter(check => check.complete).length;

  return <section aria-labelledby="venue-setup-title">
    <p className="rs-eyebrow">{data.venueName}</p>
    <h1 id="venue-setup-title">Venue setup checklist</h1>
    <p><strong>{configured} of {checks.length} checks configured.</strong> This doesn’t indicate whether ordering is open or verify payments or menu routing.</p>
    {!editable && <p>You can view the settings. A Super Admin can make changes.</p>}
    <div className="venue-settings">
      {checks.map(check => <section className="rs-guest-card" key={check.key}>
        <h2><VenueLabel icon={check.icon}>{check.title}</VenueLabel></h2>
        <p><strong>{check.complete ? 'Configured' : 'Needs attention'}</strong></p>
        <p>{check.detail}</p>
        <Link href={`${base}#${check.key}`} prefetch={false}>
          {editable ? 'Open' : 'View'} {check.title.toLocaleLowerCase('en-AU')} settings
        </Link>
      </section>)}
    </div>
  </section>;
}
