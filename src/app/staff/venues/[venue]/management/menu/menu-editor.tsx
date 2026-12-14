'use client';

import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { type ChoiceGroup, type MenuCategory, type MenuEditorData, type MenuItem, type MenuWindow, menuDays } from '../../../../../../state/menu-types';
import { staffApi } from '../../../../../../state/staff-api';

type ItemDraft = Omit<MenuItem, 'priceCents' | 'dietary' | 'allergens' | 'choices'> & {
  price: string;
  choices?: ChoiceDraft[];
  dietary: string;
  allergens: string;
};
type ChoiceDraft = Omit<ChoiceGroup, 'options'> & { options: { id: string; name: string; price: string }[] };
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
  choices: item.choices?.map(group => ({ ...group, options: group.options.map(option => ({
    id: option.id, name: option.name, price: (option.priceCents / 100).toFixed(2),
  })) })),
}));
const labels = (value: string) => value.split(',').map(label => label.trim()).filter(Boolean);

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
    <summary>Dish choices &amp; extras{groups.length > 0 ? ` (${groups.length})` : ''}</summary>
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

export function MenuEditor({ venue, initial }: { venue: string; initial: MenuEditorData }) {
  const [published, setPublished] = useState(initial);
  const [categories, setCategories] = useState(draftCategories(initial));
  const [items, setItems] = useState(draftItems(initial));
  const [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean }>();
  const [publish, publishing] = staffApi.usePublishMenuMutation();
  const [reload, reloading] = staffApi.useLazyMenuEditorQuery();
  const busy = publishing.isLoading || reloading.isFetching;

  function changeCategory(id: string, update: Partial<CategoryDraft>) {
    setCategories(rows => rows.map(row => row.id === id ? { ...row, ...update } : row));
    setDirty(true);
  }
  function changeItem(id: string, update: Partial<ItemDraft>) {
    setItems(rows => rows.map(row => row.id === id ? { ...row, ...update } : row));
    setDirty(true);
  }
  function addItem(categoryId: string) {
    setItems(rows => [...rows, { id: crypto.randomUUID(), categoryId, name: '', description: '',
      price: '', photoUrl: '', dietary: '', allergens: '' }]);
    setDirty(true);
  }
  function reset(next: MenuEditorData) {
    setPublished(next);
    setCategories(draftCategories(next));
    setItems(draftItems(next));
    setDirty(false);
    setConflict(false);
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
    if (items.some(item => !pricePattern.test(item.price))) {
      setFeedback({ text: 'Enter each price in AUD with zero to two decimal places, such as 18.50.', error: true });
      return;
    }
    const invalid = items.find(item => item.choices?.some(group => !group.name.trim() ||
      group.options.some(option => !option.name.trim() || !pricePattern.test(option.price))));
    if (invalid) {
      setFeedback({ text: `Check dish choices for ${invalid.name}: name each group and option, and enter a valid extra cost.`, error: true });
      return;
    }
    try {
      const next = await publish({ venue, revision: published.revision, body: {
        categories: categories.map(category => ({ ...category, windows: category.windows.map(({ days, start, end }) => ({ days, start, end })) })),
        items: items.map(({ price, dietary, allergens, choices, ...item }) => ({
          ...item, priceCents: audCents(price), dietary: labels(dietary), allergens: labels(allergens),
          ...(choices?.length ? { choices: choices.map(group => ({ ...group, options: group.options.map(
            ({ price, ...option }) => ({ ...option, priceCents: audCents(price) }),
          ) })) } : {}),
        })),
      } }).unwrap();
      reset(next);
      setFeedback({ text: `Menu published. Guests and staff can now browse revision ${next.revision}.`, error: false });
    } catch (error) {
      if (error && typeof error === 'object' && 'status' in error && error.status === 409) setConflict(true);
      setFeedback({ text: errorText(error), error: true });
    }
  }

  return <form className="menu-editor venue-settings" onSubmit={submit}>
    <p>{published.revision ? `Published revision ${published.revision}` : 'No menu published yet'}.
      Edits aren’t saved until you publish. Availability times use {published.timeZone}.</p>
    <Link prefetch={false} href={`/staff/venues/${encodeURIComponent(venue)}/menu`}>Browse published menu</Link>
    <div className="menu-editor-columns">
      {categories.length > 0 && <nav className="rs-category-links" aria-label="Jump to menu category">
        {categories.map((category, index) => <a key={category.id} href={`#edit-${category.id}`}>
          {category.name || `Category ${index + 1}`}
        </a>)}
      </nav>}
      <div className="menu-editor-categories">
    {categories.map((category, categoryIndex) => <fieldset key={category.id} id={`edit-${category.id}`} disabled={busy}>
      <legend>{category.name || `Category ${categoryIndex + 1}`}</legend>
      <label>Category name
        <input required maxLength={80} value={category.name} onChange={event => changeCategory(category.id, { name: event.target.value })} />
      </label>
      <button type="button" onClick={() => {
        if (items.some(row => row.categoryId === category.id) && !window.confirm('Remove this category and all its items?')) return;
        setCategories(rows => rows.filter(row => row.id !== category.id));
        setItems(rows => rows.filter(row => row.categoryId !== category.id));
        setDirty(true);
      }}>Remove category</button>
      <h2>Availability</h2>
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
            <label>Start <input required type="time" value={window.start} onChange={event => update({ start: event.target.value })} /></label>
            <label>End <input required type="time" value={window.end} onChange={event => update({ end: event.target.value })} /></label>
          </div>
          <button type="button" onClick={() => changeCategory(category.id, { windows: category.windows.filter((_, i) => i !== index) })}>
            Remove time window
          </button>
        </fieldset>;
      })}
      <button type="button" disabled={category.windows.length >= 14} onClick={() => changeCategory(category.id,
        { windows: [...category.windows, { key: crypto.randomUUID(), days: [...menuDays], start: '11:00', end: '15:00' }] })}>Add time window</button>
      <h2>Items</h2>
      {items.filter(item => item.categoryId === category.id).map((item, itemIndex) => <fieldset key={item.id}>
        <legend>{item.name || `Item ${itemIndex + 1}`}</legend>
        <div className="venue-settings-row">
          <label>Item name <input required maxLength={100} value={item.name}
            onChange={event => changeItem(item.id, { name: event.target.value })} /></label>
          <label>Price (AUD) <input required inputMode="decimal" placeholder="18.50" value={item.price}
            onChange={event => changeItem(item.id, { price: event.target.value })} /></label>
        </div>
        <label>Description <textarea maxLength={500} value={item.description}
          onChange={event => changeItem(item.id, { description: event.target.value })} /></label>
        <div className="menu-editor-photo-field">
          <label>Public HTTPS photo URL (optional) <input type="url" maxLength={1024} value={item.photoUrl}
            onChange={event => changeItem(item.id, { photoUrl: event.target.value })} /></label>
          <MenuPhotoPreview value={item.photoUrl} name={item.name} />
        </div>
        <label>Dietary labels (comma separated) <input value={item.dietary}
          onChange={event => changeItem(item.id, { dietary: event.target.value })} /></label>
        <label>Allergen labels (comma separated) <input value={item.allergens}
          onChange={event => changeItem(item.id, { allergens: event.target.value })} /></label>
        <ChoiceEditor groups={item.choices ?? []} onChange={choices => changeItem(item.id, { choices })} />
        <button type="button" onClick={() => {
          setItems(rows => rows.filter(row => row.id !== item.id)); setDirty(true);
        }}>Remove item</button>
      </fieldset>)}
      <button type="button" disabled={items.length >= 150} onClick={() => addItem(category.id)}>Add item</button>
    </fieldset>)}
      </div>
    </div>
    <div className="menu-editor-actions">
      <button type="button" disabled={busy || categories.length >= 24 || items.length >= 150} onClick={() => {
        const id = crypto.randomUUID();
        setCategories(rows => [...rows, { id, name: '', windows: [] }]);
        addItem(id);
        setDirty(true);
      }}>Add category</button>
      <button type="submit" disabled={busy || !dirty || conflict}>{publishing.isLoading ? 'Publishing…' : 'Publish menu'}</button>
      <button type="button" disabled={busy} onClick={reloadPublished}>Reload published menu</button>
    </div>
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
  </form>;
}
