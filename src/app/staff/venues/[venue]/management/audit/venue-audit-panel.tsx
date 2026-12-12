'use client';

import { useState } from 'react';
import type { AuditCategory } from '../../../../../../state/venue-audit-types';
import { staffApi } from '../../../../../../state/staff-api';

function message(error: unknown) {
  if (error && typeof error === 'object' && 'data' in error && error.data && typeof error.data === 'object' &&
      'message' in error.data && typeof error.data.message === 'string') return error.data.message;
  return 'Couldn’t load audit history. Try again.';
}

export function VenueAuditPanel({ venue }: { venue: string }) {
  const [category, setCategory] = useState<AuditCategory>('');
  const [pages, setPages] = useState(['']);
  const query = staffApi.useVenueAuditQuery({ venue, category, cursor: pages.at(-1) ?? '' });
  const data = !query.isError ? query.currentData : undefined;
  const older = data?.nextCursor;
  const time = new Intl.DateTimeFormat('en-AU', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: data?.timeZone ?? 'Australia/Sydney',
  });
  return <section className="directory" aria-label="Venue audit events">
    <p>Read-only history. Times are shown in the venue’s time zone.</p>
    <label>Event type
      <select value={category} onChange={event => {
        setCategory(event.target.value as AuditCategory);
        setPages(['']);
      }}>
        <option value="">All recorded events</option>
        <option value="settings">Venue settings</option>
        <option value="staff">Staff access</option>
        <option value="qr">Feedback QR codes</option>
        <option value="menu">Menu and prices</option>
        <option value="ordering">Ordering controls</option>
        <option value="assignments">Runner assignments</option>
      </select>
    </label>
    <p>
      <button type="button" onClick={() => {
        if (pages.length > 1) setPages(['']); else void query.refetch();
      }} disabled={query.isFetching}>Refresh latest events</button>
    </p>
    {query.isFetching && !data && <p role="status">Loading audit events…</p>}
    {query.isError && <p role="alert">{message(query.error)}</p>}
    {data?.events.length === 0 && <p>No audit events match this filter.</p>}
    {data && data.events.length > 0 && <ul>{data.events.map(event => <li key={event.id} style={{ overflowWrap: 'anywhere' }}>
      <h2>{event.action}</h2>
      <p>{event.actor} ({event.role} at the time) · <time dateTime={event.at}>{time.format(new Date(event.at))}</time></p>
      {event.target && <p>Staff entry: {event.target}</p>}
      {event.changes.length > 0 ? <dl>{event.changes.map((detail, index) =>
        // biome-ignore lint/suspicious/noArrayIndexKey: An audit event is immutable and item labels can repeat.
        <div key={index}>
        <dt><strong>{detail.label}</strong></dt>
        <dd>{detail.before ? `${detail.before} → ` : ''}{detail.after}</dd>
        </div>)}</dl> : <p>No other details were recorded.</p>}
    </li>)}</ul>}
    {data && (pages.length > 1 || older) && <nav aria-label="Audit pages">
      {pages.length > 1 && <button type="button" onClick={() => setPages(old => old.slice(0, -1))}>Newer events</button>}
      {' '}{older && <button type="button" disabled={query.isFetching} onClick={() =>
        setPages(old => old.at(-1) === older ? old : [...old, older])}>Older events</button>}
    </nav>}
  </section>;
}
