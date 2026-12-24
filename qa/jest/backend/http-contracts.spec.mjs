import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { replayOfflineActions } from '../../../src/server/offline-replay.mjs';
import { POST as submitOfflineReplay } from '../../../src/app/api/v1/venues/[venueId]/service/replay/route';
import { actOnRefundDecision, readRefundDecisions, RefundDecisionError } from '../../../src/server/refund-decisions.mjs';
import { GET as listRefundDecisions } from '../../../src/app/api/v1/venues/[venueId]/refund-decisions/route';
import { POST as saveRefundDecision } from '../../../src/app/api/v1/venues/[venueId]/refund-decisions/[decisionId]/route';
import { cancelUnserved, readOrderCancellation } from '../../../src/server/order-cancellation.mjs';
import { POST as submitCancellation } from '../../../src/app/api/v1/venues/[venueId]/orders/[orderId]/cancellations/route';
import { GET as prepareCancellation } from '../../../src/app/api/v1/venues/[venueId]/service/cancellation/route';
import { readOrderLookup, OrderLookupError } from '../../../src/server/order-lookup.mjs';
import { GET as lookupOrders } from '../../../src/app/api/v1/venues/[venueId]/orders/route';
import { reportStationHeartbeat, readOrderTransfer, transferOrder } from '../../../src/server/service-queue.mjs';
import { GET as prepareTransfer } from '../../../src/app/api/v1/venues/[venueId]/service/transfer/route';
import { PUT as confirmTransfer } from '../../../src/app/api/v1/venues/[venueId]/orders/[orderId]/table/route';
import { POST as stationHeartbeat } from '../../../src/app/api/v1/venues/[venueId]/stations/[stationId]/heartbeat/route';
import { cookies } from 'next/headers';
import * as directory from '../../../src/server/staff-directory.mjs';
import { POST as provision } from '../../../src/app/api/v1/venues/[venueId]/provision/route';
import * as settings from '../../../src/server/venue-settings.mjs';
import * as menu from '../../../src/server/menu.mjs';
import { staffInvitationEmailConfig } from '../../../src/server/staff-invitation-email.mjs';
import * as qr from '../../../src/server/table-qr.mjs';
import * as feedback from '../../../src/server/feedback.mjs';
import * as audit from '../../../src/server/venue-audit.mjs';
import { revealFeedbackContact, updateFeedbackCase } from '../../../src/server/feedback-case-workflow.mjs';
import { PATCH as editFeedbackCase } from '../../../src/app/api/v1/venues/[venueId]/feedback/[reference]/route';
import * as inbox from '../../../src/server/feedback-inbox.mjs';
import * as assignments from '../../../src/server/runner-assignments.mjs';
import { readIdentity } from '../../../src/server/staff-session.mjs';
import { staffDatabase } from '../../../src/server/staff-db.mjs';
import { GET as listStaff, POST as inviteStaff } from '../../../src/app/api/v1/venues/[venueId]/members/route';
import { GET as getReview } from '../../../src/app/api/v1/venues/[venueId]/members/[staffId]/review/route';
import { PATCH as updateStaff } from '../../../src/app/api/v1/venues/[venueId]/members/[staffId]/route';
import { GET as getSettings, PUT as changeSettings } from '../../../src/app/api/v1/venues/[venueId]/settings/route';
import { GET as getMenu, PUT as publishMenu } from '../../../src/app/api/v1/venues/[venueId]/menu/route';
import { GET as getInbox } from '../../../src/app/api/v1/venues/[venueId]/feedback/route';
import { POST as retryNotification } from '../../../src/app/api/v1/venues/[venueId]/feedback/[reference]/notification-retries/route';
import { POST as showContact } from '../../../src/app/api/v1/venues/[venueId]/feedback/[reference]/contact/route';
import { POST as sendPreviewNotification } from '../../../src/app/api/v1/venues/[venueId]/feedback/[reference]/preview-send/route';
import { GET as getAssignments } from '../../../src/app/api/v1/venues/[venueId]/tables/assignments/route';
import { PUT as saveAssignment } from '../../../src/app/api/v1/venues/[venueId]/tables/[tableId]/assignment/route';
import { GET as getAudit } from '../../../src/app/api/v1/venues/[venueId]/audit/route';
import { GET as getTableQr, PATCH as restoreTableQr, POST as issueTableQr } from '../../../src/app/api/v1/venues/[venueId]/tables/[tableId]/qr/route';
import { POST as issueFeedbackQr } from '../../../src/app/api/v1/venues/[venueId]/feedback-qr/route';
import { POST as sendFeedback } from '../../../src/app/api/v1/feedback/[feedbackToken]/cases/route';
import { GET as guestTable } from '../../../src/app/api/v1/tables/[tableToken]/route';
import { POST as guestCartReview } from '../../../src/app/api/v1/tables/[tableToken]/cart-review/route';
import { GET as guestMenu } from '../../../src/app/api/v1/tables/[tableToken]/menu/route';

jest.mock('../../../src/server/order-lookup.mjs', () => ({
  readOrderLookup: jest.fn(), OrderLookupError: class extends Error {
    constructor(status, message) { super(message); this.status = status; }
  },
}));
jest.mock('../../../src/server/refund-decisions.mjs', () => ({
  actOnRefundDecision: jest.fn(), readRefundDecisions: jest.fn(),
  RefundDecisionError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
}));
jest.mock('../../../src/server/order-cancellation.mjs', () => ({ cancelUnserved: jest.fn(), readOrderCancellation: jest.fn() }));
jest.mock('../../../src/server/offline-replay.mjs', () => ({ replayOfflineActions: jest.fn() }));
jest.mock('../../../src/server/service-queue.mjs', () => ({ reportStationHeartbeat: jest.fn(), readOrderTransfer: jest.fn(), transferOrder: jest.fn(), ServiceQueueError: class extends Error { constructor(status, message) { super(message); this.status = status; } } }));
jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('../../../src/server/staff-session.mjs', () => ({
  readIdentity: jest.fn(), settings: () => ({ origin: 'https://bistro.example.test' }), sessionCookie: 'test-session',
}));
jest.mock('../../../src/server/staff-scope.mjs', () => ({ staffScope: () => 'current-venue-scope' }));
jest.mock('../../../src/server/staff-db.mjs', () => ({ staffDatabase: jest.fn() }));
jest.mock('../../../src/server/staff-invitation-email.mjs', () => ({ staffInvitationEmailConfig: jest.fn() }));
jest.mock('../../../src/server/staff-directory.mjs', () => ({
  DirectoryError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
  directoryDisplayMembers: members => ({ members }),
  changeMember: jest.fn(), inviteMember: jest.fn(), deliverStaffInvitation: jest.fn(), listDirectory: jest.fn(), reviewInvitation: jest.fn(),
}));
jest.mock('../../../src/server/venue-settings.mjs', () => ({
  VenueSettingsError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
  createVenue: jest.fn(), readVenueSettings: jest.fn(), saveVenueSettings: jest.fn(),
}));
jest.mock('../../../src/server/menu.mjs', () => ({
  MenuError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
  readMenuEditor: jest.fn(), publishMenu: jest.fn(), readGuestMenu: jest.fn(), readGuestService: jest.fn(),
}));
jest.mock('../../../src/server/table-qr.mjs', () => ({
  TableQrError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
  issueTableQr: jest.fn(), readTableQr: jest.fn(), resolveTableQr: jest.fn(), isTableQrToken: jest.fn(),
}));
jest.mock('../../../src/server/feedback.mjs', () => ({
  FeedbackError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
  feedbackEnabled: jest.fn(), isFeedbackToken: jest.fn(), issueFeedbackQr: jest.fn(), submitFeedback: jest.fn(),
}));
jest.mock('../../../src/server/venue-audit.mjs', () => ({
  VenueAuditError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
  readVenueAudit: jest.fn(),
}));

jest.mock('../../../src/server/feedback-inbox.mjs', () => ({
  FeedbackInboxError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
  readFeedbackInbox: jest.fn(), retryFeedbackNotification: jest.fn(), sendPreviewFeedbackNotification: jest.fn(),
}));

jest.mock('../../../src/server/feedback-case-workflow.mjs', () => ({ updateFeedbackCase: jest.fn(), revealFeedbackContact: jest.fn() }));
jest.mock('../../../src/server/feedback-erasure-ledger.mjs', () => ({
  feedbackClosureConfigured: () => false, writeFeedbackErasure: jest.fn(),
}));

jest.mock('../../../src/server/runner-assignments.mjs', () => ({
  RunnerAssignmentError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
  readRunnerAssignments: jest.fn(), updateRunnerAssignment: jest.fn(),
}));
const identity = { subject: 'test-manager' }, db = {};
const origin = 'https://bistro.example.test';
const context = (extra = {}) => ({ params: Promise.resolve({ venueId: 'bistro', staffId: 'staff-1',
  tableId: 'table-12', reference: 'FB-000000000000000000000001', tableToken: 'test-table-code', feedbackToken: 'test-feedback-code', ...extra }) });
function request(method = 'GET', header = {}, body, query = '') {
  const headers = { origin, 'X-Staff-Scope': 'current-venue-scope', 'Content-Type': 'application/json',
    'If-Match': '"2"', ...header };
  return new Request(origin + '/api/v1/example' + query, { method, headers, body });
}
async function response(handler, req, status) {
  const result = await handler(req, context());
  expect(result.status).toBe(status);
  expect(result.headers.get('cache-control')).toBe('private, no-store');
  return result;
}
const originalOrigin = process.env.STAFF_APP_URL;
beforeEach(() => {
  jest.resetAllMocks();
  cookies.mockResolvedValue({ get: () => ({ value: 'synthetic-cookie' }) });
  readIdentity.mockResolvedValue(identity);
  staffDatabase.mockResolvedValue(db);
  qr.isTableQrToken.mockReturnValue(true);
  feedback.isFeedbackToken.mockReturnValue(true);
  feedback.feedbackEnabled.mockReturnValue(true);
  process.env.STAFF_APP_URL = origin;
});
afterEach(() => {
  if (originalOrigin === undefined) delete process.env.STAFF_APP_URL;
  else process.env.STAFF_APP_URL = originalOrigin;
});

const reads = [listStaff, getReview, getSettings, getMenu, getAudit, getInbox, getAssignments, getTableQr];
const writers = [[provision, 'POST'], [inviteStaff, 'POST'], [updateStaff, 'PATCH'], [changeSettings, 'PUT'], [publishMenu, 'PUT'],
  [issueTableQr, 'POST'], [restoreTableQr, 'PATCH'], [issueFeedbackQr, 'POST'], [retryNotification, 'POST'], [sendPreviewNotification, 'POST'], [showContact, 'POST'], [saveAssignment, 'PUT']];

test.each([...reads.map(handler => [handler, 'GET']), ...writers])('%p denies unsigned requests', async (handler, verb) => {
  cookies.mockResolvedValue({ get: () => undefined });
  await response(handler, request(verb), 401);
  expect(staffDatabase).not.toHaveBeenCalled();
  cookies.mockResolvedValue({ get: () => ({ value: 'expired-session' }) });
  readIdentity.mockResolvedValue(null);
  await response(handler, request(verb), 401);
  expect(staffDatabase).not.toHaveBeenCalled();
});

test.each([...reads.map(handler => [handler, 'GET']), ...writers])('%p rejects a stale staff scope', async (handler, verb) => {
  const res = await response(handler, request(verb, { 'X-Staff-Scope': 'previous-venue-scope' }), 409);
  expect(res.headers.get('x-staff-scope-changed')).toBe('1');
  expect(staffDatabase).not.toHaveBeenCalled();
});

test.each(writers)('%p rejects invalid origins before reading data', async (handler, verb) => {
  await response(handler, request(verb, { origin: 'https://another.example.test' }), 403);
  expect(staffDatabase).not.toHaveBeenCalled();
});

test('staff directory lists members and uses explicit review, invitation and update inputs', async () => {
  directory.listDirectory.mockResolvedValue([{ displayName: 'Shift Lead' }]);
  directory.reviewInvitation.mockResolvedValue({ review: 'test-review' });
  directory.inviteMember.mockResolvedValue({ status: 'pending' });
  directory.changeMember.mockResolvedValue({ version: 3 });
  expect(await (await response(listStaff, request(), 200)).json()).toEqual({ members: [{ displayName: 'Shift Lead' }] });
  await response(getReview, request(), 400);
  await response(getReview, request('GET', {}, undefined, '?version=2'), 200);
  expect(directory.reviewInvitation).toHaveBeenCalledWith(db, identity, 'bistro', { id: 'staff-1', version: 2 });
  await response(inviteStaff, request('POST', { 'Content-Type': 'text/plain' }, '{}'), 400);
  await response(inviteStaff, request('POST', {}, 'not json'), 400);
  await response(inviteStaff, request('POST', { 'Idempotency-Key': 'test-operation' }, '{"name":"Cook"}'), 201);
  expect(directory.inviteMember).toHaveBeenCalledWith(db, identity, 'bistro', { name: 'Cook' }, 'test-operation');
  await response(updateStaff, request('PATCH', { 'If-Match': 'invalid' }, '{}'), 400);
  await response(updateStaff, request('PATCH', {}, '{"active":false}'), 200);
  expect(directory.changeMember).toHaveBeenCalledWith(db, identity, 'bistro', 'staff-1', { active: false }, 2);
  directory.inviteMember.mockRejectedValue(new directory.DirectoryError(409, 'Already invited'));
  expect(await (await response(inviteStaff, request('POST', {}, '{}'), 409)).json())
    .toMatchObject({ code: 'membership_409', message: 'Already invited' });
});

test.each([
  [getSettings, changeSettings, settings.readVenueSettings, settings.saveVenueSettings, 128 * 1024],
  [getMenu, publishMenu, menu.readMenuEditor, menu.publishMenu, 1024 * 1024],
])('%p reads, validates and forwards a versioned write', async (get, put, read, save, limit) => {
  read.mockResolvedValue({ version: 2 });
  save.mockResolvedValue({ version: 3 });
  await response(get, request(), 200);
  expect(read).toHaveBeenCalledWith(db, identity, 'bistro');
  await response(put, request('PUT', { 'Content-Type': 'text/plain' }, '{}'), 400);
  await response(put, request('PUT', { 'If-Match': '2' }, '{}'), 400);
  await response(put, request('PUT'), 400);
  await response(put, request('PUT', {}, 'not json'), 400);
  await response(put, request('PUT', {}, JSON.stringify('x'.repeat(limit))), 413);
  await response(put, request('PUT', {}, '{"name":"Bistro"}'), 200);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(db, identity, 'bistro', { name: 'Bistro' }, 2);
});

test('audit forwards filters and cursor but hides internal errors', async () => {
  audit.readVenueAudit.mockResolvedValue({ events: [], nextCursor: null });
  await response(getAudit, request('GET', {}, undefined, '?category=menu&cursor=page-2&search=Everest+%2312&from=2026-12-10&to=2026-12-12'), 200);
  expect(audit.readVenueAudit).toHaveBeenCalledWith(db, identity, 'bistro', { category: 'menu', cursor: 'page-2',
    search: 'Everest #12', from: '2026-12-10', to: '2026-12-12' });
  audit.readVenueAudit.mockRejectedValueOnce(new audit.VenueAuditError(403, 'Access denied.'));
  await response(getAudit, request(), 403);
  audit.readVenueAudit.mockRejectedValueOnce(new Error('internal diagnostic'));
  expect(await (await response(getAudit, request(), 503)).json()).not.toHaveProperty('message', 'internal diagnostic');
});

test('staff mail runs only after invitation save and does not change the saved result on failure', async () => {
  const config = { from: 'test@example.test', origin };
  const invitation = { staffId: 'pending-entry', version: 1, status: 'Invited' };
  staffInvitationEmailConfig.mockReturnValue(config);
  directory.inviteMember.mockResolvedValueOnce(invitation).mockRejectedValueOnce(new directory.DirectoryError(409, 'Already invited'));
  directory.deliverStaffInvitation.mockRejectedValueOnce(new Error('provider details hidden'));
  const body = JSON.stringify({ email: 'new@example.test', role: 'cook' });
  const ok = await response(inviteStaff, request('POST', { 'Idempotency-Key': 'test-key' }, body), 201);
  expect(await ok.json()).toEqual({ ...invitation, emailDelivery: 'unconfirmed' });
  expect(directory.inviteMember).toHaveBeenCalledWith(db, identity, 'bistro', JSON.parse(body), 'test-key', config);
  expect(directory.deliverStaffInvitation).toHaveBeenCalledWith(db, identity, 'bistro', invitation, config);
  await response(inviteStaff, request('POST', { 'Idempotency-Key': 'test-key-2' }, body), 409);
  expect(directory.deliverStaffInvitation).toHaveBeenCalledTimes(1);
});

test('table and feedback QR issuance validate version and keep feedback gated', async () => {
  qr.issueTableQr.mockResolvedValue({ version: 3 });
  feedback.issueFeedbackQr.mockResolvedValue({ version: 3 });
  for (const handler of [issueTableQr, issueFeedbackQr]) {
    await response(handler, request('POST', { 'If-Match': '2' }), 400);
    await response(handler, request('POST'), 201);
  }
  expect(qr.issueTableQr).toHaveBeenCalledWith(db, identity, 'bistro', 'table-12', 2, origin, undefined, undefined);
  expect(feedback.issueFeedbackQr).toHaveBeenCalledWith(db, identity, 'bistro', 2, origin);
  feedback.feedbackEnabled.mockReturnValue(false);
  await response(issueFeedbackQr, request('POST'), 404);
});

test('table QR reprint is private and restoration checks scope, origin and bounded input', async () => {
  qr.readTableQr.mockResolvedValue({ version: 2, code: null });
  await response(getTableQr, request('GET', { 'X-Staff-Scope': 'different' }), 409);
  await response(getTableQr, request(), 200);
  expect(qr.readTableQr).toHaveBeenCalledTimes(1);
  const token = 'A'.repeat(43);
  qr.issueTableQr.mockResolvedValue({ version: 2 });
  await response(restoreTableQr, request('PATCH', { origin: 'https://other.example.test' }, token), 403);
  await response(restoreTableQr, request('PATCH', {}, 'A'.repeat(44)), 400);
  await response(restoreTableQr, request('PATCH', { 'If-Match': '2' }, token), 400);
  await response(restoreTableQr, request('PATCH', {}, token), 200);
  expect(qr.issueTableQr).toHaveBeenCalledTimes(1);
  expect(qr.issueTableQr).toHaveBeenCalledWith(db, identity, 'bistro', 'table-12', 2, origin, undefined, token);
});

test('guest service polling returns only service state on an active table code', async () => {
  qr.isTableQrToken.mockReturnValue(true);
  menu.readGuestService.mockResolvedValueOnce({ ordering: 'paused' }).mockResolvedValueOnce(null);
  const req = new Request('https://preview.example.test/api/v1/tables/example/menu?view=status');
  const first = await response(guestMenu, req, 200);
  expect(await first.json()).toEqual({ ordering: 'paused' });
  expect(first.headers.get('cache-control')).toBe('private, no-store');
  expect(menu.readGuestMenu).not.toHaveBeenCalled();
  const retired = await response(guestMenu, req, 404);
  expect(await retired.json()).toMatchObject({ code: 'table_unavailable' });
});

test.each([[guestTable, qr.resolveTableQr, { tableLabel: 'Table 12' }], [guestMenu, menu.readGuestMenu, { menu: { revision: 2 } }]])(
  '%p exposes only a current table or menu and does not cache the result', async (handler, read, value) => {
    qr.isTableQrToken.mockReturnValueOnce(false);
    await response(handler, request(), 404);
    expect(read).not.toHaveBeenCalled();
    read.mockResolvedValueOnce(null).mockResolvedValueOnce(value).mockRejectedValueOnce(new Error('unavailable'));
    await response(handler, request(), 404);
    const res = await response(handler, request(), 200);
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await res.json()).toEqual(value.menu ?? value);
    await response(handler, request(), 503);
  },
);

test('anonymous feedback stays gated, accepts JSON with a retry key, and publishes a rate-limit hint', async () => {
  feedback.feedbackEnabled.mockReturnValueOnce(false);
  await response(sendFeedback, request('POST'), 404);
  await response(sendFeedback, request('POST', { origin: 'https://another.example.test' }), 403);
  await response(sendFeedback, request('POST', { 'Content-Type': 'text/plain' }, '{}'), 400);
  await response(sendFeedback, request('POST'), 400);
  await response(sendFeedback, request('POST', {}, 'not json'), 400);
  await response(sendFeedback, request('POST', {}, JSON.stringify('x'.repeat(16 * 1024))), 413);
  feedback.submitFeedback.mockResolvedValueOnce({ received: true, reference: 'FB-000000000000000000000001' }).mockRejectedValueOnce(new feedback.FeedbackError(429, 'Try later'));
  const res = await response(sendFeedback, request('POST', { 'Idempotency-Key': 'test-retry-key' }, '{"message":"Thanks"}'), 201);
  expect(await res.json()).toEqual({ received: true, reference: 'FB-000000000000000000000001' });
  expect(feedback.submitFeedback).toHaveBeenCalledWith(db, 'test-feedback-code', 'test-retry-key', { message: 'Thanks' });
  expect((await response(sendFeedback, request('POST', {}, '{}'), 429)).headers.get('retry-after')).toBe('60');
});


test('feedback inbox uses scoped reads and retries the same reference without echoing server errors', async () => {
  const reference = 'FB-000000000000000000000001';
  inbox.readFeedbackInbox.mockResolvedValueOnce({cases:[]}).mockRejectedValueOnce(Error('internal diagnostic'));
  const found = await response(getInbox,request('GET',{},undefined,'?reference='+reference),200);
  expect(await found.json()).toEqual({cases:[]});
  expect(inbox.readFeedbackInbox).toHaveBeenCalledWith(db,identity,'bistro',reference,{view:'',cursor:'',closureEnabled:false});
  const unavailable=await response(getInbox,request(),503);
  expect(await unavailable.json()).not.toHaveProperty('message','internal diagnostic');
  inbox.readFeedbackInbox.mockResolvedValueOnce({cases:[],nextCursor:null});
  await response(getInbox,request('GET',{},undefined,'?view=attention&cursor=test'),200);
  expect(inbox.readFeedbackInbox).toHaveBeenLastCalledWith(db,identity,'bistro','',{view:'attention',cursor:'test'});
  inbox.retryFeedbackNotification.mockResolvedValueOnce({accepted:true});
  const queued=await response(retryNotification,request('POST',{'Idempotency-Key':'synthetic-retry'}),202);
  expect(await queued.json()).toEqual({accepted:true});
  expect(inbox.retryFeedbackNotification).toHaveBeenCalledWith(db,identity,'bistro',reference,'synthetic-retry');
});


test('feedback case updates require current staff scope, same origin and a quoted revision', async () => {
  const reference = 'FB-000000000000000000000001';
  const payload = { kind:'assign', assigneeId:null, assigneeVersion:null };
  const body = JSON.stringify(payload);
  const changed = await response(editFeedbackCase, request('PATCH', { 'X-Staff-Scope':'other' }, body), 409);
  expect(changed.headers.get('X-Staff-Scope-Changed')).toBe('1');
  await response(editFeedbackCase,request('PATCH',{origin:'https://elsewhere.example.test'},body),403);
  await response(editFeedbackCase,request('PATCH',{'If-Match':'2'},body),400);
  await response(editFeedbackCase,request('PATCH',{'Content-Type':'text/plain'},body),400);
  await response(editFeedbackCase,request('PATCH',{},'{'),400);
  expect(updateFeedbackCase).not.toHaveBeenCalled();
  updateFeedbackCase.mockResolvedValueOnce({state:'new',caseVersion:3});
  expect(await (await response(editFeedbackCase,request('PATCH',{},body),200)).json()).toEqual({state:'new',caseVersion:3});
  expect(updateFeedbackCase).toHaveBeenCalledWith(db,identity,'bistro',reference,2,payload,undefined);
});

test('runner assignment API forwards scoped reads and a versioned same-origin update', async () => {
  assignments.readRunnerAssignments.mockResolvedValue({tables:[]});
  await response(getAssignments,request(),200);
  expect(assignments.readRunnerAssignments).toHaveBeenCalledWith(db,identity,'bistro');
  await response(saveAssignment,request('PUT',{'Content-Type':'text/plain'},'{}'),400);
  await response(saveAssignment,request('PUT',{'If-Match':'invalid'},'{}'),400);
  await response(saveAssignment,request('PUT'),400);
  await response(saveAssignment,request('PUT',{},'not json'),400);
  await response(saveAssignment,request('PUT',{},JSON.stringify('x'.repeat(1024))),413);
  assignments.updateRunnerAssignment.mockResolvedValueOnce({version:3});
  const changed=await response(saveAssignment,request('PUT',{},'{"runnerId":null,"runnerVersion":null}'),200);
  expect(await changed.json()).toEqual({version:3});
  expect(assignments.updateRunnerAssignment).toHaveBeenCalledWith(db,identity,'bistro','table-12',{runnerId:null,runnerVersion:null},2);
});


test('saving an unchanged active Runner returns the membership at the same revision', async () => {
  const membership={ staffId:'staff-1', role:'runner', active:true, version:2 };
  directory.changeMember.mockResolvedValueOnce(membership);
  const result=await response(updateStaff,request('PATCH',{},'{"active":true,"role":"runner"}'),200);
  expect(await result.json()).toEqual(membership);
  expect(directory.changeMember).toHaveBeenCalledWith(db,identity,'bistro','staff-1',{active:true,role:'runner'},2);
});


test('manual feedback send is blocked outside Preview and requires a same-origin request', async () => {
  const env = { ...process.env, VERCEL_ENV: 'production', FEEDBACK_PREVIEW_SEND_ENABLED: 'true',
    FEEDBACK_PREVIEW_RECIPIENT: 'qa@example.test' };
  const replaced = jest.replaceProperty(process, 'env', env);
  try {
    await response(sendPreviewNotification, request('POST'), 404);
    expect(inbox.sendPreviewFeedbackNotification).not.toHaveBeenCalled();
    env.VERCEL_ENV = 'preview';
    await response(sendPreviewNotification, request('POST', { origin: 'https://wrong.example.test' }), 403);
    delete env.RESEND_API_KEY;
    await response(sendPreviewNotification, request('POST'), 503);
    env.RESEND_API_KEY = 'synthetic-resend-value';
    env.FEEDBACK_EMAIL_FROM = 'sender@example.test';
    inbox.sendPreviewFeedbackNotification.mockResolvedValueOnce({ processed: true });
    const result = await response(sendPreviewNotification, request('POST'), 200);
    expect(await result.json()).toEqual({ processed: true });
    expect(inbox.sendPreviewFeedbackNotification).toHaveBeenCalledTimes(1);
    expect(inbox.sendPreviewFeedbackNotification).toHaveBeenCalledWith(db, identity, 'bistro',
      'FB-000000000000000000000001', expect.objectContaining({ allowedRecipient: 'qa@example.test', send: expect.any(Function) }));
  } finally {
    replaced.restore();
  }
});

test('guest cart review validates current table and service before returning a read-only quote', async () => {
  const body = JSON.stringify({ revision: 2, totalCents: 1450, lines: [{ id: 'momo', quantity: 1, unitPriceCents: 1450 }] });
  qr.isTableQrToken.mockReturnValueOnce(false);
  await response(guestCartReview, request('POST', {}, body), 404);
  await response(guestCartReview, request('POST', { origin: 'https://different.example.test' }, body), 403);
  await response(guestCartReview, request('POST', { 'Content-Type': 'text/plain' }, body), 400);
  await response(guestCartReview, request('POST', {}, 'not json'), 400);
  await response(guestCartReview, request('POST', {}, JSON.stringify('x'.repeat(97 * 1024))), 413);
  expect(menu.readGuestMenu).not.toHaveBeenCalled();
  const current = { revision: 2, currency: 'AUD', categories: [],
    items: [{ id: 'momo', name: 'Momo', priceCents: 1450 }] };
  menu.readGuestMenu.mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ menu: current, ordering: 'paused' })
    .mockResolvedValueOnce({ menu: { ...current, items: [] }, ordering: 'open' })
    .mockResolvedValueOnce({ menu: current, ordering: 'open' })
    .mockRejectedValueOnce(new Error('internal database diagnostic'));
  await response(guestCartReview, request('POST', {}, body), 404);
  expect(await (await response(guestCartReview, request('POST', {}, body), 409)).json()).toEqual({ kind: 'blocked', reason: 'paused' });
  const changed = await (await response(guestCartReview, request('POST', {}, body), 409)).json();
  expect(changed).toMatchObject({ kind: 'changed', totalCents: 0, changes: [{ id: 'momo', kind: 'unavailable' }] });
  expect(await (await response(guestCartReview, request('POST', {}, body), 200)).json()).toEqual({
    kind: 'ready', revision: 2, currency: 'AUD', totalCents: 1450,
  });
  expect(await (await response(guestCartReview, request('POST', {}, body), 503)).text()).not.toContain('diagnostic');
  expect(menu.readGuestMenu).toHaveBeenCalledWith(db, 'test-table-code', expect.any(Date), true);
});

test('venue creation passes the source, authenticated identity and retry key', async () => {
  settings.createVenue.mockResolvedValue({ id: 'new-venue' });
  const result = await response(provision, request('POST', { 'Idempotency-Key': 'retry' }, '{"name":"New"}'), 201);
  expect(settings.createVenue).toHaveBeenCalledWith(db, identity, 'bistro', { name: 'New' }, 'retry');
  expect(await result.json()).toEqual({ id: 'new-venue' });
});

test('station check-ins accept a streamed empty POST but reject body bytes or a wrong origin', async () => {
  const params = { params: Promise.resolve({ venueId: 'bistro', stationId: 'grill' }) };
  reportStationHeartbeat.mockResolvedValueOnce({ lastSeenAt: '2026-12-16T00:00:00.000Z' });
  const empty = new Request(origin + '/api/v1/example', { method: 'POST', body: '',
    headers: { origin, 'X-Staff-Scope': 'current-venue-scope' } });
  const ok = await stationHeartbeat(empty, params);
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ lastSeenAt: '2026-12-16T00:00:00.000Z' });
  expect((await stationHeartbeat(request('POST', {}, '{}'), params)).status).toBe(400);
  expect((await stationHeartbeat(request('POST', { origin: 'https://other.example.test' }), params)).status).toBe(403);
  expect(reportStationHeartbeat).toHaveBeenCalledTimes(1);
});

test('order transfer uses the exact venue scope and same origin; loading never moves an order', async () => {
  const input = { from: 'a'.repeat(24), to: 'b'.repeat(24), version: 0, settingsVersion: 2 };
  const orderId = 'c'.repeat(24);
  const runPut = (headers, body = JSON.stringify(input)) => confirmTransfer(request('PUT', headers, body), context({ orderId }));
  readOrderTransfer.mockResolvedValueOnce({ reference: 'QA-MOVE' });
  const get = await response(prepareTransfer, request('GET', {}, undefined, '?reference=QA-MOVE'), 200);
  expect(await get.json()).toEqual({ reference: 'QA-MOVE' });
  expect(readOrderTransfer).toHaveBeenCalledWith(db, identity, 'bistro', 'QA-MOVE');
  expect(transferOrder).not.toHaveBeenCalled();
  expect((await runPut({ origin: 'https://other.example.test' })).status).toBe(403);
  const stale = await runPut({ 'X-Staff-Scope': 'old-venue-scope' });
  expect(stale.status).toBe(409);
  expect(stale.headers.get('X-Staff-Scope-Changed')).toBe('1');
  expect((await runPut({ 'Content-Type': 'text/plain' })).status).toBe(400);
  expect((await runPut({}, '{broken')).status).toBe(400);
  expect(transferOrder).not.toHaveBeenCalled();
  transferOrder.mockResolvedValueOnce({ reference: 'QA-MOVE' });
  const ok = await runPut({});
  expect(ok.status).toBe(200);
  expect(ok.headers.get('cache-control')).toBe('private, no-store');
  expect(transferOrder).toHaveBeenCalledWith(db, identity, 'bistro', orderId, input);
});

test('order lookup requires a current staff scope and returns only a private read response', async () => {
  cookies.mockResolvedValueOnce({ get: () => undefined });
  await response(lookupOrders, request(), 401);
  const stale = await response(lookupOrders, request('GET', { 'X-Staff-Scope': 'old' }), 409);
  expect(stale.headers.get('X-Staff-Scope-Changed')).toBe('1');
  expect(readOrderLookup).not.toHaveBeenCalled();
  readOrderLookup.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new OrderLookupError(403, 'Restricted'))
    .mockRejectedValueOnce(Error('private connector detail'));
  const found = await response(lookupOrders, request('GET', {}, undefined, '?reference=ORD-1'), 200);
  expect(await found.json()).toEqual({ rows: [] });
  expect(readOrderLookup).toHaveBeenCalledWith(db, identity, 'bistro', new URLSearchParams('reference=ORD-1'));
  await response(lookupOrders, request(), 403);
  const unavailable = await response(lookupOrders, request(), 503);
  expect(await unavailable.text()).not.toContain('private connector detail');
});

test('cancellation lookup is private and cancellation POST requires the same origin and staff scope', async () => {
  const orderId = '1'.repeat(24);
  const token = '00000000-0000-4000-8000-000000000001';
  const input = { ticketId: '2'.repeat(24), expectedVersion: 1, quantity: 1, sourceStage: 'ready', reason: 'guest' };
  const headers = { 'Idempotency-Key': token };
  const post = overrides => submitCancellation(request('POST', { ...headers, ...overrides }, JSON.stringify(input)), context({ orderId }));
  readOrderCancellation.mockResolvedValueOnce({ reference: 'QA-CANCEL' });
  await response(prepareCancellation, request('GET', {}, undefined, '?reference=QA-CANCEL'), 200);
  expect(readOrderCancellation).toHaveBeenCalledWith(db, identity, 'bistro', 'QA-CANCEL');
  expect((await post({ origin: 'https://other.example.test' })).status).toBe(403);
  expect((await post({ 'X-Staff-Scope': 'old' })).status).toBe(409);
  expect(cancelUnserved).not.toHaveBeenCalled();
  cancelUnserved.mockResolvedValueOnce({ refundState: 'awaiting_decision' });
  const done = await post({});
  expect(done.status).toBe(200);
  expect(done.headers.get('cache-control')).toBe('private, no-store');
  expect(cancelUnserved).toHaveBeenCalledWith(db, identity, 'bistro', orderId, token, input);
});

test('refund ledger reads are private and writes require the same origin and staff scope', async () => {
  cookies.mockResolvedValueOnce({ get: () => undefined });
  await response(listRefundDecisions, request(), 401);
  const decisionId = '1'.repeat(64);
  const key = '00000000-0000-4000-8000-000000000001';
  const input = { action: 'close', version: 0, reason: 'duplicate' };
  const post = overrides => saveRefundDecision(request('POST', { 'Idempotency-Key': key, ...overrides }, JSON.stringify(input)),
    context({ decisionId }));
  readRefundDecisions.mockResolvedValueOnce({ rows: [] });
  await response(listRefundDecisions, request('GET', {}, undefined, '?state=closed'), 200);
  expect(readRefundDecisions).toHaveBeenCalledWith(db, identity, 'bistro', new URLSearchParams('state=closed'), origin);
  expect((await post({ origin: 'https://other.example.test' })).status).toBe(403);
  expect((await post({ 'X-Staff-Scope': 'old' })).status).toBe(409);
  expect(actOnRefundDecision).not.toHaveBeenCalled();
  actOnRefundDecision.mockRejectedValueOnce(new RefundDecisionError(403, 'Disabled'));
  expect((await post({})).status).toBe(403);
  expect(actOnRefundDecision).toHaveBeenCalledWith(db, identity, 'bistro', decisionId, key, input, origin);
  actOnRefundDecision.mockResolvedValueOnce({ state: 'closed' });
  const result = await post({});
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toBe('private, no-store');
});

test('offline replay requires a current staff session and a same-origin bounded JSON request', async () => {
  const input = { deviceId: 'test-device', actions: [] };
  const run = overrides => submitOfflineReplay(request('POST', overrides, JSON.stringify(input)), context());
  cookies.mockResolvedValueOnce({ get: () => undefined });
  expect((await run({})).status).toBe(401);
  expect((await run({ origin: 'https://other.example.test' })).status).toBe(403);
  expect((await run({ 'X-Staff-Scope': 'old-scope' })).status).toBe(409);
  expect(replayOfflineActions).not.toHaveBeenCalled();
  const large = await submitOfflineReplay(request('POST', {}, JSON.stringify({ data: 'x'.repeat(9500) })), context());
  expect(large.status).toBe(413);
  replayOfflineActions.mockResolvedValueOnce({ results: [] });
  const reply = await run({});
  expect(reply.status).toBe(200);
  expect(reply.headers.get('cache-control')).toBe('private, no-store');
  expect(replayOfflineActions).toHaveBeenCalledWith(db, identity, 'bistro', input);
});

test('guest contact reveal requires current explicit scope, same origin and exact case revision, and is never cached', async () => {
  const noScope = request('POST');
  noScope.headers.delete('X-Staff-Scope');
  const missing = await response(showContact, noScope, 409);
  expect(missing.headers.get('X-Staff-Scope-Changed')).toBe('1');
  await response(showContact, request('POST', { 'X-Staff-Scope': 'stale-session' }), 409);
  await response(showContact, request('POST', { origin: 'https://other.example.test' }), 403);
  await response(showContact, request('POST', { 'If-Match': '2' }), 400);
  expect(revealFeedbackContact).not.toHaveBeenCalled();
  revealFeedbackContact.mockResolvedValue({ email: 'synthetic@example.invalid' });
  const result = await response(showContact, request('POST'), 200);
  expect(result.headers.get('Referrer-Policy')).toBe('no-referrer');
  expect(await result.json()).toEqual({ email: 'synthetic@example.invalid' });
  expect(revealFeedbackContact).toHaveBeenCalledWith(db, identity, 'bistro', 'FB-000000000000000000000001', 2);
  revealFeedbackContact.mockRejectedValue(new inbox.FeedbackInboxError(403, 'Contact is unavailable.'));
  expect(await (await response(showContact, request('POST'), 403)).json()).toEqual({ message: 'Contact is unavailable.' });
});

test('venue endpoints reject absent scope before reading or changing a different workspace', async () => {
  for (const [handler, method] of [[getMenu, 'GET'], [getAudit, 'GET'], [listStaff, 'GET'], [changeSettings, 'PUT'],
    [getAssignments, 'GET'], [getInbox, 'GET'], [issueFeedbackQr, 'POST'], [inviteStaff, 'POST']]) {
    const req = request(method);
    req.headers.delete('X-Staff-Scope');
    const result = await response(handler, req, 409);
    expect(result.headers.get('X-Staff-Scope-Changed')).toBe('1');
  }
  expect(staffDatabase).not.toHaveBeenCalled();
});

test('membership changes reject missing concurrency controls', async () => {
  const req = request('PATCH', {}, '{"active":false}');
  req.headers.delete('If-Match');
  await response(updateStaff, req, 400);
  expect(directory.changeMember).not.toHaveBeenCalled();
});
