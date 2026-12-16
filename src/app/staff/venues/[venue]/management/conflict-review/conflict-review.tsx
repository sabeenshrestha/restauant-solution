'use client';

import Link from 'next/link';
import { useState } from 'react';
import { staffApi } from '../../../../../../state/staff-api';
import { syncModes, syncReasons } from '../../../../../../state/sync-conflict-reasons.mjs';
import type { SyncConflict, SyncMode, SyncQuantities, SyncReason } from '../../../../../../state/sync-conflict-types';
import './conflict-review.css';

const action = { acknowledge: 'Acknowledged ticket', start: 'Started preparation', ready: 'Marked ready', serve: 'Marked served' };
function time(value: string | null, zone: string) {
  return value ? new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(new Date(value)) : 'Not recorded';
}
function message(error: unknown) {
  if (error && typeof error === 'object' && 'data' in error && error.data && typeof error.data === 'object' &&
      'message' in error.data && typeof error.data.message === 'string') return error.data.message;
  return 'The conflict could not be loaded or confirmed. Refresh and try again.';
}
function Counts({ quantities }: { quantities: SyncQuantities | null }) {
  if (!quantities) return <span>Not available</span>;
  const { awaitingDispatch, sent, preparing, ready, served, cancelled } = quantities;
  return <span>{awaitingDispatch + sent + preparing + ready} remaining ({ready} ready), {served} served, {cancelled} cancelled</span>;
}

function ResolutionForm({ row, disabled, save, cancel }: {
  row: SyncConflict; disabled: boolean; save: (mode: SyncMode, reason: SyncReason) => Promise<void>; cancel: () => void;
}) {
  const [mode, setMode] = useState<SyncMode>('retain');
  const [reason, setReason] = useState<SyncReason | ''>('');
  const apply = mode === 'correct';
  return <form className="s25-card s25-resolution" onSubmit={event => {
    event.preventDefault();
    if (reason && !disabled && (!apply || row.canCorrect)) void save(mode, reason);
  }}>
    <div className="s25-card-head"><h2>Manager Resolution</h2><span>Audit logged</span></div>
    <fieldset disabled={disabled}>
      <legend className="s25-sr">Choose a conflict resolution</legend>
      <label className="s25-choice" data-selected={!apply}>
        <input type="radio" name="conflict-outcome" checked={!apply} onChange={() => { setMode('retain'); setReason(''); }} />
        <span><strong>Retain Current Server State</strong><small>Keep current ticket quantities and close the offline report.</small></span>
      </label>
      <label className="s25-choice" data-selected={apply}>
        <input type="radio" name="conflict-outcome" checked={apply} disabled={!row.canCorrect}
          onChange={() => { setMode('correct'); setReason(''); }} />
        <span><strong>Apply Valid Correction</strong><small>{row.canCorrect
          ? 'Record a confirmed delivery using the same ready quantities and table. No payment adjustment.'
          : 'This report cannot safely change the current ticket. Retain the server state instead.'}</small></span>
      </label>
    </fieldset>
    <fieldset disabled={disabled}>
      <legend>Resolution Reason (Required)</legend>
      <div className="s25-reasons">
        {Object.entries(syncReasons).map(([value, label]) => <button key={value} type="button"
          disabled={apply && value !== 'delivered'} aria-pressed={reason === value}
          onClick={() => setReason(value as SyncReason)}>{label}</button>)}
      </div>
    </fieldset>
    <p className="s25-note">The manager, selected reason and result are recorded. Payments and refunds are not changed.</p>
    <div className="s25-actions">
      <button type="submit" className="s25-confirm" disabled={disabled || !reason}>{disabled ? 'Confirming…' : 'Confirm Resolution'}</button>
      <button type="button" onClick={cancel} disabled={disabled}>Cancel</button>
    </div>
  </form>;
}

export function ConflictReview({ venue }: { venue: string }) {
  const root = `/staff/venues/${encodeURIComponent(venue)}/management`;
  const [filter, setFilter] = useState<'open' | 'resolved'>('open');
  const [cursor, setCursor] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [showQueue, setShowQueue] = useState(false);
  const [error, setError] = useState('');
  const [submit, mutation] = staffApi.useResolveSyncConflictMutation();
  const query = staffApi.useSyncConflictsQuery({ venue, id: selected, cursor, state: filter }, { refetchOnMountOrArgChange: true });
  const page = query.isError ? undefined : query.currentData;
  const row = showQueue ? null : page?.selected;
  const zone = page?.timeZone ?? 'Australia/Sydney';
  function back() { setSelected(undefined); setShowQueue(true); setError(''); }
  function changeQueue(state: 'open' | 'resolved') { back(); setCursor(undefined); setFilter(state); }
  async function save(mode: SyncMode, reason: SyncReason) {
    if (!row || mutation.isLoading) return;
    setError('');
    try {
      const saved = await submit({ venue, id: row.id, review: row.review, mode, reason }).unwrap();
      if (selected === saved.id) await query.refetch();
      else setSelected(saved.id);
    } catch (error) { setError(message(error)); }
  }
  return <section className="directory s25" aria-label="Manager conflict review">
    <header className="s25-heading">
      <div className="s25-tools">
        {row ? <button type="button" onClick={back} disabled={mutation.isLoading}>← Back to Conflict Queue</button>
          : <Link href={root}>← Back to Venue Queue</Link>}
        <button type="button" disabled={query.isFetching || mutation.isLoading} onClick={() => { setError(''); void query.refetch(); }}>Refresh</button>
      </div>
      <h1>Manager Conflict Review {row && <span className={row.resolution ? 's25-chip s25-teal' : 's25-chip s25-warm'}>
        {row.resolution ? 'Resolved • Audit Logged' : 'Conflict • Action Required'}
      </span>}</h1>
      <p>{row?.orderReference && <strong>#{row.orderReference} {row.table && <>· {row.table} {row.floor && <>({row.floor})</>}</>}</strong>}
        {row?.orderReference ? ' · ' : ''}Compare the offline report with the current server record.</p>
    </header>
    {(query.isError || error) && <p role="alert">{error || message(query.error)}</p>}
    {!page && query.isFetching && <p role="status">Loading conflict reports…</p>}
    {page && !row && <section className="s25-card s25-queue" aria-label="Conflict queue">
      <div className="s25-tools">
        <button type="button" onClick={() => changeQueue('open')} aria-pressed={filter === 'open'}>Open conflicts</button>
        <button type="button" onClick={() => changeQueue('resolved')} aria-pressed={filter === 'resolved'}>Resolved conflicts</button>
      </div>
      {page.rows.length ? <ul>{page.rows.map(item => <li key={item.id}><button type="button"
        onClick={() => { setSelected(item.id); setShowQueue(false); setError(''); }}>
        Review {item.outcome === 'blocked' ? 'blocked report' : 'offline conflict'} · {time(item.at, zone)} · {item.id.slice(-8).toUpperCase()}
      </button></li>)}</ul> : <p>{filter === 'open' ? 'No open offline conflicts.' : 'No resolved offline conflicts.'}</p>}
      <div className="s25-tools">
        {cursor && <button type="button" onClick={() => setCursor(undefined)}>First page</button>}
        {page.next && <button type="button" onClick={() => setCursor(page.next ?? undefined)}>Next page</button>}
      </div>
    </section>}
    {row?.resolution && <div className="s25-result">
      <p role="status" className="s25-success"><strong>Conflict Resolved — {syncModes[row.resolution.mode]}</strong><br />
        Recorded in Audit History · {time(row.resolution.at, zone)}</p>
      <section className="s25-card">
        <div className="s25-card-head"><h2>Resolution Summary</h2><span>Audit ref {row.resolution.auditRef ?? '—'}</span></div>
        <dl>
          <div><dt>Reporter</dt><dd>{row.reporter ?? row.role} · {row.kind ? action[row.kind] : 'Offline report'}</dd></div>
          <div><dt>Recorded reason</dt><dd>{syncReasons[row.resolution.reason]}</dd></div>
          <div><dt>Final quantities at resolution</dt><dd><Counts quantities={row.resolution.quantities} /></dd></div>
        </dl>
        <Link href={`${root}/audit`}>View Audit History</Link>
      </section>
    </div>}
    {row && !row.resolution && <div className="s25-grid">
      <section className="s25-card s25-offline">
        <span className="s25-chip s25-warm">Offline Report · {time(row.reportedAt, zone)}</span>
        <h2>Disputed Offline Report</h2>
        <dl>
          <div><dt>Reporter</dt><dd>{row.reporter ? `${row.reporter} (${row.role})` : row.role}</dd></div>
          <div className="s25-inset"><dt>Reported Action</dt><dd>{row.kind ? action[row.kind] : 'Offline report'}{row.dish ? ` · ${row.dish}` : ''}</dd></div>
          <div className="s25-facts"><div><dt>Report Time</dt><dd>{time(row.reportedAt, zone)}</dd></div>
            <div><dt>Reported Quantity</dt><dd>{row.quantity}</dd></div></div>
          <div><dt>Device / Session</dt><dd>Original signed-in staff device</dd></div>
        </dl>
      </section>
      <section className="s25-card s25-online">
        <span className="s25-chip s25-teal">Authoritative State · Live</span>
        <h2>Current Server State</h2>
        <dl>
          <div><dt>Reviewing Staff</dt><dd>{page?.reviewer ?? 'Manager'}</dd></div>
          <div className="s25-inset"><dt>Sync Outcome</dt><dd>{row.outcome === 'blocked' ? 'An earlier action did not apply.' : 'The offline report disagreed with server state.'}</dd></div>
          <div><dt>Current Quantities</dt><dd><Counts quantities={row.quantities} /></dd></div>
          {row.observed && <div><dt>When conflict was detected</dt><dd><Counts quantities={row.observed} /></dd></div>}
          <div><dt>Financial State</dt><dd>Reviewed separately in Order &amp; Payment Lookup.</dd></div>
        </dl>
      </section>
      <ResolutionForm key={row.review} row={row} disabled={mutation.isLoading} save={save} cancel={back} />
    </div>}
  </section>;
}
