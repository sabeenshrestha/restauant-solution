'use client';

import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useStaffHeaderSave } from '../../../../staff-header-save';
import { VenueLabel } from '../venue-icon';
import { useRouter } from 'next/navigation';
import { staffApi } from '../../../../../../state/staff-api';
import {
  type StationType,
  type VenueSettings,
  type VenueSettingsInput,
  weekDays,
} from '../../../../../../state/venue-settings-types';

function describeError(error: unknown) {
  if (error && typeof error === 'object' && 'data' in error &&
      error.data && typeof error.data === 'object' && 'message' in error.data &&
      typeof error.data.message === 'string') return error.data.message;
  return 'Could not load or save venue settings. Try again.';
}

function editorState(settings: VenueSettings) {
  const { version, serviceHours, ...rest } = settings;
  return {
    version, ...rest,
    serviceHours: serviceHours.map((row, i) => ({ ...row, key: `loaded-${i}` })),
  };
}

function SettingsSections({ editable }: { editable: boolean }) {
  return <nav className="s04-section-nav" aria-label="Settings sections">
    <p className="rs-eyebrow">{editable ? 'Configuration' : 'View only'}</p>
    <a href="#venue-identity"><VenueLabel icon="venue">Venue identity</VenueLabel></a>
    <a href="#service-hours"><VenueLabel icon="hours">Service hours</VenueLabel></a>
    <a href="#floors-tables"><VenueLabel icon="tables">Floors &amp; tables</VenueLabel></a>
    <a href="#stations"><VenueLabel icon="stations">Stations</VenueLabel></a>
    <a href="#feedback-settings"><VenueLabel icon="mail">Feedback email</VenueLabel></a>
  </nav>;
}

function SettingsForm({
  initial, editable, venue, reload,
}: {
  initial: VenueSettings;
  editable: boolean;
  venue: string;
  reload?: () => Promise<VenueSettings>;
}) {
  const [draft, setDraft] = useState(() => editorState(initial));
  const [status, setStatus] = useState<{ kind: 'error' | 'success'; text: string }>();
  const [reloading, setReloading] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [save, { isLoading }] = staffApi.useSaveVenueSettingsMutation();
  const router = useRouter();
  const creating = !reload;
  const [create, creation] = staffApi.useCreateVenueMutation();
  const retry = useRef({ payload: '', key: '' });
  const busy = isLoading || reloading || creation.isLoading || creation.isSuccess;
  const edit = (change: Partial<typeof draft>) => {
    setStatus(undefined);
    setDraft(previous => ({ ...previous, ...change }));
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || busy || conflict) return;
    const { version, serviceHours, ...fields } = draft;
    const body: VenueSettingsInput = {
      ...fields,
      serviceHours: serviceHours.map(({ day, opensAt, closesAt }) => ({ day, opensAt, closesAt })),
    };
    setStatus(undefined);
    try {
      if (creating) {
        const payload = JSON.stringify(body);
        if (retry.current.payload !== payload) retry.current = { payload, key: crypto.randomUUID() };
        const result = await create({ venue, key: retry.current.key, body }).unwrap();
        router.replace(`/staff/venues/${encodeURIComponent(result.id)}/management`);
        return;
      }
      const saved = await save({ venue, version, body }).unwrap();
      setDraft(editorState(saved));
      setStatus({ kind: 'success', text: 'Venue settings saved.' });
      router.refresh();
    } catch (error) {
      setConflict(!creating && !!error && typeof error === 'object' && 'status' in error && error.status === 409);
      setStatus({ kind: 'error', text: describeError(error) });
    }
  }

  async function loadLatest() {
    if (!reload) return;
    setReloading(true);
    try {
      setDraft(editorState(await reload()));
      setConflict(false);
      setStatus({ kind: 'success', text: 'Latest settings loaded.' });
    } catch (error) {
      setStatus({ kind: 'error', text: describeError(error) });
    } finally {
      setReloading(false);
    }
  }

  // Read-only views have no draft to preserve when the settings query refetches.
  useStaffHeaderSave('venue-settings-header-form', busy ? 'Saving…' : 'Save changes', busy || conflict, editable && !creating);
  const published = editable ? draft : editorState(initial);
  if (!editable) return (
    <div className="s04-workspace">
      <SettingsSections editable={false} />
      <div className="venue-settings s04-details">
      <p className="s04-mode">View only. A super admin can change these settings.</p>
      <section id="venue-identity" className="s04-panel" aria-labelledby="identity-heading">
      <h2 id="identity-heading"><VenueLabel icon="venue">Venue identity and time zone</VenueLabel></h2>
      <dl>
        <dt>Venue name</dt><dd>{published.name || 'Not configured'}</dd>
        <dt>Time zone</dt><dd>{published.timeZone}</dd>
      </dl></section>
      <section className="s04-panel" aria-labelledby="service-hours">
      <h2 id="service-hours"><VenueLabel icon="hours">Service hours</VenueLabel></h2>
      {published.serviceHours.length ? <ul>{published.serviceHours.map(row => <li key={row.key}>
        {weekDays[row.day]}: {row.opensAt} to {row.closesAt}{row.closesAt < row.opensAt ? ' (next day)' : ''}
      </li>)}</ul> : <p>No service hours configured.</p>}
      </section><section className="s04-panel" aria-labelledby="floors-tables">
      <h2 id="floors-tables"><VenueLabel icon="tables">Floors and tables</VenueLabel></h2>
      {published.floors.length ? <ul>{published.floors.map(floor => <li key={floor.id}>
        {floor.name}: {published.tables.filter(row => row.floorId === floor.id).map(row => row.label).join(', ') || 'No tables'}
      </li>)}</ul> : <p>No floors configured.</p>}
      </section><section className="s04-panel" aria-labelledby="stations">
      <h2 id="stations"><VenueLabel icon="stations">Stations</VenueLabel></h2>
      {published.stations.length ? <ul>{published.stations.map(row => <li key={row.id}>
        {row.name} ({row.type})
      </li>)}</ul> : <p>No stations configured.</p>}
      </section>
      <section className="s04-panel" aria-labelledby="feedback-settings">
        <h2 id="feedback-settings"><VenueLabel icon="mail">Feedback email</VenueLabel></h2>
        <p>{published.feedbackRecipient || 'Not configured'}</p>
      </section>
      {status && <p className="s04-mode" role={status.kind === 'error' ? 'alert' : 'status'}>{status.text}</p>}
      <button type="button" disabled={busy} onClick={loadLatest}>Refresh settings</button>
      </div>
    </div>
  );

  return (
    <div className={creating ? undefined : 's04-workspace'}>
      {!creating && <SettingsSections editable />}
      <form id={creating ? undefined : 'venue-settings-header-form'} className={creating ? 'venue-settings' : 'venue-settings s04-details'} onSubmit={submit}>
      {!creating && <p className="s04-mode">Super Admin · Editable</p>}
      <fieldset id="venue-identity" disabled={busy}>
        <legend><VenueLabel icon="venue">Venue identity and time zone</VenueLabel></legend>
        <label>Venue name
          <input value={draft.name} maxLength={100} required
            onChange={event => edit({ name: event.target.value })} />
        </label>
        <label>Time zone
          <input value={draft.timeZone} maxLength={100} required
            onChange={event => edit({ timeZone: event.target.value })} />
        </label>
      </fieldset>
      <fieldset id="service-hours" disabled={busy}>
        <legend><VenueLabel icon="hours">Service hours</VenueLabel></legend>
        <p>Use venue-local time. A closing time before the opening time means the next day.</p>
        {draft.serviceHours.map((row, i) => (
          <div className="venue-settings-row" key={row.key}>
            <label>Day
              <select value={row.day} onChange={event => edit({ serviceHours: draft.serviceHours.map(item =>
                item.key === row.key ? { ...item, day: Number(event.target.value) } : item) })}>
                {weekDays.map((name, day) => <option key={name} value={day}>{name}</option>)}
              </select>
            </label>
            <label>Opens
              <input type="time" required value={row.opensAt} onChange={event => edit({ serviceHours: draft.serviceHours.map(item =>
                item.key === row.key ? { ...item, opensAt: event.target.value } : item) })} />
            </label>
            <label>Closes
              <input type="time" required value={row.closesAt} onChange={event => edit({ serviceHours: draft.serviceHours.map(item =>
                item.key === row.key ? { ...item, closesAt: event.target.value } : item) })} />
            </label>
            <button type="button" aria-label={`Remove service window ${i + 1}`}
              onClick={() => edit({ serviceHours: draft.serviceHours.filter(item => item.key !== row.key) })}>Remove</button>
          </div>
        ))}
        <button type="button" disabled={draft.serviceHours.length >= 28}
          onClick={() => edit({ serviceHours: [...draft.serviceHours, {
            key: crypto.randomUUID(), day: 0, opensAt: '11:00', closesAt: '22:00',
          }] })}>Add service window</button>
      </fieldset>
      <fieldset id="floors-tables" disabled={busy}>
        <legend><VenueLabel icon="tables">Floors</VenueLabel></legend>
        {draft.floors.map((row, i) => (
          <div className="venue-settings-row" key={row.id}>
            <label>Floor name
              <input value={row.name} maxLength={80} required onChange={event => edit({ floors: draft.floors.map(item =>
                item.id === row.id ? { ...item, name: event.target.value } : item) })} />
            </label>
            <button type="button" aria-label={`Remove floor ${i + 1}`}
              onClick={() => {
                if (draft.tables.some(table => table.floorId === row.id)) {
                  setStatus({ kind: 'error', text: 'Move or remove the tables on this floor before removing it.' });
                  return;
                }
                edit({ floors: draft.floors.filter(item => item.id !== row.id) });
              }}>Remove</button>
          </div>
        ))}
        <button type="button" disabled={draft.floors.length >= 30}
          onClick={() => edit({ floors: [...draft.floors, { id: crypto.randomUUID(), name: '' }] })}>Add floor</button>
      </fieldset>
      <fieldset id="table-settings" disabled={busy}>
        <legend><VenueLabel icon="tables">Tables</VenueLabel></legend>
        {draft.tables.map((row, i) => (
          <div className="venue-settings-row" key={row.id}>
            <label>Table label
              <input value={row.label} maxLength={80} required onChange={event => edit({ tables: draft.tables.map(item =>
                item.id === row.id ? { ...item, label: event.target.value } : item) })} />
            </label>
            <label>Floor
              <select required value={row.floorId} onChange={event => edit({ tables: draft.tables.map(item =>
                item.id === row.id ? { ...item, floorId: event.target.value } : item) })}>
                <option value="">Choose a floor</option>
                {draft.floors.map((floor, i) => <option key={floor.id} value={floor.id}>{floor.name || `Floor ${i + 1}`}</option>)}
              </select>
            </label>
            <button type="button" aria-label={`Remove table ${i + 1}`}
              onClick={() => edit({ tables: draft.tables.filter(item => item.id !== row.id) })}>Remove</button>
          </div>
        ))}
        <button type="button" disabled={!draft.floors.length || draft.tables.length >= 300}
          onClick={() => edit({ tables: [...draft.tables, {
            id: crypto.randomUUID(), floorId: draft.floors[0].id, label: '',
          }] })}>Add table</button>
      </fieldset>
      <fieldset id="stations" disabled={busy}>
        <legend><VenueLabel icon="stations">Kitchen and bar stations</VenueLabel></legend>
        {draft.stations.map((row, i) => (
          <div className="venue-settings-row" key={row.id}>
            <label>Station name
              <input value={row.name} maxLength={80} required onChange={event => edit({ stations: draft.stations.map(item =>
                item.id === row.id ? { ...item, name: event.target.value } : item) })} />
            </label>
            <label>Station type
              <select value={row.type} onChange={event => edit({ stations: draft.stations.map(item =>
                item.id === row.id ? { ...item, type: event.target.value as StationType } : item) })}>
                <option value="kitchen">Kitchen</option>
                <option value="bar">Bar</option>
              </select>
            </label>
            <button type="button" aria-label={`Remove station ${i + 1}`}
              onClick={() => edit({ stations: draft.stations.filter(item => item.id !== row.id) })}>Remove</button>
          </div>
        ))}
        <button type="button" disabled={draft.stations.length >= 40}
          onClick={() => edit({ stations: [...draft.stations, {
            id: crypto.randomUUID(), name: '', type: 'kitchen',
          }] })}>Add station</button>
      </fieldset>
      <fieldset id="feedback-settings" disabled={busy}>
        <legend><VenueLabel icon="mail">Feedback notifications</VenueLabel></legend>
        <label>Feedback email
          <input type="email" value={draft.feedbackRecipient} maxLength={254} required
            onChange={event => edit({ feedbackRecipient: event.target.value })} />
        </label>
      </fieldset>
      {status && <p className="s04-mode" role={status.kind === 'error' ? 'alert' : 'status'}>{status.text}</p>}
      {conflict ? (
        <button type="button" disabled={busy} onClick={loadLatest}>Discard edits and reload settings</button>
      ) : <button type="submit" disabled={busy}>{busy ? 'Saving…' : creating ? 'Create venue' : 'Save venue settings'}</button>}
      </form>
    </div>
  );
}

export default function VenueSettingsEditor({ venue, editable }: { venue: string; editable: boolean }) {
  const { currentData, isError, refetch } = staffApi.useVenueSettingsQuery(venue, { refetchOnFocus: editable });
  useEffect(() => {
    if (editable) return;
    // A tab switch changes the document's visibility even if the window stays focused.
    // Keep this listener tied to the active Manager view, not the global Redux store.
    const refreshVisible = () => {
      if (document.visibilityState === 'visible') void refetch();
    };
    document.addEventListener('visibilitychange', refreshVisible);
    window.addEventListener('focus', refreshVisible);
    // Some browser tab restores deliver neither event. Refresh only while visible.
    const refreshInterval = window.setInterval(refreshVisible, 10_000);
    return () => {
      window.clearInterval(refreshInterval);
      document.removeEventListener('visibilitychange', refreshVisible);
      window.removeEventListener('focus', refreshVisible);
    };
  }, [editable, refetch]);
  // Do not render previously cached settings after access to this venue is denied.
  if (isError) return <p role="alert">Venue settings couldn’t be loaded. Check your venue access or try again.</p>;
  if (!currentData) return <p role="status">Loading venue settings…</p>;
  return <SettingsForm key={venue} initial={currentData} editable={editable} venue={venue}
    reload={() => refetch().unwrap()} />;
}


export function NewVenueEditor({ venue }: { venue: string }) {
  return <SettingsForm venue={venue} editable initial={{
    name: '', version: 0, timeZone: 'Australia/Sydney', feedbackRecipient: '',
    serviceHours: [{ day: 0, opensAt: '09:00', closesAt: '17:00' }],
    floors: [{ id: 'ground', name: 'Ground floor' }],
    tables: [{ id: 'table-1', floorId: 'ground', label: 'Table 1' }],
    stations: [{ id: 'kitchen', name: 'Kitchen', type: 'kitchen' }],
  }} />;
}
