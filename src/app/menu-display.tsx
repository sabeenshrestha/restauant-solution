import type { PublicMenu } from '../state/menu-types';
import './menu-display.css';

const dollars = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

export function MenuDisplay({ menu, addItem, preview = false, readOnlyLabel }: {
  menu: PublicMenu; addItem?: (id: string) => void; preview?: boolean; readOnlyLabel?: string;
}) {
  const soldOut = new Set(menu.unavailableItems?.map(item => item.id));
  return <section className="menu-display" aria-label="Venue menu">
    <h2>Menu <small>(AUD)</small>{readOnlyLabel && <small> · Browsing only</small>}</h2>
    {menu.categories.length === 0 && <p>{menu.revision === 0 && !preview
      ? 'The menu hasn’t been published yet. Please ask a staff member.'
      : 'No menu categories are available at this time.'}</p>}
    {menu.categories.length > 1 && <nav className="rs-category-links" aria-label="Menu categories">
      {menu.categories.map(category => <a key={category.id} href={`#menu-${category.id}`}>{category.name}</a>)}
    </nav>}
    {menu.categories.map(category => <section key={category.id} id={`menu-${category.id}`}>
      <h3>{category.name}</h3>
      <ul>{[...menu.items, ...(menu.unavailableItems ?? [])].filter(item => item.categoryId === category.id).map(item => <li key={item.id}>
        {item.photoUrl && (
          // biome-ignore lint/performance/noImgElement: Guest browsers load public catalogue photos directly without sending the table URL.
          <img src={item.photoUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
        )}
        <div>
          <h4>{item.name} <span>{dollars.format(item.priceCents / 100)}</span></h4>
          {item.deal && <p><strong>Bundle deal</strong> · {item.deal.components.map(component =>
            `${component.quantity} × ${component.name}`).join(' · ')}</p>}
          {item.description && <p>{item.description}</p>}
          {item.dietary.length > 0 && <p>Dietary: {item.dietary.join(', ')}</p>}
          {item.allergens.length > 0 && <p>Allergens: {item.allergens.join(', ')}</p>}
          {item.choices?.length ? <p>Options available · extras may cost more</p> : null}
          {preview && item.choices?.map(group => <details key={group.id}>
            <summary>{group.name} {group.kind === 'required' ? '(choose one)' : '(optional)'}</summary>
            <ul>{group.options.map(option => <li key={option.id}>
              {option.name}{option.soldOut ? ' (sold out)' : ''}{option.priceCents > 0 ? ` +${dollars.format(option.priceCents / 100)}` : ''}
            </li>)}</ul>
          </details>)}
          {soldOut.has(item.id) ? <p className="rs-sold-out"><strong>Sold out</strong></p>
            : readOnlyLabel ? <p className="rs-menu-readonly">{readOnlyLabel}</p> : addItem && <button type="button"
            aria-label={item.deal ? `View deal ${item.name}` : item.choices?.length ? `Customise ${item.name}` : `Add ${item.name} to cart`}
            onClick={() => addItem(item.id)}>{item.deal ? 'View deal' : item.choices?.length ? 'Customise' : 'Add to cart'}</button>}
        </div>
      </li>)}</ul>
    </section>)}
    {menu.categories.length > 0 && <p>Have an allergy? Please confirm with staff before ordering.</p>}
  </section>;
}
