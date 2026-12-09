import { cookies } from 'next/headers';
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
  if (!cookie) redirect('/staff');
  const identity = await readIdentity(settings(), cookie);
  if (!identity) redirect('/staff?state=expired');
  return identity;
}
