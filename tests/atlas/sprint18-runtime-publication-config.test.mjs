import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildAtlasDataSources } from '../../tools/atlas-data-publication/publication.mjs';

const applicationRoot = process.argv[2] ?? process.env.ATLAS_SPRINT18_APPLICATION_ROOT
  ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const { validateRuntimeDataSources } = await import(pathToFileURL(path.join(path.resolve(applicationRoot), 'src/atlas/infrastructure/runtime-data-configuration.mjs')).href);
const origin = 'https://joerfreeman02.github.io';
const bank = id => ({
  id,
  allocationMode: 'service-shard-balanced-v1',
  roots: Array.from({ length: 5 }, (_, index) => ({
    id: `${id}${index + 1}`,
    baseUrl: `${origin}/atlas-tnds-${id.toLowerCase()}${index + 1}/`
  }))
});
const banks = [bank('A'), bank('B')];
const config = buildAtlasDataSources({
  publicationVersion: 'sprint18-runtime-contract',
  generatedAt: new Date().toISOString(),
  busBaseUrl: `${origin}/atlas-bus-data/slot-a/`,
  busSlot: 'slot-a',
  nptgDataset: { baseUrl: `${origin}/atlas-bus-data/nptg/`, manifest: 'manifest.json' },
  activeTndsBank: 'A',
  tndsPublicationRoots: banks[0].roots,
  tndsPathMap: Object.fromEntries(banks[0].roots.map(root => [`services/${root.id}.json`, root.baseUrl])),
  tndsBanks: banks
});
const trustedDataPathPrefixes = ['/atlas-bus-data/', ...banks.flatMap(item => item.roots.map(root => new URL(root.baseUrl).pathname))];
const validated = validateRuntimeDataSources(config, {
  publicationVersion: config.publicationVersion,
  trustedOrigin: origin,
  trustedDataPathPrefixes,
  qualificationMode: 'production'
});
assert.equal(validated.datasets.tnds.activeRoots.length, 5);
assert.equal(validated.datasets.tnds.banks.length, 2);
assert.ok(validated.datasets.tnds.banks.every(item => item.allocationMode === 'service-shard-balanced-v1' && item.roots.length === 5));

const malformed = structuredClone(config);
malformed.datasets.tnds.banks[1].roots = [];
assert.throws(() => validateRuntimeDataSources(malformed, {
  publicationVersion: malformed.publicationVersion,
  trustedOrigin: origin,
  trustedDataPathPrefixes,
  qualificationMode: 'production'
}), /complete five-root shard-balanced bank/);
console.log('PASS Sprint 18 runtime loader accepts the production publication builder’s two balanced five-root declarations and rejects an incomplete bank.');
