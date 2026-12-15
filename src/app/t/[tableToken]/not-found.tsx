import { RestaurantBrand } from '../../restaurant-brand';
import '../table-entry.css';

export default function TableNotAvailable() {
  return <main className="table-entry">
    <RestaurantBrand context="Table menu" />
    <section className="rs-guest-card" aria-labelledby="invalid-table-title">
      <p className="rs-eyebrow">Invalid or expired QR</p>
      <h1 id="invalid-table-title">This table code is unavailable</h1>
      <p>Open your phone’s camera and scan the QR on your table again. If it still doesn’t open, ask a staff member for the current code.</p>
    </section>
  </main>;
}
