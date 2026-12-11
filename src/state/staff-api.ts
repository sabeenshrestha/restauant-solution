import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';

export type Member = {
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
  tagTypes: ['Directory'],
  endpoints: build => ({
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
    inviteMember: build.mutation<unknown, SaveRequest & { key: string }>({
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
