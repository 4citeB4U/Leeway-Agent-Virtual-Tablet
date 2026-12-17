/*
LEEWAY HEADER — DO NOT REMOVE
REGION: LEEWAY.TABLET.CONTINUUM.ADMISSION
TAG: MAC.R072F2D.NOTEPAD.SCOPED.ADMISSION
WHAT: Validate Notepad caller and operation-specific grants.
WHY: Prevent server-held credentials from replacing caller authority.
WHO: MAC outside engineering support.
WHERE: Original Tablet Runtime integration.
WHEN: 2026-12-17.
HOW: Trusted injected identity and current grant verification.
BOUNDARY: Adapter candidate only. No grant issuer, token issuer,
          production authority or Veritas decision originates here.
*/

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

const OPERATIONS = new Set(['read', 'import']);

function validId(value) {
  return typeof value === 'string' && ID.test(value);
}

function deny(reason) {
  return Object.freeze({
    admitted: false,
    reason
  });
}

function validResource(value) {
  return value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    validId(value.employerId) &&
    validId(value.workspaceId) &&
    validId(value.agentId);
}

function sameResource(left, right) {
  return validResource(left) &&
    validResource(right) &&
    left.employerId === right.employerId &&
    left.workspaceId === right.workspaceId &&
    left.agentId === right.agentId;
}

function validExpiry(expiresAt, now) {
  return Number.isSafeInteger(expiresAt) &&
    expiresAt > Math.floor(now / 1000);
}

export function createTabletNotepadAdmission({
  verifyOriginalCaller,
  verifyOriginalOperationGrant,
  clock = Date.now
} = {}) {

  // Dependencies must originate from the trusted Runtime
  // host composition, never from an HTTP request body.

  const bound =
    typeof verifyOriginalCaller === 'function' &&
    typeof verifyOriginalOperationGrant === 'function' &&
    typeof clock === 'function';

  async function admit({
    bearer,
    operation,
    resource
  } = {}) {

    if (
      typeof bearer !== 'string' ||
      bearer.length < 32 ||
      bearer.length > 8192 ||
      !/^[A-Za-z0-9._~+/=-]+$/.test(bearer)
    ) {
      return deny('CALLER_CREDENTIAL_REQUIRED');
    }

    if (!OPERATIONS.has(operation)) {
      return deny('NOTEPAD_OPERATION_INVALID');
    }

    if (!validResource(resource)) {
      return deny('NOTEPAD_RESOURCE_INVALID');
    }

    if (!bound) {
      return deny('ORIGINAL_AUTHORITY_UNBOUND');
    }

    const requested = Object.freeze({
      employerId: resource.employerId,
      workspaceId: resource.workspaceId,
      agentId: resource.agentId
    });

    try {

      // This callback must cryptographically verify the
      // original Zitadel identity and current session.
      // A decoded JWT alone is not sufficient.

      const identity = await verifyOriginalCaller({
        bearer
      });

      if (
        identity?.verified !== true ||
        identity?.sessionActive !== true ||
        !validId(identity.subjectRef) ||
        !validId(identity.sessionRef) ||
        !validExpiry(identity.expiresAt, clock())
      ) {
        return deny('CALLER_IDENTITY_NOT_VERIFIED');
      }

      const subjectRef = identity.subjectRef;
      const sessionRef = identity.sessionRef;
      const identityExpiry = identity.expiresAt;

      // The original Runtime grant verifier must check
      // current authority and revocation state. Caller
      // supplied tenant claims cannot create permission.

      const grant = await verifyOriginalOperationGrant({
        bearer,
        subjectRef,
        sessionRef,
        operation,
        resource: requested
      });

      if (
        grant?.verified !== true ||
        grant?.active !== true ||
        grant?.revoked !== false ||
        !validId(grant.grantRef) ||
        grant.subjectRef !== subjectRef ||
        grant.sessionRef !== sessionRef ||
        grant.operation !== operation
      ) {
        return deny('ORIGINAL_OPERATION_GRANT_DENIED');
      }

      if (!sameResource(grant.resource, requested)) {
        return deny('NOTEPAD_RESOURCE_SCOPE_DENIED');
      }

      const finalTime = clock();

      if (
        !validExpiry(identityExpiry, finalTime) ||
        !validExpiry(grant.expiresAt, finalTime)
      ) {
        return deny('NOTEPAD_ADMISSION_EXPIRED');
      }

      return Object.freeze({
        admitted: true,
        subjectRef,
        sessionRef,
        grantRef: grant.grantRef,
        operation,
        resource: requested,
        expiresAt: Math.min(
          identityExpiry,
          grant.expiresAt
        )
      });

    } catch {
      // Do not return bearer credentials, upstream
      // exceptions or private authorization details.
      return deny('ORIGINAL_AUTHORITY_UNAVAILABLE');
    }
  }

  return Object.freeze({admit});
}