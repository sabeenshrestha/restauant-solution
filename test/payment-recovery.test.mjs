import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { assistedCheckoutChannel, cancelAssistedSandboxBill, guestCheckoutSummary, linkStripeSession, prepareGuestCheckout,
  reconcileSandboxCheckoutCompletion, recoverGuestCheckout, retryGuestCheckout, startGuestCheckout,
  stripeTestCheckout, submitAssistedSandboxBill } from '../src/server/guest-checkout.mjs';
import { readRefundDecisions } from '../src/server/refund-decisions.mjs';
import { readOrderLookup } from '../src/server/order-lookup.mjs';
import { readSandboxReceipt } from '../src/server/guest-sandbox-receipt.mjs';

const now = new Date('2026-12-17T03:00:00Z');
const retryAt = new Date(now.getTime() + 60 * 60_000);
const config = { origin: 'https://preview.example', key: 'sk_test_Synthetic', dispatchVenue: 'shrestha-family-test' };
const token = 'a'.repeat(43);
const device = 'a1'.repeat(32);
const zone = 'Australia/Sydney';
const stripeUrl = 'https://checkout.stripe.com/c/pay/qa';
const identity = { issuer: 'test', subject: 'manager' };

for (const [channel, legacy] of [[token, ''], [assistedCheckoutChannel, ''], [token, 'open'], [token, 'paid']]) test(
  legacy ? `CR-32: legacy ${legacy} replacement without routing settles once into Manager review` :
  `S14 ${channel === token ? 'table QR' : 'assisted'} retry keeps the original bill, atomically reserves one replacement, and dispatches once`,
  { skip: !process.env.STAFF_TEST_MONGO_URI }, async () => {
    const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
    const db = client.db(`rs_pay_recovery_${randomBytes(6).toString('hex')}`);
    const venueId = new ObjectId(), tableId = new ObjectId(), staffId = new ObjectId(), key = 'b'.repeat(64);
    const path = `/t/${channel}/pay?attempt=${key}`;
    const cart = { revision: 1, totalCents: 1700, lines: [
      { id: 'momo', quantity: 1, unitPriceCents: 900 }, { id: 'samosa', quantity: 1, unitPriceCents: 800 },
    ] };
    const oldSession = 'cs_test_OriginalSandboxBill', nextSession = 'cs_test_ReplacementSandboxBill';
    const rows = db.collection('guestCheckoutTests');
    try {
      await db.collection('venues').insertOne({ _id: venueId, publicId: config.dispatchVenue, name: 'Test venue',
        timeZone: zone, floors: [{ id: 'up', name: 'Upstairs' }], stations: [{ id: 'kitchen', name: 'Kitchen', type: 'kitchen' }],
        serviceHours: [{ day: 3, opensAt: '00:00', closesAt: '23:59' }] });
      await db.collection('diningTables').insertOne({ _id: tableId, venueId, publicId: 'table', floorId: 'up', label: 'Table 12',
        orderingTokenDigest: createHash('sha256').update(token).digest('hex') });
      await db.collection('staffIdentities').insertOne({ _id: staffId, identityIssuer: identity.issuer, identitySubject: identity.subject });
      await db.collection('memberships').insertOne({ staffId, venueId, role: 'manager', active: true });
      await db.collection('menus').insertOne({ _id: venueId, venueId, revision: 1, categories: [{ id: 'mains', name: 'Mains', windows: [] }],
        items: cart.lines.map(line => ({ id: line.id, name: line.id, priceCents: line.unitPriceCents, stationId: 'kitchen', categoryId: 'mains' })) });
      const preparation = channel === token
        ? await prepareGuestCheckout(db, token, key, cart, now, device)
        : await submitAssistedSandboxBill(db, identity, config.dispatchVenue, 'table', key, cart, now);
      assert.equal(preparation.kind, 'prepared');

      const disabled = { ...config, dispatchVenue: undefined };
      if (channel === token) {
        assert.equal((await startGuestCheckout(db, channel, key, now, disabled)).failure?.kind, 'routing_unavailable');
      }
      const { row } = await startGuestCheckout(db, channel, key, now, config);
      const checkout = { id: oldSession, livemode: false, mode: 'payment', status: 'expired',
        payment_status: 'unpaid', payment_intent: 'pi_Original', client_reference_id: row.reference,
        currency: 'aud', amount_total: 1700, success_url: `${config.origin}${path}&stripe=returned` };
      const intent = { id: 'pi_Original', status: 'canceled', livemode: false, amount_received: 0 };
      const provider = (variation = {}, intentVariation = {}) => async (url, options) => {
        assert.notEqual(options.method, 'POST');
        if (url.endsWith('/pi_Original')) return Response.json({ ...intent, ...intentVariation });
        if (new URL(url).pathname.endsWith('/sessions')) return Response.json({ data: [{ ...checkout, ...variation }], has_more: false });
        assert.ok(url.endsWith(oldSession), url);
        return Response.json({ ...checkout, ...variation });
      };
      const recover = send => recoverGuestCheckout(db, channel, key, config, path, send, retryAt);
      const retry = (send, quote, version = 0) => retryGuestCheckout(db, channel, key, config, path, version, quote, send, retryAt);
      const unavailable = async () => new Response('', { status: 503 });
      // An unlinked or uncertain attempt keeps the slot even beyond the original replay window.
      assert.equal((await retry(unavailable)).status.kind, 'checking');
      assert.equal((await rows.findOne({ _id: row._id })).checkoutGeneration, undefined);
      assert.equal(await linkStripeSession(db, row, oldSession), true);
      assert.equal((await retry(provider({ status: 'open', url: stripeUrl }))).status.kind, 'open');
      for (const send of [
        unavailable, provider({}, { status: 'processing' }), provider({}, { status: 'succeeded' }),
        provider({}, { amount_received: 1 }), provider({}, { livemode: true }), provider({ payment_status: 'paid' }),
        provider({ amount_total: 1800 }), provider({ id: 'cs_test_WrongSandboxBill' }),
      ]) assert.deepEqual(await retry(send), { status: { kind: 'checking' } });
      assert.deepEqual(await recover(provider()), { kind: 'retryable', checkoutGeneration: 0 });
      assert.equal((await rows.findOne({ _id: row._id })).stripeSessionId, oldSession);
      if (channel === assistedCheckoutChannel) {
        assert.equal((await cancelAssistedSandboxBill(db, identity, config.dispatchVenue, key, now)).kind, 'not_cancellable');
      }

      const blockedRetry = async (settings, quote) => {
        const before = await rows.findOne({ _id: row._id });
        const result = await retryGuestCheckout(db, channel, key, settings, path, 0, quote, provider(), retryAt);
        assert.deepEqual(result.status, { kind: 'retry_blocked', reason: 'routing_unavailable' });
        assert.equal(result.row, undefined);
        assert.deepEqual(await rows.findOne({ _id: row._id }), before);
      };
      await blockedRetry(disabled);
      await blockedRetry({ ...config, dispatchVenue: 'another-venue' });
      await db.collection('venues').updateOne({ _id: venueId }, { $set: { orderingPaused: true } });
      assert.deepEqual(await retry(provider()), { status: { kind: 'retry_blocked', reason: 'ordering_unavailable' } });
      await db.collection('venues').updateOne({ _id: venueId }, { $set: { orderingPaused: false } });
      await db.collection('menus').updateOne({ _id: venueId }, { $set: { revision: 2, 'items.0.priceCents': 1000, 'items.1.soldOut': true } });
      const proposal = (await retry(provider())).status;
      assert.deepEqual([proposal.kind, proposal.previousTotalCents, proposal.totalCents], ['retry_review', 1700, 1000]);
      assert.deepEqual(proposal.lines.map(line => line.name), ['momo']);
      assert.equal((await rows.findOne({ _id: row._id })).stripeSessionId, oldSession);
      await db.collection('menus').updateOne({ _id: venueId }, { $set: { revision: 3, 'items.0.priceCents': 1100 } });
      const fresh = (await retry(provider(), proposal.quote)).status;
      assert.notEqual(fresh.quote, proposal.quote);
      assert.equal(fresh.totalCents, 1100);
      await blockedRetry(disabled, fresh.quote);
      const racers = await Promise.all([retry(provider(), fresh.quote), retry(provider(), fresh.quote)]);
      assert.equal(racers.filter(result => result.row).length, 1);
      const winner = racers.find(result => result.row).row;
      assert.equal(winner.reference, row.reference);
      assert.equal(String(winner.dispatchSnapshot.orderId), String(row.dispatchSnapshot.orderId));
      assert.equal(winner.checkoutGeneration, 1);
      assert.equal(await linkStripeSession(db, row, oldSession), false);
      assert.equal((await rows.findOne({ _id: row._id })).retiredCheckouts.length, 1);
      assert.equal((await rows.findOne({ _id: row._id })).stripeSessionId, undefined);
      assert.equal((await retry(unavailable, fresh.quote, 0)).status.kind, 'checking');

      const next = { ...checkout, id: nextSession, status: 'open', amount_total: 1100,
        url: stripeUrl, metadata: { checkout_generation: '1' }, payment_intent: null };
      const requests = [];
      const create = async (_url, request) => {
        requests.push(request.headers['Idempotency-Key']);
        assert.equal(request.body.get('metadata[checkout_generation]'), '1');
        assert.equal(request.body.get('client_reference_id'), row.reference);
        assert.equal(request.body.get('line_items[0][price_data][unit_amount]'), '1100');
        assert.equal(request.body.get('line_items[1][quantity]'), null);
        return Response.json(next);
      };
      assert.deepEqual(await stripeTestCheckout(config, winner, path, create), { id: nextSession, url: stripeUrl });
      assert.deepEqual(await stripeTestCheckout(config, winner, path, create), { id: nextSession, url: stripeUrl });
      assert.deepEqual(requests, [`s13-test-${row._id}-retry-1`, `s13-test-${row._id}-retry-1`]);
      if (legacy) {
        await rows.updateOne({ _id: row._id }, { $unset: { dispatchSnapshot: '' } });
        const attempt = await startGuestCheckout(db, channel, key, retryAt, config);
        assert.equal(attempt.row, undefined, 'never create a Stripe session without routing');
      }
      assert.equal(await linkStripeSession(db, winner, nextSession), true);
      const getNext = async () => Response.json(next);
      assert.equal((await retry(getNext, fresh.quote, 0)).status.kind, legacy ? 'checking' : 'open');

      const paid = { ...next, status: 'complete', payment_status: 'paid', payment_intent: 'pi_Winner' };
      assert.equal(await reconcileSandboxCheckoutCompletion(db, config, oldSession, async () => Response.json({
        ...checkout, status: 'complete', payment_status: 'paid',
      })), 'ignored');
      const paidResponse = async () => Response.json(paid);
      if (legacy) {
        const hook = send => reconcileSandboxCheckoutCompletion(db, disabled, nextSession, send);
        assert.equal(await hook(async () => Response.json({ ...paid, amount_total: 100 })), 'ignored');
        assert.equal(await db.collection('orders').countDocuments(), 0);
        if (legacy === 'paid') {
          await rows.updateOne({ _id: row._id }, { $set: { paidConfirmedAt: now } });
          assert.deepEqual(await recover(paidResponse), { kind: 'paid', dispatch: 'held' });
        }
        assert.deepEqual(await Promise.all([hook(paidResponse), hook(paidResponse), recover(paidResponse)]),
          ['acknowledged', 'acknowledged', { kind: 'paid', dispatch: 'held' }]);
        assert.equal(await db.collection('tickets').countDocuments(), 0);
        for (const name of ['orders', 'paymentAttempts', 'refundDecisions']) assert.equal(await db.collection(name).countDocuments(), 1);
        const order = await db.collection('orders').findOne({ reference: row.reference });
        if (legacy === 'paid') assert.deepEqual(order.paidAt, now);
        const lookup = await readOrderLookup(db, identity, config.dispatchVenue, new URLSearchParams({ reference: row.reference }), retryAt);
        assert.equal(lookup.rows[0].heldRefundDecisionId, order.dispatchHold.refundDecisionId);
        const review = await readRefundDecisions(db, identity, config.dispatchVenue, new URLSearchParams({ selected: order.dispatchHold.refundDecisionId }));
        assert.equal(review.detail.suggestedCents, 1100);
        assert.equal(review.detail.routingHeld, true);
        assert.equal((await recover(async () => assert.fail())).dispatch, 'held');
        return;
      }
      assert.deepEqual(await Promise.all([
        recover(paidResponse), reconcileSandboxCheckoutCompletion(db, config, nextSession, paidResponse),
      ]), [{ kind: 'paid', dispatch: 'sent' }, 'acknowledged']);
      assert.equal((await retry(unavailable, undefined, 1)).status.kind, 'paid');
      const summary = await guestCheckoutSummary(db, channel, key, retryAt, device);
      assert.equal(summary.reference, row.reference);
      assert.equal(summary.totalCents, 1100);
      assert.equal(await db.collection('orders').countDocuments({ reference: row.reference }), 1);
      assert.equal(await db.collection('tickets').countDocuments({ orderId: winner.dispatchSnapshot.orderId }), 1);
      if (channel === token) {
        assert.equal((await readSandboxReceipt(db, token, key, device)).totalCents, 1100);
        assert.equal(await readSandboxReceipt(db, token, key, 'b2'.repeat(32)), null);
      }
    } finally { await db.dropDatabase(); await client.close(); }
  });
