'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

type Member = {
  staffId: string;
  role: string;
  status: string;
  displayLabel: string;
  version: number;
};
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
  const [busy, setBusy] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const retry = useRef({ payload: '', key: '' });
  const base = `/api/v1/venues/${encodeURIComponent(venue)}/members`;
  async function submit(form: HTMLFormElement, member?: Member) {
    const fields = new FormData(form);
    const payload = JSON.stringify(
      member
        ? { active: fields.get('enabled') === 'on', role: fields.get('role') }
        : { email: fields.get('email'), role: fields.get('role') },
    );
    if (
      member &&
      member.status !== 'Inactive' &&
      !fields.has('enabled') &&
      !window.confirm(`Deactivate venue access for ${member.displayLabel} (${member.role})?`)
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
        setMessage(result.message || 'Unable to save the change.');
        if (response.status === 409) {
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
      <button type="button" disabled={busy} onClick={() => setInviting(!inviting)}>
        {inviting ? 'Close invitation' : 'Invite staff'}
      </button>
      {inviting && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit(e.currentTarget);
          }}
        >
          <label>
            Email <input type="email" name="email" required maxLength={254} />
          </label>
          <label>
            Venue role <select name="role">{options}</select>
          </label>
          <button type="submit" disabled={busy}>Create invitation</button>
        </form>
      )}
      <p role="status">{message}</p>
      {message.startsWith('Invitation saved') && (
        <a href="/staff">Staff sign-in link</a>
      )}
      <ul>
        {members.map((member) => (
          <li key={member.staffId}>
            <strong>{member.displayLabel}</strong>
            <div>
              {member.role} · {member.status}
            </div>
            {roles.includes(member.role) &&
              (editing === member.staffId ? (
                <form
                  aria-labelledby={`edit-label-${member.staffId}`}
                  key={member.version}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submit(e.currentTarget, member);
                  }}
                >
                  <p id={`edit-label-${member.staffId}`}>Edit access for <strong>{member.displayLabel}</strong></p>
                  <label>
                    Venue role{' '}
                    <select name="role" defaultValue={member.role}>
                      {options}
                    </select>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      name="enabled"
                      defaultChecked={member.status !== 'Inactive'}
                    />{' '}
                    Enable venue access
                  </label>
                  <button type="submit" disabled={busy}>Save changes</button>{' '}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEditing(null)}
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <button type="button"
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
