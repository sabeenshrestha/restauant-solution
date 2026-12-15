import { staffDatabase } from '../../../../../../server/staff-db.mjs';
import { readGuestMenu, readGuestService } from '../../../../../../server/menu.mjs';
import { isTableQrToken } from '../../../../../../server/table-qr.mjs';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow' };

export async function GET(req: Request, { params }: { params: Promise<{ tableToken: string }> }) {
  try {
    const { tableToken } = await params;
    if (isTableQrToken(tableToken)) {
      const db = await staffDatabase();
      const data = new URL(req.url).searchParams.get('view') === 'status'
        ? await readGuestService(db, tableToken)
        : (await readGuestMenu(db, tableToken))?.menu;
      if (data) return Response.json(data, { headers });
    }
    return Response.json({ code: 'table_unavailable', message: 'Ask a staff member for a current table code.' },
      { status: 404, headers });
  } catch {
    return Response.json({ code: 'menu_unavailable', message: 'Try again or ask a staff member.' },
      { status: 503, headers });
  }
}
