'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { staffApi } from '../../../../state/staff-api';
import { useLiveServiceQueue } from './service-board';
import type { ServiceRow } from '../../../../state/service-queue-types';
import type { AssignmentInput, RunnerOption, TableAssignment } from '../../../../state/runner-assignment-types';

const label = { mine: 'Assigned to you', assigned: 'Assigned to another runner', unassigned: 'Unassigned' };

function failure(error: unknown) {
  if (error && typeof error === 'object' && 'data' in error && error.data && typeof error.data === 'object' &&
      'message' in error.data && typeof error.data.message === 'string') return error.data.message;
  return 'Couldn’t confirm the change. Refresh assignments before retrying.';
}

type WorkPreview = { rows: ServiceRow[]; unavailable: boolean; truncated: boolean };

export function RunnerHandoverPanel({ venue }: { venue: string }) {
  const { snapshot, stale } = useLiveServiceQueue(venue);
  return <RunnerAssignmentPanel venue={venue} manage work={{ rows: snapshot?.rows ?? [], unavailable: stale,
    truncated: snapshot?.truncated ?? false }} />;
}

function AssignmentRow({ venue, table, runners, work }: { venue: string; table: TableAssignment; runners: RunnerOption[]; work?: WorkPreview }) {
  const [draft, setDraft] = useState<(AssignmentInput & { version: number })>();
  const [notice, setNotice] = useState<{ text: string; failed?: boolean }>();
  const [confirming, setConfirming] = useState(false);
  const [save, mutation] = staffApi.useAssignRunnerMutation();
  const busy = useRef(false);
  const current = runners.find(row => row.id === table.runnerId);
  const chosen = runners.find(row => row.id === draft?.runnerId);
  const stale = draft && (draft.version !== table.version ||
    (draft.runnerId !== null && (!chosen || chosen.version !== draft.runnerVersion)));
  const change = draft && (draft.runnerId !== (table.runnerId ?? null) || table.previousRunnerUnavailable);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!change || !draft || stale || busy.current) return;
    if (work && current && !confirming) {
      setConfirming(true);
      return;
    }
    busy.current = true;
    setNotice(undefined);
    try {
      const { runnerId, runnerVersion, version } = draft;
      await save({ venue, table: table.id, version, body: { runnerId, runnerVersion } }).unwrap();
      setNotice({ text: runnerId ? 'Assignment saved.' : 'Assignment cleared.' });
      setDraft(undefined);
      setConfirming(false);
    } catch (error) {
      setNotice({ text: failure(error), failed: true });
    } finally { busy.current = false; }
  }

  const remaining = work?.rows.filter(row => row.destination?.id === table.id) ?? [];
  const pendingQty = (row: ServiceRow) => row.quantities.awaitingDispatch + row.quantities.sent + row.quantities.preparing + row.quantities.ready;
  return <li>
    <h3>{table.label} · {table.floor}</h3>
    <p>{current?.name ?? 'Unassigned'}{table.previousRunnerUnavailable && ' (previous runner no longer eligible)'}</p>
    <form onSubmit={submit}>
      <label>Runner for {table.label} ({table.floor})
        <select value={draft ? draft.runnerId ?? '' : table.runnerId ?? ''} disabled={mutation.isLoading}
          onChange={event => {
            const selected = runners.find(row => row.id === event.target.value);
            setDraft({ runnerId: selected?.id ?? null, runnerVersion: selected?.version ?? null, version: table.version });
            setNotice(undefined);
            setConfirming(false);
          }}>
          <option value="">Unassigned</option>
          {runners.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          {draft?.runnerId && !chosen && <option value={draft.runnerId} disabled>Runner no longer available</option>}
        </select>
      </label>
      {table.previousRunnerUnavailable && !draft &&
        <button type="button" onClick={() => setDraft({ runnerId: null, runnerVersion: null, version: table.version })}>
          Select clear assignment
        </button>}
      {confirming && work && <section className="service-warning" aria-label="Confirm runner handover">
        <h4>Confirm runner handover</h4>
        <p>{current?.name ?? 'Unassigned'} → {chosen?.name ?? 'Unassigned'}</p>
        {work.unavailable ? <p>Current kitchen work is unavailable. Refresh the page if you need the latest quantities.</p>
          : remaining.length ? <>
            <p>{remaining.reduce((total, row) => total + pendingQty(row), 0)} outstanding dishes{work.truncated ? ' in this partial snapshot' : ''}</p>
            <ul>{remaining.map(row => <li key={row.ticketId}>{pendingQty(row)} × {row.name} · {row.quantities.ready} ready</li>)}</ul>
          </> : <p>{work.truncated ? 'This partial queue may omit work for this table.' : 'No outstanding dishes in the latest queue.'}</p>}
        <p>The assignment applies to current and future work at this table. It doesn’t mark any dishes served.</p>
        <button type="button" disabled={mutation.isLoading} onClick={() => setConfirming(false)}>Back to assignment</button>
      </section>}
      <button type="submit" disabled={!change || Boolean(stale) || mutation.isLoading}>
        {confirming ? 'Confirm handover' : work && current ? 'Review handover' : 'Save assignment'}
      </button>
      {draft && <button type="button" disabled={mutation.isLoading} onClick={() => { setDraft(undefined); setNotice(undefined); setConfirming(false); }}>
        Discard edit
      </button>}
    </form>
    {stale && <p role="alert">This assignment changed while you were editing. Discard the edit and select again.</p>}
    {notice && <p role={notice.failed ? 'alert' : 'status'}>{notice.text}</p>}
  </li>;
}

export function RunnerAssignmentPanel({ venue, manage, work }: { venue: string; manage: boolean; work?: WorkPreview }) {
  const query = staffApi.useRunnerAssignmentsQuery(venue, { pollingInterval: 12000, skipPollingIfUnfocused: true });
  const { refetch } = query;
  const [floor, setFloor] = useState('');
  useEffect(() => {
    function refresh() { if (document.visibilityState === 'visible') void refetch(); }
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [refetch]);

  const data = query.currentData;
  const floors = [...new Set(data?.tables.map(table => table.floor) ?? [])].sort();
  const selectedFloor = floors.includes(floor) ? floor : '';
  useEffect(() => {
    if (data && floor && !selectedFloor) setFloor('');
  }, [data, floor, selectedFloor]);
  const tables = data?.tables.filter(table => !selectedFloor || table.floor === selectedFloor) ?? [];
  const shown = data && (!manage || data.canManage) && !query.isError;
  return <section className="directory" aria-label={manage ? 'Manage table assignments' : 'Runner table assignments'}>
    <h2>{manage ? 'Assign or hand over tables' : 'Tables and assignments'}</h2>
    {!manage && <p>Any runner can serve an unassigned table. A manager can hand over an assigned table.</p>}
    <button type="button" disabled={query.isFetching} onClick={() => void refetch()}>Refresh assignments</button>
    {query.isLoading && <p>Loading assignments…</p>}
    {query.isError && <p role="alert">{failure(query.error)}</p>}
    {shown && work && <label>Filter assignment floor<select value={selectedFloor} onChange={event => setFloor(event.target.value)}>
      <option value="">All floors</option>{floors.map(name => <option key={name}>{name}</option>)}
    </select></label>}
    {shown && !tables.length && <p>{selectedFloor ? 'No active tables on this floor.' : 'No active tables configured.'}</p>}
    {shown && tables.length > 0 && <ul>{tables.map(table => manage
      ? <AssignmentRow key={table.id} venue={venue} table={table} runners={data.runners} work={work} />
      : <li key={table.id}><strong>{table.label} · {table.floor}</strong><p>{label[table.status]}</p></li>)}</ul>}
  </section>;
}
