export function RestaurantBrand({ context }: { context: string }) {
  return <div className="rs-brand">
    <span className="rs-brand-mark" aria-hidden="true">RS</span>
    <span>Restaurant Solution<br /><span className="rs-brand-context">{context}</span></span>
  </div>;
}
