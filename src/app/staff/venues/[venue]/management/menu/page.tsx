import { VenueLabel } from '../venue-icon';
import { feedbackEnabled } from '../../../../../../server/feedback.mjs';
import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../../access';
import { workspaceVenue } from '../../../../../../server/staff-access.mjs';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { MenuError, readMenuEditor } from '../../../../../../server/menu.mjs';
import { MenuEditor } from './menu-editor';

export default async function MenuEditorPage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const identity = await requireIdentity();
  const db = await staffDatabase();
  const initial = await readMenuEditor(db, identity, venue).catch((error: unknown) => {
    if (error instanceof MenuError && error.status === 403) notFound();
    throw error;
  });
  const grant = await workspaceVenue(db, identity, venue, 'management');
  if (!grant) notFound();
  return <div className="s08-workspace">
    <p className="rs-eyebrow">Menu &amp; deals · {grant.name}</p>
    <h1><VenueLabel icon="menu">Publish menu</VenueLabel></h1>
    <MenuEditor feedbackQr={feedbackEnabled()} venue={venue} initial={initial}
      venueName={grant.name} roleLabel={grant.role === 'super_admin' ? 'Super Admin' : 'Manager'} />
  </div>;
}
