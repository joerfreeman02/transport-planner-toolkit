import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SHA = /^[a-f0-9]{64}$/i;
const COMMIT = /^[a-f0-9]{40}$/i;
const REGIONS = ['east_anglia', 'east_midlands', 'london', 'north_east', 'north_west', 'south_east', 'south_west', 'west_midlands', 'yorkshire'];
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const readJson = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const writeJsonAtomic = async (file, value) => {
  const temporary = `${file}.tmp-${process.pid}`;
  await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
  await fs.rename(temporary, file);
};

async function assertNoIbusFiles(root) {
  const ibus = path.join(root, 'atlas/data/tfl-ibus');
  try {
    const entries = await fs.readdir(ibus);
    if (entries.length) throw new Error('Candidate declares iBus intentionally omitted but iBus files remain in candidate data.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export async function prepareOptionalIbusCandidate({ candidateRoot, applicationSha, checkpointRunId, checkpointArtifactId, checkpointDigest, checkpointCommitSha, checkpointExpiry, checkpointExpiresAt }) {
  const root = path.resolve(candidateRoot ?? '');
  const expiresAt = checkpointExpiresAt ?? (/^\d{4}-\d{2}-\d{2}$/.test(String(checkpointExpiry ?? '')) ? `${checkpointExpiry}T10:40:56Z` : null);
  if (!candidateRoot || !COMMIT.test(applicationSha ?? '') || !COMMIT.test(checkpointCommitSha ?? '')
    || !/^\d+$/.test(String(checkpointRunId ?? '')) || !/^\d+$/.test(String(checkpointArtifactId ?? ''))
    || !/^sha256:[a-f0-9]{64}$/i.test(String(checkpointDigest ?? ''))
    || !expiresAt || !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()) {
    throw new Error('Exact application and authenticated, unexpired retained B checkpoint identities are mandatory.');
  }
  await assertNoIbusFiles(root);
  const dataRoot = path.join(root, 'atlas/data');
  const statusPath = path.join(dataRoot, 'status/manifest.json');
  const busPath = path.join(dataRoot, 'bus/manifest.json');
  const tndsPath = path.join(dataRoot, 'bus-tnds/manifest.json');
  const [status, bus, tnds] = await Promise.all([readJson(statusPath), readJson(busPath), readJson(tndsPath)]);
  if (bus.schema !== 'atlas-prepared-bus-data-v2' || tnds.schema !== 'atlas-prepared-bus-tnds-v1' && tnds.schema !== 'atlas-prepared-bus-tnds-v2') throw new Error('Retained B Bus/TNDS manifests do not match the supported candidate schemas.');
  const regions = (bus.sources?.bods?.regions ?? []).map(row => String(row.region));
  if (regions.length !== REGIONS.length || REGIONS.some(region => !regions.includes(region))) throw new Error('Retained B does not contain all nine required BODS regional manifests.');
  if (status.schema !== 'atlas-bus-refresh-status-v1') throw new Error('Retained B status manifest schema is invalid.');
  const primary = status.sources?.sourceSnapshot;
  const tndsSource = status.sources?.tnds?.sourceSnapshot;
  if (!SHA.test(String(primary?.snapshotId ?? '')) || !SHA.test(String(tndsSource?.snapshotId ?? ''))
    || !primary?.producer?.runId || !tndsSource?.producer?.runId) throw new Error('Retained B does not bind both original prepared source snapshots.');

  const [busBytes, tndsBytes] = await Promise.all([fs.readFile(busPath), fs.readFile(tndsPath)]);
  const ageDays = generatedAt => {
    const timestamp = Date.parse(generatedAt ?? '');
    return Number.isFinite(timestamp) && timestamp <= Date.now() + 86400000 ? Math.max(0, Math.floor((Date.now() - timestamp) / 86400000)) : null;
  };
  const busAgeDays = ageDays(bus.generatedAt);
  const tndsAgeDays = ageDays(tnds.generatedAt);
  const busRefreshAfterDays = Number.isSafeInteger(bus.refreshAfterDays) ? bus.refreshAfterDays : null;
  const profile = {
    schema: 'atlas-optional-source-profile-v1',
    candidateMode: 'non-production-review',
    applicationCommitSha: applicationSha,
    checkpointB: {
      producerRunId: String(checkpointRunId), artifactId: String(checkpointArtifactId), artifactDigest: checkpointDigest,
      producerCommitSha: checkpointCommitSha, expiresAt
    },
    sourceManifests: { bus: sha256(busBytes), tnds: sha256(tndsBytes) },
    preparedSources: {
      busSnapshotId: primary.snapshotId, busProducerRunId: String(primary.producer.runId), busGeneratedAt: bus.generatedAt ?? null,
      tndsSnapshotId: tndsSource.snapshotId, tndsProducerRunId: String(tndsSource.producer.runId), tndsGeneratedAt: tnds.generatedAt ?? null
    },
    freshnessAssessment: {
      assessedAt: new Date().toISOString(), busAgeDays, busRefreshAfterDays,
      busStatus: busAgeDays === null ? 'unknown' : busRefreshAfterDays === null ? 'refresh-window-unreported' : busAgeDays > busRefreshAfterDays ? 'stale-for-current-use' : 'within-declared-refresh-window',
      tndsAgeDays, tndsStatus: tndsAgeDays === null ? 'unknown' : 'historical-checkpoint-source',
      note: 'Checkpoint artifact creation time is not source freshness. These source dates qualify only the retained historical candidate; this workflow does not make it production-eligible.'
    },
    tflIbus: {
      state: 'intentionally-omitted', scope: 'operator-enrichment',
      reason: 'This qualification candidate intentionally omits optional TfL iBus operator enrichment; this is not an acquisition failure or a claim that operator data was supplied.'
    },
    productionEligible: false, publicationEligible: false
  };
  const profilePath = path.join(dataRoot, 'status/optional-source-profile.json');
  const identityPath = path.join(dataRoot, 'status/review-candidate-identity.json');
  await writeJsonAtomic(profilePath, profile);
  status.reviewOnly = true;
  status.productionEligible = false;
  status.publicationEligible = false;
  status.plannerEligible = false;
  status.reviewCandidate = {
    applicationCommitSha: applicationSha, checkpointRunId: String(checkpointRunId),
    checkpointArtifactId: String(checkpointArtifactId), checkpointArtifactDigest: checkpointDigest,
    sourceProfileSha256: sha256(Buffer.from(`${JSON.stringify(profile, null, 2)}\n`))
  };
  await writeJsonAtomic(statusPath, status);
  const identity = {
    schema: 'atlas-review-candidate-identity-v1', applicationCommitSha: applicationSha,
    checkpointB: profile.checkpointB,
    sourceProfileSha256: sha256(await fs.readFile(profilePath)),
    tflIbusState: profile.tflIbus.state,
    historicalData: profile.preparedSources,
    busManifestSha256: profile.sourceManifests.bus, tndsManifestSha256: profile.sourceManifests.tnds,
    productionEligible: false, publicationEligible: false, plannerEligible: false
  };
  await writeJsonAtomic(identityPath, identity);
  return { profile, identity };
}

export async function verifyOptionalIbusCandidate({ candidateRoot, applicationSha } = {}) {
  const root = path.resolve(candidateRoot ?? '');
  const profilePath = path.join(root, 'atlas/data/status/optional-source-profile.json');
  const identityPath = path.join(root, 'atlas/data/status/review-candidate-identity.json');
  const statusPath = path.join(root, 'atlas/data/status/manifest.json');
  const busPath = path.join(root, 'atlas/data/bus/manifest.json');
  const tndsPath = path.join(root, 'atlas/data/bus-tnds/manifest.json');
  await assertNoIbusFiles(root);
  const [profile, identity, status, busBytes, tndsBytes] = await Promise.all([
    readJson(profilePath), readJson(identityPath), readJson(statusPath), fs.readFile(busPath), fs.readFile(tndsPath)
  ]);
  if (profile.schema !== 'atlas-optional-source-profile-v1' || profile.tflIbus?.state !== 'intentionally-omitted'
    || profile.productionEligible !== false || profile.publicationEligible !== false) throw new Error('Optional-source profile is invalid or lacks safe eligibility flags.');
  if (applicationSha && profile.applicationCommitSha !== applicationSha) throw new Error('Optional-source profile application identity does not match the checked-out candidate.');
  if (identity.schema !== 'atlas-review-candidate-identity-v1' || identity.applicationCommitSha !== profile.applicationCommitSha
    || JSON.stringify(identity.checkpointB) !== JSON.stringify(profile.checkpointB) || identity.tflIbusState !== 'intentionally-omitted'
    || identity.productionEligible !== false || identity.publicationEligible !== false || identity.plannerEligible !== false
    || identity.sourceProfileSha256 !== sha256(await fs.readFile(profilePath))
    || identity.busManifestSha256 !== sha256(busBytes) || identity.tndsManifestSha256 !== sha256(tndsBytes)) throw new Error('Candidate identity does not bind the optional-source and prepared-data manifests.');
  if (status.reviewOnly !== true || status.productionEligible !== false || status.publicationEligible !== false || status.plannerEligible !== false) throw new Error('Candidate status is not safely ineligible.');
  if (status.reviewCandidate?.applicationCommitSha !== profile.applicationCommitSha
    || String(status.reviewCandidate?.checkpointRunId) !== profile.checkpointB.producerRunId
    || String(status.reviewCandidate?.checkpointArtifactId) !== profile.checkpointB.artifactId
    || status.reviewCandidate?.checkpointArtifactDigest !== profile.checkpointB.artifactDigest
    || status.reviewCandidate?.sourceProfileSha256 !== sha256(await fs.readFile(profilePath))) throw new Error('Candidate status does not bind the explicit review profile and retained B identity.');
  return { verified: true, applicationCommitSha: profile.applicationCommitSha, checkpointB: profile.checkpointB, tflIbusState: profile.tflIbus.state, busGeneratedAt: profile.preparedSources.busGeneratedAt, tndsGeneratedAt: profile.preparedSources.tndsGeneratedAt };
}

export async function prepareFreshSourceOptionalIbusCandidate({ candidateRoot, applicationSha, workflowRunId, sourceProvenancePath }) {
  const root = path.resolve(candidateRoot ?? '');
  if (!candidateRoot || !COMMIT.test(applicationSha ?? '') || !/^\d+$/.test(String(workflowRunId ?? '')) || !sourceProvenancePath) {
    throw new Error('Fresh-source review candidates require an exact application SHA, workflow run, and source-provenance file.');
  }
  const dataRoot = path.join(root, 'atlas/data');
  const statusPath = path.join(dataRoot, 'status/manifest.json');
  const busPath = path.join(dataRoot, 'bus/manifest.json');
  const tndsPath = path.join(dataRoot, 'bus-tnds/manifest.json');
  const [status, bus, tnds, provenance, busBytes, tndsBytes, provenanceBytes] = await Promise.all([
    readJson(statusPath), readJson(busPath), readJson(tndsPath), readJson(path.resolve(sourceProvenancePath)),
    fs.readFile(busPath), fs.readFile(tndsPath), fs.readFile(path.resolve(sourceProvenancePath))
  ]);
  if (status.schema !== 'atlas-bus-refresh-status-v1' || status.repositoryCommit !== applicationSha
    || String(status.workflowRun) !== String(workflowRunId) || status.reviewOnly !== true
    || status.productionEligible !== false || status.publicationEligible !== false || status.plannerEligible !== false
    || status.diagnosticOnly !== true) throw new Error('Fresh-source candidate status is not bound to this exact review-only workflow run.');
  if (bus.schema !== 'atlas-prepared-bus-data-v2' || !['atlas-prepared-bus-tnds-v1', 'atlas-prepared-bus-tnds-v2'].includes(tnds.schema)) {
    throw new Error('Fresh-source Bus or TNDS manifests do not match the supported candidate schemas.');
  }
  const primary = status.sources?.sourceSnapshot;
  const tndsSource = status.sources?.tnds?.sourceSnapshot;
  const assertProducer = (label, source, evidence) => {
    const producer = source?.producer ?? {};
    if (!SHA.test(String(source?.snapshotId ?? '')) || !/^\d+$/.test(String(producer.runId ?? ''))
      || !COMMIT.test(String(producer.repositoryCommitSha ?? '')) || producer.repository !== provenance.repository) {
      throw new Error(`${label} prepared source lineage does not identify an authenticated acquisition producer.`);
    }
    if (evidence?.snapshotId !== source.snapshotId || String(evidence?.producerRunId ?? '') !== String(producer.runId)
      || evidence?.producerCommitSha !== producer.repositoryCommitSha || evidence?.producerRef !== producer.ref
      || !/^\d+$/.test(String(evidence?.artifactId ?? '')) || !SHA.test(String(evidence?.artifactDigest ?? '').replace(/^sha256:/i, ''))) {
      throw new Error(`${label} raw artifact provenance does not match the prepared source producer.`);
    }
    return { snapshotId: source.snapshotId, producer, artifactId: String(evidence.artifactId), artifactDigest: String(evidence.artifactDigest) };
  };
  const sourceLineage = {
    primary: assertProducer('Primary', primary, provenance.primary),
    tnds: assertProducer('TNDS', tndsSource, provenance.tnds)
  };
  const sourceProducers = [sourceLineage.primary.producer, sourceLineage.tnds.producer];
  if (sourceProducers.some(producer => producer.runId !== sourceProducers[0].runId
    || producer.repositoryCommitSha !== sourceProducers[0].repositoryCommitSha || producer.ref !== sourceProducers[0].ref)) {
    throw new Error('Primary and TNDS prepared datasets must use the same authenticated raw-source producer run, commit, and branch.');
  }
  const provenanceRef = provenance.primary?.producerRef;
  if (!provenance.repository || provenance.repository !== status.sources?.sourceSnapshot?.producer?.repository
    || provenanceRef !== status.sources?.sourceSnapshot?.producer?.ref
    || provenance.tnds?.producerRef !== provenanceRef || !/^refs\/heads\/codex\//.test(String(provenanceRef ?? ''))) {
    throw new Error('Fresh-source provenance must bind the same repository and an engineering branch.');
  }
  const ibusRoot = path.join(dataRoot, 'tfl-ibus');
  await fs.rm(ibusRoot, { recursive: true, force: true });
  await assertNoIbusFiles(root);
  const freshness = generatedAt => {
    const time = Date.parse(generatedAt ?? '');
    return Number.isFinite(time) ? Math.max(0, Math.floor((Date.now() - time) / 86400000)) : null;
  };
  const profile = {
    schema: 'atlas-optional-source-profile-v1',
    candidateMode: 'national-source-review',
    sourceAcquisitionMode: String(sourceLineage.primary.producer.runId) === String(workflowRunId) ? 'fresh' : 'retained',
    applicationCommitSha: applicationSha,
    workflowRunId: String(workflowRunId),
    sourceProvenanceSha256: sha256(provenanceBytes),
    sourceManifests: { bus: sha256(busBytes), tnds: sha256(tndsBytes) },
    sourceSnapshots: sourceLineage,
    preparedSources: {
      busGeneratedAt: bus.generatedAt ?? null, busAgeDaysAtPreparation: freshness(bus.generatedAt),
      tndsGeneratedAt: tnds.generatedAt ?? null, tndsAgeDaysAtPreparation: freshness(tnds.generatedAt)
    },
    tflIbus: {
      state: 'intentionally-omitted', scope: 'operator-enrichment',
      reason: 'TfL iBus operator enrichment was deliberately omitted from this non-production review candidate. This is not an acquisition failure or evidence of operator attribution.'
    },
    productionEligible: false, publicationEligible: false
  };
  const profilePath = path.join(dataRoot, 'status/optional-source-profile.json');
  const identityPath = path.join(dataRoot, 'status/review-candidate-identity.json');
  await writeJsonAtomic(profilePath, profile);
  const sourceProfileSha256 = sha256(await fs.readFile(profilePath));
  status.reviewCandidate = {
    mode: profile.candidateMode, applicationCommitSha: applicationSha, workflowRunId: String(workflowRunId),
    primarySnapshotId: sourceLineage.primary.snapshotId, tndsSnapshotId: sourceLineage.tnds.snapshotId, sourceProfileSha256
  };
  await writeJsonAtomic(statusPath, status);
  const identity = {
    schema: 'atlas-review-candidate-identity-v1', applicationCommitSha: applicationSha,
    workflowRunId: String(workflowRunId), sourceProfileSha256,
    sourceAcquisitionMode: profile.sourceAcquisitionMode,
    sourceProvenanceSha256: profile.sourceProvenanceSha256,
    busManifestSha256: profile.sourceManifests.bus, tndsManifestSha256: profile.sourceManifests.tnds,
    primarySnapshotId: sourceLineage.primary.snapshotId, tndsSnapshotId: sourceLineage.tnds.snapshotId,
    tflIbusState: profile.tflIbus.state, productionEligible: false, publicationEligible: false, plannerEligible: false
  };
  await writeJsonAtomic(identityPath, identity);
  return { profile, identity };
}

export async function verifyFreshSourceOptionalIbusCandidate({ candidateRoot, applicationSha, workflowRunId } = {}) {
  const root = path.resolve(candidateRoot ?? '');
  const dataRoot = path.join(root, 'atlas/data');
  const provenancePath = path.join(dataRoot, 'status/review-source-provenance.json');
  const [profile, identity, status, busBytes, tndsBytes] = await Promise.all([
    readJson(path.join(dataRoot, 'status/optional-source-profile.json')),
    readJson(path.join(dataRoot, 'status/review-candidate-identity.json')),
    readJson(path.join(dataRoot, 'status/manifest.json')),
    fs.readFile(path.join(dataRoot, 'bus/manifest.json')),
    fs.readFile(path.join(dataRoot, 'bus-tnds/manifest.json'))
  ]);
  const [bus, tnds, provenanceBytes] = await Promise.all([
    readJson(path.join(dataRoot, 'bus/manifest.json')),
    readJson(path.join(dataRoot, 'bus-tnds/manifest.json')),
    fs.readFile(provenancePath)
  ]);
  const provenance = JSON.parse(provenanceBytes.toString('utf8'));
  await assertNoIbusFiles(root);
  if (profile.schema !== 'atlas-optional-source-profile-v1' || profile.candidateMode !== 'national-source-review'
    || !['fresh', 'retained'].includes(profile.sourceAcquisitionMode)
    || profile.tflIbus?.state !== 'intentionally-omitted' || !String(profile.tflIbus?.reason ?? '').trim()
    || profile.productionEligible !== false || profile.publicationEligible !== false
    || profile.applicationCommitSha !== applicationSha || String(profile.workflowRunId) !== String(workflowRunId)) {
    throw new Error('Fresh-source optional-iBus profile is invalid or does not match the requested candidate identity.');
  }
  if (status.schema !== 'atlas-bus-refresh-status-v1' || status.repositoryCommit !== applicationSha
    || String(status.workflowRun) !== String(workflowRunId) || status.reviewOnly !== true || status.diagnosticOnly !== true
    || status.productionEligible !== false || status.publicationEligible !== false || status.plannerEligible !== false) {
    throw new Error('Fresh-source candidate status is no longer bound to the exact review-only application build.');
  }
  const sourceBindings = [
    ['primary', status.sources?.sourceSnapshot, provenance.primary],
    ['tnds', status.sources?.tnds?.sourceSnapshot, provenance.tnds]
  ];
  for (const [label, source, evidence] of sourceBindings) {
    const recorded = profile.sourceSnapshots?.[label];
    const producer = source?.producer ?? {};
    if (!recorded || recorded.snapshotId !== source?.snapshotId || recorded.snapshotId !== identity[`${label}SnapshotId`]
      || String(recorded.producer?.runId) !== String(producer.runId)
      || recorded.producer?.repositoryCommitSha !== producer.repositoryCommitSha
      || producer.repository !== provenance.repository || !COMMIT.test(String(producer.repositoryCommitSha ?? ''))
      || !/^refs\/heads\/codex\//.test(String(producer.ref ?? ''))
      || !/^\d+$/.test(String(producer.runId ?? ''))
      || evidence?.snapshotId !== source.snapshotId || String(evidence?.producerRunId) !== String(producer.runId)
      || evidence?.producerCommitSha !== producer.repositoryCommitSha || evidence?.producerRef !== producer.ref
      || String(evidence?.artifactId) !== String(recorded.artifactId)
      || evidence?.artifactDigest !== recorded.artifactDigest
      || !/^\d+$/.test(String(evidence?.artifactId ?? '')) || !/^sha256:[a-f0-9]{64}$/i.test(String(evidence?.artifactDigest ?? ''))) {
      throw new Error(`${label} source provenance no longer matches the candidate's prepared source lineage.`);
    }
  }
  const producers = sourceBindings.map(([, source]) => source?.producer ?? {});
  if (producers.some(producer => String(producer.runId) !== String(producers[0].runId)
    || producer.repositoryCommitSha !== producers[0].repositoryCommitSha || producer.ref !== producers[0].ref)) {
    throw new Error('Primary and TNDS source producer identities no longer describe one coherent acquisition.');
  }
  if (profile.sourceProvenanceSha256 !== sha256(provenanceBytes)
    || profile.sourceManifests?.bus !== sha256(busBytes) || profile.sourceManifests?.tnds !== sha256(tndsBytes)
    || profile.preparedSources?.busGeneratedAt !== (bus.generatedAt ?? null)
    || profile.preparedSources?.tndsGeneratedAt !== (tnds.generatedAt ?? null)) {
    throw new Error('Fresh-source profile does not bind the current raw provenance and prepared source manifests.');
  }
  const profileHash = sha256(await fs.readFile(path.join(dataRoot, 'status/optional-source-profile.json')));
  if (identity.schema !== 'atlas-review-candidate-identity-v1' || identity.applicationCommitSha !== applicationSha
    || String(identity.workflowRunId) !== String(workflowRunId) || identity.tflIbusState !== 'intentionally-omitted'
    || identity.sourceAcquisitionMode !== profile.sourceAcquisitionMode
    || identity.productionEligible !== false || identity.publicationEligible !== false || identity.plannerEligible !== false
    || identity.sourceProfileSha256 !== profileHash || identity.busManifestSha256 !== sha256(busBytes)
    || identity.tndsManifestSha256 !== sha256(tndsBytes) || status.reviewOnly !== true || status.diagnosticOnly !== true
    || status.productionEligible !== false || status.publicationEligible !== false || status.plannerEligible !== false
    || status.reviewCandidate?.sourceProfileSha256 !== profileHash) {
    throw new Error('Fresh-source optional-iBus candidate identity, manifests, or status flags do not reconcile.');
  }
  return { verified: true, applicationCommitSha: applicationSha, workflowRunId: String(workflowRunId),
    primarySnapshotId: profile.sourceSnapshots.primary.snapshotId, tndsSnapshotId: profile.sourceSnapshots.tnds.snapshotId,
    sourceProfileSha256: profileHash, sourceAcquisitionMode: profile.sourceAcquisitionMode,
    sourceProducerRunId: String(profile.sourceSnapshots.primary.producer.runId), tflIbusState: 'intentionally-omitted' };
}

const arg = name => { const index = process.argv.indexOf(name); return index < 0 ? null : process.argv[index + 1] ?? null; };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const task = process.argv[2] === 'prepare'
    ? prepareOptionalIbusCandidate({ candidateRoot: arg('--candidate-root'), applicationSha: arg('--application-sha'), checkpointRunId: arg('--checkpoint-run-id'), checkpointArtifactId: arg('--checkpoint-artifact-id'), checkpointDigest: arg('--checkpoint-digest'), checkpointCommitSha: arg('--checkpoint-commit-sha'), checkpointExpiry: arg('--checkpoint-expiry'), checkpointExpiresAt: arg('--checkpoint-expires-at') })
      : process.argv[2] === 'verify'
      ? verifyOptionalIbusCandidate({ candidateRoot: arg('--candidate-root'), applicationSha: arg('--application-sha') })
      : process.argv[2] === 'prepare-fresh'
        ? prepareFreshSourceOptionalIbusCandidate({ candidateRoot: arg('--candidate-root'), applicationSha: arg('--application-sha'), workflowRunId: arg('--workflow-run-id'), sourceProvenancePath: arg('--source-provenance') })
        : process.argv[2] === 'verify-fresh'
          ? verifyFreshSourceOptionalIbusCandidate({ candidateRoot: arg('--candidate-root'), applicationSha: arg('--application-sha'), workflowRunId: arg('--workflow-run-id') })
          : Promise.reject(new Error('Expected prepare, verify, prepare-fresh, or verify-fresh.'));
  task.then(result => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`))
    .catch(error => { console.error(`Optional-iBus candidate ${process.argv[2] ?? 'operation'} failed: ${error.message}`); process.exitCode = 1; });
}
