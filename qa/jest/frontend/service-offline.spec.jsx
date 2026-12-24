import { expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { OfflineServiceBoard } from '../../../src/app/staff/venues/[venue]/offline-service-board';
import { clearResolvedReports, appendOfflineEdit, cacheRows, currentOfflineRows, retainOfflineWork, maxOfflineAge, maxReplayAge } from '../../../src/state/service-offline-model';

const fixed = Date.now();
const ticket = { ticketId: 'ticket', version: 1, orderId: 'A', reference: 'ORD-1',
  destination: { id: 'table', floor: 'Upstairs', label: 'Table 12', assignmentVersion: 3 },
  stationId: 'grill', station: 'Grill', stationAvailable: true, purchasedQty: 3, name: 'Momo', modifiers: [],
  note: '', quantities: { awaitingDispatch: 0, sent: 0, preparing: 2, ready: 1, served: 0, cancelled: 0 },
  paidAt: new Date(fixed - 900000).toISOString(), acknowledged: true, overdue: false, assignment: 'mine' };
const state = { key: 'staff:kitchen', deviceId: 'device', limited: false, edits: [], snapshot: {
  asOf: new Date(fixed - 120000).toISOString(), role: 'cook', acknowledgementWarningMinutes: 2, truncated: false,
  rows: [ticket], stations: [{ id: 'grill', name: 'Grill' }],
} };
const first = appendOfflineEdit(state, 'kitchen', 'ticket', 1, 'ready', 1, 'a', fixed);
test('optimistically projects only durable ordered actions and refuses stale models or another runner', () => {
  const second = appendOfflineEdit(first, 'kitchen', 'ticket', 2, 'ready', 1, 'b', fixed);
  expect(second.edits[1].dependsOn).toBe('a');
  expect(currentOfflineRows(second)[0].quantities.ready).toBe(3);
  expect(() => appendOfflineEdit(first, 'kitchen', 'ticket', 1, 'ready', 1, 'c', fixed)).toThrow(/changed/);
  const runner = { ...state, snapshot: { ...state.snapshot, rows: [{ ...ticket, assignment: 'assigned' }] } };
  expect(() => appendOfflineEdit(runner, 'runner', 'ticket', 1, 'serve', 1, 'd', fixed)).toThrow(/not available/);
  expect(() => appendOfflineEdit(state, 'kitchen', 'ticket', 1, 'ready', 1, 'e', fixed + 8e6)).toThrow(/too old/);
});
test('offline ticket shows pending ready quantities and enables the next valid action', () => {
  const model = { state: first, problem: '', paused: false, replaying: false, queue: jest.fn() };
  render(<OfflineServiceBoard mode="kitchen" model={model} connected={false}
    station="grill" completed={false} floor="" retry={jest.fn()} close={jest.fn()} />);
  expect(screen.getByText('Offline • Cached Mode')).toBeVisible();
  expect(screen.getByText('2 of 3 Ready (Local)')).toBeVisible();
  expect(within(screen.getByRole('complementary', { name: 'Sync queue' })).getByText('Waiting to sync')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Mark Next Ready' }));
  expect(model.queue).toHaveBeenCalledWith(expect.objectContaining({ version: 2 }), 'ready', 1);
});
test('results distinguish applied, conflict and blocked, and prolonged outage shows manual guidance', () => {
  const model = { state: { ...first, edits: [
    { ...first.edits[0], status: 'conflict', conflictId: 'abcdef0123456789' },
    { ...first.edits[0], status: 'blocked', body: { ...first.edits[0].body, actionId: 'b' } },
    { ...first.edits[0], status: 'applied', body: { ...first.edits[0].body, actionId: 'c' } },
  ] }, problem: '', paused: false, replaying: false, queue: jest.fn() };
  const props = { mode: 'kitchen', model, station: 'grill', completed: false, floor: '', retry: jest.fn(), close: jest.fn() };
  const view = render(<OfflineServiceBoard {...props} connected />);
  expect(screen.getByRole('heading', { name: 'Reconnect Results' })).toBeVisible();
  expect(screen.getByText(/Manager review reference/)).toBeVisible();
  expect(screen.getByRole('heading', { name: /Dependent \/ Access Blocked/ })).toBeVisible();
  const older = { ...model, state: { ...model.state, snapshot: { ...state.snapshot, asOf: new Date(fixed - 1.1e6).toISOString() } } };
  view.rerender(<OfflineServiceBoard {...props} model={older} connected={false} />);
  expect(screen.getByText('Manual Coordination Guidance')).toBeVisible();
});

test('a full runner cache prioritises ready work and excludes other assignments', () => {
  const waiting = { ...ticket, quantities: { ...ticket.quantities, ready: 0 } };
  const rows = [...Array(240).fill(waiting), { ...ticket, assignment: 'assigned' }, ticket];
  const cache = cacheRows(rows, 'runner');
  expect(cache.limited).toBe(true);
  expect(cache.rows).toHaveLength(240);
  expect(cache.rows[0]).toBe(ticket);
  expect(cache.rows.some(row => row.assignment === 'assigned')).toBe(false);
  expect(rows[0]).toBe(waiting);
});

test('a missing floor falls back to all cached floors and a future cache is read-only', () => {
  const setFloor = jest.fn();
  const snapshot = { ...state.snapshot, role: 'runner', asOf: new Date(Date.now() + 600000).toISOString() };
  const model = { state: { ...state, snapshot }, problem: '', paused: false, replaying: false, queue: jest.fn() };
  render(<OfflineServiceBoard mode="runner" model={model} connected={false} setFloor={setFloor}
    station="" completed={false} floor="Missing" retry={jest.fn()} close={jest.fn()} />);
  const floor = screen.getByLabelText('Filter by floor');
  expect(floor).toHaveValue('');
  expect(screen.getByText('#ORD-1')).toBeVisible();
  expect(screen.getByText(/cache is read-only/)).toBeVisible();
  fireEvent.change(floor, { target: { value: 'Upstairs' } });
  expect(setFloor).toHaveBeenCalledWith('Upstairs');
});

test('session change removes cached rows and labels but preserves unresolved reports across restart', () => {
  const active = { ...first, cacheRevision: 'first-session' };
  const second = appendOfflineEdit(active, 'kitchen', 'ticket', 2, 'ready', 1, 'next', fixed);
  const applied = { ...second.edits[0], status: 'applied', body: { ...second.edits[0].body, actionId: 'done' } };
  const stored = { ...second, edits: [...second.edits, applied] };
  expect(retainOfflineWork(stored, 'first-session', fixed)).toBe(stored);
  const signedOut = retainOfflineWork(stored, null, fixed);
  expect(signedOut.snapshot).toBeNull();
  expect(signedOut.limited).toBe(false);
  expect(JSON.stringify(signedOut)).not.toMatch(/Momo|Upstairs|Table 12|ORD-1|Grill/);
  expect(signedOut.edits.map(({ body }) => body)).toEqual(second.edits.map(({ body }) => body));
  expect(signedOut.edits[1].dependsOn).toBe('a');
  const afterRestart = JSON.parse(JSON.stringify(signedOut));
  const anotherAccount = retainOfflineWork(afterRestart, 'another-session', fixed);
  expect(anotherAccount.key).toBe(stored.key);
  expect(anotherAccount.deviceId).toBe(stored.deviceId);
  expect(anotherAccount.edits[0].status).toBe('pending');
  const originalAccount = retainOfflineWork(anotherAccount, 'new-sign-in', fixed);
  expect(originalAccount.edits[1].body).toEqual(second.edits[1].body);
});

test('expired or reassigned cache is purged while old reports are blocked rather than lost', () => {
  const active = { ...first, cacheRevision: 'revision' };
  const expired = retainOfflineWork(active, 'revision', fixed + maxOfflineAge);
  expect(expired.snapshot).toBeNull();
  expect(expired.edits[0].body).toEqual(first.edits[0].body);
  expect(expired.edits[0].status).toBe('pending');
  const denied = retainOfflineWork(active, 'revision', fixed, true);
  expect(denied.snapshot).toBeNull();
  expect(denied.edits[0].body).toEqual(first.edits[0].body);
  const older = retainOfflineWork(expired, 'revision', fixed + maxReplayAge + 1000);
  expect(older.edits[0].status).toBe('blocked');
  expect(older.edits[0].body).toEqual(first.edits[0].body);
});

test('resolved conflicts free capacity without dropping pending actions or unresolved reports', () => {
  const edits = Array.from({ length: 80 }, (_, i) => ({
    body: { ticketId: String(i) }, conflictId: String(i), status: i % 2 ? 'blocked' : 'conflict',
  }));
  const full = { ...state, edits };
  const queue = value => appendOfflineEdit(value, 'kitchen', 'ticket', 1, 'ready', 1, 'new', fixed);
  expect(() => queue(full)).toThrow(/full/);
  expect(clearResolvedReports(full, 'other', ['0'])).toBe(full);
  const next = queue(clearResolvedReports(full, state.deviceId, ['0', '1']));
  expect(next.edits).toHaveLength(79);
  expect(clearResolvedReports(next, state.deviceId, edits.map(e => e.conflictId)).edits).toEqual([next.edits.at(-1)]);
});
