import { ConflictReview } from './conflict-review';

export default async function Page({ params }: { params: Promise<{ venue: string }> }) {
  const { venue } = await params;
  return <ConflictReview venue={venue} />;
}
