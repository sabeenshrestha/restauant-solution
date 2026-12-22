import { recordStaffRejection } from './security-monitor.mjs';
import { staffShift } from './staff-shift.mjs';
import { cookies } from 'next/headers';
import { staffScope } from './staff-scope.mjs';
import { staffDatabase } from './staff-db.mjs';
import { readIdentity, sessionCookie, settings } from './staff-session.mjs';
import { applyServiceAction, readExpediterOrder, readServiceQueue, reportStationHeartbeat, readOrderTransfer, transferOrder, ServiceQueueError } from './service-queue.mjs';

import { cancelUnserved, readOrderCancellation } from './order-cancellation.mjs';

import { replayOfflineActions } from './offline-replay.mjs';

import { listSyncConflicts, resolveSyncConflict } from './sync-conflicts.mjs';

const headers = { 'Cache-Control': 'private, no-store' };

export async function bodyOf(req: Request, limit = 2048) {
  const reader = req.body?.getReader();
  if (!reader) throw new ServiceQueueError(400, 'Send a JSON service action.');
  let bytes = 0;
  let text = '';
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > limit) {
        await reader.cancel().catch(() => {});
        throw new ServiceQueueError(413, 'Service action is too large.');
      }
      text += decoder.decode(next.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof ServiceQueueError) throw error;
    throw new ServiceQueueError(400, 'Send valid JSON.');
  } finally { reader.releaseLock(); }
}

export async function serviceQueueRequest(req: Request, venue: string, write: boolean | { shift: true } | { stationId: string } | { expediter: true } | { transfer: true } | { cancellation: true } | { cancelOrderId: string } | { replay: true } | { conflicts: 'read' } | { conflictId: string } | { orderId: string } = false) {
  try {
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) throw new ServiceQueueError(401, 'Sign in to continue.');
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) throw new ServiceQueueError(401, 'Sign in to continue.');
    if (req.headers.get('X-Staff-Scope') !== staffScope(identity, venue)) {
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    }
    if (typeof write === 'object' && 'expediter' in write) {
      const reference = new URL(req.url).searchParams.get('reference');
      return Response.json(await readExpediterOrder(await staffDatabase(), identity, venue, reference), { headers });
    }
    if (typeof write === 'object' && 'transfer' in write) {
      const reference = new URL(req.url).searchParams.get('reference');
      return Response.json(await readOrderTransfer(await staffDatabase(), identity, venue, reference), { headers });
    }
    if (typeof write === 'object' && 'cancellation' in write) {
      const reference = new URL(req.url).searchParams.get('reference');
      return Response.json(await readOrderCancellation(await staffDatabase(), identity, venue, reference), { headers });
    }
    if (typeof write === 'object' && 'shift' in write && req.method === 'GET')
      return Response.json(await staffShift(await staffDatabase(), identity, venue), { headers });
    if (typeof write === 'object' && 'conflicts' in write && write.conflicts === 'read') {
      const query = new URL(req.url).searchParams;
      return Response.json(await listSyncConflicts(await staffDatabase(), identity, venue, {
        id: query.get('id'), cursor: query.get('cursor'), state: query.get('state') ?? 'open',
      }), { headers });
    }
    if (!write) {
      const cursor = new URL(req.url).searchParams.get('cursor');
      return Response.json(await readServiceQueue(await staffDatabase(), identity, venue, new Date(), cursor), { headers });
    }
    if (req.headers.get('origin') !== config.origin) throw new ServiceQueueError(403, 'A same-origin request is required.');
    if (typeof write === 'object' && 'stationId' in write) {
      // Proxies may represent an empty POST as a stream rather than null.
      const reader = req.body?.getReader();
      if (reader) {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value.byteLength) {
              await reader.cancel().catch(() => {});
              throw new ServiceQueueError(400, 'Station check-ins do not take a request body.');
            }
          }
        } finally { reader.releaseLock(); }
      }
      return Response.json(await reportStationHeartbeat(await staffDatabase(), identity, venue, write.stationId), { headers });
    }
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      throw new ServiceQueueError(400, 'Send a JSON service action.');
    if (typeof write === 'object' && 'replay' in write) {
      const batch = await bodyOf(req, 9500);
      return Response.json(await replayOfflineActions(await staffDatabase(), identity, venue, batch), { headers });
    }
    const body = await bodyOf(req);
    if (typeof write === 'object' && 'shift' in write)
      return Response.json(await staffShift(await staffDatabase(), identity, venue, body), { headers });
    if (typeof write === 'object' && 'conflictId' in write) {
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.hasOwn(body, 'id'))
        throw new ServiceQueueError(400, 'Send a valid conflict resolution.');
      return Response.json(await resolveSyncConflict(await staffDatabase(), identity, venue,
        { ...body, id: write.conflictId }), { headers });
    }
    if (typeof write === 'object' && 'cancelOrderId' in write)
      return Response.json(await cancelUnserved(await staffDatabase(), identity, venue, write.cancelOrderId,
        req.headers.get('Idempotency-Key'), body), { headers });
    if (typeof write === 'object' && 'orderId' in write)
      return Response.json(await transferOrder(await staffDatabase(), identity, venue, write.orderId, body), { headers });
    return Response.json(await applyServiceAction(await staffDatabase(), identity, venue, body), { headers });
  } catch (error) {
    const known = error instanceof ServiceQueueError;
    recordStaffRejection(known ? error.status : 503, 'service_queue');
    return Response.json({ message: known ? error.message : 'The service queue is temporarily unavailable.' },
      { headers, status: known ? error.status : 503 });
  }
}
