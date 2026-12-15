import { access, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function optionalModule(root, path) {
  const file = join(root, path);
  try { await access(file); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  return import(pathToFileURL(file).href);
}

export async function seedPreview({ client, ObjectId, database, mongoPort, replicaSet, issuer, app, artifacts, qrOrigin }) {
  const admin = client.db('admin');
  await admin.command({ replSetInitiate: { _id: replicaSet,
    members: [{ _id: 0, host: `127.0.0.1:${mongoPort}` }] } });
  for (let i = 0; ; i++) {
    if ((await admin.command({ hello: 1 })).isWritablePrimary) break;
    if (i >= 49) throw new Error('The disposable replica set did not become ready.');
    await new Promise(resolve => setTimeout(resolve, 200));
  }

  const db = client.db(database);
  const venue = new ObjectId(), other = new ObjectId(), feedbackTable = new ObjectId();
  const floors = [{ id: 'upstairs', name: 'Upstairs' }, { id: 'ground', name: 'Ground floor' }];
  await db.collection('venues').insertMany([
    { _id: venue, publicId: 'qa-bistro', name: 'QA Bistro (synthetic)', timeZone: 'Australia/Sydney',
      floors, serviceHours: Array.from({ length: 7 }, (_, day) => ({ day, opensAt: '00:00', closesAt: '23:59' })),
      stations: [{ id: 'kitchen', name: 'Kitchen', type: 'kitchen' }, { id: 'bar', name: 'Bar', type: 'bar' }],
      feedbackRecipient: 'qa-no-mail@example.invalid', settingsVersion: 0 },
    { _id: other, publicId: 'qa-other', name: 'Separate QA Venue (synthetic)', floors, timeZone: 'Australia/Sydney' },
  ]);
  await db.collection('diningTables').insertMany([
    { _id: feedbackTable, venueId: venue, publicId: 'table-12', floorId: 'upstairs', label: 'Table 12', version: 1, active: true },
    { venueId: venue, publicId: 'table-13', floorId: 'ground', label: 'Table 13', version: 1, active: true },
    { venueId: other, publicId: 'other-t1', floorId: 'ground', label: 'Other Table', version: 1, active: true },
  ]);
  const roles = { super_admin: 'QA Super Admin', manager: 'QA Manager', cook: 'QA Cook', runner: 'QA Runner', outside: 'QA Other Venue Manager' };
  for (const [subject, displayName] of Object.entries(roles)) {
    const { insertedId: staffId } = await db.collection('staffIdentities').insertOne({ identityIssuer: issuer, identitySubject: subject, displayName });
    await db.collection('memberships').insertOne({ staffId, venueId: subject === 'outside' ? other : venue,
      role: subject === 'outside' ? 'manager' : subject, active: true, version: 1 });
  }
  const actor = { issuer, subject: 'super_admin' };
  const links = {};
  async function save(name, result) {
    const { url, image } = result;
    const parsed = new URL(url);
    if (parsed.origin !== qrOrigin || !/^\/(?:feedback|t)\/[A-Za-z0-9_-]{43}$/.test(parsed.pathname)) {
      throw new Error('Unexpected guest QR destination.');
    }
    if (!/^data:image\/png;base64,/.test(image)) throw new Error('Missing preview QR PNG.');
    await writeFile(join(artifacts, `${name}.png`), Buffer.from(image.split(',')[1], 'base64'));
    links[name] = { url, path: parsed.pathname, file: `${name}.png` };
  }

  for (const [path, method] of [
    ['scripts/feedback-index.mjs', 'ensureFeedbackIndexes'],
    ['scripts/table-qr-index.mjs', 'ensureTableQrIndex'],
    ['scripts/venue-audit-index.mjs', 'ensureVenueAuditIndex'],
  ]) {
    const migration = await optionalModule(app, path);
    if (migration) await migration[method](db);
  }
  const feedback = await optionalModule(app, 'src/server/feedback.mjs');
  if (feedback?.issueFeedbackQr) await save('feedback-qr', await feedback.issueFeedbackQr(db, actor, 'qa-bistro', 0, qrOrigin));
  const ordering = await optionalModule(app, 'src/server/table-qr.mjs');
  if (ordering?.issueTableQr) await save('table-12-qr', await ordering.issueTableQr(db, actor, 'qa-bistro', 'table-12', 0, qrOrigin));
  const menu = await optionalModule(app, 'src/server/menu.mjs');
  if (menu?.publishMenu) {
    await menu.publishMenu(db, actor, 'qa-bistro', {
      categories: [{ id: 'mains', name: 'Mains', windows: [] }],
      items: [{ id: 'qa-momo', categoryId: 'mains', name: 'Vegetable momo', description: 'Synthetic menu item',
        priceCents: 1800, dietary: ['Vegetarian'], allergens: ['Wheat'] }],
    }, 0);
  }
  const serviceQueue = await optionalModule(app, 'src/server/service-queue.mjs');
  if (serviceQueue?.readServiceQueue) {
    const paidAt = new Date(Date.now() - 150000);
    const { insertedId: orderId } = await db.collection('orders').insertOne({
      venueId: venue, publicId: 'synthetic-order-12', reference: 'QA-ORDER-12', tableId: feedbackTable,
      paymentState: 'paid', paidAt, lines: [{ id: 'qa-line', name: 'Vegetable momo', note: 'Synthetic: go easy on chilli',
        components: [{ id: 'momo', name: 'Vegetable momo' }] }],
    });
    await db.collection('tickets').insertOne({
      venueId: venue, orderId, stationId: 'kitchen', lineId: 'qa-line', componentId: 'momo',
      version: 0, purchasedQty: 3, stages: { sent: 3 },
    });
  }
  return { roles, links, menuSeeded: Boolean(menu?.publishMenu) };
}
