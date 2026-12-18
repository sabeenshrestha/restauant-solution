'use client';

import { useStaffHeaderSave } from '../../../../staff-header-save';
import { useMenuNavigationGuard } from '../../../../staff-navigation-guard';
import { StaffWorkspaceFrame, VenueNavigation } from '../venue-navigation';
import Link from 'next/link';
import { VenueLabel } from '../venue-icon';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { type ChoiceGroup, type MenuCategory, type MenuEditorData, type MenuInput, type MenuItem, type MenuWindow, menuDays } from '../../../../../../state/menu-types';
import { type DealComponentDraft, DealEditor, dealChoiceMessage, dealReview, newDealComponent, parseDealMoney, parseDealQuantity } from './deal-editor';
import { MenuPublicationReview } from './menu-publication-review';
import { hasMenuChoices } from '../../../../../../state/menu-availability.mjs';
import { staffApi } from '../../../../../../state/staff-api';

type ItemDraft = Omit<MenuItem, 'priceCents' | 'dietary' | 'allergens' | 'choices' | 'dealComponents'> & {
  price: string;
  choices?: ChoiceDraft[];
  dealComponents?: DealComponentDraft[];
  dietary: string;
  allergens: string;
};
type ChoiceDraft = Omit<ChoiceGroup, 'options'> & { options: { id: string; name: string; price: string; soldOut?: boolean }[] };
const pricePattern = /^\d{1,6}(?:\.\d{1,2})?$/;
function audCents(price: string) {
  const [whole, fraction = ''] = price.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}
type CategoryDraft = Omit<MenuCategory, 'windows'> & { windows: (MenuWindow & { key: string })[] };
const draftCategories = (data: MenuEditorData): CategoryDraft[] => data.categories.map(category => ({
  ...category, windows: category.windows.map((window, index) => ({ ...window, key: String(index) })),
}));
const draftItems = (data: MenuEditorData): ItemDraft[] => data.items.map(item => ({
  ...item, price: (item.priceCents / 100).toFixed(2), dietary: item.dietary.join(', '), allergens: item.allergens.join(', '),
  dealComponents: item.dealComponents?.map(({ quantity, shareCents, ...row }) => ({
    ...row, quantity: String(quantity), share: (shareCents / 100).toFixed(2),
  })),
  choices: item.choices?.map(group => ({ ...group, options: group.options.map(option => ({
    id: option.id, name: option.name, price: (option.priceCents / 100).toFixed(2), soldOut: option.soldOut,
  })) })),
}));
const labels = (value: string) => value.split(',').map(label => label.trim()).filter(Boolean);

function toMenuInput(categories: CategoryDraft[], items: ItemDraft[]): MenuInput {
  return {
    categories: categories.map(({ name, id, windows }) => ({ id, name: name.trim(), windows: windows.map(
      ({ days, start, end }) => ({ days, start, end }),
    ) })),
    items: items.map(({ price, dietary, allergens, choices, dealComponents, ...item }) => ({
      id: item.id, categoryId: item.categoryId, ...(item.stationId ? { stationId: item.stationId } : {}), ...(item.soldOut ? { soldOut: true } : {}),
      name: item.name.trim(), description: item.description.trim(), photoUrl: item.photoUrl.trim(),
      priceCents: audCents(price), dietary: labels(dietary), allergens: labels(allergens),
      ...(dealComponents ? { dealComponents: dealComponents.map(({ quantity, share, ...row }) => ({
        ...row, quantity: parseDealQuantity(quantity), shareCents: parseDealMoney(share),
      })) } : {}),
      ...(choices?.length ? { choices: choices.map(group => ({ ...group, name: group.name.trim(), options: group.options.map(
        ({ price, soldOut, id, name }) => ({ id, name: name.trim(), priceCents: audCents(price),
          ...(soldOut ? { soldOut: true } : {}) }),
      ) })) } : {}),
    })),
  };
}


function errorText(error: unknown) {
  if (error && typeof error === 'object' && 'data' in error &&
    error.data && typeof error.data === 'object' && 'message' in error.data && typeof error.data.message === 'string')
    return error.data.message;
  return 'Could not reach the menu service. Your edits are still here.';
}

function PhotoThumbnail({ src, name }: { src: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <p className="menu-editor-photo-note" role="status">Photo couldn’t load. Check the link.</p>;
  // biome-ignore lint/performance/noImgElement: Preview the public URL in the browser without a server-side fetch or referrer.
  return <img className="menu-editor-photo-thumbnail" src={src} alt={name ? `Photo preview for ${name}` : 'Menu item photo preview'}
    width={96} height={72} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

function MenuPhotoPreview({ value, name }: { value: string; name: string }) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const url = URL.canParse(trimmed) ? new URL(trimmed) : null;
  if (!url || url.protocol !== 'https:' || url.username || url.password) {
    return <p className="menu-editor-photo-note">Enter a public HTTPS image link to preview the photo.</p>;
  }
  return <PhotoThumbnail key={url.href} src={url.href} name={name} />;
}

function ChoiceEditor({ groups, onChange }: { groups: ChoiceDraft[]; onChange: (groups: ChoiceDraft[]) => void }) {
  const newOption = () => ({ id: crypto.randomUUID(), name: '', price: '0.00' });
  return <details className="menu-item-choices">
    <summary><VenueLabel icon="choices">Dish choices &amp; extras{groups.length > 0 ? ` (${groups.length})` : ''}</VenueLabel></summary>
    <p>Guests choose one required option and can add any optional extras. Option prices are added to the dish price.</p>
    {groups.map(group => {
      const update = (change: Partial<ChoiceDraft>) => onChange(groups.map(entry => entry.id === group.id ? { ...entry, ...change } : entry));
      return <fieldset key={group.id}>
        <legend>{group.kind === 'required' ? 'Required · choose one' : 'Optional extras'}</legend>
        <label>Group name <input maxLength={60} value={group.name} onChange={event => update({ name: event.target.value })} /></label>
        {group.options.map((option, index) => {
          const edit = (change: Partial<typeof option>) => update({
            options: group.options.map(entry => entry.id === option.id ? { ...entry, ...change } : entry),
          });
          return <div className="venue-settings-row" key={option.id}>
            <label>Option {index + 1} name <input maxLength={60} value={option.name} onChange={event => edit({ name: event.target.value })} /></label>
            <label>Extra cost (AUD) <input inputMode="decimal" value={option.price} onChange={event => edit({ price: event.target.value })} /></label>
            <label><input type="checkbox" checked={option.soldOut === true}
              onChange={event => edit({ soldOut: event.target.checked })} /> Option {index + 1} sold out</label>
            <button type="button" disabled={group.options.length === 1} onClick={() => update({
              options: group.options.filter(entry => entry.id !== option.id),
            })}>Remove option {index + 1}</button>
          </div>;
        })}
        <button type="button" disabled={group.options.length >= 6} onClick={() => update({ options: [...group.options, newOption()] })}>Add option</button>{' '}
        <button type="button" onClick={() => onChange(groups.filter(entry => entry.id !== group.id))}>Remove choice group</button>
      </fieldset>;
    })}
    {(['required', 'extras'] as const).filter(kind => !groups.some(group => group.kind === kind)).map(kind =>
      <button type="button" key={kind} onClick={() => onChange([...groups, { id: crypto.randomUUID(),
        name: kind === 'required' ? 'Size' : 'Extras', kind, options: [newOption()] }])}>
        {kind === 'required' ? 'Add required choice' : 'Add optional extras'}
      </button>)}
  </details>;
}

const aud = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
type EditorProps = { venue: string; initial: MenuEditorData; venueName?: string; roleLabel?: string; feedbackQr?: boolean; heading?: ReactNode };

export function MenuEditor({ venue, initial, venueName = 'Venue', roleLabel = 'Staff', feedbackQr = false, heading }: EditorProps) {
  const [published, setPublished] = useState(initial);
  const [categories, setCategories] = useState(draftCategories(initial));
  const [items, setItems] = useState(draftItems(initial));
  const [selectedId, setSelectedId] = useState(initial.items[0]?.id ?? '');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [search, setSearch] = useState('');
  const [dealsOnly, setDealsOnly] = useState(false);
  const itemHeading = useRef<HTMLHeadingElement>(null);
  const catalogueHeading = useRef<HTMLHeadingElement>(null);
  const categoryEditor = useRef<HTMLDetailsElement>(null);
  const shouldFocus = useRef(false);
  const [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [latest, setLatest] = useState<MenuEditorData>();
  const stationOptions = latest?.stations ?? published.stations;
  const [review, setReview] = useState<'preview' | 'compare'>();
  const [asOf, setAsOf] = useState<Date>();
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (review) reviewHeading.current?.focus(); }, [review]);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean }>();
  const [publish, publishing] = staffApi.usePublishMenuMutation();
  const [reload, reloading] = staffApi.useLazyMenuEditorQuery();
  const busy = publishing.isLoading || reloading.isFetching;
  const categoryNames = new Map(categories.map(category => [category.id, category.name]));
  const activeItem = items.find(item => item.id === selectedId) ?? items[0];
  const query = search.trim().toLowerCase();
  const dishes = items.filter(row => !row.dealComponents && row.name.trim()).map(row => ({
    id: row.id, name: row.name, soldOut: row.soldOut, hasChoices: hasMenuChoices(row),
  }));
  const canStartDeal = dishes.filter(dish => !dish.hasChoices).length >= 2;
  const containingDeals = items.filter(row => row.dealComponents?.some(component => component.itemId === activeItem?.id));
  const listed = items.filter(item => (!dealsOnly || item.dealComponents) && (!categoryFilter || item.categoryId === categoryFilter) &&
    (!query || [item.name, categoryNames.get(item.categoryId) ?? ''].some(text => text.toLowerCase().includes(query))));
  function dealStatus(entry: ItemDraft) {
    if (!entry.dealComponents) return '';
    const { valid, incompatible } = dealReview(entry.dealComponents, entry.price, dishes, stationOptions);
    return incompatible.length ? 'Replace component with choices' : valid ? 'Reconciled' : 'Unreconciled';
  }
  const itemHidden = activeItem && !listed.some(item => item.id === activeItem.id);
  const editableCategories = categoryFilter || activeItem?.categoryId || categories[0]?.id;
  useEffect(() => {
    if (!activeItem?.id || !shouldFocus.current) return;
    shouldFocus.current = false;
    itemHeading.current?.focus();
  }, [activeItem?.id]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const beforeNavigate = useMenuNavigationGuard(dirty, busy);
  function selectItem(id: string) {
    if (id === activeItem?.id) { itemHeading.current?.focus(); return; }
    shouldFocus.current = true;
    setSelectedId(id);
  }

  function changeCategory(id: string, update: Partial<CategoryDraft>) {
    setCategories(rows => rows.map(row => row.id === id ? { ...row, ...update } : row));
    setDirty(true);
  }
  function changeItem(id: string, update: Partial<ItemDraft>) {
    setItems(rows => rows.map(row => row.id === id ? { ...row, ...update } : row));
    setDirty(true);
  }
  function addItem(categoryId: string, deal = false) {
    const id = crypto.randomUUID();
    const next = { id, categoryId, name: '', description: '', price: '', photoUrl: '', dietary: '', allergens: '',
      ...(deal ? { dealComponents: [newDealComponent(), newDealComponent()] } : {}) };
    setItems(rows => [...rows, next]);
    setSearch('');
    setDealsOnly(deal);
    setCategoryFilter(categoryId);
    selectItem(id);
    setDirty(true);
  }
  function addCategory() {
    if (categoryEditor.current) categoryEditor.current.open = true;
    const id = crypto.randomUUID();
    setCategories(rows => [...rows, { id, name: '', windows: [] }]);
    addItem(id);
  }
  function reset(next: MenuEditorData) {
    setPublished(next);
    setCategories(draftCategories(next));
    setItems(draftItems(next));
    setDealsOnly(false);
    setCategoryFilter(value => next.categories.some(category => category.id === value) ? value : '');
    setDirty(false);
    setConflict(false);
    setLatest(undefined);
    setReview(undefined);
  }
  async function compareLatest() {
    if (busy) return;
    try {
      const current = await reload(venue).unwrap();
      setLatest(current);
      if (current.revision !== published.revision || conflict) {
        setConflict(true);
        setReview('compare');
      } else {
        setFeedback({ text: 'Refreshed routing stations. Your draft is unchanged.', error: false });
      }
    } catch (error) {
      setFeedback({ text: errorText(error), error: true });
    }
  }
  async function reloadPublished() {
    if (busy || (dirty && !window.confirm('Discard your unpublished edits and load the current published menu?'))) return;
    try {
      reset(await reload(venue).unwrap());
      setFeedback({ text: 'Loaded the current published menu.', error: false });
    } catch (error) {
      setFeedback({ text: errorText(error), error: true });
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || busy || conflict) return;
    const invalidCategory = categories.find(category => !category.name.trim() ||
      !items.some(item => item.categoryId === category.id) ||
      category.windows.some(window => !window.days.length || !window.start || !window.end || window.start === window.end));
    if (!categories.length || invalidCategory) {
      if (categoryEditor.current) categoryEditor.current.open = true;
      setFeedback({ text: 'Check categories: give each a name and at least one item. Timed windows need days and different start and end times.', error: true });
      return;
    }
    const incomplete = items.find(item => !item.name.trim() || !pricePattern.test(item.price));
    if (incomplete) {
      selectItem(incomplete.id);
      setFeedback({ text: incomplete.name.trim() ? 'Enter each price in AUD with zero to two decimal places, such as 18.50.' : 'Enter a name for each dish before publishing.', error: true });
      return;
    }
    const invalid = items.find(item => item.choices?.some(group => !group.name.trim() ||
      group.options.some(option => !option.name.trim() || !pricePattern.test(option.price))));
    if (invalid) {
      selectItem(invalid.id);
      setFeedback({ text: `Check dish choices for ${invalid.name}: name each group and option, and enter a valid extra cost.`, error: true });
      return;
    }
    const badDeal = items.find(item => item.dealComponents &&
      !dealReview(item.dealComponents, item.price, dishes, stationOptions).valid);
    if (badDeal) {
      selectItem(badDeal.id);
      const { incompatible } = dealReview(badDeal.dealComponents ?? [], badDeal.price, dishes, stationOptions);
      const text = incompatible.length
        ? `Replace ${incompatible.join(', ')} in ${badDeal.name} before publishing. ${dealChoiceMessage}`
        : `Check allocations for ${badDeal.name}: select each dish and prep station and match the deal price exactly.`;
      setFeedback({ text, error: true });
      return;
    }
    try {
      const next = await publish({ venue, revision: published.revision, body: toMenuInput(categories, items) }).unwrap();
      reset(next);
      setFeedback({ text: `Menu published. Guests and staff can now browse revision ${next.revision}.`, error: false });
    } catch (error) {
      if (error && typeof error === 'object' && 'status' in error && error.status === 409) {
        setConflict(true);
        setLatest(undefined);
      }
      setFeedback({ text: errorText(error), error: true });
    }
  }

  const saveInHeader = useStaffHeaderSave('menu-header-form', publishing.isLoading ? 'Publishing…' : 'Publish menu', busy || !dirty || conflict);
  const item = activeItem;
  return <StaffWorkspaceFrame navigation={<VenueNavigation venue={venue} venueName={venueName} roleLabel={roleLabel} feedbackQr={feedbackQr}
      current="menu" beforeNavigate={beforeNavigate} />}>
    {heading}
    <p><Link href={`/staff/venues/${encodeURIComponent(venue)}/management/menu/availability`}
      prefetch={false} onNavigate={beforeNavigate}>Manage live availability</Link></p>
    <form id="menu-header-form" className="menu-editor venue-settings s08-editor" onSubmit={submit}>
      <header className="s08-toolbar">
        <div>
          <h2><VenueLabel icon="menu">Item, modifiers &amp; deal editor</VenueLabel></h2>
          <p>{published.revision ? `Published revision ${published.revision}` : 'No menu published yet'} · {dirty ? 'Unpublished edits' : 'No unpublished edits'}</p>
        </div>
        <div className="menu-editor-actions">
          <button type="button" disabled={busy || items.length >= 150}
            onClick={() => editableCategories ? addItem(editableCategories) : addCategory()}>New item</button>
          <button type="button" disabled={busy || items.length >= 150 || !canStartDeal || !editableCategories}
            onClick={() => { if (editableCategories) addItem(editableCategories, true); }}>New deal</button>
          {!canStartDeal && <small>New deals need two dishes without choices or extras.</small>}
          <button type="button" disabled={busy} onClick={() => {
            setAsOf(new Date());
            setReview('preview');
          }}>Guest preview</button>
          {!saveInHeader && <button type="submit" disabled={busy || !dirty || conflict}>{publishing.isLoading ? 'Publishing…' : 'Publish menu'}</button>}
        </div>
      </header>
      {feedback && <p className="s08-feedback" role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
      {conflict && <div className="s08-filter-warning">
        <p>The latest published menu remains live. Compare it with your draft before deciding what to do.</p>
        <button className="s08-secondary" type="button" disabled={busy} onClick={compareLatest}>Review changes</button>
      </div>}
      {review && <MenuPublicationReview
        headingRef={reviewHeading} mode={review} base={published} latest={latest} asOf={asOf}
        draft={toMenuInput(categories, items)}
        incompleteItemIds={new Set(items.filter(item => !item.name.trim() || !pricePattern.test(item.price) ||
          item.choices?.some(group => !group.name.trim() ||
            group.options.some(option => !option.name.trim() || !pricePattern.test(option.price)))).map(item => item.id))}
        onClose={() => setReview(undefined)} />}
      {itemHidden && item && <div className="s08-filter-warning">
        <p role="status">{`You’re still editing “${item.name || 'Untitled item'}”, which is hidden by the current filters. Your edits are still here and haven’t been published.`}</p>
        <button className="s08-secondary" type="button" onClick={() => {
          setSearch('');
          setCategoryFilter('');
          setDealsOnly(false);
          catalogueHeading.current?.focus();
        }}>Show edited item</button>
      </div>}
      <div className="s08-panes">
        <section className="s08-catalogue" aria-labelledby="s08-catalogue-title">
          <h3 id="s08-catalogue-title" ref={catalogueHeading} tabIndex={-1}><VenueLabel icon="menu">Menu items</VenueLabel></h3>
          <label>Search items
            <input type="search" placeholder="Search items or categories" value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <label>Filter by category
            <select value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)}>
              <option value="">All items ({items.length})</option>
              {categories.map((category, i) => <option key={category.id} value={category.id}>
                {category.name || `Category ${i + 1}`}
              </option>)}
            </select>
          </label>
          <button type="button" className="s08-secondary" aria-pressed={dealsOnly}
            onClick={() => setDealsOnly(value => !value)}>{`Deals (${items.filter(row => row.dealComponents).length})`}</button>
          <p className="s08-count" aria-live="polite">{listed.length} {listed.length === 1 ? 'item' : 'items'}</p>
          <ul className="s08-item-list">
            {listed.map(entry => <li key={entry.id}>
              <button type="button" aria-pressed={entry.id === item?.id} disabled={busy} onClick={() => selectItem(entry.id)}>
                <span className="s08-item-top"><strong>{entry.name || 'Untitled item'}</strong>
                  <span>{pricePattern.test(entry.price) ? aud.format(audCents(entry.price) / 100) : 'No price'}</span></span>
                {entry.dealComponents && <span className="s08-item-category">
                  { `Deal · ${dealStatus(entry)}` }
                </span>}
                {entry.soldOut && <span className="s08-item-category">Sold out</span>}
                <span className="s08-item-category">{categoryNames.get(entry.categoryId) || 'Untitled category'}{entry.stationId
                  ? ` · ${stationOptions?.find(station => station.id === entry.stationId)?.name ?? 'Station unavailable'}` : ''}</span>
              </button>
            </li>)}
          </ul>
          {!listed.length && <p>{items.length ? 'No items match. Clear your search or choose another category.' : 'Add your first menu item to get started.'}</p>}
        </section>
        <div className="s08-details">
          {item ? <section className="s08-detail-card" aria-labelledby="s08-item-title">
            <h3 id="s08-item-title" ref={itemHeading} tabIndex={-1}>{item.name || 'New item'}</h3>
            <fieldset key={item.id} disabled={busy}>
              <legend><VenueLabel icon="menu">Item details</VenueLabel></legend>
              <MenuPhotoPreview value={item.photoUrl} name={item.name} />
              <div className="venue-settings-row">
                <label>Category <select value={item.categoryId} onChange={event => changeItem(item.id, { categoryId: event.target.value })}>
                  {categories.map(entry => <option key={entry.id} value={entry.id}>{entry.name || 'Untitled category'}</option>)}
                </select></label>
                <label>Item name <input required maxLength={100} value={item.name}
                  onChange={event => changeItem(item.id, { name: event.target.value })} /></label>
                <label>Price (AUD) <input required inputMode="decimal" placeholder="18.50" value={item.price}
                  onChange={event => changeItem(item.id, { price: event.target.value })} /></label>
              </div>
              <label><input type="checkbox" checked={item.soldOut === true}
                onChange={event => changeItem(item.id, { soldOut: event.target.checked })} /> Mark {item.dealComponents ? 'deal' : 'item'} sold out</label>
              <p>Availability changes apply when you publish the menu.</p>
              <label>Description <textarea maxLength={500} value={item.description}
                onChange={event => changeItem(item.id, { description: event.target.value })} /></label>
              <div className="menu-editor-photo-field">
                <label>Public HTTPS photo URL (optional) <input type="url" maxLength={1024} value={item.photoUrl}
                  onChange={event => changeItem(item.id, { photoUrl: event.target.value })} /></label>
              </div>
              <label>Dietary labels (comma separated) <input value={item.dietary}
                onChange={event => changeItem(item.id, { dietary: event.target.value })} /></label>
              <label>Allergen labels (comma separated) <input value={item.allergens}
                onChange={event => changeItem(item.id, { allergens: event.target.value })} /></label>
              {item.dealComponents ? <DealEditor rows={item.dealComponents} price={item.price}
                dishes={dishes} stations={stationOptions} onRefresh={compareLatest}
                onChange={dealComponents => changeItem(item.id, { dealComponents })} /> : <>
              <label>Routing station (optional)
                <select value={item.stationId ?? ''} onChange={event => changeItem(item.id, { stationId: event.target.value || undefined })}>
                  <option value="">Unassigned</option>
                  {item.stationId && !stationOptions?.some(station => station.id === item.stationId) &&
                    <option value={item.stationId}>Station unavailable</option>}
                  {stationOptions?.map(station => <option key={station.id} value={station.id}>{station.name}</option>)}
                </select>
              </label>
              <button className="s08-secondary" disabled={busy} type="button" onClick={compareLatest}>Refresh routing stations</button>
              {containingDeals.length > 0 && <p>
                { `${item.name} is used in ${containingDeals.map(deal => deal.name || 'an untitled deal').join(', ')}. If you add choices or extras, replace this dish in those deals before publishing.` }
              </p>}
              <ChoiceEditor groups={item.choices ?? []} onChange={choices => changeItem(item.id, { choices })} />
              </>}
              <button className="s08-secondary" type="button" onClick={() => {
                setItems(rows => rows.filter(row => row.id !== item.id)); setDirty(true);
              }}>Remove item</button>
            </fieldset>
          </section> : <section className="s08-detail-card"><h3>No item selected</h3><p>Use New item to start editing.</p></section>}
          <details ref={categoryEditor} className="s08-detail-card s08-categories">
            <summary><VenueLabel icon="hours">Categories &amp; timed availability</VenueLabel></summary>
            <p>Availability times use {published.timeZone}.</p>
            {categories.map((category, i) => <fieldset key={category.id} disabled={busy}>
              <legend>{category.name || `Category ${i + 1}`}</legend>
              <label>Category name
                <input maxLength={80} value={category.name} onChange={event => changeCategory(category.id, { name: event.target.value })} />
              </label>
              <button type="button" onClick={() => {
                if (items.some(row => row.categoryId === category.id) && !window.confirm('Remove this category and all its items?')) return;
                setCategories(rows => rows.filter(row => row.id !== category.id));
                setItems(rows => rows.filter(row => row.categoryId !== category.id));
                setCategoryFilter(value => value === category.id ? '' : value);
                setDirty(true);
              }}>Remove category</button>
              <h4>Availability</h4>
              <p>{category.windows.length ? 'Times are local to the venue. End times earlier than start times roll into the next day.'
                : 'Always visible. Add a time window to show this category only on selected days and times.'}</p>
              {category.windows.map((window, index) => {
                const update = (changes: Partial<typeof window>) => changeCategory(category.id, {
                  windows: category.windows.map((entry, i) => i === index ? { ...entry, ...changes } : entry),
                });
                return <fieldset key={window.key}>
                  <legend>Time window {index + 1}</legend>
                  <div className="menu-editor-days">
                    {menuDays.map(day => <label key={day}>
                      <input type="checkbox" checked={window.days.includes(day)} onChange={event =>
                        update({ days: event.target.checked ? [...window.days, day] : window.days.filter(d => d !== day) })} /> {day}
                    </label>)}
                  </div>
                  <div className="venue-settings-row">
                    <label>Start <input type="time" value={window.start} onChange={event => update({ start: event.target.value })} /></label>
                    <label>End <input type="time" value={window.end} onChange={event => update({ end: event.target.value })} /></label>
                  </div>
                  <button type="button" onClick={() => changeCategory(category.id, { windows: category.windows.filter((_, i) => i !== index) })}>
                    Remove time window
                  </button>
                </fieldset>;
              })}
              <button type="button" disabled={category.windows.length >= 14} onClick={() => changeCategory(category.id,
                { windows: [...category.windows, { key: crypto.randomUUID(), days: [...menuDays], start: '11:00', end: '15:00' }] })}>Add time window</button>
            </fieldset>)}
            <button type="button" disabled={busy || categories.length >= 24 || items.length >= 150} onClick={addCategory}>Add category</button>
          </details>
        </div>
      </div>
      <footer className="menu-editor-actions s08-footer">
        <Link prefetch={false} href={`/staff/venues/${encodeURIComponent(venue)}/menu`} onNavigate={beforeNavigate}>Browse published menu</Link>
        <button className="s08-secondary" type="button" disabled={busy} onClick={reloadPublished}>Reload published menu</button>
      </footer>
    </form>
  </StaffWorkspaceFrame>;
}
