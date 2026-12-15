import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const arg = name => {
  const index = process.argv.indexOf(name);
  return index < 0 ? null : process.argv[index + 1];
};

async function readJson(file, label) {
  const bytes = await fs.readFile(file);
  let value;
  try { value = JSON.parse(bytes.toString('utf8')); } catch { throw new Error(`${label} is malformed JSON.`); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be a JSON object.`);
  return { bytes, value };
}

export async function deriveIsolatedRuntimeStatus({ sourceStatusPath, eligibilityEvidencePath, publicationVersion, applicationCommitSha, outputPath }) {
  if (!sourceStatusPath || !eligibilityEvidencePath || !outputPath
      || !/^[A-Za-z0-9._-]+$/.test(String(publicationVersion ?? ''))
      || !/^[a-f0-9]{40}$/i.test(String(applicationCommitSha ?? '')))
    throw new Error('Isolated runtime status requires exact source paths, publication version, application SHA, and output path.');
  const [source, evidenceFile] = await Promise.all([
    readJson(path.resolve(sourceStatusPath), 'Production candidate status'),
    readJson(path.resolve(eligibilityEvidencePath), 'Production eligibility evidence')
  ]);
  const status = source.value;
  const evidence = evidenceFile.value;
  const productionFlags = status.schema === 'atlas-bus-refresh-status-v1' && status.status === 'validated'
    && status.validation === 'passed' && status.diagnosticOnly === false && status.reviewOnly === false
    && status.productionEligible === true && status.publicationEligible === true && status.plannerEligible === true
    && status.isolatedTestQualification === undefined;
  if (!productionFlags) throw new Error('Isolated runtime status can only be derived from an unchanged, technically production-eligible candidate.');
  if (evidence.schema !== 'atlas-planner-eligibility-evidence-v2' || evidence.state !== 'passed' || evidence.mode !== 'production'
      || JSON.stringify(status.eligibilityEvidence) !== JSON.stringify(evidence)
      || evidence.producer?.commitSha !== status.repositoryCommit || String(evidence.producer?.runId) !== String(status.workflowRun)
      || evidence.sourceGeneration?.candidatePreparedAt !== status.candidateGeneratedAt)
    throw new Error('The production eligibility evidence is not the exact evidence embedded in this candidate status.');
  const checks = evidence.checks;
  const optionalState = checks?.optionalEnrichment?.tflIbus?.state;
  if (!checks || Object.entries(checks).length < 4
      || Object.entries(checks).some(([key, check]) => key === 'optionalEnrichment'
        ? !['available', 'unavailable', 'expired', 'unsuitable'].includes(check?.tflIbus?.state)
        : check?.state !== 'passed'))
    throw new Error('The candidate does not contain passing required checks and a truthful optional-enrichment state.');
  if (status.optionalSources?.tflIbus?.state && status.optionalSources.tflIbus.state !== optionalState)
    throw new Error('Candidate optional iBus status conflicts with the production eligibility evidence.');

  const isolated = structuredClone(status);
  delete isolated.eligibilityEvidence;
  isolated.publicationVersion = publicationVersion;
  isolated.diagnosticOnly = true;
  isolated.reviewOnly = true;
  isolated.productionEligible = false;
  isolated.publicationEligible = false;
  isolated.plannerEligible = false;
  isolated.runtimeActive = false;
  isolated.isolatedTestQualification = {
    schema: 'atlas-isolated-test-eligibility-evidence-v1',
    state: 'passed',
    mode: 'isolated-test',
    publicationVersion,
    producer: {
      repositoryCommit: status.repositoryCommit,
      workflowRun: String(status.workflowRun),
      applicationCommitSha: applicationCommitSha.toLowerCase()
    },
    provenance: {
      sourceStatusSha256: sha256(source.bytes),
      productionEligibilityEvidenceSha256: sha256(evidenceFile.bytes),
      sourceMode: 'production-eligible candidate; copied into a separate local qualification-only runtime root',
      livePublicationAuthority: false
    },
    checks: structuredClone(checks)
  };
  const output = path.resolve(outputPath);
  await fs.mkdir(path.dirname(output), { recursive: true });
  const bytes = Buffer.from(`${JSON.stringify(isolated, null, 2)}\n`);
  try {
    await fs.writeFile(output, bytes, { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const existing = await fs.readFile(output);
    if (sha256(existing) !== sha256(bytes)) throw new Error('Isolated runtime status output already exists with different content.');
  }
  return { schema: isolated.isolatedTestQualification.schema, publicationVersion, applicationCommitSha: applicationCommitSha.toLowerCase(), sourceStatusSha256: sha256(source.bytes), productionEligibilityEvidenceSha256: sha256(evidenceFile.bytes), isolatedStatusSha256: sha256(bytes), originalStatusModified: false, productionEligible: false };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  deriveIsolatedRuntimeStatus({
    sourceStatusPath: arg('--source-status'), eligibilityEvidencePath: arg('--eligibility-evidence'),
    publicationVersion: arg('--publication-version'), applicationCommitSha: arg('--application-commit-sha'), outputPath: arg('--output')
  }).then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
    console.error(`Isolated runtime status derivation failed: ${error.message}`);
    process.exitCode = 1;
  });
}
