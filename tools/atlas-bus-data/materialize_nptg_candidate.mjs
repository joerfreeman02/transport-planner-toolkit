#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeNptgCandidate } from '../atlas-data-publication/publication.mjs';

const candidateSite = path.resolve(process.argv[2] ?? 'pages-site');
const statusPath = path.join(candidateSite, 'atlas', 'data', 'status', 'manifest.json');
const status = JSON.parse(await fs.readFile(statusPath, 'utf8'));
if (!/^\d+$/.test(String(status.workflowRun ?? ''))) throw new Error('NPTG materialisation requires the exact refresh workflow run identity.');
const result = await materializeNptgCandidate({
  candidateSite,
  publicationVersion: `candidate-run-${status.workflowRun}`,
  generatedAt: status.candidateGeneratedAt
});
console.log(JSON.stringify({
  state: 'MATERIALIZED',
  schema: result.manifest.schema,
  publicationVersion: result.manifest.publicationVersion,
  generatedAt: result.manifest.generatedAt,
  sourceSha256: result.manifest.source.sha256,
  sourceCreationDateTime: result.manifest.source.sourceCreationDateTime ?? null,
  sourceModificationDateTime: result.manifest.source.sourceModificationDateTime ?? null,
  localityCount: result.manifest.counts.localities,
  fileCount: result.measurement.fileCount,
  bytes: result.measurement.bytes,
  sha256: result.measurement.sha256
}, null, 2));

if (process.argv[1] && path.resolve(process.argv[1]) !== fileURLToPath(import.meta.url)) {
  throw new Error('Unexpected NPTG materializer entrypoint identity.');
}
