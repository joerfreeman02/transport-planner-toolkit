/**
 * Isolated design prototype for an optional TfL iBus source profile.
 * Not imported by the application, release workflows, or production gates.
 * This deliberately models omission separately from acquisition failure.
 */
import { createHash } from 'node:crypto';

const canonical = value => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
};
const sha256 = value => createHash('sha256').update(typeof value === 'string' ? value : canonical(value)).digest('hex');

export function createIbusOptionalExperiment({ applicationSha, otherSourceIdentity, ibus }) {
  if (!applicationSha || !otherSourceIdentity) throw new Error('Application and non-iBus source identities are required.');
  let ibusState;
  if (ibus?.state === 'available') {
    if (!ibus.manifestSha256 || !ibus.indexSha256 || !ibus.validFrom || !ibus.validTo) {
      throw new Error('An available iBus source requires its manifest, index and validity identity.');
    }
    ibusState = { state: 'available', manifestSha256: ibus.manifestSha256, indexSha256: ibus.indexSha256, validFrom: ibus.validFrom, validTo: ibus.validTo };
  } else if (ibus?.state === 'intentionally-omitted' && String(ibus.reason || '').trim()) {
    ibusState = { state: 'intentionally-omitted', reason: String(ibus.reason).trim() };
  } else {
    throw new Error('iBus must be explicitly available or intentionally omitted with a reason.');
  }

  const manifest = {
    schema: 'atlas-experimental-source-manifest-v1',
    profile: 'ibus-optional-experiment',
    applicationSha,
    otherSourceIdentity,
    tflIbus: ibusState
  };
  const identity = {
    schema: 'atlas-experimental-release-identity-v1',
    applicationSha,
    sourceManifestSha256: sha256(manifest),
    tflIbusState: ibusState.state,
    ...(ibusState.state === 'available' ? { tflIbusManifestSha256: ibusState.manifestSha256, tflIbusIndexSha256: ibusState.indexSha256 } : {})
  };
  return Object.freeze({ manifest: Object.freeze(manifest), identity: Object.freeze(identity) });
}

export function preflightIbusOptionalExperiment(experiment, { ibusFilesPresent = false, acquisitionFailed = false } = {}) {
  const state = experiment?.manifest?.tflIbus?.state;
  if (acquisitionFailed) throw new Error('iBus acquisition failed; this is not an intentional omission.');
  if (state === 'intentionally-omitted') {
    if (ibusFilesPresent) throw new Error('Experimental manifest declares iBus omitted but iBus files are present.');
    return {
      admitted: true,
      warning: 'TfL iBus operator enrichment was intentionally omitted by the experimental profile; operator attribution may be unresolved.',
      identityState: 'intentionally-omitted'
    };
  }
  if (state === 'available' && ibusFilesPresent) return { admitted: true, warning: null, identityState: 'available' };
  throw new Error('iBus is missing or its declared state does not match the published files.');
}

export function recoverIbusOptionalExperiment(experiment, checkpointIdentity) {
  if (checkpointIdentity !== sha256(experiment.identity)) throw new Error('Checkpoint release identity does not match the experimental candidate.');
  return { recovered: true, identity: experiment.identity, sourceState: experiment.manifest.tflIbus.state };
}

export function sourceCheckForIbusOptionalExperiment(experiment) {
  if (experiment?.manifest?.tflIbus?.state === 'intentionally-omitted') {
    return { status: 'review', label: 'TfL iBus operator enrichment intentionally omitted', qualification: 'Some TfL services may have no identified operator; timetable evidence remains independently sourced.' };
  }
  return { status: 'checked', label: 'TfL iBus operator enrichment present', qualification: null };
}

export function publicationRollbackPlan(currentIdentity, lastKnownGoodIdentity) {
  if (!currentIdentity || !lastKnownGoodIdentity) throw new Error('Both current and last-known-good identities are required.');
  return Object.freeze({ action: 'restore-last-known-good-identity', from: currentIdentity, to: lastKnownGoodIdentity, dataMutation: false });
}

export function measureOptionalIbusCandidateCapacity({ roots, rootLimitBytes = 900_000_000, files = [], safeBlobLimitBytes = 99_614_720 } = {}) {
  if (!roots || typeof roots !== 'object' || !Object.keys(roots).length) throw new Error('Complete candidate root measurements are required.');
  const measuredRoots = Object.entries(roots).map(([root, bytes]) => {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error(`Candidate root measurement is invalid: ${root}.`);
    return { root, bytes, fits: bytes <= rootLimitBytes };
  });
  const measuredFiles = files.map(file => {
    if (!Number.isSafeInteger(file?.bytes) || file.bytes < 0) throw new Error('Candidate file measurements must be non-negative integers.');
    return { path: String(file.path ?? ''), bytes: file.bytes, fitsSafeBlobLimit: file.bytes <= safeBlobLimitBytes };
  });
  const overRoot = measuredRoots.find(root => !root.fits);
  if (overRoot) throw new Error(`Candidate root ${overRoot.root} exceeds its ${rootLimitBytes}-byte publication limit.`);
  const overBlob = measuredFiles.find(file => !file.fitsSafeBlobLimit);
  if (overBlob) throw new Error(`Candidate file ${overBlob.path || '<unknown>'} exceeds the safe ${safeBlobLimitBytes}-byte single-file limit.`);
  return Object.freeze({
    schema: 'atlas-optional-ibus-capacity-measurement-v1',
    rootLimitBytes,
    safeBlobLimitBytes,
    roots: Object.freeze(measuredRoots),
    files: Object.freeze(measuredFiles),
    totalBytes: measuredRoots.reduce((sum, root) => sum + root.bytes, 0),
    omittedIbusBytes: 0,
    complete: true
  });
}

export function prepareOptionalIbusCandidatePublication({ experiment, candidateId, checkpointId, capacity } = {}) {
  if (!experiment?.identity?.schema || !candidateId || !checkpointId) throw new Error('An identified optional-iBus candidate and retained checkpoint are required.');
  if (experiment.manifest.tflIbus.state !== 'intentionally-omitted') throw new Error('This candidate publication path is only for explicit iBus omission.');
  if (capacity?.schema !== 'atlas-optional-ibus-capacity-measurement-v1' || capacity.complete !== true) throw new Error('A complete optional-iBus candidate capacity measurement is required.');
  const releaseIdentitySha256 = sha256(experiment.identity);
  const checkpoint = Object.freeze({ schema: 'atlas-optional-ibus-preview-checkpoint-v1', checkpointId, candidateId, releaseIdentitySha256, capacity });
  const candidateManifest = Object.freeze({
    ...experiment.manifest,
    candidateId,
    releaseIdentitySha256,
    capacity,
    publication: Object.freeze({ target: 'loopback-review-only', externalWrite: false, productionEligible: false })
  });
  return Object.freeze({ candidateManifest, checkpoint, releaseIdentitySha256 });
}

export function verifyOptionalIbusCandidateRecovery(publication, checkpoint) {
  if (checkpoint?.schema !== 'atlas-optional-ibus-preview-checkpoint-v1'
    || checkpoint.candidateId !== publication?.candidateManifest?.candidateId
    || checkpoint.releaseIdentitySha256 !== publication?.releaseIdentitySha256
    || checkpoint.releaseIdentitySha256 !== publication?.candidateManifest?.releaseIdentitySha256) {
    throw new Error('Optional-iBus candidate checkpoint identity does not match the preview candidate.');
  }
  if (checkpoint.capacity?.complete !== true || checkpoint.capacity.omittedIbusBytes !== 0) throw new Error('Optional-iBus checkpoint does not prove complete capacity and deliberate omission.');
  return Object.freeze({ recovered: true, candidateId: checkpoint.candidateId, releaseIdentitySha256: checkpoint.releaseIdentitySha256, productionEligible: false });
}

export function applicationOnlyRollbackPlan({ applicationBefore, applicationAfter, dataIdentity } = {}) {
  if (!applicationBefore || !applicationAfter || !dataIdentity) throw new Error('Application and unchanged data identities are required.');
  return Object.freeze({ target: 'application', restore: applicationBefore, applicationAfter, dataIdentityUnchanged: dataIdentity, dataMutation: false });
}

export function dataOnlyRollbackPlan({ dataBefore, dataAfter, applicationIdentity } = {}) {
  if (!dataBefore || !dataAfter || !applicationIdentity) throw new Error('Data and unchanged application identities are required.');
  return Object.freeze({ target: 'data', restore: dataBefore, dataAfter, applicationIdentityUnchanged: applicationIdentity, applicationMutation: false });
}

export const experimentalCheckpointIdentity = experiment => sha256(experiment.identity);
