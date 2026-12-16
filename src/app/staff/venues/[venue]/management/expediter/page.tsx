import { Expediter } from './expediter';

export default async function ExpediterPage({ params, searchParams }: {
  params: Promise<{ venue: string }>;
  searchParams: Promise<{ reference?: string | string[] }>;
}) {
  const [{ venue }, { reference }] = await Promise.all([params, searchParams]);
  const initial = typeof reference === 'string' ? reference.slice(0, 65) : '';
  return <Expediter key={initial} venue={venue} initial={initial} />;
}
