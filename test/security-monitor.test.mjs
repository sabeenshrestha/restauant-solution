import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { recordSecurityEvent, recordStaffRejection, evaluateSecurityEvents } from '../src/server/security-monitor.mjs';

const time = Date.parse('2026-01-01T12:00:00.000Z');

function evidence() {
  const records = [];
  const log = (kind, source, at = time) => {
    assert.equal(recordSecurityEvent(kind, source, { sink: line => records.push(line), now: () => new Date(at) }), true);
  };
  return { records, log };
}

test('security records accept only fixed labels; never include untrusted request contents or exception details', () => {
  const lines = [];
  const options = { sink: line => lines.push(line), now: () => new Date(time) };
  assert.equal(recordSecurityEvent('staff_auth_failed', 'staff_callback', options), true);
  assert.equal(recordSecurityEvent('staff_auth_failed', 'person@example.test', options), false);
  assert.equal(recordSecurityEvent('untrusted\nmessage', 'staff_callback', options), false);
  assert.equal(recordSecurityEvent('constructor', 'staff_callback', options), false);
  const row = JSON.parse(lines[0]);
  assert.deepEqual(Object.keys(row).sort(), ['schema', 'eventId', 'at', 'kind', 'component', 'severity'].sort());
  assert.equal(row.at, '2026-01-01T12:00:00.000Z');
  assert.equal(row.severity, 'warning');
  assert.equal(lines.length, 1);
});

test('sink outage does not throw or change the application security decision', () => {
  const options = { sink: () => { throw new Error('private error payload'); } };
  assert.equal(recordSecurityEvent('payment_dispatch_uncertain', 'stripe_webhook', options), false);
  assert.equal(recordStaffRejection(403, 'service_queue', options), false);
  assert.equal(recordStaffRejection(409, 'service_queue', options), false);
  assert.equal(recordStaffRejection(200, 'service_queue', options), false);
  const { records } = evidence();
  const capture = { sink: line => records.push(line) };
  for (const status of [401, 403, 429]) assert.equal(recordStaffRejection(status, 'refund_decisions', capture), true);
  assert.deepEqual(records.map(line => JSON.parse(line).kind),
    ['staff_auth_failed', 'staff_permission_denied', 'request_rate_limited']);
});

test('burst alert groups across components, deduplicates repeated delivery and has restart-stable incident ID', () => {
  const { records, log } = evidence();
  for (let i = 0; i < 4; i++) log('staff_permission_denied', 'service_queue');
  assert.deepEqual(evaluateSecurityEvents(records, { now: time }).incidents, []);
  log('staff_permission_denied', 'refund_decisions');
  const input = [...records, ...records, 'not-json', { schema: 'untrusted' }];
  const first = evaluateSecurityEvents(input, { now: time });
  assert.equal(first.incidents.length, 1);
  assert.equal(first.incidents[0].count, 5);
  assert.equal(first.incidents[0].severity, 'warning');
  assert.deepEqual(evaluateSecurityEvents([...input].reverse(), { now: time }), first);
  assert.equal(evaluateSecurityEvents(records, { now: time + 31 * 60_000 }).incidents.length, 0);
});

test('a single uncertain payment or stalled queue triggers critical incident, healthy poll does not erase it', () => {
  const { records, log } = evidence();
  log('payment_dispatch_uncertain', 'stripe_webhook');
  log('feedback_queue_backlog', 'feedback_health');
  log('feedback_queue_healthy', 'feedback_health', time + 1000);
  const result = evaluateSecurityEvents(records, { now: time + 2000, requireQueueHeartbeat: true });
  assert.equal(result.queueHealth, 'healthy');
  assert.deepEqual(result.incidents.map(x => x.severity), ['critical', 'critical']);
  log('feedback_scheduler_failure', 'feedback_health', time + 3000);
  assert.equal(evaluateSecurityEvents(records, { now: time + 4000 }).queueHealth, 'unhealthy');
});

test('heartbeat absence is not reported healthy, disabled is explicit, and old/future or forged records do not count', () => {
  const { records, log } = evidence();
  assert.equal(evaluateSecurityEvents([], { now: time }).queueHealth, 'unknown');
  const missing = evaluateSecurityEvents([], { now: time, requireQueueHeartbeat: true });
  assert.equal(missing.queueHealth, 'missing');
  assert.equal(missing.incidents[0].kind, 'feedback_health_missing');
  log('feedback_queue_disabled', 'feedback_health');
  assert.equal(evaluateSecurityEvents(records, { now: time, requireQueueHeartbeat: true }).queueHealth, 'disabled');
  assert.equal(evaluateSecurityEvents(records, { now: time + 16 * 60_000, requireQueueHeartbeat: true }).queueHealth, 'missing');
  log('payment_dispatch_uncertain', 'stripe_webhook', time + 1000);
  const fake = { ...JSON.parse(records.at(-1)), eventId: randomUUID(), at: 'invalid' };
  assert.equal(evaluateSecurityEvents([...records, fake, { ...fake, at: new Date(time).toISOString(), eventId: 'invalid' }], { now: time }).incidents.length, 0);
});

test('successful staff authentication logs only verified-factor classification and never triggers alerts', () => {
  const { records, log } = evidence();
  log('staff_auth_succeeded', 'staff_callback');
  log('staff_auth_mfa_succeeded', 'staff_callback');
  assert.deepEqual(records.map(line => JSON.parse(line).severity), ['info', 'info']);
  for (const line of records) assert.deepEqual(Object.keys(JSON.parse(line)).sort(), ['schema', 'eventId', 'at', 'kind', 'component', 'severity'].sort());
  assert.deepEqual(evaluateSecurityEvents(records, { now: time }).incidents, []);
});

test('new scoped API rejections aggregate without recording private data or changing ordinary conflict responses', () => {
  const { records } = evidence();
  const options = { sink: line => records.push(line), now: () => new Date(time) };
  for (const component of ['staff_directory', 'staff_feedback', 'floor_requests', 'runner_assignments', 'staff_assisted_order']) {
    assert.equal(recordStaffRejection(403, component, options), true);
    assert.equal(recordStaffRejection(409, component, options), false);
  }
  const result = evaluateSecurityEvents(records, { now: time });
  assert.equal(result.incidents.length, 1);
  assert.equal(result.incidents[0].count, 5);
  assert.equal(result.incidents[0].kind, 'staff_permission_denied');
});
