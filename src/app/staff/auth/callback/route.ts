import { recordSecurityEvent } from '../../../../server/security-monitor.mjs';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { staffVenueLanding } from '../../../../server/staff-return';
import { finishLogin, settings } from '../../../../server/staff-session.mjs';

export async function GET(request: Request) {
  let returnTo: string;
  try {
    returnTo = await finishLogin(
      settings(),
      new URL(request.url).searchParams,
      await cookies(),
    );
  } catch {
    recordSecurityEvent('staff_auth_failed', 'staff_callback');
    redirect('/staff?state=failed');
  }
  redirect(staffVenueLanding(returnTo));
}
