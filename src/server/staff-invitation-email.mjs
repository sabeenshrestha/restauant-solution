import { resendFeedback } from './feedback-notifications.mjs';

const emailShape = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** @typedef {{ from: string, origin: string, allowedRecipient?: string, send: (message: { from: string, to: string[], subject: string, text: string }, key: string) => Promise<{ok?: boolean, uncertain?: boolean, code?: string}> }} StaffInviteMail */

/** @returns {StaffInviteMail | null} */
export function staffInvitationEmailConfig(env = process.env, fetcher = fetch) {
  if (env.STAFF_INVITATION_EMAIL_ENABLED !== 'true') return null;
  const { RESEND_API_KEY: key, STAFF_APP_URL: app, STAFF_INVITATION_EMAIL_FROM: rawFrom,
    STAFF_INVITATION_PREVIEW_RECIPIENT: rawRecipient, VERCEL_ENV: environment } = env;
  const from = rawFrom?.trim();
  if (!key || !from || !emailShape.test(from) || !app) return null;
  let url;
  try { url = new URL(app); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  // Preview can only send to its explicitly approved test inbox. Never reroute a staff invitation.
  const allowedRecipient = rawRecipient?.trim().toLowerCase();
  if (environment === 'preview' && (!allowedRecipient || !emailShape.test(allowedRecipient))) return null;
  if (environment && environment !== 'preview' && environment !== 'production') return null;
  return { from, origin: url.origin,
    ...(environment === 'preview' ? { allowedRecipient } : {}), send: resendFeedback(key, fetcher) };
}

/** @param {StaffInviteMail | null | undefined} config */
export function invitationEmailPlan(config, recipient, version) {
  if (!config || (config.allowedRecipient && config.allowedRecipient !== recipient)) return null;
  return { state: 'queued', version, origin: config.origin, from: config.from };
}

/** @param {StaffInviteMail} config */
export function invitationEmailPayload(config, recipient) {
  return {
    from: config.from,
    to: [recipient],
    subject: 'Your Restaurant Solution staff invitation',
    text: `You’ve been invited to a Restaurant Solution staff workspace.\n\nSign in using the same email address this invitation was sent to: ${new URL('/staff', config.origin).href}\n\nIf you weren’t expecting this invitation, you can ignore this email or contact your venue manager.`,
  };
}
