import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MenuDisplay } from '../../../../menu-display';
import { staffDatabase } from '../../../../../server/staff-db.mjs';
import { MenuError, readAssistedMenu } from '../../../../../server/menu.mjs';
import { requireIdentity } from '../../../access';

export const dynamic = 'force-dynamic';

export default async function AssistedMenu({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const identity = await requireIdentity();
  const result = await readAssistedMenu(await staffDatabase(), identity, venue).catch((error: unknown) => {
    if (error instanceof MenuError && error.status === 403) notFound();
    throw error;
  });
  return <>
    <Link href="/staff/venues">Venue access</Link>
    <h1>{result.venueName}</h1>
    <p>Use this menu to help guests browse. Orders aren’t submitted from this screen.</p>
    <MenuDisplay menu={result.menu} />
  </>;
}
