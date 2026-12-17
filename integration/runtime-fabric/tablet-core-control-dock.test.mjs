/*
LEEWAY HEADER — DO NOT REMOVE
REGION: LEEWAY.AGENT.TABLET.INTEGRATION.TEST
TAG: LEEWAY.TABLET.CORE.CONTROL.DOCK.CONTRACT.TEST.V1
5WH:
WHAT = Test that the core service dock is a user-initiated Tablet projection, not a second executor.
WHY = Prevent fabricated runtime readiness, duplicate device command routes, and hidden auto-start.
WHO = LeeWay Tablet reviewers under Creator and Standards.
WHERE = integration/runtime-fabric/tablet-core-control-dock.test.mjs.
WHEN = 2026-11-16.
HOW = Positive and negative static source assertions; no live service or physical device admission claim.
LICENSE = Existing repository terms; no new license asserted.
*/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {resolvePublishedAppSurface} from '../../apps/agent-tablet/src/mobileSurfacePolicy.mjs';

const root = new URL('../../', import.meta.url);
const read = p => readFileSync(new URL(p, root), 'utf8');
const dock = read('apps/agent-tablet/src/components/CoreServiceDock.tsx');
const app = read('apps/agent-tablet/src/App.tsx');
const home = read('apps/agent-tablet/src/components/AgentCommandCenter.tsx');
const assetUrl = read('apps/agent-tablet/src/assetUrl.ts');
const background = read('apps/agent-tablet/src/LeewayAgentVTBackground.tsx');
const settings = read('apps/agent-tablet/src/components/SettingsCenter.tsx');
const catalog = read('apps/agent-tablet/src/publishedApps.ts');
const preload = read('native/agent-vt/preload.cjs');
const native = read('native/agent-vt/main.cjs');

test('Tablet retains one Core application entrypoint and the original dormant dock authority boundary', () => {
  // a47f0865 intentionally removed the duplicate dock and renamed Creator Control.
  assert.match(app, /id: 'creatorControl' as const, label: 'LeeWay Core'/);
  assert.match(catalog, /id: 'creatorControl',[\s\S]{0,600}capabilityRef: 'leeway.creator-administrative-control'/);
  assert.doesNotMatch(app, /<CoreServiceDock\b/);
  assert.match(app, /const resolveAppSurface = window\.leewayNative\?\.resolveAppSurface/);
  assert.match(preload, /resolveAppSurface: \(appId, surface, launchOrigin\) => ipcRenderer\.invoke\('vt:resolve-app-surface'/);
  assert.match(native, /ipcMain\.handle\('vt:resolve-app-surface'[\s\S]{0,400}isTrustedTabletIpc\(event\)[\s\S]{0,400}authorizeNativeAppSurface/);
  assert.match(dock, /aria-label="Toggle LeeWay core service widget"/);
  assert.match(dock, /if \(await reauthorize\(\)\) setVisible\(true\)/);
  assert.match(dock, /if \(result\.state !== 'AUTHORIZED'\)/);
  assert.match(preload, /authorizeCoreSurface: \(\) => ipcRenderer\.invoke\('vt:authorize-core-surface'\)/);
  assert.match(dock, /onOpenSurface\(selected\.relatedTabletView!/);
});

test('source projection includes core authorities, sensory and compute surfaces', () => {
  for (const id of ['agent-lee','device-bridge','agent-skills','runtime','gpu','model-hub','continuum','brain','voice','vision','edge-rtc','seafile']) {
    assert.ok(dock.includes("id: '" + id + "'"), id);
  }
  assert.doesNotMatch(dock, /id: 'federate'/, 'federation is background-only and has no Tablet inspection tile');
  assert.match(dock, /LIVE SERVICE: NOT VERIFIED IN THIS TABLET SESSION/);
  assert.match(dock, /Studios and additional products enter only after core execution is qualified/);
});

test('no fabricated authority, automatic mic or device-command execution in dock', () => {
  assert.doesNotMatch(dock, /bridge\.call\(|getUserMedia\(|getDisplayMedia\(|navigator\.mediaDevices|fetch\(|eval\(|new Function/);
  assert.doesNotMatch(dock, /PRODUCTION_VERIFIED|VERITAS_ACCEPTED|execution: 'PASS'/);
  assert.doesNotMatch(home, /Runtime identity separately verified|System: Runtime observation active/);
});

test('taskbar owns core control, removes federation from the user surface, and supports overflow moves', () => {
  assert.match(app, /pinnedAppIds\.filter\(id => id !== 'desktop'\)\.filter\(isSurfaceAllowed\)/);
  assert.match(app, /if \(!preview\.url\) \{[\s\S]{0,200}return;/);
  assert.match(app, /id: 'creatorControl' as const, label: 'LeeWay Core'/);
  assert.match(app, /TABLET_APP_CATALOG/);
  assert.match(app, /AGENT TABLET APPLICATIONS/);
  assert.match(app, /text\/leeway-source/);
  assert.match(app, /leeway:move-to-taskbar/);
  assert.match(app, /id: 'modelHub'(?: as const)?/);
  assert.match(app, /label: 'Model Hub'/);
  assert.doesNotMatch(app, /label: 'Federated'/);
  assert.doesNotMatch(app, /title: 'LeeWay Federated'/);
  assert.match(home, /Move to Taskbar/);
  assert.match(home, /Pin, Keep on Desktop/);
});

test('public Tablet assets resolve beneath the active deployment base path', () => {
  assert.match(assetUrl, /new URL\(relativeAsset, document\.baseURI\)/);
  assert.match(app, /tabletAssetUrl\(appMeta\.image\)/);
  assert.match(home, /tabletAssetUrl\(app\.image\)/);
});

test('Vault and Background remain accessible through the published app layout and Settings', () => {
  // 327e0304 intentionally moved background to Settings and removed the floating Vault button.
  assert.match(app, /id: 'contentVault' as const, label: 'Vault'/);
  assert.match(app, /currentApp === 'contentVault'[\s\S]{0,100}<ContentVault/);
  assert.doesNotMatch(app, /aria-label="Open shared Content Vault"/);
  assert.match(app, /id: 'desktop' as const, label: 'Home', image: '\/app-icons\/home-button\.png'/);
  assert.match(app, /id: 'modelHub' as const, label: 'Model Hub', image: '\/app-icons\/model-hub-button\.png'/);
  assert.match(settings, /window\.dispatchEvent\(new CustomEvent\('leeway:open-background-settings'\)\)/);
  assert.match(background, /window\.addEventListener\('leeway:open-background-settings', openFromSettings\)/);
  assert.match(background, /window\.removeEventListener\('leeway:open-background-settings', openFromSettings\)/);
  assert.doesNotMatch(background, /aria-label="Change Background"/);
  assert.match(background, /max-h-\[calc\(100%_-_6rem\)\]/);
});

test('Creator Core requires existing authorized surface resolution and rejects browser preview',()=>{
  const core={id:'creatorControl',capabilityRef:'leeway.creator-administrative-control',url:'https://fixture.invalid/core/'};
  const hosted={state:'HOSTED_APPROVED',url:core.url,capabilityRef:core.capabilityRef,entitlement:'ACTIVE',sessionAuthorization:'AUTHORIZED',informationPersistence:'PERSISTED'};
  for(const surface of ['tablet','widget']){
    const preview=resolvePublishedAppSurface(core,surface,false,{...hosted,state:'BROWSER_PREVIEW'});
    assert.equal(preview.url,null);
    assert.equal(preview.state,'DENIED');
    assert.equal(preview.reason,'CREATOR_CORE_AUTHORIZED_RESOLUTION_REQUIRED');
    assert.equal(resolvePublishedAppSurface(core,surface,false,undefined).url,null);
    assert.equal(resolvePublishedAppSurface(core,surface,false,{...hosted,sessionAuthorization:'UNKNOWN'}).url,null);
    assert.equal(resolvePublishedAppSurface(core,surface,false,{...hosted,capabilityRef:'unrelated'}).url,null);
    assert.equal(resolvePublishedAppSurface(core,surface,false,{...hosted,entitlement:'REVOKED'}).url,null);
    assert.equal(resolvePublishedAppSurface(core,surface,false,hosted).state,'HOSTED_APPROVED');
  }
  const publicApp={id:'logistics',capabilityRef:'leeway.logistics',url:'https://fixture.invalid/map/'};
  assert.equal(resolvePublishedAppSurface(publicApp,'tablet',true,{state:'BROWSER_PREVIEW',url:publicApp.url}).state,'BROWSER_PREVIEW');
});
