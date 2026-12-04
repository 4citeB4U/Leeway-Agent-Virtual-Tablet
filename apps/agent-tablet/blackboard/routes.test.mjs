import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerBlackboardRoutes } from './routes.mjs';

function fakeApp() {
  const routes = {};
  return {
    routes,
    get: (path, handler) => { routes[`GET ${path}`] = handler; },
    post: (path, handler) => { routes[`POST ${path}`] = handler; }
  };
}
function fakeRes() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(v) { this.body = v; return this; }
  };
}
function req(extra = {}) {
  return {
    headers: { authorization: 'Bearer good', origin: 'http://127.0.0.1:3000', 'x-leeway-user-intent': 'execute-click', ...(extra.headers ?? {}) },
    body: extra.body ?? {}
  };
}
function setup(overrides = {}) {
  const app = fakeApp();
  const bindings = { [createHash('sha256').update('good').digest('hex')]: 'OpenCode' };
  const api = registerBlackboardRoutes({
    app,
    callerBearer: r => (r.headers.authorization === 'Bearer good' ? 'good' : null),
    sameOriginIntent: r => r.headers.origin === 'http://127.0.0.1:3000' && r.headers['x-leeway-user-intent'] === 'execute-click',
    workerBindings: bindings,
    externalToken: 'external-test-token',
    ...overrides
  });
  return { app, api };
}

test('all owner routes fail closed without an authenticated bearer', async () => {
  const { app } = setup();
  const unauth = req({ headers: { authorization: '' } });
  for (const key of ['GET /api/blackboard/state', 'GET /api/blackboard/diagnostics', 'POST /api/blackboard/presence', 'POST /api/blackboard/messages', 'POST /api/blackboard/ack', 'POST /api/blackboard/publish', 'POST /api/blackboard/replay']) {
    const res = fakeRes();
    await app.routes[key](unauth, res);
    assert.equal(res.statusCode, 401, key);
    assert.equal(res.body.reason, 'OWNER_SESSION_REQUIRED', key);
  }
});

test('server derives identity from bearer, not from a client field', async () => {
  const { app, api } = setup();
  const res = fakeRes();
  await app.routes['POST /api/blackboard/presence'](req({ body: { contributorId: 'Forged', seat: 'A', capabilities: ['continuum'] } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.presence.contributorId, 'OpenCode');
  assert.notEqual(res.body.presence.contributorId, 'Forged');
  assert.equal(api.session.presenceOf('OpenCode').state, 'PRESENT');
});

test('messages and acknowledgments work with deduplication', async () => {
  const { app } = setup();
  await app.routes['POST /api/blackboard/presence'](req(), fakeRes());
  const sent = fakeRes();
  await app.routes['POST /api/blackboard/messages'](req({ body: { to: 'TEAM', text: 'Contract verified.' } }), sent);
  assert.equal(sent.statusCode, 200);
  const id = sent.body.message.id;
  const ack1 = fakeRes();
  const ack2 = fakeRes();
  await app.routes['POST /api/blackboard/ack'](req({ body: { messageId: id } }), ack1);
  await app.routes['POST /api/blackboard/ack'](req({ body: { messageId: id } }), ack2);
  assert.equal(ack1.body.deduplicated, false);
  assert.equal(ack2.body.deduplicated, true);
});

test('publish requires server-verified same-origin intent and consent', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return { ok: true, status: 200, json: async () => ({ state: 'DURABLE' }) }; };
  try {
    const { app } = setup();
    const noIntent = req({ headers: { 'x-leeway-user-intent': '' } });
    const a = fakeRes();
    await app.routes['POST /api/blackboard/publish'](noIntent, a);
    assert.equal(a.statusCode, 403);
    assert.equal(a.body.reason, 'EXPLICIT_SAME_ORIGIN_OWNER_INTENT_REQUIRED');
    const noConsent = req({ body: {} });
    const b = fakeRes();
    await app.routes['POST /api/blackboard/publish'](noConsent, b);
    assert.equal(b.statusCode, 400);
    assert.equal(b.body.reason, 'EXPLICIT_OWNER_CONSENT_REQUIRED');
    assert.equal(calls, 0);
    const authorized = req({ body: { consentToken: 'owner-action-route-001' } });
    const c = fakeRes();
    await app.routes['POST /api/blackboard/publish'](authorized, c);
    assert.equal(c.statusCode, 200);
    assert.equal(c.body.ok, true);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('publish uses the server-owned Continuum adapter and binds the snapshot to SHARED_BLACKBOARD', async () => {
  const deliveries = [];
  const publishFetch = async (url, init) => {
    deliveries.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ state: 'CONTINUUM_NOTEPAD_RUNTIME_FEDERATED_DURABLE' }) };
  };
  const { app } = setup({ publishFetch });
  await app.routes['POST /api/blackboard/presence'](req({ body: { seat: 'A' } }), fakeRes());
  const response = fakeRes();
  await app.routes['POST /api/blackboard/publish'](req({ body: { consentToken: 'owner-action-adapter-001' } }), response);
  assert.equal(response.statusCode, 200);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].url, '/api/continuum/notepad');
  assert.equal(deliveries[0].body.payload.sharedBlackboard.schema, 'leeway.blackboard.snapshot.v1');
  assert.equal(deliveries[0].body.payload.sharedBlackboard.state.presence[0].contributorId, 'OpenCode');
});

test('worker status is server-derived and visible in diagnostics', async () => {
  const { app } = setup();
  await app.routes['POST /api/blackboard/presence'](req({ body: { seat: 'A', capabilities: ['integration'] } }), fakeRes());
  const changed = fakeRes();
  await app.routes['POST /api/blackboard/status'](req({ body: { status: 'ASSISTING', note: 'helping Codex with registration reconciliation' } }), changed);
  assert.equal(changed.statusCode, 200);
  assert.equal(changed.body.presence.status, 'ASSISTING');
  const invalid = fakeRes();
  await app.routes['POST /api/blackboard/status'](req({ body: { status: 'INVENTED' } }), invalid);
  assert.equal(invalid.statusCode, 400);
  const diagnostics = fakeRes();
  await app.routes['GET /api/blackboard/diagnostics'](req(), diagnostics);
  assert.equal(diagnostics.body.participants[0].contributorId, 'OpenCode');
  assert.equal(diagnostics.body.participants[0].status, 'ASSISTING');
});

test('diagnostics expose real counters and external interface fails closed', async () => {
  const { app } = setup();
  const diagnostics = fakeRes();
  await app.routes['GET /api/blackboard/diagnostics'](req(), diagnostics);
  assert.equal(diagnostics.statusCode, 200);
  assert.equal(diagnostics.body.health, 'OBSERVED');
  assert.equal(typeof diagnostics.body.pendingWrites, 'number');
  const denied = fakeRes();
  await app.routes['GET /api/blackboard/external/feed'](req({ headers: { 'x-leeway-external-token': 'wrong' } }), denied);
  assert.equal(denied.statusCode, 401);
  const allowed = fakeRes();
  await app.routes['GET /api/blackboard/external/feed'](req({ headers: { 'x-leeway-external-token': 'external-test-token' } }), allowed);
  assert.equal(allowed.statusCode, 200);
  const reply = fakeRes();
  await app.routes['POST /api/blackboard/external/reply'](req({ headers: { 'x-leeway-external-token': 'external-test-token' }, body: { text: 'External advisory note.' } }), reply);
  assert.equal(reply.body.message.from, 'ChatGPT');
});
