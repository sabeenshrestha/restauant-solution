import assert from 'node:assert/strict';
import test from 'node:test';
import { isWebhookOnlySandboxReturn } from '../src/server/sandbox-webhook-qa.mjs';

const config = { dispatchVenue: 'shrestha-family-test' };
const env = { VERCEL_ENV: 'preview', SANDBOX_WEBHOOK_QA_ORDER: 'ORD-1234ABCD' };
const summary = { reference: 'ORD-1234ABCD', table: { venueId: config.dispatchVenue }, state: 'started' };
const matches = (overrides = {}) => isWebhookOnlySandboxReturn(
  Object.hasOwn(overrides, 'config') ? overrides.config : config,
  overrides.channel ?? 'staff-assisted', overrides.stripe ?? 'returned',
  overrides.summary ?? summary, overrides.env ?? env);

test('the exact Sandbox order gets an inert success page even after webhook settlement', () => {
  assert.equal(matches(), true);
  assert.equal(matches({ summary: { ...summary, state: 'uncertain' } }), true);
  assert.equal(matches({ summary: { ...summary, state: 'paid' } }), true);
});

test('the QA flag cannot intercept ordinary payments or non-Preview deployments', () => {
  for (const overrides of [
    { config: null }, { config: {} }, { config: { dispatchVenue: 'other' } },
    { channel: 'table-token' }, { stripe: 'cancelled' }, { stripe: ['returned'] },
    { summary: { ...summary, state: 'ready' } }, { summary: { ...summary, state: 'expired' } },
    { summary: { ...summary, reference: 'ORD-9999ABCD' } },
    { summary: { ...summary, table: { venueId: 'other' } } },
    { env: { ...env, VERCEL_ENV: 'production' } },
    { env: { ...env, VERCEL_ENV: 'development' } },
    { env: { ...env, VERCEL_ENV: undefined } },
    { env: { ...env, SANDBOX_WEBHOOK_QA_ORDER: undefined } },
    { env: { ...env, SANDBOX_WEBHOOK_QA_ORDER: '*' } },
  ]) assert.equal(matches(overrides), false);
});
