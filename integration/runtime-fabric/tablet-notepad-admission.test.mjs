/*
LEEWAY HEADER — DO NOT REMOVE
REGION: LEEWAY.TABLET.CONTINUUM.TESTS
TAG: MAC.R072F2D.NOTEPAD.ADMISSION.TESTS
WHAT: Test admission against synthetic identities and grants.
WHY: Prove scope isolation and fail-closed behavior.
WHO: MAC outside engineering support.
WHERE: Original Tablet integration suite.
WHEN: 2026-12-17.
HOW: Isolated fixtures; no live authorization or storage.
*/

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createTabletNotepadAdmission
} from './tablet-notepad-admission.mjs';

const now = 1800000000000;
const expires = Math.floor(now / 1000) + 300;

const bearer =
  'synthetic-bearer-fixture-not-a-real-credential';

const resource = Object.freeze({
  employerId:'tenant-a',
  workspaceId:'workspace-a',
  agentId:'agent-a'
});

const identity = {
  verified:true,
  sessionActive:true,
  subjectRef:'subject-a',
  sessionRef:'session-a',
  expiresAt:expires
};

const grant = {
  verified:true,
  active:true,
  revoked:false,
  grantRef:'grant-a',
  subjectRef:'subject-a',
  sessionRef:'session-a',
  operation:'read',
  resource,
  expiresAt:expires
};

function fixture(options = {}) {

  let identityCalls = 0;
  let grantCalls = 0;

  const adapter = createTabletNotepadAdmission({
    clock:options.clock || (() => now),

    verifyOriginalCaller:async input => {
      identityCalls++;
      assert.equal(input.bearer,bearer);

      if(options.identityError) {
        throw Error('synthetic-private-error');
      }

      return {
        ...identity,
        ...options.identity
      };
    },

    verifyOriginalOperationGrant:async input => {
      grantCalls++;

      assert.equal(input.bearer,bearer);
      assert.equal(input.subjectRef,'subject-a');
      assert.equal(input.sessionRef,'session-a');

      if(options.grantError) {
        throw Error('synthetic-private-error');
      }

      return {
        ...grant,
        ...options.grant
      };
    }
  });

  return {
    adapter,
    counts:()=>({identityCalls,grantCalls})
  };
}

const request = {
  bearer,
  operation:'read',
  resource
};

const deniedCases = [
  ['anonymous',
    {}, {bearer:''},
    'CALLER_CREDENTIAL_REQUIRED',0,0],

  ['malformed bearer',
    {}, {bearer:'invalid'},
    'CALLER_CREDENTIAL_REQUIRED',0,0],

  ['unknown operation',
    {}, {operation:'delete'},
    'NOTEPAD_OPERATION_INVALID',0,0],

  ['missing tenant',
    {}, {resource:{...resource,employerId:''}},
    'NOTEPAD_RESOURCE_INVALID',0,0],

  ['ambiguous resource identifier',
    {}, {resource:{...resource,agentId:'a/b'}},
    'NOTEPAD_RESOURCE_INVALID',0,0],

  ['unverified caller identity',
    {identity:{verified:false}}, {},
    'CALLER_IDENTITY_NOT_VERIFIED',1,0],

  ['inactive caller session',
    {identity:{sessionActive:false}}, {},
    'CALLER_IDENTITY_NOT_VERIFIED',1,0],

  ['expired identity',
    {identity:{expiresAt:expires-301}}, {},
    'CALLER_IDENTITY_NOT_VERIFIED',1,0],

  ['missing caller subject',
    {identity:{subjectRef:''}}, {},
    'CALLER_IDENTITY_NOT_VERIFIED',1,0],

  ['missing session',
    {identity:{sessionRef:''}}, {},
    'CALLER_IDENTITY_NOT_VERIFIED',1,0],

  ['unverified operation grant',
    {grant:{verified:false}}, {},
    'ORIGINAL_OPERATION_GRANT_DENIED',1,1],

  ['inactive grant',
    {grant:{active:false}}, {},
    'ORIGINAL_OPERATION_GRANT_DENIED',1,1],

  ['revoked grant',
    {grant:{revoked:true}}, {},
    'ORIGINAL_OPERATION_GRANT_DENIED',1,1],

  ['missing explicit revocation status',
    {grant:{revoked:undefined}}, {},
    'ORIGINAL_OPERATION_GRANT_DENIED',1,1],

  ['wrong subject grant',
    {grant:{subjectRef:'subject-b'}}, {},
    'ORIGINAL_OPERATION_GRANT_DENIED',1,1],

  ['wrong session grant',
    {grant:{sessionRef:'session-b'}}, {},
    'ORIGINAL_OPERATION_GRANT_DENIED',1,1],

  ['read grant cannot import',
    {}, {operation:'import'},
    'ORIGINAL_OPERATION_GRANT_DENIED',1,1],

  ['cross-tenant request',
    {}, {resource:{...resource,employerId:'tenant-b'}},
    'NOTEPAD_RESOURCE_SCOPE_DENIED',1,1],

  ['cross-workspace request',
    {}, {resource:{...resource,workspaceId:'workspace-b'}},
    'NOTEPAD_RESOURCE_SCOPE_DENIED',1,1],

  ['cross-agent request',
    {}, {resource:{...resource,agentId:'agent-b'}},
    'NOTEPAD_RESOURCE_SCOPE_DENIED',1,1],

  ['expired operation grant',
    {grant:{expiresAt:expires-301}}, {},
    'NOTEPAD_ADMISSION_EXPIRED',1,1],

  ['identity authority outage',
    {identityError:true}, {},
    'ORIGINAL_AUTHORITY_UNAVAILABLE',1,0],

  ['grant authority outage',
    {grantError:true}, {},
    'ORIGINAL_AUTHORITY_UNAVAILABLE',1,1]
];

for (const [
  name,options,override,reason,identityCalls,grantCalls
] of deniedCases) {

  test(name,async()=>{

    const {adapter,counts}=fixture(options);

    const result=await adapter.admit({
      ...request,
      ...override
    });

    assert.equal(result.admitted,false);
    assert.equal(result.reason,reason);

    assert.deepEqual(counts(),{
      identityCalls,
      grantCalls
    });

    assert.ok(
      !JSON.stringify(result).includes(bearer)
    );

    assert.ok(
      !JSON.stringify(result)
        .includes('synthetic-private-error')
    );
  });
}

test('Unbound original authority fails closed',async()=>{

  const adapter=createTabletNotepadAdmission();

  const result=await adapter.admit(request);

  assert.equal(result.admitted,false);
  assert.equal(result.reason,'ORIGINAL_AUTHORITY_UNBOUND');
});

test('Authorized exact-resource read admitted',async()=>{

  const {adapter,counts}=fixture();

  const result=await adapter.admit(request);

  assert.equal(result.admitted,true);
  assert.equal(result.operation,'read');
  assert.deepEqual(result.resource,resource);
  assert.equal(result.subjectRef,'subject-a');
  assert.equal(result.grantRef,'grant-a');

  assert.deepEqual(counts(),{
    identityCalls:1,
    grantCalls:1
  });

  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.resource));

  assert.ok(
    !JSON.stringify(result).includes(bearer)
  );
});

test('Explicit import grant admitted',async()=>{

  const {adapter}=fixture({
    grant:{operation:'import'}
  });

  const result=await adapter.admit({
    ...request,
    operation:'import'
  });

  assert.equal(result.admitted,true);
  assert.equal(result.operation,'import');
});

test('Identity expiring during grant check denied',async()=>{

  let calls=0;

  const {adapter}=fixture({
    clock:()=>{
      calls++;
      return calls===1
        ? now
        : (expires+1)*1000;
    }
  });

  const result=await adapter.admit(request);

  assert.equal(result.admitted,false);
  assert.equal(result.reason,'NOTEPAD_ADMISSION_EXPIRED');
});

test('Caller cannot inject trusted grant into request',async()=>{

  const {adapter}=fixture({
    grant:{verified:false}
  });

  const result=await adapter.admit({
    ...request,
    grant,
    identity,
    admitted:true
  });

  assert.equal(result.admitted,false);
  assert.equal(result.reason,'ORIGINAL_OPERATION_GRANT_DENIED');
});

test('Admission expiry uses earliest authority deadline',async()=>{

  const {adapter}=fixture({
    grant:{expiresAt:expires-30}
  });

  const result=await adapter.admit(request);

  assert.equal(result.admitted,true);
  assert.equal(result.expiresAt,expires-30);
});