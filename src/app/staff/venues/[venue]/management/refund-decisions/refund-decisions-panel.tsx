'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { staffApi } from '../../../../../../state/staff-api';
import { closeReasons, refundStates } from '../../../../../../state/refund-decision-rules.mjs';
import type { RefundAction, RefundCloseReason, RefundDecision, RefundDetail, RefundState } from '../../../../../../state/refund-decision-types';
import './refund-decisions.css';

const filters: [RefundState, string][] = [
  ['awaiting_decision', 'Open Decisions'], ['pending', 'Pending'], ['completed', 'Completed'],
  ['follow_up', 'Follow-Up Needed'], ['closed', 'Closed'],
];
const money = (n: number | null) => n === null ? 'Not recorded' : `A$${(n / 100).toFixed(2)}`;
const time = (at: string | null) => at ? new Date(at).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' }) : 'Not recorded';
const currencyInput = (s: string) => {
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole, fractional = ''] = s.split('.');
  return Number(whole) * 100 + Number(fractional.padEnd(2, '0'));
};
const labels = Object.entries(closeReasons) as [RefundCloseReason, string][];
const icons = {
  check: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM7 12l3 3 7-7',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
  lock: 'M5 10h14v11H5zm3 0V7a4 4 0 1 1 8 0v3m-4 4v3',
  shield: 'M12 2 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5ZM8 11l3 3 5-5',
  alert: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 7v6m0 3v.1',
  refresh: 'M20 11A8 8 0 1 0 18 18m2-12v5h-5',
  dish: 'M3 16h18M5 14a7 7 0 0 1 14 0M12 7V5m-8 14h16',
};
function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
    strokeLinejoin="round"><path d={icons[name]} /></svg>;
}
function Badge({ state }: { state: RefundState }) {
  return <span className={`s31-pill s31-${state}`}>
    <Icon name={state === 'completed' ? 'check' : state === 'pending' ? 'clock' : state === 'closed' ? 'lock' : 'alert'} />
    {refundStates[state]}
  </span>;
}
const orderTitle = (row: RefundDecision) => `#${row.reference} • ${row.table}`;
function Totals({ row, large = false }: { row: RefundDecision; large?: boolean }) {
  return <dl className={`s31-totals${large ? ' s31-large' : ''}`}>
    <div><dt>Paid Allocation</dt><dd>{money(row.paidCents)}</dd></div>
    {large && row.approvedCents !== null && row.state !== 'closed' &&
      <div><dt>{row.state === 'pending' ? 'Pending Refund' : row.state === 'completed' ? 'Refunded' : 'Failed Attempt'}</dt>
        <dd>{money(row.approvedCents)}</dd></div>}
    <div><dt>Remaining Refundable</dt><dd>{money(row.remainingCents)}</dd></div>
  </dl>;
}
function Notice({ row }: { row: RefundDetail }) {
  if (row.state === 'awaiting_decision') return null;
  return <div className={`s31-notice s31-${row.state}`} role="status">
    <Icon name={row.state === 'completed' ? 'check' : row.state === 'pending' ? 'clock' : row.state === 'closed' ? 'lock' : 'alert'} />
    <div>{row.state === 'pending' && <><strong>Refund Pending — Awaiting confirmation</strong>
      <p>{money(row.approvedCents)} is held. Another refund cannot be started for this decision.</p></>}
    {row.state === 'completed' && <><strong>Refund Completed — {money(row.approvedCents)}</strong>
      <p>{row.simulated ? 'Simulation completed. No money was moved.' : row.sandbox ? 'Verified by Stripe Sandbox. No real money was moved.' : 'The settlement is recorded in the ledger.'}</p></>}
    {row.state === 'follow_up' && <><strong>Refund Failed — Follow-Up Needed</strong>
      <p>{row.simulated ? 'The simulated attempt failed. The held balance was released.' : 'Review the payment record before taking further action.'}</p></>}
    {row.state === 'closed' && <><strong>Decision Already Recorded — Closed without refund</strong>
      <p>{row.closeReason ?? 'Closure recorded'}{row.actor ? ` • ${row.actor}` : ''}. Duplicate action is blocked.</p></>}</div>
  </div>;
}

function RefundDetails({ row, simulation, sandbox, busy, blocked, submit, refresh, returnOpen, audit }: {
  row: RefundDetail; simulation: boolean; sandbox?: boolean; busy: boolean; blocked: boolean;
  submit(action: RefundAction): void; refresh(): void; returnOpen(): void; audit: string;
}) {
  const [choice, setChoice] = useState<'full' | 'partial'>('partial');
  const full = row.routingHeld || choice === 'full';
  const [value, setValue] = useState(row.suggestedCents === null ? '' : (row.suggestedCents / 100).toFixed(2));
  const [reason, setReason] = useState<RefundCloseReason | ''>('');
  const amount = full ? row.maximumCents : currencyInput(value);
  const open = row.state === 'awaiting_decision';
  const failed = row.state === 'follow_up';
  const simulatedActions = simulation && row.simulated;
  const sandboxActions = sandbox && row.sandbox;
  const refundActions = simulatedActions || sandboxActions;
  const canClose = open || (failed && refundActions);
  const enabled = !!(amount && amount <= row.maximumCents && refundActions && !busy && !blocked);
  return <article className="s31-card s31-detail" aria-label="Selected decision">
    <header className="s31-detail-head"><div className="s31-spread">
      <h2>{orderTitle(row)}</h2><Badge state={row.state} /></div>
      <p>Opened {time(row.createdAt)}{row.simulated ? ' • Local simulation' : row.sandbox ? ' • Stripe Sandbox' : ' • Paid order ledger'}</p>
    </header>
    <Notice row={row} />
    <Totals row={row} large />
    {row.routingHeld && <p className="s31-notice"><strong>Paid order not sent to kitchen.</strong> The original route was unavailable.{row.state === 'awaiting_decision' ? ' Review a full refund or close after resolving with the guest.' : ''}</p>}
    <section className="s31-context">
      <Icon name="dish" /><div><h3>{row.state === 'awaiting_decision' ? 'Service-Recovery Item Context' : 'Preserved Service History'}</h3>
        <p><strong>{row.item ?? 'Order adjustment'}</strong>{row.cancelled > 0 ? ` · ${row.cancelled} cancelled` : ''}
          {row.served > 0 ? ` · ${row.served} served` : ''}</p>
        <p>The kitchen and delivery record is unchanged by this decision.</p>
      </div>
    </section>
    {open && <section className="s31-form">
      <h3>Refund Amount</h3>
      {!row.routingHeld && <div className="s31-options">
        <button type="button" aria-pressed={choice === 'full'} disabled={!row.maximumCents || busy || blocked}
          onClick={() => setChoice('full')}><span className="s31-radio" /> Full Eligible Refund{row.maximumCents ? ` (${money(row.maximumCents)})` : ''}</button>
        <button type="button" aria-pressed={choice === 'partial'} disabled={!row.maximumCents || busy || blocked}
          onClick={() => setChoice('partial')}><span className="s31-radio" /> Partial Refund (AUD)</button>
      </div>}
      <label className="s31-amount">Refund Amount (AUD)<span><span aria-hidden="true">A$</span>
        <input inputMode="decimal" value={full ? (row.maximumCents / 100).toFixed(2) : value}
          maxLength={10} readOnly={full} disabled={!row.maximumCents || busy || blocked}
          onChange={event => setValue(event.target.value)} /></span></label>
      {!refundActions && <p>{sandbox ? 'This order has no verified Stripe Sandbox payment record available for refund.'
        : 'Online refunds are off. You can review or close the decision without moving money.'}</p>}
      {refundActions && !row.maximumCents && <p>No verified refundable balance or paid allocation is available.</p>}
      {refundActions && row.maximumCents > 0 && !enabled && !busy && !blocked &&
        <p>Enter an amount up to {money(row.maximumCents)}.</p>}
      <button type="button" className="s31-primary" disabled={!enabled}
        onClick={() => { if (amount) submit({ action: 'confirm', version: row.version, amountCents: amount }); }}>
        <Icon name="check" /> {simulatedActions ? 'Confirm Test Refund' : sandboxActions ? 'Confirm Sandbox Refund' : 'Confirm Online Refund'}{amount ? ` (${money(amount)})` : ''}
      </button>
    </section>}
    {row.state === 'pending' && <div className="s31-options">
      <button type="button" disabled><Icon name="lock" /> Refund Processing…</button>
      <button type="button" disabled={busy || blocked} onClick={() => row.canCheck ? submit({ action: 'check', version: row.version }) : refresh()}>
        <Icon name="refresh" /> Check Status
      </button>
    </div>}
    {failed && <section className="s31-form"><h3>Manager Actions</h3>
      <button type="button" className="s31-primary" disabled={!refundActions || !row.approvedCents ||
        row.approvedCents > row.maximumCents || busy || blocked}
        onClick={() => { if (row.approvedCents) submit({ action: 'confirm', version: row.version, amountCents: row.approvedCents }); }}>
        <Icon name="refresh" /> {simulatedActions ? 'Retry Test Refund' : sandboxActions ? 'Retry Sandbox Refund' : 'Retry Online Refund'}
      </button>
      <button type="button" disabled>Log Manual Cash/EFTPOS Resolution</button>
    </section>}
    {canClose && <section className="s31-close">
      <h3>Close Without Refund</h3>
      <div className="s31-options">
        <label><span className="s31-visually-hidden">Required closure reason</span>
          <select value={reason} disabled={busy || blocked} onChange={event => setReason(event.target.value as RefundCloseReason | '')}>
            <option value="">Select required reason…</option>
            {labels.map(([key, title]) => <option key={key} value={key}>{title}</option>)}
          </select></label>
        <button type="button" disabled={!reason || busy || blocked}
          onClick={() => { if (reason) submit({ action: 'close', version: row.version, reason }); }}>Close Without Refund</button>
      </div>
    </section>}
    {!open && <section className="s31-history"><h3>{failed ? 'Refund Context & Attempt Log' : 'Audit Trail'}</h3>
      {row.history.length > 0 && <ul>{row.history.map(attempt => <li className="s31-spread" key={attempt.id}>
        <span>{attempt.simulated ? 'Test attempt' : attempt.sandbox ? 'Stripe Sandbox attempt' : 'Refund attempt'} • {time(attempt.at)}</span>
        <span>{money(attempt.cents)} • {refundStates[attempt.state]}</span>
      </li>)}</ul>}
      {row.actor && <p>Recorded by {row.actor} • {time(row.actedAt)}</p>}
      <div className="s31-options"><Link href={audit} prefetch={false}>View Audit History</Link>
        <button type="button" disabled={blocked} onClick={returnOpen}>Return to Open Decisions</button></div>
    </section>}
  </article>;
}

type Request = { id: string; key: string; body: RefundAction };
export function RefundDecisionsPanel({ venue, initial }: { venue: string; initial?: string }) {
  const [state, setState] = useState<RefundState>('awaiting_decision');
  const [selected, setSelected] = useState(initial);
  const [pages, setPages] = useState<string[]>([]);
  const [request, setRequest] = useState<Request>();
  const [failure, setFailure] = useState('');
  const locked = useRef(false);
  const query = staffApi.useRefundDecisionsQuery({ venue, state, selected, cursor: pages.at(-1) },
    { refetchOnMountOrArgChange: true });
  const [act, { isLoading }] = staffApi.useActOnRefundDecisionMutation();
  const ledger = !query.isError ? query.currentData : undefined;
  const busy = query.isFetching || isLoading;
  const audit = `/staff/venues/${encodeURIComponent(venue)}/management/audit`;
  function navigate(filter: RefundState) { setState(filter); setPages([]); setSelected(undefined); setFailure(''); }
  async function submit(value: Request) {
    if (locked.current) return;
    locked.current = true;
    setRequest(value); setFailure('');
    try {
      const next = await act({ venue, ...value }).unwrap();
      setRequest(undefined); setSelected(value.id);
      if (next.state !== state || pages.length) { setState(next.state); setPages([]); }
      else void query.refetch();
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
      if (typeof status === 'number' && status < 500) {
        setRequest(undefined);
        setFailure(status === 409 ? 'This decision was updated elsewhere. Review the latest state.' :
          'That action was not accepted. Refresh and check the amount, state, or access.');
        void query.refetch();
      } else setFailure('Couldn’t confirm the result. Retry the same request to check safely.');
    } finally { locked.current = false; }
  }

  return <section className="s31" aria-label="Refund decision and history">
    <header className="s31-heading">
      <div><h1>Refund Decision &amp; History</h1>
        <p>Review open guest refund requests, verify served-dish history, and record decisions.</p></div>
      <span className="s31-authority"><Icon name="shield" /> Manager Authority Active</span>
    </header>
    {ledger?.sandbox && <p className="s31-test-note">Stripe Sandbox only • No real money moves</p>}
    {ledger?.simulated && <p className="s31-test-note">Local simulation only • No money moves</p>}
    <nav className="s31-filters" aria-label="Refund decision status">
      {filters.map(([key, label]) => <button type="button" key={key} aria-pressed={state === key} disabled={!!request}
        onClick={() => navigate(key)}>{label}{ledger && ` (${ledger.counts[key] ?? 0})`}</button>)}
    </nav>
    {failure && <div className="s31-notice s31-follow_up" role="alert"><Icon name="alert" /><span>{failure}</span>
      {request && <button type="button" disabled={isLoading} onClick={() => void submit(request)}>Retry same request</button>}</div>}
    {!ledger && query.isFetching && <p role="status">Loading refund decisions…</p>}
    {query.isError && <div role="alert">Couldn’t load the refund ledger. <button type="button" onClick={() => void query.refetch()}>Retry Lookup</button></div>}
    {ledger && <div className="s31-grid">
      <section className="s31-list" aria-label="Refund decisions">
        <header className="s31-spread"><h2>{filters.find(([key]) => key === state)?.[1]}</h2>
          <small>{ledger.rows.length} on this page</small></header>
        {!ledger.rows.length && <p className="s31-card">No refund decisions in this view.</p>}
        <ul>{ledger.rows.map(row => <li key={row.id}><button type="button" className="s31-card s31-row"
          aria-pressed={ledger.detail?.id === row.id} disabled={!!request} onClick={() => { setSelected(row.id); setFailure(''); }}>
          <span className="s31-spread"><strong>{orderTitle(row)}</strong><Badge state={row.state} /></span>
          <span className="s31-meta">Opened {time(row.createdAt)}</span>
          <Totals row={row} />
        </button></li>)}</ul>
        {(pages.length > 0 || ledger.nextCursor) && <div className="s31-options">
          <button type="button" disabled={busy || !!request || !pages.length} onClick={() => { setSelected(undefined); setPages(pages.slice(0,-1)); }}>Newer</button>
          <button type="button" disabled={busy || !!request || !ledger.nextCursor} onClick={() => {
            if (ledger.nextCursor) { setSelected(undefined); setPages([...pages, ledger.nextCursor]); }
          }}>Older</button></div>}
      </section>
      {ledger.detail && <RefundDetails key={`${ledger.detail.id}:${ledger.detail.version}`} row={ledger.detail} busy={busy}
        blocked={!!request} simulation={ledger.simulated} sandbox={ledger.sandbox} audit={audit} refresh={() => { void query.refetch(); }}
        returnOpen={() => navigate('awaiting_decision')} submit={body => {
          if (ledger.detail) void submit({ id: ledger.detail.id, key: crypto.randomUUID(), body });
        }} />}
      {selected && !ledger.detail && <p className="s31-card">This decision is no longer available in this venue.</p>}
    </div>}
  </section>;
}
