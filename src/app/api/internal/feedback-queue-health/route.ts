import { readFeedbackQueueHealth } from '../../../../server/feedback-cron.mjs';

export const runtime = 'nodejs';
export const maxDuration = 15;

export async function GET(request: Request) {
  return readFeedbackQueueHealth(request);
}
