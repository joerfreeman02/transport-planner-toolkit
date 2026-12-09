import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { prepareOptionalIbusCandidate, verifyOptionalIbusCandidate } from '../../tools/atlas-review/optional-ibus-candidate.mjs';
import { createReviewCheckpoint, verifyReviewCheckpoint } from '../../tools/atlas-data-publication/review-candidate-checkpoint.mjs';

const temporary = await fs.mkdtemp(path.join(process.cwd(), '.tmp-atlas-pre-ibus-rehearsal-'));
try {
  const candidateRoot = path.join(temporary, 'candidate-site');
  const data = path.join(candidateRoot, 'atlas', 'data');
  const regions = ['east_anglia', 'east_midlands', 'london', 'north_east', 'north_west', 'south_east', 'south_west', 'west_midlands', 'yorkshire'];
  const write = async (base, relative, value) => {
    const target = path.join(base, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, `${JSON.stringify(value, null, 2)}\n`);
  };
  await write(candidateRoot, 'atlas/data/status/manifest.json', {
    schema: 'atlas-bus-refresh-status-v1',
    sources: {
      sourceSnapshot: { snapshotId: 'a'.repeat(64), producer: { runId: '1001', workflow: 'primary-capture' } },
      tnds: { sourceSnapshot: { snapshotId: 'b'.repeat(64), producer: { runId: '1002', workflow: 'tnds-capture' } } }
    }
  });
  await write(candidateRoot, 'atlas/data/bus/manifest.json', {
    schema: 'atlas-prepared-bus-data-v2', generatedAt: '2026-12-01T00:00:00Z', refreshAfterDays: 30,
    sources: { bods: { regions: regions.map(region => ({ region })) } }
  });
  await write(candidateRoot, 'atlas/data/bus/services/evidence.json', { services: [{ circularPatternStopIds: ['A', 'B'] }] });
  await write(candidateRoot, 'atlas/data/bus-tnds/manifest.json', { schema: 'atlas-prepared-bus-tnds-v2', generatedAt: '2026-12-01T00:00:00Z' });
  await write(candidateRoot, 'atlas/data/bus-tnds/services/evidence.json', { services: [{ routePatternStopIds: ['A', 'B'] }] });
  await write(candidateRoot, 'atlas/config/atlas-release.json', { version: '2.0.0-beta.2', build: 'SYNTHETIC-REHEARSAL-ONLY' });
  assert.equal(await fs.access(path.join(data, 'tfl-ibus')).then(() => true, () => false), false);

  const provenancePath = path.join(temporary, 'source-provenance.json');
  await fs.writeFile(provenancePath, `${JSON.stringify({
    repository: 'joerfreeman02/transport-planner-toolkit', workflow: 'synthetic pre-iBus rehearsal',
    primary: { snapshotId: 'a'.repeat(64), producerRunId: '1001', producerWorkflow: 'primary-capture', artifactId: '2001', artifactDigest: `sha256:${'d'.repeat(64)}` },
    tnds: { snapshotId: 'b'.repeat(64), producerRunId: '1002', producerWorkflow: 'tnds-capture', artifactId: '2002', artifactDigest: `sha256:${'e'.repeat(64)}` }
  }, null, 2)}\n`);
  const checkpointRoot = path.join(temporary, 'review-checkpoint');
  const prepared = await prepareOptionalIbusCandidate({
    candidateRoot, applicationSha: 'c'.repeat(40), checkpointRunId: '47318198836',
    checkpointArtifactId: '15839250365', checkpointDigest: 'sha256:d0af8dd6169c559c09ebe27b36f153fe33b40aff15748c53ba6e22470bfbdf25',
    checkpointCommitSha: '03ed509328466c222c9b48330ad5fe948b45ac32', checkpointExpiry: '2027-03-04'
  });
  assert.equal(prepared.profile.tflIbus.state, 'intentionally-omitted');
  const verified = await verifyOptionalIbusCandidate({ candidateRoot, applicationSha: 'c'.repeat(40) });
  assert.equal(verified.verified, true);
  assert.equal(verified.tflIbusState, 'intentionally-omitted');
  assert.equal(await fs.access(path.join(data, 'tfl-ibus')).then(() => true, () => false), false);
  const statusAfterAdmission = JSON.parse(await fs.readFile(path.join(data, 'status/manifest.json'), 'utf8'));
  assert.deepEqual([statusAfterAdmission.reviewOnly, statusAfterAdmission.productionEligible, statusAfterAdmission.publicationEligible, statusAfterAdmission.plannerEligible], [true, false, false, false]);
  const checkpoint = await createReviewCheckpoint({ candidateRoot, checkpointRoot, provenancePath, commitSha: 'c'.repeat(40), runId: '3001' });
  const recovered = await verifyReviewCheckpoint({ candidateRoot, checkpointRoot, expectedRunId: '3001', expectedCommitSha: 'c'.repeat(40) });
  assert.equal(recovered.candidateFingerprint, checkpoint.candidateFingerprint);
  assert.deepEqual(checkpoint.optionalSources.tflIbus, prepared.profile.tflIbus);
  console.log('PASS behavioural pre-iBus checkpoint rehearsal: B-shaped manifests without an iBus directory derive, verify, checkpoint and recover an explicitly ineligible optional-iBus candidate. Synthetic rehearsal only; no national checkpoint was restored.');
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}
