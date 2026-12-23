import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoClient, ObjectId } from 'mongodb';
import {
  acceptInvitations,
  assignableRoles,
  backfillSupersededInvitations,
  changeMember,
  directoryDisplayMembers,
  inviteMember,
  listDirectory,
  reviewInvitation,
} from '../src/server/staff-directory.mjs';
import { migrateInvitationIndex } from '../scripts/invitation-index.mjs';
import { staffShift } from '../src/server/staff-shift.mjs';
import { staffVenueAccess } from '../src/server/staff-access.mjs';

test('duplicate directory names show stable venue references independent of row order', () => {
  const members = [
    { staffId: 'former', name: 'kitchen@example.test', role: 'cook', status: 'Inactive', venueStaffRef: 'pilot-1' },
    { staffId: 'successor', name: 'Kitchen@example.test', role: 'cook', status: 'Inactive', venueStaffRef: 'pilot-2' },
    { staffId: 'manager', name: 'Alex Chen', venueStaffRef: 'pilot-3' },
  ];
  const labels = directoryDisplayMembers(members);
  assert.deepEqual(labels.map(m => m.displayLabel), [
    'kitchen@example.test · Venue staff ref pilot-1',
    'Kitchen@example.test · Venue staff ref pilot-2',
    'Alex Chen',
  ]);
  assert.deepEqual(directoryDisplayMembers([...members].reverse()), [...labels].reverse());
});

test('visually identical internal whitespace receives distinct venue references', () => {
  const names = ['Alex Chen', 'Alex  Chen', 'Alex\tChen'];
  const rows = names.map((name, i) => ({ name, venueStaffRef: `staff-${i}` }));
  assert.deepEqual(directoryDisplayMembers(rows).map(row => row.displayLabel),
    names.map((name, i) => `${name} · Venue staff ref staff-${i}`));
});

test('administration roles and unverified identities', async () => {
  assert.deepEqual(assignableRoles('manager'), ['cook', 'runner']);
  assert.deepEqual(assignableRoles('super_admin'), [
    'cook',
    'runner',
    'manager',
  ]);
  for (const role of ['cook', 'runner', undefined])
    assert.deepEqual(assignableRoles(role), []);
  await acceptInvitations(null, { issuer: 'test', subject: 'member' });
  await assert.rejects(
    inviteMember(null, {}, 'a', { role: 'cook', email: 'invalid' }, 'key'),
    { status: 400 },
  );
  await assert.rejects(
    changeMember(
      null,
      {},
      'a',
      'member',
      { role: 'manager', active: 'true' },
      1,
    ),
    { status: 400 },
  );
});

test('venue administration on a MongoDB replica set', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`staff_directory_test_${new ObjectId().toHexString()}`);
  try {
    const venueId = new ObjectId(),
      otherVenue = new ObjectId();
    await db.collection('venues').insertMany([
      { _id: venueId, publicId: 'pilot' },
      { _id: otherVenue, publicId: 'other' },
    ]);
    const seed = async (subject, role) => {
      const staffId = new ObjectId();
      await db
        .collection('staffIdentities')
        .insertOne({
          _id: staffId,
          identityIssuer: 'test',
          identitySubject: subject,
        });
      await db
        .collection('memberships')
        .insertOne({ venueId, staffId, role, active: true, version: 1 });
      return { issuer: 'test', subject };
    };
    const manager = await seed('manager1', 'manager'),
      admin = await seed('admin', 'super_admin');
    const cook = await seed('cook1', 'cook');
    await assert.rejects(listDirectory(db, cook, 'pilot'), { status: 403 });
    await assert.rejects(listDirectory(db, manager, 'other'), { status: 403 });
    const members = db.collection('memberships');
    await members.createIndex({ venueId: 1, inviteIssuer: 1, inviteEmail: 1 },
      { unique: true, partialFilterExpression: { inviteEmail: { $type: 'string' } } });
    await migrateInvitationIndex(members);
    await migrateInvitationIndex(members);
    await seed('cook2', 'cook');
    const cooks = (await listDirectory(db, manager, 'pilot')).filter(row => row.role === 'cook');
    assert.equal(cooks.length, 2);
    const page = offset => listDirectory(db, manager, 'pilot', new URLSearchParams({ role: 'cook', status: 'active', sort: '-name', offset, limit: 1 }));
    const firstPage = await page(0), lastPage = await page(firstPage.nextOffset);
    assert.equal(lastPage.nextOffset, null);
    assert.deepEqual([firstPage.rows[0].staffId, lastPage.rows[0].staffId], [cooks[1].staffId, cooks[0].staffId]);
    await assert.rejects(listDirectory(db, manager, 'pilot', new URLSearchParams('role=cook&role=runner')), { status: 400 });
    assert.ok(cooks.every(row => row.name.startsWith('Venue staff ref ')));
    assert.notEqual(cooks[0].name, cooks[1].name);
    await db.collection('staffIdentities').updateOne({ _id: new ObjectId(cooks[0].staffId) },
      { $set: { displayName: 'Alex Chen' } });
    const edited = await changeMember(db, manager, 'pilot', cooks[0].staffId, { active: true, role: 'runner' }, 1);
    assert.equal(edited.name, 'Alex Chen');
    assert.deepEqual(edited, (await listDirectory(db, manager, 'pilot')).find(row => row.staffId === edited.staffId));
    const actorId = new ObjectId(cooks[1].staffId);
    await db.collection('serviceActions').insertMany([
      ...['acknowledge', 'start', 'ready', 'serve', 'unknown'].map((kind, index) =>
        ({ venueId, actorId, kind, receivedAt: new Date(1000 * index), deviceId: 'private' })),
      { venueId: otherVenue, actorId, kind: 'start', receivedAt: new Date(5000) },
    ]);
    await db.collection('auditEvents').insertOne({ venueId, actorId, action: 'invitation-accepted',
      at: new Date(2500), safeChange: { email: 'private@example.test' } });
    const historyRows = await listDirectory(db, manager, 'pilot');
    assert.equal(historyRows.find(row => row.staffId === edited.staffId).recentActions, undefined);
    assert.deepEqual(historyRows.find(row => row.staffId === cooks[1].staffId).recentActions, [
      { title: 'Ticket Served', at: new Date(3000).toISOString(), icon: 'check' },
      { title: 'Invitation accepted', at: new Date(2500).toISOString(), icon: 'clock' },
      { title: 'Ticket Marked Ready', at: new Date(2000).toISOString(), icon: 'check' },
    ]);
    const body = { role: 'cook', email: 'new@example.test' };
    await assert.rejects(
      inviteMember(db, manager, 'pilot', { ...body, role: 'manager' }, 'key'),
      { status: 403 },
    );
    const results = await Promise.all(
      [1, 2].map(() => inviteMember(db, manager, 'pilot', body, 'invite1')),
    );
    assert.deepEqual(results[0], results[1]);
    const invited = results[0];
    assert.equal(invited.status, 'Invited');
    await assert.rejects(
      inviteMember(
        db,
        manager,
        'pilot',
        { ...body, role: 'runner' },
        'invite1',
      ),
      { status: 409 },
    );
    const identity = {
      issuer: 'test',
      subject: 'guest',
      verifiedEmail: body.email,
    };
    const venues = db.collection('venues');
    await venues.updateOne({ _id: venueId }, { $set: { active: false } });
    await assert.rejects(listDirectory(db, manager, 'pilot'), { status: 403 });
    await assert.rejects(
      reviewInvitation(db, manager, 'pilot', { id: invited.staffId, version: invited.version }),
      { status: 403 },
    );
    await assert.rejects(inviteMember(db, manager, 'pilot', body, 'invite1'), { status: 403 });
    await assert.rejects(
      changeMember(db, admin, 'pilot', edited.staffId, { role: 'runner', active: false }, edited.version),
      { status: 403 },
    );
    assert.equal(await staffVenueAccess(db, manager, venueId), null);
    const pending = { venueId, inviteEmail: body.email, pending: true };
    const originalInvite = await members.findOne(pending);
    const auditsBeforeClaim = await db.collection('auditEvents').countDocuments({ venueId });
    await acceptInvitations(db, identity);
    assert.deepEqual(await members.findOne(pending), originalInvite);
    assert.equal(await db.collection('staffIdentities').countDocuments({
      identityIssuer: identity.issuer, identitySubject: identity.subject,
    }), 0);
    assert.equal(await db.collection('auditEvents').countDocuments({ venueId }), auditsBeforeClaim);
    await venues.updateOne({ _id: venueId }, { $set: { active: true } });
    assert.ok((await listDirectory(db, manager, 'pilot')).some(row => row.staffId === invited.staffId));
    await acceptInvitations(db, { ...identity, issuer: 'other' });
    assert.equal(await staffVenueAccess(db, identity, venueId), null);
    await acceptInvitations(db, identity);
    assert.equal((await staffVenueAccess(db, identity, venueId)).role, 'cook');
    await assert.rejects(
      changeMember(
        db,
        manager,
        'pilot',
        invited.staffId,
        { active: true, role: 'runner' },
        1,
      ),
      { status: 409 },
    );
    const changed = await changeMember(
      db,
      manager,
      'pilot',
      invited.staffId,
      { active: true, role: 'runner' },
      2,
    );
    assert.equal(
      (await staffVenueAccess(db, identity, venueId)).role,
      'runner',
    );
    await changeMember(
      db,
      manager,
      'pilot',
      invited.staffId,
      { active: false, role: 'cook' },
      changed.version,
    );
    await acceptInvitations(db, identity);
    assert.equal(await staffVenueAccess(db, identity, venueId), null);
    // A normal invitation offers choices, without creating a pending grant.
    const requireChoice = async () => {
      let candidate;
      await assert.rejects(inviteMember(db, manager, 'pilot', body, 'returning'), error => {
        assert.equal(error.status, 409);
        assert.equal(error.returningMembers.length, 1);
        candidate = error.returningMembers[0];
        assert.equal(candidate.staffId, invited.staffId);
        return true;
      });
      return candidate;
    };
    await requireChoice();
    assert.equal(await members.countDocuments({pending:true, inviteEmail:body.email}),0);
    // A pending invite from before the upgrade must also be actionable.
    const oldInvite = { _id: new ObjectId(), publicId: 'old-invite', venueId,
      staffId: new ObjectId(), inviteIssuer: 'test', inviteEmail: body.email,
      role: 'cook', active: false, pending: true, version: 1 };
    await members.insertOne(oldInvite);
    await acceptInvitations(db, identity);
    assert.equal(await staffVenueAccess(db, identity, venueId),null);
    assert.equal((await listDirectory(db,manager,'pilot')).find(row => row.staffId==='old-invite').reviewEmail, body.email);
    const returning = await requireChoice();
    await assert.rejects(changeMember(db, cook, 'pilot', returning.staffId, {active:true}, returning.version), {status:403});
    const approved = await changeMember(db, manager, 'pilot', returning.staffId, {active:true}, returning.version);
    assert.equal((await staffVenueAccess(db, identity, venueId)).role,'cook');
    assert.equal(await members.countDocuments({pending:true, inviteEmail:body.email}),0);
    await changeMember(db, manager, 'pilot', returning.staffId, {active:false}, approved.version);

    await requireChoice();
    const replacement = await inviteMember(db, manager, 'pilot', {...body,replacement:true}, 'replacement');
    assert.notEqual(replacement.staffId, invited.staffId);
    for (const duplicate of [body, { ...body, replacement: true }]) {
      await assert.rejects(inviteMember(db, manager, 'pilot', duplicate, 'another-key'),
        error => error.status === 409 && !error.returningMembers && /Cancel it/.test(error.message));
    }
    await assert.rejects(changeMember(db, manager, 'pilot', returning.staffId, {active:true}, approved.version + 1),
      error => error.status === 409 && /Cancel it/.test(error.message));
    await assert.rejects(members.insertOne({
      venueId, staffId: new ObjectId(), pending: true, inviteIssuer: identity.issuer, inviteEmail: body.email,
    }), {code: 11000});
    await acceptInvitations(db, identity);
    const successor = { ...identity, subject: 'replacement-subject' };
    await acceptInvitations(db, successor);
    assert.equal((await staffVenueAccess(db, successor, venueId)).role, 'cook');
    assert.equal(await staffVenueAccess(db, identity, venueId), null);
    const disabled = await changeMember(db, manager, 'pilot', replacement.staffId, { active: false }, 2);
    const coworkers = directoryDisplayMembers(await listDirectory(db, manager, 'pilot'))
      .filter(member => member.name === body.email);
    assert.equal(coworkers.length, 2);
    for (const member of coworkers) {
      assert.equal(member.role, 'cook');
      assert.equal(member.status, 'Inactive');
      assert.equal(member.displayLabel, `${body.email} · Venue staff ref ${member.venueStaffRef}`);
    }
    assert.notEqual(invited.venueStaffRef, disabled.venueStaffRef);
    const selected = coworkers.find(member => member.venueStaffRef === disabled.venueStaffRef);
    await changeMember(db, manager, 'pilot', selected.staffId, { active: true }, selected.version);
    assert.equal((await staffVenueAccess(db, successor, venueId)).role, 'cook');
    assert.equal(await staffVenueAccess(db, identity, venueId), null);
    const mgmt = await inviteMember(
      db,
      admin,
      'pilot',
      { ...body, email: 'manager@example.test', role: 'manager' },
      'second',
    );
    await assert.rejects(
      changeMember(db, manager, 'pilot', mgmt.staffId, { active: false }, 1),
      { status: 403 },
    );
    await changeMember(db, admin, 'pilot', mgmt.staffId, { active: false }, 1);
    const revoked = {
      ...identity,
      subject: 'revoked',
      verifiedEmail: 'manager@example.test',
    };
    await acceptInvitations(db, revoked);
    assert.equal(await staffVenueAccess(db, revoked, venueId), null);
    assert.equal(
      await db
        .collection('auditEvents')
        .countDocuments({ action: 'staff-invited' }),
      3,
    );
    const list = await listDirectory(db, manager, 'pilot');
    assert.equal(
      list.find((row) => row.staffId === invited.staffId).status,
      'Inactive',
    );
    // A manager may also convert a held legacy invite into a replacement invite.
    await members.insertOne(oldInvite);
    await acceptInvitations(db, identity);
    const held = await reviewInvitation(db, manager, 'pilot', {id:oldInvite.publicId, version:2});
    const converted = await inviteMember(db, manager, 'pilot', {...body,replacement:true, review:held.review}, 'convert');
    assert.equal(converted.staffId, oldInvite.publicId);
    await acceptInvitations(db, identity);
    await acceptInvitations(db, successor);
    assert.equal(await members.countDocuments({_id:oldInvite._id, pending:true}),1);
    const newHire = {...identity,subject:'another-replacement'};
    await acceptInvitations(db, newHire);
    assert.equal((await staffVenueAccess(db,newHire,venueId)).role,'cook');
    assert.equal(await staffVenueAccess(db,identity,venueId),null);
    // Two managers view the same manually provisioned employee with no invitation email on their membership.
    const secondManager = await seed('manager2','manager');
    const manual = await seed('manual-return','cook');
    const staff = await db.collection('staffIdentities').findOne({identitySubject:manual.subject});
    const former = staff._id.toHexString();
    await changeMember(db, manager, 'pilot', former, {active:false}, 1);
    const address = {role:'cook',email:'manual@example.test'};
    const newInvite = await inviteMember(db,manager,'pilot',address,'manual-invite');
    await acceptInvitations(db,{...manual, verifiedEmail:address.email});
    const review = {id:newInvite.staffId,version:2};
    const beforeCancel = await reviewInvitation(db,manager,'pilot',review);
    assert.equal(beforeCancel.returningMembers[0].staffId,former);
    await changeMember(db,secondManager,'pilot',newInvite.staffId,{active:false},review.version);
    await assert.rejects(reviewInvitation(db,manager,'pilot',review),{status:409});
    await assert.rejects(inviteMember(db,manager,'pilot',{...address,replacement:true,review},'stale-review'),{status:409});
    await assert.rejects(changeMember(db,manager,'pilot',former,{active:true,review},2),{status:409});
    assert.equal(await members.countDocuments({inviteEmail:address.email}),1);
    assert.equal(await members.countDocuments({inviteEmail:address.email,pending:true}),0);
    assert.equal(await staffVenueAccess(db,manual,venueId),null);

    const fresh = await inviteMember(db,manager,'pilot',address,'new-invite');
    await acceptInvitations(db,{...manual, verifiedEmail:address.email});
    const current = await reviewInvitation(db,manager,'pilot',{id:fresh.staffId,version:2});
    const confirmed = await inviteMember(db,secondManager,'pilot',{...address,replacement:true,review:current.review},'confirm-manual');
    await assert.rejects(reviewInvitation(db,manager,'pilot',current.review),{status:409});
    await assert.rejects(changeMember(db,manager,'pilot',former,{active:true},2), /Cancel it/);
    await changeMember(db,secondManager,'pilot',confirmed.staffId,{active:false},confirmed.version);
    await changeMember(db,manager,'pilot',former,{active:true},2);
    assert.equal((await staffVenueAccess(db,manual,venueId)).role,'cook');

    // Cancelling a replacement and then restoring the former account must close the opposite path.
    const cancelledVersion = confirmed.version + 1;
    await assert.rejects(changeMember(db,secondManager,'pilot',confirmed.staffId,{active:true},cancelledVersion),
      error => error.status === 409 && /must be inactive/.test(error.message));
    assert.equal(await members.countDocuments({publicId:confirmed.staffId,pending:true}),0);
    const inactiveAgain = await changeMember(db,manager,'pilot',former,{active:false},3);
    const concurrent = await Promise.allSettled([
      changeMember(db,manager,'pilot',former,{active:true},inactiveAgain.version),
      changeMember(db,secondManager,'pilot',confirmed.staffId,{active:true},cancelledVersion),
    ]);
    assert.equal(concurrent.filter(result=>result.status==='fulfilled').length,1);
    assert.equal(concurrent.find(result=>result.status==='rejected').reason.status,409);
    const reopened = await members.findOne({publicId:confirmed.staffId});
    if (reopened.pending) await changeMember(db,manager,'pilot',confirmed.staffId,{active:false},reopened.version);
    const manualRow = await members.findOne({venueId,staffId:staff._id});
    if (manualRow.active) await changeMember(db,manager,'pilot',former,{active:false},manualRow.version);

    // PR #7 confirmation removed returningStaffId and wrote no durable predecessor link.
    const legacy = { _id: new ObjectId(), publicId: 'pr7-confirmed', venueId,
      staffId: new ObjectId(), inviteIssuer:'test', inviteEmail:address.email, role:'cook',
      active:false, pending:true, replacement:true, version:3 };
    await members.insertOne(legacy);
    const blocked = (await listDirectory(db,manager,'pilot')).find(row=>row.staffId===legacy.publicId);
    assert.equal(blocked.needsReconciliation,true);
    const currentFormer = await members.findOne({venueId,staffId:staff._id});
    await assert.rejects(changeMember(db,manager,'pilot',former,{active:true},currentFormer.version),
      error=>error.status===409 && /unlinked replacement/.test(error.message));
    const replacementIdentity = {...manual, subject:'pr7-new-hire', verifiedEmail:address.email};
    await acceptInvitations(db,replacementIdentity);
    assert.equal(await staffVenueAccess(db,replacementIdentity,venueId),null);
    await assert.rejects(changeMember(db,manager,'pilot',legacy.publicId,{active:true},3),{status:409});
    await changeMember(db,manager,'pilot',legacy.publicId,{active:true,formerStaffId:former},3);
    await assert.rejects(changeMember(db,secondManager,'pilot',former,{active:true},currentFormer.version),{status:409});
    await acceptInvitations(db,replacementIdentity);
    assert.equal((await staffVenueAccess(db,replacementIdentity,venueId)).role,'cook');
    assert.equal(await staffVenueAccess(db,manual,venueId),null);

    // The second claim permanently closes the first invitation, even with a current version.
    const stale = await members.findOne({publicId:confirmed.staffId});
    assert.equal(stale.supersededBy.toHexString(),legacy._id.toHexString());
    const assertClosed = async () => {
      await assert.rejects(changeMember(db,manager,'pilot',confirmed.staffId,{active:true},stale.version),
        error => error.status === 409 && /already claimed/.test(error.message));
      const row = await members.findOne({_id:stale._id});
      assert.equal(row.pending,false);
      assert.equal(row.active,false);
      assert.equal(row.version,stale.version);
      const reassigned = {...replacementIdentity,subject:'later-email-owner'};
      await acceptInvitations(db,reassigned);
      assert.equal(await staffVenueAccess(db,reassigned,venueId),null);
    };
    await assertClosed();
    // A claim made before this change only has its existing audit history.
    await members.updateOne({_id:stale._id},{$unset:{supersededBy:''}});
    await assertClosed();

    // Exercise both invitations through the manager-facing service on a reused address.
    const joined = await members.findOne({_id:legacy._id});
    await changeMember(db,manager,'pilot',joined.publicId,{active:false},joined.version);
    const offer = {...address,replacement:true};
    const first = await inviteMember(db,manager,'pilot',offer,'first-offer');
    await changeMember(db,manager,'pilot',first.staffId,{active:false},first.version);
    const second = await inviteMember(db,manager,'pilot',offer,'second-offer');
    const newCook = {...replacementIdentity,subject:'second-offer-cook'};
    await acceptInvitations(db,newCook);
    assert.equal((await staffVenueAccess(db,newCook,venueId)).role,'cook');
    const directory = await listDirectory(db,manager,'pilot');
    const closed = directory.find(row=>row.staffId===first.staffId);
    assert.equal(closed.superseded,true);
    assert.equal(directory.find(row=>row.staffId===second.staffId).active,true);
    await assert.rejects(changeMember(db,manager,'pilot',first.staffId,{active:true},closed.version),
      error=>error.status===409 && /already claimed/.test(error.message));
    assert.equal(await members.countDocuments({publicId:first.staffId,active:false,pending:false}),1);

    // Before the upgrade a cancelled invitation could be reopened after the second cook joined.
    const atUpgrade = { pending: true, version: closed.version + 1 };
    const simulateUpgrade = () => members.updateOne({ publicId: first.staffId },
      { $unset: { supersededBy: '' }, $set: atUpgrade });
    const assertRepaired = async () => {
      const row = await members.findOne({ publicId: first.staffId });
      assert.equal(row.pending, false);
      assert.equal(row.active, false);
      assert.equal(row.supersededBy.toHexString(), second.venueStaffRef);
      assert.equal(row.version, atUpgrade.version + 1);
    };
    await simulateUpgrade();
    await backfillSupersededInvitations(db);
    await backfillSupersededInvitations(db);
    await assertRepaired();

    await simulateUpgrade();
    const laterOwner = { ...newCook, subject: 'post-upgrade-email-owner' };
    await acceptInvitations(db, laterOwner);
    assert.equal(await staffVenueAccess(db, laterOwner, venueId), null);
    await assertRepaired();

    await simulateUpgrade();
    const repairedDirectory = await listDirectory(db, manager, 'pilot');
    const repaired = repairedDirectory.find(row => row.staffId === first.staffId);
    assert.equal(repaired.superseded, true);
    assert.equal(repaired.pendingReplacement, undefined);
    await assertRepaired();

    await simulateUpgrade();
    let candidate;
    await assert.rejects(inviteMember(db, manager, 'pilot', address, 'post-upgrade-choice'), error => {
      assert.equal(error.status, 409);
      candidate = error.returningMembers.find(member => member.staffId === joined.publicId);
      assert.ok(candidate);
      return true;
    });
    const restored = await changeMember(db, manager, 'pilot', candidate.staffId, { active: true }, candidate.version);
    assert.equal(restored.active, true);
    await assertRepaired();
    await changeMember(db, manager, 'pilot', restored.staffId, { active: false }, restored.version);

    await simulateUpgrade();
    const freshDecision = await inviteMember(db, manager, 'pilot', offer, 'post-upgrade-offer');
    assert.equal(freshDecision.pendingReplacement, true);
    assert.notEqual(freshDecision.staffId, first.staffId);
    await assertRepaired();
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});

test('venue names, shift transitions and ticket history stay scoped to the current membership', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`s03_test_${new ObjectId().toHexString()}`);
  try {
    const venueId = new ObjectId(), other = new ObjectId();
    await db.collection('venues').insertMany([{ _id: venueId, publicId: 'pilot' }, { _id: other, publicId: 'other' }]);
    async function seed(role) {
      const staffId = new ObjectId();
      await db.collection('staffIdentities').insertOne({ _id: staffId, identityIssuer: 'qa', identitySubject: role });
      await db.collection('memberships').insertOne({ venueId, staffId, active: true, role, version: 1 });
      return { issuer: 'qa', subject: role, id: staffId.toHexString() };
    }
    const admin = await seed('super_admin'), manager = await seed('manager'), cook = await seed('cook');
    const rename = (actor, target, directoryName, nameVersion = 0) =>
      changeMember(db, actor, 'pilot', target.id, { directoryName, nameVersion }, 1);
    await assert.rejects(rename(manager, admin, 'Denied'), { status: 403 });
    await assert.rejects(rename(cook, cook, 'Denied'), { status: 403 });
    await assert.rejects(rename(manager, cook, ' '), { status: 400 });
    await rename(admin, admin, 'Venue owner');
    await rename(manager, cook, 'Maya  Lin');
    await assert.rejects(rename(manager, cook, 'Stale'), { status: 409 });
    await assert.rejects(changeMember(db, manager, 'pilot', cook.id, { active: false }, 1), { status: 409 });
    const first = await inviteMember(db, manager, 'pilot', { email: 'test@example.test', directoryName: 'New Cook', role: 'cook' }, 'key');
    assert.equal(first.name, 'New Cook');
    await acceptInvitations(db, { issuer: 'qa', subject: 'new-starter', verifiedEmail: 'test@example.test' });
    const list = () => listDirectory(db, manager, 'pilot');
    assert.ok((await list()).some(row => row.name === 'New Cook' && row.active));
    const person = async () => (await list()).find(row => row.staffId === cook.id);
    assert.equal((await person()).name, 'Maya Lin');
    const shift = input => staffShift(db, cook, 'pilot', input);
    await assert.rejects(staffShift(db, cook, 'other'), { status: 403 });
    assert.deepEqual(await shift(), { clockedIn: false, version: 0 });
    await assert.rejects(shift({ clockedIn: true, version: 0, staffId: admin.id }), { status: 400 });
    const start = { clockedIn: true, version: 0 };
    const results = await Promise.allSettled([shift(start), shift(start)]);
    assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(results.find(row => row.status === 'rejected').reason.status, 409);
    assert.equal((await person()).recentActions[0].title, 'Shift Clock-In Logged');
    assert.equal((await shift({ clockedIn: false, version: 1 })).clockedIn, false);
    assert.equal((await person()).recentActions[0].title, 'Shift Clock-Out Logged');
    await shift({ clockedIn: true, version: 2 });
    await changeMember(db, manager, 'pilot', cook.id, { active: false, nameVersion: 1 }, 1);
    await assert.rejects(shift(), { status: 403 });
    await changeMember(db, manager, 'pilot', cook.id, { active: true, nameVersion: 1 }, 2);
    assert.equal((await shift()).clockedIn, false);
    const ticketId = new ObjectId();
    await db.collection('tickets').insertOne({ _id: ticketId, venueId, ticketNumber: 4082 });
    const action = { venueId, actorId: new ObjectId(cook.id), ticketId };
    await db.collection('serviceActions').insertMany([
      { ...action, kind: 'start', receivedAt: new Date(Date.now() + 1000) },
      { ...action, kind: 'ready', ticketNumber: 4082, receivedAt: new Date(Date.now() + 2000) },
    ]);
    assert.deepEqual((await person()).recentActions.slice(0, 2).map(row => row.title),
      ['Ticket #4082 Marked Ready', 'Ticket #4082 Preparation Started']);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
