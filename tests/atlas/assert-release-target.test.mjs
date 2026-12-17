import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { assertReleaseTarget, assertQualifiedRollback } from '../../tools/atlas-release/assert-release-target.mjs';
const manifest = JSON.parse(await fs.readFile(new URL('../../tools/atlas-release/reviewed-application-candidate.json', import.meta.url), 'utf8'));
assertReleaseTarget('release', manifest.candidateSha, manifest);
assertReleaseTarget('rollback', manifest.rollbackApplicationSha, manifest);
assert.throws(() => assertReleaseTarget('release', manifest.rollbackApplicationSha, manifest));
assert.throws(() => assertReleaseTarget('rollback', manifest.candidateSha, manifest));
assert.throws(() => assertReleaseTarget('rollback', '1'.repeat(40), manifest));
assert.throws(() => assertReleaseTarget('other', manifest.candidateSha, manifest));
const lifecycle = { schema: 'atlas-national-lifecycle-rehearsal-v1', state: 'passed', isolatedOnly: true,
  livePublicationAttempted: false, outcomes: [
    { application: manifest.rollbackApplicationSha, pointerSha256: 'a'.repeat(64) },
    { application: manifest.candidateSha, pointerSha256: 'a'.repeat(64) },
    { application: manifest.rollbackApplicationSha, pointerSha256: 'a'.repeat(64) }, {}, {}
  ] };
assertQualifiedRollback(lifecycle, manifest);
for (const mutate of [
  x => x.outcomes[0].application = manifest.candidateSha,
  x => x.outcomes[2].pointerSha256 = 'b'.repeat(64),
  x => x.livePublicationAttempted = true,
  x => x.isolatedOnly = false,
  x => x.outcomes[0].pointerSha256 = null
]) {
  const changed = structuredClone(lifecycle); mutate(changed); assert.throws(() => assertQualifiedRollback(changed, manifest));
}
console.log('PASS pinned release and rollback targets, lifecycle evidence, and rejection of unsafe rollback.');
