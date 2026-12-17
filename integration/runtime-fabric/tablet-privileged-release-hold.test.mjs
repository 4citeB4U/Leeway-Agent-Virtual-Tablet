/*
LEEWAY HEADER — DO NOT REMOVE
REGION: LEEWAY.TABLET.SECURITY
TAG: MAC.R072F.RELEASE.HOLD
WHAT: Verify containment of three unbound privileged routes.
WHY: Prevent use of server credentials and repository effects without authority.
WHO: MAC outside integration support.
WHERE: Tablet integration tests.
WHEN: 2026-12-17.
HOW: Exercise actual registered guard with synthetic caller inputs.
*/
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../../apps/agent-tablet/server.ts',import.meta.url),'utf8');
const start=source.indexOf('app.all([\n');
const end=source.indexOf('\n});',start)+4;
assert.ok(start>=0&&end>start);
let routes, handler;
const app={all(paths,fn){routes=paths;handler=fn}};
new Function('app','callerBearer',source.slice(start,end))(app,req=>req.fixtureBearer||null);
const expected=['/api/continuum/notepad','/api/download/repo-archive','/api/github/push'];
test('all three privileged paths registered before original handlers',()=>{
  assert.deepEqual(routes,expected);
  for(const route of expected){
    const locations=['get','post'].map(method=>source.indexOf("app."+method+"('"+route+"'")).filter(i=>i>=0);
    assert.ok(locations.length>0);
    assert.ok(locations.every(i=>i>end));
  }
});
for(const route of expected){
  for(const [bearer,status,reason] of [[null,401,'OWNER_ZITADEL_SESSION_REQUIRED'],['synthetic-unverified-token',503,'ORIGINAL_OPERATION_AUTHORITY_UNBOUND']]){
    test(route+' denies '+(bearer?'unverified caller':'anonymous caller'),()=>{
      let actual,body;
      const headers={};
      const res={setHeader(k,v){headers[k]=v},status(n){actual=n;return this},json(v){body=v;return this}};
      handler({fixtureBearer:bearer},res);
      assert.equal(actual,status);
      assert.equal(body.reason,reason);
      assert.equal(headers['Cache-Control'],'no-store');
    });
  }
}
