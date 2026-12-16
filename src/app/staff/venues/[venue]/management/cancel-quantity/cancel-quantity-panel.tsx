'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { staffApi } from '../../../../../../state/staff-api';
import { cancellationReasons } from '../../../../../../state/cancellation-reasons.mjs';
import type { CancellationInput, CancellationOrder, CancellationReason, CancellationResult, CancellationStage,
  CancellationTicket } from '../../../../../../state/service-queue-types';
import './cancel-quantity.css';

const stages: [CancellationStage, string][] = [
  ['awaitingDispatch', 'Awaiting dispatch'], ['sent', 'Queued'], ['preparing', 'Cooking'], ['ready', 'Ready at Pass'],
];
const reasons = Object.entries(cancellationReasons) as [CancellationReason, string][];
const amount = (cents: number) => `A$${(cents / 100).toFixed(2)}`;
const unserved = (item: CancellationTicket) => stages.reduce((n, [stage]) => n + item.quantities[stage], 0);
const firstStage = (item: CancellationTicket | undefined) => stages.find(([stage]) => item?.quantities[stage])?.[0];
const units = (quantity: number) => `${quantity} ${quantity === 1 ? 'unit' : 'units'}`;
const icons = {
  back: 'm10 5-7 7 7 7M3 12h18', kitchen: 'M4 13h13v7H4zm13 1 4-3M7 11c0-3-2-3-2-6m6 6c0-3-2-3-2-6m6 6c0-3-2-3-2-6',
  table: 'M4 6h16l2 7H2l2-7Zm1 7v6m14-6v6M8 13l-1 3m9-3 1 3',
  money: 'M3 5h18v13H3zm0 4a4 4 0 0 0 4-4m10 0a4 4 0 0 0 4 4m-6 2.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  cancel: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM8 8l8 8m0-8-8 8',
  check: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM7 12l3 3 7-7',
  warning: 'M12 3 2 21h20ZM12 9v5m0 3v.2',
};
function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}
type Completed = { order: CancellationOrder; item: CancellationTicket; result: CancellationResult };
type Attempt = { order: CancellationOrder; item: CancellationTicket; key: string; body: CancellationInput };

function Completion({ complete, back, ledger }: { complete: Completed; back: string; ledger: string }) {
  const { order, item, result } = complete;
  const pending = `Awaiting refund decision${result.suggestedCents === null ? '' : ` · ${amount(result.suggestedCents)}`}`;
  const rows = item.deal ? order.items.filter(row => row.lineId === item.lineId) : [item];
  return <>
    <section className="s30-success" role="status"><Icon name="check" /><div>
      <h1>{result.quantity} × {item.name} cancelled</h1>
      <p>Removed from outstanding service work. Already-served quantities were not changed.</p>
      <span className="s30-pill s30-pending">{pending}</span>
    </div></section>
    <div className="s30-grid">
      <section className="s30-card">
        <div className="s30-spread"><h2>{item.deal ? 'Deal Breakdown' : 'Cancelled Component'}</h2><small>{rows.length} {rows.length === 1 ? 'component' : 'components'}</small></div>
        {item.deal && <p className="s30-deal-name">{item.deal}</p>}
        <ul className="s30-components">{rows.map(row => <li key={row.id} className="s30-card s30-breakdown">
          <div><strong>{row.purchased} × {row.name}</strong><p>{row.station}</p>
            {row.id === item.id && <span className="s30-pill s30-pending">{pending}</span>}</div>
          <span>{row.id === item.id ? `${result.quantity} cancelled · ${unserved(row) - result.quantity} unserved`
            : `${unserved(row)} unserved · unchanged`}</span>
        </li>)}</ul>
      </section>
      <section className="s30-card s30-impact">
        <h2>Service Impact &amp; Refund Decision</h2>
        <p>{units(result.quantity)} removed from outstanding work for {item.station}.</p>
        <div className="s30-impact-tile s30-money"><Icon name="money" /><div><strong>Current Status</strong><p>{pending}</p>
          <p>{result.suggestedCents === null && 'No reliable paid allocation was recorded. '}No refund or credit has been issued.</p></div></div>
        <button type="button" className="s30-primary" disabled>Issue {result.suggestedCents === null ? '' : `${amount(result.suggestedCents)} `}Refund Now</button>
        <button type="button" disabled>Keep as Store Credit / Comp</button>
        <Link className="s30-link" href={ledger} prefetch={false}>Open Refund Decision</Link>
        <Link className="s30-link" href={back} prefetch={false}><Icon name="back" /> Back to Order</Link>
      </section>
    </div>
  </>;
}

export function CancelQuantityPanel({ venue, reference }: { venue: string; reference: string }) {
  const query = staffApi.useOrderCancellationQuery({ venue, reference },
    { skip: !reference, refetchOnMountOrArgChange: true, refetchOnFocus: false, refetchOnReconnect: false });
  const [send, { isLoading }] = staffApi.useCancelUnservedMutation();
  const locked = useRef(false);
  const [active, setActive] = useState('');
  const [source, setSource] = useState<CancellationStage>();
  const [quantity, setQuantity] = useState(1);
  const [reason, setReason] = useState<CancellationReason>();
  const [note, setNote] = useState('');
  const [history, setHistory] = useState<CancellationTicket>();
  const [reviewed, setReviewed] = useState<number>();
  const [attempt, setAttempt] = useState<Attempt>();
  const [complete, setComplete] = useState<Completed>();
  const [failure, setFailure] = useState('');
  const base = `/staff/venues/${encodeURIComponent(venue)}/management`;
  const back = reference ? `${base}/expediter?reference=${encodeURIComponent(reference)}` : `${base}#work-queue`;
  const data = !query.isError ? query.currentData : undefined;
  const remaining = data?.items.filter(item => unserved(item)) ?? [];
  const item = data?.items.find(row => row.id === active) ?? remaining[0];
  const stage = item && source && item.quantities[source] ? source : firstStage(item);
  const max = item && stage ? item.quantities[stage] : 0;
  const selected = Math.min(quantity, max);
  const stale = Boolean(history);
  const busy = query.isFetching || isLoading;
  const valid = !!(data && item && stage && reason && selected && !busy && !attempt && (!stale || reviewed === item.version));
  const pass = data?.items.reduce((total, row) => total + row.quantities.ready, 0) ?? 0;

  function refresh(previous?: CancellationTicket) {
    if (previous) { setHistory(previous); setActive(previous.id); }
    setReviewed(undefined);
    setFailure('');
    return query.refetch();
  }

  async function submit(retry?: Attempt) {
    if (locked.current) return;
    const request = retry ?? (valid && data && item && stage && reason ? {
      order: data, item, key: crypto.randomUUID(),
      body: { ticketId: item.id, expectedVersion: item.version, sourceStage: stage, quantity: selected, reason, note },
    } : undefined);
    if (!request) return;
    locked.current = true;
    setAttempt(request);
    setFailure('');
    try {
      const result = await send({ venue, orderId: request.order.orderId, key: request.key, body: request.body }).unwrap();
      setComplete({ order: request.order, item: request.item, result });
      setAttempt(undefined);
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
      if (status === 409) {
        setAttempt(undefined);
        setSource(undefined);
        void refresh(request.item);
      } else if (status === 400 || status === 401 || status === 403 || status === 404) {
        setAttempt(undefined);
        setFailure('Cancellation was not accepted. Check this order and your venue access.');
      } else {
        setFailure('Couldn’t confirm whether the cancellation saved. Retry the same request to check safely.');
      }
    } finally {
      locked.current = false;
    }
  }

  function choose(next: CancellationTicket) {
    setActive(next.id); setSource(undefined); setQuantity(1); setReviewed(undefined);
  }

  const quantityBox = <section className="s30-card" aria-labelledby="s30-qty">
    <h2 id="s30-qty">{stale ? 'Unserved Quantity to Cancel' : '3. Unserved Quantity'}</h2>
    <div className="s30-stepper">
      <button type="button" aria-label="Decrease quantity" disabled={selected <= 1 || !!attempt || busy}
        onClick={() => setQuantity(selected - 1)}>−</button>
      <output aria-label="Selected quantity">{selected}</output>
      <button type="button" aria-label="Increase quantity" disabled={selected >= max || !!attempt || busy}
        onClick={() => setQuantity(selected + 1)}>+</button>
    </div>
    <p className="s30-centered">{selected} of {max} unserved {max === 1 ? 'unit' : 'units'} selected</p>
  </section>;

  return <section className="s30" aria-label="Cancel unserved quantity">
    <div className="s30-top">
      <Link className="s30-link" href={back} prefetch={false}><Icon name="back" />
        {data || complete ? `Back to Order #${reference} • ${(data ?? complete?.order)?.table}` : 'Back to live queue'}
      </Link>
      {(data || complete) && <span className="s30-pill s30-paid">{complete ? 'Cancellation Recorded' : remaining.length ? '● Active Paid Order' : 'Paid Order'}</span>}
    </div>
    {complete ? <Completion complete={complete} back={back} ledger={`${base}/refund-decisions?decision=${encodeURIComponent(complete.result.cancellationId)}`} /> : <>
      <header className="s30-title"><h1>Cancel unserved quantity</h1>
        <p>Select an unserved item, confirm its current kitchen stage, and record the cancellation reason.</p></header>
      {!reference && <p>Open a paid order from the live queue to cancel an unserved quantity.</p>}
      {!data && query.isFetching && <p role="status">Loading the paid order…</p>}
      {query.isError && <div className="s30-warning" role="alert">Couldn’t load the current ticket quantities. <button type="button" onClick={() => void refresh(history)}>Refresh Ticket</button></div>}
      {failure && <div className="s30-warning" role="alert">{failure}
        {attempt && <button type="button" disabled={isLoading} onClick={() => void submit(attempt)}>Retry same cancellation</button>}
      </div>}
      {data && !remaining.length && !history && <p>No unserved quantities remain on this order.</p>}
      {data && item && (remaining.length > 0 || history) && <>
        {history && <div className="s30-warning" role="alert"><Icon name="warning" /><div>
          <h2>Stale Ticket Detected — Quantities Refreshed</h2>
          <p>{busy ? 'Loading the latest ticket…' : 'Review the refreshed quantities below before retrying cancellation.'}</p>
        </div></div>}
        <div className="s30-grid">
          <div className="s30-form">
            {history ? <section className="s30-card">
              <h2>Refreshed Component</h2>
              <div className="s30-spread"><strong>{item.name} • {item.station}</strong>
                <span className="s30-pill">{item.quantities.served} Served · {unserved(item)} Unserved</span></div>
              <div className="s30-comparison">
                <div><small>Previous view</small><strong>{unserved(history)} unserved</strong></div>
                <div><small>Refreshed</small><strong>{unserved(item)} unserved remaining</strong></div>
              </div>
              <p>Reason preserved: {reason ? cancellationReasons[reason] : 'Choose a reason below'}</p>
              {remaining.some(row => row.id !== item.id) && <button type="button" disabled={busy || !!attempt}
                onClick={() => { const other = remaining.find(row => row.id !== item.id); if (other) { choose(other); setHistory(undefined); } }}>
                Choose another component
              </button>}
            </section> : <section className="s30-card">
              <div className="s30-spread"><h2>1. Select Component</h2><small>{remaining.length} unserved items</small></div>
              <ul className="s30-components">{remaining.map(row => <li key={row.id}>
                <button type="button" className="s30-component" aria-pressed={item.id === row.id}
                  disabled={!!attempt || busy} onClick={() => choose(row)}>
                  <span className="s30-radio" aria-hidden="true" />
                  <span><strong>{row.purchased}× {row.name} — {row.station}</strong>
                    <small>{row.unitCents === null ? 'Paid allocation unavailable' : `${amount(row.unitCents)} each`} • {unserved(row)} unserved</small></span>
                  <span className="s30-pill">{unserved(row)} unserved</span>
                </button>
              </li>)}</ul>
            </section>}
            <div className="s30-pair">
              <section className="s30-card"><h2>{stale ? 'Source Stage Updated' : '2. Source Stage'}</h2>
                <div className="s30-stages">{stages.filter(([key]) => key !== 'awaitingDispatch' || item.quantities[key] > 0).map(([key, label]) =>
                  <button type="button" key={key} aria-pressed={stage === key} disabled={!item.quantities[key] || !!attempt || busy}
                    onClick={() => { setSource(key); setQuantity(1); setReviewed(undefined); }}>{label}</button>)}
                </div>
              </section>
              {quantityBox}
            </div>
            <section className="s30-card"><h2>4. Cancellation Reason <small>(Required)</small></h2>
              <div className="s30-reasons">{reasons.map(([key, label]) =>
                <button type="button" key={key} aria-pressed={reason === key} disabled={!!attempt || busy}
                  onClick={() => setReason(key)}>{reason === key && <Icon name="check" />}{label}</button>)}</div>
              <label className="s30-note">Manager Note (Optional)
                <input value={note} maxLength={250} disabled={!!attempt || busy} placeholder="Add service context. Don’t include guest details."
                  onChange={event => setNote(event.target.value)} />
              </label>
            </section>
          </div>
          <aside className="s30-card s30-impact" aria-label="Service Impact Preview">
            <h2>{stale ? 'Review Required' : 'Service Impact Preview'}</h2>
            {history && <label className="s30-review">
              <input type="checkbox" checked={reviewed === item.version} disabled={busy || !max || !!attempt}
                onChange={event => setReviewed(event.target.checked ? item.version : undefined)} />
              I have reviewed the refreshed unserved quantity ({units(max)} remaining)
            </label>}
            <div className="s30-impact-tile"><Icon name="kitchen" /><div><strong>Kitchen Impact</strong>
              <p>Removes {selected}× {item.name} from outstanding work at {item.station} when the queues refresh.</p></div></div>
            <div className="s30-impact-tile"><Icon name="table" /><div><strong>Floor / Runner Impact</strong>
              <p>{stage === 'ready' ? `${data.table} pass count for this order changes from ${pass} to ${pass - selected}.`
                : 'Ready-at-pass and served quantities stay unchanged.'}</p></div></div>
            <div className="s30-impact-tile s30-money"><Icon name="money" /><div><strong>Financial Impact</strong>
              <p>{item.unitCents === null ? 'Records a refund decision for later review. The paid allocation is unavailable.'
                : `Records a suggested ${amount(item.unitCents * selected)} refund decision. No money is moved.`}</p></div></div>
            <button type="button" className="s30-primary" disabled={!valid} onClick={() => void submit()}><Icon name="cancel" />
              {isLoading ? 'Recording cancellation…' : `${stale ? 'Retry' : 'Confirm'} Cancellation (${units(selected)})`}</button>
            {stale && <button type="button" disabled={busy || !!attempt} onClick={() => void refresh(history)}>Refresh Ticket</button>}
            <Link className="s30-link" href={back} prefetch={false}>Cancel</Link>
          </aside>
        </div>
      </>}
    </>}
  </section>;
}
