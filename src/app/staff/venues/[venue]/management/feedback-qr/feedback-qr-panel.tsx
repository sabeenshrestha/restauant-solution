'use client';

import { useState } from 'react';
import { staffApi } from '../../../../../../state/staff-api';

export function FeedbackQrPanel({ venue, initialVersion }: { venue: string; initialVersion: number }) {
  const [version, setVersion] = useState(initialVersion);
  const [confirmed, setConfirmed] = useState(false);
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [issue, { isLoading, reset }] = staffApi.useIssueFeedbackQrMutation();

  async function generate() {
    if (isLoading || stale || (version > 0 && !confirmed)) return;
    setError('');
    try {
      const result = await issue({ venue, version }).unwrap();
      setVersion(result.version);
      setImage(result.image);
      setConfirmed(false);
    } catch (err) {
      if (err && typeof err === 'object' && 'status' in err && err.status === 409) {
        setStale(true);
        setImage('');
        setError('The code changed. Reload before issuing another code.');
      } else {
        setError('The code couldn’t be issued. Check your connection and try again.');
      }
    } finally {
      reset();
    }
  }

  return <section aria-label="Issue feedback QR code">
    {version > 0 && <p>A feedback code is active. Save the PNG while it’s visible; the original image can’t be retrieved later.</p>}
    {version > 0 && <p><label><input type="checkbox" checked={confirmed} disabled={isLoading || stale}
      onChange={event => setConfirmed(event.target.checked)} /> I understand this will invalidate printed copies of the previous feedback code.</label></p>}
    <button type="button" onClick={generate} disabled={isLoading || stale || (version > 0 && !confirmed)}>
      {isLoading ? 'Generating…' : version > 0 ? 'Replace feedback QR code' : 'Generate feedback QR code'}
    </button>
    {error && <p role="alert">{error}</p>}
    {image && <div role="status">
      {/* biome-ignore lint/performance/noImgElement: This freshly generated QR is a data URL, not a remotely optimized image. */}
      <img src={image} alt="Guest feedback QR code" width={240} height={240} style={{ maxWidth: '100%', height: 'auto', display: 'block' }} />
      <a href={image} download="venue-feedback-qr.png">Download feedback QR PNG</a>
    </div>}
  </section>;
}
