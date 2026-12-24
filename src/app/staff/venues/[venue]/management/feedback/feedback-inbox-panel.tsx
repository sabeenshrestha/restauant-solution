'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { staffApi } from '../../../../../../state/staff-api';
import type { FeedbackCase, FeedbackStateFilter } from '../../../../../../state/feedback-types';
import { FeedbackCaseActions, feedbackError } from './feedback-case-actions';
import './feedback-workspace.css';

const categories: Record<string, string> = {
  food_complaint: 'Food complaint', service_complaint: 'Service complaint', suggestion: 'Suggestion', compliment: 'Compliment',
};
const emailStatus: Record<string, string> = {
  queued: 'Queued', sent: 'Accepted by email provider', failed: 'Notification failed', not_queued: 'Not queued',
  needs_review: 'Check delivery before sending again',
};

const caseStates: Record<string, string> = { new: 'New', assigned: 'Assigned', resolved: 'Resolved', closing: 'Closure pending' };
const stateFilters = [['', 'All'], ['new', 'New'], ['assigned', 'Assigned'], ['closing', 'Closure pending'], ['resolved', 'Resolved']] as const;
const open = (row: FeedbackCase) => row.state !== 'resolved' && row.state !== 'closing';

export function FeedbackInboxPanel({ venue, initialReference, initialAttention = false }: { venue: string; initialReference: string; initialAttention?: boolean }) {
  const [search, setSearch] = useState(initialReference);
  const [reference, setReference] = useState(initialReference);
  const [state, setState] = useState<FeedbackStateFilter | ''>('');
  const [copyStatus, setCopyStatus] = useState<{ ref: string; text: string }>();
  const caseHeading = useRef<HTMLHeadingElement>(null);
  const [attention, setAttention] = useState(initialAttention);
  const [cursor, setCursor] = useState('');
  const [status, setStatus] = useState<{ message: string; failed?: boolean; ref: string }>();
  const query = staffApi.useFeedbackInboxQuery({ venue, reference, ...(attention && { view: 'attention', cursor }),
    ...(!reference && !attention && cursor && { cursor }),
    ...(!reference && !attention && state && { state }) }, {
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
    setReference(search.trim().toUpperCase());
    setStatus(undefined);
    if (!attention && search.trim().toUpperCase() === reference) void query.refetch();
  }

  function showList(nextAttention: boolean, nextState: FeedbackStateFilter | '' = '') {
    setState(nextState);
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
      setStatus({ ref: caseReference, message: 'Notification request recorded. Check the status below.' });
    } catch (error) {
      setStatus({ ref: caseReference, failed: true, message: feedbackError(error, 'Couldn’t confirm the notification request. Try again.') });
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
      setStatus({ ref: caseReference, message: 'Test email attempt finished. Check the notification status and the test inbox.' });
    } catch (error) {
      setStatus({ ref: caseReference, failed: true, message: feedbackError(error, 'Couldn’t confirm the send. Check the notification status before trying again.') });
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

  const data = query.isError ? undefined : query.currentData;
  const detail = reference ? data?.cases.find(row => row.reference === reference.trim().toUpperCase()) : undefined;
  useEffect(() => { if (detail?.reference) caseHeading.current?.focus(); }, [detail?.reference]);
  const time = new Intl.DateTimeFormat('en-AU', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: data?.timeZone ?? 'Australia/Sydney',
  });
  const date = (value: string) => time.format(new Date(value));
  const notification = (row: FeedbackCase) => <>
    <span className="s33-badge" data-state={row.emailState}>{emailStatus[row.emailState] ?? 'Unknown'}</span>
    {data?.previewSend && open(row) && row.emailState === 'queued' &&
      <button type="button" onClick={() => void sendTestEmail(row.reference)}
        disabled={previewSending.isLoading || sending.isLoading} aria-label={`Send test email for ${row.reference}`}>Send test email</button>}
    {open(row) && ['failed', 'not_queued'].includes(row.emailState) &&
      <button type="button" onClick={() => void queue(row.reference)} disabled={sending.isLoading || previewSending.isLoading}>
        {row.emailState === 'failed' ? 'Retry notification' : 'Queue notification'}
      </button>}
  </>;
  async function copyReference(caseReference: string) {
    try {
      await navigator.clipboard.writeText(caseReference);
      setCopyStatus({ ref: caseReference, text: 'Case reference copied.' });
    } catch {
      setCopyStatus({ ref: caseReference, text: 'Select the case reference to copy it manually.' });
    }
  }

  return <section className="directory staff-operation s33-inbox" aria-label="Venue feedback cases">
    <header className="s33-header">
      <div><p className="rs-eyebrow">Guest feedback</p><p>Venue-scoped cases and notification recovery.</p></div>
      <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching}>Refresh list</button>
    </header>
    <form className="s33-search" onSubmit={find}>
      <label>Find case by reference <input value={search} onChange={e => setSearch(e.target.value)} placeholder="FB-…" maxLength={30} /></label>
      <button type="submit">Find case</button>
      {(reference || attention || state) && <button type="button" onClick={() => showList(false)}>Show latest cases</button>}
    </form>
    {!reference && <fieldset className="s33-filters">
      <legend>Case filters</legend>
      {stateFilters.map(([value, label]) => <button key={label} type="button" aria-pressed={!attention && state === value}
        onClick={() => showList(false, value)}>{label}</button>)}
      <button type="button" aria-pressed={attention} onClick={() => showList(true)}>Notifications needing attention</button>
    </fieldset>}
    {attention && <p>Failed notifications and cases that need delivery reviewed.</p>}
    {query.isFetching && !data && <p role="status">Loading feedback…</p>}
    {query.isError && <p role="alert">{feedbackError(query.error, 'Couldn’t load feedback. Try refreshing the list.')}</p>}
    {data && status && (!reference || status.ref === detail?.reference) && <p role={status.failed ? 'alert' : 'status'}>{status.message}</p>}
    {data?.cases.length === 0 && <p>{reference ? 'No case matches this reference.' : attention ? 'No notifications need attention on this page.'
      : state ? 'No feedback matches this case status.' : 'No feedback yet.'}</p>}
    {!reference && data && data.cases.length > 0 && <section aria-label="Case queue" className="s33-list">
      <h2>Case queue</h2>
      <p>{data.cases.length} {data.cases.length === 1 ? 'case' : 'cases'} shown</p>
      <ul>{data.cases.map(row => <li key={row.reference}>
        <div><h3>{categories[row.category] ?? 'Feedback'}</h3>
          <p><strong>{row.reference}</strong> · <time dateTime={row.receivedAt}>{date(row.receivedAt)}</time></p></div>
        <div><span className="s33-badge" data-state={row.state}>{caseStates[row.state] ?? 'Unknown'}</span>
          <p>{row.assignee ?? 'Unassigned'}</p></div>
        <div className="s33-notifications">{notification(row)}</div>
        <button type="button" onClick={() => openCase(row.reference)} aria-label={`Open case ${row.reference}`}>Open case</button>
      </li>)}</ul>
    </section>}
    {detail && <section aria-label="Case detail" className="s34-detail">
      <div className="s33-header"><div>
        <p className="rs-eyebrow">Authorised venue staff only</p>
        <h2 ref={caseHeading} tabIndex={-1}>{detail.reference}</h2>
        <p>{categories[detail.category] ?? 'Feedback'} · <time dateTime={detail.receivedAt}>{date(detail.receivedAt)}</time></p>
      </div><span className="s33-badge" data-state={detail.state}>{caseStates[detail.state] ?? 'Unknown'}</span></div>
      <button type="button" onClick={() => showList(false)}>Back to case inbox</button>
      <div className="s34-layout">
        <div>
          <section className="s34-card" aria-label={detail.state === 'resolved' ? 'Resolved case record' : 'Guest report'}>
            <h3>{detail.state === 'resolved' ? 'Reviewed anonymised summary' : detail.state === 'closing' ? 'Original report hidden' : 'Original guest message'}</h3>
            {detail.state !== 'closing' && <p className="feedback-case-text">{detail.message || 'No message recorded.'}</p>}
            {open(detail) && <>
              {detail.tableLabel && <p>Table: {detail.tableLabel}</p>}
              {detail.orderReference && <p>Order reference: {detail.orderReference}</p>}
              {!detail.contactAvailable && <p className="s33-note">Guest contact details aren’t shown in this workspace.</p>}
            </>}
            {detail.state === 'resolved' && <dl className="s34-meta">
              {detail.resolvedAt && <div><dt>Resolution time</dt><dd><time dateTime={detail.resolvedAt}>{date(detail.resolvedAt)}</time></dd></div>}
              {detail.resolvedBy && <div><dt>Resolved by</dt><dd>{detail.resolvedBy}</dd></div>}
            </dl>}
          </section>
          <section className="s34-card" aria-label="Email notification recovery">
            <h3>Email notification recovery</h3>
            <div className="s33-notifications">{notification(detail)}</div>
            {detail.emailState === 'sent' && <p>Accepted by the provider is not confirmation of inbox delivery.</p>}
            {open(detail) && detail.emailState === 'failed' && <p>Retry uses the same case. The original submission is kept.</p>}
            {detail.emailState === 'needs_review' && <p>Check delivery status before attempting to send again.</p>}
            <button type="button" onClick={() => void copyReference(detail.reference)}>Copy case reference</button>
            {copyStatus?.ref === detail.reference && <p role="status">{copyStatus.text}</p>}
          </section>
        </div>
        {detail.caseVersion !== undefined && <FeedbackCaseActions key={detail.reference} venue={venue} row={detail}
          assignees={data?.assignees ?? []} closureEnabled={data?.closureEnabled === true} refreshing={query.isFetching} />}
      </div>
    </section>}
    <div className="s33-paging">
      {!reference && data?.nextCursor && <button type="button" disabled={query.isFetching} onClick={() => {
        setStatus(undefined);
        setCursor(data.nextCursor ?? '');
      }}>{attention ? 'Older notifications' : 'Older cases'}</button>}
      {!reference && cursor && <button type="button" onClick={() => { setStatus(undefined); setCursor(''); }}>{attention ? 'Newest notifications' : 'Newest cases'}</button>}
    </div>
  </section>;
}
