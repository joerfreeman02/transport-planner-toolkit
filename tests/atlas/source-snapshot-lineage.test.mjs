import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bindSnapshotPair } from '../../tools/atlas-bus-data/source-snapshot-lineage.mjs';

const expected = {
  repository: 'joerfreeman02/transport-planner-toolkit',
  repositoryId: '1300541428',
  ref: 'refs/heads/codex/atlas-auto-updater-au3-c3-20261130',
  primary: {
    artifactId: '16392658481',
    name: 'atlas-reference-source-snapshot-48523279592',
    digest: 'sha256:ad55944ef8d5986b869d943dc8eab224125bb61ae9de579f370ea145003ac8cb',
    runId: '48523279592',
    commitSha: '88deffb3cdfa505f3fdef43e69431789a3cccf9b',
  },
  tnds: {
    artifactId: '16397814991',
    name: 'atlas-tnds-quarantined-48523279592',
    digest: 'sha256:52a336f43051f8bdd7b6150f94ca8d597e06159d00b95b7d8eb1119892c69ff7',
    runId: '48523279592',
    commitSha: '88deffb3cdfa505f3fdef43e69431789a3cccf9b',
  },
};
const runId = '48523279592';
const commitSha = '88deffb3cdfa505f3fdef43e69431789a3cccf9b';
function artifact(identity) {
  return {
    id: Number(identity.artifactId), name: identity.name, digest: identity.digest, expired: false,
    workflow_run: {
      id: Number(runId), head_sha: commitSha, head_branch: expected.ref.slice('refs/heads/'.length),
      repository_id: Number(expected.repositoryId),
    },
  };
}
function manifest(producer = {}) {
  return { snapshotId: 'authenticated-snapshot', producer: { runId, repositoryCommitSha: commitSha, workflow: 'AU-3-C3', ...producer } };
}
function bind(p = manifest(), t = manifest(), pa = artifact(expected.primary), ta = artifact(expected.tnds)) {
  return bindSnapshotPair(p, t, pa, ta, expected);
}

const legacy = bind();
assert.equal(legacy.primary.repository, expected.repository);
assert.equal(legacy.primary.ref, expected.ref);
assert.equal(legacy.primary.embeddedRepositoryAndRef, 'derived from authenticated artifact envelope');

const modern = bind(manifest({ repository: expected.repository, ref: expected.ref }), manifest({ repository: expected.repository, ref: expected.ref }));
assert.equal(modern.primary.embeddedRepositoryAndRef, 'verified');

assert.throws(() => bind(manifest({ runId: '1' })), /run or commit/);
assert.throws(() => bind(manifest({ repository: 'attacker/repo' })), /repository conflicts/);
assert.throws(() => bind(manifest({ ref: 'refs/heads/untrusted' })), /ref conflicts/);

const wrongDigest = artifact(expected.primary);
wrongDigest.digest = 'sha256:wrong';
assert.throws(() => bind(manifest(), manifest(), wrongDigest), /name or digest/);
const wrongBranch = artifact(expected.tnds);
wrongBranch.workflow_run.head_branch = 'other';
assert.throws(() => bind(manifest(), manifest(), artifact(expected.primary), wrongBranch), /artifact envelope/);
const wrongProducer = artifact(expected.tnds);
wrongProducer.workflow_run.id = 1;
assert.throws(() => bind(manifest(), manifest(), artifact(expected.primary), wrongProducer), /artifact envelope/);
const wrongRun = artifact(expected.primary);
wrongRun.workflow_run.id = 2;
assert.throws(() => bind(manifest(), manifest(), wrongRun), /artifact envelope/);
const wrongCommit = artifact(expected.primary);
wrongCommit.workflow_run.head_sha = '0000000000000000000000000000000000000000';
assert.throws(() => bind(manifest(), manifest(), wrongCommit), /artifact envelope/);

const temporaryRoot = mkdtempSync(join(process.cwd(), '.tmp-sprint15-lineage-cli-'));
try {
  const primaryManifest = join(temporaryRoot, 'primary-manifest.json');
  const tndsManifest = join(temporaryRoot, 'tnds-manifest.json');
  const primaryArtifact = join(temporaryRoot, 'primary-artifact.json');
  const tndsArtifact = join(temporaryRoot, 'tnds-artifact.json');
  const output = join(temporaryRoot, 'lineage.json');
  const workflowOutput = join(temporaryRoot, 'github-output.txt');
  writeFileSync(primaryManifest, JSON.stringify(manifest()));
  writeFileSync(tndsManifest, JSON.stringify(manifest()));
  writeFileSync(primaryArtifact, JSON.stringify(artifact(expected.primary)));
  writeFileSync(tndsArtifact, JSON.stringify(artifact(expected.tnds)));
  const cliPath = fileURLToPath(new URL('../../tools/atlas-bus-data/source-snapshot-lineage.mjs', import.meta.url));
  const args = [primaryManifest, tndsManifest, primaryArtifact, tndsArtifact, output,
    expected.repository, expected.repositoryId, expected.ref];
  const accepted = spawnSync(process.execPath, [cliPath, ...args], {
    encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: workflowOutput },
  });
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(JSON.parse(readFileSync(output, 'utf8')).snapshots.primary.producer.runId, runId);
  assert.match(readFileSync(workflowOutput, 'utf8'), /run_id=48523279592/);

  const mismatched = artifact(expected.tnds);
  mismatched.digest = 'sha256:tampered';
  writeFileSync(tndsArtifact, JSON.stringify(mismatched));
  const rejected = spawnSync(process.execPath, [cliPath, ...args], {
    encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: workflowOutput },
  });
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /name or digest/);
} finally {
  rmSync(temporaryRoot, { recursive: true, force: true });
}

process.stdout.write('PASS Sprint 14 source snapshot lineage binds legacy manifests to the authenticated artifact envelope and rejects mismatches.\n');
