'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AuditCategory, AuditEvent } from '../../../../../../state/venue-audit-types';
import { staffApi } from '../../../../../../state/staff-api';
import { auditCsv } from '../../../../../../state/audit-csv.mjs';
import './venue-audit.css';

const categories = [
  ['', 'All recorded events'],
  ['settings', 'Venue settings'],
  ['staff', 'Staff access'],
  ['qr', 'QR codes'],
  ['menu', 'Menu and prices'],
  ['ordering', 'Ordering controls'],
  ['assignments', 'Runner assignments'],
  ['orders', 'Transfers and offline conflicts'],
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
  const [draft, setDraft] = useState({ search: '', from: '', to: '' });
  const [filters, setFilters] = useState(draft);
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState('');
  const exportJob = useRef<AbortController | null>(null);
  const [fetchPage] = staffApi.useLazyVenueAuditQuery();
  useEffect(() => () => exportJob.current?.abort(), []);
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
  const query = staffApi.useVenueAuditQuery({ venue, category, ...filters, cursor: pages.at(-1) ?? '' }, { refetchOnMountOrArgChange: true });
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

  function applyFilters(values: typeof draft) {
    setFilters({ ...values, search: values.search.trim() });
    setPages(['']);
    setSelectedId(undefined);
    setExportStatus('');
  }

  async function exportCsv() {
    if (exportJob.current) return;
    const controller = new AbortController();
    const signal = controller.signal;
    exportJob.current = controller;
    setExporting(true);
    setExportStatus('');
    const rows: AuditEvent[] = [];
    try {
      let cursor = '';
      let timeZone = 'Australia/Sydney';
      const seen = new Set<string>();
      for (let page = 0; ; page++) {
        if (signal.aborted) return;
        if (page === 120 || rows.length > 2_000)
          throw new Error('Too many events to export. Choose a narrower date range.');
        const request = fetchPage({ venue, category, ...filters, cursor });
        const abort = () => request.abort();
        signal.addEventListener('abort', abort, { once: true });
        let data: Awaited<ReturnType<typeof request.unwrap>>;
        try { data = await request.unwrap(); }
        finally { signal.removeEventListener('abort', abort); request.unsubscribe(); }
        if (signal.aborted) return;
        timeZone = data.timeZone;
        rows.push(...data.events);
        if (!data.nextCursor) break;
        if (seen.has(data.nextCursor)) throw new Error('The export did not finish. Please try again.');
        cursor = data.nextCursor;
        seen.add(cursor);
      }
      if (!rows.length) { setExportStatus('No matching audit events to export.'); return; }
      if (rows.length > 2_000) throw new Error('Too many events to export. Choose a narrower date range.');
      const file = new Blob([auditCsv(rows, timeZone)], { type: 'text/csv;charset=utf-8' });
      if (file.size > 8_000_000) throw new Error('This export is too large. Choose a narrower date range.');
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'venue-audit-history.csv';
      try { link.click(); } finally { window.setTimeout(() => URL.revokeObjectURL(url), 15_000); }
      setExportStatus('CSV downloaded.');
    } catch (error) {
      if (!signal.aborted) setExportStatus(error instanceof Error ? error.message : message(error));
    } finally {
      exportJob.current = null;
      if (!signal.aborted) setExporting(false);
    }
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
      <div className="s32-heading-actions">
        <button type="button" onClick={refreshLatest} disabled={query.isFetching || exporting}>Refresh latest events</button>
        <button type="button" onClick={() => void exportCsv()} disabled={query.isFetching || exporting || !data}>
          {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
      </div>
    </header>
    <form className="s32-filters" aria-label="Audit log filters" onSubmit={event => {
      event.preventDefault();
      applyFilters(draft);
    }}>
      <div className="s32-filter-row">
        <label className="s32-search">Search history
          <input type="search" value={draft.search} maxLength={100} placeholder="Search by resource or staff…"
            onChange={event => setDraft({ ...draft, search: event.target.value })} />
        </label>
        <label>From <input type="date" value={draft.from} max={draft.to || undefined}
          onChange={event => setDraft({ ...draft, from: event.target.value })} /></label>
        <label>To <input type="date" value={draft.to} min={draft.from || undefined}
          onChange={event => setDraft({ ...draft, to: event.target.value })} /></label>
        <button type="submit" disabled={exporting}>Apply filters</button>
      </div>
      <fieldset className="s32-pills"><legend>Event type</legend>
        {categories.map(([value, label]) => <button type="button" key={value}
          aria-pressed={value === category} disabled={exporting} onClick={() => updateCategory(value)}>{label}</button>)}
      </fieldset>
      {exportStatus && <p role="status">{exportStatus}</p>}
    </form>
    <div className="s32-layout">
      <section className="s32-log" aria-labelledby="s32-log-title">
        <div className="s32-log-heading"><h2 id="s32-log-title" ref={listHeading} tabIndex={-1}>Chronological log</h2>
          {data && <span className="s32-counter">{data.events.length} {data.events.length === 1 ? 'entry' : 'entries'} on this page</span>}
        </div>
        {query.isFetching && !data && <p role="status">Loading audit events…</p>}
        {query.isError && <p role="alert">{message(query.error)}</p>}
        {data?.events.length === 0 && <div className="s32-empty">
          <p><strong>{older ? 'No matches in this part of history.' : 'No audit events match on this page.'}</strong></p>
          {older && <p>Choose Older events to keep searching.</p>}
          {(category || filters.search || filters.from || filters.to) ?
            <button type="button" onClick={() => {
              const empty = { search: '', from: '', to: '' };
              setDraft(empty);
              applyFilters(empty);
              updateCategory('');
            }}>Clear filters</button> : !older && <p>Recorded changes will appear here.</p>}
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
