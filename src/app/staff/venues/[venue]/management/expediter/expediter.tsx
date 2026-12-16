'use client';

import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';
import { staffApi } from '../../../../../../state/staff-api';
import { type ExpediterOrder, queueLifetime, type ServiceStage } from '../../../../../../state/service-queue-types';
import '../../../../service-board.css';

const stages = [
  ['awaitingDispatch', 'Awaiting dispatch'], ['sent', 'Waiting to start'], ['preparing', 'Preparing'],
  ['ready', 'Ready at pass'], ['served', 'Served'], ['cancelled', 'Cancelled'],
] as const;
const referencePattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const clean = (value: string) => value.trim().replace(/^#/, '');
const displayTime = (value: string) => new Date(value).toLocaleTimeString('en-AU');

function group(rows: ExpediterOrder['rows']) {
  const stations = new Map<string, ExpediterOrder['rows']>();
  for (const row of rows) {
    const sibling = stations.get(row.stationId) ?? [];
    sibling.push(row);
    stations.set(row.stationId, sibling);
  }
  return [...stations.values()];
}

function OrderStations({ order }: { order: ExpediterOrder }) {
  return <>
    <dl className="rs-stalled-metadata rs-expediter-overview">
      <div><dt>Paid order</dt><dd>{order.reference}</dd></div>
      <div><dt>Table destination</dt><dd>{order.destination
        ? `${order.destination.floor} · ${order.destination.label}` : 'Table unavailable'}</dd></div>
      <div><dt>Paid at</dt><dd><time dateTime={order.paidAt}>{displayTime(order.paidAt)}</time></dd></div>
    </dl>
    {!order.rows.length && <p>No station tickets have been recorded for this paid order.</p>}
    <div className="service-orders">
      {group(order.rows).map(rows => {
        const first = rows[0];
        const sum = (kind: ServiceStage) => rows.reduce((total, row) => total + row.quantities[kind], 0);
        const waiting = sum('awaitingDispatch') + sum('sent') + sum('preparing');
        const ready = sum('ready');
        return <article className="rs-guest-card service-order rs-expediter-station" key={first.stationId}>
          <h2>{first.station}</h2>
          <p>{waiting ? `${waiting} waiting or preparing` : ready ? 'Ready for runner' : 'No outstanding dishes'}
            {waiting > 0 && ready > 0 ? ` · ${ready} ready at pass` : ''}</p>
          <ul>{rows.map(row => <li key={row.id}>
            <strong>{row.name}</strong>
            <p>{stages.filter(([kind]) => row.quantities[kind] > 0)
              .map(([kind, label]) => `${row.quantities[kind]} ${label}`).join(' · ')}</p>
          </li>)}</ul>
        </article>;
      })}
    </div>
  </>;
}

export function Expediter({ venue, initial }: { venue: string; initial: string }) {
  const [input, setInput] = useState(initial);
  const [reference, setReference] = useState(referencePattern.test(clean(initial)) ? clean(initial) : '');
  const [invalid, setInvalid] = useState(!!initial && !reference);
  const query = staffApi.useExpediterOrderQuery({ venue, reference }, {
    skip: !reference, pollingInterval: 10_000, skipPollingIfUnfocused: true,
  });
  const { data, fulfilledTimeStamp, error, isFetching, isError, refetch } = query;
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!fulfilledTimeStamp) return;
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, [fulfilledTimeStamp]);
  const code = error && 'status' in error ? error.status : undefined;
  const hidden = code === 400 || code === 401 || code === 403 || code === 404 || code === 409;
  const visible = !hidden && data?.reference === reference ? query.currentData : undefined;
  const stale = isError || !!fulfilledTimeStamp && now - fulfilledTimeStamp >= queueLifetime;

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = clean(input);
    const valid = referencePattern.test(value);
    setInvalid(!valid);
    if (!valid) { setReference(''); return; }
    if (reference === value) {
      if (!isFetching) void refetch();
    } else setReference(value);
  }

  return <section className="service-board rs-expediter" aria-labelledby="expediter-title">
    <div className="service-board-heading"><div><p className="rs-eyebrow">Paid orders only · Read-only</p>
      <h1 id="expediter-title">Whole-order expediter</h1></div>
      <Link prefetch={false} href={`/staff/venues/${encodeURIComponent(venue)}/management#work-queue`}>Back to live queue</Link>
    </div>
    <form className="service-controls rs-expediter-search" onSubmit={search}>
      <label>Order reference<input value={input} maxLength={65} autoComplete="off" spellCheck={false}
        onChange={event => { setInput(event.target.value); setInvalid(false); }} /></label>
      <button type="submit">Find order</button>
      {reference && <button type="button" onClick={() => { setInput(''); setReference(''); }}>Clear order</button>}
    </form>
    {invalid && <p role="alert">Enter the exact order reference from the queue or receipt.</p>}
    {!reference && !invalid && <p>No order selected. Enter its reference or open an order from the live queue.</p>}
    {isFetching && !visible && <p role="status">Looking up paid order…</p>}
    {isError && !visible && <p role="status">{code === 404 ? 'No paid order with that reference in this venue.'
      : code === 409 ? 'A complete station view is unavailable for this reference. Check with support.'
      : 'Couldn’t load the order. Check the reference, connection, or venue access.'}</p>}
    {visible && <>
      <div className="service-board-heading">
        <p role="status">{stale ? 'Last known view' : 'Live view'} · Updated <time dateTime={visible.asOf}>{displayTime(visible.asOf)}</time></p>
        <button type="button" disabled={isFetching} onClick={() => void refetch()}>Refresh order</button>
      </div>
      <OrderStations order={visible} />
      {visible.rows.some(row => stages.slice(0, 4).some(([stage]) => row.quantities[stage] > 0)) &&
        <Link prefetch={false}
          href={`/staff/venues/${encodeURIComponent(venue)}/management/cancel-quantity?reference=${encodeURIComponent(reference)}`}>
          Cancel unserved quantity
        </Link>}
    </>}
  </section>;
}
