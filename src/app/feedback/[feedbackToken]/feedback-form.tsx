'use client';

import { type FormEvent, useRef, useState } from 'react';

export function FeedbackForm({ token }: { token: string }) {
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const [reference, setReference] = useState<string>();
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setError('');
    setSending(true);
    const body = JSON.stringify(Object.fromEntries(new FormData(event.currentTarget)));
    try {
      if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
      const response = await fetch(`/api/v1/feedback/${encodeURIComponent(token)}/cases`, {
        method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.current.key },
        body,
      });
      const data = await response.json();
      if (!response.ok || data.received !== true || typeof data.reference !== 'string') {
        setError(typeof data.message === 'string' ? data.message : 'Feedback couldn’t be sent. Please try again.');
        return;
      }
      attempt.current = null;
      setReference(data.reference);
    } catch {
      setError('We couldn’t confirm your feedback was received. Retry without changing it to avoid sending it twice.');
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  if (reference) return <div className="rs-guest-card feedback-success" role="status"><h2>Thank you for your feedback</h2>
    <p>Your feedback was received. Keep this case reference: <strong>{reference}</strong>.</p></div>;
  return <form className="rs-guest-card" method="post" onSubmit={submit}>
    <fieldset disabled={sending}>
      <legend>Tell us about your visit</legend>
      <fieldset className="feedback-types">
        <legend>Feedback type (required)</legend>
        {([
          ['food_complaint', 'Food complaint'], ['service_complaint', 'Service complaint'],
          ['suggestion', 'Suggestion'], ['compliment', 'Compliment'],
        ] as const).map(([value, label]) => <label key={value}>
          <input type="radio" name="category" value={value} required />{label}
        </label>)}
      </fieldset>
      <label>Feedback <textarea name="message" required maxLength={2000} rows={5} /></label>
      <p>Leave the details below blank to stay anonymous. Please don’t include contact details, payment card numbers or other sensitive information.</p>
      <details>
        <summary>Optional table and order details</summary>
        <label>Table (optional) <input name="tableLabel" maxLength={80} /></label>
        <label>Order reference (optional) <input name="orderReference" maxLength={80} /></label>
      </details>
      <button type="submit">{sending ? 'Sending…' : 'Send feedback'}</button>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form>;
}
