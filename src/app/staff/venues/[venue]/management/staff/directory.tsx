'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

type Member = {
  staffId: string;
  role: string;
  status: string;
  displayLabel: string;
  version: number;
  reviewEmail?: string;
  pendingReplacement?: boolean;
  superseded?: boolean;
  needsReconciliation?: boolean;
  formerEmployee?: boolean;
};
type Review = { id: string; version: number };
type Candidate = Member & { name: string; venueStaffRef: string };
function candidates(rows: Candidate[]) {
  return rows.map(row => ({ ...row, displayLabel: `${row.name} · Venue staff ref ${row.venueStaffRef}` }));
}

export default function Directory({
  venue,
  members,
  roles,
}: {
  venue: string;
  members: Member[];
  roles: string[];
}) {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [choice, setChoice] = useState<{
    email: string;
    role: string;
    candidates: Member[];
    review?: Review;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const retry = useRef({ payload: '', key: '' });
  const base = `/api/v1/venues/${encodeURIComponent(venue)}/members`;
  async function loadReview(member: Member) {
    setBusy(true);
    setChoice(null);
    setMessage('');
    try {
      const response = await fetch(`${base}/${encodeURIComponent(member.staffId)}/review?version=${member.version}`, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) {
        setMessage(result.message || 'Could not load the invitation.');
        router.refresh();
        return;
      }
      setChoice({ email: result.email, role: result.role, review: result.review, candidates: candidates(result.returningMembers) });
    } catch {
      setMessage('Could not load the invitation. Try again.');
    } finally {
      setBusy(false);
    }
  }
  async function submit(
    fields: FormData,
    member?: Member,
    replacement = false,
    review?: Review,
  ) {
    const payload = JSON.stringify(
      member
        ? { active: fields.get('enabled') === 'on', role: fields.get('role'), review, ...(fields.get('formerStaffId') && fields.has('enabled') ? { formerStaffId: fields.get('formerStaffId') } : {}) }
        : {
            email: fields.get('email'),
            role: fields.get('role'),
            review,
            ...(replacement ? { replacement: true } : {}),
          },
    );
    if (
      member &&
      member.status !== 'Inactive' &&
      !fields.has('enabled') &&
      !window.confirm(
        member.pendingReplacement ? `Cancel the replacement invitation for ${member.displayLabel}?` : `Deactivate venue access for ${member.displayLabel} (${member.role})?`,
      )
    )
      return;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (member) headers['If-Match'] = `"${member.version}"`;
    else {
      if (retry.current.payload !== payload)
        retry.current = { payload, key: crypto.randomUUID() };
      headers['Idempotency-Key'] = retry.current.key;
    }
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(
        member ? `${base}/${encodeURIComponent(member.staffId)}` : base,
        { method: member ? 'PATCH' : 'POST', headers, body: payload },
      );
      const result = await response.json();
      if (!response.ok) {
        if (result.code === 'return_or_replacement') {
          setChoice({
            email: String(fields.get('email')),
            role: String(fields.get('role')),
            candidates: candidates(result.returningMembers),
            review: result.review,
          });
          setMessage(result.message);
          return;
        }
        setMessage(result.message || 'Unable to save the change.');
        if (response.status === 409) {
          setChoice(null);
          setEditing(null);
          router.refresh();
        }
        return;
      }
      setMessage(
        member
          ? 'Venue access updated.'
          : 'Invitation saved. Share the staff sign-in link with this person. They must sign in with the invited email.',
      );
      setChoice(null);
      retry.current = { payload: '', key: '' };
      setEditing(null);
      setInviting(false);
      router.refresh();
    } catch {
      setMessage('Could not confirm the change. Try again.');
    } finally {
      setBusy(false);
    }
  }
  const options = roles.map((role) => <option key={role}>{role}</option>);
  return (
    <section className="directory">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setChoice(null);
          setInviting(!inviting);
        }}
      >
        {inviting ? 'Close invitation' : 'Invite staff'}
      </button>
      {inviting && (
        <form
          onChange={() => setChoice(null)}
          onSubmit={(e) => {
            e.preventDefault();
            void submit(new FormData(e.currentTarget));
          }}
        >
          <label>
            Email <input type="email" name="email" required maxLength={254} />
          </label>
          <label>
            Venue role <select name="role">{options}</select>
          </label>
          <button type="submit" disabled={busy}>
            Create invitation
          </button>
        </form>
      )}
      <p role="status">{message}</p>
      {choice && (
        <fieldset disabled={busy}>
          <legend>Access for {choice.email}</legend>
          {choice.candidates.map((member) => (
            <button
              type="button"
              key={member.staffId}
              onClick={() => {
                const fields = new FormData();
                fields.set('enabled', 'on');
                fields.set('role', choice.role);
                void submit(fields, member, false, choice.review);
              }}
            >
              Reactivate {member.displayLabel} as {choice.role}
            </button>
          ))}
          {!choice.candidates.length && (
            <p>A higher-level venue administrator must approve reactivation.</p>
          )}
          <button
            type="button"
            onClick={() => {
              const fields = new FormData();
              fields.set('email', choice.email);
              fields.set('role', choice.role);
              void submit(fields, undefined, true, choice.review);
            }}
          >
            Invite a replacement as {choice.role}
          </button>
          <button type="button" onClick={() => setChoice(null)}>
            Cancel
          </button>
        </fieldset>
      )}
      {message.startsWith('Invitation saved') && (
        <a href="/staff">Staff sign-in link</a>
      )}
      <ul>
        {members.map((member) => (
          <li key={member.staffId}>
            <strong>{member.displayLabel}</strong>
            <div>
              {member.role} · {member.superseded ? 'Superseded invitation' : member.pendingReplacement ? 'Replacement invitation pending' : member.status}
            </div>
            {member.needsReconciliation && <p>Former employee unknown. Confirm the former employee in Edit access before reopening or claiming this invitation.</p>}
            {member.pendingReplacement && roles.includes(member.role) && (
              <button type="button" disabled={busy} onClick={() => {
                const fields = new FormData();
                fields.set('role', member.role);
                void submit(fields, member);
              }}>Cancel replacement invitation</button>
            )}
            {member.reviewEmail && roles.includes(member.role) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void loadReview(member)}
              >
                Review returning employee or replacement
              </button>
            )}
            {!member.superseded && roles.includes(member.role) &&
              (editing === member.staffId ? (
                <form
                  aria-labelledby={`edit-label-${member.staffId}`}
                  key={member.version}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submit(new FormData(e.currentTarget), member);
                  }}
                >
                  <p id={`edit-label-${member.staffId}`}>
                    Edit access for <strong>{member.displayLabel}</strong>
                  </p>
                  <label>
                    Venue role{' '}
                    <select name="role" defaultValue={member.role}>
                      {options}
                    </select>
                  </label>
                  {member.needsReconciliation && <label>Confirm former employee
                    <select name="formerStaffId" defaultValue="">
                      <option value="">Select an inactive employee</option>
                      {members.filter(candidate => candidate.formerEmployee && roles.includes(candidate.role)).map(candidate =>
                        <option key={candidate.staffId} value={candidate.staffId}>{candidate.displayLabel} · {candidate.role}</option>)}
                    </select>
                  </label>}
                  <label>
                    <input
                      type="checkbox"
                      name="enabled"
                      defaultChecked={member.status !== 'Inactive'}
                    />{' '}
                    Enable venue access
                  </label>
                  <button type="submit" disabled={busy}>
                    Save changes
                  </button>{' '}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEditing(null)}
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Edit access for ${member.displayLabel}`}
                  onClick={() => setEditing(member.staffId)}
                >
                  Edit access
                </button>
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
