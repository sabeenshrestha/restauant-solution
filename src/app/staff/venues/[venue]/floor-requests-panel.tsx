'use client';

import { useRef, useState } from 'react';
import type { FloorRequest } from '../../../../state/floor-request-types';
import { staffApi } from '../../../../state/staff-api';

const filters = [['all', 'All open'], ['open', 'Unclaimed'], ['mine', 'Claimed by me']] as const;
const kindLabel = { water: 'Water', clearing: 'Clearing', other_help: 'Other help' } as const;
const date = new Intl.DateTimeFormat('en-AU', { timeStyle: 'short', dateStyle: 'short' });

export function FloorRequestsPanel({ venue, pageHeading = false }: { venue: string; pageHeading?: boolean }) {
  const query = staffApi.useFloorRequestsQuery(venue, { pollingInterval: 10_000, skipPollingIfUnfocused: true });
  const [advance] = staffApi.useAdvanceFloorRequestMutation();
  const [filter, select] = useState<(typeof filters)[number][0]>('all');
  const [busy, setBusy] = useState('');
  const lock = useRef(false);
  const [notice, setNotice] = useState('');
  const Heading = pageHeading ? 'h1' : 'h2';
  const data = query.currentData;
  const visible = data?.rows.filter(row => filter === 'all' || (filter === 'open' ? row.state === 'open' : row.mine)) ?? [];

  async function act(row: FloorRequest, action: 'claim' | 'complete') {
    const { id, kind } = row;
    if (lock.current || query.isError) return;
    lock.current = true;
    setBusy(id);
    setNotice('');
    try {
      await advance({ venue, id, action }).unwrap();
      setNotice(`${kindLabel[kind]} request ${action === 'claim' ? 'claimed' : 'completed'}.`);
    } catch (error) {
      setNotice(error && typeof error === 'object' && 'status' in error && error.status === 409
        ? 'Another staff member updated this request. Check the latest queue.'
        : 'Couldn’t confirm the change. Refresh the queue before trying again.');
    } finally {
      await query.refetch();
      lock.current = false;
      setBusy('');
    }
  }

  return <section id="floor-requests" className="rs-floor-requests" aria-labelledby="floor-requests-title">
    <div className="rs-floor-request-header">
      <div><Heading id="floor-requests-title">Floor requests</Heading>
        {data && <p>{data.open + data.claimed} outstanding · {data.open} unclaimed · {data.claimed} in progress</p>}</div>
      <button type="button" disabled={query.isFetching || !!busy} onClick={() => query.refetch()}>Refresh queue</button>
    </div>
    {query.isLoading && <p role="status">Loading floor requests…</p>}
    {query.isError && <p role="status">The queue is unavailable. Refresh before acting.</p>}
    <p role="status">{notice}</p>
    {data && <>
      <fieldset className="rs-floor-request-filters">
        <legend>Filter floor requests</legend>
        {filters.map(([value, label]) => <button key={value} type="button" aria-pressed={value === filter}
          onClick={() => select(value)}>{label}</button>)}
      </fieldset>
      {data.rows.length < data.open + data.claimed && <p>Showing the oldest {data.rows.length} requests first.</p>}
      {visible.length ? <ul className="rs-floor-request-list">
        {visible.map(row => <li key={row.id}>
          <div>
            <h3>{row.floorName} · {row.tableLabel}</h3>
            <p><strong>{kindLabel[row.kind]}</strong> · {row.state === 'open' ? 'Open · Unclaimed' : row.mine ? 'Claimed by you' : 'Claimed by another staff member'}</p>
            <p>Requested <time dateTime={row.createdAt}>{date.format(new Date(row.createdAt))}</time></p>
            {row.state === 'open' && row.kind === 'water' && <p>Any staff member can fulfil water.</p>}
          </div>
          {(row.state === 'open' || row.mine || data.canManage) && <button type="button"
            disabled={!!busy || query.isError}
            aria-label={`${row.state === 'open' ? 'Claim' : 'Complete'} ${kindLabel[row.kind].toLowerCase()} for ${row.floorName} · ${row.tableLabel}`}
            onClick={() => void act(row, row.state === 'open' ? 'claim' : 'complete')}>
            {busy === row.id ? 'Updating…' : row.state === 'open' ? `Claim ${kindLabel[row.kind].toLowerCase()}` : 'Complete request'}
          </button>}
        </li>)}
      </ul> : <p>No requests in this view.</p>}
    </>}
  </section>;
}
