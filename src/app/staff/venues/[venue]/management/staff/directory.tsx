'use client';

import { VenueLabel } from '../venue-icon';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { staffApi, type Candidate, type Member, type Review } from '../../../../../../state/staff-api';

type DirectoryError = { message?: string; code?: string; returningMembers?: Candidate[]; review?: Review };
function errorDetails(error: unknown): DirectoryError & { status?: unknown } {
  if (!error || typeof error !== 'object' || !('status' in error)) return {};
  const data = 'data' in error && error.data && typeof error.data === 'object' ? error.data as DirectoryError : {};
  return { status: error.status, ...data };
}
function candidates(rows: Candidate[]) {
  return rows.map(row => ({ ...row, displayLabel: `${row.name} · Venue staff ref ${row.venueStaffRef}` }));
}

function StaffDrawer({ title, busy, onDismiss, children }: {
  title: string; busy: boolean; onDismiss: () => void; children: ReactNode;
}) {
  const drawer = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = drawer.current;
    if (!dialog) return;
    const previous = dialog.ownerDocument.activeElement as HTMLElement | null;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', ''); // DOM-only regression runners do not implement showModal.
    dialog.querySelector<HTMLElement>('[data-drawer-focus]')?.focus();
    return () => {
      if (dialog.open && typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return <dialog ref={drawer} className="s03-drawer" aria-labelledby="s03-drawer-title"
    onCancel={event => { event.preventDefault(); if (!busy) onDismiss(); }}>
    <header>
      <div><p className="rs-eyebrow">Staff access</p><h2 id="s03-drawer-title"><VenueLabel icon="staff">{title}</VenueLabel></h2></div>
      <button className="s03-secondary" type="button" disabled={busy} onClick={onDismiss}>Close</button>
    </header>
    {children}
  </dialog>;
}

const memberState = (member: Member) => member.superseded ? 'Superseded invitation' :
  member.pendingReplacement ? 'Replacement invitation pending' : member.status;

type MemberTarget = Pick<Member, 'staffId' | 'version'>;
const matchesSearch = (member: Member, query: string) => [member.displayLabel, member.role, memberState(member)]
  .some(text => text.toLowerCase().includes(query.trim().toLowerCase()));

export default function Directory({
  venue,
  roles,
}: {
  venue: string;
  roles: string[];
}) {
  const { currentData: members, error, refetch } = staffApi.useDirectoryQuery(venue, { refetchOnMountOrArgChange: true });
  const [reviewInvitation, reviewState] = staffApi.useLazyInvitationReviewQuery();
  const [inviteMember, inviteState] = staffApi.useInviteMemberMutation();
  const [changeMember, changeState] = staffApi.useChangeMemberMutation();
  const busy = reviewState.isFetching || inviteState.isLoading || changeState.isLoading;
  const [message, setMessage] = useState('');
  const [choice, setChoice] = useState<{
    email: string;
    role: string;
    candidates: Member[];
    review?: Review;
    source?: MemberTarget;
  } | null>(null);
  const [inviting, setInviting] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [confirmation, setConfirmation] = useState<{ fields: FormData; member: Member; review?: Review }>();
  const details = useRef<HTMLHeadingElement>(null);
  const focusDetails = useRef(false);
  const [editing, setEditing] = useState<MemberTarget | null>(null);
  const retry = useRef({ payload: '', key: '' });
  const [status, setStatus] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const matching = members?.filter(row => (!status || row.status === status) &&
    (!roleFilter || row.role === roleFilter) && matchesSearch(row, search)) ?? [];
  const member = matching.find(row => row.staffId === selected);
  const canEdit = Boolean(member && !member.superseded && roles.includes(member.role));
  const sameVersion = (target: MemberTarget) => canEdit && member?.staffId === target.staffId && member.version === target.version;
  const editingCurrent = editing && sameVersion(editing);
  const currentConfirmation = confirmation && sameVersion(confirmation.member) ? confirmation : undefined;
  const currentChoice = choice && (!choice.source || sameVersion(choice.source)) ? choice : null;
  const selectionHidden = Boolean(selected && (error || (members && !member)));
  const staleEdit = Boolean(editing && !editingCurrent && !selectionHidden);
  const staleConfirmation = Boolean(confirmation && !currentConfirmation);
  const staleChoice = Boolean(choice?.source && !currentChoice);
  useEffect(() => {
    if (selectionHidden) setSelected(null);
    if (selectionHidden || staleEdit) setEditing(null);
    if (staleConfirmation) setConfirmation(undefined);
    if (staleChoice) setChoice(null);
    if (staleEdit || staleConfirmation || staleChoice)
      setMessage('Staff access changed. Review the latest details before making changes.');
  }, [selectionHidden, staleEdit, staleConfirmation, staleChoice]);
  useEffect(() => {
    if (!member?.staffId || !focusDetails.current) return;
    focusDetails.current = false;
    details.current?.focus();
  }, [member?.staffId]);

  function select(id: string) {
    if (member?.staffId === id) { details.current?.focus(); return; }
    setEditing(null);
    setChoice(null);
    setConfirmation(undefined);
    focusDetails.current = true;
    setSelected(id);
  }
  function changeSearch(value: string) {
    setSearch(value);
    if (!member || matchesSearch(member, value)) return;
    setSelected(null);
    setEditing(null);
    setConfirmation(undefined);
    if (choice?.source) setChoice(null);
  }
  function closeDrawer() {
    setInviting(false);
    setChoice(null);
    setConfirmation(undefined);
    setMessage('');
  }
  async function loadReview(member: Member) {
    setChoice(null);
    setMessage('');
    try {
      const result = await reviewInvitation({ venue, staffId: member.staffId, version: member.version }).unwrap();
      setChoice({ email: result.email, role: result.role, review: result.review, candidates: candidates(result.returningMembers), source: { staffId: member.staffId, version: member.version } });
    } catch (error) {
      setMessage(errorDetails(error).message || 'Could not load the invitation. Try again.');
      void refetch();
    }
  }
  async function submit(
    fields: FormData,
    member?: Member,
    replacement = false,
    review?: Review,
    confirmed = false,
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
    if (member && member.status !== 'Inactive' && !fields.has('enabled') && !confirmed) {
      setConfirmation({ fields, member, review });
      return;
    }
    if (!member && retry.current.payload !== payload)
      retry.current = { payload, key: crypto.randomUUID() };
    setMessage('');
    try {
      if (member) {
        await changeMember({ venue, staffId: member.staffId, version: member.version, payload }).unwrap();
        setMessage('Venue access updated.');
      } else {
        const { emailDelivery } = await inviteMember({ venue, payload, key: retry.current.key }).unwrap();
        setMessage(emailDelivery === 'accepted'
          ? 'Invitation saved. The email provider accepted the invitation email for delivery.'
          : emailDelivery === 'unconfirmed'
            ? 'Invitation saved. Email delivery wasn’t confirmed. You can share the staff sign-in link if needed.'
            : 'Invitation saved. No email was sent. Share the staff sign-in link with this person. They must sign in with the invited email.');
      }
      setChoice(null);
      setConfirmation(undefined);
      retry.current = { payload: '', key: '' };
      setEditing(null);
      setInviting(false);
    } catch (error) {
      const result = errorDetails(error);
      setMessage(result.message || 'Could not confirm the change. Try again.');
      if (result.code === 'return_or_replacement' && result.returningMembers) {
        setChoice({ email: String(fields.get('email')), role: String(fields.get('role')),
          candidates: candidates(result.returningMembers), review: result.review });
      } else if (result.status === 409) {
        setChoice(null);
        setConfirmation(undefined);
        setEditing(null);
        void refetch();
      }

    }
  }
  if (error) return <section role="alert">
    <p>{errorDetails(error).message || 'Could not load the staff directory.'}</p>
    <button type="button" onClick={() => void refetch()}>Retry</button>
  </section>;
  if (!members) return <p role="status">Loading staff directory…</p>;
  const options = roles.map((role) => <option key={role}>{role}</option>);
  const modal = inviting || Boolean(currentChoice) || Boolean(currentConfirmation);
  return <section className="directory s03-directory" aria-label="Staff directory">
    <div className="s03-toolbar">
      <p>Choose a staff member to review their access for this venue.</p>
      <button type="button" disabled={busy} onClick={() => { setChoice(null); setMessage(''); setInviting(true); }}>Invite staff</button>
    </div>
    {!modal && message && <p role="status">{message}</p>}
    {!modal && message.startsWith('Invitation saved') && <a href="/staff">Staff sign-in link</a>}
    <div className="s03-filters">
      <fieldset aria-label="Filter by status">
        {['', 'Active', 'Invited', 'Inactive'].map(value =>
          <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(value)}>
            {value === 'Inactive' ? 'Deactivated' : value || 'All'}
          </button>)}
      </fieldset>
      <label>Filter by role <select value={roleFilter} onChange={event => setRoleFilter(event.target.value)}>
        <option value="">All roles</option>
        {[...new Set(members.map(row => row.role))].sort().map(role =>
          <option key={role} value={role}>{role.replaceAll('_', ' ')}</option>)}
      </select></label>
    </div>
    <div className="s03-panes">
      <section className="s03-pane" aria-labelledby="s03-list-title">
        <h2 id="s03-list-title"><VenueLabel icon="staff">People</VenueLabel></h2>
        <label>Search staff <input type="search" value={search} onChange={event => changeSearch(event.target.value)}
          placeholder="Name, role or status" /></label>
        <p className="s03-count" aria-live="polite">{matching.length} {matching.length === 1 ? 'person' : 'people'}</p>
        <ul className="s03-staff-list">
          {matching.map(row => <li key={row.staffId}>
            <button type="button" aria-pressed={row.staffId === member?.staffId} disabled={busy}
              onClick={() => select(row.staffId)}>
              <strong>{row.displayLabel}</strong>
              <span>{row.role} · {memberState(row)}</span>
            </button>
          </li>)}
        </ul>
        {!matching.length && <p>{members.length ? 'No staff match your search.' : 'No staff entries yet.'}</p>}
      </section>
      <section className="s03-pane" aria-labelledby="s03-person-title">
        <p className="rs-eyebrow">Venue access</p>
        <h2 id="s03-person-title" ref={details} tabIndex={-1}><VenueLabel icon="person">{member?.displayLabel ?? 'Staff details'}</VenueLabel></h2>
        {member ? <div key={member.staffId}>
          <dl className="s03-member-meta"><div><dt>Role</dt><dd>{member.role}</dd></div>
            <div><dt>Status</dt><dd>{memberState(member)}</dd></div></dl>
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
            {canEdit &&
              (editingCurrent ? (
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
                  onClick={() => setEditing({ staffId: member.staffId, version: member.version })}
                >
                  Edit access
                </button>
              ))}
        </div> : <p>Select a person from the results to view their access.</p>}
      </section>
    </div>
    {modal && <StaffDrawer title={currentConfirmation ? 'Confirm access change' : inviting ? 'Invite staff' : 'Review invitation'}
      busy={busy} onDismiss={closeDrawer}>
      {message && <p role="status">{message}</p>}
      {currentConfirmation ? <>
        <p>{currentConfirmation.member.pendingReplacement ? 'Cancel the replacement invitation for ' : 'Deactivate venue access for '}
          <strong>{currentConfirmation.member.displayLabel}</strong>?</p>
        <p>Their historical actions stay in the venue’s records.</p>
        <div className="s03-toolbar">
          <button className="s03-secondary" data-drawer-focus type="button" disabled={busy}
            onClick={() => setConfirmation(undefined)}>Cancel</button>
          <button type="button" disabled={busy} onClick={() => {
            void submit(currentConfirmation.fields, currentConfirmation.member, false, currentConfirmation.review, true);
          }}>{currentConfirmation.member.pendingReplacement ? 'Confirm cancellation' : 'Deactivate access'}</button>
        </div>
      </> : <>
      {inviting && (
        <form
          onChange={() => setChoice(null)}
          onSubmit={(e) => {
            e.preventDefault();
            void submit(new FormData(e.currentTarget));
          }}
        >
          <label>
            Email <input type="email" name="email" data-drawer-focus disabled={busy} required maxLength={254} />
          </label>
          <label>
            Venue role <select name="role" disabled={busy}>{options}</select>
          </label>
          <button type="submit" disabled={busy}>
            Create invitation
          </button>
        </form>
      )}
      {currentChoice && (
        <fieldset disabled={busy}>
          <legend>Access for {currentChoice.email}</legend>
          {currentChoice.candidates.map((member) => (
            <button
              type="button"
              key={member.staffId}
              onClick={() => {
                const fields = new FormData();
                fields.set('enabled', 'on');
                fields.set('role', currentChoice.role);
                void submit(fields, member, false, currentChoice.review);
              }}
            >
              Reactivate {member.displayLabel} as {currentChoice.role}
            </button>
          ))}
          {!currentChoice.candidates.length && (
            <p>A higher-level venue administrator must approve reactivation.</p>
          )}
          <button
            type="button"
            onClick={() => {
              const fields = new FormData();
              fields.set('email', currentChoice.email);
              fields.set('role', currentChoice.role);
              void submit(fields, undefined, true, currentChoice.review);
            }}
          >
            Invite a replacement as {currentChoice.role}
          </button>
          <button type="button" onClick={() => setChoice(null)}>
            Cancel
          </button>
        </fieldset>
      )}
      </>}
    </StaffDrawer>}
  </section>;
}
