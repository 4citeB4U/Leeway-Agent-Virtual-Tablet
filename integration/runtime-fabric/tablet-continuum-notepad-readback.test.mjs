/*
LEEWAY HEADER — DO NOT REMOVE
REGION: RUNTIME.AGENT_TABLET.TESTS
TAG: RUNTIME.DIGITAL_WORKFORCE.AGENT_TABLET.CONTINUUM_NOTEPAD_READBACK
5WH:
WHAT = Exercise the existing Tablet notepad GET and POST handlers against controlled upstream responses.
WHY = Prevent unrelated/ambiguous record selection and false claims of durable persistence.
WHO = LeeWay Digital Workforce Tablet owner; Mac, outside integration support, review candidate under Directive 061.
WHERE = integration/runtime-fabric/tablet-continuum-notepad-readback.test.mjs.
WHEN = 2026-12-16.
HOW = Read the existing server source, isolate its notepad handlers, strip only the known TypeScript annotations, inject synthetic transport and assert response states and call counts.
AUTHORIZED ROLES: Source regression reviewers only; no production, device, Formula, receipt or Veritas authority.
LICENSE: Existing repository terms; no new rights asserted.
*/
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';

const source=readFileSync(new URL('../../apps/agent-tablet/server.ts',import.meta.url),'utf8');
const start=source.indexOf('const CONTINUUM_RUNTIME_API =');
const end=source.indexOf("app.get('/api/download/repo-archive'",start);
assert.ok(start>=0&&end>start,'Original handler boundaries must exist');
const handlersSource=source.slice(start,end)
  .replace('} as const;','};')
  .replaceAll('requestKind?: string','requestKind')
  .replace('let requestId: string|null=null;','let requestId=null;')
  .replaceAll(': any)',')')
  .replaceAll(': string)',')')
  .replaceAll('candidate:any','candidate');

const makeHandlers=new Function('app','process','URLSearchParams','fetch','Buffer','randomBytes',handlersSource);
const key='tenant-a/workspace-a/agent-lee';
const title='agent-notepad/'+key;
const parentCellRef='leeway://continuum/agent-workspace/notepad/'+key;
const scope={employerId:'tenant-a',workspaceId:'workspace-a',agentId:'agent-lee'};
const hit={title,recordId:'fixture-r1'};
const doc={schema:'leeway-continuum-agent-notepad-universe-v0.1',key,parentCellRef,payload:{tasks:[]}};
const validAck={result:{recordId:'fixture-r1'}};

async function invoke({method='get',hits=[hit],document=doc,payload={tasks:[]},ack=validAck,transportFailure=false,malformedAck=false,upstreamStatus=200,controlToken='fixture-only',redirectStage='',readError=false}={}){
  const handlers={},calls=[];
  let status=200,response;
  const app={get:(_path,fn)=>{handlers.get=fn},post:(_path,fn)=>{handlers.post=fn}};
  const fetch=async(url,options)=>{
    calls.push({url,method:options.method||'GET',redirect:options.redirect});
    const stage=url.includes('/search?')?'search':url.includes('/content?')?'content':'import';
    if(stage===redirectStage){
      if(options.redirect==='error')throw Error('fixture-redirect-denied');
      calls.push({url:'https://redirect.invalid',method:options.method||'GET'});
    }
    if(method==='get'&&readError)throw Error('fixture-private-upstream-detail');
    const value=url.includes('/search?')?{result:{hits}}:url.includes('/content?')?document:ack;
    if(method==='post'&&transportFailure) throw Error('fixture-transport-lost');
    return {ok:upstreamStatus>=200&&upstreamStatus<300,status:upstreamStatus,json:async()=>{if(method==='post'&&malformedAck)throw Error('fixture-malformed-json');return value},arrayBuffer:async()=>Buffer.from(JSON.stringify(value),'utf8')};
  };
  makeHandlers(app,{env:{LEEWAY_CONTINUUM_API:'https://fixture.invalid',LEEWAY_WORKPLANE_CONTROL_TOKEN:controlToken}},URLSearchParams,fetch,Buffer,()=>Buffer.alloc(10));
  const res={status(code){status=code;return this},json(body){response=body;return this}};
  await handlers[method]({query:scope,body:{...scope,payload}},res);
  return {status,response,calls};
}

const cases=[
  ['exact read',{},200,2,'CONTINUUM_NOTEPAD_RUNTIME_FEDERATED',true],
  ['unrelated hit',{hits:[{title:'other',id:'wrong'}]},404,1,'CONTINUUM_NOTEPAD_NOT_FOUND',false],
  ['duplicate exact hits',{hits:[hit,{title,id:'r2'}]},409,1,'CONTINUUM_NOTEPAD_AMBIGUOUS',false],
  ['conflicting IDs',{hits:[{...hit,id:'r2'}]},409,1,'CONTINUUM_NOTEPAD_ID_CONFLICT',false],
  ['conflicting title and label',{hits:[{...hit,label:'other'}]},404,1,'CONTINUUM_NOTEPAD_NOT_FOUND',false],
  ['non-string label',{hits:[{...hit,label:42}]},404,1,'CONTINUUM_NOTEPAD_NOT_FOUND',false],
  ['blank record ID',{hits:[{title,recordId:' '}]},404,1,'CONTINUUM_NOTEPAD_NOT_FOUND',false],
  ['wrong document key',{document:{...doc,key:'tenant-b/workspace-a/agent-lee'}},502,2,'CONTINUUM_NOTEPAD_ENVELOPE_MISMATCH',false],
  ['wrong parent',{document:{...doc,parentCellRef:'other'}},502,2,'CONTINUUM_NOTEPAD_ENVELOPE_MISMATCH',false],
  ['wrong schema',{document:{...doc,schema:'other'}},502,2,'CONTINUUM_NOTEPAD_ENVELOPE_MISMATCH',false],
  ['array payload readback',{document:{...doc,payload:[]}},502,2,'CONTINUUM_NOTEPAD_ENVELOPE_MISMATCH',false],
  ['valid import ACK pending readback',{method:'post'},202,1,'CONTINUUM_NOTEPAD_IMPORT_ACKNOWLEDGED_READBACK_PENDING',false],
  ['import ACK missing ID',{method:'post',ack:{result:{}}},502,1,'CONTINUUM_NOTEPAD_IMPORT_ID_UNVERIFIED',false],
  ['import ACK conflicting ID',{method:'post',ack:{result:{recordId:'r1',id:'r2'}}},502,1,'CONTINUUM_NOTEPAD_IMPORT_ID_UNVERIFIED',false],
  ['array write denied',{method:'post',payload:[]},400,0,'CONTINUUM_NOTEPAD_INVALID_PAYLOAD',false]
];

for(const [name,input,status,count,state,hasPayload] of cases){
  test(name,async()=>{
    const result=await invoke(input);
    assert.equal(result.status,status);
    assert.equal(result.calls.length,count);
    assert.equal(result.response.state,state);
    assert.equal(Object.hasOwn(result.response,'payload'),hasPayload);
    if(state==='CONTINUUM_NOTEPAD_IMPORT_ID_UNVERIFIED'){
      assert.equal(result.response.effectState,'UNKNOWN_RECONCILE');
      assert.ok(result.response.requestId);
      assert.equal(result.response.safeToRetry,false);
    }
    if(status===202){
      assert.equal(result.response.recordId,'fixture-r1');
      assert.equal(result.response.safeToRetry,false);
      assert.ok(result.response.requestId);
    }
  });
}

for(const [name,input,status,effectState,count] of [
  ['missing token before import',{controlToken:''},503,'NOT_DISPATCHED',0],
  ['lost transport after import attempt',{transportFailure:true},503,'UNKNOWN_RECONCILE',1],
  ['malformed acknowledgement after import attempt',{malformedAck:true},503,'UNKNOWN_RECONCILE',1],
  ['non-OK upstream after import attempt',{upstreamStatus:409,ack:{private:'fixture-do-not-forward'}},409,'UNKNOWN_RECONCILE',1]
]){
  test(name,async()=>{
    const result=await invoke({method:'post',...input});
    assert.equal(result.status,status);
    assert.equal(result.calls.length,count);
    assert.equal(result.response.effectState,effectState);
    assert.equal(result.response.safeToRetry,false);
    assert.ok(result.response.requestId);
    assert.equal(result.response.key,key);
    assert.equal(result.response.parentCellRef,parentCellRef);
    assert.equal(Object.hasOwn(result.response,'upstream'),false);
    assert.equal(Object.hasOwn(result.response,'error'),false);
    if(count)assert.ok(result.calls[0].url.includes('requestId='+encodeURIComponent(result.response.requestId)));
  });
}

for(const [stage,method,count] of [['search','get',1],['content','get',2],['import','post',1]]){
  test('deny redirect at '+stage,async()=>{
    const result=await invoke({method,redirectStage:stage});
    assert.equal(result.status,503);
    assert.equal(result.calls.length,count);
    assert.ok(result.calls.every(call=>call.redirect==='error'));
    assert.equal(result.response.state,'CONTINUUM_RUNTIME_UNAVAILABLE');
    assert.equal(Object.hasOwn(result.response,'error'),false);
    if(method==='post'){
      assert.equal(result.response.effectState,'UNKNOWN_RECONCILE');
      assert.equal(result.response.safeToRetry,false);
      assert.ok(result.response.requestId);
    }
  });
}
test('read transport failure hides upstream detail',async()=>{
  const result=await invoke({readError:true});
  assert.equal(result.status,503);
  assert.equal(Object.hasOwn(result.response,'error'),false);
});
test('read non-OK response does not disclose upstream body',async()=>{
  const result=await invoke({upstreamStatus:403});
  assert.equal(result.status,403);
  assert.equal(Object.hasOwn(result.response,'upstream'),false);
});
