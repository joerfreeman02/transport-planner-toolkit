import assert from 'node:assert/strict';
import {
  createIbusOptionalExperiment,
  experimentalCheckpointIdentity,
  applicationOnlyRollbackPlan,
  dataOnlyRollbackPlan,
  measureOptionalIbusCandidateCapacity,
  preflightIbusOptionalExperiment,
  prepareOptionalIbusCandidatePublication,
  publicationRollbackPlan,
  recoverIbusOptionalExperiment,
  verifyOptionalIbusCandidateRecovery,
  sourceCheckForIbusOptionalExperiment
} from '../../tools/atlas-review/ibus-optional-experiment.mjs';

const base = { applicationSha: 'candidate-sha', otherSourceIdentity: { bus: 'bus-hash', tnds: ['tnds-a', 'tnds-b'], nptg: 'nptg-hash' } };
const omitted = createIbusOptionalExperiment({ ...base, ibus: { state: 'intentionally-omitted', reason: 'Experimental operator-enrichment omission only.' } });
const preflight = preflightIbusOptionalExperiment(omitted);
assert.equal(preflight.admitted, true);
assert.equal(preflight.identityState, 'intentionally-omitted');
assert.match(preflight.warning, /operator attribution may be unresolved/);
assert.equal(omitted.identity.tflIbusState, 'intentionally-omitted');
assert.equal('tflIbusIndexSha256' in omitted.identity, false, 'an omitted source is not represented as an acquired index');
assert.equal(sourceCheckForIbusOptionalExperiment(omitted).status, 'review');
assert.match(sourceCheckForIbusOptionalExperiment(omitted).qualification, /no identified operator/);

const recovered = recoverIbusOptionalExperiment(omitted, experimentalCheckpointIdentity(omitted));
assert.equal(recovered.recovered, true);
assert.equal(recovered.sourceState, 'intentionally-omitted');
assert.throws(() => recoverIbusOptionalExperiment(omitted, 'wrong-checkpoint'), /does not match/);
assert.throws(() => preflightIbusOptionalExperiment(omitted, { ibusFilesPresent: true }), /files are present/);
assert.throws(() => preflightIbusOptionalExperiment(omitted, { acquisitionFailed: true }), /not an intentional omission/);
assert.deepEqual(publicationRollbackPlan('experimental-id', 'last-good-id'), {
  action: 'restore-last-known-good-identity', from: 'experimental-id', to: 'last-good-id', dataMutation: false
});
const capacity = measureOptionalIbusCandidateCapacity({ roots: { A1: 200, A2: 300 }, files: [{ path: 'atlas/data/bus/manifest.json', bytes: 64 }] });
assert.equal(capacity.totalBytes, 500);
assert.equal(capacity.omittedIbusBytes, 0);
const publication = prepareOptionalIbusCandidatePublication({ experiment: omitted, candidateId: 'local-preview-candidate', checkpointId: 'retained-B-checkpoint', capacity });
assert.equal(publication.candidateManifest.publication.externalWrite, false);
assert.equal(publication.candidateManifest.publication.productionEligible, false);
assert.equal(verifyOptionalIbusCandidateRecovery(publication, publication.checkpoint).recovered, true);
assert.throws(() => measureOptionalIbusCandidateCapacity({ roots: { A1: 900_000_001 } }), /exceeds its/);
assert.throws(() => measureOptionalIbusCandidateCapacity({ roots: { A1: 1 }, files: [{ path: 'oversized.json', bytes: 99_614_721 }] }), /single-file limit/);
assert.throws(() => verifyOptionalIbusCandidateRecovery(publication, { ...publication.checkpoint, releaseIdentitySha256: 'wrong' }), /does not match/);
assert.equal(applicationOnlyRollbackPlan({ applicationBefore: 'app-1', applicationAfter: 'app-2', dataIdentity: 'data-fixed' }).dataMutation, false);
assert.equal(dataOnlyRollbackPlan({ dataBefore: 'data-1', dataAfter: 'data-2', applicationIdentity: 'app-fixed' }).applicationMutation, false);

const present = createIbusOptionalExperiment({ ...base, ibus: { state: 'available', manifestSha256: 'manifest-hash', indexSha256: 'index-hash', validFrom: '2026-12-04', validTo: '2027-01-01' } });
assert.equal(preflightIbusOptionalExperiment(present, { ibusFilesPresent: true }).identityState, 'available');
assert.throws(() => createIbusOptionalExperiment({ ...base, ibus: { state: 'unavailable' } }), /explicitly available or intentionally omitted/);

console.log('IBUS-OPTIONAL-EXPERIMENT manifest, identity, admission, recovery, Sources & Checks and rollback contract passed.');
