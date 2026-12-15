'use client';

import Link from 'next/link';
import { useState } from 'react';
import { VenueLabel } from '../venue-icon';
import TableQrPanel from '../table-qr/table-qr-panel';
import { FeedbackQrPanel } from '../feedback-qr/feedback-qr-panel';

type OrderingTables = Parameters<typeof TableQrPanel>[0]['tables'];
type FeedbackCard = { name: string; version: number };

export function QrCardLibrary({ venue, tables, feedback }:
  { venue: string; tables: OrderingTables; feedback?: FeedbackCard }) {
  const [view, setView] = useState<'ordering' | 'feedback'>('ordering');
  const [visitedFeedback, setVisitedFeedback] = useState(false);
  return <div className="s05-library">
    <p className="s05-intro">Print the right card for the right purpose. Ordering codes are specific to a table; the feedback code is shared across the venue.</p>
    <fieldset className="s05-switcher">
      <legend>Choose QR card type</legend>
      <button type="button" aria-pressed={view === 'ordering'} aria-controls="s05-ordering"
        onClick={() => setView('ordering')}><VenueLabel icon="qr">Table ordering cards</VenueLabel></button>
      <button type="button" aria-pressed={view === 'feedback'} aria-controls="s05-feedback"
        onClick={() => { setVisitedFeedback(true); setView('feedback'); }}><VenueLabel icon="feedbackQr">Venue feedback card</VenueLabel></button>
    </fieldset>
    <section className="s05-card-pane" id="s05-ordering" hidden={view !== 'ordering'} aria-labelledby="s05-ordering-title">
      <h2 id="s05-ordering-title"><VenueLabel icon="qr">Table ordering cards</VenueLabel></h2>
      {tables.length > 0 ? <TableQrPanel venue={venue} tables={tables} /> : <div className="s05-empty">
        <p>No tables configured. Add a floor and table in Venue settings before issuing an ordering card.</p>
        <Link prefetch={false} href={`/staff/venues/${encodeURIComponent(venue)}/management/settings#floors-tables`}>Open Floors &amp; tables</Link>
      </div>}
    </section>
    <section className="s05-card-pane" id="s05-feedback" hidden={view !== 'feedback'} aria-labelledby="s05-feedback-title">
      <h2 id="s05-feedback-title"><VenueLabel icon="feedbackQr">Venue feedback card</VenueLabel></h2>
      {feedback ? <>
        <p className="s05-feedback-note">Use only in an approved test venue. Download the PNG when issued so it can be printed again without replacing the code.</p>
        {visitedFeedback && <FeedbackQrPanel venue={venue} venueName={feedback.name} initialVersion={feedback.version} />}
      </> : <p className="s05-empty">Feedback QR is disabled in this deployment. Table ordering cards are unaffected.</p>}
    </section>
  </div>;
}
