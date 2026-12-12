import { cookies, headers } from 'next/headers';
import { staffReturnHeader, staffSignInPath } from '../../server/staff-return';
import { redirect } from 'next/navigation';
import {
  readIdentity,
  sessionCookie,
  settings,
} from '../../server/staff-session.mjs';

export const workspaceLabels: Record<string, string> = {
  kitchen: 'Kitchen',
  runner: 'Deliveries',
  management: 'Venue queue',
};

export async function requireIdentity() {
  const cookie = (await cookies()).get(sessionCookie)?.value;
  if (!cookie) redirect(staffSignInPath('', (await headers()).get(staffReturnHeader) ?? ''));
  const identity = await readIdentity(settings(), cookie);
  if (!identity) redirect(staffSignInPath('expired', (await headers()).get(staffReturnHeader) ?? ''));
  return identity;
}
