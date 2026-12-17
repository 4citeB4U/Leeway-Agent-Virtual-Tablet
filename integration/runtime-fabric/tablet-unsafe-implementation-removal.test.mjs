/*
LEEWAY HEADER — DO NOT REMOVE
REGION: LEEWAY.TABLET.SECURITY
TAG: MAC.R072F1.UNSAFE_IMPLEMENTATION_REMOVAL
WHAT: Reject unsafe legacy backend implementations.
WHY: Prevent repository mutation and unrestricted export.
WHO: MAC outside engineering support.
WHERE: Tablet integration regression tests.
WHEN: 2026-12-17.
HOW: Inspect original source and execute blocked handlers.
*/
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source = readFileSync(
  new URL('../../apps/agent-tablet/server.ts', import.meta.url),
  'utf8'
);

test('Request-derived GitHub shell implementation is absent', () => {
  assert.doesNotMatch(source, /const authRemote\s*=/);
  assert.doesNotMatch(source, /execAsync\('git add -A'\)/);
  assert.doesNotMatch(source, /execAsync\('git branch -M main'\)/);
  assert.doesNotMatch(source, /execAsync\('git push -u origin main'\)/);
});

test('Unrestricted source archive implementation is absent', () => {
  assert.doesNotMatch(source, /spawn\('tar'/);
  assert.doesNotMatch(source, /leeway_digital_workforce_source\.tar\.gz/);
});

for (const [method, route, reason] of [
  ['post', '/api/github/push',
   'ORIGINAL_GITHUB_PUBLICATION_AUTHORITY_UNBOUND'],
  ['get', '/api/download/repo-archive',
   'ORIGINAL_ARTIFACT_EXPORT_AUTHORITY_UNBOUND']
]) {
  test(route + ' fails closed even without outer guard', () => {
    const start = source.indexOf(
      `app.${method}('${route}',`
    );
    assert.ok(start >= 0);
    const end = source.indexOf('\n});', start) + 4;
    assert.ok(end > start);

    let handler;
    const app = {
      [method](_path, fn) {
        handler = fn;
      }
    };

    new Function('app', source.slice(start, end))(app);

    let status;
    let body;
    const res = {
      setHeader() {},
      status(value) {
        status = value;
        return this;
      },
      json(value) {
        body = value;
        return this;
      }
    };

    handler({}, res);
    assert.equal(status, 503);
    assert.equal(body.reason, reason);
  });
}