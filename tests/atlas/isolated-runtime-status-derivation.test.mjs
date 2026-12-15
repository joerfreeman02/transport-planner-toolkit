import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deriveIsolatedRuntimeStatus } from '../../tools/atlas-bus-data/derive_isolated_runtime_status.mjs';

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-s18-status-'));
const sourceStatusPath = path.join(temp, 'source-status.json');
const evidencePath = path.join(temp, 'eligibility.json');
const outputPath = path.join(temp, 'isolated-status.json');
const appSha = '1'.repeat(40);
const evidence = {
  schema: 'atlas-planner-eligibility-evidence-v2', state: 'passed', mode: 'production',
  producer: { commitSha: '2'.repeat(40), runId: '123456' },
  sourceGeneration: { candidatePreparedAt: '2026-12-15T10:00:00Z' },
  checks: {
    sourceAndStructuralValidation: { state: 'passed' }, deterministicAtlasSuite: { state: 'passed' },
    boundedPublicationCapacity: { state: 'passed' }, mandatorySourceCoverageAndValidity: { state: 'passed' },
    optionalEnrichment: { tflIbus: { state: 'unavailable' } }
  }
};
const status = {
  schema: 'atlas-bus-refresh-status-v1', status: 'validated', validation: 'passed',
  diagnosticOnly: false, reviewOnly: false, productionEligible: true, publicationEligible: true, plannerEligible: true,
  runtimeActive: false, repositoryCommit: '2'.repeat(40), workflowRun: '123456', candidateGeneratedAt: '2026-12-15T10:00:00Z',
  optionalSources: { tflIbus: { state: 'unavailable' } }, eligibilityEvidence: evidence
};
await fs.writeFile(sourceStatusPath, `${JSON.stringify(status, null, 2)}\n`);
await fs.writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
const originalHash = crypto.createHash('sha256').update(await fs.readFile(sourceStatusPath)).digest('hex');
const result = await deriveIsolatedRuntimeStatus({ sourceStatusPath, eligibilityEvidencePath: evidencePath, publicationVersion: 'local-test-v1', applicationCommitSha: appSha, outputPath });
const originalAfter = crypto.createHash('sha256').update(await fs.readFile(sourceStatusPath)).digest('hex');
assert.equal(originalAfter, originalHash, 'derivation must never alter the production candidate status');
assert.equal(result.productionEligible, false);
assert.equal(result.originalStatusModified, false);
const isolated = JSON.parse(await fs.readFile(outputPath, 'utf8'));
assert.equal(isolated.productionEligible, false);
assert.equal(isolated.publicationEligible, false);
assert.equal(isolated.plannerEligible, false);
assert.equal(isolated.isolatedTestQualification.state, 'passed');
assert.equal(isolated.isolatedTestQualification.provenance.productionEligibilityEvidenceSha256,
  crypto.createHash('sha256').update(await fs.readFile(evidencePath)).digest('hex'));
const reviewStatusPath = path.join(temp, 'review-status.json');
await fs.writeFile(reviewStatusPath, `${JSON.stringify({ ...status, reviewOnly: true, productionEligible: false, publicationEligible: false, plannerEligible: false }, null, 2)}\n`);
await assert.rejects(() => deriveIsolatedRuntimeStatus({ sourceStatusPath: reviewStatusPath, eligibilityEvidencePath: evidencePath, publicationVersion: 'local-test-v2', applicationCommitSha: appSha, outputPath: path.join(temp, 'isolated-invalid.json') }), /production-eligible candidate/);
const staleEvidencePath = path.join(temp, 'stale.json');
await fs.writeFile(staleEvidencePath, JSON.stringify({ ...evidence, producer: { ...evidence.producer, commitSha: '3'.repeat(40) } }));
await assert.rejects(() => deriveIsolatedRuntimeStatus({ sourceStatusPath, eligibilityEvidencePath: staleEvidencePath, publicationVersion: 'local-test-v3', applicationCommitSha: appSha, outputPath: path.join(temp, 'isolated-stale.json') }), /exact evidence embedded/);
console.log('PASS isolated runtime status is separately derived from matching production eligibility evidence; source status remains byte-identical and rejected bindings fail closed.');
