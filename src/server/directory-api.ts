import { recordStaffRejection } from './security-monitor.mjs';
import { cookies } from 'next/headers';
import { readDirectoryBody } from './directory-body.mjs';
import { randomUUID } from 'node:crypto';
import { readIdentity, sessionCookie, settings } from './staff-session.mjs';
import { staffScope } from './staff-scope.mjs';
import { staffInvitationEmailConfig } from './staff-invitation-email.mjs';
import { staffDatabase } from './staff-db.mjs';
import {
  DirectoryError,
  directoryDisplayMembers,
  changeMember,
  deliverStaffInvitation,
  inviteMember,
  listDirectory,
  reviewInvitation,
} from './staff-directory.mjs';

export async function directoryRequest(
  req: Request,
  venue: string,
  staffId?: string,
) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) throw new DirectoryError(401, 'Sign in to continue.');
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) throw new DirectoryError(401, 'Sign in to continue.');
    const expectedScope = req.headers.get('X-Staff-Scope');
    if (expectedScope !== staffScope(identity, venue))
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed. Reloading the directory.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    if (req.method === 'GET' && staffId !== undefined) {
      const version = new URL(req.url).searchParams.get('version');
      if (!version || !/^\d+$/.test(version)) throw new DirectoryError(400, 'An invitation version is required.');
      return Response.json(await reviewInvitation(await staffDatabase(), identity, venue,
        { id: staffId, version: Number(version) }), { headers });
    }
    if (req.method === 'GET') {
      const members = await listDirectory(await staffDatabase(), identity, venue, new URL(req.url).searchParams);
      return Response.json(Array.isArray(members) ? directoryDisplayMembers(members) : members, { headers });
    }
    if (req.headers.get('origin') !== config.origin)
      throw new DirectoryError(403, 'A same-origin request is required.');
    if (req.headers.get('content-type')?.split(';')[0] !== 'application/json')
      throw new DirectoryError(400, 'Send JSON membership details.');
    const body = await readDirectoryBody(req);
    const db = await staffDatabase();
    if (staffId === undefined) {
      const key = req.headers.get('idempotency-key');
      const emailConfig = staffInvitationEmailConfig();
      const invitation = emailConfig
        ? await inviteMember(db, identity, venue, body, key, emailConfig)
        : await inviteMember(db, identity, venue, body, key);
      // A mail failure or access change here never undoes the committed invitation.
      const emailDelivery = emailConfig
        ? await deliverStaffInvitation(db, identity, venue, invitation, emailConfig).catch(() => 'unconfirmed' as const)
        : 'not_sent';
      return Response.json({ ...invitation, emailDelivery }, { status: 201, headers });
    }
    const match = req.headers.get('if-match');
    if (match === null || !/^"[0-9]{1,16}"$/.test(match) || !Number.isSafeInteger(Number(match.slice(1, -1))))
      throw new DirectoryError(400, 'Invalid membership version.');
    return Response.json(
      await changeMember(
        db,
        identity,
        venue,
        staffId,
        body,
        Number(match.slice(1, -1)),
      ),
      { headers },
    );
  } catch (error) {
    const status = error instanceof DirectoryError ? error.status : 503;
    recordStaffRejection(status, 'staff_directory');
    return Response.json(
      {
        code:
          error instanceof DirectoryError && error.returningMembers
            ? 'return_or_replacement'
            : `membership_${status}`,
        ...(error instanceof DirectoryError && error.returningMembers
          ? { returningMembers: error.returningMembers, review: error.review }
          : {}),
        message:
          error instanceof DirectoryError
            ? error.message
            : 'Staff directory is temporarily unavailable.',
        requestId: randomUUID(),
      },
      { status, headers },
    );
  }
}
