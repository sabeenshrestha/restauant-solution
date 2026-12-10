import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { finishLogin, settings } from '../../../../server/staff-session.mjs';

export async function GET(request: Request) {
  try {
    await finishLogin(
      settings(),
      new URL(request.url).searchParams,
      await cookies(),
    );
  } catch {
    redirect('/staff?state=failed');
  }
  redirect('/staff/venues');
}
