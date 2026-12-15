'use client';

import { type FormEvent, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useStaffHeaderSave } from '../staff-header-save';

type Profile = { name: string; hasPhoto: boolean; version: number };
const formId = 'staff-profile-form';
const maxUpload = 5 * 1024 * 1024;

async function avatar(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || !file.size || file.size > maxUpload)
    throw Error('Choose a JPEG, PNG or WebP photo under 5 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const context = canvas.getContext('2d');
    if (!context) throw Error('This browser could not prepare the photo.');
    const side = Math.min(bitmap.width, bitmap.height);
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 256, 256);
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 256, 256);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally { bitmap.close(); }
}

export function ProfileForm({ initial, scope }: { initial: Profile; scope: string }) {
  const [saved, setSaved] = useState(initial);
  const [name, setName] = useState(initial.name);
  const [photo, setPhoto] = useState<string | null>();
  const [busy, setBusy] = useState(false);
  const [loadingPhoto, setLoadingPhoto] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const inFlight = useRef(false);
  const router = useRouter();
  const dirty = name.trim() !== saved.name || photo !== undefined;
  const disabled = !dirty || !name.trim() || busy || loadingPhoto;
  const saveInHeader = useStaffHeaderSave(formId, busy ? 'Saving…' : 'Save changes', disabled);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const response = await fetch('/api/v1/staff/profile', { method: 'PATCH', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Staff-Scope': scope },
        body: JSON.stringify({ name, photo, version: saved.version }),
      });
      const reply = await response.json();
      if (!response.ok) throw Error(reply.message || 'Could not save your profile.');
      setSaved(reply);
      setName(reply.name);
      setPhoto(undefined);
      setFeedback({ text: 'Profile saved.' });
      router.refresh();
    } catch (error) {
      setFeedback({ error: true, text: error instanceof Error ? error.message : 'Could not save your profile.' });
    } finally { inFlight.current = false; setBusy(false); }
  }

  const preview = photo ?? (photo !== null && saved.hasPhoto ? `/api/v1/staff/profile/photo?v=${saved.version}` : '');
  return <form className="rs-profile-form" id={formId} onSubmit={submit}>
    {preview
      // biome-ignore lint/performance/noImgElement: The photo is an authenticated route or a local-only upload preview.
      ? <img className="rs-profile-preview" src={preview} width={96} height={96} alt="Your avatar preview" />
      : <p className="rs-profile-placeholder">No profile photo</p>}
    <label>Display name<input maxLength={80} required value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label>
    <label>Profile photo<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy || loadingPhoto} onChange={async event => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      setLoadingPhoto(true);
      setFeedback(undefined);
      try { setPhoto(await avatar(file)); }
      catch (error) { setFeedback({ error: true, text: error instanceof Error ? error.message : 'This photo could not be opened.' }); }
      finally { setLoadingPhoto(false); }
    }} /></label>
    <p>JPEG, PNG or WebP, up to 5 MB. The photo is cropped and resized before saving.</p>
    {preview && <button type="button" onClick={() => setPhoto(saved.hasPhoto ? null : undefined)} disabled={busy || loadingPhoto}>Remove photo</button>}
    {!saveInHeader && <button type="submit" disabled={disabled}>{busy ? 'Saving…' : 'Save profile'}</button>}
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
  </form>;
}
