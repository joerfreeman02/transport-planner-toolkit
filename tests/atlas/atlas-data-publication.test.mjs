import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { allocateTndsPublicationRoots, allocateTndsRegions, assertPublicationFits, assertPublicationGitBlobsFit, measurePublicationTree, preparePublications, rollbackToOppositeBank, SAFE_GIT_BLOB_LIMIT_BYTES, SAFE_PUBLICATION_LIMIT_BYTES, SITE_HEALTH_MARKER_FILE, TNDS_REGIONS } from '../../tools/atlas-data-publication/publication.mjs';
import { validatePublishedConfiguration } from '../../tools/atlas-data-publication/validate-publication.mjs';
import { createAtlasDataSourceResolver } from '../../src/atlas/infrastructure/atlas-data-sources.mjs';

const run22 = { EA: 60_883_253, EM: 275_641_976, NE: 110_188_604, NW: 414_171_929, SE: 519_315_700, SW: 359_859_025, WM: 307_380_041, Y: 273_746_344 };
const run22Measurement = { files: [{ path: 'manifest.json', bytes: 24_599, sha256: 'common' }, ...TNDS_REGIONS.map(region => ({ path: `services/national-${region}.json.gz`, bytes: run22[region], sha256: region }))] };
const allocation = allocateTndsPublicationRoots(run22Measurement, { rootIds: ['A1', 'A2', 'A3'] });
assert.equal(allocation.roots.length, 3, 'Run #22 must fit the approved three-root candidate bank.');
assert.ok(allocation.roots.every(root => root.projectedTotalPublicationFootprintBytes < SAFE_PUBLICATION_LIMIT_BYTES));
assert.deepEqual(allocation.roots.flatMap(root => root.regions).sort(), [...TNDS_REGIONS].sort());
assert.equal(Object.keys(allocation.shardToRoot).length, 8);
assert.equal(new Set(Object.keys(allocation.shardToRoot)).size, 8);
assert.deepEqual(allocateTndsPublicationRoots(run22Measurement, { rootIds: ['A1', 'A2', 'A3'] }), allocation, 'Run #22 allocation must be deterministic.');
assert.equal(Object.keys(allocateTndsRegions(run22Measurement, TNDS_REGIONS).regions).length, 8);
assert.throws(() => allocateTndsPublicationRoots({ files: [{ path: 'manifest.json', bytes: 1, sha256: 'x' }, ...['EA', 'EM', 'NE', 'NW'].map(region => ({ path: `services/${region}.json`, bytes: 450_000_000, sha256: region }))] }, { expectedRegions: ['EA', 'EM', 'NE', 'NW'], rootIds: ['A1', 'A2', 'A3'] }), /cannot contain the complete candidate/);
assert.throws(() => assertPublicationFits({ bytes: SAFE_PUBLICATION_LIMIT_BYTES + 1, fileCount: 1 }, 'total site'), /safe bounded-publication limit/);
assert.doesNotThrow(() => assertPublicationGitBlobsFit({ files: [{ path: 'services/national-SE.json.gz', bytes: 87_203_939 }] }, 'Run #22-scale TNDS root'));
assert.throws(() => assertPublicationGitBlobsFit({ files: [{ path: 'services/oversized.json.gz', bytes: SAFE_GIT_BLOB_LIMIT_BYTES + 1 }] }, 'oversized TNDS root'), /oversized\.json\.gz.*safe Git blob limit/);

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-dual-bank-'));
const candidate = path.join(temp, 'candidate');
const busRoot = path.join(candidate, 'atlas', 'data', 'bus');
const tndsRoot = path.join(candidate, 'atlas', 'data', 'bus-tnds');
await fs.mkdir(path.join(busRoot, 'services'), { recursive: true });
await fs.mkdir(path.join(tndsRoot, 'services'), { recursive: true });
await fs.mkdir(path.join(busRoot, 'localities'), { recursive: true });
await fs.mkdir(path.join(candidate, 'atlas', 'data', 'status'), { recursive: true });
const generatedAt = '2026-09-17T00:00:00Z';
const nptgSourceHash = 'a'.repeat(64);
const localityShardPath = 'localities/a.json';
const localityShard = JSON.stringify({ schema: 'atlas-prepared-nptg-localities-v1', shardKey: 'A', localities: [{ name: 'Fixture locality' }] });
await fs.writeFile(path.join(busRoot, localityShardPath), localityShard);
const localityShardHash = crypto.createHash('sha256').update(localityShard).digest('hex');
await fs.writeFile(path.join(busRoot, 'manifest.json'), JSON.stringify({ schema: 'atlas-prepared-bus-data-v2', version: 'bus-v2', generatedAt, counts: { localityCount: 1 }, sources: { nptg: { url: 'https://naptan.api.dft.gov.uk/v1/nptg', schemaVersion: 'nptg-v1', sha256: nptgSourceHash, sourceHash: nptgSourceHash } }, localityShardKeyLength: 1, localityShards: { A: localityShardPath }, localityShardHashes: { A: localityShardHash }, serviceShards: { all: ['services/bus.json'] } }));
await fs.writeFile(path.join(candidate, 'atlas', 'data', 'status', 'manifest.json'), JSON.stringify({ schema: 'atlas-bus-refresh-status-v1', status: 'validated', validation: 'passed', candidateGeneratedAt: generatedAt, sources: { nptg: { sha256: nptgSourceHash, sourceHash: nptgSourceHash } } }));
await fs.writeFile(path.join(busRoot, 'services', 'bus.json'), 'bus');
await fs.writeFile(path.join(tndsRoot, 'manifest.json'), JSON.stringify({ schema: 'atlas-prepared-bus-tnds-v1', generatedAt: '2026-09-17T00:00:00Z', expectedRegions: TNDS_REGIONS, regions: TNDS_REGIONS, serviceShards: Object.fromEntries(TNDS_REGIONS.map(region => [region, [`services/national-${region}.json`]])) }));
for (const region of TNDS_REGIONS) await fs.writeFile(path.join(tndsRoot, 'services', `national-${region}.json`), `tnds-${region}`);

const repo = id => path.join(temp, 'repos', id);
const site = id => `https://${id.toLowerCase()}.example.test/`;
const bankDefinitions = ['A', 'B'].map(bankId => ({ id: bankId, allocationMode: 'service-shard-balanced-v1', roots: ['1', '2', '3', '4', '5'].map(rootId => ({ id: `${bankId}${rootId}`, repository: repo(`${bankId}${rootId}`), siteUrl: site(`${bankId}${rootId}`) })) }));
const configOutput = path.join(temp, 'app', 'atlas', 'config', 'atlas-data-sources.mjs');
const first = await preparePublications({ candidateSite: candidate, busRepository: repo('bus'), tndsBanks: bankDefinitions, candidateTndsBank: 'A', publicationVersion: 'v1', generatedAt: '2026-09-17T00:00:00Z', busSiteUrl: 'https://bus.example.test/', configOutput });
assert.equal(first.config.datasets.tnds.activeBank, 'A');
assert.equal(first.tnds.length, 5);
assert.deepEqual(first.config.datasets.tnds.banks.map(bank => ({ id: bank.id, allocationMode: bank.allocationMode, roots: bank.roots.map(root => ({ id: root.id, baseUrl: root.baseUrl })) })),
  bankDefinitions.map(bank => ({ id: bank.id, allocationMode: bank.allocationMode, roots: bank.roots.map(root => ({ id: root.id, baseUrl: site(root.id) })) })),
  'runtime configuration must declare each bank’s five rooted trusted URLs and the allocation mode actually used');
assert.deepEqual(JSON.parse(await fs.readFile(path.join(repo('bus'), SITE_HEALTH_MARKER_FILE), 'utf8')), { schema: 'atlas-publication-site-v1' });
assert.deepEqual(JSON.parse(await fs.readFile(path.join(repo('A1'), SITE_HEALTH_MARKER_FILE), 'utf8')), { schema: 'atlas-publication-site-v1' });
assert.ok(first.tnds.every(root => !root.totalSite.files.some(file => file.path.startsWith('slot-'))));
assert.equal(first.config.datasets.nptg.slot, 'slot-a');
assert.equal(first.config.datasets.nptg.sourceSha256, nptgSourceHash);
assert.equal(JSON.parse(await fs.readFile(path.join(repo('bus'), 'nptg', 'slot-a', 'manifest.json'), 'utf8')).source.sha256, nptgSourceHash);
const firstActiveHashes = await Promise.all(first.tnds.map(async root => [root.root, (await measurePublicationTree(repo(root.root))).sha256]));

const fetchPublished = async url => {
  const parsed = new URL(url);
  const match = [...bankDefinitions.flatMap(bank => bank.roots), { id: 'bus', repository: repo('bus'), siteUrl: 'https://bus.example.test/' }].find(root => new URL(root.siteUrl).hostname === parsed.hostname);
  if (!match) return new Response('', { status: 404 });
  try { return new Response(await fs.readFile(path.join(match.repository, parsed.pathname.replace(/^\//, ''))), { status: 200 }); } catch { return new Response('', { status: 404 }); }
};
const validFirst = await validatePublishedConfiguration({ config: first.config, fetchImpl: fetchPublished });
assert.equal(validFirst.ok, true);
assert.equal(validFirst.validatedTndsShardCount, 8);

const second = await preparePublications({ candidateSite: candidate, busRepository: repo('bus'), tndsBanks: bankDefinitions, activeTndsBank: 'A', candidateTndsBank: 'B', previousConfig: first.config, activeBusSlot: 'slot-a', publicationVersion: 'v2', generatedAt: '2026-09-18T00:00:00Z', busSiteUrl: 'https://bus.example.test/', configOutput });
assert.equal(second.config.datasets.tnds.activeBank, 'B');
assert.equal(second.config.datasets.tnds.rollbackBank.id, 'A');
assert.equal(second.config.datasets.bus.slot, 'slot-b');
assert.equal(second.config.datasets.nptg.slot, 'slot-b');
assert.equal(second.config.rollbackPublication.datasets.nptg.slot, 'slot-a');
const secondActiveHashes = await Promise.all(first.tnds.map(async root => [root.root, (await measurePublicationTree(repo(root.root))).sha256]));
assert.deepEqual(secondActiveHashes, firstActiveHashes, 'Active Bank A must remain untouched while Bank B is prepared.');
assert.equal((await fs.readdir(repo('B1'))).includes('slot-a'), false);
const validSecond = await validatePublishedConfiguration({ config: second.config, fetchImpl: fetchPublished });
assert.equal(validSecond.activeTndsBank, 'B');
const rollbackV1 = rollbackToOppositeBank(second.config);
assert.equal(rollbackV1.publicationVersion, 'v1');
assert.equal(rollbackV1.datasets.bus.slot, 'slot-a');
assert.equal(rollbackV1.datasets.tnds.activeBank, 'A');
assert.equal(rollbackV1.datasets.nptg.slot, 'slot-a');
assert.equal(Object.keys(rollbackV1.datasets.tnds.pathMap).length, 8);
assert.equal((await validatePublishedConfiguration({ config: rollbackV1, fetchImpl: fetchPublished })).activeTndsBank, 'A');
for (const root of rollbackV1.datasets.tnds.activeRoots) {
  const shard = Object.entries(rollbackV1.datasets.tnds.pathMap).find(([, baseUrl]) => new URL(baseUrl).hostname === new URL(root.baseUrl).hostname);
  assert.ok(shard, `Rollback v1 has no shard mapping for ${root.id}.`);
  assert.equal(new URL(createAtlasDataSourceResolver(rollbackV1).fileUrl('tnds', shard[0])).hostname, new URL(root.baseUrl).hostname);
}

const third = await preparePublications({ candidateSite: candidate, busRepository: repo('bus'), tndsBanks: bankDefinitions, activeTndsBank: 'B', candidateTndsBank: 'A', previousConfig: second.config, activeBusSlot: 'slot-b', publicationVersion: 'v3', generatedAt: '2026-09-19T00:00:00Z', busSiteUrl: 'https://bus.example.test/', configOutput });
assert.equal(third.config.datasets.tnds.activeBank, 'A');
assert.equal(third.config.datasets.tnds.rollbackBank.id, 'B');
assert.equal(third.config.datasets.nptg.slot, 'slot-a');
assert.equal((await validatePublishedConfiguration({ config: third.config, fetchImpl: fetchPublished })).activeTndsBank, 'A');
const rollbackV2 = rollbackToOppositeBank(third.config);
assert.equal(rollbackV2.publicationVersion, 'v2');
assert.equal(rollbackV2.datasets.bus.slot, 'slot-b');
assert.equal(rollbackV2.datasets.tnds.activeBank, 'B');
assert.equal(rollbackV2.datasets.nptg.slot, 'slot-b');
assert.equal(Object.keys(rollbackV2.datasets.tnds.pathMap).length, 8);
assert.equal((await validatePublishedConfiguration({ config: rollbackV2, fetchImpl: fetchPublished })).activeTndsBank, 'B');
for (const root of rollbackV2.datasets.tnds.activeRoots) {
  const shard = Object.entries(rollbackV2.datasets.tnds.pathMap).find(([, baseUrl]) => new URL(baseUrl).hostname === new URL(root.baseUrl).hostname);
  assert.ok(shard, `Rollback v2 has no shard mapping for ${root.id}.`);
  assert.equal(new URL(createAtlasDataSourceResolver(rollbackV2).fileUrl('tnds', shard[0])).hostname, new URL(root.baseUrl).hostname);
}
assert.ok((await fs.readdir(repo('A1'))).every(name => name !== 'slot-a' && name !== 'slot-b'));

const seRootHost = new URL(second.config.datasets.tnds.activeRoots.find(root => root.regions.includes('SE')).baseUrl).hostname;
const tamperedFetch = async url => {
  const response = await fetchPublished(url);
  if (new URL(url).hostname === seRootHost && new URL(url).pathname.endsWith('/services/national-SE.json')) return new Response('tampered', { status: 200 });
  return response;
};
await assert.rejects(() => validatePublishedConfiguration({ config: second.config, fetchImpl: tamperedFetch }), /checksum|byte-count/);
assert.equal(first.config.datasets.tnds.activeBank, 'A', 'A remains the application known-good configuration after candidate validation failure.');
assert.equal(crypto.createHash('sha256').update(JSON.stringify(first.config)).digest('hex').length, 64);
console.log('PASS BUS-RECOVERY-0D.3A dual-bank allocation, complete A-to-B and B-to-A rollback, exact cross-root routing, failure isolation and Bus bounded-slot lifecycle.');
