'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FeedbackCase, FeedbackFollowUpOutcome } from '../../../../../../state/feedback-types';
import { useStaffScope } from '../../../../../../state/staff-provider';
import { currentStaffRevision } from '../../../../../../state/staff-session-revision';

const labels = {
  attempted: 'Attempted contact', contacted: 'Contacted guest', not_needed: 'No follow-up needed',
} as const;

type ContactProps = {
  venue: string; row: FeedbackCase; version: number; record: (outcome: FeedbackFollowUpOutcome) => void;
};

export function FeedbackContact(props: ContactProps) {
  const session = useStaffScope();
  return session ? <ContactView key={JSON.stringify([session.scope, session.revision, props.venue, props.row.reference, props.version])}
    {...props} session={session} /> : null;
}

function ContactView({ venue, row, version, record, session }: ContactProps & {
  session: NonNullable<ReturnType<typeof useStaffScope>>;
}) {
  const [email, setEmail] = useState<string>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [outcome, setOutcome] = useState<FeedbackFollowUpOutcome | ''>('');
  const request = useRef<AbortController | null>(null);
  const expiry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hide = useCallback(() => {
    request.current?.abort();
    request.current = null;
    if (expiry.current !== null) clearTimeout(expiry.current);
    expiry.current = null;
    setEmail(undefined);
    setPending(false);
  }, []);

  useEffect(() => {
    window.addEventListener('pagehide', hide);
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hide);
      request.current?.abort();
      request.current = null;
      if (expiry.current !== null) clearTimeout(expiry.current);
    };
  }, [hide]);

  async function reveal() {
    if (request.current || currentStaffRevision(document.cookie) !== session.revision) return;
    const controller = new AbortController();
    request.current = controller;
    setFailed(false);
    setPending(true);
    try {
      // Never put the response into Redux or persistent browser storage.
      const response = await fetch(`/api/v1/venues/${encodeURIComponent(venue)}/feedback/${encodeURIComponent(row.reference)}/contact`, {
        method: 'POST', signal: controller.signal, cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'X-Staff-Scope': session.scope, 'If-Match': `"${version}"` },
      });
      if (!response.ok) throw Error('Contact unavailable');
      const data: { email?: unknown } = await response.json();
      if (controller.signal.aborted || currentStaffRevision(document.cookie) !== session.revision) return;
      if (typeof data.email !== 'string' || !data.email) throw Error('Contact unavailable');
      setEmail(data.email);
      expiry.current = setTimeout(hide, 30000);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }

  return <section className="s34-card" aria-label="Restricted guest follow-up">
    <h3>Restricted guest follow-up</h3>
    <p>Test-only contact shared for this case. Reveal only for manual follow-up. This screen does not send email.</p>
    {email ? <>
      <p className="feedback-case-text">Test email: {email}</p>
      <button type="button" onClick={hide}>Hide test email</button>
    </> : <button type="button" onClick={() => void reveal()} disabled={pending}>
      {pending ? 'Checking access…' : 'Reveal test email'}
    </button>}
    {failed && <p role="alert">Contact is unavailable or the case changed. Refresh the case and try again.</p>}
    {row.latestFollowUp && <p>Latest follow-up: {labels[row.latestFollowUp.outcome]}</p>}
    <form onSubmit={event => {
      event.preventDefault();
      if (!outcome || pending) return;
      hide();
      record(outcome);
    }}>
      <label>Follow-up outcome
        <select value={outcome} onChange={event => {
          const value = event.target.value;
          if (value === 'attempted' || value === 'contacted' || value === 'not_needed' || value === '') setOutcome(value);
        }}>
          <option value="">Choose an outcome</option>
          {Object.entries(labels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
      </label>
      <button type="submit" disabled={!outcome || pending}>Record follow-up</button>
    </form>
  </section>;
}
