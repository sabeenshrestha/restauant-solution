import { RestaurantBrand } from '../../../restaurant-brand';
import '../../table-entry.css';

export default function ReceiptNotAvailable() {
  return <main className="table-entry">
    <RestaurantBrand context="Receipt" />
    <section className="rs-guest-card" aria-labelledby="receipt-unavailable-title">
      <p className="rs-eyebrow">Receipt unavailable</p>
      <h1 id="receipt-unavailable-title">Open this receipt in the browser you paid with</h1>
      <p>If it still doesn’t open there, ask a staff member for help. Don’t pay again to open a receipt.</p>
    </section>
  </main>;
}
