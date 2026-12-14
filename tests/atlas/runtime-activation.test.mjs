import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadRuntimeDataSources } from '../../src/atlas/infrastructure/runtime-data-configuration.mjs';
import { prepareRuntimeActivation, restoreRuntimeActivation } from '../../tools/atlas-data-publication/runtime-activation.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-runtime-activation-'));
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const version = 's18-fixture-1';
const origin = 'https://joerfreeman02.github.io';
const busSite = `${origin}/atlas-bus-data/`;
const rootIds = ['A1', 'A2', 'A3', 'A4', 'A5'];
const roots = rootIds.map((id, index) => ({ id, baseUrl: `${origin}/atlas-tnds-a${index + 1}/`, manifest: 'manifest.json' }));
const config = {
  schema: 'atlas-data-sources-v2', publicationVersion: version, generatedAt: new Date().toISOString(),
  datasets: {
    bus: { baseUrl: `${busSite}slot-a/`, slot: 'slot-a', manifest: 'manifest.json', publicationManifest: 'publication-manifest.json' },
    tnds: { baseUrl: roots[0].baseUrl, activeBank: 'A', allocationMode: 'service-shard-balanced-v1',
      activeRoots: roots, banks: [{ id: 'A', allocationMode: 'service-shard-balanced-v1', roots },
        { id: 'B', allocationMode: 'service-shard-balanced-v1', roots: roots.map((r, i) => ({ ...r, id: `B${i + 1}`, baseUrl: `${origin}/atlas-tnds-b${i + 1}/` })) }],
      pathMap: { 'services/EA/example.json.gz': roots[0].baseUrl }, publicationManifest: 'publication-manifest.json' },
    nptg: { baseUrl: `${busSite}nptg/slot-a/`, manifest: 'manifest.json', slot: 'slot-a' }
  }
};
const status = { schema: 'atlas-data-status-v1', publicationVersion: version, diagnosticOnly: false,
  productionEligible: true, publicationEligible: true, plannerEligible: true,
  optionalSources: { tflIbus: { state: 'unavailable', reason: 'optional source absent' } } };
const busRepo = path.join(root, 'bus-repository');
await fs.mkdir(path.join(busRepo, 'slot-a'), { recursive: true });
await fs.mkdir(path.join(busRepo, 'nptg', 'slot-a'), { recursive: true });
const busManifest = { schema: 'atlas-prepared-bus-data-v2', publicationVersion: version };
const busPublication = { schema: 'atlas-reference-data-publication-v4', dataset: 'bus', publicationVersion: version,
  slot: 'slot-a', payload: { files: [{ path: 'services/21002.json.gz', bytes: 1, sha256: '1'.repeat(64) }] } };
await fs.writeFile(path.join(busRepo, 'slot-a/manifest.json'), `${JSON.stringify(busManifest)}\n`);
await fs.writeFile(path.join(busRepo, 'slot-a/publication-manifest.json'), `${JSON.stringify(busPublication)}\n`);
const nptgManifest = { schema: 'atlas-prepared-nptg-v1', publicationVersion: version };
await fs.writeFile(path.join(busRepo, 'nptg/slot-a/manifest.json'), `${JSON.stringify(nptgManifest)}\n`);
const repositories = [];
for (const [index, item] of roots.entries()) {
  const repo = path.join(root, `tnds-${item.id}`);
  await fs.mkdir(repo, { recursive: true });
  const manifest = { schema: 'atlas-prepared-bus-tnds-v1', rootId: item.id };
  const manifestText = `${JSON.stringify(manifest)}\n`;
  const publication = { schema: 'atlas-reference-data-publication-v4', dataset: 'tnds', bankId: 'A', rootId: item.id,
    publicationVersion: version, payload: { files: [
      { path: `services/EA/${item.id}.json.gz`, bytes: 1, sha256: String(index + 1).repeat(64) },
      { path: 'manifest.json', bytes: Buffer.byteLength(manifestText), sha256: hash(manifestText) }
    ] } };
  await fs.writeFile(path.join(repo, 'manifest.json'), manifestText);
  await fs.writeFile(path.join(repo, 'publication-manifest.json'), `${JSON.stringify(publication)}\n`);
  repositories.push({ id: item.id, repository: repo });
}
const configFile = path.join(root, 'config.json');
const statusFile = path.join(root, 'status.json');
const planFile = path.join(root, 'plan.json');
await fs.writeFile(configFile, `${JSON.stringify(config, null, 2)}\n`);
await fs.writeFile(statusFile, `${JSON.stringify(status, null, 2)}\n`);
await fs.writeFile(planFile, `${JSON.stringify({ candidateBankId: 'A', banks: [{ id: 'A', roots: repositories }] })}\n`);

try {
  const result = await prepareRuntimeActivation({ configFile, statusFile, busRepository: busRepo, bankPlanFile: planFile });
  assert.equal(result.publicationVersion, version);
  assert.equal(result.tndsRootCount, 5);
  const pointerText = await fs.readFile(result.activePointer, 'utf8');
  const pointer = JSON.parse(pointerText);
  assert.equal(pointer.configurationPath, `config/versions/${version}.json`);
  assert.equal(pointer.statusPath, `data/status/versions/${version}.json`);
  const documents = new Map([
    [`${busSite}active.json`, pointerText],
    [`${busSite}${pointer.configurationPath}`, await fs.readFile(result.configPath, 'utf8')],
    [`${busSite}${pointer.statusPath}`, await fs.readFile(result.statusPath, 'utf8')],
    [`${busSite}slot-a/manifest.json`, await fs.readFile(path.join(busRepo, 'slot-a/manifest.json'), 'utf8')],
    [`${busSite}slot-a/publication-manifest.json`, await fs.readFile(path.join(busRepo, 'slot-a/publication-manifest.json'), 'utf8')],
    [`${busSite}nptg/slot-a/manifest.json`, await fs.readFile(path.join(busRepo, 'nptg/slot-a/manifest.json'), 'utf8')]
  ]);
  for (const [index, item] of roots.entries()) {
    const repo = repositories[index].repository;
    documents.set(`${item.baseUrl}manifest.json`, await fs.readFile(path.join(repo, 'manifest.json'), 'utf8'));
    documents.set(`${item.baseUrl}publication-manifest.json`, await fs.readFile(path.join(repo, 'publication-manifest.json'), 'utf8'));
  }
  const fetchImpl = async url => {
    const text = documents.get(String(url).replace(/\?.*$/, ''));
    return text === undefined ? new Response('', { status: 404 }) : new Response(text, { status: 200 });
  };
  const loaded = await loadRuntimeDataSources({ endpoint: `${busSite}active.json`, locationOrigin: origin,
    trustedDataPathPrefixes: ['/atlas-bus-data/', '/atlas-tnds-a1/', '/atlas-tnds-a2/', '/atlas-tnds-a3/', '/atlas-tnds-a4/', '/atlas-tnds-a5/', '/atlas-tnds-b1/', '/atlas-tnds-b2/', '/atlas-tnds-b3/', '/atlas-tnds-b4/', '/atlas-tnds-b5/'],
    fetchImpl, now: () => Date.now() });
  assert.equal(loaded.pointer.publicationVersion, version);
  assert.equal(loaded.config.runtimeFileIntegrity.tnds['services/EA/A1.json.gz'].sha256, '1'.repeat(64));
  assert.equal(loaded.config.runtimeFileIntegrity.tnds['manifest.json'], undefined,
    'Per-root manifests are verified by their separate pointer identities, not merged as a shared service file.');
  assert.equal(hash(pointerText), hash(await fs.readFile(result.activePointer, 'utf8')));
  const oldVersion = 's18-fixture-prior';
  const oldConfigText = `${JSON.stringify({ ...config, publicationVersion: oldVersion }, null, 2)}\n`;
  const oldStatusText = `${JSON.stringify({ ...status, publicationVersion: oldVersion }, null, 2)}\n`;
  const oldConfigPath = path.join(busRepo, 'config', 'versions', `${oldVersion}.json`);
  const oldStatusPath = path.join(busRepo, 'data', 'status', 'versions', `${oldVersion}.json`);
  await fs.mkdir(path.dirname(oldConfigPath), { recursive: true });
  await fs.mkdir(path.dirname(oldStatusPath), { recursive: true });
  await fs.writeFile(oldConfigPath, oldConfigText);
  await fs.writeFile(oldStatusPath, oldStatusText);
  const priorPointer = { ...pointer, publicationVersion: oldVersion,
    configurationPath: `config/versions/${oldVersion}.json`, configurationSha256: hash(oldConfigText),
    statusPath: `data/status/versions/${oldVersion}.json`,
    manifestIdentity: { ...pointer.manifestIdentity, statusSha256: hash(oldStatusText) } };
  const rollbackPath = path.join(busRepo, 'rollback', 'pointers', `${oldVersion}.json`);
  await fs.mkdir(path.dirname(rollbackPath), { recursive: true });
  await fs.writeFile(rollbackPath, `${JSON.stringify(priorPointer, null, 2)}\n`);
  await restoreRuntimeActivation({ busRepository: busRepo, publicationVersion: oldVersion });
  assert.equal(JSON.parse(await fs.readFile(result.activePointer, 'utf8')).publicationVersion, oldVersion);
  const invalidStatusFile = path.join(root, 'invalid-status.json');
  await fs.writeFile(invalidStatusFile, `${JSON.stringify({ ...status, publicationEligible: false })}\n`);
  await assert.rejects(() => prepareRuntimeActivation({ configFile, statusFile: invalidStatusFile,
    busRepository: busRepo, bankPlanFile: planFile }), /does not meet the requested production or isolated-test activation contract/);
  assert.equal(JSON.parse(await fs.readFile(result.activePointer, 'utf8')).publicationVersion, oldVersion,
    'A rejected activation must preserve the previously active pointer.');

  const isolatedVersion = 's18-isolated-fixture-1';
  const localOrigin = 'http://127.0.0.1:8772/__atlas-review/v2-data/';
  const isolatedConfig = structuredClone(config);
  isolatedConfig.publicationVersion = isolatedVersion;
  isolatedConfig.datasets.bus.baseUrl = `${localOrigin}bus/slot-a/`;
  isolatedConfig.datasets.nptg.baseUrl = `${localOrigin}bus/nptg/slot-a/`;
  isolatedConfig.datasets.tnds.activeRoots = isolatedConfig.datasets.tnds.activeRoots.map((item, i) => ({ ...item, baseUrl: `${localOrigin}tnds/A${i + 1}/` }));
  isolatedConfig.datasets.tnds.roots = isolatedConfig.datasets.tnds.activeRoots;
  isolatedConfig.datasets.tnds.banks = [
    { id: 'A', allocationMode: 'service-shard-balanced-v1', roots: isolatedConfig.datasets.tnds.activeRoots },
    { id: 'B', allocationMode: 'service-shard-balanced-v1', roots: isolatedConfig.datasets.tnds.activeRoots.map((item, i) => ({ ...item, id: `B${i + 1}`, baseUrl: `${localOrigin}tnds/B${i + 1}/` })) }
  ];
  isolatedConfig.datasets.tnds.pathMap = { 'services/EA/example.json.gz': isolatedConfig.datasets.tnds.activeRoots[0].baseUrl };
  for (const [index, item] of roots.entries()) {
    const repo = repositories[index].repository;
    const publicationPath = path.join(repo, 'publication-manifest.json');
    const publication = JSON.parse(await fs.readFile(publicationPath, 'utf8'));
    publication.publicationVersion = isolatedVersion;
    await fs.writeFile(publicationPath, `${JSON.stringify(publication)}\n`);
  }
  const isolatedBusPublicationPath = path.join(busRepo, 'slot-a/publication-manifest.json');
  const isolatedBusPublication = JSON.parse(await fs.readFile(isolatedBusPublicationPath, 'utf8'));
  isolatedBusPublication.publicationVersion = isolatedVersion;
  await fs.writeFile(isolatedBusPublicationPath, `${JSON.stringify(isolatedBusPublication)}\n`);
  const isolatedNptgPath = path.join(busRepo, 'nptg/slot-a/manifest.json');
  const isolatedNptg = JSON.parse(await fs.readFile(isolatedNptgPath, 'utf8'));
  isolatedNptg.publicationVersion = isolatedVersion;
  await fs.writeFile(isolatedNptgPath, `${JSON.stringify(isolatedNptg)}\n`);
  const isolatedStatus = { ...status, publicationVersion: isolatedVersion, diagnosticOnly: true, reviewOnly: true,
    productionEligible: false, publicationEligible: false, plannerEligible: false,
    isolatedTestQualification: { schema: 'atlas-isolated-test-eligibility-evidence-v1', state: 'passed', mode: 'isolated-test',
      publicationVersion: isolatedVersion, checks: { sources: { state: 'passed' }, capacity: { state: 'passed' },
        deterministicAtlasSuite: { state: 'passed' }, optionalEnrichment: { tflIbus: { state: 'unavailable' } } } } };
  delete isolatedStatus.optionalSources;
  const markerPath = path.join(busRepo, '.atlas-isolated-test-root');
  await fs.writeFile(markerPath, `${JSON.stringify({ schema: 'atlas-isolated-test-publication-root-v1' })}\n`);
  const isolatedConfigPath = path.join(root, 'isolated-config.json');
  const isolatedStatusPath = path.join(root, 'isolated-status.json');
  await fs.writeFile(isolatedConfigPath, `${JSON.stringify(isolatedConfig, null, 2)}\n`);
  await fs.writeFile(isolatedStatusPath, `${JSON.stringify(isolatedStatus, null, 2)}\n`);
  const isolatedResult = await prepareRuntimeActivation({ configFile: isolatedConfigPath, statusFile: isolatedStatusPath,
    busRepository: busRepo, bankPlanFile: planFile, qualificationMode: 'isolated-test' });
  const isolatedPointer = JSON.parse(await fs.readFile(isolatedResult.activePointer, 'utf8'));
  assert.equal(isolatedPointer.qualificationMode, 'isolated-test');
  const isolatedDocuments = new Map();
  const isolatedBusSite = `${localOrigin}bus/`;
  isolatedDocuments.set(`${localOrigin}active.json`, await fs.readFile(isolatedResult.activePointer, 'utf8'));
  isolatedDocuments.set(`${localOrigin}${isolatedPointer.configurationPath}`, await fs.readFile(isolatedResult.configPath, 'utf8'));
  isolatedDocuments.set(`${localOrigin}${isolatedPointer.statusPath}`, await fs.readFile(isolatedResult.statusPath, 'utf8'));
  for (const relative of ['slot-a/manifest.json', 'slot-a/publication-manifest.json', 'nptg/slot-a/manifest.json'])
    isolatedDocuments.set(`${isolatedBusSite}${relative}`, await fs.readFile(path.join(busRepo, relative), 'utf8'));
  for (const [index, item] of roots.entries()) {
    const repo = repositories[index].repository;
    const base = `${localOrigin}tnds/A${index + 1}/`;
    isolatedDocuments.set(`${base}manifest.json`, await fs.readFile(path.join(repo, 'manifest.json'), 'utf8'));
    isolatedDocuments.set(`${base}publication-manifest.json`, await fs.readFile(path.join(repo, 'publication-manifest.json'), 'utf8'));
  }
  const isolatedFetch = async url => {
    const text = isolatedDocuments.get(String(url).replace(/\?.*$/, ''));
    return text === undefined ? new Response('', { status: 404 }) : new Response(text, { status: 200 });
  };
  const isolatedLoaded = await loadRuntimeDataSources({ endpoint: `${localOrigin}active.json`, locationOrigin: 'http://127.0.0.1:8772',
    trustedDataPathPrefixes: ['/__atlas-review/v2-data/'], qualificationMode: 'isolated-test', fetchImpl: isolatedFetch });
  assert.equal(isolatedLoaded.status.productionEligible, false);
  assert.equal(isolatedLoaded.status.isolatedTestQualification.state, 'passed');
  assert.equal(isolatedLoaded.status.optionalSources.tflIbus.state, 'unavailable',
    'A missing optional-source summary is derived from the pinned isolated qualification evidence.');
  await restoreRuntimeActivation({ busRepository: busRepo, publicationVersion: oldVersion, qualificationMode: 'isolated-test' });
  assert.equal(JSON.parse(await fs.readFile(isolatedResult.activePointer, 'utf8')).publicationVersion, oldVersion);
  await assert.rejects(() => restoreRuntimeActivation({ busRepository: busRepo, publicationVersion: isolatedVersion }), /matching immutable, eligible configuration and status files/);
  await restoreRuntimeActivation({ busRepository: busRepo, publicationVersion: isolatedVersion, qualificationMode: 'isolated-test' });
  assert.equal(JSON.parse(await fs.readFile(isolatedResult.activePointer, 'utf8')).publicationVersion, isolatedVersion);
  console.log('PASS runtime activation staging: versioned config/status, five-root pointer, manifest identities and pinned file hashes validate before publication.');
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
