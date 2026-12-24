import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { actOnRefundDecision, readRefundDecisions } from '../src/server/refund-decisions.mjs';
import { readOrderLookup } from '../src/server/order-lookup.mjs';
import { applyServiceAction, readServiceQueue } from '../src/server/service-queue.mjs';
import { updateRunnerAssignment } from '../src/server/runner-assignments.mjs';
import { createHmac } from 'node:crypto';
import { handleStripeSandboxWebhook } from '../src/server/stripe-sandbox-webhook.mjs';
import { kitchenLines } from '../src/server/sandbox-kitchen-dispatch.mjs';
import { guestCheckoutSummary, linkStripeSession, prepareGuestCheckout, previewCheckoutConfig, recoverGuestCheckout, startGuestCheckout } from '../src/server/guest-checkout.mjs';

const config = { origin: 'https://preview.example', key: 'sk_test_Synthetic', dispatchVenue: 'shrestha-family-test' };
const now = new Date('2026-12-17T03:00:00Z');
const stations = [{ id: 'kitchen', type: 'kitchen' }, { id: 'bar', type: 'bar' }];
const note = 'Sauce on the side';
const draft = { revision: 1, totalCents: 3200, lines: [{ id: 'momo', quantity: 2, unitPriceCents: 1600, optionIds: ['large'], note }] };
const solo = { id: 'momo', name: 'Momo', categoryId: 'mains', priceCents: 1500, stationId: 'kitchen',
  choices: [{ id: 'size', name: 'Size', kind: 'required', options: [{ id: 'regular', name: 'Regular', priceCents: 0 }, { id: 'large', name: 'Large', priceCents: 100 }] }] };

test('sandbox dispatch only enables the designated venue and never Production', () => {
  const env = { VERCEL_ENV: 'preview', GUEST_CHECKOUT_TEST_ENABLED: 'true', STAFF_APP_URL: config.origin,
    STRIPE_CHECKOUT_TEST_KEY: config.key, SANDBOX_KITCHEN_DISPATCH_VENUE: config.dispatchVenue };
  assert.deepEqual(previewCheckoutConfig(env), config);
  assert.equal(previewCheckoutConfig({ ...env, VERCEL_ENV: 'production' }), null);
  assert.equal(previewCheckoutConfig({ ...env, SANDBOX_KITCHEN_DISPATCH_VENUE: 'another-venue' }).dispatchVenue, undefined);
});

test('prepared station snapshots preserve choices and reconcile fixed-deal allocations', () => {
  const drink = { id: 'tea', name: 'Tea', stationId: 'bar' };
  const deal = { id: 'deal', name: 'Momo and tea', dealComponents: [
    { itemId: 'momo', stationId: 'kitchen', quantity: 1, shareCents: 1300 },
    { itemId: 'tea', stationId: 'bar', quantity: 2, shareCents: 100 },
  ] };
  const priced = [{ quantity: 2, unitCents: 1600, choices: ['Size: Large'], name: 'Momo' }];
  const line = kitchenLines(draft, priced, [solo], stations)[0];
  assert.match(line.modifiers[0], /Large/);
  assert.equal(line.note, note);
  assert.equal(kitchenLines(draft, priced, [{ ...solo, stationId: 'missing' }], stations), null);
  const draftDeal = { totalCents: 4500, lines: [{ id: 'deal', quantity: 3, unitPriceCents: 1500 }] };
  const pricedDeal = [{ name: deal.name, quantity: 3, unitCents: 1500, choices: [] }];
  const components = kitchenLines(draftDeal, pricedDeal, [solo, drink, deal], stations)[0].components;
  assert.deepEqual(components.map(x => [x.name, x.stationId, x.quantity, x.shareCents]), [['Momo','kitchen',1,1300],['Tea','bar',2,100]]);
  assert.equal(kitchenLines(draftDeal, [{ ...pricedDeal[0], unitCents: 1400 }], [solo, drink, deal], stations), null);
  assert.equal(kitchenLines(draftDeal, pricedDeal, [solo, drink, deal], stations.slice(0, 1)), null);
  const wrongDeal = { ...deal, dealComponents: deal.dealComponents.map(x => ({ ...x, shareCents: 10 })) };
  assert.equal(kitchenLines(draftDeal, pricedDeal, [solo, drink, wrongDeal], stations), null);
});

for (const scenario of ['retired table', 'disabled dispatch', 'disabled on return', 'legacy orphan']) {
test(`verified payments dispatch once and create one Manager recovery decision for ${scenario}`,
  { skip: !process.env.STAFF_TEST_MONGO_URI }, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`rs_dispatch_test_${randomBytes(5).toString('hex')}`);
  const venueId = new ObjectId(), tableId = new ObjectId();
  const token = 'A'.repeat(43), key = 'a'.repeat(64), heldKey = 'b'.repeat(64);
  const pathFor = k => `/t/${token}/pay?attempt=${k}`;
  const stripeId = 'cs_test_SyntheticDispatch';
  const heldStripeId = 'cs_test_SyntheticHeld';
  const provider = (row, key, paid = true) => async () => Response.json({
    id: key === heldKey ? heldStripeId : stripeId, livemode: false, mode: 'payment', client_reference_id: row.reference, currency: 'aud',
    amount_total: draft.totalCents, success_url: `${config.origin}${pathFor(key)}&stripe=returned`,
    status: 'complete', payment_status: paid ? 'paid' : 'unpaid', payment_intent: key === heldKey ? 'pi_SyntheticHeld' : 'pi_SyntheticA',
  });
  const env = { VERCEL_ENV: 'preview', GUEST_CHECKOUT_TEST_ENABLED: 'true', STAFF_APP_URL: config.origin,
    STRIPE_CHECKOUT_TEST_KEY: config.key, SANDBOX_KITCHEN_DISPATCH_VENUE: config.dispatchVenue,
    STRIPE_SANDBOX_WEBHOOK_SIGNING_SECRET: 'whsec_TestSigningSecretOnly' };
  const hook = async (send, eventId, settings = env) => {
    const body = JSON.stringify({ id: eventId, type: 'checkout.session.completed', livemode: false,
      data: { object: { id: eventId === 'evt_held' ? heldStripeId : stripeId, object: 'checkout.session', livemode: false, payment_status: 'paid' } } });
    const stamp = Math.floor(now.getTime() / 1000);
    const sign = createHmac('sha256', env.STRIPE_SANDBOX_WEBHOOK_SIGNING_SECRET).update(`${stamp}.${body}`).digest('hex');
    const request = new Request(`${config.origin}/api/v1/webhooks/stripe`, { method: 'POST', body,
      headers: { 'Stripe-Signature': `t=${stamp},v1=${sign}` } });
    const result = await handleStripeSandboxWebhook(request, { database: async () => db, env: settings, send, now: now.getTime() });
    return [result.status, (await result.json()).kind];
  };
  try {
    await db.collection('venues').insertOne({ _id: venueId, active: true, name: 'Test bistro', publicId: config.dispatchVenue,
      timeZone: 'Australia/Sydney', floors: [{ id: 'floor', name: 'Upstairs' }], stations,
      serviceHours: [{ day: 3, opensAt: '00:00', closesAt: '23:59' }] });
    await db.collection('diningTables').insertOne({ _id: tableId, venueId, publicId: 'table', label: 'Table 12', floorId: 'floor',
      orderingTokenDigest: createHash('sha256').update(token).digest('hex') });
    await db.collection('menus').insertOne({ _id: venueId, venueId, revision: 1,
      categories: [{ id: 'mains', name: 'Mains', windows: [] }], items: [{ ...solo, stationId: 'not-configured' }] });
    const owner = randomBytes(32).toString('hex');
    const beforeEdit = { ...draft, lines: [{ ...draft.lines[0], note: 'Old note' }] };
    const earlier = new Date(+now - 16 * 60000);
    assert.equal((await prepareGuestCheckout(db, token, key, beforeEdit, earlier, owner)).kind, 'prepared');
    assert.equal((await prepareGuestCheckout(db, token, key, draft, now, owner)).kind, 'prepared');
    assert.equal((await startGuestCheckout(db, token, key, now, config)).failure.kind, 'routing_unavailable');
    await db.collection('menus').updateOne({ _id: venueId }, { $set: { 'items.0.stationId': 'kitchen' } });
    assert.equal((await prepareGuestCheckout(db, token, key, { ...draft,
      lines: [{ ...draft.lines[0], note: 'A changed note' }] }, now)).kind, 'mismatch');
    const { row } = await startGuestCheckout(db, token, key, now, config);
    assert.equal(row.lines[0].note, undefined);
    assert.equal(row.dispatchSnapshot.lines[0].components[0].stationId, 'kitchen');
    assert.equal(await linkStripeSession(db, row, stripeId), true);
    assert.equal((await recoverGuestCheckout(db, token, key, config, pathFor(key), provider(row, key, false))).kind, 'checking');
    assert.equal(await db.collection('orders').countDocuments(), 0);
    await db.collection('venues').updateOne({ _id: venueId }, { $set: { orderingPaused: true } });
    await db.collection('menus').updateOne({ _id: venueId }, { $set: { 'items.0.stationId': 'bar' } });
    const paid = provider(row, key);
    const altered = change => async () => Response.json({ ...await (await paid()).json(), ...change });
    assert.deepEqual(await hook(async () => new Response(null, { status: 503 }), 'evt_retry'), [503, 'retry']);
    assert.deepEqual(await hook(altered({ amount_total: 100 }), 'evt_amount'), [200, 'ignored']);
    assert.deepEqual(await hook(altered({ success_url: `${config.origin}${pathFor(heldKey)}&stripe=returned` }), 'evt_wrong_bill'), [200, 'ignored']);
    assert.deepEqual(await hook(altered({ currency: 'usd' }), 'evt_currency'), [200, 'ignored']);
    assert.deepEqual(await hook(provider(row, key, false), 'evt_not_paid'), [503, 'retry']);
    assert.equal(await db.collection('orders').countDocuments(), 0);
    // No browser has requested status with a paid provider result. The webhook
    // alone releases the order, even under a repeated event and a second delivery.
    assert.deepEqual(await Promise.all([hook(paid, 'evt_success'), hook(paid, 'evt_success'), hook(paid, 'evt_parallel')]),
      [[200, 'acknowledged'], [200, 'acknowledged'], [200, 'acknowledged']]);
    const [order] = await db.collection('orders').find().toArray();
    const [ticket] = await db.collection('tickets').find().toArray();
    assert.equal(await db.collection('orders').countDocuments(), 1);
    assert.equal(await db.collection('tickets').countDocuments(), 1);
    assert.equal(order.sandboxTest, true);
    assert.equal(order.reference, row.reference);
    assert.equal(order.totalCents, 3200);
    assert.equal(order.paymentState, 'paid');
    assert.equal(order.lines[0].note, note);
    assert.ok(order.paidAt instanceof Date);
    assert.equal(ticket.stationId, 'kitchen');
    assert.equal(ticket.stages.sent, 2);
    assert.equal(ticket.orderId.toHexString(), order._id.toHexString());
    const actors = {};
    let runnerMembership;
    for (const role of ['cook', 'manager', 'runner']) {
      const staffId = new ObjectId();
      await db.collection('staffIdentities').insertOne({ _id: staffId, identityIssuer: 'qa', identitySubject: role });
      const m = await db.collection('memberships').insertOne({ staffId, venueId, role, active: true, version: 1 });
      if (role === 'runner') runnerMembership = m.insertedId;
      actors[role] = { issuer: 'qa', subject: role };
    }
    const read = role => readServiceQueue(db, actors[role], config.dispatchVenue, new Date());
    const action = (role, kind, expectedVersion, quantity, extra = {}) => applyServiceAction(
      db, actors[role], config.dispatchVenue, { ticketId: ticket._id.toHexString(), actionId: randomUUID(),
        expectedVersion, kind, quantity, ...extra }, new Date());
    const cook = (await read('cook')).rows[0];
    assert.equal(cook.reference, order.reference);
    assert.equal(cook.quantities.sent, 2);
    assert.equal(cook.destination.label, 'Table 12');
    assert.equal(cook.note, note);
    assert.match(cook.modifiers[0], /Large/);
    assert.equal((await action('cook', 'acknowledge', 0, 0)).version, 1);
    assert.equal((await action('cook', 'start', 1, 2)).version, 2);
    assert.equal((await action('cook', 'ready', 2, 1)).version, 3);
    await updateRunnerAssignment(db, actors.manager, config.dispatchVenue, 'table',
      { runnerId: runnerMembership.toHexString(), runnerVersion: 1 }, 0);
    const runner = (await read('runner')).rows[0];
    assert.equal(runner.assignment, 'mine');
    assert.equal(runner.note, '');
    assert.deepEqual(runner.modifiers, []);
    assert.equal(runner.quantities.ready, 1);
    assert.equal((await action('runner', 'serve', 3, 1, { tableId: 'table', assignmentVersion: 1 })).version, 4);
    assert.equal((await read('manager')).rows[0].quantities.served, 1);

    // An already-confirmed reload stays paid without another provider call.
    assert.deepEqual(await recoverGuestCheckout(db, token, key, config, pathFor(key), async () => assert.fail()), { kind: 'paid', dispatch: 'sent' });

    await db.collection('venues').updateOne({ _id: venueId }, { $set: { orderingPaused: false } });
    const device = randomBytes(32).toString('hex');
    assert.equal((await prepareGuestCheckout(db, token, heldKey, draft, now, device)).kind, 'prepared');
    const { row: held } = await startGuestCheckout(db, token, heldKey, now, config);
    assert.equal(await linkStripeSession(db, held, heldStripeId), true);
    // Switch off dispatch between reservation and settlement, with the original table still active.
    const disabled = { ...env, SANDBOX_KITCHEN_DISPATCH_VENUE: '' };
    if (scenario === 'legacy orphan') {
      await db.collection('guestCheckoutTests').updateOne({ _id: held._id },
        { $set: { paidConfirmedAt: now, dispatchState: 'held' } });
      assert.deepEqual(await Promise.all([hook(provider(held, heldKey), 'evt_held'), hook(provider(held, heldKey), 'evt_held')]),
        [[200, 'acknowledged'], [200, 'acknowledged']]);
      assert.deepEqual((await db.collection('orders').findOne({ _id: held.dispatchSnapshot.orderId })).paidAt, now);
    } else if (scenario === 'disabled dispatch') {
      assert.deepEqual(await hook(provider(held, heldKey), 'evt_held', disabled), [200, 'acknowledged']);
    } else if (scenario === 'disabled on return') {
      assert.deepEqual(await recoverGuestCheckout(db, token, heldKey, { ...config, dispatchVenue: undefined },
        pathFor(heldKey), provider(held, heldKey)), { kind: 'paid', dispatch: 'held' });
    } else {
      await db.collection('diningTables').updateOne({ _id: tableId }, { $set: { active: false } });
    }
    assert.deepEqual(await Promise.all([
      hook(provider(held, heldKey), 'evt_held'),
      recoverGuestCheckout(db, token, heldKey, config, pathFor(heldKey), provider(held, heldKey)),
    ]), [[200, 'acknowledged'], { kind: 'paid', dispatch: 'held' }]);
    assert.deepEqual(await hook(provider(held, heldKey), 'evt_held'), [200, 'acknowledged']);
    assert.equal(await db.collection('orders').countDocuments(), 2);
    assert.equal(await db.collection('tickets').countDocuments(), 1);
    assert.equal(await db.collection('tickets').countDocuments({ orderId: held.dispatchSnapshot.orderId }), 0);
    assert.equal(await db.collection('refundDecisions').countDocuments(), 1);
    assert.equal(await db.collection('refunds').countDocuments(), 0);
    const params = new URLSearchParams({ reference: held.reference });
    const refundParams = new URLSearchParams();
    const lookup = await readOrderLookup(db, actors.manager, config.dispatchVenue, params, now);
    const decisionId = lookup.rows[0].heldRefundDecisionId;
    assert.match(decisionId, /^[a-f0-9]{64}$/);
    assert.equal(lookup.rows[0].state, 'paid');
    assert.doesNotMatch(JSON.stringify(lookup), /pi_SyntheticHeld|cs_test_SyntheticHeld/);
    const saved = await db.collection('paymentAttempts').findOne({ orderId: held.dispatchSnapshot.orderId });
    assert.equal(saved.amountCents, 3200);
    assert.equal(saved.paymentIntentId, 'pi_SyntheticHeld');
    for (const role of ['cook', 'runner']) {
      await assert.rejects(readOrderLookup(db, actors[role], config.dispatchVenue, params, now), { status: 403 });
      await assert.rejects(readRefundDecisions(db, actors[role], config.dispatchVenue, refundParams), { status: 403 });
    }
    const refundEnv = { ...env, STRIPE_CHECKOUT_TEST_KEY: ['sk', 'test', randomBytes(16).toString('hex')].join('_'), STRIPE_SANDBOX_REFUNDS_ENABLED: 'true' };
    const priorEnv = Object.fromEntries(Object.keys(refundEnv).map(name => [name, process.env[name]]));
    Object.assign(process.env, refundEnv);
    try {
      const review = await readRefundDecisions(db, actors.manager, config.dispatchVenue, refundParams, config.origin);
      assert.equal(review.detail.id, decisionId);
      assert.equal(review.detail.routingHeld, true);
      assert.equal(review.detail.maximumCents, 3200);
      await assert.rejects(actOnRefundDecision(db, actors.manager, config.dispatchVenue, decisionId, randomUUID(),
        { action: 'confirm', version: 0, amountCents: 1600 }, config.origin, now, async () => assert.fail('no provider call')), { status: 422 });
      const key = randomUUID();
      const send = async (url, init) => {
        if (url.endsWith('/payment_intents/pi_SyntheticHeld')) return Response.json({
          id: 'pi_SyntheticHeld', livemode: false, currency: 'aud', status: 'succeeded', amount_received: 3200,
        });
        assert.ok(url.endsWith('/refunds'));
        assert.equal(init.method, 'POST');
        return Response.json({ object: 'refund', id: 're_SyntheticHeld', livemode: false,
          payment_intent: 'pi_SyntheticHeld', currency: 'aud', amount: 3200, status: 'succeeded',
          metadata: { refund_operation: init.body.get('metadata[refund_operation]') } });
      };
      const approval = { action: 'confirm', version: 0, amountCents: 3200 };
      const result = await actOnRefundDecision(db, actors.manager, config.dispatchVenue, decisionId, key, approval, config.origin, now, send);
      assert.equal(result.state, 'completed');
      await actOnRefundDecision(db, actors.manager, config.dispatchVenue, decisionId, key, approval, config.origin, now,
        async () => assert.fail('a completed approval cannot call the provider again'));
      assert.equal(await db.collection('refunds').countDocuments(), 1);
      const refreshed = await guestCheckoutSummary(db, token, heldKey, now, device);
      assert.deepEqual(refreshed.refunds, { pendingCents: 0, refundedCents: 3200, needsFollowUp: false });
      assert.equal((await guestCheckoutSummary(db, token, heldKey, now, key)).refunds, undefined);
      assert.equal((await db.collection('paymentAttempts').findOne({ _id: saved._id })).refundedCents, 3200);
      assert.equal(await db.collection('tickets').countDocuments({ orderId: held.dispatchSnapshot.orderId }), 0);
    } finally {
      for (const [name, value] of Object.entries(priorEnv)) {
        if (value === undefined) delete process.env[name]; else process.env[name] = value;
      }
    }
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
}
