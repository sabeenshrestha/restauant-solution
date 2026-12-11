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

  if (reference) return <div role="status"><h2>Thank you for your feedback</h2>
    <p>Your feedback was received. Keep this case reference: <strong>{reference}</strong>.</p></div>;
  return <form method="post" onSubmit={submit}>
    <fieldset disabled={sending}>
      <legend>Tell us about your visit</legend>
      <label>Feedback type
        <select name="category" defaultValue="" required>
          <option value="" disabled>Choose a type</option>
          <option value="food_complaint">Food complaint</option>
          <option value="service_complaint">Service complaint</option>
          <option value="suggestion">Suggestion</option>
          <option value="compliment">Compliment</option>
        </select>
      </label>
      <label>Feedback <textarea name="message" required maxLength={2000} rows={5} /></label>
      <p>Leave the details below blank to stay anonymous. Please don’t include payment card numbers or other sensitive information.</p>
      <label>Email for follow-up (optional) <input type="email" name="contactEmail" maxLength={254} autoComplete="email" /></label>
      <label>Table (optional) <input name="tableLabel" maxLength={80} /></label>
      <label>Order reference (optional) <input name="orderReference" maxLength={80} /></label>
      <button type="submit">{sending ? 'Sending…' : 'Send feedback'}</button>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form>;
}
