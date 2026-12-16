'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import type { AuditCategory } from '../../../../../../state/venue-audit-types';
import { staffApi } from '../../../../../../state/staff-api';
import './venue-audit.css';

const categories = [
  ['', 'All recorded events'],
  ['settings', 'Venue settings'],
  ['staff', 'Staff access'],
  ['qr', 'QR codes'],
  ['menu', 'Menu and prices'],
  ['ordering', 'Ordering controls'],
  ['assignments', 'Runner assignments'],
  ['orders', 'Order transfers'],
  ['cancellations', 'Order cancellations'],
  ['refunds', 'Refund decisions'],
] as const;

function message(error: unknown) {
  if (error && typeof error === 'object' && 'data' in error && error.data && typeof error.data === 'object' &&
      'message' in error.data && typeof error.data.message === 'string') return error.data.message;
  return 'Couldn’t load audit history. Try again.';
}

export function VenueAuditPanel({ venue }: { venue: string }) {
  const [category, setCategory] = useState<AuditCategory>('');
  const [pages, setPages] = useState(['']);
  const [selectedId, setSelectedId] = useState<string>();
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const focusDetail = useRef(false);
  useLayoutEffect(() => {
    if (selectedId && focusDetail.current) {
      focusDetail.current = false;
      detailHeading.current?.focus();
    }
  }, [selectedId]);
  const query = staffApi.useVenueAuditQuery({ venue, category, cursor: pages.at(-1) ?? '' }, { refetchOnMountOrArgChange: true });
  const data = !query.isError ? query.currentData : undefined;
  const older = data?.nextCursor;
  const pageNumber = pages.length;
  const selected = data?.events.find(row => row.id === selectedId) ?? data?.events[0];
  const time = new Intl.DateTimeFormat('en-AU', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: data?.timeZone ?? 'Australia/Sydney',
  });

  function updateCategory(value: AuditCategory) {
    setCategory(value);
    setPages(['']);
    setSelectedId(undefined);
  }

  function refreshLatest() {
    setSelectedId(undefined);
    if (pageNumber > 1) setPages(['']);
    else void query.refetch();
  }

  return <section className="directory s32-audit" aria-label="Venue audit events">
    <header className="s32-controls">
      <div><p className="rs-eyebrow">Venue service ledger</p>
        <p>Read-only history. Times are shown in the venue’s time zone.</p></div>
      <button type="button" onClick={refreshLatest} disabled={query.isFetching}>Refresh latest events</button>
    </header>
    <label className="s32-category">Event type
      <select value={category} onChange={event => updateCategory(event.target.value as AuditCategory)}>
        {categories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    <div className="s32-layout">
      <section className="s32-log" aria-labelledby="s32-log-title">
        <div className="s32-log-heading"><h2 id="s32-log-title" ref={listHeading} tabIndex={-1}>Chronological log</h2>
          {data && <span className="s32-counter">{data.events.length} {data.events.length === 1 ? 'entry' : 'entries'} on this page</span>}
        </div>
        {query.isFetching && !data && <p role="status">Loading audit events…</p>}
        {query.isError && <p role="alert">{message(query.error)}</p>}
        {data?.events.length === 0 && <div className="s32-empty">
          <p><strong>No audit events match this filter.</strong></p>
          {category ? <button type="button" onClick={() => updateCategory('')}>Clear event filter</button>
            : <p>{pageNumber > 1 ? 'Go back to newer events or refresh the latest page.' : 'Recorded changes will appear here.'}</p>}
        </div>}
        {data && data.events.length > 0 && <ul className="s32-event-list">{data.events.map(event => <li key={event.id}>
          <button type="button" aria-pressed={selected?.id === event.id} aria-controls="s32-event-detail" onClick={() => {
            if (selectedId === event.id) detailHeading.current?.focus();
            else {
              focusDetail.current = true;
              setSelectedId(event.id);
            }
          }}>
            <strong>{event.action}</strong>
            <span>{event.actor} · <time dateTime={event.at}>{time.format(new Date(event.at))}</time></span>
          </button>
        </li>)}</ul>}
        <nav className="s32-pages" aria-label="Audit pages">
          <button type="button" disabled={pageNumber <= 1 || query.isFetching} onClick={() => {
            setSelectedId(undefined);
            setPages(old => old.slice(0, -1));
          }}>Newer events</button>
          <span aria-live="polite" aria-atomic="true">Page <strong>{pageNumber}</strong></span>
          <button type="button" disabled={!older || query.isFetching} onClick={() => {
            if (!older) return;
            setSelectedId(undefined);
            setPages(old => old.includes(older) ? old : [...old, older]);
          }}>Older events</button>
        </nav>
      </section>
      <section className="s32-detail" id="s32-event-detail" aria-labelledby="s32-detail-title">
        <p className="rs-eyebrow">Event details</p>
        <h2 id="s32-detail-title" ref={detailHeading} tabIndex={-1}>{selected?.action ?? 'No event selected'}</h2>
        {selected && <>
          <dl className="s32-event-meta">
            <div><dt>Timestamp</dt><dd><time dateTime={selected.at}>{time.format(new Date(selected.at))}</time></dd></div>
            <div><dt>Staff and role at the time</dt><dd>{selected.actor} ({selected.role})</dd></div>
            {selected.target && <div><dt>Staff entry</dt><dd>{selected.target}</dd></div>}
          </dl>
          <h3>Change summary</h3>
          {selected.changes.length > 0 ? <dl className="s32-changes">{selected.changes.map((detail, index) =>
            // biome-ignore lint/suspicious/noArrayIndexKey: Details are immutable within an event and labels can repeat.
            <div key={index}><dt>{detail.label}</dt><dd>{detail.before ? `${detail.before} → ` : ''}{detail.after}</dd></div>)}</dl>
            : <p>No other details were recorded.</p>}
          <p className="s32-privacy">Guest contact details and feedback messages aren’t shown in this ledger.</p>
          <button className="s32-return" type="button" onClick={() => listHeading.current?.focus()}>Back to event list</button>
        </>}
      </section>
    </div>
  </section>;
}
