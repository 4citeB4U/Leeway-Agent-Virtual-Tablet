/* REGION: LEEWAY.MASTER_TABLET.BLACKBOARD.OWNER_PUBLISH
   TAG: LEEWAY.BLACKBOARD.EXPLICIT_OWNER_PUBLISH.v1
   WHAT: Explicit-owner-consent persistence and worker messaging primitives for the original Master Tablet Blackboard.
   WHY: Preserve the existing safeguard against automatic promotion of unqualified local activity into Continuum while providing real presence, messaging, acknowledgment, deduplication and interruption recovery.
   WHO: LeeWay Industries / Creator-authorized engineering; OpenCode implementation lane (isolated new file).
   WHERE: apps/agent-tablet/blackboard/owner-publish.mjs in 4citeB4U/Leeway-Agent-Virtual-Tablet.
   WHEN: 2026-12-04 UTC.
   HOW: Inject the existing /api/continuum/notepad route as publisher; never write directly to storage; fail closed without explicit owner consent.
   AGENTS: BUILD TEST VERIFY. LICENSE: Existing repository terms preserved. */

import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const BLACKBOARD_CONTRACT = Object.freeze({
  schema: 'leeway.blackboard.session.v1',
  authority: '4citeB4U/Leeway-Agent-Virtual-Tablet',
  persistence: 'OWNER_EXPLICIT_PUBLISH_ONLY',
  persistenceRoute: '/api/continuum/notepad',
  safeguard: 'NO_AUTOMATIC_PROMOTION_OF_UNQUALIFIED_LOCAL_ACTIVITY'
});

export const WORKER_STATUSES = Object.freeze([
  'WORKING', 'AVAILABLE', 'BLOCKED', 'ASSISTING', 'AWAITING_ACKNOWLEDGMENT', 'DISCONNECTED'
]);

export function sha256(value) {
  const bytes = typeof value === 'string' ? value : JSON.stringify(value);
  return createHash('sha256').update(bytes, 'utf8').digest('hex');
}

function failure(code, extra = {}) {
  return { ok: false, state: code, promoted: false, ...extra };
}

/**
 * File-backed continuation store. It persists only pending envelopes and
 * deduplication keys for the SAME original Continuum route. It is not a
 * message database, receipt authority, or independent storage authority.
 */
export function createFilePendingStore(filePath) {
  if (typeof filePath !== 'string' || filePath.length === 0) throw new Error('PENDING_STORE_PATH_REQUIRED');
  function load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return {
        pending: Array.isArray(parsed?.pending) ? parsed.pending : [],
        seen: Array.isArray(parsed?.seen) ? parsed.seen : []
      };
    } catch (error) {
      if (error?.code === 'ENOENT') return { pending: [], seen: [] };
      throw error;
    }
  }
  function save(value) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temporary = `${filePath}.tmp-${process.pid}-${randomUUID()}`;
    fs.writeFileSync(temporary, JSON.stringify({ schema: 'leeway.blackboard.continuation.v1', ...value }), 'utf8');
    fs.renameSync(temporary, filePath);
  }
  return { load, save };
}

/**
 * Explicit owner publish gate. Every write requires an owner action token.
 * The token is an opaque action identifier, NOT a credential or secret.
 */
export function createOwnerPublish({
  publishUrl = BLACKBOARD_CONTRACT.persistenceRoute,
  fetchImpl = globalThis.fetch,
  now = () => new Date().toISOString(),
  store = null
} = {}) {
  const seen = new Map();
  const pending = new Map();
  const inFlight = new Map();
  if (store) {
    const restored = store.load();
    for (const item of restored.pending) if (item?.key && item?.body) pending.set(item.key, item);
    for (const item of restored.seen) if (Array.isArray(item) && item.length === 2) seen.set(item[0], item[1]);
  }
  function persist() {
    if (!store) return;
    store.save({ pending: [...pending.values()], seen: [...seen.entries()] });
  }
  persist();

  function envelope({ contributorId, consentToken, kind, payload }) {
    const payloadSha256 = sha256(payload ?? null);
    const key = `${contributorId}|${kind}|${payloadSha256}`;
    return {
      key,
      body: {
        schema: 'leeway.blackboard.owner-publish.v1',
        requestId: `blackboard-${randomUUID()}`,
        contributorId,
        kind,
        consent: 'EXPLICIT_OWNER_ACTION',
        consentToken,
        payload: payload ?? null,
        payloadSha256,
        requestedAt: now()
      }
    };
  }

  async function deliver(envelopeValue) {
    const response = await fetchImpl(publishUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(envelopeValue.body)
    });
    if (!response || response.ok !== true) {
      const status = response?.status ?? 0;
      throw Object.assign(new Error('PERSISTENCE_ROUTE_REJECTED'), { status });
    }
    let result = null;
    try { result = await response.json(); } catch { result = { state: 'RESPONSE_NOT_JSON' }; }
    return { ok: true, promoted: true, deduplicated: false, requestId: envelopeValue.body.requestId, payloadSha256: envelopeValue.body.payloadSha256, result };
  }

  async function publish({ contributorId, consentToken, kind = 'blackboard-message', payload } = {}) {
    if (typeof contributorId !== 'string' || contributorId.trim().length === 0) {
      return failure('CONTRIBUTOR_ID_REQUIRED');
    }
    if (typeof consentToken !== 'string' || consentToken.trim().length < 8) {
      return failure('EXPLICIT_OWNER_CONSENT_REQUIRED');
    }
    const value = envelope({ contributorId, consentToken, kind, payload });
    if (seen.has(value.key)) {
      return { ok: true, promoted: false, deduplicated: true, requestId: seen.get(value.key), payloadSha256: value.body.payloadSha256 };
    }
    if (inFlight.has(value.key)) {
      const shared = await inFlight.get(value.key);
      return {
        ok: shared.ok === true,
        promoted: false,
        deduplicated: true,
        requestId: shared.requestId ?? null,
        payloadSha256: value.body.payloadSha256,
        state: shared.ok === true ? 'IN_FLIGHT_DEDUPLICATED' : 'PUBLISH_PENDING_RECOVERABLE'
      };
    }
    const task = (async () => {
      try { return await deliver(value); }
      catch (error) { return { ok: false, __error: error, requestId: value.body.requestId }; }
    })();
    inFlight.set(value.key, task);
    const outcome = await task;
    inFlight.delete(value.key);
    if (outcome.__error) {
      pending.set(value.key, value);
      persist();
      return failure('PUBLISH_PENDING_RECOVERABLE', {
        requestId: value.body.requestId,
        payloadSha256: value.body.payloadSha256,
        reason: outcome.__error?.message ?? 'UNKNOWN_TRANSPORT_FAILURE'
      });
    }
    seen.set(value.key, outcome.requestId);
    pending.delete(value.key);
    persist();
    return outcome;
  }

  async function replayPending() {
    const results = [];
    for (const [key, value] of [...pending.entries()]) {
      try {
        const outcome = await deliver(value);
        seen.set(key, outcome.requestId);
        pending.delete(key);
        persist();
        results.push(outcome);
      } catch (error) {
        results.push(failure('REPLAY_STILL_PENDING', { requestId: value.body.requestId, reason: error?.message ?? 'UNKNOWN_TRANSPORT_FAILURE' }));
      }
    }
    return { ok: true, processed: results.length, remaining: pending.size, results };
  }

  return {
    publish,
    replayPending,
    pendingCount: () => pending.size,
    seenCount: () => seen.size
  };
}

/**
 * Worker presence, direct/team messaging and acknowledgment.
 * Posting never persists by itself; promotion requires createOwnerPublish.publish().
 */
export function createBlackboardSession({ now = () => new Date().toISOString(), idFactory = () => randomUUID() } = {}) {
  const presence = new Map();
  const messages = new Map();
  const acknowledgments = new Map();
  const assignments = new Map();
  const assistanceRequests = [];
  const blockers = [];
  const accomplishments = [];
  const dependencies = [];
  const pathClaims = new Map();

  function announce({ contributorId, seat, capabilities = [], status = 'AVAILABLE', note = '' } = {}) {
    if (typeof contributorId !== 'string' || contributorId.trim().length === 0) return failure('CONTRIBUTOR_ID_REQUIRED');
    if (!WORKER_STATUSES.includes(status)) return failure('WORKER_STATUS_INVALID');
    const previous = presence.get(contributorId);
    const record = {
      contributorId,
      seat: seat ?? previous?.seat ?? 'UNASSIGNED',
      capabilities: [...capabilities.length ? capabilities : (previous?.capabilities ?? [])],
      announcedAt: previous?.announcedAt ?? now(),
      updatedAt: now(),
      state: 'PRESENT',
      status,
      note: String(note).slice(0, 300)
    };
    presence.set(contributorId, record);
    return { ok: true, presence: record };
  }

  function setStatus({ contributorId, status, note = '' } = {}) {
    const current = presence.get(contributorId);
    if (!current) return failure('CONTRIBUTOR_NOT_PRESENT');
    if (!WORKER_STATUSES.includes(status)) return failure('WORKER_STATUS_INVALID');
    const record = { ...current, status, note: String(note).slice(0, 300), updatedAt: now() };
    presence.set(contributorId, record);
    return { ok: true, presence: record };
  }

  function disconnect({ contributorId } = {}) {
    const current = presence.get(contributorId);
    if (!current) return failure('CONTRIBUTOR_NOT_PRESENT');
    const record = { ...current, state: 'DISCONNECTED', status: 'DISCONNECTED', disconnectedAt: now(), updatedAt: now() };
    presence.set(contributorId, record);
    return { ok: true, presence: record };
  }

  function post({ from, to = 'TEAM', channel = 'engineering', text } = {}) {
    if (!presence.has(from) || presence.get(from).state !== 'PRESENT') return failure('SENDER_NOT_PRESENT');
    if (typeof text !== 'string' || text.trim().length === 0) return failure('MESSAGE_TEXT_REQUIRED');
    const id = `msg-${idFactory()}`;
    const record = {
      id,
      from,
      to,
      channel,
      text,
      createdAt: now(),
      bodySha256: sha256(text),
      acknowledgedBy: []
    };
    messages.set(id, record);
    return { ok: true, message: record };
  }

  function acknowledge({ messageId, contributorId } = {}) {
    const message = messages.get(messageId);
    if (!message) return failure('MESSAGE_NOT_FOUND');
    if (!presence.has(contributorId)) return failure('ACKNOWLEDGOR_NOT_PRESENT');
    const key = `${messageId}|${contributorId}`;
    if (acknowledgments.has(key)) {
      return { ok: true, deduplicated: true, acknowledgment: acknowledgments.get(key) };
    }
    const record = { messageId, contributorId, acknowledgedAt: now(), bodySha256: message.bodySha256 };
    acknowledgments.set(key, record);
    message.acknowledgedBy.push(contributorId);
    return { ok: true, deduplicated: false, acknowledgment: record };
  }

  function requirePresent(contributorId) {
    return presence.has(contributorId) && presence.get(contributorId).state !== 'DISCONNECTED';
  }

  // Collaboration never grants execution authority. It records coordination
  // facts that the original owners must still authorize separately.
  function claimAssignment({ assignmentId, contributorId, note = '' } = {}) {
    if (!requirePresent(contributorId)) return failure('CONTRIBUTOR_NOT_PRESENT');
    if (typeof assignmentId !== 'string' || assignmentId.trim().length === 0) return failure('ASSIGNMENT_ID_REQUIRED');
    const existing = assignments.get(assignmentId);
    if (existing && existing.contributorId !== contributorId) return failure('ASSIGNMENT_ALREADY_CLAIMED', { claimedBy: existing.contributorId });
    const record = { assignmentId, contributorId, state: existing?.state ?? 'CLAIMED', note: String(note).slice(0, 300), updatedAt: now() };
    assignments.set(assignmentId, record);
    return { ok: true, assignment: record, executionAuthorityGranted: false };
  }

  function transferAssignment({ assignmentId, from, to, note = '' } = {}) {
    if (!requirePresent(to)) return failure('RECIPIENT_NOT_PRESENT');
    const existing = assignments.get(assignmentId);
    if (!existing) return failure('ASSIGNMENT_NOT_FOUND');
    if (existing.contributorId !== from) return failure('ASSIGNMENT_OWNER_MISMATCH');
    const record = { ...existing, contributorId: to, state: 'TRANSFERRED', note: String(note).slice(0, 300), updatedAt: now() };
    assignments.set(assignmentId, record);
    return { ok: true, assignment: record, executionAuthorityGranted: false };
  }

  function requestAssistance({ contributorId, assignmentId = '', need = '' } = {}) {
    if (!requirePresent(contributorId)) return failure('CONTRIBUTOR_NOT_PRESENT');
    const record = { id: `assist-${idFactory()}`, contributorId, assignmentId: String(assignmentId).slice(0, 120), need: String(need).slice(0, 500), createdAt: now(), state: 'OPEN' };
    assistanceRequests.push(record);
    return { ok: true, request: record };
  }

  function reportBlocker({ contributorId, assignmentId = '', detail = '' } = {}) {
    if (!requirePresent(contributorId)) return failure('CONTRIBUTOR_NOT_PRESENT');
    const record = { id: `block-${idFactory()}`, contributorId, assignmentId: String(assignmentId).slice(0, 120), detail: String(detail).slice(0, 500), createdAt: now(), state: 'OPEN' };
    blockers.push(record);
    return { ok: true, blocker: record };
  }

  function publishAccomplishment({ contributorId, assignmentId = '', detail = '', evidenceRef = '' } = {}) {
    if (!requirePresent(contributorId)) return failure('CONTRIBUTOR_NOT_PRESENT');
    const record = { id: `done-${idFactory()}`, contributorId, assignmentId: String(assignmentId).slice(0, 120), detail: String(detail).slice(0, 500), evidenceRef: String(evidenceRef).slice(0, 300), createdAt: now() };
    accomplishments.push(record);
    return { ok: true, accomplishment: record };
  }

  function addDependency({ assignmentId, dependsOn } = {}) {
    if (typeof assignmentId !== 'string' || typeof dependsOn !== 'string') return failure('DEPENDENCY_IDS_REQUIRED');
    const record = { assignmentId, dependsOn, createdAt: now() };
    dependencies.push(record);
    return { ok: true, dependency: record };
  }

  function claimPath({ contributorId, path: claimedPath } = {}) {
    if (!requirePresent(contributorId)) return failure('CONTRIBUTOR_NOT_PRESENT');
    if (typeof claimedPath !== 'string' || claimedPath.trim().length === 0) return failure('PATH_REQUIRED');
    const owner = pathClaims.get(claimedPath);
    if (owner && owner !== contributorId) return failure('PATH_ALREADY_CLAIMED', { claimedBy: owner });
    pathClaims.set(claimedPath, contributorId);
    return { ok: true, path: claimedPath, claimedBy: contributorId };
  }

  function releasePath({ contributorId, path: releasedPath } = {}) {
    if (pathClaims.get(releasedPath) !== contributorId) return failure('PATH_CLAIM_OWNER_MISMATCH');
    pathClaims.delete(releasedPath);
    return { ok: true, path: releasedPath, released: true };
  }

  function collaborationSnapshot() {
    return {
      assignments: [...assignments.values()],
      assistanceRequests: [...assistanceRequests],
      blockers: [...blockers],
      accomplishments: [...accomplishments],
      dependencies: [...dependencies],
      pathClaims: [...pathClaims.entries()].map(([path, contributorId]) => ({ path, contributorId }))
    };
  }

  function listMessages({ to, channel, since } = {}) {
    return [...messages.values()].filter(m =>
      (!to || m.to === to) &&
      (!channel || m.channel === channel) &&
      (!since || m.createdAt >= since)
    );
  }

  function snapshot() {
    return {
      schema: BLACKBOARD_CONTRACT.schema,
      safeguard: BLACKBOARD_CONTRACT.safeguard,
      presence: [...presence.values()],
      messages: [...messages.values()],
      acknowledgments: [...acknowledgments.values()],
      collaboration: collaborationSnapshot()
    };
  }

  return {
    announce, setStatus, disconnect, post, acknowledge, listMessages, snapshot,
    claimAssignment, transferAssignment, requestAssistance, reportBlocker,
    publishAccomplishment, addDependency, claimPath, releasePath,
    collaborationSnapshot,
    presenceOf: id => presence.get(id) ?? null
  };
}
