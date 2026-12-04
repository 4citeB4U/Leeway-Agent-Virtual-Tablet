import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BLACKBOARD_CONTRACT, WORKER_STATUSES, createBlackboardSession, createFilePendingStore, createOwnerPublish, sha256 } from './owner-publish.mjs';

function okResponse(value = { state: 'CONTINUUM_NOTEPAD_RUNTIME_FEDERATED_DURABLE' }) {
  return { ok: true, status: 200, json: async () => value };
}

test('contract preserves the no-automatic-promotion safeguard', () => {
  assert.equal(BLACKBOARD_CONTRACT.persistence, 'OWNER_EXPLICIT_PUBLISH_ONLY');
  assert.match(BLACKBOARD_CONTRACT.safeguard, /NO_AUTOMATIC_PROMOTION/);
  assert.equal(BLACKBOARD_CONTRACT.persistenceRoute, '/api/continuum/notepad');
});

test('publish fails closed without explicit owner consent and performs no fetch', async () => {
  let calls = 0;
  const publisher = createOwnerPublish({
    fetchImpl: async () => { calls += 1; return okResponse(); }
  });
  const noToken = await publisher.publish({ contributorId: 'OpenCode', payload: { text: 'x' } });
  const shortToken = await publisher.publish({ contributorId: 'OpenCode', consentToken: 'short', payload: { text: 'x' } });
  assert.equal(noToken.state, 'EXPLICIT_OWNER_CONSENT_REQUIRED');
  assert.equal(shortToken.state, 'EXPLICIT_OWNER_CONSENT_REQUIRED');
  assert.equal(noToken.promoted, false);
  assert.equal(calls, 0);
});

test('publish sends one bounded owner-consent envelope with exact payload hash', async () => {
  const seen = [];
  const publisher = createOwnerPublish({
    fetchImpl: async (url, init) => {
      seen.push({ url, init, body: JSON.parse(init.body) });
      return okResponse({ state: 'DURABLE', recordId: 'record-1' });
    }
  });
  const payload = { text: 'Creator teaching: measure both hashes before asserting drift.' };
  const outcome = await publisher.publish({ contributorId: 'OpenCode', consentToken: 'owner-action-001', kind: 'teaching', payload });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.promoted, true);
  assert.equal(outcome.payloadSha256, sha256(payload));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, '/api/continuum/notepad');
  assert.equal(seen[0].init.method, 'POST');
  assert.equal(seen[0].init.headers['content-type'], 'application/json');
  assert.equal(seen[0].body.consent, 'EXPLICIT_OWNER_ACTION');
  assert.equal(seen[0].body.contributorId, 'OpenCode');
  assert.match(seen[0].body.requestId, /^blackboard-/);
  assert.equal(seen[0].body.payloadSha256, createHash('sha256').update(JSON.stringify(payload)).digest('hex'));
});

test('identical owner publish is deduplicated without a second fetch', async () => {
  let calls = 0;
  const publisher = createOwnerPublish({ fetchImpl: async () => { calls += 1; return okResponse(); } });
  const args = { contributorId: 'Copilot', consentToken: 'owner-action-002', kind: 'blocker', payload: { text: 'device registry unbound' } };
  const first = await publisher.publish(args);
  const second = await publisher.publish(args);
  assert.equal(calls, 1);
  assert.equal(second.deduplicated, true);
  assert.equal(second.promoted, false);
  assert.equal(second.requestId, first.requestId);
});

test('transport failure is recoverable and replay persists the envelope', async () => {
  let calls = 0;
  const publisher = createOwnerPublish({
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) throw new Error('ECONNREFUSED');
      return okResponse({ state: 'DURABLE' });
    }
  });
  const first = await publisher.publish({ contributorId: 'Codex', consentToken: 'owner-action-003', payload: { text: 'device enrollment evidence' } });
  assert.equal(first.state, 'PUBLISH_PENDING_RECOVERABLE');
  assert.equal(publisher.pendingCount(), 1);
  const replay = await publisher.replayPending();
  assert.equal(replay.processed, 1);
  assert.equal(replay.remaining, 0);
  assert.equal(replay.results[0].promoted, true);
  assert.equal(publisher.pendingCount(), 0);
});

test('session supports presence, direct and team messages, and deduplicated acknowledgment', () => {
  const session = createBlackboardSession({ idFactory: (() => { let i = 0; return () => `fixed-${++i}`; })() });
  assert.equal(session.announce({ contributorId: 'OpenCode', seat: 'A', capabilities: ['continuum'] }).ok, true);
  assert.equal(session.announce({ contributorId: 'Copilot', seat: 'C' }).ok, true);
  assert.equal(session.announce({ contributorId: 'Codex', seat: 'B' }).ok, true);
  const team = session.post({ from: 'OpenCode', to: 'TEAM', text: 'Blackboard contract ready for review.' });
  assert.equal(team.ok, true);
  assert.equal(team.message.id, 'msg-fixed-1');
  const direct = session.post({ from: 'Copilot', to: 'Codex', text: 'Please provide the sanitized registry ref.' });
  assert.equal(direct.ok, true);
  const ack1 = session.acknowledge({ messageId: team.message.id, contributorId: 'Copilot' });
  const ack2 = session.acknowledge({ messageId: team.message.id, contributorId: 'Copilot' });
  assert.equal(ack1.ok, true);
  assert.equal(ack2.deduplicated, true);
  assert.equal(session.listMessages({ to: 'Codex' }).length, 1);
  assert.equal(session.listMessages({ to: 'TEAM' }).length, 1);
  assert.equal(session.snapshot().messages[0].acknowledgedBy[0], 'Copilot');
});

test('posting a message never promotes it to Continuum automatically', () => {
  let persistenceCalls = 0;
  const publisher = createOwnerPublish({ fetchImpl: async () => { persistenceCalls += 1; return okResponse(); } });
  const session = createBlackboardSession();
  session.announce({ contributorId: 'Creator', seat: 'HUMAN_AUTHORITY' });
  const message = session.post({ from: 'Creator', text: 'Teach Agent Lee the canonical hash rule.' });
  assert.equal(message.ok, true);
  assert.equal(persistenceCalls, 0);
  assert.equal(publisher.seenCount(), 0);
});

test('file-backed continuation survives a new publisher instance and preserves dedup', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'leeway-blackboard-'));
  const file = join(directory, 'continuation.json');
  const store = createFilePendingStore(file);
  let calls = 0;
  const failing = () => { calls += 1; throw new Error('INTERRUPTED'); };
  const succeeding = async () => { calls += 1; return okResponse({ state: 'DURABLE' }); };
  const args = { contributorId: 'Codex', consentToken: 'owner-action-restart-001', kind: 'blocker', payload: { text: 'device enrollment pending' } };

  const before = createOwnerPublish({ store, fetchImpl: failing });
  const pending = await before.publish(args);
  assert.equal(pending.state, 'PUBLISH_PENDING_RECOVERABLE');
  assert.match(readFileSync(file, 'utf8'), /leeway.blackboard.continuation.v1/);

  // Simulated process restart: a fresh publisher reads the same continuation file.
  const after = createOwnerPublish({ store, fetchImpl: succeeding });
  assert.equal(after.pendingCount(), 1);
  const replay = await after.replayPending();
  assert.equal(replay.remaining, 0);
  assert.equal(replay.results[0].promoted, true);

  const third = createOwnerPublish({ store, fetchImpl: succeeding });
  const duplicate = await third.publish(args);
  assert.equal(duplicate.deduplicated, true);
  assert.equal(duplicate.promoted, false);
  assert.equal(calls, 2);
});

test('collaboration records claims, assistance, blockers, accomplishments and path conflicts', () => {
  const session = createBlackboardSession();
  session.announce({ contributorId: 'OpenCode', seat: 'A' });
  session.announce({ contributorId: 'Copilot', seat: 'C' });
  assert.equal(session.claimAssignment({ assignmentId: 'BB-01', contributorId: 'OpenCode', note: 'diagnostics binding' }).ok, true);
  assert.equal(session.claimAssignment({ assignmentId: 'BB-01', contributorId: 'Copilot' }).state, 'ASSIGNMENT_ALREADY_CLAIMED');
  assert.equal(session.requestAssistance({ contributorId: 'Copilot', assignmentId: 'BB-01', need: 'owner session binding' }).ok, true);
  assert.equal(session.reportBlocker({ contributorId: 'Codex', assignmentId: 'BB-02', detail: 'gateway unbound' }).state, 'CONTRIBUTOR_NOT_PRESENT');
  session.announce({ contributorId: 'Codex', seat: 'B' });
  assert.equal(session.reportBlocker({ contributorId: 'Codex', assignmentId: 'BB-02', detail: 'gateway unbound' }).ok, true);
  assert.equal(session.publishAccomplishment({ contributorId: 'OpenCode', assignmentId: 'BB-01', detail: 'panel connected', evidenceRef: 'registry' }).ok, true);
  assert.equal(session.addDependency({ assignmentId: 'BB-02', dependsOn: 'BB-01' }).ok, true);
  assert.equal(session.claimPath({ contributorId: 'OpenCode', path: 'apps/agent-tablet/server.ts' }).ok, true);
  assert.equal(session.claimPath({ contributorId: 'Copilot', path: 'apps/agent-tablet/server.ts' }).state, 'PATH_ALREADY_CLAIMED');
  assert.equal(session.releasePath({ contributorId: 'OpenCode', path: 'apps/agent-tablet/server.ts' }).ok, true);
  const snapshot = session.snapshot();
  assert.equal(snapshot.collaboration.assignments[0].contributorId, 'OpenCode');
  assert.equal(snapshot.collaboration.assistanceRequests.length, 1);
  assert.equal(snapshot.collaboration.blockers.length, 1);
  assert.equal(snapshot.collaboration.accomplishments.length, 1);
  assert.equal(snapshot.collaboration.dependencies.length, 1);
  assert.equal(snapshot.collaboration.pathClaims.length, 0);
});

test('corrupted continuation file fails closed and can be reinitialized', () => {
  const directory = mkdtempSync(join(tmpdir(), 'leeway-blackboard-corrupt-'));
  const file = join(directory, 'continuation.json');
  writeFileSync(file, '{not valid json');
  const store = createFilePendingStore(file);
  assert.throws(() => store.load(), SyntaxError);
  const recovered = createFilePendingStore(join(directory, 'continuation-recovered.json'));
  assert.deepEqual(recovered.load(), { pending: [], seen: [] });
  recovered.save({ pending: [], seen: [] });
  assert.match(readFileSync(join(directory, 'continuation-recovered.json'), 'utf8'), /leeway.blackboard.continuation.v1/);
  assert.equal(readdirSync(directory).filter(n => n.includes('.tmp-')).length, 0);
});

test('simultaneous identical submissions result in one promoted write', async () => {
  let calls = 0;
  const publisher = createOwnerPublish({ fetchImpl: async () => { calls += 1; await Promise.resolve(); return okResponse(); } });
  const args = { contributorId: 'Copilot', consentToken: 'owner-action-parallel-001', payload: { text: 'parallel submission' } };
  const results = await Promise.all([publisher.publish(args), publisher.publish(args), publisher.publish(args)]);
  assert.equal(calls, 1);
  assert.equal(results.filter(r => r.promoted).length, 1);
  assert.equal(results.filter(r => r.deduplicated).length, 2);
});

test('worker status states are constrained and visible in snapshot', () => {
  assert.deepEqual([...WORKER_STATUSES], ['WORKING', 'AVAILABLE', 'BLOCKED', 'ASSISTING', 'AWAITING_ACKNOWLEDGMENT', 'DISCONNECTED']);
  const session = createBlackboardSession();
  session.announce({ contributorId: 'OpenCode', seat: 'A', status: 'WORKING', note: 'Blackboard integration' });
  assert.equal(session.setStatus({ contributorId: 'OpenCode', status: 'BLOCKED', note: 'awaiting owner session' }).presence.status, 'BLOCKED');
  assert.equal(session.setStatus({ contributorId: 'OpenCode', status: 'INVENTED' }).state, 'WORKER_STATUS_INVALID');
  assert.equal(session.snapshot().presence[0].status, 'BLOCKED');
});

test('negative paths reject unknown senders, empty text and disconnected contributors', () => {
  const session = createBlackboardSession();
  assert.equal(session.post({ from: 'Unknown', text: 'hello' }).state, 'SENDER_NOT_PRESENT');
  session.announce({ contributorId: 'OpenCode', seat: 'A' });
  assert.equal(session.post({ from: 'OpenCode', text: '  ' }).state, 'MESSAGE_TEXT_REQUIRED');
  assert.equal(session.acknowledge({ messageId: 'missing', contributorId: 'OpenCode' }).state, 'MESSAGE_NOT_FOUND');
  assert.equal(session.disconnect({ contributorId: 'OpenCode' }).presence.state, 'DISCONNECTED');
  assert.equal(session.post({ from: 'OpenCode', text: 'after disconnect' }).state, 'SENDER_NOT_PRESENT');
});
