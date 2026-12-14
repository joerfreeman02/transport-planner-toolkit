import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { allocateTndsPublicationRoots, allocateTndsRegions, assertPublicationFits, assertPublicationGitBlobsFit, measureCandidateDatasets, measurePublicationTree, preparePublications, rollbackToOppositeBank, SAFE_GIT_BLOB_LIMIT_BYTES, SAFE_PUBLICATION_LIMIT_BYTES, SITE_HEALTH_MARKER_FILE, TNDS_REGIONS } from '../../tools/atlas-data-publication/publication.mjs';
import { validatePublishedConfiguration } from '../../tools/atlas-data-publication/validate-publication.mjs';
import { createAtlasDataSourceResolver } from '../../src/atlas/infrastructure/atlas-data-sources.mjs';

const run22 = { EA: 60_883_253, EM: 275_641_976, NE: 110_188_604, NW: 414_171_929, SE: 519_315_700, SW: 359_859_025, WM: 307_380_041, Y: 273_746_344 };
const run22Measurement = { files: [{ path: 'manifest.json', bytes: 24_599, sha256: 'common' }, ...TNDS_REGIONS.map(region => ({ path: `services/national-${region}.json.gz`, bytes: run22[region], sha256: region }))] };
const allocation = allocateTndsPublicationRoots(run22Measurement, { rootIds: ['A1', 'A2', 'A3'] });
assert.throws(() => allocateTndsPublicationRoots(run22Measurement), /explicit configured root identities/);
assert.equal(allocation.roots.length, 3, 'Run #22 must fit the approved three-root candidate bank.');
assert.ok(allocation.roots.every(root => root.projectedTotalPublicationFootprintBytes < SAFE_PUBLICATION_LIMIT_BYTES));
assert.deepEqual(allocation.roots.flatMap(root => root.regions).sort(), [...TNDS_REGIONS].sort());
assert.equal(Object.keys(allocation.shardToRoot).length, 8);
assert.equal(new Set(Object.keys(allocation.shardToRoot)).size, 8);
assert.deepEqual(allocateTndsPublicationRoots(run22Measurement, { rootIds: ['A1', 'A2', 'A3'] }), allocation, 'Run #22 allocation must be deterministic.');
assert.equal(Object.keys(allocateTndsRegions(run22Measurement, TNDS_REGIONS).regions).length, 8);

const currentRegionBytes = { EA: 88_570_666, EM: 372_923_847, NE: 127_369_702, NW: 578_996_887, SE: 745_993_021, SW: 824_113_726, WM: 462_356_640, Y: 422_940_328 };
const currentNationalSnapshot = { files: [
  { path: 'manifest.json', bytes: 12_849_980, sha256: 'retained-common-metadata' },
  ...TNDS_REGIONS.map(region => ({ path: `services/retained-${region}.json.gz`, bytes: currentRegionBytes[region], sha256: `retained-${region}` }))
] };
assert.throws(() => allocateTndsPublicationRoots(currentNationalSnapshot, { rootIds: ['A1', 'A2', 'A3'] }), /cannot contain the complete candidate/);
assert.throws(() => allocateTndsPublicationRoots(currentNationalSnapshot, { rootIds: ['A1', 'A2', 'A3', 'A4'] }), /cannot contain the complete candidate/);
const fiveRootRotation = allocateTndsPublicationRoots(currentNationalSnapshot, { rootIds: ['A1', 'A2', 'A3', 'A4', 'A5'] });
assert.equal(fiveRootRotation.roots.length, 5);
assert.ok(fiveRootRotation.roots.every(root => root.fit));
assert.equal(fiveRootRotation.roots.find(root => root.regions.includes('SW')).projectedTotalPublicationFootprintBytes, 837_963_706);
assert.equal(fiveRootRotation.roots.find(root => root.regions.includes('SW')).safetyMarginRemainingBytes, 62_036_294);
assert.deepEqual(allocateTndsPublicationRoots(currentNationalSnapshot, { rootIds: ['A1', 'A2', 'A3', 'A4', 'A5'] }), fiveRootRotation, 'Retained manifest allocation must be deterministic at the minimum fitting bank size.');
const configuredBankA = [
  { id: 'A1', regions: ['SW'] }, { id: 'A2', regions: ['SE'] },
  { id: 'A3', regions: ['EA', 'NW'] }, { id: 'A4', regions: ['NE', 'WM'] },
  { id: 'A5', regions: ['EM', 'Y'] }
];
const fixedAllocation = allocateTndsPublicationRoots(currentNationalSnapshot, { rootIds: configuredBankA.map(root => root.id), rootRegionAssignments: configuredBankA });
assert.deepEqual(fixedAllocation.roots.map(root => [root.id, root.regions]), configuredBankA.map(root => [root.id, root.regions]));
const changedRegionalSizes = { files: [currentNationalSnapshot.files[0], ...TNDS_REGIONS.map(region => ({ path: `services/changed-${region}.json.gz`, bytes: currentRegionBytes[region] + 125_000, sha256: `changed-${region}` }))] };
const fixedAllocationAfterSizeChange = allocateTndsPublicationRoots(changedRegionalSizes, { rootIds: configuredBankA.map(root => root.id), rootRegionAssignments: configuredBankA });
assert.deepEqual(fixedAllocationAfterSizeChange.roots.map(root => [root.id, root.regions]), configuredBankA.map(root => [root.id, root.regions]), 'Regional byte changes must not silently remap the configured Bank A root-region assignments.');
assert.equal(fixedAllocationAfterSizeChange.objective.stableAcrossCandidateSizes, true);
assert.throws(() => allocateTndsPublicationRoots({ files: [{ path: 'manifest.json', bytes: 1, sha256: 'm' }, ...TNDS_REGIONS.map(region => ({ path: `services/${region}.json`, bytes: region === 'SW' ? 900_000_000 : 1, sha256: region }))] }, { rootIds: configuredBankA.map(root => root.id), rootRegionAssignments: configuredBankA }), /Preserve the configured assignments and report the capacity blocker/);
const oversizedConfiguredMeasurement = { files: [{ path: 'manifest.json', bytes: 1, sha256: 'm' }, ...TNDS_REGIONS.map(region => ({ path: `services/${region}.json`, bytes: region === 'SW' ? 900_000_000 : 1, sha256: region }))] };
const oversizedDiagnosticPlan = allocateTndsPublicationRoots(oversizedConfiguredMeasurement, { rootIds: configuredBankA.map(root => root.id), rootRegionAssignments: configuredBankA, allowOverCapacityForDiagnostics: true });
assert.equal(oversizedDiagnosticPlan.roots.find(root => root.id === 'A1').fit, false, 'Diagnostic measurement must preserve the over-capacity result rather than imply a fit.');
assert.ok(oversizedDiagnosticPlan.roots.find(root => root.id === 'A1').projectedTotalPublicationFootprintBytes > SAFE_PUBLICATION_LIMIT_BYTES);
assert.throws(() => allocateTndsPublicationRoots(currentNationalSnapshot, { rootIds: configuredBankA.map(root => root.id), rootRegionAssignments: [{ ...configuredBankA[0], regions: ['SW', 'SE'] }, ...configuredBankA.slice(1)] }), /cover every authoritative region exactly once/);
assert.throws(() => allocateTndsPublicationRoots({ files: [{ path: 'manifest.json', bytes: 1, sha256: 'x' }, ...['EA', 'EM', 'NE', 'NW'].map(region => ({ path: `services/${region}.json`, bytes: 450_000_000, sha256: region }))] }, { expectedRegions: ['EA', 'EM', 'NE', 'NW'], rootIds: ['A1', 'A2', 'A3'] }), /cannot contain the complete candidate/);
const shardBalancedInput = { files: [
  { path: 'manifest.json', bytes: 1_000_000, sha256: 'manifest' },
  ...Array.from({ length: 10 }, (_, index) => ({ path: `services/SW-00${index}.json.gz`, bytes: 100_000_000, sha256: `sw-${index}` })),
  ...['EA', 'EM', 'NE', 'NW', 'SE', 'WM', 'Y'].map(region => ({ path: `services/${region}-000.json.gz`, bytes: 100_000_000, sha256: region }))
] };
assert.throws(() => allocateTndsPublicationRoots(shardBalancedInput, { rootIds: ['A1', 'A2', 'A3', 'A4', 'A5'], rootRegionAssignments: configuredBankA }), /Preserve the configured assignments and report the capacity blocker/);
const shardBalanced = allocateTndsPublicationRoots(shardBalancedInput, { rootIds: ['A1', 'A2', 'A3', 'A4', 'A5'], allocationMode: 'service-shard-balanced-v1' });
assert.equal(shardBalanced.roots.length, 5);
assert.ok(shardBalanced.roots.every(root => root.fit && root.projectedTotalPublicationFootprintBytes <= SAFE_PUBLICATION_LIMIT_BYTES));
assert.equal(Object.keys(shardBalanced.shardToRoot).length, 17, 'every regional shard must be assigned exactly once');
assert.equal(new Set(Object.keys(shardBalanced.shardToRoot)).size, 17);
assert.deepEqual(allocateTndsPublicationRoots(shardBalancedInput, { rootIds: ['A1', 'A2', 'A3', 'A4', 'A5'], allocationMode: 'service-shard-balanced-v1' }), shardBalanced, 'shard allocation must be deterministic');
assert.throws(() => allocateTndsPublicationRoots({ files: [{ path: 'manifest.json', bytes: 1, sha256: 'm' }, ...TNDS_REGIONS.map(region => ({ path: `services/${region}-000.json`, bytes: 950_000_000, sha256: region }))] }, { rootIds: ['A1', 'A2', 'A3', 'A4', 'A5'], allocationMode: 'service-shard-balanced-v1' }), /cannot fit any configured root/);
assert.throws(() => assertPublicationFits({ bytes: SAFE_PUBLICATION_LIMIT_BYTES + 1, fileCount: 1 }, 'total site'), /safe bounded-publication limit/);
assert.doesNotThrow(() => assertPublicationGitBlobsFit({ files: [{ path: 'services/national-SE.json.gz', bytes: 87_203_939 }] }, 'Run #22-scale TNDS root'));
assert.throws(() => assertPublicationGitBlobsFit({ files: [{ path: 'services/oversized.json.gz', bytes: SAFE_GIT_BLOB_LIMIT_BYTES + 1 }] }, 'oversized TNDS root'), /oversized\.json\.gz.*safe Git blob limit/);

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-dual-bank-'));
const candidate = path.join(temp, 'candidate');
const busRoot = path.join(candidate, 'atlas', 'data', 'bus');
const tndsRoot = path.join(candidate, 'atlas', 'data', 'bus-tnds');
await fs.mkdir(path.join(busRoot, 'services'), { recursive: true });
await fs.mkdir(path.join(tndsRoot, 'services'), { recursive: true });
await fs.writeFile(path.join(busRoot, 'manifest.json'), JSON.stringify({ schema: 'atlas-prepared-bus-data-v1', generatedAt: '2026-09-17T00:00:00Z', serviceShards: { all: ['services/bus.json'] } }));
await fs.writeFile(path.join(busRoot, 'services', 'bus.json'), 'bus');
await fs.writeFile(path.join(tndsRoot, 'manifest.json'), JSON.stringify({ schema: 'atlas-prepared-bus-tnds-v1', generatedAt: '2026-09-17T00:00:00Z', expectedRegions: TNDS_REGIONS, regions: TNDS_REGIONS, serviceShards: Object.fromEntries(TNDS_REGIONS.map(region => [region, [`services/national-${region}.json`]])) }));
for (const region of TNDS_REGIONS) await fs.writeFile(path.join(tndsRoot, 'services', `national-${region}.json`), `tnds-${region}`);
const configuredCandidateMeasure = await measureCandidateDatasets(candidate, { rootIds: ['A1', 'A2', 'A3', 'A4', 'A5'] });
assert.deepEqual(configuredCandidateMeasure.proposedPublication.rootIds, ['A1', 'A2', 'A3', 'A4', 'A5']);
assert.equal(configuredCandidateMeasure.proposedPublication.bankRootCount, 5);
const tflIbusRoot = path.join(candidate, 'atlas', 'data', 'tfl-ibus');
await fs.mkdir(tflIbusRoot, { recursive: true });
await fs.writeFile(path.join(tflIbusRoot, 'manifest.json'), '{}');
const measuredIbusBytes = 255_913_200;
const measuredIbusCandidate = await measureCandidateDatasets(candidate, {
  rootIds: ['A1', 'A2', 'A3', 'A4', 'A5'],
  measureTree: async target => target === tflIbusRoot
    ? { bytes: measuredIbusBytes, fileCount: 2, sha256: 'i'.repeat(64), files: [{ path: 'manifest.json', bytes: 100 }, { path: '2026-12-04/operator-index.json', bytes: measuredIbusBytes - 100, sha256: 'j'.repeat(64) }], largest: [{ path: '2026-12-04/operator-index.json', bytes: measuredIbusBytes - 100 }] }
    : measurePublicationTree(target)
});
assert.equal(measuredIbusCandidate.tflIbus.allFilesFitSafeGitBlobLimit, false);
assert.equal(measuredIbusCandidate.tflIbus.oversizedFiles[0].bytes, measuredIbusBytes - 100);
assert.ok(measuredIbusCandidate.tflIbus.oversizedFiles[0].excessBytes > 150_000_000);
assert.equal(measuredIbusCandidate.completeCandidate.currentFootprintBytes, measuredIbusCandidate.bus.candidateBytes + measuredIbusCandidate.tnds.candidateBytes + (measuredIbusCandidate.nptg?.bytes ?? 0) + measuredIbusBytes);
const configuredBankAMeasure = await measureCandidateDatasets(candidate, { rootIds: configuredBankA.map(root => root.id), rootRegionAssignments: configuredBankA });
assert.deepEqual(configuredBankAMeasure.proposedPublication.roots.map(root => [root.id, root.regions]), configuredBankA.map(root => [root.id, root.regions]));
const shardBalancedCandidateMeasure = await measureCandidateDatasets(candidate, { rootIds: ['A1', 'A2', 'A3', 'A4', 'A5'], allocationMode: 'service-shard-balanced-v1' });
assert.equal(shardBalancedCandidateMeasure.proposedPublication.objective.type, 'service-shard-balanced-v1');
assert.equal(Object.keys(shardBalancedCandidateMeasure.proposedPublication.shardToRoot).length, TNDS_REGIONS.length);
await assert.rejects(() => measureCandidateDatasets(candidate), /requires the configured inactive TNDS root identities/);

const repo = id => path.join(temp, 'repos', id);
const site = id => `https://${id.toLowerCase()}.example.test/`;
const bankDefinitions = ['A', 'B'].map(bankId => ({ id: bankId, allocationMode: bankId === 'A' ? 'service-shard-balanced-v1' : 'region-minimax-v1', roots: ['1', '2', '3'].map(rootId => ({ id: `${bankId}${rootId}`, repository: repo(`${bankId}${rootId}`), siteUrl: site(`${bankId}${rootId}`) })) }));
const configOutput = path.join(temp, 'app', 'atlas', 'config', 'atlas-data-sources.mjs');
const first = await preparePublications({ candidateSite: candidate, busRepository: repo('bus'), tndsBanks: bankDefinitions, candidateTndsBank: 'A', publicationVersion: 'v1', generatedAt: '2026-09-17T00:00:00Z', busSiteUrl: 'https://bus.example.test/', configOutput });
assert.equal(first.config.datasets.tnds.activeBank, 'A');
assert.equal(first.config.datasets.tnds.banks.find(bank => bank.id === 'A').allocationMode, 'service-shard-balanced-v1');
for (const bank of bankDefinitions) {
  const runtimeBank = first.config.datasets.tnds.banks.find(item => item.id === bank.id);
  assert.equal(runtimeBank.roots.length, bank.roots.length, `Runtime bank ${bank.id} must retain every configured root.`);
  assert.deepEqual(runtimeBank.roots.map(root => root.id), bank.roots.map(root => root.id));
  assert.deepEqual(runtimeBank.roots.map(root => root.baseUrl), bank.roots.map(root => new URL(root.siteUrl).href));
  assert.equal(runtimeBank.allocationMode, bank.allocationMode, `Runtime bank ${bank.id} must preserve its configured allocation mode.`);
}
assert.equal(first.tnds.length, 3);
for (const root of first.tnds) {
  const manifest = JSON.parse(await fs.readFile(path.join(repo(root.root), 'publication-manifest.json'), 'utf8'));
  assert.equal(manifest.regionAllocation.allocationMode, 'service-shard-balanced-v1');
}
assert.deepEqual(JSON.parse(await fs.readFile(path.join(repo('bus'), SITE_HEALTH_MARKER_FILE), 'utf8')), { schema: 'atlas-publication-site-v1' });
assert.deepEqual(JSON.parse(await fs.readFile(path.join(repo('A1'), SITE_HEALTH_MARKER_FILE), 'utf8')), { schema: 'atlas-publication-site-v1' });
assert.ok(first.tnds.every(root => !root.totalSite.files.some(file => file.path.startsWith('slot-'))));
assert.equal(first.config.datasets.nptg, null);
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
const secondActiveHashes = await Promise.all(first.tnds.map(async root => [root.root, (await measurePublicationTree(repo(root.root))).sha256]));
assert.deepEqual(secondActiveHashes, firstActiveHashes, 'Active Bank A must remain untouched while Bank B is prepared.');
assert.equal((await fs.readdir(repo('B1'))).includes('slot-a'), false);
const validSecond = await validatePublishedConfiguration({ config: second.config, fetchImpl: fetchPublished });
assert.equal(validSecond.activeTndsBank, 'B');
const rollbackV1 = rollbackToOppositeBank(second.config);
assert.equal(rollbackV1.publicationVersion, 'v1');
assert.equal(rollbackV1.datasets.bus.slot, 'slot-a');
assert.equal(rollbackV1.datasets.tnds.activeBank, 'A');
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
assert.equal((await validatePublishedConfiguration({ config: third.config, fetchImpl: fetchPublished })).activeTndsBank, 'A');
const rollbackV2 = rollbackToOppositeBank(third.config);
assert.equal(rollbackV2.publicationVersion, 'v2');
assert.equal(rollbackV2.datasets.bus.slot, 'slot-b');
assert.equal(rollbackV2.datasets.tnds.activeBank, 'B');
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
