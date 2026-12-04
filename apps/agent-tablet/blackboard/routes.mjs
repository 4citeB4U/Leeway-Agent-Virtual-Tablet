/* REGION: LEEWAY.MASTER_TABLET.BLACKBOARD.ROUTES
   TAG: LEEWAY.BLACKBOARD.SERVER_OWNER_ROUTES.v1
   WHAT: Server-side identity, owner-publish authorization, messaging, persistence, diagnostics and external-contributor feed for the original Master Tablet Blackboard.
   WHY: Client-side consent alone is insufficient; identity and publish authority must be verified by the original Tablet server and original Continuum route.
   WHO: LeeWay Industries / Creator-authorized engineering; OpenCode implementation lane.
   WHERE: apps/agent-tablet/blackboard/routes.mjs in 4citeB4U/Leeway-Agent-Virtual-Tablet.
   WHEN: 2026-12-04 UTC.
   HOW: Reuse the Tablet's existing callerBearer and same-origin execute-click guard; delegate persistence to the tested owner-publish primitive.
   AGENTS: BUILD TEST VERIFY. LICENSE: Existing repository terms preserved. */

import { createHash, timingSafeEqual } from 'node:crypto';
import { BLACKBOARD_CONTRACT, createBlackboardSession, createFilePendingStore, createOwnerPublish } from './owner-publish.mjs';

function hashToken(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function failure(code, extra = {}) {
  return { ok: false, state: code, ...extra };
}

function equalToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function noStore(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

/**
 * @param {object} options
 * @param {any} options.app Express application
 * @param {(req:any)=>string|null} options.callerBearer Existing Tablet owner-session verifier
 * @param {(req:any)=>boolean} [options.sameOriginIntent] Existing execute-click same-origin guard
 * @param {Record<string,string>} [options.workerBindings] tokenHash -> contributorId (server-side only)
 * @param {string} [options.externalToken] Authorized external-contributor feed token
 * @param {string} [options.publishUrl] Existing Continuum notepad route
 * @param {typeof globalThis.fetch} [options.publishFetch] Server-owned adapter for the existing Continuum route
 * @param {string} [options.continuationFile] Optional file-backed pending/dedup continuation store
 */
export function registerBlackboardRoutes({
  app,
  callerBearer,
  sameOriginIntent = () => false,
  workerBindings = {},
  externalToken = '',
  publishUrl = BLACKBOARD_CONTRACT.persistenceRoute,
  publishFetch = globalThis.fetch,
  continuationFile = ''
} = {}) {
  if (typeof app?.post !== 'function' || typeof callerBearer !== 'function') {
    throw new Error('BLACKBOARD_ROUTE_BINDING_REQUIRED');
  }

  const session = createBlackboardSession();
  const store = continuationFile ? createFilePendingStore(continuationFile) : null;
  const publisher = createOwnerPublish({ publishUrl, fetchImpl: publishFetch, store });

  // Trusted identity: derived from the verified bearer, never from a client field.
  function identityOf(req) {
    const bearer = callerBearer(req);
    if (!bearer) return null;
    const tokenHash = hashToken(bearer);
    return {
      bearer,
      tokenHash,
      contributorId: workerBindings[tokenHash] || `owner:${tokenHash.slice(0, 12)}`,
      authenticated: true
    };
  }

  function requireOwner(req, res) {
    const identity = identityOf(req);
    if (!identity) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="LeeWay-Blackboard"');
      res.status(401).json({ state: 'BLOCKED', reason: 'OWNER_SESSION_REQUIRED' });
      return null;
    }
    return identity;
  }

  function requirePublishAuthority(req, res, identity) {
    if (!sameOriginIntent(req)) {
      res.status(403).json({ state: 'BLOCKED', reason: 'EXPLICIT_SAME_ORIGIN_OWNER_INTENT_REQUIRED' });
      return false;
    }
    const consent = String(req.body?.consentToken ?? '');
    if (consent.trim().length < 8) {
      res.status(400).json({ state: 'BLOCKED', reason: 'EXPLICIT_OWNER_CONSENT_REQUIRED' });
      return false;
    }
    return true;
  }

  app.get('/api/blackboard/state', (req, res) => {
    noStore(res);
    if (!requireOwner(req, res)) return;
    return res.json({ ok: true, state: session.snapshot() });
  });

  app.get('/api/blackboard/diagnostics', (req, res) => {
    noStore(res);
    if (!requireOwner(req, res)) return;
    const state = session.snapshot();
    return res.json({
      ok: true,
      schema: 'leeway.blackboard.diagnostics.v1',
      contract: BLACKBOARD_CONTRACT,
      health: 'OBSERVED',
      revision: BLACKBOARD_CONTRACT.schema,
      presenceCount: state.presence.length,
      participants: state.presence.map(p => ({ contributorId: p.contributorId, seat: p.seat, state: p.state, status: p.status, updatedAt: p.updatedAt })),
      lastCommunication: state.messages[0]?.createdAt ?? null,
      assignments: state.collaboration.assignments,
      assistanceRequests: state.collaboration.assistanceRequests,
      blockers: state.collaboration.blockers,
      accomplishments: state.collaboration.accomplishments,
      dependencies: state.collaboration.dependencies,
      pathClaims: state.collaboration.pathClaims,
      externalGateway: String(process.env.LEEWAY_BLACKBOARD_GATEWAY_STATE || 'LOCAL_ONLY_NOT_EXTERNALLY_QUALIFIED'),
      messageCount: state.messages.length,
      acknowledgmentCount: state.acknowledgments.length,
      pendingWrites: publisher.pendingCount(),
      promotedWrites: publisher.seenCount(),
      evidenceFreshness: new Date().toISOString(),
      protectedState: 'OWNER_SESSION_REQUIRED',
      repairRoute: '/api/blackboard/replay'
    });
  });

  app.post('/api/blackboard/presence', (req, res) => {
    noStore(res);
    const identity = requireOwner(req, res);
    if (!identity) return;
    const seat = typeof req.body?.seat === 'string' ? req.body.seat.slice(0, 40) : 'UNASSIGNED';
    const capabilities = Array.isArray(req.body?.capabilities) ? req.body.capabilities.slice(0, 30).map(String) : [];
    const result = session.announce({ contributorId: identity.contributorId, seat, capabilities });
    return res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/blackboard/status', (req, res) => {
    noStore(res);
    const identity = requireOwner(req, res);
    if (!identity) return;
    const result = session.setStatus({
      contributorId: identity.contributorId,
      status: String(req.body?.status ?? ''),
      note: String(req.body?.note ?? '')
    });
    return res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/blackboard/disconnect', (req, res) => {
    noStore(res);
    const identity = requireOwner(req, res);
    if (!identity) return;
    const result = session.disconnect({ contributorId: identity.contributorId });
    return res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/blackboard/messages', (req, res) => {
    noStore(res);
    const identity = requireOwner(req, res);
    if (!identity) return;
    const to = typeof req.body?.to === 'string' ? req.body.to.slice(0, 80) : 'TEAM';
    const channel = typeof req.body?.channel === 'string' ? req.body.channel.slice(0, 40) : 'engineering';
    const text = String(req.body?.text ?? '');
    const result = session.post({ from: identity.contributorId, to, channel, text });
    return res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/blackboard/ack', (req, res) => {
    noStore(res);
    const identity = requireOwner(req, res);
    if (!identity) return;
    const messageId = String(req.body?.messageId ?? '');
    const result = session.acknowledge({ messageId, contributorId: identity.contributorId });
    return res.status(result.ok ? 200 : 400).json(result);
  });

  // Collaborative coordination. Records facts only; it never grants execution
  // authority and never overrides an original owner's authorization gate.
  app.post('/api/blackboard/collaboration', (req, res) => {
    noStore(res);
    const identity = requireOwner(req, res);
    if (!identity) return;
    const body = req.body ?? {};
    const id = identity.contributorId;
    let result;
    switch (String(body.action ?? '')) {
      case 'claim_assignment': result = session.claimAssignment({ assignmentId: body.assignmentId, contributorId: id, note: body.note }); break;
      case 'transfer_assignment': result = session.transferAssignment({ assignmentId: body.assignmentId, from: id, to: body.to, note: body.note }); break;
      case 'request_assistance': result = session.requestAssistance({ contributorId: id, assignmentId: body.assignmentId, need: body.need }); break;
      case 'report_blocker': result = session.reportBlocker({ contributorId: id, assignmentId: body.assignmentId, detail: body.detail }); break;
      case 'publish_accomplishment': result = session.publishAccomplishment({ contributorId: id, assignmentId: body.assignmentId, detail: body.detail, evidenceRef: body.evidenceRef }); break;
      case 'add_dependency': result = session.addDependency({ assignmentId: body.assignmentId, dependsOn: body.dependsOn }); break;
      case 'claim_path': result = session.claimPath({ contributorId: id, path: body.path }); break;
      case 'release_path': result = session.releasePath({ contributorId: id, path: body.path }); break;
      default: result = failure('COLLABORATION_ACTION_INVALID');
    }
    return res.status(result.ok ? 200 : 400).json(result);
  });

  // Persistence is a separate, explicit owner action. Client consent cannot
  // authorize it: the server verifies session + same-origin execute intent.
  app.post('/api/blackboard/publish', async (req, res) => {
    noStore(res);
    const identity = requireOwner(req, res);
    if (!identity) return;
    if (!requirePublishAuthority(req, res, identity)) return;
    const payload = {
      sharedBlackboard: {
        schema: 'leeway.blackboard.snapshot.v1',
        ownerBinding: identity.tokenHash.slice(0, 12),
        state: session.snapshot()
      }
    };
    const outcome = await publisher.publish({
      contributorId: identity.contributorId,
      consentToken: String(req.body.consentToken),
      kind: 'blackboard-snapshot',
      payload
    });
    return res.status(outcome.ok ? 200 : 503).json({ ok: outcome.ok, outcome });
  });

  app.post('/api/blackboard/replay', async (req, res) => {
    noStore(res);
    const identity = requireOwner(req, res);
    if (!identity) return;
    if (!sameOriginIntent(req)) return res.status(403).json({ state: 'BLOCKED', reason: 'EXPLICIT_SAME_ORIGIN_OWNER_INTENT_REQUIRED' });
    return res.json(await publisher.replayPending());
  });

  // Authorized external-contributor interface (ChatGPT) — fail closed when
  // no token is configured. It is a read feed plus a bounded reply route.
  function requireExternal(req, res) {
    if (!externalToken || !equalToken(String(req.headers['x-leeway-external-token'] ?? ''), externalToken)) {
      res.status(401).json({ state: 'BLOCKED', reason: 'EXTERNAL_CONTRIBUTOR_TOKEN_REQUIRED' });
      return false;
    }
    return true;
  }

  app.get('/api/blackboard/external/feed', (req, res) => {
    noStore(res);
    if (!requireExternal(req, res)) return;
    return res.json({ ok: true, feed: session.listMessages({}).slice(-50) });
  });

  app.post('/api/blackboard/external/reply', (req, res) => {
    noStore(res);
    if (!requireExternal(req, res)) return;
    if (!session.presenceOf('ChatGPT')) {
      session.announce({ contributorId: 'ChatGPT', seat: 'EXTERNAL_ADVISOR', capabilities: ['advisory', 'blocker-resolution'] });
    }
    const text = String(req.body?.text ?? '');
    const result = session.post({ from: 'ChatGPT', to: String(req.body?.to ?? 'TEAM').slice(0, 80), channel: 'external', text });
    return res.status(result.ok ? 200 : 400).json(result);
  });

  return { session, publisher, identityOf };
}
