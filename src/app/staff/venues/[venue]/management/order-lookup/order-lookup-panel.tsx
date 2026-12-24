'use client';

import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { staffApi } from '../../../../../../state/staff-api';
import type { LookupFilters, LookupRound } from '../../../../../../state/order-lookup-types';
import './order-lookup.css';

const referencePattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const halfHour = 30 * 60 * 1000;
const labels = { paid: 'Paid', uncertain: 'Payment Uncertain', failed: 'Payment Failed', closed: 'Closed' };
const paths = {
  search: 'm21 21-5-5m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0',
  receipt: 'M5 3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2zM9 9h6m-6 4h6',
  table: 'M4 6h16l2 7H2l2-7Zm1 7v6m14-6v6M8 13l-1 3m9-3 1 3',
  card: 'M3 5h18v14H3zm0 5h18m-15 5h4',
  check: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM7 12l3 3 7-7',
  warning: 'M12 3 2 21h20ZM12 9v5m0 3v.2',
  lock: 'M5 10h14v11H5zm3 0V7a4 4 0 1 1 8 0v3m-4 4v3',
  refresh: 'M20 11A8 8 0 1 0 18 18m2-12v5h-5',
};
function Icon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

function money(cents: number | null) {
  return cents === null ? 'Not recorded' : `A$${(cents / 100).toFixed(2)}`;
}
function when(value: string | number | null, timeZone: string, date = false) {
  if (value === null) return 'Time not recorded';
  return new Intl.DateTimeFormat('en-AU', { timeZone, hour: 'numeric', minute: '2-digit',
    ...(date && { month: 'short', day: 'numeric', timeZoneName: 'short' }) }).format(new Date(value));
}
const location = (round: LookupRound) => round.table ? `${round.table.floor} • ${round.table.label}` : 'Table not recorded';
const title = (round: LookupRound) => `#${round.reference}${round.roundNumber ? ` • Round ${round.roundNumber}` : ''}`;
function Badge({ state }: { state: LookupRound['state'] }) {
  return <span className={`s28-badge s28-${state}`}>
    <Icon name={state === 'paid' ? 'check' : 'warning'} />{labels[state]}
  </span>;
}

function OrderDetails({ venue, round, timeZone, refresh }: { venue: string; round: LookupRound; timeZone: string; refresh(): void }) {
  const uncertain = round.state === 'uncertain';
  const paid = round.state === 'paid';
  return <article className="s28-card s28-details" aria-label="Selected round">
    <header className="s28-detail-heading">
      <div className="s28-spread"><h2>{title(round)}</h2><Badge state={round.state} /></div>
      <p><Icon name="table" /> {location(round)}</p>
      <p><Icon name="card" /> {paid ? `Paid ${when(round.paidAt, timeZone, true)}` :
        uncertain ? 'Awaiting confirmed payment in the ledger' : labels[round.state]}</p>
    </header>
    {round.heldRefundDecisionId && <section className="s28-guidance" aria-label="Dispatch held">
      <h3><Icon name="warning" /> Paid · Not sent to kitchen</h3>
      <p>The saved table or prep route is no longer available. Do not ask the guest to pay again.</p>
      <Link className="s28-secondary" prefetch={false}
        href={`/staff/venues/${encodeURIComponent(venue)}/management/refund-decisions?decision=${round.heldRefundDecisionId}`}>
        Open refund decision
      </Link>
    </section>}
    {uncertain && <section className="s28-guidance">
      <h3><Icon name="warning" /> Safe Guidance: Do Not Double-Charge</h3>
      <ol><li>Do not ask the guest to pay again while payment is uncertain.</li>
        <li>Do not send unpaid dishes to the kitchen.</li>
        <li>Ask a manager to verify with the provider before taking any payment action.</li></ol>
      <button type="button" className="s28-secondary" onClick={refresh}><Icon name="refresh" /> Refresh saved status</button>
      <p>This checks the venue ledger only, not the payment provider.</p>
    </section>}
    <section className="s28-receipt" aria-label="Receipt details">
      <div className="s28-spread"><h3>Receipt Details</h3><small>{round.currency ?? 'Saved order'}</small></div>
      {round.items.length ? <ul>{round.items.map(item =>
        <li className="s28-spread" key={item.slot}>
          <span>{item.quantity}× {item.name}</span><span>{money(item.totalCents)}</span>
        </li>)}</ul> : <p>No item breakdown was recorded for this round.</p>}
      <dl>{round.breakdown && <>
        <div className="s28-spread"><dt>Subtotal</dt><dd>{money(round.breakdown.subtotal)}</dd></div>
        <div className="s28-spread"><dt>GST</dt><dd>{money(round.breakdown.tax)}</dd></div>
      </>}
        <div className="s28-spread s28-total"><dt>{paid ? 'Total Paid' : 'Order Total'}</dt><dd>{money(round.totalCents)}</dd></div>
      </dl>
    </section>
    <section className="s28-adjustments">
      <div className="s28-spread"><h3>Manager Financial Adjustments</h3><span className="s28-badge s28-closed"><Icon name="lock" /> Read-only</span></div>
      <div className="s28-actions">
        <button type="button" className="s28-secondary" disabled>Issue Partial Refund</button>
        <button type="button" className="s28-secondary s28-refund" disabled>Void / Full Refund</button>
      </div>
      <p>{uncertain ? 'Financial adjustments are locked while payment is uncertain.' : 'Use Refund decision & history to review eligible payments.'}</p>
    </section>
  </article>;
}

export function OrderLookupPanel({ venue, anchor }: { venue: string; anchor: number }) {
  const options = staffApi.useOrderLookupOptionsQuery(venue);
  const zone = options.currentData?.timeZone ?? 'Australia/Sydney';
  const [reference, setReference] = useState('');
  const [table, setTable] = useState('');
  const [period, setPeriod] = useState('0');
  const [filters, setFilters] = useState<LookupFilters | null>(null);
  const [selected, setSelected] = useState('');
  const [invalid, setInvalid] = useState('');
  const query = staffApi.useLookupOrdersQuery(filters ? { venue, filters } : { venue, filters: { reference: '' } },
    { skip: !filters, refetchOnMountOrArgChange: true, refetchOnFocus: false });
  const result = !query.isError && !query.isFetching ? query.currentData : undefined;
  const current = result?.rows.find(row => row.id === selected) ?? result?.rows[0];
  const windows = Array.from({ length: 48 }, (_, i) => {
    const end = i === 0 ? anchor : Math.floor(anchor / halfHour) * halfHour - (i - 1) * halfHour;
    return { id: i === 0 ? 'recent' : String(end), from: new Date(end - 3 * halfHour).toISOString(), to: new Date(end).toISOString(),
      label: i === 0 ? 'Last 90 minutes' : `${when(end - 3 * halfHour, zone, true)} – ${when(end, zone, true)}` };
  });
  const error = query.error ?? (!filters ? options.error : undefined);
  const status = error && 'status' in error ? error.status : undefined;
  const restricted = status === 403;
  const failed = status !== undefined && status !== 400 && status !== 403 && status !== 409;

  function edit() { setFilters(null); setSelected(''); setInvalid(''); }
  function clear() { edit(); setReference(''); setTable(''); setPeriod('0'); }
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = reference.trim().replace(/^#/, '');
    if (value && !referencePattern.test(value)) { setInvalid('Enter an exact order reference.'); return; }
    if (!value && !table) { setInvalid('Enter an exact reference or choose a table and time window.'); return; }
    setInvalid(''); setSelected('');
    const window = windows[Number(period)] ?? windows[0];
    const instant = Date.now();
    const next: LookupFilters = value ? { reference: value } : { table, from: period === '0' ? new Date(instant - 3 * halfHour).toISOString() : window.from,
      to: period === '0' ? new Date(instant).toISOString() : window.to };
    if (JSON.stringify(filters) === JSON.stringify(next)) void query.refetch();
    else setFilters(next);
  }
  function retry() {
    if (filters) void query.refetch();
    if (options.isError) void options.refetch();
  }

  return <section className="s28" aria-labelledby="order-lookup-title">
    <header className="s28-title"><h1 id="order-lookup-title">Order &amp; Payment Lookup</h1>
      <p>Search by exact order reference or table and approximate time.</p></header>
    {!restricted && <form className="s28-card s28-search" onSubmit={search}>
      <label>Exact Reference<span className="s28-input"><Icon name="receipt" /><input value={reference}
        maxLength={65} placeholder="Exact Reference (e.g. #ORD-4821)" spellCheck={false} autoComplete="off"
        onChange={event => { edit(); setReference(event.target.value); if (event.target.value.trim()) setTable(''); }} /></span></label>
      <label>Table<select value={table} onChange={event => { edit(); setReference(''); setTable(event.target.value); }}>
        <option value="">Choose a table</option>
        {options.currentData?.tables.map(row => <option key={row.id} value={row.id}>
          {row.floor} • {row.label}{row.retired ? ' (retired)' : ''}
        </option>)}
      </select></label>
      <label>Approximate Time<select value={period} onChange={event => { edit(); setReference(''); setPeriod(event.target.value); }}>
        {windows.map((window, i) => <option value={String(i)} key={window.id}>{window.label}</option>)}
      </select></label>
      <button className="s28-primary" type="submit" disabled={query.isFetching}><Icon name="search" /> Search</button>
    </form>}
    {options.currentData?.truncated && <p role="status">Some historical tables aren’t listed. Use the exact reference for older rounds.</p>}
    {invalid && <p role="alert">{invalid}</p>}
    {query.isFetching && <p role="status">Looking up rounds…</p>}
    {restricted && <div className="s28-card s28-state" role="alert">
      <Icon name="lock" /><h2>Manager Only</h2><p>Ask your Manager to look up this order or payment.</p>
    </div>}
    {!restricted && failed && <div className="s28-card s28-state s28-disconnected" role="alert">
      <span className="s28-badge s28-uncertain">Connection Failure • Lookup Unavailable</span>
      <h2>Unable to reach order &amp; payment records</h2>
      <p>This is a connection failure, not an empty search. Check the connection and retry.</p>
      <button type="button" className="s28-primary" onClick={retry}><Icon name="refresh" /> Retry Lookup</button>
    </div>}
    {!failed && (status === 409 || status === 400) && <div className="s28-card s28-state" role="alert">
      <h2>Lookup could not be completed</h2><p>Check the reference and search filters, then try again.</p>
    </div>}
    {result && !result.rows.length && <div className="s28-card s28-state" role="status">
      <span className="s28-badge s28-paid">Connected • 0 Matches</span>
      <h2>No matching orders or payments found</h2><p>Check the reference, choose another time window, or clear the filters.</p>
      <button type="button" className="s28-secondary" onClick={clear}>Clear Search Filters</button>
    </div>}
    {result && filters && 'table' in filters && <nav className="s28-spread" aria-label="Order pages">
      {!!filters.offset && <button type="button" className="s28-secondary" onClick={() => {
        setSelected(''); setFilters({ ...filters, offset: Math.max(0, (filters.offset ?? 0) - 30) });
      }}>Previous rounds</button>}
      {result.nextOffset !== undefined && <button type="button" className="s28-secondary" onClick={() => {
        setSelected(''); setFilters({ ...filters, offset: result.nextOffset });
      }}>Next rounds</button>}
    </nav>}
    {result && current && <div className="s28-results">
      <section className="s28-rounds" aria-label="Matching rounds">
        <header className="s28-spread"><h2>Matching Rounds ({result.rows.length}{result.truncated ? '+' : ''})</h2><small>Tap a round to inspect</small></header>
        {result.truncated && result.nextOffset === undefined && <p>Showing the first 30 rounds. Use the exact reference to find a specific round.</p>}
        <ul>{result.rows.map(round => <li key={round.id}>
          <button type="button" className="s28-card s28-round" aria-pressed={current.id === round.id} onClick={() => setSelected(round.id)}>
            <span className="s28-spread"><strong>{title(round)}</strong><Badge state={round.state} /></span>
            <span className="s28-spread s28-meta"><span>{location(round)}</span><span>{when(round.at, result.timeZone)}</span></span>
            <span className="s28-spread s28-round-total"><small>Total</small><strong>{money(round.totalCents)}</strong></span>
          </button>
        </li>)}</ul>
      </section>
      <OrderDetails venue={venue} round={current} timeZone={result.timeZone} refresh={retry} />
    </div>}
  </section>;
}
