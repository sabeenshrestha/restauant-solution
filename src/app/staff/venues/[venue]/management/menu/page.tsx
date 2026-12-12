import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireIdentity } from '../../../../access';
import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { MenuError, readMenuEditor } from '../../../../../../server/menu.mjs';
import { MenuEditor } from './menu-editor';

export default async function MenuEditorPage({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const identity = await requireIdentity();
  const initial = await readMenuEditor(await staffDatabase(), identity, venue).catch((error: unknown) => {
    if (error instanceof MenuError && error.status === 403) notFound();
    throw error;
  });
  return <>
    <Link href={`/staff/venues/${encodeURIComponent(venue)}/management`}>Back to management</Link>
    <h1>Publish menu</h1>
    <MenuEditor venue={venue} initial={initial} />
  </>;
}
