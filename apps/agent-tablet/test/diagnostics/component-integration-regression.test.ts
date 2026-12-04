/*
LEEWAY HEADER — DO NOT REMOVE
REGION: LEEWAY.TABLET.DIAGNOSTICS.REGRESSION
TAG: LEEWAY.TABLET.DIAGNOSTICS.ZERO_WIDTH_AND_APP_BINDING.20261204
WHAT: Regression guards for the measured zero-width Diagnostics Matrix and the missing app argument in surface resolution.
WHY: The original Matrix rendered with width:0 because its root main is a flex item with no in-flow content, and the component omitted `app`, so Runtime decisions never entered the resolver's Runtime branch.
WHO: LeeWay Tablet diagnostics maintainer under Creator authorization.
WHERE: apps/agent-tablet/test/diagnostics/component-integration-regression.test.ts.
WHEN: 2026-12-04 UTC.
HOW: Read canonical source and assert the measured layout and binding contracts; run with tsx --test.
LICENSE: Repository terms; no new license asserted.
*/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDiagnosticsSurface, type DiagnosticsSurfaceConfig } from '../../src/diagnostics/surface';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const component = fs.readFileSync(path.join(root, 'src/components/OriginalDiagnosticsMatrix.tsx'), 'utf8');

const localConfig: DiagnosticsSurfaceConfig = {
  state: 'LOCAL_ADAPTER_AUTHORIZED',
  origin: 'http://127.0.0.1:8890',
  bodyId: 'pc-primary',
  matrixPath: '/diagnostics/matrix/matrix.html',
  observationVersion: 'obs-1'
};

test('resolver ignores a hosted decision when app is omitted (measured mismatch)', () => {
  const decision = {
    state: 'HOSTED_APPROVED', entitlement: 'ACTIVE', capabilityRef: 'leeway.diagnostics',
    sessionAuthorization: 'AUTHORIZED', informationPersistence: 'PERSISTED',
    serviceAvailability: 'AVAILABLE', adapterConnectivity: 'CONNECTED',
    url: 'https://diagnostics.example.test/tablet'
  } as never;
  const withoutApp = resolveDiagnosticsSurface({ config: localConfig, decision, queryBodyId: 'pc-primary' });
  assert.equal(withoutApp.source, 'LOCAL_ADAPTER_CONFIG');
  const withApp = resolveDiagnosticsSurface({
    config: localConfig, decision, queryBodyId: 'pc-primary',
    app: { id: 'diagnostics', capabilityRef: 'leeway.diagnostics' }
  });
  assert.equal(withApp.source, 'RUNTIME_DECISION');
  assert.equal(new URL(withApp.iframeSrc as string).origin, 'https://diagnostics.example.test');
});

test('component supplies the canonical diagnostics app to surface resolution', () => {
  assert.match(component, /diagnosticsApp/);
  assert.match(component, /resolveDiagnosticsSurface\(\{[\s\S]{0,400}\bapp:/);
});

test('authorized Matrix root is a flex item with nonzero width', () => {
  const line = component.split('\n').find(l => l.includes('aria-label="Original LeeWay Diagnostics Matrix"')) ?? '';
  for (const token of ['w-full', 'min-w-0', 'flex-1']) assert.ok(line.includes(token), `missing ${token}`);
});

test('Matrix surface retains the original proxy path and trusted-origin binding', () => {
  const surface = fs.readFileSync(path.join(root, 'src/diagnostics/surface.ts'), 'utf8');
  assert.match(surface, /\/diagnostics\/matrix\/matrix\.html/);
  assert.match(component, /leewayTrustedOrigins/);
});
