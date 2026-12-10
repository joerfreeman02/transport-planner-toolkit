import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { checkRemoteStorageHealth, checkSiteHealthMarker, parsePublicationBanks, preflightPublication, readDeployedConfiguration } from '../../tools/atlas-data-publication/preflight-publication.mjs';

const regionsA = [['SW', 'EA', 'WM'], ['SE', 'NE'], ['EM', 'NW', 'Y']];
const regionsB = [['SW'], ['SE'], ['EA', 'NW'], ['NE', 'WM'], ['EM', 'Y']];
const makeRoots = (bank, regions) => regions.map((assigned, index) => {
  const id = `${bank}${index + 1}`;
  return { id, repository: `owner/${id.toLowerCase()}`, siteUrl: `https://owner.github.io/${id.toLowerCase()}/`, regions: assigned };
});
const banks = [
  { id: 'A', roots: makeRoots('A', regionsA) },
  { id: 'B', roots: makeRoots('B', regionsB) }
];
const deployedRoots = roots => roots.map(root => ({ id: root.id, baseUrl: root.siteUrl, regions: root.regions }));
const valid = { busRepository: 'owner/bus-data', busSiteUrl: 'https://owner.github.io/bus-data/', banksJson: JSON.stringify(banks), activeConfig: { datasets: { tnds: { activeBank: 'A', activeRoots: deployedRoots(banks[0].roots) } } }, token: 'INJECTED_TEST_TOKEN', branch: 'pages-publish', toolkitRepository: 'owner/transport-planner-toolkit' };
const healthyProbe = async () => ({ branchPresent: true });
const healthy = async ({ remote }) => ({ status: 'measured', remote, sizeBytes: 1024, sizeLimitBytes: 3_000_000_000, warning: null });
const writable = async () => ({ push: true, metadata: { size: 1 } });
const marked = async ({ siteUrl }) => ({ ok: true, markerUrl: `${siteUrl}atlas-publication-site.json` });
const dependencies = { probe: healthyProbe, permissionProbe: writable, siteHealthProbe: marked, healthCheck: healthy };
const execFileAsync = promisify(execFile);

assert.throws(() => parsePublicationBanks('{bad'), /not valid JSON/);
assert.throws(() => parsePublicationBanks(JSON.stringify({})), /exactly two banks/);

const duplicateBanks = structuredClone(banks);
duplicateBanks[1].id = 'A';
await assert.rejects(() => preflightPublication({ ...valid, banksJson: JSON.stringify(duplicateBanks), ...dependencies }), /bank IDs must be unique/);

const duplicateRoots = structuredClone(banks);
duplicateRoots[1].roots[0].id = 'A1';
await assert.rejects(() => preflightPublication({ ...valid, banksJson: JSON.stringify(duplicateRoots), ...dependencies }), /root IDs must be unique/);

const duplicateRepositories = structuredClone(banks);
duplicateRepositories[1].roots[0].repository = 'owner/a1';
await assert.rejects(() => preflightPublication({ ...valid, banksJson: JSON.stringify(duplicateRepositories), ...dependencies }), /repository identities must be unique/);

const duplicateSites = structuredClone(banks);
duplicateSites[0].roots[0].siteUrl = 'https://shared.example.test/';
duplicateSites[1].roots[0].siteUrl = 'https://shared.example.test/';
await assert.rejects(() => preflightPublication({ ...valid, banksJson: JSON.stringify(duplicateSites), ...dependencies }), /site URLs must be unique/);

let probeCalls = 0;
await assert.rejects(() => preflightPublication({ ...valid, token: '', ...dependencies, probe: async () => { probeCalls += 1; return { branchPresent: true }; } }), /ATLAS_REFERENCE_DATA_TOKEN/);
assert.equal(probeCalls, 0);

await assert.rejects(() => preflightPublication({ ...valid, ...dependencies, probe: async () => { throw new Error('remote denied'); } }), /preflight failed/);
const bootstrap = await preflightPublication({ ...valid, activeConfig: null, ...dependencies });
assert.equal(bootstrap.ok, true);
assert.equal(bootstrap.bootstrap, true);
assert.equal(bootstrap.repositories.every(item => item.branchPresent && item.writePermission && item.siteHealth.ok), true);

const acceptedLiveTopology = [
  { id: 'A', roots: makeRoots('A', regionsA) },
  { id: 'B', roots: makeRoots('B', regionsB) }
];
const liveFiveThree = await preflightPublication({
  ...valid,
  banksJson: JSON.stringify(acceptedLiveTopology),
  activeConfig: { datasets: { tnds: { activeBank: 'B', activeRoots: deployedRoots(acceptedLiveTopology[1].roots) } } },
  ...dependencies
});
assert.equal(liveFiveThree.ok, true, 'The measured current five-root active / three-root rollback topology is valid.');
assert.equal(liveFiveThree.activeBank, 'B');
assert.equal(liveFiveThree.candidateBank, 'A');
assert.equal(liveFiveThree.repositories.length, 9);

const shardBankA = { id: 'A', allocationMode: 'service-shard-balanced-v1', roots: makeRoots('A', [[], [], [], [], []]).map(root => ({ ...root, regions: undefined })) };
const shardCandidatePreflight = await preflightPublication({
  ...valid,
  banksJson: JSON.stringify([shardBankA, acceptedLiveTopology[1]]),
  activeConfig: { datasets: { tnds: { activeBank: 'B', activeRoots: deployedRoots(acceptedLiveTopology[1].roots) } } },
  ...dependencies
});
assert.equal(shardCandidatePreflight.ok, true, 'a proposed shard-balanced inactive bank can be checked while live region-based Bank B remains active');
assert.equal(shardCandidatePreflight.candidateBank, 'A');
const shardActivePreflight = await preflightPublication({
  ...valid,
  banksJson: JSON.stringify([shardBankA, acceptedLiveTopology[1]]),
  activeConfig: { datasets: { tnds: { activeBank: 'A', activeRoots: shardBankA.roots.map(root => ({ id: root.id, baseUrl: root.siteUrl, regions: ['SW'] })) } } },
  ...dependencies
});
assert.equal(shardActivePreflight.activeBank, 'A', 'shard-balanced deployed root identities do not rely on fixed whole-region allocations');

const incompleteRegions = structuredClone(acceptedLiveTopology);
incompleteRegions[1].roots[0].regions = ['SW', 'SE'];
await assert.rejects(() => preflightPublication({ ...valid, banksJson: JSON.stringify(incompleteRegions), ...dependencies }), /each authoritative region exactly once/);

const mismatchedActive = { datasets: { tnds: { activeBank: 'A', activeRoots: deployedRoots(acceptedLiveTopology[1].roots) } } };
await assert.rejects(() => preflightPublication({ ...valid, activeConfig: mismatchedActive, ...dependencies }), /do not match configured bank A|does not match configured bank A/);
const mismatchedRegions = structuredClone(deployedRoots(acceptedLiveTopology[1].roots));
mismatchedRegions[0].regions = ['SE'];
await assert.rejects(() => preflightPublication({ ...valid, activeConfig: { datasets: { tnds: { activeBank: 'B', activeRoots: mismatchedRegions } } }, banksJson: JSON.stringify(acceptedLiveTopology), ...dependencies }), /region allocation does not match configured bank B/);

await assert.rejects(() => preflightPublication({ ...valid, ...dependencies, probe: async () => ({ branchPresent: false }) }), /required pages-publish branch is absent/);
await assert.rejects(() => preflightPublication({ ...valid, ...dependencies, permissionProbe: async () => ({ push: false }) }), /push permission/);
await assert.rejects(() => preflightPublication({ ...valid, ...dependencies, siteHealthProbe: async () => { throw new Error('marker missing'); } }), /marker missing/);
await assert.rejects(() => preflightPublication({ ...valid, ...dependencies, healthCheck: async () => { throw new Error('health threshold'); } }), /health threshold/);

const marker = { schema: 'atlas-publication-site-v1' };
const response = (status, body = marker) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });
let markerCalls = 0;
const immediateHealth = await checkSiteHealthMarker({ siteUrl: 'https://owner.github.io/a1/', fetchImpl: async () => { markerCalls += 1; return response(200); }, sleepImpl: async () => assert.fail('immediate success must not sleep') });
assert.equal(markerCalls, 1);
assert.equal(immediateHealth.attempts.length, 1);
assert.deepEqual(immediateHealth.attempts.map(item => item.status), [200]);

const backoff = [];
const recoveredHealth = await checkSiteHealthMarker({ siteUrl: 'https://owner.github.io/a1/', fetchImpl: async () => { markerCalls += 1; return response(markerCalls === 2 ? 503 : 200); }, sleepImpl: async delay => backoff.push(delay) });
assert.equal(recoveredHealth.attempts.length, 2);
assert.deepEqual(recoveredHealth.attempts.map(item => item.status), [503, 200]);
assert.deepEqual(backoff, [250]);

let persistentCalls = 0;
await assert.rejects(() => checkSiteHealthMarker({ siteUrl: 'https://owner.github.io/a1/', fetchImpl: async () => { persistentCalls += 1; return response(503, {}); }, sleepImpl: async () => {} }), error => {
  assert.equal(error.attempts.length, 4, 'persistent transient responses must stop after the bounded allowance');
  assert.deepEqual(error.attempts.map(item => item.status), [503, 503, 503, 503]);
  assert.match(error.message, /HTTP 503 after 4 attempts.*503, 503, 503, 503/);
  return true;
});
assert.equal(persistentCalls, 4);

let permanentCalls = 0;
await assert.rejects(() => checkSiteHealthMarker({ siteUrl: 'https://owner.github.io/a1/', fetchImpl: async () => { permanentCalls += 1; return response(404, {}); }, sleepImpl: async () => assert.fail('404 must not be retried') }), /HTTP 404 after 1 attempt/);
assert.equal(permanentCalls, 1);

let invalidMarkerCalls = 0;
await assert.rejects(() => checkSiteHealthMarker({ siteUrl: 'https://owner.github.io/a1/', fetchImpl: async () => { invalidMarkerCalls += 1; return response(200, { schema: 'wrong-site' }); }, sleepImpl: async () => assert.fail('HTTP 200 with invalid identity must not be retried') }), /schema was wrong-site.*no retry/);
assert.equal(invalidMarkerCalls, 1);

let invalidJsonCalls = 0;
await assert.rejects(() => checkSiteHealthMarker({ siteUrl: 'https://owner.github.io/a1/', fetchImpl: async () => { invalidJsonCalls += 1; return { ok: true, status: 200, text: async () => '{not-json' }; }, sleepImpl: async () => assert.fail('invalid marker JSON must not be retried') }), error => {
  assert.match(error.message, /not valid JSON/);
  assert.deepEqual(error.attempts.map(item => item.status), [200]);
  return true;
});
assert.equal(invalidJsonCalls, 1);

let unauthorizedCalls = 0;
await assert.rejects(() => checkSiteHealthMarker({ siteUrl: 'https://owner.github.io/a1/', fetchImpl: async () => { unauthorizedCalls += 1; return response(401, {}); }, sleepImpl: async () => assert.fail('authentication failure must not be retried') }), /HTTP 401 after 1 attempt/);
assert.equal(unauthorizedCalls, 1);

let wrongSiteProbes = 0;
await assert.rejects(() => preflightPublication({ ...valid, busSiteUrl: 'https://other.github.io/bus-data/', ...dependencies, siteHealthProbe: async () => { wrongSiteProbes += 1; return marked({ siteUrl: valid.busSiteUrl }); } }), /must match GitHub Pages project-site contract/);
assert.equal(wrongSiteProbes, 0, 'incorrect repository/site identity must fail before any health request');

await assert.rejects(() => preflightPublication({ ...valid, ...dependencies, activeConfig: { datasets: { tnds: { activeBank: 'Z' } } } }), /active TNDS bank Z is absent/);
await assert.rejects(() => preflightPublication({ ...valid, ...dependencies, busRepository: 'owner/transport-planner-toolkit' }), /must not point to transport-planner-toolkit/);
await assert.rejects(() => preflightPublication({ ...valid, ...dependencies, busSiteUrl: 'http://owner.github.io/bus-data/' }), /must be HTTPS/);

const measured = await checkRemoteStorageHealth({ remote: 'C:/tmp/publication-remote.git', sizeLimitBytes: 10 * 1024, exec: async () => ({ stdout: 'count: 1\nsize: 2\nsize-pack: 3\n' }) });
assert.equal(measured.status, 'measured');
assert.equal(measured.sizeBytes, 5 * 1024);
await assert.rejects(() => checkRemoteStorageHealth({ remote: 'C:/tmp/publication-remote.git', sizeLimitBytes: 4 * 1024, exec: async () => ({ stdout: 'count: 1\nsize: 2\nsize-pack: 3\n' }) }), /health threshold/);
const githubMeasured = await checkRemoteStorageHealth({ remote: 'https://github.com/owner/repo.git', metadata: { size: 1 }, sizeLimitBytes: 2 * 1024 });
assert.equal(githubMeasured.status, 'measured');
assert.equal(githubMeasured.source, 'github-repository-metadata');
await assert.rejects(() => checkRemoteStorageHealth({ remote: 'https://github.com/owner/repo.git', metadata: { size: 4 }, sizeLimitBytes: 3 * 1024 }), /health threshold/);

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-preflight-cli-'));
const missingConfig = path.join(temp, 'missing', 'atlas-data-sources.json');
const malformedConfig = path.join(temp, 'malformed', 'atlas-data-sources.json');
await fs.mkdir(path.dirname(malformedConfig), { recursive: true });
await fs.writeFile(malformedConfig, '{not-json');
await assert.rejects(() => readDeployedConfiguration(malformedConfig), /malformed or unreadable/);
const fixturePath = path.join(temp, 'fixture.json');
await fs.writeFile(fixturePath, JSON.stringify({ branchPresent: true, push: true, marker: true, sizeKilobytes: 1 }));
const cli = await execFileAsync(process.execPath, ['tools/atlas-data-publication/preflight-publication.mjs', '--config', missingConfig, '--fixture', fixturePath], { cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), env: { ...process.env, ATLAS_BUS_DATA_REPOSITORY: 'owner/bus-data', ATLAS_BUS_DATA_SITE_URL: 'https://owner.github.io/bus-data/', ATLAS_TNDS_BANKS_JSON: JSON.stringify(banks), ATLAS_REFERENCE_DATA_TOKEN: 'INJECTED_TEST_TOKEN', GITHUB_REPOSITORY: 'owner/transport-planner-toolkit' }, maxBuffer: 10 * 1024 * 1024 });
const cliResult = JSON.parse(cli.stdout);
assert.equal(cliResult.bootstrap, true);
console.log('PASS production publication preflight: legacy-config CLI bootstrap, seeded branch/marker, write permission, contract safety and repository-health threshold checks.');
