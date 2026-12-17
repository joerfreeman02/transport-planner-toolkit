import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertReviewedCandidate } from './assert-reviewed-candidate.mjs';

export function assertReleaseTarget(operation, sha, manifest) {
  assertReviewedCandidate(manifest.candidateSha, manifest);
  assert.match(manifest.rollbackApplicationSha ?? '', /^[0-9a-f]{40}$/);
  assert.notEqual(manifest.rollbackApplicationSha, manifest.candidateSha);
  assert.ok(['release', 'rollback'].includes(operation), 'Unsupported release operation');
  assert.equal(sha, operation === 'release' ? manifest.candidateSha : manifest.rollbackApplicationSha,
    'Application target does not match the reviewed operation');
}

export function assertQualifiedRollback(lifecycle, manifest) {
  assert.equal(lifecycle.schema, 'atlas-national-lifecycle-rehearsal-v1');
  assert.equal(lifecycle.state, 'passed');
  assert.equal(lifecycle.isolatedOnly, true);
  assert.equal(lifecycle.livePublicationAttempted, false);
  assert.equal(lifecycle.outcomes?.length, 5);
  assert.equal(lifecycle.outcomes[0]?.application, manifest.rollbackApplicationSha);
  assert.equal(lifecycle.outcomes[2]?.application, manifest.rollbackApplicationSha);
  assert.equal(lifecycle.outcomes[1]?.application, manifest.candidateSha);
  assert.match(lifecycle.outcomes[0]?.pointerSha256 ?? '', /^[0-9a-f]{64}$/);
  assert.equal(lifecycle.outcomes[0]?.pointerSha256, lifecycle.outcomes[2]?.pointerSha256);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const manifest = JSON.parse(await fs.readFile(new URL('./reviewed-application-candidate.json', import.meta.url), 'utf8'));
  const [mode, operation, sha, evidenceRoot] = process.argv.slice(2);
  assertReleaseTarget(operation, sha, manifest);
  if (mode === 'evidence') {
    const lifecycle = JSON.parse(await fs.readFile(path.join(evidenceRoot, 'qualification-evidence/national-lifecycle.json'), 'utf8'));
    assertQualifiedRollback(lifecycle, manifest);
  } else if (mode === 'live') {
    if (operation === 'rollback') {
      const response = await fetch('https://joerfreeman02.github.io/transport-planner-toolkit/atlas/config/atlas-release-identity.json',
        { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000) });
      assert.ok(response.ok, 'Current application identity is unavailable');
      const live = await response.json();
      assert.equal(live.application?.commitSha, manifest.candidateSha, 'Rollback requires the reviewed forward application to be live');
    }
  } else assert.equal(mode, 'target');
  console.log('Reviewed application operation and rollback target verified.');
}
