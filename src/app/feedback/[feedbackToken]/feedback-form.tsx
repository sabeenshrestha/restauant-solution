'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';

const categories = [
  { value: 'food_complaint', label: 'Food complaint', icon: 'M5 3v6a3 3 0 0 0 6 0V3M8 3v18M19 3c-2 2-3 5-3 9h3m0-9v18' },
  { value: 'service_complaint', label: 'Service complaint', icon: 'M4 16a8 8 0 0 1 16 0H4Zm-2 3h20M12 5v3' },
  { value: 'suggestion', label: 'Suggestion', icon: 'M9 17h6m-5 4h4M8 14a6 6 0 1 1 8 0l-1 3H9l-1-3Z' },
  { value: 'compliment', label: 'Compliment', icon: 'M12 20 4 12a4.6 4.6 0 0 1 6.5-6.5L12 7l1.5-1.5A4.6 4.6 0 0 1 20 12l-8 8Z' },
] as const;
type Validation = { category?: string; message?: string; contact?: string };
type Receipt = { reference: string; category: string; includesDetails: boolean };

function TableHelp() {
  return <details className="feedback-help">
    <summary>Need immediate table help?</summary>
    <p>Please speak to a staff member and tell them your table. This form doesn’t send an immediate alert.</p>
  </details>;
}

export function FeedbackForm({ token, contactQa = false }: { token: string; contactQa?: boolean }) {
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);
  const [sending, setSending] = useState(false);
  const [receipt, setReceipt] = useState<Receipt>();
  const [errors, setErrors] = useState<Validation>();
  const [error, setError] = useState('');
  const [copyNote, setCopyNote] = useState('');
  const [ready, setReady] = useState(false);
  const returnToForm = useRef(false);

  useEffect(() => { setReady(true); }, []);
  useEffect(() => {
    if (receipt || returnToForm.current) {
      heading.current?.focus();
      returnToForm.current = false;
    }
  }, [receipt]);
  useEffect(() => {
    if (errors || error) errorSummary.current?.focus();
  }, [errors, error]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !ready) return;
    const form = new FormData(event.currentTarget);
    const category = categories.find(row => row.value === form.get('category'));
    const message = String(form.get('message') ?? '').trim();
    const contactEmail = contactQa ? String(form.get('contactEmail') ?? '').trim() : '';
    const contactConsent = contactQa && form.get('contactConsent') === 'on';
    const invalidContact = (contactEmail || contactConsent) &&
      (!contactConsent || !/^[^\s@]+@example\.(?:test|invalid)$/i.test(contactEmail));
    setError('');
    if (!category || !message || invalidContact) {
      setErrors({ ...(!category && { category: 'Select a feedback category.' }),
        ...(!message && { message: 'Enter your feedback.' }),
        ...(invalidContact && { contact: 'Enter a synthetic email at example.test or example.invalid and consent, or leave both blank.' }) });
      return;
    }
    setErrors(undefined);
    const tableLabel = String(form.get('tableLabel') ?? '').trim();
    const orderReference = String(form.get('orderReference') ?? '').trim();
    const body = JSON.stringify({ category: category.value, message,
      ...(tableLabel && { tableLabel }), ...(orderReference && { orderReference }),
      ...(contactEmail && contactConsent && { contactEmail, contactConsent: true }) });
    inFlight.current = true;
    setSending(true);
    try {
      if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
      const response = await fetch(`/api/v1/feedback/${encodeURIComponent(token)}/cases`, {
        method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.current.key },
        body,
      });
      const data = await response.json();
      if (!response.ok || data.received !== true || typeof data.reference !== 'string' || !data.reference.trim()) {
        if (response.ok || response.status >= 500) throw Error('Unconfirmed feedback');
        setError(typeof data.message === 'string' ? data.message : 'Feedback couldn’t be sent. Please try again.');
        return;
      }
      attempt.current = null;
      setReceipt({ reference: data.reference, category: category.label, includesDetails: Boolean(tableLabel || orderReference) });
    } catch {
      setError('We couldn’t confirm your feedback was received. Retry without changing it to avoid sending it twice.');
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  async function copyReference(reference: string) {
    try {
      await navigator.clipboard.writeText(reference);
      setCopyNote('Case reference copied.');
    } catch {
      setCopyNote('Couldn’t copy automatically. Select the case reference and copy it.');
    }
  }

  if (receipt) return <section className="rs-guest-card feedback-success" aria-labelledby="feedback-received">
    <span className="feedback-confirm-mark" aria-hidden="true">✓</span>
    <p className="rs-eyebrow">Feedback received</p>
    <h2 id="feedback-received" tabIndex={-1} ref={heading}>Thank you for your feedback</h2>
    <p>Your feedback was received. {receipt.includesDetails
      ? 'The optional table or order details you entered were included.'
      : 'No table or order details were included.'}</p>
    <dl className="feedback-receipt">
      <div><dt>Case reference</dt><dd><strong className="feedback-reference">{receipt.reference}</strong>
        <button type="button" className="feedback-secondary" onClick={() => void copyReference(receipt.reference)}>Copy case reference</button></dd></div>
      <div><dt>Category</dt><dd>{receipt.category}</dd></div>
    </dl>
    <p className="feedback-copy-status" role="status">{copyNote}</p>
    <button type="button" onClick={() => {
      returnToForm.current = true;
      setCopyNote('');
      setReceipt(undefined);
    }}>Send another note</button>
    <TableHelp />
  </section>;

  return <form className="rs-guest-card feedback-form" method="post" noValidate onSubmit={submit}>
    <p className="rs-eyebrow">No contact details required</p>
    <h2 id="feedback-form-title" tabIndex={-1} ref={heading}>Tell us about your visit</h2>
    <p>Share a concern, suggestion or compliment. Leave the optional details blank if you don’t want to identify your table or order.</p>
    {(errors || error) && <div className="feedback-error" role="alert" tabIndex={-1} ref={errorSummary}>
      <strong>{errors ? 'Please complete the required fields' : 'Feedback not confirmed'}</strong>
      <p>{errors ? 'Check the highlighted fields below and try again.' : error}</p>
    </div>}
    <fieldset disabled={sending}>
      <fieldset className="feedback-categories" aria-describedby={errors?.category ? 'feedback-category-error' : undefined}>
        <legend>What is this about? <small>Required</small></legend>
        {errors?.category && <p className="feedback-field-error" id="feedback-category-error">{errors.category}</p>}
        <div className="feedback-types">
          {categories.map(({ value, label, icon }) => <label key={value}>
            <input type="radio" name="category" value={value} required aria-invalid={errors?.category ? true : undefined} />
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={icon} /></svg>
            <span>{label}</span>
          </label>)}
        </div>
      </fieldset>
      <label htmlFor="feedback-message">Your feedback <small>Required</small></label>
      <textarea id="feedback-message" name="message" required maxLength={2000} rows={5}
        aria-invalid={errors?.message ? true : undefined}
        aria-describedby={errors?.message ? 'feedback-message-error feedback-privacy' : 'feedback-privacy'} />
      {errors?.message && <p className="feedback-field-error" id="feedback-message-error">{errors.message}</p>}
      <p className="feedback-hint" id="feedback-privacy">Please don’t include your name, contact details, payment information or other sensitive information.</p>
      <details>
        <summary>Optional table and order details</summary>
        <p className="feedback-hint">Fill these in only if you want the venue to identify your table or order.</p>
        <label>Table (optional) <input name="tableLabel" maxLength={80} /></label>
        <label>Order reference (optional) <input name="orderReference" maxLength={80} /></label>
      </details>
      {contactQa && <details open={errors?.contact ? true : undefined}>
        <summary>Optional follow-up email (testing only)</summary>
        <p className="feedback-hint" id="feedback-contact-hint">Use a synthetic email only. Authorised venue managers can view it for follow-up on this case until closure. No email is sent by this form.</p>
        <label>Test email (optional) <input name="contactEmail" type="email" autoComplete="off" maxLength={254}
          aria-invalid={errors?.contact ? true : undefined}
          aria-describedby={errors?.contact ? 'feedback-contact-hint feedback-contact-error' : 'feedback-contact-hint'} /></label>
        <label><input name="contactConsent" type="checkbox" /> I agree to be contacted about this feedback.</label>
        {errors?.contact && <p className="feedback-field-error" id="feedback-contact-error">{errors.contact}</p>}
      </details>}
      <TableHelp />
      <button type="submit" disabled={!ready || sending}>{sending ? 'Sending…' : 'Send feedback'}</button>
      <noscript>Enable JavaScript to send feedback, or speak to a staff member.</noscript>
    </fieldset>
  </form>;
}
