#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { materializeNptgReviewSnapshot } from '../atlas-data-publication/publication.mjs';

const candidateSite = path.resolve(process.argv[2] ?? 'candidate-site');
const statusPath = path.join(candidateSite, 'atlas', 'data', 'status', 'manifest.json');
const status = JSON.parse(await fs.readFile(statusPath, 'utf8'));
if (status.reviewOnly !== true || status.productionEligible !== false || status.publicationEligible !== false || status.plannerEligible !== false) {
  throw new Error('NPTG review snapshot requires a fail-closed review-only candidate.');
}
if (!status.candidateGeneratedAt || !String(status.workflowRun ?? '').trim()) {
  throw new Error('NPTG review snapshot requires the candidate generation time and workflow identity.');
}
const result = await materializeNptgReviewSnapshot({
  candidateSite,
  publicationVersion: `review-run-${status.workflowRun}`,
  generatedAt: status.candidateGeneratedAt
});
console.log(JSON.stringify({
  state: 'REVIEW_ONLY',
  schema: result.manifest.schema,
  sourceSha256: result.manifest.source.sha256,
  localityCount: result.manifest.counts.localities,
  fileCount: result.measurement.fileCount,
  bytes: result.measurement.bytes,
  sha256: result.measurement.sha256
}, null, 2));
