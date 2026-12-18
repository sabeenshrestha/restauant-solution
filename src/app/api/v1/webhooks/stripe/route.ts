import { handleStripeSandboxWebhook } from '../../../../../server/stripe-sandbox-webhook.mjs';
import { staffDatabase } from '../../../../../server/staff-db.mjs';

export const runtime = 'nodejs';

export function POST(request: Request) {
  return handleStripeSandboxWebhook(request, { database: staffDatabase });
}
