import Link from 'next/link';
import { previewCheckoutConfig } from '../../../../../server/guest-checkout.mjs';
import { notFound } from 'next/navigation';
import { MenuDisplay } from '../../../../menu-display';
import { staffDatabase } from '../../../../../server/staff-db.mjs';
import { MenuError, readAssistedMenu } from '../../../../../server/menu.mjs';
import { requireIdentity } from '../../../access';
import { feedbackEnabled } from '../../../../../server/feedback.mjs';
import { StaffWorkspaceFrame, VenueNavigation } from '../management/venue-navigation';
import { RunnerNavigation } from '../runner-navigation';

export const dynamic = 'force-dynamic';

export default async function AssistedMenu({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  const identity = await requireIdentity();
  const result = await readAssistedMenu(await staffDatabase(), identity, venue).catch((error: unknown) => {
    if (error instanceof MenuError && error.status === 403) notFound();
    throw error;
  });
  const runner = result.role === 'runner';
  return <StaffWorkspaceFrame mode={runner ? 'bottom' : 'sidebar'} navigation={runner
    ? <RunnerNavigation venue={venue} browsing />
    : <VenueNavigation venue={venue} venueName={result.venueName} current="browse" feedbackQr={feedbackEnabled()}
      roleLabel={result.role === 'super_admin' ? 'Super Admin' : 'Manager'} />}>
    <h1>{result.venueName}</h1>
    <p>Use this menu to help guests browse.</p>
    {previewCheckoutConfig()?.dispatchVenue === venue && <Link href={`/staff/venues/${encodeURIComponent(venue)}/assisted-order`}
      prefetch={false}>Start assisted order (Sandbox)</Link>}
    <MenuDisplay menu={result.menu} />
  </StaffWorkspaceFrame>;
}
