import { recordStaffRejection } from './security-monitor.mjs';
import { cookies } from 'next/headers';
import { staffDatabase } from './staff-db.mjs';
import { readIdentity, sessionCookie, settings } from './staff-session.mjs';
import { staffScope } from './staff-scope.mjs';
import { readRunnerAssignments, RunnerAssignmentError, updateRunnerAssignment } from './runner-assignments.mjs';

const headers = { 'Cache-Control': 'private, no-store' };

async function readBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw new RunnerAssignmentError(400, 'Send a JSON assignment.');
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 1024) {
        await reader.cancel().catch(() => {});
        throw new RunnerAssignmentError(413, 'Assignment request is too large.');
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof RunnerAssignmentError) throw error;
    throw new RunnerAssignmentError(400, 'Invalid JSON assignment.');
  } finally { reader.releaseLock(); }
}

export async function runnerAssignmentsRequest(req: Request, venue: string, table?: string) {
  try {
    const cookie = (await cookies()).get(sessionCookie)?.value;
    if (!cookie) throw new RunnerAssignmentError(401, 'Sign in to continue.');
    const config = settings();
    const identity = await readIdentity(config, cookie);
    if (!identity) throw new RunnerAssignmentError(401, 'Sign in to continue.');
    const scope = req.headers.get('X-Staff-Scope');
    if (scope !== null && scope !== staffScope(identity, venue)) {
      return Response.json({ code: 'staff_scope_changed', message: 'The staff session changed.' },
        { status: 409, headers: { ...headers, 'X-Staff-Scope-Changed': '1' } });
    }
    if (table === undefined)
      return Response.json(await readRunnerAssignments(await staffDatabase(), identity, venue), { headers });
    if (req.headers.get('origin') !== config.origin) throw new RunnerAssignmentError(403, 'A same-origin request is required.');
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      throw new RunnerAssignmentError(400, 'Send a JSON assignment.');
    const match = req.headers.get('if-match');
    if (!match || !/^"\d+"$/.test(match))
      throw new RunnerAssignmentError(400, 'Send the quoted assignment revision in If-Match.');
    return Response.json(await updateRunnerAssignment(await staffDatabase(), identity, venue, table,
      await readBody(req), Number(match.slice(1, -1))), { headers });
  } catch (error) {
    const known = error instanceof RunnerAssignmentError;
    recordStaffRejection(known ? error.status : 503, 'runner_assignments');
    return Response.json({ message: known ? error.message : 'Table assignments are temporarily unavailable.' },
      { status: known ? error.status : 503, headers });
  }
}
