import { randomUUID } from 'node:crypto';

// Only enumerated event types and internal component names cross this boundary.
// Never pass a request, error, URL, identity, IP, body, credential or provider ID.
const rules = Object.freeze({
  staff_auth_succeeded: { threshold: 0, severity: 'info' },
  staff_auth_mfa_succeeded: { threshold: 0, severity: 'info' },
  staff_auth_failed: { threshold: 10, severity: 'warning' },
  staff_permission_denied: { threshold: 5, severity: 'warning' },
  request_rate_limited: { threshold: 20, severity: 'warning' },
  payment_webhook_rejected: { threshold: 5, severity: 'warning' },
  payment_dispatch_uncertain: { threshold: 1, severity: 'critical' },
  feedback_scheduler_denied: { threshold: 5, severity: 'warning' },
  feedback_scheduler_failure: { threshold: 1, severity: 'critical' },
  feedback_queue_backlog: { threshold: 1, severity: 'critical' },
  feedback_queue_healthy: { threshold: 0, severity: 'info' },
  feedback_queue_disabled: { threshold: 0, severity: 'info' },
});
const components = new Set(['api', 'staff_callback', 'service_queue', 'venue_settings', 'refund_decisions',
  'staff_profile', 'staff_feedback', 'floor_requests', 'runner_assignments', 'staff_assisted_order', 'stripe_webhook', 'feedback_scheduler', 'feedback_health', 'staff_directory', 'guest_checkout']);
const windowMs = 5 * 60_000;
const schema = 'restaurant.security.v1';

function knownEvent(kind, component) {
  return typeof kind === 'string' && Object.hasOwn(rules, kind) && components.has(component);
}

// A failure in telemetry must never admit a denied action, change an API response,
// repeat a payment, or expose raw exception data. The independent log collector is
// responsible for detecting missing streams and transporting alerts.
export function recordSecurityEvent(kind, component, {
  sink = line => console.warn(line), now = () => new Date(), id = randomUUID,
} = {}) {
  if (!knownEvent(kind, component)) return false;
  try {
    sink(JSON.stringify({ schema, eventId: id(), at: now().toISOString(), kind, component,
      severity: rules[kind].severity }));
    return true;
  } catch {
    return false;
  }
}

export function recordStaffRejection(status, component, options) {
  if (status === 401) return recordSecurityEvent('staff_auth_failed', component, options);
  if (status === 403) return recordSecurityEvent('staff_permission_denied', component, options);
  if (status === 429) return recordSecurityEvent('request_rate_limited', component, options);
  return false;
}

// Deterministic, stateless evaluator of normalized records from a durable log drain.
// A destination should upsert incidents by incidentId, including across evaluator
// restarts and overlap in fetched pages. Exclude raw infrastructure access logs.
export function evaluateSecurityEvents(records, { now = Date.now(), requireQueueHeartbeat = false } = {}) {
  const cutoff = now - 30 * 60_000;
  const groups = new Map();
  const seen = new Set();
  let latestHealth = null;
  for (const line of records) {
    let row;
    try { row = typeof line === 'string' ? JSON.parse(line) : line; } catch { continue; }
    if (row?.schema !== schema || !knownEvent(row.kind, row.component) ||
      row.severity !== rules[row.kind].severity ||
      typeof row.eventId !== 'string' || !/^[a-f0-9-]{36}$/i.test(row.eventId) ||
      typeof row.at !== 'string') continue;
    const at = Date.parse(row.at);
    if (!Number.isFinite(at) || at < cutoff || at > now || seen.has(row.eventId)) continue;
    seen.add(row.eventId);
    if (row.component === 'feedback_health' &&
      (row.kind === 'feedback_queue_healthy' || row.kind === 'feedback_queue_disabled' ||
        row.kind === 'feedback_queue_backlog' || row.kind === 'feedback_scheduler_failure') &&
      (!latestHealth || at > latestHealth.at)) latestHealth = { at, kind: row.kind };
    const rule = rules[row.kind];
    if (!rule.threshold) continue;
    const window = Math.floor(at / windowMs) * windowMs;
    // Aggregate across API components to detect a denial burst spread across routes.
    // Never group by or return caller-supplied identity or IP.
    const incidentId = `${row.kind}:${window}`;
    const entry = groups.get(incidentId) ?? { incidentId, kind: row.kind, severity: rule.severity,
      windowStart: new Date(window).toISOString(), threshold: rule.threshold, count: 0 };
    entry.count++;
    groups.set(incidentId, entry);
  }
  const incidents = [...groups.values()].filter(item => item.count >= item.threshold);
  const missingHeartbeat = requireQueueHeartbeat && (!latestHealth || now - latestHealth.at > 15 * 60_000);
  if (missingHeartbeat) {
    const window = Math.floor(now / (15 * 60_000)) * (15 * 60_000);
    incidents.push({ incidentId: `feedback_health_missing:${window}`, kind: 'feedback_health_missing',
      severity: 'critical', windowStart: new Date(window).toISOString(), threshold: 1, count: 1 });
  }
  const queueHealth = missingHeartbeat ? 'missing'
    : latestHealth?.kind === 'feedback_queue_healthy' ? 'healthy'
      : latestHealth?.kind === 'feedback_queue_disabled' ? 'disabled'
        : latestHealth ? 'unhealthy' : 'unknown';
  return { incidents, queueHealth };
}
