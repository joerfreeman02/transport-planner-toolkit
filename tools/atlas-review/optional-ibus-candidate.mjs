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

export async function prepareOptionalIbusCandidate({ candidateRoot, applicationSha, checkpointRunId, checkpointArtifactId, checkpointDigest, checkpointCommitSha, checkpointExpiry }) {
  const root = path.resolve(candidateRoot ?? '');
  if (!candidateRoot || !COMMIT.test(applicationSha ?? '') || !COMMIT.test(checkpointCommitSha ?? '')
    || String(checkpointRunId ?? '') !== '47318198836' || String(checkpointArtifactId ?? '') !== '15839250365'
    || checkpointDigest !== 'sha256:d0af8dd6169c559c09ebe27b36f153fe33b40aff15748c53ba6e22470bfbdf25'
    || checkpointExpiry !== '2027-03-04') throw new Error('Exact application and retained B checkpoint identities are mandatory.');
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
      producerCommitSha: checkpointCommitSha, expiresAt: `${checkpointExpiry}T10:40:56Z`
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

const arg = name => { const index = process.argv.indexOf(name); return index < 0 ? null : process.argv[index + 1] ?? null; };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const task = process.argv[2] === 'prepare'
    ? prepareOptionalIbusCandidate({ candidateRoot: arg('--candidate-root'), applicationSha: arg('--application-sha'), checkpointRunId: arg('--checkpoint-run-id'), checkpointArtifactId: arg('--checkpoint-artifact-id'), checkpointDigest: arg('--checkpoint-digest'), checkpointCommitSha: arg('--checkpoint-commit-sha'), checkpointExpiry: arg('--checkpoint-expiry') })
    : process.argv[2] === 'verify'
      ? verifyOptionalIbusCandidate({ candidateRoot: arg('--candidate-root'), applicationSha: arg('--application-sha') })
      : Promise.reject(new Error('Expected prepare or verify.'));
  task.then(result => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`))
    .catch(error => { console.error(`Optional-iBus candidate ${process.argv[2] ?? 'operation'} failed: ${error.message}`); process.exitCode = 1; });
}
