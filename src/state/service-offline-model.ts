import type { OfflineEdit, OfflineRole, OfflineState } from './service-offline-types';
import type { ServiceAction, ServiceRow, ServiceStage } from './service-queue-types';

const movement: Record<'start' | 'ready' | 'serve', [ServiceStage, ServiceStage]> = {
  start: ['sent', 'preparing'], ready: ['preparing', 'ready'], serve: ['ready', 'served'],
};
export const maxOfflineAge = 2 * 60 * 60 * 1000;
export const validOfflineAge = (age: number) => age >= -300000 && age < maxOfflineAge;

// Keep deliverable dishes ahead of work still in preparation when device space is limited.
export function cacheRows(rows: ServiceRow[], role: OfflineRole) {
  const eligible = role === 'runner'
    ? rows.filter(row => row.assignment === 'mine' || row.assignment === 'unassigned')
    : rows;
  if (role === 'runner' && eligible.length > 240)
    eligible.sort((a, b) => Number(b.quantities.ready > 0) - Number(a.quantities.ready > 0));
  return { limited: eligible.length > 240, rows: eligible.slice(0, 240) };
}

export const maxReplayAge = 7 * 86400000;

// Remove a former worker's cached details while keeping unresolved report
// payloads and dependency IDs. Expired reports remain, but cannot auto-replay.
export function retainOfflineWork(state: OfflineState, revision: string | null, now: number, denied = false): OfflineState {
  const changed = denied || !revision || state.cacheRevision !== revision;
  const expired = !!state.snapshot && !validOfflineAge(now - Date.parse(state.snapshot.asOf));
  if (!changed && !expired) return state;
  const edits = state.edits.filter(edit => edit.status !== 'applied').map(edit => ({
    ...edit, reference: 'Saved action', table: 'Previous work', name: 'Ticket details removed',
    status: edit.status === 'pending' && now - Date.parse(edit.occurredAt) > maxReplayAge ? 'blocked' as const : edit.status,
  }));
  return { ...state, snapshot: null, limited: false, cacheRevision: undefined, edits };
}
export const monotonicStamp = (value: string) => Date.parse(value);

export function applyLocal(row: ServiceRow, edit: OfflineEdit) {
  const { body } = edit;
  if (row.version !== body.expectedVersion || row.ticketId !== body.ticketId ||
      (edit.status !== 'pending' && edit.status !== 'applied')) return row;
  if (body.kind === 'acknowledge') return { ...row, version: row.version + 1, acknowledged: true };
  const [from, to] = movement[body.kind];
  if (row.quantities[from] < body.quantity) return row;
  return { ...row, version: row.version + 1, quantities: {
    ...row.quantities, [from]: row.quantities[from] - body.quantity, [to]: row.quantities[to] + body.quantity,
  } };
}

export function currentOfflineRows(state: OfflineState) {
  const rows = new Map(state.snapshot?.rows.map(row => [row.ticketId, row]));
  for (const edit of state.edits) {
    const row = rows.get(edit.body.ticketId);
    if (row) rows.set(row.ticketId, applyLocal(row, edit));
  }
  return [...rows.values()];
}

export function clearResolvedReports(state: OfflineState, deviceId: string, resolvedIds: string[]) {
  if (deviceId !== state.deviceId || !resolvedIds.length) return state;
  const resolved = new Set(resolvedIds);
  return { ...state, edits: state.edits.filter(edit =>
    !edit.conflictId || !resolved.has(edit.conflictId) || (edit.status !== 'conflict' && edit.status !== 'blocked')) };
}

export function appendOfflineEdit(state: OfflineState, role: OfflineRole, ticketId: string, expectedVersion: number,
  kind: ServiceAction['kind'], size: number, actionId: string, time: number): OfflineState {
  const row = currentOfflineRows(state).find(item => item.ticketId === ticketId);
  const asOf = state.snapshot && monotonicStamp(state.snapshot.asOf);
  if (!row || row.version !== expectedVersion || !asOf || !validOfflineAge(time - asOf))
    throw Error('Cached work changed or is too old. Refresh online or coordinate manually.');
  if (state.edits.some(edit => edit.body.ticketId === ticketId && (edit.status === 'conflict' || edit.status === 'blocked')))
    throw Error('This ticket needs manager review before more offline changes can be saved.');
  if (state.edits.filter(edit => edit.status !== 'applied').length >= 80)
    throw Error('The local queue is full. Reconnect before saving another change.');
  if (role === 'runner' ? kind !== 'serve' || !row.destination || !row.assignment || row.assignment === 'assigned' :
      kind === 'serve' || !row.stationAvailable) throw Error('This action is not available for the cached ticket.');
  if (kind === 'acknowledge' ? size !== 0 || row.acknowledged || row.quantities.sent < 1 :
      !Number.isSafeInteger(size) || size < 1 || size > row.quantities[movement[kind][0]] ||
      (kind === 'start' && !row.acknowledged)) throw Error('That quantity is no longer available in the cached ticket.');
  const body: ServiceAction = { actionId, ticketId, expectedVersion, quantity: size,
    ...(kind === 'serve' && row.destination ? { kind, tableId: row.destination.id, assignmentVersion: row.destination.assignmentVersion } :
      { kind: kind === 'serve' ? 'acknowledge' : kind }) };
  const prior = state.edits.findLast(edit => edit.status === 'pending' &&
    edit.body.ticketId === ticketId && edit.body.expectedVersion + 1 === expectedVersion);
  const active = state.edits.filter(edit => edit.status !== 'applied');
  const recent = state.edits.filter(edit => edit.status === 'applied').slice(-20);
  const retained = state.edits.filter(edit => active.includes(edit) || recent.includes(edit));
  return { ...state, edits: [...retained, { body, status: 'pending',
    occurredAt: new Date(time).toISOString(), reference: row.reference, table: row.destination?.label ?? 'Table unavailable',
    name: row.name, ...(prior && { dependsOn: prior.body.actionId }) }] };
}
