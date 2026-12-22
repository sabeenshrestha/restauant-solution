'use client';

import { type FormEvent, useRef, useState } from 'react';
import type { FeedbackAssignee, FeedbackCase, FeedbackCaseUpdate } from '../../../../../../state/feedback-types';
import { staffApi } from '../../../../../../state/staff-api';
import { FeedbackContact } from './feedback-contact';

export function feedbackError(error: unknown, fallback: string) {
  if (error && typeof error === 'object' && 'data' in error && error.data && typeof error.data === 'object' &&
      'message' in error.data && typeof error.data.message === 'string') return error.data.message;
  return fallback;
}

export function FeedbackCaseActions({ venue, row, assignees, closureEnabled, refreshing }: {
  venue: string; row: FeedbackCase; assignees: FeedbackAssignee[]; closureEnabled: boolean; refreshing: boolean;
}) {
  const [assign, mutation] = staffApi.useUpdateFeedbackCaseMutation();
  const [draft, setDraft] = useState<{ id: string; version: number | null; caseVersion: number }>();
  const [summary, setSummary] = useState('');
  const [review, setReview] = useState<{ summary: string; version: number }>();
  const [checked, setChecked] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [awaitedRevision, setAwaitedRevision] = useState<number>();
  const busy = useRef(false);
  const version = row.caseVersion ?? 0;
  const waiting = mutation.isLoading || refreshing || (awaitedRevision !== undefined && version < awaitedRevision);
  const picked = assignees.find(person => person.id === draft?.id);
  const assignmentStale = Boolean(draft && (draft.caseVersion !== version || (draft.id && picked?.version !== draft.version)));
  const closureStale = Boolean(review && review.version !== version);

  async function submit(body: FeedbackCaseUpdate, expectedVersion: number) {
    if (waiting || busy.current || expectedVersion !== version) return;
    busy.current = true;
    setNotice(undefined);
    try {
      const result = await assign({ venue, reference: row.reference, version: expectedVersion, body }).unwrap();
      setAwaitedRevision(result.caseVersion);
      setDraft(undefined);
      setReview(undefined);
      setChecked(false);
      if (body.kind === 'assign') setNotice({ text: 'Assignment saved.' });
      else if (body.kind === 'follow_up') setNotice({ text: 'Follow-up recorded. No message was sent.' });
      else {
        setSummary('');
        setNotice({ text: 'Closure verified.' });
      }
    } catch (error) {
      setNotice({ text: feedbackError(error, 'Couldn’t confirm the change. Refresh the case before retrying.'), error: true });
    } finally { busy.current = false; }
  }

  if (row.state === 'resolved') return null;
  if (row.state === 'closing') return <section className="s34-card" aria-label="Pending privacy closure">
    <h3>Closure pending</h3>
    <p>The original report is hidden while the erasure record is being confirmed.</p>
    {closureEnabled && <button type="button" disabled={waiting} onClick={() => void submit({ kind: 'resume' }, version)}>Resume closure</button>}
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </section>;

  function saveAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || assignmentStale) return;
    void submit({ kind: 'assign', assigneeId: draft.id || null, assigneeVersion: draft.version }, draft.caseVersion);
  }

  return <aside className="s34-controls">
    {row.contactAvailable && !waiting && !review && <FeedbackContact key={JSON.stringify([venue, row.reference, version])}
      venue={venue} row={row} version={version} record={outcome => void submit({ kind: 'follow_up', outcome }, version)} />}
    <section className="s34-card" aria-label="Assignment and ownership">
      <h3>Assignment and ownership</h3>
      <p>Responsible person: {row.assignee ?? 'Unassigned'}</p>
      <form onSubmit={saveAssignment}>
        <label>Responsible manager
          <select value={draft?.id ?? row.assigneeId ?? ''} disabled={waiting} onChange={event => {
            const person = assignees.find(x => x.id === event.target.value);
            setDraft({ id: person?.id ?? '', version: person?.version ?? null, caseVersion: version });
            setNotice(undefined);
          }}>
            <option value="">Unassigned</option>
            {assignees.map(person => <option value={person.id} key={person.id}>{person.name} ({person.role})</option>)}
            {draft?.id && !picked && <option value={draft.id} disabled>Manager no longer available</option>}
          </select>
        </label>
        {row.assignee && !row.assigneeId && !draft &&
          <button type="button" onClick={() => setDraft({ id: '', version: null, caseVersion: version })}>Choose to clear old assignment</button>}
        <button type="submit" disabled={!draft || assignmentStale || waiting}>Save assignment</button>
        {draft && <button type="button" disabled={waiting} onClick={() => setDraft(undefined)}>Discard edit</button>}
      </form>
      {assignmentStale && <p role="alert">This case or manager changed. Discard the edit and select again.</p>}
    </section>
    <section className="s34-card" aria-label="Resolve and close case">
      <h3>Resolve and close case</h3>
      {!closureEnabled ? <p>Closure is unavailable until the separate erasure ledger is configured and verified.</p> : !row.assigneeId && !row.assignee ? <p>Assign a responsible manager before closing this case.</p> : <>
        {!review ? <form onSubmit={event => {
          event.preventDefault();
          if (waiting || summary.trim().length < 15) return;
          setReview({ summary: summary.trim(), version });
          setChecked(false);
        }}>
          <label>Reviewed anonymised summary
            <textarea rows={5} maxLength={1500} value={summary} onChange={event => setSummary(event.target.value)} disabled={waiting} />
          </label>
          <p>Describe the issue and response without names, contact details, table or order identifiers.</p>
          <button type="submit" disabled={waiting || summary.trim().length < 15}>Review and close case</button>
        </form> : <section className="s34-confirm" aria-label="Confirm case closure">
          <h4>Confirm case closure</h4>
          <p>{row.reference} · {row.assignee ?? 'Unassigned'}</p>
          <p className="feedback-case-text">{review.summary}</p>
          <p>Closing removes the original report, contact and table/order details from the live case. It keeps the case reference and reviewed summary.</p>
          <label><input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)} /> I reviewed the summary and it contains no identifying details.</label>
          {closureStale && <p role="alert">The case changed after review. Cancel and review it again.</p>}
          <button type="button" disabled={waiting || closureStale || !checked} onClick={() =>
            void submit({ kind: 'close', summary: review.summary, confirmed: true }, review.version)}>Confirm and close</button>
          <button type="button" disabled={waiting} onClick={() => { setReview(undefined); setChecked(false); }}>Cancel closure</button>
        </section>}
      </>}
    </section>
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </aside>;
}
