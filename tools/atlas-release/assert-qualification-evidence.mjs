import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export function assertQualificationMetadata(run, artifact, expected) {
  assert.match(expected.runId ?? '', /^\d+$/);
  assert.match(expected.artifactId ?? '', /^\d+$/);
  assert.match(expected.digest ?? '', /^sha256:[0-9a-f]{64}$/);
  assert.match(expected.mainSha ?? '', /^[0-9a-f]{40}$/);
  assert.equal(String(run.id), expected.runId);
  assert.equal(run.workflow_id, 454839000);
  assert.equal(run.event, 'workflow_dispatch');
  assert.equal(run.head_branch, 'main');
  assert.equal(run.head_sha, expected.mainSha);
  assert.equal(run.run_attempt, 1);
  assert.equal(run.status, 'completed');
  assert.equal(run.conclusion, 'success');
  assert.equal(String(artifact.id), expected.artifactId);
  assert.equal(artifact.digest, expected.digest);
  assert.equal(artifact.name, `atlas-production-qualification-${expected.runId}-1`);
  assert.equal(artifact.expired, false);
  assert.equal(String(artifact.workflow_run?.id), expected.runId);
  assert.equal(artifact.workflow_run?.head_sha, expected.mainSha);
}

export function assertQualificationCheckpoint(checkpoint, lifecycle, restore, expected) {
  assert.equal(checkpoint.schema, 'atlas-main-production-qualification-checkpoint-v1');
  assert.equal(checkpoint.state, 'technically-qualified');
  assert.equal(checkpoint.publicationAuthority, 'not-authorized');
  assert.equal(checkpoint.identity?.applicationCommitSha, expected.appSha);
  assert.equal(checkpoint.identity?.ref, 'refs/heads/main');
  assert.equal(String(checkpoint.qualificationExecution?.runId), expected.runId);
  assert.equal(checkpoint.qualificationExecution?.commitSha, expected.mainSha);
  assert.equal(checkpoint.qualificationExecution?.runAttempt, '1');
  assert.equal(lifecycle.schema, 'atlas-national-lifecycle-rehearsal-v1');
  assert.equal(lifecycle.state, 'passed');
  assert.equal(lifecycle.isolatedOnly, true);
  assert.equal(lifecycle.livePublicationAttempted, false);
  assert.equal(lifecycle.outcomes?.length, 5);
  assert.equal(lifecycle.outcomes[1]?.application, expected.appSha);
  assert.equal(lifecycle.outcomes[3]?.application, expected.appSha);
  assert.equal(lifecycle.outcomes[4]?.application, expected.appSha);
  assert.equal(lifecycle.candidateStatusSha256, checkpoint.candidate.statusManifestSha256);
  assert.equal(lifecycle.productionEligibilityEvidenceSha256, checkpoint.qualification.eligibilityEvidenceSha256);
  assert.equal(lifecycle.outcomes[0].pointerSha256, lifecycle.outcomes[1].pointerSha256);
  assert.equal(lifecycle.outcomes[1].pointerSha256, lifecycle.outcomes[2].pointerSha256);
  assert.notEqual(lifecycle.outcomes[1].pointerSha256, lifecycle.outcomes[3].pointerSha256);
  assert.equal(lifecycle.outcomes[1].pointerSha256, lifecycle.outcomes[4].pointerSha256);
  assert.equal(restore.schema, 'atlas-restored-qualification-candidate-v1');
  assert.equal(restore.state, 'passed');
  assert.equal(restore.applicationCommitSha, expected.appSha);
  assert.equal(String(restore.candidateRunId), String(checkpoint.identity.runId));
  assert.equal(restore.candidateCommitSha, checkpoint.identity.commitSha);
  assert.deepEqual(restore.candidateData, checkpoint.candidate.completeData);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [mode, root, runId, artifactId, digest, mainSha, appSha] = process.argv.slice(2);
  const expected = { runId, artifactId, digest, mainSha, appSha };
  const read = file => fs.readFile(file);
  const json = async file => JSON.parse(await read(file));
  if (mode === 'metadata') {
    assertQualificationMetadata(await json(path.join(root, 'run.json')), await json(path.join(root, 'artifact.json')), expected);
  } else if (mode === 'checkpoint') {
    const evidence = path.join(root, 'qualification-evidence');
    const checkpoint = await json(path.join(evidence, 'production-qualification-checkpoint.json'));
    assertQualificationCheckpoint(checkpoint, await json(path.join(evidence, 'national-lifecycle.json')),
      await json(path.join(evidence, 'checkpoint-restore.json')), expected);
    assert.equal(sha(await read(path.join(evidence, 'eligibility-evidence.json'))), checkpoint.qualification.eligibilityEvidenceSha256);
    assert.equal(sha(await read(path.join(evidence, 'sprint18-app-candidate-runtime-audit.json'))), checkpoint.qualification.sprint18ApplicationAuditSha256);
    assert.equal(sha(await read(path.join(root, 'pages-site/atlas/data/status/manifest.json'))), checkpoint.candidate.statusManifestSha256);
    const restoredAudit = await json(path.join(evidence, 'sprint18-restored-checkpoint-audit.json'));
    assert.equal(restoredAudit.readiness?.outcome, 'READY_FOR_TECHNICAL_DIRECTOR_REVIEW_BEFORE_MANUAL_ACCEPTANCE');
    assert.equal(restoredAudit.readiness?.failureCount, 0);
    assert.equal(restoredAudit.runtimeQualification?.applicationCommitSha, appSha);
    assert.equal(restoredAudit.sourceAcquisition, false);
    assert.equal(restoredAudit.publicationAttempted, false);
    assert.equal(restoredAudit.deploymentAttempted, false);
  } else throw new Error('Expected metadata or checkpoint verification mode.');
  console.log(`Qualification ${mode} verified.`);
}
