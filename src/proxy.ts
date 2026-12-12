import { type NextRequest, NextResponse } from 'next/server';
import { feedbackReturn, staffReturnHeader } from './server/staff-return';

export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete(staffReturnHeader);
  const { pathname, search } = request.nextUrl;
  const target = feedbackReturn(pathname + search);
  if (target) headers.set(staffReturnHeader, target.path);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ['/staff/venues/:path*'] };
