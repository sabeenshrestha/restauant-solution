'use client';

import { useRef, useState } from 'react';
import { staffApi } from '../../../../../../state/staff-api';

export function FeedbackQrPanel({ venue, venueName, initialVersion }: { venue: string; venueName: string; initialVersion: number }) {
  const [version, setVersion] = useState(initialVersion);
  const [confirmed, setConfirmed] = useState(false);
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const [needsReload, setNeedsReload] = useState(false);
  const inFlight = useRef(false);
  const [issue, { isLoading, reset }] = staffApi.useIssueFeedbackQrMutation();

  async function generate() {
    if (inFlight.current || needsReload || (version > 0 && !confirmed)) return;
    inFlight.current = true;
    // The server may rotate the code even if the browser never receives the new PNG.
    setImage('');
    setConfirmed(false);
    setError('');
    try {
      const result = await issue({ venue, version }).unwrap();
      setVersion(result.version);
      setImage(result.image);
    } catch (err) {
      setNeedsReload(true);
      const conflict = err && typeof err === 'object' && 'status' in err && err.status === 409;
      setError(conflict
        ? 'The code changed. Reload this page before issuing another code.'
        : 'We couldn’t confirm which feedback code is active. Reload this page before issuing another code.');
    } finally {
      inFlight.current = false;
      reset();
    }
  }

  return <section className="qr-flow staff-operation" aria-label="Issue feedback QR code">
    {version > 0 && !isLoading && !needsReload && <p>A feedback code is active. Save the PNG while it’s visible; the original image can’t be retrieved later.</p>}
    {version > 0 && <p><label><input type="checkbox" checked={confirmed} disabled={isLoading || needsReload}
      onChange={event => setConfirmed(event.target.checked)} /> I understand this will invalidate printed copies of the previous feedback code.</label></p>}
    <button type="button" onClick={generate} disabled={isLoading || needsReload || (version > 0 && !confirmed)}>
      {isLoading ? 'Generating…' : version > 0 ? 'Replace feedback QR code' : 'Generate feedback QR code'}
    </button>
    {error && <p role="alert">{error}</p>}
    {needsReload && <p><button type="button" onClick={() => window.location.reload()}>Reload feedback QR page</button></p>}
    {image && !isLoading && !needsReload && <div className="rs-qr-card rs-guest-card" role="status">
      <p className="rs-eyebrow">{venueName}</p><h2>Share feedback</h2>
      {/* biome-ignore lint/performance/noImgElement: This freshly generated QR is a data URL, not a remotely optimized image. */}
      <img src={image} alt="Guest feedback QR code" width={240} height={240} style={{ maxWidth: '100%', height: 'auto', display: 'block' }} />
      <button type="button" onClick={() => window.print()}>Print feedback card</button>
      <a href={image} download="venue-feedback-qr.png">Download feedback QR PNG</a>
    </div>}
  </section>;
}
