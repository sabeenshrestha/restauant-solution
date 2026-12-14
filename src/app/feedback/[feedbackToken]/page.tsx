import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { feedbackEnabled, isFeedbackToken, resolveFeedbackQr } from '../../../server/feedback.mjs';
import { staffDatabase } from '../../../server/staff-db.mjs';
import { RestaurantBrand } from '../../restaurant-brand';
import { FeedbackForm } from './feedback-form';
import '../feedback.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Venue feedback',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function FeedbackPage({ params }: { params: Promise<{ feedbackToken: string }> }) {
  const { feedbackToken } = await params;
  if (!feedbackEnabled() || !isFeedbackToken(feedbackToken)) notFound();
  let venue: Awaited<ReturnType<typeof resolveFeedbackQr>>;
  try {
    venue = await resolveFeedbackQr(await staffDatabase(), feedbackToken);
  } catch {
    return <main className="feedback"><h1>Feedback is temporarily unavailable</h1><p>Please try again later.</p></main>;
  }
  if (!venue) notFound();
  return <main className="feedback">
    <RestaurantBrand context="Guest feedback" />
    <header className="rs-guest-card">
      <p className="rs-eyebrow">{venue.venueName}</p>
      <h1>Share your feedback</h1>
    </header>
    <p>Need help now? Please speak to a staff member. This form isn’t monitored during service.</p>
    <FeedbackForm token={feedbackToken} />
  </main>;
}
