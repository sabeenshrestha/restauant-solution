'use client';

import Link from 'next/link';
import { type FormEvent, useRef, useState } from 'react';
import { staffApi } from '../../../../../../state/staff-api';
import type { TransferLocation, TransferOrder, TransferResult } from '../../../../../../state/service-queue-types';
import '../../../../service-board.css';
import './transfer-order.css';

const pattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const focusHeading = (heading: HTMLHeadingElement | null) => { heading?.focus(); };
const clean = (reference: string) => reference.trim().replace(/^#/, '');
const location = (table?: Omit<TransferLocation, 'id'> | null) =>
  table ? `${table.floor} · ${table.label}` : 'Original table unavailable';

function errorText(error: unknown) {
  if (error && typeof error === 'object' && 'data' in error && error.data &&
      typeof error.data === 'object' && 'message' in error.data && typeof error.data.message === 'string')
    return error.data.message;
  return 'Couldn’t confirm the result. Reload the order to check its current table.';
}

function OtherOrders({ order }: { order: TransferOrder }) {
  return <div><h3>Other orders stay at {order.current.label}</h3>
    {order.otherReferences.length > 0 && <ul>{[...new Set(order.otherReferences)].map(reference =>
      <li key={reference}>Order {reference}</li>)}</ul>}
    {order.moreOrders && <p>Other paid orders not listed here also stay where they are.</p>}
    <p>Moving this order does not change any other order or table assignment.</p>
  </div>;
}

export function TransferOrderPanel({ venue, initial }: { venue: string; initial: string }) {
  const [input, setInput] = useState(initial);
  const [reference, setReference] = useState(pattern.test(clean(initial)) ? clean(initial) : '');
  const [invalid, setInvalid] = useState(!!initial && !reference);
  const [targetId, setTargetId] = useState('');
  const [review, setReview] = useState<{ order: TransferOrder; to: TransferLocation } | null>(null);
  const [completed, setCompleted] = useState<{ result: TransferResult; order: TransferOrder } | null>(null);
  const [failure, setFailure] = useState('');
  const [move, { isLoading }] = staffApi.useTransferOrderMutation();
  const locked = useRef(false);
  const query = staffApi.useOrderTransferQuery({ venue, reference }, { skip: !reference || !!completed,
    refetchOnMountOrArgChange: true });
  const order = query.isError || clean(input) !== reference ? undefined : query.currentData;
  const floors = [...new Set(order?.destinations.map(table => table.floor))];
  const target = order?.destinations.find(table => table.id === targetId);
  const base = `/staff/venues/${encodeURIComponent(venue)}/management`;

  function load(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = clean(input);
    setInvalid(!pattern.test(value));
    setTargetId(''); setReview(null); setFailure('');
    if (!pattern.test(value)) { setReference(''); return; }
    if (reference === value) void query.refetch();
    else setReference(value);
  }

  async function confirm() {
    if (!review || locked.current) return;
    locked.current = true;
    const { order: selected, to } = review;
    try {
      const result = await move({ venue, orderId: selected.orderId, body: { from: selected.current.id, to: to.id,
        version: selected.version, settingsVersion: selected.settingsVersion } }).unwrap();
      setCompleted({ result, order: selected });
      setFailure('');
    } catch (error) {
      setFailure(errorText(error));
      setTargetId('');
      void query.refetch();
    } finally {
      setReview(null);
      locked.current = false;
    }
  }

  return <section className="service-board rs-order-transfer" aria-labelledby="transfer-title">
    <div className="service-board-heading">
      <div><p className="rs-eyebrow">Live service · Paid orders</p>
        <h1 id="transfer-title">Transfer one order</h1></div>
      <Link prefetch={false} href={`${base}#work-queue`}>Back to live queue</Link>
    </div>
    {completed ? <>
      <div className="rs-transfer-card">
        <h2 tabIndex={-1} ref={focusHeading}>Order {completed.result.reference} moved to {location(completed.result.to)}</h2>
        <p>Kitchen, Runner and Manager queues will show the new destination on refresh. Already-served quantities are unchanged.</p>
        <dl className="rs-stalled-metadata">
          <div><dt>Original table</dt><dd>{location(completed.order.original)}</dd></div>
          <div><dt>Moved from</dt><dd>{location(completed.result.from)}</dd></div>
          <div><dt>Current table</dt><dd>{location(completed.result.to)}</dd></div>
        </dl>
        <OtherOrders order={completed.order} />
        <p>The move was recorded in <Link prefetch={false} href={`${base}/audit`}>Audit history</Link>.</p>
      </div>
      <button type="button" onClick={() => {
        setCompleted(null); setReference(''); setInput(''); setTargetId('');
      }}>Transfer another order</button>
    </> : <>
      <p>Move only this order’s outstanding dishes. Other orders at the source table stay there.</p>
      {!review && <form className="service-controls rs-expediter-search" onSubmit={load}>
        <label>Order reference<input value={input} maxLength={65} autoComplete="off" spellCheck={false}
          onChange={event => { setInput(event.target.value); setInvalid(false); }} /></label>
        <button type="submit">Find order</button>
      </form>}
      {invalid && <p role="alert">Enter the exact order reference from the live queue.</p>}
      {failure && <p role="alert">{failure}</p>}
      {query.isFetching && !order && <p role="status">Loading order and destination tables…</p>}
      {query.isError && !failure && <p role="alert">{errorText(query.error)}</p>}
      {review ? <section className="rs-transfer-card" aria-labelledby="confirm-transfer">
        <p className="rs-eyebrow">Moving one order · {review.order.reference}</p>
        <h2 id="confirm-transfer" tabIndex={-1} ref={focusHeading}>Confirm order transfer</h2>
        <dl className="rs-stalled-metadata">
          <div><dt>From</dt><dd>{location(review.order.current)}</dd></div>
          <div><dt>To</dt><dd>{location(review.to)}</dd></div>
        </dl>
        <p>Only order {review.order.reference} will move. Other orders stay at {review.order.current.label}.</p>
        <p>Kitchen and Runner will see the new destination when their queues refresh.</p>
        <div className="rs-transfer-actions">
          <button type="button" disabled={isLoading} onClick={() => setReview(null)}>Cancel</button>
          <button type="button" className="rs-transfer-primary" disabled={isLoading || query.isError}
            onClick={() => void confirm()}>{isLoading ? 'Moving order…' : `Confirm move to ${review.to.label}`}</button>
        </div>
      </section> : order && <div className="rs-transfer-grid">
        <section className="rs-transfer-card" aria-labelledby="selected-order">
          <p className="rs-eyebrow">Selected order · Moving one order</p>
          <h2 id="selected-order">Order {order.reference}</h2>
          <dl className="rs-stalled-metadata">
            <div><dt>Original table</dt><dd>{location(order.original)}</dd></div>
            <div><dt>Current table</dt><dd>{location(order.current)}</dd></div>
          </dl>
          <h3>Outstanding dishes</h3>
          <ul>{order.items.map(item => <li key={item.id}>{item.remaining} × {item.name} · {item.station}</li>)}</ul>
          <OtherOrders order={order} />
        </section>
        <section className="rs-transfer-card" aria-labelledby="transfer-destination">
          <h2 id="transfer-destination">Select destination table</h2>
          {floors.length ? <label>Destination table
            <select value={targetId} onChange={event => setTargetId(event.target.value)}>
              <option value="">Choose a table</option>
              {floors.map(floor => <optgroup key={floor} label={floor}>
                {order.destinations.filter(table => table.floor === floor).map(table =>
                  <option key={table.id} value={table.id}>{table.label}</option>)}
              </optgroup>)}
            </select>
          </label> : <p>No other active table is available in this venue.</p>}
          <h3>Transfer summary</h3>
          <p>{target ? `Order ${order.reference} → ${location(target)}` : 'Select a table to review the move.'}</p>
          <button type="button" className="rs-transfer-primary" disabled={!target || query.isFetching}
            onClick={() => { if (target) { setFailure(''); setReview({ order, to: target }); } }}>
            Review move{target ? ` to ${target.label}` : ''}
          </button>
        </section>
      </div>}
    </>}
  </section>;
}
