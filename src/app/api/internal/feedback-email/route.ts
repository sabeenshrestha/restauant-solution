import { runFeedbackCron } from '../../../../server/feedback-cron.mjs';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(request: Request) {
  return runFeedbackCron(request);
}
