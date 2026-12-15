import { type RefObject, useState } from 'react';
import { MenuDisplay } from '../../../../../menu-display';
import { orderableItems, visibleMenu } from '../../../../../../state/menu-availability.mjs';
import type { MenuEditorData, MenuInput, PublicMenu } from '../../../../../../state/menu-types';

const aud = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
type Row = { id: string; name: string; fields: [string, string][] };

function catalogueRows(menu: MenuInput, incomplete = new Set<string>(),
  stations: MenuEditorData['stations'] = []): Row[] {
  const dishNames = new Map(menu.items.map(row => [row.id, row.name]));
  const categories = new Map(menu.categories.map(row => [row.id, row.name || 'Unnamed category']));
  return [
    ...menu.categories.map((row): Row => ({ id: `category:${row.id}`, name: `Category: ${categories.get(row.id)}`, fields: [
      ['Name', categories.get(row.id) ?? 'Unnamed category'],
      ['Availability', row.windows.map(window => `${window.days.join(', ')} ${window.start}–${window.end}`).join('; ') || 'All day'],
    ] })),
    ...menu.items.map((row): Row => ({ id: `dish:${row.id}`, name: row.name || 'Untitled item', fields: [
      ['Name', row.name], ['Availability', row.soldOut ? 'Sold out' : 'Available'], ['Category', categories.get(row.categoryId) ?? 'Unnamed category'],
      ['Price', Number.isFinite(row.priceCents) && !incomplete.has(row.id) ? aud.format(row.priceCents / 100) : 'Incomplete'],
      ['Routing station', row.stationId ? stations.find(station => station.id === row.stationId)?.name ?? 'Station unavailable' : 'Unassigned'],
      ['Deal components', (row.dealComponents ?? []).map(component =>
        `${component.quantity} × ${dishNames.get(component.itemId) || 'Unavailable dish'} at ${stations.find(station => station.id === component.stationId)?.name ?? 'unavailable station'} (${aud.format(component.shareCents / 100)} each)`
      ).join('; ')],
      ['Description', row.description], ['Photo', row.photoUrl], ['Dietary', row.dietary.join(', ')],
      ['Allergens', row.allergens.join(', ')], ['Choices', (row.choices ?? []).map(group =>
        `${group.name} (${group.kind}): ${group.options.map(option => `${option.name} +${aud.format(option.priceCents / 100)}${option.soldOut ? ' (sold out)' : ''}`).join(', ')}`
      ).join('; ')],
    ] })),
  ];
}

function RevisionComparison({ draft, base, latest, incomplete }: {
  draft: MenuInput; base: MenuEditorData; latest: MenuEditorData; incomplete: Set<string>;
}) {
  const earlier = new Map(catalogueRows(base, undefined, base.stations).map(row => [row.id, row]));
  const live = new Map(catalogueRows(latest, undefined, latest.stations).map(row => [row.id, row]));
  const edits = new Map(catalogueRows(draft, incomplete, latest.stations ?? base.stations).map(row => [row.id, row]));
  const changed = [...new Set([...earlier.keys(), ...live.keys(), ...edits.keys()])].flatMap(id => {
    const a = earlier.get(id), b = live.get(id), c = edits.get(id);
    if (JSON.stringify(b?.fields) === JSON.stringify(c?.fields)) return [];
    const conflict = JSON.stringify(a?.fields) !== JSON.stringify(b?.fields) &&
      JSON.stringify(a?.fields) !== JSON.stringify(c?.fields);
    const draftFields = new Map(c?.fields), liveFields = new Map(b?.fields);
    const fields = [...new Set([...draftFields.keys(), ...liveFields.keys()])].filter(key => draftFields.get(key) !== liveFields.get(key));
    return [{ id, title: c?.name ?? b?.name ?? a?.name, conflict, b, c, fields, draftFields, liveFields }];
  });
  return <>
    <p>Draft based on revision {base.revision}. The live menu is revision {latest.revision}. Comparing does not change either copy.</p>
    {!changed.length && <p>The draft and live menu have the same item and category details.</p>}
    {changed.map(({ id, title, conflict, b, c, fields, draftFields, liveFields }) => <article key={id} className="s07-difference">
      <h4>{title}</h4>
      <p>{conflict ? 'Changed in both versions.' : !b ? 'Only in your draft.' : !c ? 'Only on the live menu.' : 'Different details.'}</p>
      <div className="s07-compare">
        <section aria-label="Your draft">
          <h5>Your draft</h5>
          {c ? <dl>{fields.map(key => <div key={key}><dt>{key}</dt><dd>{draftFields.get(key) || '—'}</dd></div>)}</dl> : <p>Not in draft</p>}
        </section>
        <section aria-label={`Live revision ${latest.revision}`}>
          <h5>Live revision {latest.revision}</h5>
          {b ? <dl>{fields.map(key => <div key={key}><dt>{key}</dt><dd>{liveFields.get(key) || '—'}</dd></div>)}</dl> : <p>Not live</p>}
        </section>
      </div>
    </article>)}
  </>;
}

function GuestPreview({ draft, base, incomplete, asOf }: {
  draft: MenuInput; base: MenuEditorData; incomplete: Set<string>; asOf?: Date;
}) {
  const [scheduled, setScheduled] = useState(false);
  const complete = draft.items.filter(row => !incomplete.has(row.id));
  const named = draft.categories.filter(row => row.name);
  const visible = scheduled && asOf ? visibleMenu({ revision: base.revision, categories: named, items: complete }, base.timeZone, asOf)
    : { revision: base.revision, currency: 'AUD', categories: named, items: complete };
  const ids = new Set(visible.categories.map((row: { id: string }) => row.id));
  const selectable: PublicMenu['items'] = orderableItems(visible.items.filter((row: MenuInput['items'][number]) => ids.has(row.categoryId)));
  const shown = new Set(selectable.map(row => row.categoryId));
  const menu: PublicMenu = { revision: visible.revision, currency: 'AUD',
    categories: visible.categories.filter((row: { id: string }) => shown.has(row.id)),
    items: selectable.map(row => {
      const link = URL.canParse(row.photoUrl) ? new URL(row.photoUrl) : null;
      return { ...row, photoUrl: link?.protocol === 'https:' && !link.username && !link.password ? link.href : '' };
    }) };
  return <>
    <p>Unpublished draft. Guests still see {base.revision ? `revision ${base.revision}` : 'no published menu'}.</p>
    <label><input type="checkbox" checked={scheduled} onChange={event => setScheduled(event.target.checked)} /> Show only categories available now ({base.timeZone})</label>
    {menu.items.length < visible.items.length && <p>Unavailable dishes or deals are excluded from this preview.</p>}
    {(complete.length !== draft.items.length || named.length !== draft.categories.length) &&
      <p role="status">Incomplete items or unnamed categories are hidden from this preview.</p>}
    <div className="s07-phone"><MenuDisplay menu={menu} preview /></div>
  </>;
}

export function MenuPublicationReview({ mode, headingRef, draft, base, latest, asOf, incompleteItemIds, onClose }: {
  mode: 'preview' | 'compare'; headingRef: RefObject<HTMLHeadingElement | null>; draft: MenuInput;
  base: MenuEditorData; latest?: MenuEditorData; asOf?: Date; incompleteItemIds: Set<string>; onClose: () => void;
}) {
  return <section className="s08-detail-card s07-review" aria-labelledby="s07-review-title">
    <header className="s07-review-header">
      <h3 ref={headingRef} tabIndex={-1} id="s07-review-title">{mode === 'preview' ? 'Guest preview' : 'Review competing revisions'}</h3>
      <button type="button" className="s08-secondary" onClick={onClose}>Close {mode === 'preview' ? 'preview' : 'comparison'}</button>
    </header>
    {mode === 'preview' ? <GuestPreview draft={draft} base={base} asOf={asOf} incomplete={incompleteItemIds} />
      : latest && <RevisionComparison draft={draft} base={base} latest={latest} incomplete={incompleteItemIds} />}
  </section>;
}
