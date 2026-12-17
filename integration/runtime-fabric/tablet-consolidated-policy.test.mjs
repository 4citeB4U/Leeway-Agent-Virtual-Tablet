/*
LEEWAY HEADER - DO NOT REMOVE
REGION: LEEWAY.TABLET.INTEGRATION
TAG: MAC.R072D1.CONSOLIDATED_POLICY
WHAT: Verify reconciled original policy behavior.
WHY: Preserve Creator authorization and Logistics V2.
WHO: MAC outside engineering support.
WHERE: Tablet integration test suite.
WHEN: 2026-12-17.
HOW: Pure behavioral tests using synthetic URLs.
LICENSE: Existing repository terms.
*/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  tabletSurfaceUrl,
  resolvePublishedAppSurface
} from '../../apps/agent-tablet/src/mobileSurfacePolicy.mjs';

const raw = 'https://fixture.invalid/map#lat=41&lon=-87&hud=full&hv=1&ui=inspector';

test('Creator browser preview is denied by app identity', () => {
  const app = {
    id: 'creatorControl',
    url: 'https://fixture.invalid/'
  };
  const result = resolvePublishedAppSurface(
    app, 'tablet', true, { state: 'BROWSER_PREVIEW' }
  );
  assert.equal(result.state, 'DENIED');
  assert.equal(result.url, null);
});

test('Creator browser preview is denied by capability identity', () => {
  const app = {
    id: 'other',
    capabilityRef: 'leeway.creator-administrative-control',
    url: 'https://fixture.invalid/'
  };
  const result = resolvePublishedAppSurface(
    app, 'tablet', false, { state: 'BROWSER_PREVIEW' }
  );
  assert.equal(result.state, 'DENIED');
  assert.equal(result.url, null);
});

test('Logistics V2 preserves coordinates in compact and full Tablet views', () => {
  for (const compact of [true, false]) {
    const result = new URL(
      tabletSurfaceUrl(raw, 'logistics', 'tablet', compact)
    );
    const state = new URLSearchParams(result.hash.slice(1));
    assert.equal(state.get('hud'), 'minimal');
    assert.equal(state.get('hv'), '0');
    assert.equal(state.get('lat'), '41');
    assert.equal(state.get('lon'), '-87');
    assert.equal(state.has('ui'), false);
  }
});

test('Non-Tablet Logistics deep link stays intact', () => {
  const result = new URL(
    tabletSurfaceUrl(raw, 'logistics', 'desktop', false)
  );
  assert.equal(result.hash, new URL(raw).hash);
});

test('Ordinary browser preview does not claim authorization', () => {
  const result = resolvePublishedAppSurface(
    { id: 'logistics', url: raw },
    'tablet',
    true,
    { state: 'BROWSER_PREVIEW' }
  );
  assert.equal(result.state, 'BROWSER_PREVIEW');
  assert.equal(result.reason, 'BROWSER_PREVIEW_NO_AUTHORITY');
  assert.equal(result.sessionAuthorization, 'UNKNOWN');
});

test('Absent resolver remains unavailable', () => {
  const result = resolvePublishedAppSurface(
    { id: 'creatorControl' }, 'tablet', true, null
  );
  assert.equal(result.state, 'UNAVAILABLE');
  assert.equal(result.url, null);
});
