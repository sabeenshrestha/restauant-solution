'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { staffApi } from '../../../../state/staff-api';
import type { AssignmentInput, RunnerOption, TableAssignment } from '../../../../state/runner-assignment-types';

const label = { mine: 'Assigned to you', assigned: 'Assigned to another runner', unassigned: 'Unassigned' };

function failure(error: unknown) {
  if (error && typeof error === 'object' && 'data' in error && error.data && typeof error.data === 'object' &&
      'message' in error.data && typeof error.data.message === 'string') return error.data.message;
  return 'Couldn’t confirm the change. Refresh assignments before retrying.';
}

function AssignmentRow({ venue, table, runners }: { venue: string; table: TableAssignment; runners: RunnerOption[] }) {
  const [draft, setDraft] = useState<(AssignmentInput & { version: number })>();
  const [notice, setNotice] = useState<{ text: string; failed?: boolean }>();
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
    busy.current = true;
    setNotice(undefined);
    try {
      const { runnerId, runnerVersion, version } = draft;
      await save({ venue, table: table.id, version, body: { runnerId, runnerVersion } }).unwrap();
      setNotice({ text: runnerId ? 'Assignment saved.' : 'Assignment cleared.' });
      setDraft(undefined);
    } catch (error) {
      setNotice({ text: failure(error), failed: true });
    } finally { busy.current = false; }
  }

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
      <button type="submit" disabled={!change || Boolean(stale) || mutation.isLoading}>Save assignment</button>
      {draft && <button type="button" disabled={mutation.isLoading} onClick={() => { setDraft(undefined); setNotice(undefined); }}>
        Discard edit
      </button>}
    </form>
    {stale && <p role="alert">This assignment changed while you were editing. Discard the edit and select again.</p>}
    {notice && <p role={notice.failed ? 'alert' : 'status'}>{notice.text}</p>}
  </li>;
}

export function RunnerAssignmentPanel({ venue, manage }: { venue: string; manage: boolean }) {
  const query = staffApi.useRunnerAssignmentsQuery(venue, { pollingInterval: 12000, skipPollingIfUnfocused: true });
  const { refetch } = query;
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
  const shown = data && (!manage || data.canManage) && !query.isError;
  return <section className="directory" aria-label={manage ? 'Manage table assignments' : 'Runner table assignments'}>
    <h2>{manage ? 'Assign or hand over tables' : 'Tables and assignments'}</h2>
    {!manage && <p>Any runner can serve an unassigned table. A manager can hand over an assigned table.</p>}
    <button type="button" disabled={query.isFetching} onClick={() => void refetch()}>Refresh assignments</button>
    {query.isLoading && <p>Loading assignments…</p>}
    {query.isError && <p role="alert">{failure(query.error)}</p>}
    {shown && !data.tables.length && <p>No active tables configured.</p>}
    {shown && data.tables.length > 0 && <ul>{data.tables.map(table => manage
      ? <AssignmentRow key={table.id} venue={venue} table={table} runners={data.runners} />
      : <li key={table.id}><strong>{table.label} · {table.floor}</strong><p>{label[table.status]}</p></li>)}</ul>}
  </section>;
}
