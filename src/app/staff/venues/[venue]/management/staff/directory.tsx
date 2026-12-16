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
  member.pendingReplacement ? 'Replacement invitation pending' : member.status === 'Inactive' ? 'Deactivated' : member.status;

const roleName = (role: string) => role.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');

function Initials({ member }: { member: Member }) {
  const words = member.displayLabel.split(' · Venue staff ref ')[0].split('@')[0].trim().split(/[\s._-]+/u).filter(Boolean);
  const letters = member.displayLabel.startsWith('Venue staff ref ') ? member.displayLabel.slice(-2)
    : [words[0], words.length > 1 ? words.at(-1) : ''].map(word => Array.from(word ?? '')[0]).join('');
  return <span className="s03-initials" aria-hidden="true" data-status={member.status}>{letters.toUpperCase()}</span>;
}

function Badge({ member }: { member: Member }) {
  return <span className="s03-badge" data-status={member.status}>{memberState(member)}</span>;
}

const paths = {
  info: 'M12 11v5m0-9v.5M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',
  clock: 'M12 6v6l4 4M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',
  check: 'm7 12 3 3 7-7M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',
  flame: 'M13 2C8 5 4 10 4 14a8 8 0 0 0 16 0q0-4-3-7l-2 2q-3-2-2-7ZM9 19q0-2 3-5 3 3 3 5a3 3 0 0 1-6 0Z',
  plus: 'M5 12h14M12 5v14',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
};

function Icon({ name }: { name: keyof typeof paths }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

function History({ member, timeZone }: { member: Member; timeZone: string }) {
  const day = new Intl.DateTimeFormat('en-AU', { timeZone, dateStyle: 'medium' });
  const clock = new Intl.DateTimeFormat('en-AU', { timeZone, timeStyle: 'short', hour12: false });
  const today = day.format(new Date());
  const occurrences = new Map<string, number>();
  return <div className="s03-history">
    <h3>Preserved Historical Actions</h3>
    {member.recentActions?.length ? <ul>{member.recentActions.map(action => {
      const date = new Date(action.at);
      const label = day.format(date);
      const key = `${action.at}-${action.title}`;
      occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
      return <li key={`${key}-${occurrences.get(key)}`}>
        <Icon name={action.icon} /><span>{action.title}</span>
        <time dateTime={action.at}>{today === label ? 'Today' : label} · {clock.format(date)}</time>
      </li>;
    })}</ul> : <p>No historical actions recorded.</p>}
  </div>;
}

type MemberTarget = Pick<Member, 'staffId' | 'version' | 'nameVersion'>;
const matchesSearch = (member: Member, query: string) => [member.displayLabel, member.role, roleName(member.role), member.status, memberState(member)]
  .some(text => text.toLowerCase().includes(query.trim().toLowerCase()));

export default function Directory({
  venue,
  venueName,
  timeZone = 'Australia/Sydney',
  roles,
}: {
  venue: string;
  venueName: string;
  timeZone?: string;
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
    directoryName?: string;
    review?: Review;
    source?: MemberTarget;
  } | null>(null);
  const [inviting, setInviting] = useState(false);
  const [selected, setSelected] = useState<string | null>();
  const [search, setSearch] = useState('');
  const [confirmation, setConfirmation] = useState<{ fields: FormData; member: Member; review?: Review }>();
  const details = useRef<HTMLHeadingElement>(null);
  const focusDetails = useRef(false);
  const [renaming, setRenaming] = useState<MemberTarget | null>(null);
  const [editing, setEditing] = useState<MemberTarget | null>(null);
  const retry = useRef({ payload: '', key: '' });
  const [status, setStatus] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const matching = members?.filter(row => (!status || row.status === status) &&
    (!roleFilter || row.role === roleFilter) && matchesSearch(row, search)) ?? [];
  useEffect(() => {
    if (selected === undefined && members) {
      const initial = members.find(row => row.status === 'Active' && roles.includes(row.role));
      setSelected(initial?.staffId ?? members[0]?.staffId ?? null);
    }
  }, [members, roles, selected]);
  const member = matching.find(row => row.staffId === selected);
  const canEdit = Boolean(member && !member.superseded && roles.includes(member.role));
  const unchanged = (target: MemberTarget) => member?.staffId === target.staffId &&
    member.version === target.version && member.nameVersion === target.nameVersion;
  const sameVersion = (target: MemberTarget) => canEdit && unchanged(target);
  const renameCurrent = renaming && unchanged(renaming) && (canEdit || member?.ownMembership);
  const staleName = Boolean(renaming && !renameCurrent);
  const editingCurrent = editing && sameVersion(editing);
  const currentConfirmation = confirmation && sameVersion(confirmation.member) ? confirmation : undefined;
  const currentChoice = choice && (!choice.source || sameVersion(choice.source)) ? choice : null;
  const selectionHidden = Boolean(selected && (error || (members && !member)));
  const staleEdit = Boolean(editing && !editingCurrent && !selectionHidden);
  const staleConfirmation = Boolean(confirmation && !currentConfirmation);
  const staleChoice = Boolean(choice?.source && !currentChoice);
  useEffect(() => {
    if (staleName) setRenaming(null);
    if (selectionHidden) setSelected(null);
    if (selectionHidden || staleEdit) setEditing(null);
    if (staleConfirmation) setConfirmation(undefined);
    if (staleChoice) setChoice(null);
    if (staleName || staleEdit || staleConfirmation || staleChoice)
      setMessage('Staff access changed. Review the latest details before making changes.');
  }, [selectionHidden, staleName, staleEdit, staleConfirmation, staleChoice]);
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
    setRenaming(null);
    setChoice(null);
    setConfirmation(undefined);
    setMessage('');
  }
  async function loadReview(member: Member) {
    setChoice(null);
    setMessage('');
    try {
      const result = await reviewInvitation({ venue, staffId: member.staffId, version: member.version }).unwrap();
      setChoice({ email: result.email, role: result.role, review: result.review, candidates: candidates(result.returningMembers), source: member });
    } catch (error) {
      setMessage(errorDetails(error).message || 'Could not load the invitation. Try again.');
      void refetch();
    }
  }
  async function rename(member: Member, fields: FormData) {
    const payload = JSON.stringify({ directoryName: fields.get('directoryName'), nameVersion: member.nameVersion ?? 0 });
    try {
      await changeMember({ venue, staffId: member.staffId, version: member.version, payload }).unwrap();
      setRenaming(null);
      setMessage('Venue staff name updated.');
    } catch (error) {
      const result = errorDetails(error);
      setMessage(result.message || 'Could not save the staff name.');
      if (result.status === 409) {
        setRenaming(null);
        void refetch();
      }
    }
  }
  async function submit(
    fields: FormData,
    member?: Member,
    replacement = false,
    review?: Review,
    confirmed = false,
  ) {
    const directoryName = String(fields.get('directoryName') ?? '').trim();
    const payload = JSON.stringify(
      member
        ? { ...(member.nameVersion && { nameVersion: member.nameVersion }), active: fields.get('enabled') === 'on', role: fields.get('role'), review, ...(fields.get('formerStaffId') && fields.has('enabled') ? { formerStaffId: fields.get('formerStaffId') } : {}) }
        : {
            email: fields.get('email'),
            ...(directoryName && { directoryName }),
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
        setChoice({ directoryName, email: String(fields.get('email')), role: String(fields.get('role')),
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
  const canRename = member && (canEdit || member.ownMembership) && !editingCurrent;
  const needsName = member?.name?.startsWith('Venue staff ref ') || member?.name?.includes('@');
  const modal = Boolean(renameCurrent) || inviting || Boolean(currentChoice) || Boolean(currentConfirmation);
  return <section className="directory s03-directory" aria-label="Staff directory">
    <div className="s03-toolbar">
      <div>
        <h1>Staff Directory &amp; Invitations</h1>
        <p>Manage active floor, kitchen, and runner personnel for {venueName || venue}.</p>
      </div>
      <button type="button" aria-label="Invite staff" disabled={busy}
        onClick={() => { setChoice(null); setMessage(''); setInviting(true); }}>
        <Icon name="plus" />+ Invite Staff
      </button>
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
      <label>Role <select aria-label="Filter by role" value={roleFilter} onChange={event => setRoleFilter(event.target.value)}>
        <option value="">All Roles</option>
        {[...new Set(members.map(row => row.role))].sort().map(role =>
          <option key={role} value={role}>{roleName(role)}</option>)}
      </select></label>
    </div>
    <div className="s03-panes">
      <section className="s03-pane s03-people" aria-labelledby="s03-list-title">
        <div className="s03-list-head">
          <span id="s03-list-title">Staff Member</span>
          <label className="s03-search">
            <Icon name="search" />
            <input type="search" aria-label="Search staff" title="Search staff" value={search}
              onChange={event => changeSearch(event.target.value)} placeholder="Name, role or status" />
          </label>
          <span>Role &amp; Status</span>
        </div>
        <p className="s03-count" aria-live="polite">{matching.length} {matching.length === 1 ? 'person' : 'people'}</p>
        <ul className="s03-staff-list">
          {matching.map(row => <li key={row.staffId}>
            <button type="button" aria-pressed={row.staffId === member?.staffId} disabled={busy}
              aria-label={`${row.displayLabel} ${row.role} ${memberState(row)}`} onClick={() => select(row.staffId)}>
              <Initials member={row} />
              <span className="s03-identity"><strong>{row.displayLabel}</strong>{roleName(row.role)}</span>
              <Badge member={row} />
            </button>
          </li>)}
        </ul>
        {!matching.length && <p>{members.length ? 'No staff match your search.' : 'No staff entries yet.'}</p>}
      </section>
      <section className="s03-pane s03-detail" aria-labelledby="s03-person-title">
        <div className="s03-profile">
          {member && <Initials member={member} />}
          <div className="s03-identity">
            <h2 id="s03-person-title" ref={details} tabIndex={-1}>{member && canRename && !needsName
              ? <button type="button" className="s03-rename" title="Edit staff name" disabled={busy}
                onClick={() => { setMessage(''); setRenaming(member); }}>{member.displayLabel}</button>
              : member?.displayLabel ?? 'Staff details'}</h2>
            {member && <p>Assigned Role: {roleName(member.role)}</p>}
          </div>
          {member && <Badge member={member} />}
        </div>
        {member ? <div className="s03-access" key={member.staffId}>
            {member.invitationAddress && member.invitationAddress !== member.name && <p>Invitation for {member.invitationAddress}</p>}
            {canRename && needsName && <button type="button" disabled={busy}
              className="s03-name" onClick={() => { setMessage(''); setRenaming(member); }}>
              Add staff name
            </button>}
            <div className="s03-info"><Icon name="info" />
              <p>Managers manage cooks and runners. Super admins provision managers for authorised venues.</p>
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
                <div className="s03-actions">
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`${member.status === 'Active' ? 'Edit Role' : 'Edit Access'} for ${member.displayLabel}`}
                  onClick={() => setEditing(member)}
                >
                  {member.status === 'Active' ? 'Edit Role' : 'Edit Access'}
                </button>
                {member.status === 'Active' && !member.pendingReplacement &&
                  <button type="button" disabled={busy} className="s03-danger" onClick={() => {
                    const fields = new FormData();
                    fields.set('role', member.role);
                    setMessage('');
                    void submit(fields, member);
                  }}>Deactivate</button>}
                </div>
              ))}
            <History member={member} timeZone={timeZone} />
        </div> : <p>Select a person from the results to view their access.</p>}
      </section>
    </div>
    {modal && <StaffDrawer title={renameCurrent ? 'Venue staff name' : currentConfirmation ? 'Confirm access change' : inviting ? 'Invite staff' : 'Review invitation'}
      busy={busy} onDismiss={closeDrawer}>
      {message && <p role="status">{message}</p>}
      {renameCurrent && member ? <form onSubmit={event => {
        event.preventDefault();
        void rename(member, new FormData(event.currentTarget));
      }}>
        <p>{member.displayLabel}</p>
        <label>Staff name<input name="directoryName" data-drawer-focus required maxLength={80} disabled={busy}
          defaultValue={needsName ? '' : member.name} /></label>
        <p>This name appears in this venue’s directory. It won’t change sign-in details, access or assignments.</p>
        <button type="submit" disabled={busy}>Save name</button>
      </form> : currentConfirmation ? <>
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
          <label>Staff name (optional)<input name="directoryName" maxLength={80} disabled={busy} /></label>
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
              if (currentChoice.directoryName && !currentChoice.review) fields.set('directoryName', currentChoice.directoryName);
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
