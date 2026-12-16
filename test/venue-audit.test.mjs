import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { ensureVenueAuditIndex } from '../scripts/venue-audit-index.mjs';
import { auditChanges, readVenueAudit } from '../src/server/venue-audit.mjs';
import { saveVenueSettings } from '../src/server/venue-settings.mjs';

test('audit changes describe settings and roles without copying arbitrary records or secrets', () => {
  const settings = auditChanges('venue-settings-updated', {
    before: { name: 'Bistro', timeZone: 'UTC', floors: [{ id:'f1', name:'Main', hidden:'never show' }],
      feedbackRecipient: 'old@example.test', token: 'venue-secret' },
    after: { name: 'Bistro', timeZone: 'Australia/Sydney', floors: [{ id:'f1', name:'Level 1' }],
      feedbackRecipient: 'new@example.test', token: 'venue-secret' },
    feedbackRecipientChanged: true,
  });
  assert.deepEqual(settings, [
    { label:'Time zone', before:'UTC', after:'Australia/Sydney' },
    { label:'Floors', before:'1 configured', after:'1 configured (1 edited)' },
    { label:'Feedback recipient', after:'Changed (address hidden)' },
  ]);
  assert.deepEqual(auditChanges('membership-updated',{
    before:{role:'cook',active:true,pending:false},
    after:{role:'runner',active:false,pending:false,inviteEmail:'private@example.test', password:'secret'},
  }),[{label:'Role',before:'Cook',after:'Runner'},{label:'Access',before:'Active',after:'Inactive'}]);
  assert.deepEqual(auditChanges('feedback-qr-issued',{previousVersion:0,version:1,rawToken:'private-token'}),
    [{label:'QR version',before:'0',after:'1'}]);
  assert.deepEqual(auditChanges('unknown',{private:'do not expose'}),[]);
});

test('audit is read-only, paginates tied timestamps, and restricts roles, venues and response details', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`audit_test_${new ObjectId().toHexString()}`);
  const venue = new ObjectId(), other = new ObjectId();
  const at = new Date('2026-12-11T06:00:00Z');
  async function staff(subject, role, venueId, displayName = subject) {
    const { insertedId: staffId } = await db.collection('staffIdentities')
      .insertOne({identityIssuer:'test',identitySubject:subject,displayName});
    const { insertedId: memberId } = await db.collection('memberships')
      .insertOne({venueId,staffId,active:true,role});
    return {identity:{issuer:'test',subject},staffId,memberId};
  }
  try {
    await ensureVenueAuditIndex(db);
    await db.collection('venues').insertMany([{_id:venue,publicId:'pilot',name:'Bistro',timeZone:'Australia/Sydney'},
      {_id:other,publicId:'other',name:'Other Venue'}]);
    const admin=await staff('admin','super_admin',venue,'Shift Lead');
    const manager=await staff('manager','manager',venue,'manager-private@example.test');
    const runner=await staff('runner','runner',venue);
    const cook=await staff('cook','cook',venue);
    const outsider=await staff('outside','manager',other,'Another Manager');
    // Preserve historical role even after their current membership changes.
    const records=Array.from({length:25},()=>({venueId:venue,actorId:admin.staffId,roleAtAction:'manager',
      action:'venue-settings-updated',resourceType:'venue',resourceId:venue,at,
      safeChange:{before:{tables:[{id:'t12',label:'Table 12',floorId:'f1',extra:'secret'}]},
        after:{tables:[{id:'t12',label:'Renamed',floorId:'f1',extra:'secret'}],feedbackRecipient:'private@example.test'},
        feedbackRecipientChanged:true}}));
    await db.collection('auditEvents').insertMany([
      ...records,
      {venueId:venue,actorId:manager.staffId,roleAtAction:'manager',action:'membership-updated',resourceType:'membership',
        resourceId:runner.memberId,at:new Date(at.getTime()+1000),safeChange:{inviteEmail:'invite@example.test',
          before:{role:'cook',active:false},after:{role:'runner',active:true,inviteEmail:'private@example.test'}}},
      {venueId:venue,actorId:outsider.staffId,roleAtAction:'manager',action:'feedback-qr-issued',resourceType:'venue',
        resourceId:venue,at:new Date(at.getTime()+2000),safeChange:{previousVersion:0,version:1,token:'raw-qr-secret'}},
      {venueId:venue,actorId:runner.staffId,roleAtAction:'runner',action:'unknown',resourceType:'venue',
        resourceId:venue,at:new Date(at.getTime()+4000),safeChange:{raw:'hidden-event'}},
      {venueId:other,actorId:outsider.staffId,roleAtAction:'manager',action:'venue-settings-updated',resourceType:'venue',
        resourceId:other,at:new Date(at.getTime()+5000),safeChange:{after:{name:'Other private venue'}}},
    ]);
    await db.collection('memberships').updateOne({_id:admin.memberId},{$set:{active:false,role:'cook'}});
    for(const subject of [admin,runner,cook,outsider]) await assert.rejects(readVenueAudit(db,subject.identity,'pilot'),{status:403});
    await assert.rejects(readVenueAudit(db,manager.identity,'pilot',{cursor:'forged'}),{status:400});
    await assert.rejects(readVenueAudit(db,manager.identity,'pilot',{category:'unknown'}),{status:400});

    const first=await readVenueAudit(db,manager.identity,'pilot');
    const second=await readVenueAudit(db,manager.identity,'pilot',{cursor:first.nextCursor});
    assert.equal(first.events.length,20);
    assert.equal(second.events.length,7);
    assert.equal(second.nextCursor,null);
    assert.equal(new Set([...first.events,...second.events].map(row=>row.id)).size,27);
    assert.equal(first.timeZone,'Australia/Sydney');
    assert.equal(first.events[0].actor,'Staff identity unavailable');
    assert.equal(first.events[1].action,'Staff access updated');
    assert.match(first.events[1].actor,/Staff ref/);
    assert.match(first.events[1].target,/runner/);
    assert.match(first.events[2].actor,/Shift Lead/);
    assert.equal(first.events[2].role,'Manager');
    assert.deepEqual(first.events[2].changes[0],{label:'Tables',before:'1 configured',after:'1 configured (1 edited)'});

    const exposed=JSON.stringify([first,second]);
    for(const value of ['private@example.test','invite@example.test','manager-private@example.test','raw-qr-secret',
      'hidden-event','Another Manager','Other private venue','extra']) assert.ok(!exposed.includes(value),value);
    const filtered=await readVenueAudit(db,manager.identity,'pilot',{category:'qr'});
    assert.equal(filtered.events.length,1);
    assert.equal(filtered.events[0].changes[0].label,'QR version');
    assert.equal(await db.collection('auditEvents').countDocuments(),29,'history reads must not change records');
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});

test('menu audit shows historical price changes without exposing arbitrary fields', () => {
  assert.deepEqual(auditChanges('menu-published', {
    previousRevision: 3, revision: 4,
    priceChanges: [
      { itemName: 'Vegetable momo', beforeCents: 1845, afterCents: 1950, photoUrl: 'https://private.example.test' },
      { itemName: 'Side salad', beforeCents: null, afterCents: 0 },
      { itemName: 'Old special', beforeCents: 750, afterCents: null },
      { itemId: 'legacy', beforeCents: 0, afterCents: 1250 },
      { itemName: 'private@example.test', beforeCents: 300, afterCents: 400 },
      { itemName: 'Unchanged', beforeCents: 400, afterCents: 400 },
      { itemName: 'Bad data', beforeCents: -1, afterCents: 10 },
      { itemName: 'Missing data', afterCents: 100 },
    ],
  }), [
    { label: 'Menu revision', before: '3', after: '4' },
    { label: 'Vegetable momo', before: '$18.45', after: '$19.50' },
    { label: 'Side salad', before: 'Not on menu', after: '$0.00' },
    { label: 'Old special', before: '$7.50', after: 'Removed from menu' },
    { label: 'Menu item 4', before: '$0.00', after: '$12.50' },
    { label: 'Menu item 5', before: '$3.00', after: '$4.00' },
  ]);
});

test('pause and resume history reports the manual pause and its revision only', () => {
  const safe = { before: false, after: true, previousVersion: 0, version: 1, contactEmail: 'hidden@example.test' };
  assert.deepEqual(auditChanges('ordering-paused', safe), [
    { label: 'Manual ordering pause', before: 'Not paused', after: 'Paused' },
    { label: 'Ordering version', before: '0', after: '1' },
  ]);
  assert.deepEqual(auditChanges('ordering-resumed', { previousVersion: 1, version: 2 }), [
    { label: 'Manual ordering pause', before: 'Paused', after: 'Not paused' },
    { label: 'Ordering version', before: '1', after: '2' },
  ]);
});


test('table audit floor fallback does not disclose a hidden label or an identifier', () => {
  assert.deepEqual(auditChanges('table-ordering-qr-issued', {
    tableLabel: 'Table 12', tableFloorName: 'private@example.test', tableFloorNumber: 2, floorId: 'do-not-display',
  }), [{ label: 'Table', after: 'Table 12' }, { label: 'Floor', after: 'Floor 2 (name hidden)' }]);
  assert.deepEqual(auditChanges('table-ordering-qr-issued', { tableFloorNumber: 1000 }), []);
});

test('settings audit counts table label changes without displaying the labels', () => {
  const before = { id: 't12', floorId: 'main', label: 'Table #12 / Patio' };
  const after = { ...before, label: 'Table #12: Patio 🪴' };
  const summarize = (oldTable, newTable) => auditChanges('venue-settings-updated',
    { before: { tables: [oldTable] }, after: { tables: [newTable] } });
  assert.deepEqual(summarize(before, after),
    [{ label: 'Tables', before: '1 configured', after: '1 configured (1 edited)' }]);
  assert.deepEqual(summarize(after, after), []);
});

function largeLayout() {
  const tables = Array.from({ length: 300 }, (_, i) => ({
    id: `t${i + 1}`, floorId: 'main', label: i === 150 ? 'Table #151 / Patio' : `Table ${i + 1}`,
  }));
  const updated = tables.map((table, i) => {
    if (i === 150) return { ...table, label: 'Table #151: Patio 🪴' };
    if (i === 298) return { ...table, floorId: 'upstairs' };
    if (i === 299) return { id: 'new-table', floorId: 'upstairs', label: 'New table' };
    return table;
  });
  return { tables, updated };
}

const largeTableSummary = {
  label: 'Tables', before: '300 configured', after: '300 configured (1 added, 1 removed, 2 edited)',
};

test('settings audit counts edits, moves and replacements through table 300', () => {
  const { tables, updated } = largeLayout();
  const summarize = (before, after) => auditChanges('venue-settings-updated',
    { before: { tables: before }, after: { tables: after } });
  assert.deepEqual(summarize(tables, updated), [largeTableSummary]);
  assert.deepEqual(summarize(tables, [...tables].reverse()), [], 'reordering is not a configuration change');
});

test('saved large-venue configuration changes appear in the Manager settings history', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`audit_large_layout_${new ObjectId().toHexString()}`);
  try {
    const { insertedId: venueId } = await db.collection('venues').insertOne({
      publicId: 'large-bistro', name: 'Large Bistro', active: true,
    });
    for (const [subject, role] of [['admin', 'super_admin'], ['manager', 'manager']]) {
      const { insertedId: staffId } = await db.collection('staffIdentities')
        .insertOne({ identityIssuer: 'test', identitySubject: subject, displayName: subject });
      await db.collection('memberships').insertOne({ venueId, staffId, active: true, role });
    }
    const { tables, updated } = largeLayout();
    const initial = {
      name: 'Large Bistro', timeZone: 'Australia/Sydney', feedbackRecipient: 'hidden@example.test',
      serviceHours: [{ day: 0, opensAt: '11:00', closesAt: '15:00' }],
      floors: [{ id: 'main', name: 'Main' }, { id: 'upstairs', name: 'Upstairs' }],
      stations: [{ id: 'grill', name: 'Grill', type: 'kitchen' }], tables,
    };
    const admin = { issuer: 'test', subject: 'admin' };
    const manager = { issuer: 'test', subject: 'manager' };
    await saveVenueSettings(db, admin, 'large-bistro', initial, 0);
    await saveVenueSettings(db, admin, 'large-bistro', { ...initial, tables: updated }, 1);
    const audit = await readVenueAudit(db, manager, 'large-bistro', { category: 'settings' });
    const edit = audit.events.find(event => event.changes.some(change => change.before === '300 configured'));
    assert.deepEqual(edit?.changes, [largeTableSummary]);
    assert.equal(edit.role, 'Super Admin');
    assert.doesNotMatch(JSON.stringify(audit), /hidden@example|Patio|New table/);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});

test('audit searches older pages and matches only venue-local dates and safe fields', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`audit_search_${new ObjectId().toHexString()}`);
  const venueId = new ObjectId(), staffId = new ObjectId();
  const identity = { issuer: 'test', subject: 'audit-search-manager' };
  const at = new Date('2026-10-03T14:00:00Z'); // Midnight in Sydney on the spring DST change.
  const event = (action, resourceType, safeChange, when = at, otherVenue = venueId) => ({
    venueId: otherVenue, actorId: staffId, roleAtAction: 'manager', resourceType, action,
    resourceId: new ObjectId(), at: when, safeChange,
  });
  try {
    await ensureVenueAuditIndex(db);
    await db.collection('venues').insertOne({ _id: venueId, publicId: 'search', timeZone: 'Australia/Sydney' });
    await db.collection('staffIdentities').insertOne({ _id: staffId,
      identityIssuer: identity.issuer, identitySubject: identity.subject, displayName: 'Search Lead' });
    await db.collection('memberships').insertOne({ venueId, staffId, active: true, role: 'manager' });
    await db.collection('auditEvents').insertMany([
      ...Array.from({ length: 201 }, () => event('ordering-paused', 'venue', {})),
      event('table-ordering-qr-issued', 'table', { tableLabel: 'Garden #12 🪴', version: 1 }),
      event('table-ordering-qr-issued', 'table', { tableLabel: 'Old date' }, new Date(+at - 1)),
      event('table-ordering-qr-issued', 'table', { tableLabel: 'New date' }, new Date('2026-10-04T13:00:00Z')),
      event('table-ordering-qr-issued', 'table', { tableLabel: 'hidden@example.test', token: 'unpublished secret' }),
      event('table-ordering-qr-issued', 'table', { tableLabel: 'Unrelated venue' }, at, new ObjectId()),
    ]);
    await db.collection('auditEvents').updateMany({ action: 'ordering-paused' }, { $set: { at: new Date(+at + 1) } });
    const filters = { search: 'gArDeN #12', from: '2026-10-04', to: '2026-10-04' };
    const first = await readVenueAudit(db, identity, 'search', filters);
    assert.equal(first.events.length, 0);
    assert.ok(first.nextCursor);
    const next = await readVenueAudit(db, identity, 'search', { ...filters, cursor: first.nextCursor });
    assert.equal(next.events.length, 1);
    assert.equal(next.nextCursor, null);
    for (const search of ['Old date', 'New date', 'unrelated venue', 'hidden@example.test', 'unpublished secret']) {
      const page = await readVenueAudit(db, identity, 'search', { ...filters, search, category: 'qr' });
      assert.equal(page.events.length, 0, search);
    }
    const staff = await readVenueAudit(db, identity, 'search', { ...filters, search: 'search lead', category: 'qr' });
    assert.equal(staff.events.length, 2);
    await assert.rejects(readVenueAudit(db, identity, 'search', { from: '2026-02-30' }), { status: 400 });
    await assert.rejects(readVenueAudit(db, identity, 'search', { from: '2026-10-05', to: '2026-10-04' }), { status: 400 });
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
