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
  const publication = { schema: 'atlas-reference-data-publication-v4', dataset: 'tnds', bankId: 'A', rootId: item.id,
    publicationVersion: version, payload: { files: [{ path: `services/EA/${item.id}.json.gz`, bytes: 1, sha256: String(index + 1).repeat(64) }] } };
  await fs.writeFile(path.join(repo, 'manifest.json'), `${JSON.stringify(manifest)}\n`);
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
    busRepository: busRepo, bankPlanFile: planFile }), /not eligible for runtime activation/);
  assert.equal(JSON.parse(await fs.readFile(result.activePointer, 'utf8')).publicationVersion, oldVersion,
    'A rejected activation must preserve the previously active pointer.');
  console.log('PASS runtime activation staging: versioned config/status, five-root pointer, manifest identities and pinned file hashes validate before publication.');
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
