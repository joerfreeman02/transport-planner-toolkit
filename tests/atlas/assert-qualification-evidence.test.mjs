import assert from 'node:assert/strict';
import { assertQualificationMetadata, assertQualificationCheckpoint } from '../../tools/atlas-release/assert-qualification-evidence.mjs';
const mainSha = 'a'.repeat(40), appSha = 'b'.repeat(40);
const expected = { runId:'123', artifactId:'456', digest:'sha256:'+'c'.repeat(64), mainSha, appSha };
const run = { id:123, workflow_id:454839000, event:'workflow_dispatch', head_branch:'main', head_sha:mainSha,
  run_attempt:1, status:'completed', conclusion:'success' };
const artifact = { id:456, digest:expected.digest, name:'atlas-production-qualification-123-1', expired:false,
  workflow_run:{ id:123, head_sha:mainSha } };
assert.doesNotThrow(() => assertQualificationMetadata(run, artifact, expected));
assert.throws(() => assertQualificationMetadata({ ...run, conclusion:'failure' }, artifact, expected));
assert.throws(() => assertQualificationMetadata(run, { ...artifact, expired:true }, expected));
assert.throws(() => assertQualificationMetadata(run, { ...artifact, digest:'sha256:'+'d'.repeat(64) }, expected));
assert.throws(() => assertQualificationMetadata({ ...run, head_sha:appSha }, artifact, expected));
const checkpoint = { schema:'atlas-main-production-qualification-checkpoint-v1', state:'technically-qualified',
  publicationAuthority:'not-authorized', identity:{ applicationCommitSha:appSha, ref:'refs/heads/main', runId:'99', commitSha:'d'.repeat(40) },
  qualificationExecution:{ runId:'123', commitSha:mainSha, runAttempt:'1' }, candidate:{ completeData:{ sha256:'x' }, statusManifestSha256:'status' },
  qualification:{ eligibilityEvidenceSha256:'eligibility' } };
const lifecycle = { schema:'atlas-national-lifecycle-rehearsal-v1', state:'passed', isolatedOnly:true, livePublicationAttempted:false,
  candidateStatusSha256:'status', productionEligibilityEvidenceSha256:'eligibility',
  outcomes:[{ pointerSha256:'a' }, { application:appSha, pointerSha256:'a' }, { pointerSha256:'a' },
    { application:appSha, pointerSha256:'b' }, { application:appSha, pointerSha256:'a' }] };
const restore = { schema:'atlas-restored-qualification-candidate-v1', state:'passed', applicationCommitSha:appSha,
  candidateData:checkpoint.candidate.completeData, candidateRunId:checkpoint.identity.runId,
  candidateCommitSha:checkpoint.identity.commitSha };
assert.doesNotThrow(() => assertQualificationCheckpoint(checkpoint, lifecycle, restore, expected));
assert.throws(() => assertQualificationCheckpoint({ ...checkpoint, identity:{ ...checkpoint.identity, applicationCommitSha:mainSha } }, lifecycle, restore, expected));
assert.throws(() => assertQualificationCheckpoint(checkpoint, { ...lifecycle, livePublicationAttempted:true }, restore, expected));
assert.throws(() => assertQualificationCheckpoint(checkpoint, lifecycle, { ...restore, candidateData:{} }, expected));
console.log('PASS authenticated qualification provenance, lifecycle and restore rejection controls.');
