// Select one staff-assisted Sandbox order for the hosted webhook-only QA drill.
export function isWebhookOnlySandboxReturn(config, tableToken, stripe, summary, env = process.env) {
  const target = env.SANDBOX_WEBHOOK_QA_ORDER;
  return env.VERCEL_ENV === 'preview' &&
    config?.dispatchVenue === 'shrestha-family-test' &&
    tableToken === 'staff-assisted' && stripe === 'returned' &&
    typeof target === 'string' && /^ORD-[A-F0-9]{8}$/.test(target) &&
    summary?.reference === target && summary?.table?.venueId === config.dispatchVenue &&
    (summary.state === 'started' || summary.state === 'uncertain' || summary.state === 'paid');
}
