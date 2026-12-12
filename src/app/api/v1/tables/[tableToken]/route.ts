import { staffDatabase } from '../../../../../server/staff-db.mjs';
import { isTableQrToken, resolveTableQr } from '../../../../../server/table-qr.mjs';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow' };

export async function GET(_req: Request, { params }: { params: Promise<{ tableToken: string }> }) {
  try {
    const { tableToken } = await params;
    const table = isTableQrToken(tableToken) ? await resolveTableQr(await staffDatabase(), tableToken) : null;
    if (table) return Response.json(table, { headers });
    return Response.json({ code: 'table_unavailable', message: 'Ask a staff member for a current table code.' },
      { status: 404, headers });
  } catch {
    return Response.json({ code: 'table_lookup_unavailable', message: 'Try again or ask a staff member.' },
      { status: 503, headers });
  }
}
