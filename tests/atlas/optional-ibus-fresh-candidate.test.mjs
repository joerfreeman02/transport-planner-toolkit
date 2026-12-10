import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { prepareFreshSourceOptionalIbusCandidate, verifyFreshSourceOptionalIbusCandidate } from '../../tools/atlas-review/optional-ibus-candidate.mjs';

const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-fresh-optional-ibus-'));
const applicationSha = 'a'.repeat(40);
const workflowRunId = '49900000001';
const sourceProducerRunId = '49899999999';
const sourceProducerSha = 'c'.repeat(40);
const repository = 'joerfreeman02/transport-planner-toolkit';
const ref = 'refs/heads/codex/atlas-auto-updater-au3-c3-20261130';
const primarySnapshotId = '1'.repeat(64);
const tndsSnapshotId = '2'.repeat(64);
const makeProducer = () => ({ workflow: 'ATLAS Sprint 13 source acquisition', runId: sourceProducerRunId,
  repositoryCommitSha: sourceProducerSha, repository, ref });

try {
  const data = path.join(root, 'candidate-site', 'atlas', 'data');
  const candidateRoot = path.join(root, 'candidate-site');
  await mkdir(path.join(data, 'bus'), { recursive: true });
  await mkdir(path.join(data, 'bus-tnds'), { recursive: true });
  await mkdir(path.join(data, 'tfl-ibus', 'stale'), { recursive: true });
  await mkdir(path.join(data, 'status'), { recursive: true });
  const busManifest = { schema: 'atlas-prepared-bus-data-v2', generatedAt: '2026-12-10T10:00:00Z' };
  const tndsManifest = { schema: 'atlas-prepared-bus-tnds-v2', generatedAt: '2026-12-10T10:00:00Z' };
  await writeFile(path.join(data, 'bus', 'manifest.json'), JSON.stringify(busManifest));
  await writeFile(path.join(data, 'bus-tnds', 'manifest.json'), JSON.stringify(tndsManifest));
  await writeFile(path.join(data, 'tfl-ibus', 'stale', 'operator-index.json'), '{}');
  const provenance = {
    repository,
    primary: { snapshotId: primarySnapshotId, producerRunId: sourceProducerRunId, producerCommitSha: sourceProducerSha,
      producerRef: ref, artifactId: '5110001', artifactDigest: `sha256:${'a'.repeat(64)}` },
    tnds: { snapshotId: tndsSnapshotId, producerRunId: sourceProducerRunId, producerCommitSha: sourceProducerSha,
      producerRef: ref, artifactId: '5110002', artifactDigest: `sha256:${'b'.repeat(64)}` }
  };
  const provenancePath = path.join(root, 'source-provenance.json');
  await writeFile(provenancePath, JSON.stringify(provenance));
  await writeFile(path.join(data, 'status', 'review-source-provenance.json'), JSON.stringify(provenance));
  const status = {
    schema: 'atlas-bus-refresh-status-v1', repositoryCommit: applicationSha, workflowRun: workflowRunId,
    reviewOnly: true, diagnosticOnly: true, productionEligible: false, publicationEligible: false, plannerEligible: false,
    sources: {
      sourceSnapshot: { snapshotId: primarySnapshotId, producer: makeProducer() },
      tnds: { sourceSnapshot: { snapshotId: tndsSnapshotId, producer: makeProducer() } }
    }
  };
  await writeFile(path.join(data, 'status', 'manifest.json'), JSON.stringify(status));

  const prepared = await prepareFreshSourceOptionalIbusCandidate({ candidateRoot, applicationSha, workflowRunId, sourceProvenancePath: provenancePath });
  assert.equal(prepared.profile.tflIbus.state, 'intentionally-omitted');
  assert.equal(prepared.profile.candidateMode, 'national-source-review');
  assert.equal(prepared.profile.sourceAcquisitionMode, 'retained');
  assert.equal(prepared.profile.sourceSnapshots.primary.producer.runId, sourceProducerRunId,
    'a second bounded qualification may safely reuse the single retained raw-source acquisition');
  await assert.rejects(readFile(path.join(data, 'tfl-ibus', 'stale', 'operator-index.json')),
    error => error.code === 'ENOENT', 'the existing committed iBus index must not survive the optional-source candidate derivation');
  assert.equal((await verifyFreshSourceOptionalIbusCandidate({ candidateRoot, applicationSha, workflowRunId })).verified, true);

  const altered = JSON.parse(await readFile(path.join(data, 'bus', 'manifest.json'), 'utf8'));
  altered.generatedAt = '2026-12-09T10:00:00Z';
  await writeFile(path.join(data, 'bus', 'manifest.json'), JSON.stringify(altered));
  await assert.rejects(verifyFreshSourceOptionalIbusCandidate({ candidateRoot, applicationSha, workflowRunId }), /manifests/);
} finally {
  await rm(root, { recursive: true, force: true });
}

console.log('PASS fresh-source optional-iBus candidate removes stale operator files, verifies retained raw-source identity, and remains ineligible.');
