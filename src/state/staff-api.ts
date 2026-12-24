import type { SyncConflict, SyncConflictPage, SyncMode, SyncReason } from './sync-conflict-types';
import type { OfflineEdit, OfflineResult } from './service-offline-types';
import type { RefundAction, RefundLedger, RefundState } from './refund-decision-types';
import type { CancellationInput, CancellationOrder, CancellationResult } from './service-queue-types';
import type { LookupFilters, LookupOptions, LookupResults } from './order-lookup-types';
import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import type { FloorRequests } from './floor-request-types';
import { queueLifetime, type ExpediterOrder, type ServiceAction, type ServiceQueue, type TransferOrder, type TransferInput, type TransferResult } from './service-queue-types.ts';
import type { AssignmentInput, VenueAssignments } from './runner-assignment-types';
import type { OrderingControl } from './ordering-control-types';
import type { FeedbackCaseUpdate, FeedbackInbox, FeedbackStateFilter } from './feedback-types';
import type { AuditCategory, AuditFilters, AuditPage } from './venue-audit-types';
import type { MenuEditorData, MenuInput } from './menu-types';
import type { VenueSettings, VenueSettingsInput } from './venue-settings-types';

export type Member = {
  name?: string;
  nameVersion?: number;
  invitationAddress?: string;
  ownMembership?: boolean;
  recentActions?: { title: string; at: string; icon: 'flame' | 'check' | 'clock' }[];
  staffId: string;
  role: string;
  status: string;
  displayLabel: string;
  version: number;
  reviewEmail?: string;
  pendingReplacement?: boolean;
  superseded?: boolean;
  needsReconciliation?: boolean;
  formerEmployee?: boolean;
};
export type Review = { id: string; version: number };
export type Candidate = Omit<Member, 'displayLabel'> & { name: string; venueStaffRef: string };
type ReviewOptions = { email: string; role: string; review: Review; returningMembers: Candidate[] };
type TableQrCode = { url: string, image: string, version: number };
const tableQrPath = (venue: string, table: string) => `venues/${encodeURIComponent(venue)}/tables/${encodeURIComponent(table)}/qr`;
type Shift = { version: number; clockedIn: boolean; at?: string };
const shiftPath = (venue: string) => `venues/${encodeURIComponent(venue)}/service/shift`;
type SaveRequest = { venue: string; payload: string };
const membersPath = (venue: string) => `venues/${encodeURIComponent(venue)}/members`;
const directoryTag = (venue: string) => ({ type: 'Directory' as const, id: venue });

const request = fetchBaseQuery({
  baseUrl: '/api/v1/',
  cache: 'no-store',
  prepareHeaders(headers, { extra }) {
    if (typeof extra === 'string') headers.set('X-Staff-Scope', extra);
    return headers;
  },
});

export const staffApi = createApi({
  reducerPath: 'staffApi',
  async baseQuery(args, api, options) {
    const result = await request(args, api, options);
    // Another tab can change the session cookie while this store is still mounted.
    if (typeof window !== 'undefined' && (result.error?.status === 401 ||
        result.meta?.response?.headers.get('X-Staff-Scope-Changed') === '1')) {
      window.location.reload();
    }
    return result;
  },
  refetchOnReconnect: true,
  refetchOnFocus: true,
  tagTypes: ['Shift', 'Directory', 'VenueSettings', 'Menu', 'FeedbackInbox', 'OrderingControl', 'RunnerAssignments', 'ServiceQueue'],
  endpoints: build => ({
    myShift: build.query<Shift, string>({
      query: shiftPath,
      providesTags: (_result, _error, venue) => [{ type: 'Shift', id: venue }],
      keepUnusedDataFor: 0,
    }),
    recordShift: build.mutation<Shift, { venue: string; version: number; clockedIn: boolean }>({
      query: ({ venue, ...body }) => ({ url: shiftPath(venue), method: 'POST', body }),
      invalidatesTags: (_result, _error, { venue }) => [{ type: 'Shift', id: venue }, directoryTag(venue)],
    }),
    floorRequests: build.query<FloorRequests, string>({
      query: venue => `venues/${encodeURIComponent(venue)}/requests`,
      keepUnusedDataFor: 0,
    }),
    advanceFloorRequest: build.mutation<{ state: 'claimed' | 'completed' }, { venue: string; id: string; action: 'claim' | 'complete' }>({
      query: ({ venue, id, action }) => ({ url: `venues/${encodeURIComponent(venue)}/requests/${encodeURIComponent(id)}`,
        method: 'PATCH', body: { action } }),
    }),
    serviceQueue: build.query<ServiceQueue & { startedAt: number }, string>({
      async queryFn(venue, api, _options, fetchPage) {
        // Measure elapsed time on this device, including all pages and network delay.
        const startedAt = performance.now();
        const url = `venues/${encodeURIComponent(venue)}/service/queue`;
        const first = await fetchPage({ url, timeout: 6500 });
        if (first.error) return { error: first.error };
        const snapshot = first.data as ServiceQueue;
        let page = snapshot;
        const seen = new Set<string>();
        const rows = new Map(snapshot.rows.map(row => [row.ticketId, row]));
        while (page.truncated) {
          const cursor = page.nextCursor;
          if (!cursor || seen.has(cursor) || api.signal.aborted || performance.now() - startedAt >= queueLifetime)
            return { error: { status: 'CUSTOM_ERROR', error: 'Incomplete service queue' } };
          seen.add(cursor);
          const next = await fetchPage({ url, params: { cursor }, timeout: 6500 });
          if (next.error) return { error: next.error };
          page = next.data as ServiceQueue;
          if (page.role !== snapshot.role || page.acknowledgementWarningMinutes !== snapshot.acknowledgementWarningMinutes)
            return { error: { status: 409, data: { message: 'Service queue settings changed' } } };
          // A cook ticket can move from active to completed between requests.
          for (const row of page.rows) rows.set(row.ticketId, row);
        }
        return { data: { ...snapshot, startedAt, rows: [...rows.values()], truncated: false, nextCursor: undefined } };
      },
      providesTags: (_result, _error, venue) => [{ type: 'ServiceQueue', id: venue }],
      keepUnusedDataFor: 0,
    }),
    expediterOrder: build.query<ExpediterOrder, { venue: string; reference: string }>({
      query: ({ venue, reference }) => ({ url: `venues/${encodeURIComponent(venue)}/service/expediter`, params: { reference } }),
      keepUnusedDataFor: 0,
    }),
    orderLookupOptions: build.query<LookupOptions, string>({
      query: venue => `venues/${encodeURIComponent(venue)}/orders`, keepUnusedDataFor: 0,
    }),
    lookupOrders: build.query<LookupResults, { venue: string; filters: LookupFilters }>({
      query: ({ venue, filters }) => ({ url: `venues/${encodeURIComponent(venue)}/orders`, params: filters }),
      keepUnusedDataFor: 0,
    }),
    syncConflicts: build.query<SyncConflictPage, { venue: string; state: 'open' | 'resolved'; id?: string; cursor?: string }>({
      query: ({ venue, ...params }) => ({ url: `venues/${encodeURIComponent(venue)}/service/conflicts`, params }),
      keepUnusedDataFor: 0,
    }),
    resolveSyncConflict: build.mutation<SyncConflict, { venue: string; id: string; review: string; mode: SyncMode; reason: SyncReason }>({
      query: ({ venue, id, ...body }) => ({ url: `venues/${encodeURIComponent(venue)}/service/conflicts/${encodeURIComponent(id)}/resolution`,
        method: 'POST', body }),
      invalidatesTags: (_result, _error, { venue }) => [{ type: 'ServiceQueue', id: venue }],
    }),
    refundDecisions: build.query<RefundLedger, { venue: string; state: RefundState; cursor?: string; selected?: string }>({
      query: ({ venue, ...params }) => ({ url: `venues/${encodeURIComponent(venue)}/refund-decisions`, params }),
      keepUnusedDataFor: 0,
    }),
    actOnRefundDecision: build.mutation<{ id: string; state: RefundState; version: number },
      { venue: string; id: string; key: string; body: RefundAction }>({
        query: ({ venue, id, key, body }) => ({ url: `venues/${encodeURIComponent(venue)}/refund-decisions/${encodeURIComponent(id)}`,
          method: 'POST', headers: { 'Idempotency-Key': key }, body }),
      }),
    orderCancellation: build.query<CancellationOrder, { venue: string; reference: string }>({
      query: ({ venue, reference }) => ({ url: `venues/${encodeURIComponent(venue)}/service/cancellation`, params: { reference } }),
      keepUnusedDataFor: 0,
    }),
    cancelUnserved: build.mutation<CancellationResult, { venue: string; orderId: string; key: string; body: CancellationInput }>({
      query: ({ venue, orderId, key, body }) => ({
        url: `venues/${encodeURIComponent(venue)}/orders/${encodeURIComponent(orderId)}/cancellations`,
        method: 'POST', headers: { 'Idempotency-Key': key }, body,
      }),
      invalidatesTags: (_result, _error, { venue }) => [{ type: 'ServiceQueue', id: venue }],
    }),
    orderTransfer: build.query<TransferOrder, { venue: string; reference: string }>({
      query: ({ venue, reference }) => ({ url: `venues/${encodeURIComponent(venue)}/service/transfer`, params: { reference } }),
      keepUnusedDataFor: 0,
    }),
    transferOrder: build.mutation<TransferResult, { venue: string; orderId: string; body: TransferInput }>({
      query: ({ venue, orderId, body }) => ({
        url: `venues/${encodeURIComponent(venue)}/orders/${encodeURIComponent(orderId)}/table`, method: 'PUT', body,
      }),
      invalidatesTags: (_result, _error, { venue }) => [{ type: 'ServiceQueue', id: venue }],
    }),
    reportStationHeartbeat: build.mutation<{ lastSeenAt: string }, { venue: string; stationId: string }>({
      query: ({ venue, stationId }) => ({
        url: `venues/${encodeURIComponent(venue)}/stations/${encodeURIComponent(stationId)}/heartbeat`, method: 'POST',
      }),
    }),
    replayOfflineService: build.mutation<{ results: OfflineResult[]; resolvedIds?: string[] },
      { venue: string; deviceId: string } & ({ conflictIds: string[] } |
        { actions: Pick<OfflineEdit, 'body' | 'occurredAt' | 'dependsOn'>[] })>({
        query: ({ venue, ...body }) => ({ url: `venues/${encodeURIComponent(venue)}/service/replay-batches`,
          method: 'POST', body, timeout: 10000 }),
        invalidatesTags: (_result, _error, input) => 'actions' in input ? [{ type: 'ServiceQueue', id: input.venue }] : [],
      }),
    submitServiceAction: build.mutation<{ version: number; replayed: boolean }, { venue: string; body: ServiceAction }>({
      query: ({ venue, body }) => ({ url: `venues/${encodeURIComponent(venue)}/service/actions`, method: 'POST', body }),
      invalidatesTags: (_result, _error, { venue }) => [{ type: 'ServiceQueue', id: venue }],
    }),
    menuEditor: build.query<MenuEditorData, string>({
      query: venue => `venues/${encodeURIComponent(venue)}/menu`,
      providesTags: (_result, _error, venue) => [{ type: 'Menu', id: venue }],
    }),
    publishMenu: build.mutation<MenuEditorData, { venue: string; revision: number; body: MenuInput }>({
      query: ({ venue, revision, body }) => ({
        url: `venues/${encodeURIComponent(venue)}/menu`, method: 'PUT', body,
        headers: { 'If-Match': `"${revision}"` },
      }),
      invalidatesTags: (_result, error, { venue }) => !error ? [{ type: 'Menu', id: venue }] : [],
    }),
    orderingControl: build.query<OrderingControl, string>({
      query: venue => `venues/${encodeURIComponent(venue)}/ordering`,
      providesTags: (_result, _error, venue) => [{ type: 'OrderingControl', id: venue }],
    }),
    updateOrderingControl: build.mutation<OrderingControl, { venue: string; paused: boolean; version: number }>({
      query: ({ venue, paused, version }) => ({
        url: `venues/${encodeURIComponent(venue)}/ordering`, method: 'PUT', body: { paused },
        headers: { 'If-Match': `"${version}"` },
      }),
      invalidatesTags: (_result, error, { venue }) => !error ? [{ type: 'OrderingControl', id: venue }] : [],
    }),
    venueSettings: build.query<VenueSettings, string>({
      query: venue => `venues/${encodeURIComponent(venue)}/settings`,
      providesTags: (_result, _error, venue) => [{ type: 'VenueSettings', id: venue }],
    }),
    createVenue: build.mutation<{ id: string }, { venue: string; key: string; body: VenueSettingsInput }>({
      query: ({ venue, key, body }) => ({
        url: `venues/${encodeURIComponent(venue)}/venue-provisions`, method: 'POST', body,
        headers: { 'Idempotency-Key': key },
      }),
    }),
    saveVenueSettings: build.mutation<VenueSettings, { venue: string; version: number; body: VenueSettingsInput }>({
      query: ({ venue, version, body }) => ({
        url: `venues/${encodeURIComponent(venue)}/settings`, method: 'PUT', body,
        headers: { 'If-Match': `"${version}"` },
      }),
      invalidatesTags: (_result, error, { venue }) => !error ? [{ type: 'VenueSettings', id: venue }, { type: 'ServiceQueue', id: venue }] : [],
    }),
    runnerAssignments: build.query<VenueAssignments, string>({
      query: venue => `venues/${encodeURIComponent(venue)}/tables/assignments`,
      providesTags: (_result, _error, venue) => [{ type: 'RunnerAssignments', id: venue }],
    }),
    assignRunner: build.mutation<{ version: number }, { venue: string; table: string; version: number; body: AssignmentInput }>({
      query: ({ venue, table, version, body }) => ({
        url: `venues/${encodeURIComponent(venue)}/tables/${encodeURIComponent(table)}/assignment`,
        method: 'PUT', body, headers: { 'If-Match': `"${version}"` },
      }),
      invalidatesTags: (_result, error, { venue }) =>
        !error || error.status === 409 ? [{ type: 'RunnerAssignments', id: venue }, { type: 'ServiceQueue', id: venue }] : [],
    }),
    feedbackInbox: build.query<FeedbackInbox, { venue: string; reference: string; view?: 'attention'; cursor?: string; state?: FeedbackStateFilter }>({
      query: ({ venue, reference, view, cursor, state }) => ({
        url: `venues/${encodeURIComponent(venue)}/feedback`,
        params: reference ? { reference } : { ...(view ? { view } : state && { state }), ...(cursor && { cursor }) },
      }),
      providesTags: (_result, _error, { venue }) => [{ type: 'FeedbackInbox', id: venue }],
      keepUnusedDataFor: 0,
    }),
    updateFeedbackCase: build.mutation<{ caseVersion: number; state: string }, {
      venue: string; reference: string; version: number; body: FeedbackCaseUpdate;
    }>({
      query: ({ venue, reference, version, body }) => ({
        url: `venues/${encodeURIComponent(venue)}/feedback/${encodeURIComponent(reference)}`,
        method: 'PATCH', headers: { 'If-Match': `"${version}"` }, body,
      }),
      invalidatesTags: (_result, _error, { venue }) => [{ type: 'FeedbackInbox', id: venue }],
    }),
    retryFeedbackNotification: build.mutation<{ accepted: boolean }, { venue: string; reference: string; key: string }>({
      query: ({ venue, reference, key }) => ({
        url: `venues/${encodeURIComponent(venue)}/feedback/${encodeURIComponent(reference)}/notification-retries`,
        method: 'POST', headers: { 'Idempotency-Key': key },
      }),
      invalidatesTags: (_result, error, { venue }) => !error ? [{ type: 'FeedbackInbox', id: venue }] : [],
    }),
    sendPreviewFeedback: build.mutation<{ processed: boolean }, { venue: string; reference: string }>({
      query: ({ venue, reference }) => ({
        url: `venues/${encodeURIComponent(venue)}/feedback/${encodeURIComponent(reference)}/preview-notifications`,
        method: 'POST',
      }),
      invalidatesTags: (_result, _error, { venue }) => [{ type: 'FeedbackInbox', id: venue }],
    }),
    tableQr: build.query<{ version: number, code: TableQrCode | null }, { venue: string, table: string }>({
      query: ({ venue, table }) => tableQrPath(venue, table),
      keepUnusedDataFor: 0,
    }),
    issueTableQr: build.mutation<TableQrCode,
      { venue: string, table: string, revision: number, restoreToken?: string }>({
      query: ({ venue, table, revision, restoreToken }) => ({
        url: tableQrPath(venue, table),
        method: restoreToken ? 'PATCH' : 'POST', body: restoreToken,
        headers: { 'If-Match': `"${revision}"` },
      }),
    }),
    venueAudit: build.query<AuditPage, { venue: string; category: AuditCategory; cursor: string } & AuditFilters>({
      query: ({ venue, category, cursor, search, from, to }) => ({
        url: `venues/${encodeURIComponent(venue)}/audit`, params: { category, cursor, search, from, to },
      }),
      keepUnusedDataFor: 0,
    }),
    issueFeedbackQr: build.mutation<{ image: string; version: number }, { venue: string; version: number }>({
      query: ({ venue, version }) => ({
        url: `venues/${encodeURIComponent(venue)}/feedback-qr`, method: 'POST',
        headers: { 'If-Match': `"${version}"` },
      }),
    }),
    directory: build.query<Member[], string>({
      query: membersPath,
      providesTags: (_result, _error, venue) => [directoryTag(venue)],
    }),
    invitationReview: build.query<ReviewOptions, { venue: string; staffId: string; version: number }>({
      query: ({ venue, staffId, version }) => ({
        url: `${membersPath(venue)}/${encodeURIComponent(staffId)}/review`, params: { version },
      }),
      keepUnusedDataFor: 0,
    }),
    inviteMember: build.mutation<{ emailDelivery?: 'accepted' | 'not_sent' | 'unconfirmed' }, SaveRequest & { key: string }>({
      query: ({ venue, key, payload }) => ({
        url: membersPath(venue), method: 'POST', body: payload,
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      }),
      invalidatesTags: (_result, error, { venue }) => !error || error.status === 409 ? [directoryTag(venue)] : [],
    }),
    changeMember: build.mutation<unknown, SaveRequest & { staffId: string; version: number }>({
      query: ({ venue, staffId, version, payload }) => ({
        url: `${membersPath(venue)}/${encodeURIComponent(staffId)}`, method: 'PATCH', body: payload,
        headers: { 'Content-Type': 'application/json', 'If-Match': `"${version}"` },
      }),
      invalidatesTags: (_result, error, { venue }) => !error || error.status === 409 ? [directoryTag(venue)] : [],
    }),
  }),
});
