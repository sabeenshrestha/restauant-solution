import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { readGuestMenu } from '../../../../../../server/menu.mjs';
import { isTableQrToken } from '../../../../../../server/table-qr.mjs';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow' };

export async function GET(_req: Request, { params }: { params: Promise<{ tableToken: string }> }) {
  try {
    const { tableToken } = await params;
    const result = isTableQrToken(tableToken) ? await readGuestMenu(await staffDatabase(), tableToken) : null;
    if (result) return Response.json(result.menu, { headers });
    return Response.json({ code: 'table_unavailable', message: 'Ask a staff member for a current table code.' },
      { status: 404, headers });
  } catch {
    return Response.json({ code: 'menu_unavailable', message: 'Try again or ask a staff member.' },
      { status: 503, headers });
  }
}
