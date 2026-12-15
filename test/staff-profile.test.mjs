import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MongoClient, ObjectId, Binary } from 'mongodb';
import { readStaffProfile, saveStaffProfile, validateProfileUpdate } from '../src/server/staff-profile.mjs';

// Tiny structural fixture for parsing, independent of the browser-decoded photo QA.
const frame = Buffer.from('ffd8 ffe1000645584946 ffc0000b080001000101011100 ffda0008010100003f00 00 ffd9'.replaceAll(' ', ''), 'hex');
const photo = `data:image/jpeg;base64,${frame.toString('base64')}`;

test('staff profile input is bounded, exact, versioned and strips JPEG metadata', () => {
  assert.equal(validateProfileUpdate({name:'  Sabeen   Shrestha ',version:0}).name, 'Sabeen Shrestha');
  const valid = validateProfileUpdate({name:'Staff',version:0,photo});
  assert.ok(Buffer.isBuffer(valid.photo));
  assert.equal(valid.photo.includes('EXIF'), false);
  for (const patch of [{ name:' ' }, { name:'x'.repeat(81) }, { name:'Guest\nAdmin' }, { version:-1 },
    { userId:'other' }, { photo:'data:image/svg+xml;base64,PHN2Zz4=' },
    { photo:`data:image/jpeg;base64,${Buffer.concat([frame,Buffer.from('aa','hex')]).toString('base64')}` },
    { photo:'data:image/jpeg;base64,'+'A'.repeat(190000) }]) {
    assert.throws(() => validateProfileUpdate({name:'Staff',version:0,...patch}), {status:400});
  }
});

test('profile writes affect only the signed-in staff record; stale and inactive accounts are denied', {
  skip: !process.env.STAFF_TEST_MONGO_URI,
}, async () => {
  const client = new MongoClient(process.env.STAFF_TEST_MONGO_URI);
  const db = client.db(`staff_profile_${new ObjectId().toHexString()}`);
  const venueId = new ObjectId();
  const identity = {issuer:'qa',subject:'first'}, other={issuer:'qa',subject:'second'};
  try {
    await db.collection('venues').insertOne({_id:venueId,publicId:'bistro',name:'Bistro'});
    const ids = await db.collection('staffIdentities').insertMany([
      {identityIssuer:'qa',identitySubject:'first',displayName:'First Staff'},
      {identityIssuer:'qa',identitySubject:'second',displayName:'Second Staff'},
    ]);
    await db.collection('memberships').insertMany(Object.values(ids.insertedIds).map(staffId=>({venueId,staffId,role:'cook',active:true})));
    assert.deepEqual(await readStaffProfile(db,identity),{name:'First Staff',hasPhoto:false,version:0});
    assert.deepEqual(await saveStaffProfile(db,identity,{name:'Personal name',version:0,photo}),
      {name:'Personal name',hasPhoto:true,version:1});
    assert.ok(await readStaffProfile(db,identity,true) instanceof Binary);
    assert.equal(await readStaffProfile(db,other,true), undefined);
    assert.equal((await readStaffProfile(db,other)).name,'Second Staff');
    assert.equal((await db.collection('staffIdentities').findOne({_id:ids.insertedIds[0]})).displayName,'First Staff');
    await assert.rejects(saveStaffProfile(db,identity,{name:'Stale attempt',version:0}),{status:409});
    assert.deepEqual(await saveStaffProfile(db,identity,{name:'Personal name',version:1,photo:null}),
      {name:'Personal name',hasPhoto:false,version:2});
    await db.collection('memberships').updateOne({staffId:ids.insertedIds[0]},{$set:{active:false}});
    await assert.rejects(saveStaffProfile(db,identity,{name:'Inactive',version:2}),{status:403});
  } finally {
    try { await db.dropDatabase(); } finally { await client.close(); }
  }
});
