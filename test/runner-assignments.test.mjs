import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId } from 'mongodb';
import { repairRunnerAssignments, readRunnerAssignments, runnerCanDeliver, updateRunnerAssignment } from '../src/server/runner-assignments.mjs';
import { readVenueSettings, saveVenueSettings } from '../src/server/venue-settings.mjs';
import { readVenueAudit } from '../src/server/venue-audit.mjs';
import { changeMember } from '../src/server/staff-directory.mjs';

test('a current runner can serve an unassigned table or one assigned to them only', () => {
  const runner = new ObjectId(), other = new ObjectId();
  assert.equal(runnerCanDeliver(runner, null), true);
  assert.equal(runnerCanDeliver(runner, new ObjectId(runner.toHexString())), true);
  assert.equal(runnerCanDeliver(runner, other), false);
  assert.equal(runnerCanDeliver(null, null), false);
});

test('venue-scoped runner handover rejects stale edits, tracks one runner, and does not revive invalid assignments', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`run01_test_${new ObjectId().toHexString()}`);
  const venue = new ObjectId(), elsewhere = new ObjectId(), t12 = new ObjectId(), t13 = new ObjectId();
  const floor = { id:'up', name:'Upstairs' };
  async function staff(subject, role, venueId, props = {}) {
    const { insertedId: staffId } = await db.collection('staffIdentities').insertOne({
      identityIssuer:'test', identitySubject:subject, displayName: props.name ?? subject,
    });
    const { insertedId: memberId } = await db.collection('memberships').insertOne({
      venueId, staffId, role, version: 1, active: true, ...props.membership,
    });
    return { identity: { issuer:'test', subject }, staffId, memberId, ref: memberId.toHexString() };
  }
  const select = (row, runnerVersion = 1) => ({ runnerId: row.ref, runnerVersion });
  const clear = { runnerId: null, runnerVersion: null };
  const write = (who, table, body, version) => updateRunnerAssignment(db, who, 'pilot', table, body, version);
  const read = who => readRunnerAssignments(db, who, 'pilot');
  const assigned = view => view.tables.find(row => row.id === 't12');
  try {
    await db.collection('venues').insertMany([
      { _id:venue, publicId:'pilot', name:'QA Bistro', floors:[floor, { id:'down', name:'Downstairs' }], timeZone:'Australia/Sydney',
        stations:[{ id:'k', name:'Kitchen', type:'kitchen' }],
        serviceHours:[{ day:0, opensAt:'09:00', closesAt:'16:00' }], feedbackRecipient:'private@example.test' },
      { _id:elsewhere, publicId:'other', name:'Other Bistro', floors:[floor] },
    ]);
    await db.collection('diningTables').insertMany([
      { _id:t12, venueId:venue, publicId:'t12', label:'Table 12', floorId:floor.id, version:1, orderingQrVersion:7 },
      { _id:t13, venueId:venue, publicId:'t13', label:'Table 13', floorId:floor.id, version:1 },
      { venueId:elsewhere, publicId:'t14', label:'Other Table', floorId:floor.id },
    ]);
    const admin = await staff('admin','super_admin',venue);
    const manager = await staff('manager','manager',venue);
    const a = await staff('runner-a','runner',venue,{name:'Alex'});
    const b = await staff('runner-b','runner',venue,{name:'Alex'});
    const cook = await staff('cook','cook',venue);
    const other = await staff('other-runner','runner',elsewhere);
    const outsider = await staff('other-manager','manager',elsewhere);
    const inactive = await staff('inactive','runner',venue,{membership:{active:false}});
    const pending = await staff('pending','runner',venue,{membership:{pending:true}});
    assert.equal(assigned(await read(a.identity)).status,'unassigned');
    const roster = (await read(manager.identity)).runners;
    assert.equal(roster.length,2);
    assert.equal(new Set(roster.map(row=>row.name)).size,2);
    for (const forbidden of [cook.identity, outsider.identity, inactive.identity, pending.identity, null])
      await assert.rejects(read(forbidden), {status:403});
    await assert.rejects(write(a.identity,'t12',select(a),0),{status:403});
    await assert.rejects(write(manager.identity,'t14',select(a),0),{status:404});
    for (const invalid of [other,cook,inactive,pending])
      await assert.rejects(write(manager.identity,'t12',select(invalid),0),{status:409});
    await assert.rejects(write(manager.identity,'t12',select(a,0),0),{status:409});
    assert.deepEqual(await write(manager.identity,'t12',select(a),0),{version:1});
    assert.equal(assigned(await read(a.identity)).status,'mine');
    const blocked=await read(b.identity);
    assert.equal(assigned(blocked).status,'assigned');
    assert.equal(assigned(blocked).runnerId,undefined);
    assert.deepEqual(blocked.runners,[]);
    assert.ok(!JSON.stringify(blocked).includes(a.ref) && !JSON.stringify(blocked).includes('private@example.test'));
    assert.equal((await db.collection('diningTables').findOne({_id:t12})).orderingQrVersion,7);
    const venues = db.collection('venues');
    const firstWrite = await venues.findOne({ _id: venue });
    assert.equal(firstWrite.runnerAssignmentSequence, 1, 'an assignment must write the authorised venue');
    assert.deepEqual(await write(manager.identity, 't12', select(a), 1), { version: 1 });
    assert.equal((await venues.findOne({ _id: venue })).runnerAssignmentSequence, 1, 'no-op does not write the venue');
    const tableBeforePause = await db.collection('diningTables').findOne({ _id: t12 });
    const auditsBeforePause = await db.collection('auditEvents').countDocuments({ venueId: venue });
    await venues.updateOne({ _id: venue }, { $set: { active: false } });
    await assert.rejects(write(manager.identity, 't12', select(b), 1), { status: 403 });
    await assert.rejects(write(admin.identity, 't12', clear, 1), { status: 403 });
    assert.deepEqual(await db.collection('diningTables').findOne({ _id: t12 }), tableBeforePause);
    assert.equal(await db.collection('auditEvents').countDocuments({ venueId: venue }), auditsBeforePause);
    assert.equal((await venues.findOne({ _id: venue })).runnerAssignmentSequence, 1);
    await venues.updateOne({ _id: venue }, { $set: { active: true } });


    const originalTable = await db.collection('diningTables').findOne({_id:t12});
    const unchanged = await changeMember(db, manager.identity, 'pilot', a.staffId.toHexString(),
      { active:true, role:'runner' }, 1);
    assert.equal(assigned(await read(a.identity)).status,'mine','saving unchanged access must keep the Runner assigned');
    assert.equal(unchanged.version,1);
    const renamedStaff = await changeMember(db, manager.identity, 'pilot', a.staffId.toHexString(),
      { directoryName: 'Alex Runner', nameVersion: 0 }, 1);
    assert.equal(renamedStaff.name, 'Alex Runner');
    assert.equal(renamedStaff.version, 1);
    assert.equal(assigned(await read(a.identity)).status, 'mine');
    assert.deepEqual(await db.collection('diningTables').findOne({_id:t12}),originalTable);
    assert.equal(await db.collection('auditEvents').countDocuments({action:'membership-updated'}),0);
    await assert.rejects(changeMember(db, manager.identity, 'pilot', a.staffId.toHexString(),
      { active:true, role:'runner' }, 0), {status:409});

    const attempts = await Promise.allSettled([
      write(manager.identity,'t12',select(b),1), write(admin.identity,'t12',select(b),1),
    ]);
    assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(attempts.find(x=>x.status==='rejected').reason.status,409);
    assert.equal(assigned(await read(a.identity)).status,'assigned');
    assert.equal(assigned(await read(b.identity)).status,'mine');
    assert.deepEqual(await write(manager.identity,'t12',select(b),2),{version:2});

    const deactivated = await changeMember(db, manager.identity, 'pilot', b.staffId.toHexString(),
      { active:false, role:'runner' }, 1);
    assert.equal(deactivated.version,2);
    assert.equal(assigned(await read(a.identity)).status,'unassigned');
    assert.equal(assigned(await read(manager.identity)).previousRunnerUnavailable,true);
    const reactivated = await changeMember(db, manager.identity, 'pilot', b.staffId.toHexString(),
      { active:true, role:'runner' }, deactivated.version);
    assert.equal(reactivated.version,3);
    assert.equal(assigned(await read(b.identity)).status,'unassigned');
    await repairRunnerAssignments(db, true);
    assert.equal(assigned(await read(b.identity)).status,'unassigned','repair must respect deactivation');
    await assert.rejects(write(manager.identity,'t12',select(b),2),{status:409});
    assert.deepEqual(await write(manager.identity,'t12',clear,2),{version:3});
    assert.equal((await db.collection('diningTables').findOne({_id:t12})).assignedRunnerId,undefined);
    const audit=await db.collection('auditEvents').find({action:'runner-assignment-changed'}).sort({'safeChange.version':1}).toArray();
    assert.equal(audit.length,3);
    assert.equal(audit[1].safeChange.before.toHexString(),a.staffId.toHexString());
    assert.equal(audit[1].safeChange.after.toHexString(),b.staffId.toHexString());
    assert.equal(audit[2].safeChange.after,null);
    for (const user of [manager, admin]) {
      const view = await readVenueAudit(db, user.identity, 'pilot', { category: 'assignments' });
      assert.equal(view.events.length, 3);
      const assignments = new Map(view.events.map(event => [
        event.changes.find(change => change.label === 'Assignment version').after, event,
      ]));
      for (const [version, change] of [['1','Assigned'],['2','Handed over'],['3','Cleared']]) {
        const event = assignments.get(version);
        assert.equal(event.action, 'Runner assignment changed');
        assert.match(event.actor, /Staff ref/);
        assert.deepEqual(event.changes.slice(0, 3), [{ label: 'Table', after: 'Table 12' },
          { label: 'Floor', after: 'Upstairs' }, { label: 'Assignment', after: change }]);
      }
      const exposed = JSON.stringify(view);
      for (const privateValue of [a.ref, b.ref, a.staffId.toHexString(), b.staffId.toHexString(), 'private@example.test']) {
        assert.ok(!exposed.includes(privateValue));
      }
    }
    for (const user of [a, b, cook, outsider]) {
      await assert.rejects(readVenueAudit(db, user.identity, 'pilot', { category: 'assignments' }), { status: 403 });
    }
    assert.deepEqual((await readVenueAudit(db, outsider.identity, 'other', { category: 'assignments' })).events, []);

    await write(manager.identity,'t12',select(a),3);
    const {version: settingsVersion, ...base} = await readVenueSettings(db,admin.identity,'pilot');
    const renamed={...base,tables:base.tables.map(row=>row.id==='t12'?{...row,label:'Renamed Table'}:row)};
    await saveVenueSettings(db,admin.identity,'pilot',renamed,settingsVersion);
    assert.equal(assigned(await read(a.identity)).status,'mine','renaming must preserve assignment');
    await saveVenueSettings(db,admin.identity,'pilot',{...renamed,tables:renamed.tables.filter(row=>row.id!=='t12')},settingsVersion+1);
    assert.equal(assigned(await read(a.identity)),undefined);
    assert.equal((await db.collection('diningTables').findOne({_id:t12})).assignedRunnerId,undefined);
    await saveVenueSettings(db,admin.identity,'pilot',renamed,settingsVersion+2);
    assert.equal(assigned(await read(a.identity)).status,'unassigned');
    await assert.rejects(write(manager.identity,'t12',select(a),4),{status:409});

    // Reproduce two pre-#27 saves on an active Runner membership.
    await write(manager.identity, 't13', select(a), 0);
    const table = await db.collection('diningTables').findOne({ _id: t13 });
    const before = { role: 'runner', active: true, pending: false };
    const after = { ...before, unclaimed: false };
    const historicalSave = offset => ({
      venueId: venue, resourceType: 'membership', resourceId: a.memberId, action: 'membership-updated',
      at: new Date(table.assignmentUpdatedAt.getTime() + offset), safeChange: { before, after },
    });
    await db.collection('memberships').updateOne({ _id: a.memberId }, { $inc: { version: 2 } });
    await db.collection('auditEvents').insertOne(historicalSave(1));
    const myTable = async () => (await read(a.identity)).tables.find(row => row.id === 't13');
    assert.equal((await myTable()).status, 'unassigned');
    assert.equal((await repairRunnerAssignments(db, true)).unverified, 1, 'missing history');
    await db.collection('auditEvents').insertOne(historicalSave(2));
    assert.equal((await repairRunnerAssignments(db)).eligible, 1);
    assert.deepEqual(await db.collection('diningTables').findOne({ _id: t13 }), table);
    const sequenceBeforeRepair = (await venues.findOne({ _id: venue })).runnerAssignmentSequence;
    await venues.updateOne({ _id: venue }, { $set: { active: false } });
    assert.equal((await repairRunnerAssignments(db, true)).repaired, 0);
    assert.deepEqual(await db.collection('diningTables').findOne({ _id: t13 }), table);
    await venues.updateOne({ _id: venue }, { $set: { active: true } });
    const repairs = await Promise.all([repairRunnerAssignments(db, true), repairRunnerAssignments(db, true)]);
    assert.equal((await venues.findOne({ _id: venue })).runnerAssignmentSequence, sequenceBeforeRepair + 1,
      'applied recovery must write the same venue and repeat attempts must not write again');

    assert.equal(repairs[0].repaired + repairs[1].repaired, 1);
    assert.equal((await myTable()).status, 'mine');
    assert.equal((await myTable()).version, 2);
    assert.equal((await repairRunnerAssignments(db, true)).repaired, 0);
    await assert.rejects(write(manager.identity, 't13', clear, 1), { status: 409 });
    const history = await readVenueAudit(db, manager.identity, 'pilot', { category: 'assignments' });
    const recovered = history.events.filter(event => event.actor === 'Assignment repair');
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].changes.find(change => change.label === 'Assignment').after, 'Recovered after unchanged save');
    await write(manager.identity, 't13', select(b, 3), 2);
    await repairRunnerAssignments(db, true);
    assert.equal((await myTable()).status, 'assigned', 'keep the later handover');
    await db.collection('diningTables').insertOne({
      venueId: venue, publicId: 't13-down', label: 'Table 13', floorId: 'down',
    });
    await write(manager.identity, 't13-down', select(b, 3), 0);
    const location = event => event.changes.find(change => change.label === 'Floor')?.after;
    const events = (await readVenueAudit(db, manager.identity, 'pilot', { category: 'assignments' })).events;
    const twins = events.filter(event => event.changes.some(change => change.label === 'Table' && change.after === 'Table 13'));
    assert.deepEqual(twins.slice(0, 2).map(location), ['Downstairs', 'Upstairs']);
    assert.equal(location(twins.find(event => event.actor === 'Assignment repair')), 'Upstairs');

  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
