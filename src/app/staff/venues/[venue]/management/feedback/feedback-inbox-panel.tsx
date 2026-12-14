'use client';

import { type FormEvent, useRef, useState } from 'react';
import { staffApi } from '../../../../../../state/staff-api';

const categories: Record<string, string> = {
  food_complaint: 'Food complaint', service_complaint: 'Service complaint', suggestion: 'Suggestion', compliment: 'Compliment',
};
const emailStatus: Record<string, string> = {
  queued: 'Queued', sent: 'Accepted by email provider', failed: 'Notification failed', not_queued: 'Not queued',
  needs_review: 'Check delivery before sending again',
};

function feedbackError(error: unknown, fallback: string) {
  if (error && typeof error === 'object' && 'data' in error && error.data && typeof error.data === 'object' &&
      'message' in error.data && typeof error.data.message === 'string') return error.data.message;
  return fallback;
}

export function FeedbackInboxPanel({ venue, initialReference }: { venue: string; initialReference: string }) {
  const [search, setSearch] = useState(initialReference);
  const [reference, setReference] = useState(initialReference);
  const [attention, setAttention] = useState(false);
  const [cursor, setCursor] = useState('');
  const [status, setStatus] = useState<{ message: string; failed?: boolean }>();
  const query = staffApi.useFeedbackInboxQuery({ venue, reference, ...(attention && { view: 'attention', cursor }) }, {
    pollingInterval: 15000, skipPollingIfUnfocused: true,
  });
  const [retry, sending] = staffApi.useRetryFeedbackNotificationMutation();
  const [sendPreview, previewSending] = staffApi.useSendPreviewFeedbackMutation();
  const keys = useRef(new Map<string, string>());
  const busy = useRef(false);

  function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttention(false);
    setCursor('');
    setReference(search.trim());
    setStatus(undefined);
    if (!attention && search.trim() === reference) void query.refetch();
  }

  function showList(nextAttention: boolean) {
    setReference('');
    setSearch('');
    setCursor('');
    setAttention(nextAttention);
    setStatus(undefined);
  }

  async function queue(caseReference: string) {
    if (busy.current) return;
    busy.current = true;
    const key = keys.current.get(caseReference) ?? crypto.randomUUID();
    keys.current.set(caseReference, key);
    setStatus(undefined);
    try {
      await retry({ venue, reference: caseReference, key }).unwrap();
      keys.current.delete(caseReference);
      setStatus({ message: 'Notification request recorded. Check the status below.' });
    } catch (error) {
      setStatus({ failed: true, message: feedbackError(error, 'Couldn’t confirm the notification request. Try again.') });
    } finally {
      busy.current = false;
    }
  }

  async function sendTestEmail(caseReference: string) {
    if (busy.current) return;
    busy.current = true;
    setStatus(undefined);
    try {
      await sendPreview({ venue, reference: caseReference }).unwrap();
      setStatus({ message: 'Test email attempt finished. Check the notification status and the test inbox.' });
    } catch (error) {
      setStatus({ failed: true, message: feedbackError(error, 'Couldn’t confirm the send. Check the notification status before trying again.') });
    } finally {
      busy.current = false;
    }
  }

  function openCase(caseReference: string) {
    setAttention(false);
    setCursor('');
    setSearch(caseReference);
    setReference(caseReference);
    setStatus(undefined);
  }

  const data = query.currentData;
  return <section className="directory staff-operation" aria-label="Venue feedback cases">
    <form onSubmit={find}>
      <label>Find case by reference <input value={search} onChange={e => setSearch(e.target.value)} placeholder="FB-…" maxLength={30} /></label>
      <button type="submit">Find case</button>
      {(reference || attention) && <button type="button" onClick={() => showList(false)}>Show latest cases</button>}
    </form>
    <button type="button" aria-pressed={attention} onClick={() => showList(true)}>Notifications needing attention</button>
    {attention && <p>Failed notifications and cases that need delivery reviewed.</p>}
    <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching}>Refresh list</button>
    {query.isFetching && !data && <p>Loading feedback…</p>}
    {query.isError && <p role="alert">{feedbackError(query.error, 'Couldn’t load feedback. Try refreshing the list.')}</p>}
    {status && <p role={status.failed ? 'alert' : 'status'}>{status.message}</p>}
    {!query.isError && data?.cases.length === 0 && <p>{reference ? 'No case matches this reference.' : attention ? 'No notifications need attention on this page.' : 'No feedback yet.'}</p>}
    {!query.isError && !attention && data?.hasMore && <p>Showing the latest 50 cases. Find an older case by its reference.</p>}
    {!query.isError && data && <ul>{data.cases.map(row => <li key={row.reference}>
      <h2>{categories[row.category] ?? 'Feedback'}</h2>
      <p><strong>{row.reference}</strong> · <time dateTime={row.receivedAt}>{new Date(row.receivedAt).toLocaleString('en-AU')}</time></p>
      <p>Case: {row.state === 'resolved' ? 'Resolved' : row.state === 'assigned' ? 'Assigned' : 'New'}</p>
      {reference ? <section aria-label="Case detail">
        <p className="feedback-case-text">{row.message}</p>
        {row.tableLabel && <p>Table: {row.tableLabel}</p>}
        {row.orderReference && <p>Order reference: {row.orderReference}</p>}
      </section> : <button type="button" onClick={() => openCase(row.reference)}
        aria-label={`Open case ${row.reference}`}>Open case</button>}
      <p>Notification: {emailStatus[row.emailState] ?? 'Unknown'}</p>
      {data.previewSend && row.state !== 'resolved' && row.emailState === 'queued' &&
        <button type="button" onClick={() => void sendTestEmail(row.reference)}
          disabled={previewSending.isLoading || sending.isLoading} aria-label={`Send test email for ${row.reference}`}>
          Send test email
        </button>}
      {row.state !== 'resolved' && ['failed', 'not_queued'].includes(row.emailState) &&
        <button type="button" onClick={() => void queue(row.reference)} disabled={sending.isLoading || previewSending.isLoading}>
          {row.emailState === 'failed' ? 'Retry notification' : 'Queue notification'}
        </button>}
    </li>)}</ul>}
    {attention && !query.isError && data?.nextCursor && <button type="button" onClick={() => {
      setStatus(undefined);
      setCursor(data.nextCursor ?? '');
    }}>Older notifications</button>}
    {attention && cursor && <button type="button" onClick={() => { setStatus(undefined); setCursor(''); }}>Newest notifications</button>}
  </section>;
}
