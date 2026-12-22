import { feedbackClosureConfigured } from './feedback-erasure-ledger.mjs';

// This is a protected, one-venue synthetic QA switch, not a live release gate.
export function feedbackContactQaEnabled(venue, env = process.env) {
  return typeof venue === 'string' && venue.length > 0 && env.VERCEL_ENV === 'preview' &&
    env.FEEDBACK_CONTACT_QA_ENABLED === 'true' && env.FEEDBACK_CONTACT_QA_VENUE === venue &&
    feedbackClosureConfigured(env);
}

export const syntheticFeedbackContact = /^[^\s@\p{Cc}\p{Cf}]+@example\.(?:invalid|test)$/iu;
export const feedbackFollowUpOutcome = value => ['attempted', 'contacted', 'not_needed'].includes(value);
