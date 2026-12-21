'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { acknowledgementWarningMinutes } from '../../../../state/acknowledgement-warning.mjs';
import { StationCheckIns, StationPresence } from './station-check-ins';
import { useOfflineService } from './use-offline-service';
import { OfflineServiceBoard } from './offline-service-board';
import { useServiceFilters } from './service-filters';
import { staffApi } from '../../../../state/staff-api';
import '../../service-board.css';
import { queueLifetime, type ServiceAction, type ServiceRow, type ServiceStage } from '../../../../state/service-queue-types';

export const serviceQueuePollInterval = 10_000;
const names: Record<ServiceStage, string> = {
  awaitingDispatch: 'Yet to be sent', sent: 'Sent to kitchen', preparing: 'In preparation',
  ready: 'Ready at pass', served: 'Served', cancelled: 'Cancelled',
};
const activeStages = ['awaitingDispatch', 'sent', 'preparing', 'ready'] as const;
const count = (row: ServiceRow) => activeStages.reduce((total, stage) => total + row.quantities[stage], 0);
type Mode = 'kitchen' | 'runner' | 'management';

function subscribe(fn: () => void) {
  window.addEventListener('online', fn);
  window.addEventListener('offline', fn);
  return () => { window.removeEventListener('online', fn); window.removeEventListener('offline', fn); };
}
function errorMessage(value: unknown) {
  if (value && typeof value === 'object' && 'data' in value &&
      value.data && typeof value.data === 'object' && 'message' in value.data && typeof value.data.message === 'string') {
    return value.data.message;
  }
  return 'Can’t confirm the change. Refresh the queue before retrying.';
}

export function useLiveServiceQueue(venue: string) {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  const query = staffApi.useServiceQueueQuery(venue, { pollingInterval: online ? serviceQueuePollInterval : 0, skipPollingIfUnfocused: true });
  const [, tickClock] = useState(0);
  const { refetch } = query;
  useEffect(() => {
    const tick = window.setInterval(() => tickClock(n => n + 1), 5000);
    const onVisible = () => { if (navigator.onLine && document.visibilityState === 'visible') void refetch(); };
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refetch]);
  const blocked = query.error && 'status' in query.error && [401, 403, 409].includes(Number(query.error.status));
  const snapshot = blocked ? undefined : query.currentData;
  // Use server time for ticket ages, monotonic client time for snapshot freshness.
  const elapsed = snapshot ? performance.now() - snapshot.startedAt : Infinity;
  const now = snapshot ? Date.parse(snapshot.asOf) + elapsed : 0;
  const stale = !online || query.isError || !snapshot || !Number.isFinite(now) || elapsed < 0 || elapsed >= queueLifetime;
  return { query, snapshot, stale, online, now };
}

function TicketActions({ venue, row, mode, stale, startedAt }: { venue: string; row: ServiceRow; mode: Mode; stale: boolean; startedAt: number }) {
  const [save, request] = staffApi.useSubmitServiceActionMutation();
  const [quantity, select] = useState(1);
  const [problem, setProblem] = useState<string>();
  const [savedVersion, setSavedVersion] = useState<number>();
  const busy = useRef(false);
  const retry = useRef<{ intent: string; key: string } | undefined>(undefined);
  const waiting = stale || request.isLoading || (savedVersion !== undefined && row.version < savedVersion);
  const ready = row.quantities.ready;
  async function submit(kind: ServiceAction['kind'], size: number) {
    if (waiting || busy.current || performance.now() - startedAt >= queueLifetime || (kind === 'serve' && (!row.destination || row.assignment === 'assigned'))) return;
    const target = kind === 'serve' && row.destination
      ? { kind, tableId: row.destination.id, assignmentVersion: row.destination.assignmentVersion } as const
      : kind !== 'serve' ? { kind } : null;
    if (!target) return;
    busy.current = true;
    setProblem(undefined);
    try {
      const intent = JSON.stringify([target, row.version, size]);
      if (intent !== retry.current?.intent) retry.current = { intent, key: crypto.randomUUID() };
      const body: ServiceAction = { ...target, ticketId: row.ticketId, expectedVersion: row.version,
        quantity: size, actionId: retry.current.key };
      const reply = await save({ venue, body }).unwrap();
      setSavedVersion(reply.version);
      retry.current = undefined;
    } catch (error) {
      setProblem(errorMessage(error));
    } finally { busy.current = false; }
  }
  if (mode === 'management') return null;
  if (mode === 'runner' && row.assignment === 'assigned')
    return <p className="service-badge">Assigned to another runner</p>;
  if (!row.destination && mode === 'runner') return <p className="service-badge">Destination unavailable. Ask a manager.</p>;
  if (mode === 'kitchen' && !row.stationAvailable) return <p className="service-badge">Station unavailable. Ask a manager.</p>;
  const q = Math.min(Math.max(1, quantity), ready);
  return <div className="service-actions">
    {mode === 'kitchen' ? <>
      {!row.acknowledged && row.quantities.sent > 0 && <button type="button" disabled={waiting} onClick={() => void submit('acknowledge', 0)}>Acknowledge</button>}
      {row.acknowledged && row.quantities.sent > 0 && <button type="button" disabled={waiting} onClick={() => void submit('start', 1)}>Start 1</button>}
      {row.acknowledged && row.quantities.sent > 1 && <button type="button" disabled={waiting} onClick={() => void submit('start', row.quantities.sent)}>Start all ({row.quantities.sent})</button>}
      {row.quantities.preparing > 0 && <button type="button" disabled={waiting} onClick={() => void submit('ready', 1)}>Mark 1 ready</button>}
      {row.quantities.preparing > 1 && <button type="button" disabled={waiting} onClick={() => void submit('ready', row.quantities.preparing)}>Mark all ready ({row.quantities.preparing})</button>}
    </> : ready > 0 && <>
      <label>Deliver quantity for {row.name}<input type="number" min={1} max={ready} value={q} disabled={waiting}
        onChange={event => select(Math.floor(Number(event.target.value)) || 1)} /></label>
      <button type="button" disabled={waiting} onClick={() => void submit('serve', q)}>Confirm served ({q})</button>
    </>}
    {problem && <p role="alert">{problem}</p>}
  </div>;
}

function DeliverySummary({ items }: { items: ServiceRow[] }) {
  const ready = items.reduce((total, row) => total + row.quantities.ready, 0);
  const cooking = items.reduce((total, row) => total + row.quantities.preparing, 0);
  return <p className="delivery-summary">
    <span>{ready} ready</span>
    {cooking > 0 && <span>{cooking} still cooking</span>}
  </p>;
}

function orderGroups(rows: ServiceRow[]) {
  const groups = new Map<string, ServiceRow[]>();
  for (const row of rows) {
    const items = groups.get(row.orderId) ?? [];
    items.push(row);
    groups.set(row.orderId, items);
  }
  return [...groups.values()];
}

function StalledTicketDetail({ row, items, warning, now, stale, lastSeenAt, close }: {
  row: ServiceRow | undefined; items: ServiceRow[]; warning: number; now: number; stale: boolean; lastSeenAt?: string | null; close: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const end = row?.acknowledgedAt ? Date.parse(row.acknowledgedAt) : now;
  const seconds = row ? Math.max(0, Math.floor((end - Date.parse(row.paidAt)) / 1000)) : 0;
  const elapsed = `${Math.floor(seconds / 60)} min ${seconds % 60} sec`;
  return <section className="rs-stalled-detail" aria-labelledby="stalled-ticket-title">
    <div className="service-board-heading">
      <h3 id="stalled-ticket-title" tabIndex={-1} ref={heading}>Stalled ticket detail</h3>
      <button type="button" onClick={close}>Back to queue</button>
    </div>
    {stale && <p className="service-warning" role="status">Last known view. Refresh to confirm the current ticket status.</p>}
    {!row ? <p>{stale ? 'Ticket details are unavailable.' : 'This ticket is no longer in the active queue.'}</p> : <>
      <p role="status" className={row.overdue ? 'service-warning' : 'service-badge'}>
        {row.acknowledged ? stale ? 'Last known: acknowledged by kitchen.' : 'Stall resolved: acknowledged by kitchen.'
          : row.overdue ? `Unacknowledged after ${warning} minutes. Check with the station.`
          : `Awaiting acknowledgement. Current warning threshold: ${warning} minutes.`}
      </p>
      <dl className="rs-stalled-metadata">
        <div><dt>Order</dt><dd>{row.reference}</dd></div>
        <div><dt>Destination</dt><dd>{row.destination ? `${row.destination.floor} · ${row.destination.label}` : 'Table unavailable'}</dd></div>
        <div><dt>Station</dt><dd>{row.station}</dd></div>
        <div><dt>Paid at</dt><dd><time dateTime={row.paidAt}>{new Date(row.paidAt).toLocaleTimeString('en-AU')}</time></dd></div>
        <div><dt>{row.acknowledgedAt ? 'Time to acknowledge' : 'Elapsed wait'}</dt><dd>{elapsed}</dd></div>
        <div><dt>Station check-in</dt><dd><StationPresence at={lastSeenAt} stale={stale || !row.stationAvailable} now={now} /></dd></div>
      </dl>
      <h4>Outstanding dishes at this station</h4>
      <ul className="rs-stalled-dishes">
        {items.map(item => <li key={item.ticketId}><strong>{count(item)} × {item.name}</strong>
          <p>{activeStages.filter(stage => item.quantities[stage] > 0)
            .map(stage => `${item.quantities[stage]} ${names[stage]}`).join(' · ')}</p>
          {item.modifiers.length > 0 && <p>{item.modifiers.join(' · ')}</p>}
          {item.note && <p>Dish note: {item.note}</p>}
        </li>)}
      </ul>
    </>}
  </section>;
}

export function ServiceBoard({ venue, mode }: { venue: string; mode: Mode }) {
  const { query, snapshot: live, stale, online, now } = useLiveServiceQueue(venue);
  const roleChanged = live?.role && (mode === 'management'
    ? live.role !== 'manager' && live.role !== 'super_admin'
    : live.role !== (mode === 'kitchen' ? 'cook' : 'runner'));
  const snapshot = roleChanged ? undefined : live;
  const { floor, setFloor, station, setStation, completed, setCompleted, showOffline, setShowOffline } = useServiceFilters();
  const status = query.error && 'status' in query.error ? query.error.status : undefined;
  const accessDenied = status === 401 || status === 403 || status === 409 || !!roleChanged;
  const [dismissed, setDismissed] = useState<string>();
  const unreachable = !online || status === 'FETCH_ERROR' || status === 'TIMEOUT_ERROR' ||
    (typeof status === 'number' && status >= 500);
  const offline = useOfflineService({ venue, role: mode === 'management' ? null : mode,
    snapshot, fresh: !stale && !query.isFetching, connected: !unreachable, denied: accessDenied });
  const lastTerminal = offline.state?.edits.findLast(edit => edit.status !== 'pending');
  const shownResult = lastTerminal && dismissed !== lastTerminal.body.actionId;
  const showCache = mode !== 'management' && !!offline.state &&
    (unreachable || showOffline || offline.replaying || shownResult || offline.state.edits.some(edit => edit.status === 'pending'));
  const [readyForMe, setReadyForMe] = useState(false);
  const [filter, setFilter] = useState<ServiceStage | 'all'>('all');
  const [ticket, setTicket] = useState<string>();
  const warningHeading = useRef<HTMLHeadingElement>(null);
  const queueHeading = useRef<HTMLHeadingElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (!ticket && restoreFocus.current) {
      (warningHeading.current ?? queueHeading.current)?.focus();
      restoreFocus.current = false;
    }
  }, [ticket]);
  const title = mode === 'kitchen' ? 'Station board' : mode === 'runner' ? 'Runner deliveries' : 'Live kitchen queue';
  const rows = snapshot?.rows ?? [];
  const floors = [...new Set(rows.flatMap(row => row.destination ? [row.destination.floor] : []))].sort();
  const selectedFloor = floors.includes(floor) ? floor : '';
  const selectedStation = snapshot?.stations.some(s => s.id === station) ? station : '';
  useEffect(() => {
    if (!snapshot) return;
    if (floor && !selectedFloor) setFloor('');
    if (station && !selectedStation) setStation('');
  }, [snapshot, floor, selectedFloor, station, selectedStation, setFloor, setStation]);
  const filtered = rows.filter(row => mode === 'kitchen'
    ? (!selectedStation || selectedStation === row.stationId) && (completed ? row.quantities.ready + row.quantities.cancelled > 0 : row.quantities.sent + row.quantities.preparing > 0)
    : mode === 'runner' ? (!selectedFloor || row.destination?.floor === selectedFloor) : filter === 'all' || row.quantities[filter] > 0);
  const canDeliver = (row: ServiceRow) => row.quantities.ready > 0 &&
    row.destination !== null && (row.assignment === 'mine' || row.assignment === 'unassigned');
  const groups = orderGroups(filtered);
  const managementTotals = new Map<string, number>();
  if (mode === 'management') {
    for (const row of rows) managementTotals.set(row.orderId, (managementTotals.get(row.orderId) ?? 0) + count(row));
  }
  const readyGroups = mode === 'runner' ? groups.filter(items => items.some(canDeliver)) : [];
  const visibleGroups = mode === 'runner' && readyForMe ? readyGroups : groups;
  const warning = acknowledgementWarningMinutes(snapshot?.acknowledgementWarningMinutes);
  const waiting = rows.filter(row => row.overdue);
  const selected = mode === 'management' ? rows.find(row => row.ticketId === ticket) : undefined;
  const detailItems = selected ? rows.filter(row =>
    row.orderId === selected.orderId && row.stationId === selected.stationId && count(row) > 0) : [];
  const detailOpen = mode === 'management' && !!ticket;
  const stationCheckIn = snapshot?.stations.find(station => station.id === selected?.stationId)?.lastSeenAt;
  if (showCache) {
    function retry() { offline.retry(); if (online) void query.refetch(); }
    return <OfflineServiceBoard mode={mode} model={offline} connected={!unreachable}
      station={station} setStation={setStation} completed={completed} floor={floor} setFloor={setFloor} retry={retry} close={() => {
        setDismissed(lastTerminal?.body.actionId); setShowOffline(false); retry();
      }} />;
  }
  return <section className="service-board" aria-label={title}>
    <div className="service-board-heading">
      <div><p className="rs-eyebrow">Paid items only</p><h2 ref={queueHeading} tabIndex={-1}>{title}</h2></div>
      <button type="button" disabled={!online || query.isFetching} onClick={() => void query.refetch()}>Refresh queue</button>
    </div>
    {snapshot && <p role="status">{stale ? 'Last known view · actions unavailable' : 'Connected'} · Last update {new Date(snapshot.asOf).toLocaleTimeString('en-AU')}</p>}
    {roleChanged && <p role="alert">Your venue role changed. <Link href="/staff/venues">Return to venue access</Link></p>}
    {offline.problem && <p role="alert" className="service-warning">{offline.problem}</p>}
    {showOffline && !offline.state && !offline.problem && !accessDenied &&
      <p role="status">No verified offline cache available yet. Connect to refresh the board.</p>}
    {mode !== 'management' && offline.state && (mode === 'runner' || offline.state.edits.length > 0) && <button type="button" onClick={() => setShowOffline(true)}>Offline Cache
      {offline.state.edits.length > 0 && ' · Sync results'}</button>}
    {query.isLoading && <p role="status">Loading paid work…</p>}
    {!online && <p className="service-warning">Offline. The last loaded view is read-only; a verified device cache is not available.</p>}
    {query.isError && <p className="service-warning" role="alert">{snapshot ? 'The queue couldn’t refresh. Check the connection before acting.' : 'The service queue is unavailable.'}</p>}
    {mode === 'runner' && <div className="service-controls" id="runner-floor-filter"><label>Filter by floor<select disabled={!snapshot} value={selectedFloor} onChange={event => setFloor(event.target.value)}>
        <option value="">All floors</option>{floors.map(f => <option key={f}>{f}</option>)}
      </select></label></div>}
    {mode === 'runner' && <fieldset className="service-controls" disabled={!snapshot}>
      <legend>Delivery view</legend>
      <button type="button" aria-pressed={!readyForMe} onClick={() => setReadyForMe(false)}>All outstanding</button>
      <button type="button" aria-pressed={readyForMe} onClick={() => setReadyForMe(true)}>
        Ready for me{!stale && ` (${readyGroups.length})`}
      </button>
    </fieldset>}
    {detailOpen && <StalledTicketDetail row={selected} items={detailItems} warning={warning}
      now={stale && snapshot ? Date.parse(snapshot.asOf) : now} stale={stale} lastSeenAt={stationCheckIn}
      close={() => { restoreFocus.current = true; setTicket(undefined); }} />}
    {snapshot && !detailOpen && <>
      {mode === 'kitchen' && <div className="service-controls">
        <label id="station-filter">Preparation station<select value={selectedStation} onChange={event => setStation(event.target.value)}>
          <option value="">All stations</option>{snapshot.stations.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select></label>
        <button type="button" id="station-completed-filter" aria-pressed={completed} onClick={() => setCompleted(!completed)}>{completed ? 'Showing ready and cancelled' : 'Show ready and cancelled'}</button>
      </div>}
      {mode === 'kitchen' && selectedStation && <StationCheckIns key={`${venue}:${selectedStation}`}
        venue={venue} stationId={selectedStation} online={online} />}
      {mode === 'management' && <>
        <fieldset className="service-controls"><legend>Queue stage</legend>
          {(['all', ...activeStages] as const).map(stage => {
            const relevant = rows.filter(row => stage === 'all' ? count(row) : row.quantities[stage]);
            const orderCount = orderGroups(relevant).length;
            const dishCount = relevant.reduce((n, row) => n + (stage === 'all' ? count(row) : row.quantities[stage]), 0);
            return <button key={stage} type="button" aria-pressed={stage === filter} onClick={() => setFilter(stage)}>
              {stage === 'all' ? 'All active' : names[stage]} · {orderCount} {orderCount === 1 ? 'order' : 'orders'} / {dishCount} {dishCount === 1 ? 'dish' : 'dishes'}
            </button>;
          })}
        </fieldset>
        {snapshot.stations.length > 0 && <section className="rs-station-presence" aria-label="Station check-ins">
          <h3>Station check-ins</h3>
          <ul>{snapshot.stations.map(station => <li key={station.id}><strong>{station.name}</strong>
            <StationPresence at={station.lastSeenAt} now={now} stale={stale} /></li>)}</ul>
        </section>}
        {!stale && waiting.length > 0 && <div className="service-warning rs-stalled-alerts">
          <h3 ref={warningHeading} tabIndex={-1}>{warning}+ minutes without kitchen acknowledgement</h3>
          <p>Open a stalled ticket to check which dishes are waiting.</p>
          <ul>{waiting.map(row => <li key={row.ticketId}>
            <button type="button" onClick={() => setTicket(row.ticketId)}>
              View stalled ticket: {row.reference} · {row.station} · {row.name}
            </button>
          </li>)}</ul>
        </div>}
      </>}
      {visibleGroups.length === 0 && <p>{mode === 'runner' && readyForMe
        ? stale ? 'No deliverable orders in the last loaded view.' : selectedFloor ? 'No orders ready for you on this floor.' : 'No orders ready for you.'
        : `No ${mode === 'kitchen' && completed ? 'ready or cancelled items' : 'paid work'} in this view.`}</p>}
      <div className="service-orders">
        {visibleGroups.map(items => {
          const first = items[0];
          return <article className="rs-guest-card service-order" key={first.orderId}>
            {mode === 'runner' && <DeliverySummary items={items} />}
            <h3>{first.reference} · {first.destination ? `${first.destination.floor} · ${first.destination.label}` : 'Table unavailable'}</h3>
            <p className="service-summary">Paid · waiting {Math.max(0, Math.floor(((stale ? Date.parse(snapshot.asOf) : now) - Date.parse(first.paidAt)) / 60000))} min{mode === 'runner' && first.assignment !== 'assigned'
              ? (first.assignment === 'mine' ? ' · Assigned to you' : ' · Unassigned') : ''}</p>
            {mode === 'management' && <p className="service-summary"><strong>{managementTotals.get(first.orderId)} outstanding</strong></p>}
            {mode === 'management' && <Link prefetch={false} href={`/staff/venues/${encodeURIComponent(venue)}/management/expediter?reference=${encodeURIComponent(first.reference)}`}>
              View order across stations
            </Link>}
            {mode === 'management' && <Link prefetch={false}
              href={`/staff/venues/${encodeURIComponent(venue)}/management/transfer-order?reference=${encodeURIComponent(first.reference)}`}>
              Transfer order
            </Link>}
            {mode === 'management' && <Link prefetch={false}
              href={`/staff/venues/${encodeURIComponent(venue)}/management/cancel-quantity?reference=${encodeURIComponent(first.reference)}`}>
              Cancel unserved quantity
            </Link>}
            <ul>{items.map(row => <li key={row.ticketId}>
              <strong>{row.purchasedQty} × {row.name}</strong>{row.ticketNumber && <small> Ticket #{row.ticketNumber}</small>}<span className="service-badge">{row.station}</span>
              <p className="service-summary">{Object.entries(row.quantities).filter(([, n]) => n > 0)
                .map(([stage, n]) => `${n} ${names[stage as ServiceStage]}`).join(' · ')}</p>
              {mode === 'kitchen' && <p className="service-summary">{row.acknowledged ? 'Acknowledged' : 'Not acknowledged'}{row.overdue ? ` · Waiting at least ${warning} minutes` : ''}</p>}
              {row.modifiers.length > 0 && <p>{row.modifiers.join(' · ')}</p>}{row.note && <p>Dish note: {row.note}</p>}
              <TicketActions venue={venue} mode={mode} row={row} stale={stale} startedAt={snapshot.startedAt} />
            </li>)}</ul>
          </article>;
        })}
      </div>
    </>}
  </section>;
}
