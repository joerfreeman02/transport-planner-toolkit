import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { preparePublications } from '../../tools/atlas-data-publication/publication.mjs';

const applicationRoot = process.argv[2] ?? process.env.ATLAS_SPRINT18_APPLICATION_ROOT
  ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../');
const { validateRuntimeDataSources } = await import(pathToFileURL(path.join(path.resolve(applicationRoot), 'src/atlas/infrastructure/runtime-data-configuration.mjs')).href);
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-s18-loader-'));
const candidate = path.join(temp, 'candidate');
const data = path.join(candidate, 'atlas', 'data');
const bus = path.join(data, 'bus');
const tnds = path.join(data, 'bus-tnds');
const generatedAt = new Date().toISOString();
const sourceHash = 'b'.repeat(64);
const localityText = JSON.stringify({ schema: 'atlas-prepared-nptg-localities-v1', shardKey: 'A', localities: [{ name: 'Fixture locality' }] });
const localityHash = crypto.createHash('sha256').update(localityText).digest('hex');
await fs.mkdir(path.join(bus, 'services'), { recursive: true });
await fs.mkdir(path.join(bus, 'localities'), { recursive: true });
await fs.mkdir(path.join(tnds, 'services'), { recursive: true });
await fs.mkdir(path.join(data, 'status'), { recursive: true });
await fs.writeFile(path.join(bus, 'services', 'bus.json'), '{}');
await fs.writeFile(path.join(bus, 'localities', 'a.json'), localityText);
await fs.writeFile(path.join(bus, 'manifest.json'), JSON.stringify({
  schema: 'atlas-prepared-bus-data-v2', version: 'bus-fixture-v2', generatedAt,
  counts: { localityCount: 1 },
  sources: { nptg: { url: 'https://naptan.api.dft.gov.uk/v1/nptg', schemaVersion: 'fixture', sha256: sourceHash, sourceHash } },
  localityShardKeyLength: 1, localityShards: { A: 'localities/a.json' }, localityShardHashes: { A: localityHash },
  serviceShards: { all: ['services/bus.json'] }
}));
await fs.writeFile(path.join(data, 'status', 'manifest.json'), JSON.stringify({
  schema: 'atlas-bus-refresh-status-v1', status: 'validated', validation: 'passed', candidateGeneratedAt: generatedAt,
  sources: { nptg: { sha256: sourceHash, sourceHash } }
}));
const regions = ['EA', 'EM', 'NE', 'NW', 'SE', 'SW', 'WM', 'Y'];
for (const region of regions) await fs.writeFile(path.join(tnds, 'services', `national-${region}.json`), `tnds-${region}`);
await fs.writeFile(path.join(tnds, 'manifest.json'), JSON.stringify({ schema: 'atlas-prepared-bus-tnds-v1', generatedAt, expectedRegions: regions, regions, serviceShards: Object.fromEntries(regions.map(region => [region, [`services/national-${region}.json`]])) }));

const origin = 'https://qualification.example.test';
const bank = id => ({ id, allocationMode: 'service-shard-balanced-v1', roots: Array.from({ length: 5 }, (_, index) => {
  const rootId = `${id}${index + 1}`;
  return { id: rootId, repository: path.join(temp, 'repos', rootId), siteUrl: `${origin}/${rootId}/`, regions: [['EA', 'EM'], ['NE', 'NW'], ['SE', 'SW'], ['WM'], ['Y']][index] };
}) });
const banks = [bank('A'), bank('B')];
const busRepository = path.join(temp, 'repos', 'bus');
const prepared = await preparePublications({
  candidateSite: candidate, busRepository, tndsBanks: banks, candidateTndsBank: 'A',
  publicationVersion: 'fixture-publication-v1', generatedAt, busSiteUrl: `${origin}/bus/`, configOutput: path.join(temp, 'runtime', 'atlas-data-sources.mjs')
});
const prefixes = ['/bus/', ...banks.flatMap(item => item.roots.map(root => new URL(root.siteUrl).pathname))];
const validated = validateRuntimeDataSources(prepared.config, {
  publicationVersion: prepared.config.publicationVersion, trustedOrigin: origin,
  trustedDataPathPrefixes: prefixes, qualificationMode: 'production'
});
assert.equal(validated.datasets.nptg.sourceSha256, sourceHash);
assert.equal(validated.datasets.nptg.slot, 'slot-a');
assert.equal(validated.datasets.tnds.allocationMode, 'service-shard-balanced-v1');
assert.equal(validated.datasets.tnds.activeRoots.length, 5);
assert.equal(Object.keys(validated.datasets.tnds.pathMap).length, regions.length);
const missingNptg = structuredClone(prepared.config);
missingNptg.datasets.nptg = null;
assert.throws(() => validateRuntimeDataSources(missingNptg, {
  publicationVersion: missingNptg.publicationVersion, trustedOrigin: origin,
  trustedDataPathPrefixes: prefixes, qualificationMode: 'production'
}), /configuration is incomplete/);
console.log('PASS real publication preparation emits NPTG and balanced five-root configuration accepted by the exact Sprint 18 runtime loader; missing NPTG is rejected.');
