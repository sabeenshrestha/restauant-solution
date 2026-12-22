import { recordStaffRejection } from './security-monitor.mjs';
import { cookies } from 'next/headers';
import { staffDatabase } from './staff-db.mjs';
import { staffScope } from './staff-scope.mjs';
import { readIdentity, sessionCookie, settings } from './staff-session.mjs';
import { bodyOf } from './service-queue-api';
import { ServiceQueueError } from './service-queue.mjs';
import { actOnRefundDecision, readRefundDecisions, RefundDecisionError } from './refund-decisions.mjs';

const headers = { 'Cache-Control': 'private, no-store' };
export async function refundDecisionsRequest(req: Request, venue: string, decision?: string) {
  try {
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) throw new RefundDecisionError(401, 'Sign in to continue.');
    const config = settings(), identity = await readIdentity(config, cookie);
    if (!identity) throw new RefundDecisionError(401, 'Sign in to continue.');
    if (req.headers.get('X-Staff-Scope') !== staffScope(identity, venue))
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    if (decision === undefined)
      return Response.json(await readRefundDecisions(await staffDatabase(), identity, venue,
        new URL(req.url).searchParams, config.origin), { headers });
    if (req.headers.get('origin') !== config.origin)
      throw new RefundDecisionError(403, 'A same-origin request is required.');
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      throw new RefundDecisionError(400, 'Send a JSON refund decision.');
    const input = await bodyOf(req);
    return Response.json(await actOnRefundDecision(await staffDatabase(), identity, venue, decision,
      req.headers.get('Idempotency-Key'), input, config.origin), { headers });
  } catch (error) {
    const known = error instanceof RefundDecisionError || error instanceof ServiceQueueError;
    recordStaffRejection(known ? error.status : 503, 'refund_decisions');
    return Response.json({ message: known ? error.message : 'Couldn’t reach the refund decision ledger.' },
      { status: known ? error.status : 503, headers });
  }
}
