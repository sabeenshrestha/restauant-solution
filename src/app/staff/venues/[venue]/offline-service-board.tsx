'use client';

import { useState } from 'react';
import { currentOfflineRows, validOfflineAge } from '../../../../state/service-offline-model';
import type { OfflineEdit, OfflineRole } from '../../../../state/service-offline-types';
import type { ServiceAction, ServiceRow } from '../../../../state/service-queue-types';
import type { useOfflineService } from './use-offline-service';
import '../../service-offline.css';

const names = { acknowledge: 'Acknowledged', start: 'Started', ready: 'Marked Ready', serve: 'Marked Served' };
const statuses = { pending: 'Waiting to sync', applied: 'Applied', conflict: 'Conflict', blocked: 'Blocked' };
const glyphs = {
  sync: 'M20 11a8 8 0 1 0-2 7m2-12v5h-5', lock: 'M5 10h14v11H5zm3 0V7a4 4 0 1 1 8 0v3m-4 4v3',
  warning: 'M12 3 2 21h20ZM12 9v5m0 3v.2', offline: 'm3 3 18 18M2 8a16 16 0 0 1 3-2m4-1a16 16 0 0 1 13 3M5 12a12 12 0 0 1 4-2m7 0 3 2m-11 4a6 6 0 0 1 6-2m-2 5h.01',
};
function Icon({ name }: { name: keyof typeof glyphs }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round"><path d={glyphs[name]} /></svg>;
}
function groups(rows: ServiceRow[]) {
  const all = new Map<string, ServiceRow[]>();
  for (const row of rows) all.set(row.orderId, [...all.get(row.orderId) ?? [], row]);
  return [...all.values()];
}
function TicketCard({ items, role, edits, canEdit, queue, now }: {
  items: ServiceRow[]; role: OfflineRole; edits: OfflineEdit[]; canEdit: boolean;
  queue: ReturnType<typeof useOfflineService>['queue']; now: number;
}) {
  const [details, toggle] = useState(false);
  const first = items[0];
  const pending = edits.some(edit => items.some(row => row.ticketId === edit.body.ticketId));
  const conflicted = (row: ServiceRow) => edits.some(a => a.body.ticketId === row.ticketId && (a.status === 'conflict' || a.status === 'blocked'));
  const target = items.find(row => !conflicted(row) && (role === 'kitchen'
    ? row.stationAvailable && row.quantities.preparing > 0
    : row.destination && row.assignment !== 'assigned' && row.quantities.ready > 0));
  const submit = (row: ServiceRow, kind: ServiceAction['kind'], size: number) => {
    if (canEdit && !conflicted(row)) void queue(row, kind, size);
  };
  return <article className="s24-card">
    <header><div className="s24-spread"><h3>#{first.reference}</h3>
      <span className={pending ? 's24-pill s24-pending' : 's24-pill'}>{pending ? 'Local Edit' : 'Cached'}</span></div>
      <p>{first.destination?.label ?? 'Table unavailable'} • {Math.max(0, Math.floor((now - Date.parse(first.paidAt)) / 60000))}m elapsed</p>
    </header>
    <ul className="s24-dishes">{items.map(row => {
      const pendingEdit = edits.some(a => a.status === 'pending' && a.body.ticketId === row.ticketId);
      return <li key={row.ticketId}><strong>{row.purchasedQty}× {row.name}</strong>{row.ticketNumber && <small> Ticket #{row.ticketNumber}</small>}
        {!!row.modifiers.length && <p>{row.modifiers.join(' · ')}</p>}
        {row.note && <p>{row.note}</p>}
        <p className={pendingEdit ? 's24-pill s24-applied' : ''}>
          {row.quantities.ready} of {row.purchasedQty} Ready{pendingEdit ? ' (Local)' : ''}
          {row.quantities.served > 0 && <> · {row.quantities.served} served</>}</p>
        {details && <>
          <p>{row.station} • {row.quantities.sent} queued • {row.quantities.preparing} preparing</p>
          {conflicted(row) && <p>Needs manager review. Do not repeat this action from the cached ticket.</p>}
          {role === 'kitchen' && canEdit && !conflicted(row) && <div className="s24-actions">
            {!row.acknowledged && !!row.quantities.sent &&
              <button type="button" onClick={() => submit(row, 'acknowledge', 0)}>Acknowledge</button>}
            {row.acknowledged && !!row.quantities.sent &&
              <button type="button" onClick={() => submit(row, 'start', 1)}>Start 1</button>}
            {!!row.quantities.preparing &&
              <button type="button" onClick={() => submit(row, 'ready', 1)}>Mark 1 ready</button>}
          </div>}
        </>}
      </li>;
    })}</ul>
    <footer className="s24-actions">
      <button className="s24-primary" type="button" disabled={!canEdit || !target} onClick={() => {
        if (target) submit(target, role === 'kitchen' ? 'ready' : 'serve', 1);
      }}>{role === 'kitchen' ? 'Mark Next Ready' : 'Confirm 1 Served'}</button>
      <button type="button" aria-expanded={details} onClick={() => toggle(!details)}>{details ? 'Hide details' : 'Details'}</button>
    </footer>
  </article>;
}
function ActionRow({ edit, syncing }: { edit: OfflineEdit; syncing: boolean }) {
  return <li className="s24-card">
    <div className="s24-spread"><strong>#{edit.reference} • {edit.table}</strong>
      <span className={'s24-pill s24-' + edit.status}>{syncing && edit.status === 'pending' ? 'Syncing / waiting' : statuses[edit.status]}</span></div>
    <p>{edit.name} — {edit.body.quantity > 0 && <>{edit.body.quantity} {edit.body.quantity === 1 ? 'unit' : 'units'} </>}{names[edit.body.kind]}</p>
    {edit.conflictId ? <p>Manager review reference: <code>{edit.conflictId.slice(0, 12)}</code></p> :
      edit.status === 'blocked' && <p>Not applied. Refresh the ticket or check access with a manager.</p>}
  </li>;
}
export function OfflineServiceBoard({ mode: role, model, connected, station: requestedStation, setStation, completed, floor: requestedFloor, setFloor, retry, close }: {
  mode: OfflineRole; model: ReturnType<typeof useOfflineService>; connected: boolean;
  station: string; setStation(value: string): void; completed: boolean; floor: string; setFloor(value: string): void; retry(): void; close(): void;
}) {
  const now = Date.now();
  const cached = model.state?.snapshot;
  const edits = model.state?.edits ?? [];
  const rows = model.state ? currentOfflineRows(model.state) : [];
  const floors = [...new Set(rows.flatMap(row => row.destination ? [row.destination.floor] : []))].sort();
  const floor = floors.includes(requestedFloor) ? requestedFloor : '';
  const station = cached?.stations.some(s => s.id === requestedStation) ? requestedStation : '';
  const filtered = rows.filter(row => role === 'kitchen' ? (!station || row.stationId === station) &&
    (completed ? row.quantities.ready + row.quantities.cancelled > 0 : row.quantities.sent + row.quantities.preparing + row.quantities.ready > 0)
    : (!floor || row.destination?.floor === floor));
  const tickets = groups(filtered);
  const pending = edits.filter(edit => edit.status === 'pending');
  const units = pending.reduce((total, edit) => total + edit.body.quantity, 0);
  const resolved = edits.filter(edit => edit.status !== 'pending');
  const age = cached ? now - Date.parse(cached.asOf) : Infinity;
  const outage = !connected && age >= 15 * 60000;
  const canEdit = !connected && !model.replaying && validOfflineAge(age);
  const stamp = cached ? new Date(cached.asOf).toLocaleTimeString('en-AU') : 'Not yet available';
  const title = role === 'runner' ? 'Runner Deliveries' : cached?.stations.find(row => row.id === station)?.name ?? 'Kitchen Display';
  const state = !connected ? (outage ? 'Offline • Prolonged Outage' : 'Offline • Cached Mode') : model.replaying ? 'Reconnecting…' :
    pending.length ? model.paused ? 'Sync Paused' : 'Waiting to Sync' : resolved.some(edit => edit.status !== 'applied')
      ? 'Online • Sync Complete (With Exceptions)' : 'Online • Sync Complete';
  return <section className="s24" aria-label="Offline service board" id="offline-cache">
    <header className="s24-top">
      <div className="s24-spread"><h2>{title}</h2><span className={connected ? 's24-pill s24-applied' : 's24-pill s24-conflict'}>
        <Icon name={connected ? 'sync' : 'offline'} /> {state}</span></div>
      <div className="s24-actions"><span>Last sync: {stamp}</span>
        <button className="s24-primary" type="button" onClick={retry}><Icon name="sync" /> Retry Sync</button>
      </div>
    </header>
    <div className="s24-grid">
      <div className="s24-main">
        <div className="s24-spread"><h3>{completed ? 'Completed Cached Tickets' : 'Active Cached Tickets'}</h3>
          <span className="s24-pill">{tickets.length} {tickets.length === 1 ? 'Ticket' : 'Tickets'}</span></div>
        <p>{connected ? 'Live tickets are refreshed as the device reconnects.' : 'Changes are saved on this device until they sync.'}</p>
        {role === 'runner' ? <label id="runner-floor-filter">Filter by floor
          <select value={floor} onChange={event => setFloor(event.target.value)}>
            <option value="">All floors</option>
            {floors.map(name => <option key={name}>{name}</option>)}
          </select>
        </label> : <label>Filter by station
          <select value={station} onChange={event => setStation(event.target.value)}>
            <option value="">All stations</option>
            {cached?.stations.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>}
        {model.state?.limited && <p>Showing up to 240 cached ticket components.</p>}
        {!cached && <p>No verified ticket cache yet. Connect and open this workspace before working offline.</p>}
        {!!cached && !connected && !canEdit && <p>This cache is read-only. Reconnect or coordinate with the pass.</p>}
        {!!cached && !tickets.length && <p>No cached tickets in this view.</p>}
        <div className="s24-tickets">{tickets.map(items => <TicketCard key={items[0].orderId} items={items} role={role}
          edits={edits.filter(edit => edit.status !== 'applied')} canEdit={canEdit} queue={model.queue} now={now} />)}</div>
        {connected && <button type="button" onClick={close}>Refresh Board</button>}
      </div>
      <aside className="s24-aside" aria-label="Sync queue">
        <div className="s24-spread"><h3>{outage ? 'Sync & Offline Status' : resolved.length && !pending.length ? 'Reconnect Results' : 'Sync Queue'}</h3>
          <span className={connected ? 's24-pill s24-applied' : 's24-pill s24-conflict'}>{!connected ? 'Offline' : model.replaying ? 'Syncing' : 'Online'}</span></div>
        <p>Last sync: {stamp}</p>
        {outage && <div className="s24-card s24-guidance"><Icon name="warning" /><div><strong>Manual Coordination Guidance</strong>
          <p>Coordinate verbally with the pass, use a paper backup for new tickets, and avoid duplicate preparation or delivery.</p></div></div>}
        <div className="s24-card s24-summary" role="status">
          <strong>{model.replaying ? 'Connection restored • Replaying actions' :
            resolved.length && !pending.length ? <>{resolved.length} offline actions processed</> :
              <>{pending.length} Pending Actions • {units} Units Waiting to Sync</>}</strong>
          <p>{model.paused ? 'Auto-replay paused.' : 'Changes upload automatically when this board reconnects.'}</p>
        </div>
        {model.problem && <p role="alert" className="s24-guidance">{model.problem}</p>}
        {pending.length > 0 && <><h4>Local Queue</h4>
          <ul>{pending.map(edit => <ActionRow key={edit.body.actionId} edit={edit} syncing={model.replaying} />)}</ul></>}
        {(['applied', 'conflict', 'blocked'] as const).map(status => {
          const entries = resolved.filter(edit => edit.status === status);
          return entries.length > 0 && <section key={status}><h4>{status === 'blocked' ? 'Dependent / Access Blocked' : statuses[status]} ({entries.length})</h4>
            <ul>{entries.map(edit => <ActionRow key={edit.body.actionId} edit={edit} syncing={false} />)}</ul></section>;
        })}
        <div className="s24-card s24-scope"><Icon name="lock" /><p>Saved on this device for the original staff account and venue.
          Another account cannot see this queue. Reopen the board while connected to restore it after closing the app.</p></div>
        <div className="s24-actions">
          {connected && pending.length > 0 && !model.paused && <button type="button" onClick={() => model.setPaused(true)}>Pause Sync</button>}
          {connected && resolved.some(edit => edit.status === 'blocked' && !edit.conflictId) &&
            <button type="button" onClick={() => void model.dismissLocalBlocks()}>Clear manually reviewed blocks</button>}
          {resolved.some(edit => edit.status === 'applied') && <button type="button" onClick={() => void model.dismissApplied()}>Dismiss Applied</button>}
          <button className="s24-primary" type="button" onClick={retry}><Icon name="sync" /> Retry Sync Now</button>
        </div>
      </aside>
    </div>
  </section>;
}
