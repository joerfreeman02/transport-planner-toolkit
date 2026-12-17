import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { materializeLiveSnapshot } from '../../tools/atlas-release/prepare-app-only-release.mjs';

const app = process.env.ATLAS_REVIEWED_APPLICATION_ROOT;
assert.ok(app, 'Set ATLAS_REVIEWED_APPLICATION_ROOT to the exact reviewed application checkout');
const { validateAppOnlyDataSnapshot } = await import(pathToFileURL(path.resolve(app, 'tools/atlas-release/app-only-data-preflight.mjs')).href);
const { assembleAppOnlyArtifact } = await import(pathToFileURL(path.resolve(app, 'tools/atlas-release/release-identity.mjs')).href);
const hash = value => createHash('sha256').update(value).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';
const { atlasRuntimeDataEndpoint: endpoint } = await import(pathToFileURL(path.resolve(app, 'atlas/config/atlas-runtime-data-endpoint.mjs')).href);
const base = new URL('./', endpoint.endpoint).href;
const version = 'synthetic-contract-fixture';
const roots = ['A1','A2','A3','A4','A5'].map(id => ({ id, baseUrl: base + 'fixture/' + id + '/' }));
const paths = roots.map(root => 'services/EA/' + root.id + '.json');
const config = { schema: 'atlas-data-sources-v2', publicationVersion: version, generatedAt: new Date().toISOString(),
  datasets: { bus: { baseUrl: base + 'fixture/bus/', slot: 'slot-a' },
    tnds: { baseUrl: roots[0].baseUrl, activeBank: 'A', allocationMode: 'service-shard-balanced-v1', activeRoots: roots,
      banks: [{ id: 'A', allocationMode: 'service-shard-balanced-v1', roots }],
      pathMap: Object.fromEntries(paths.map((p, i) => [p, roots[i].baseUrl])) },
    nptg: { baseUrl: base + 'fixture/nptg/' } } };
const sourceHash = hash('synthetic-source');
const status = { schema: 'atlas-bus-refresh-status-v1', status: 'validated', validation: 'passed',
  publicationVersion: version, candidateGeneratedAt: config.generatedAt, diagnosticOnly: false,
  productionEligible: true, publicationEligible: true, plannerEligible: true,
  sources: { nptg: { sourceHash } }, optionalSources: { tflIbus: { state: 'unavailable' } } };
const bus = { schema: 'atlas-prepared-bus-data-v2', services: ['services/bus.json'], sources: { nptg: { sha256: sourceHash } } };
const tnds = { schema: 'atlas-prepared-bus-tnds-v2', services: paths };
const locality = json({ schema: 'atlas-prepared-nptg-localities-v1', shardKey: 'E00', localities: [] });
const nptg = { schema: 'atlas-prepared-nptg-v1', baseVersion: 'fixture', source: { sha256: sourceHash },
  localityShardKeyLength: 3, localityShards: { E00: 'localities/E00.json' },
  shards: { E00: { path: 'localities/E00.json', bytes: Buffer.byteLength(locality), sha256: hash(locality) } } };
function publication(dataset, extra, identity = {}) {
  const files = ['manifest.json', ...extra].sort((a,b) => a.localeCompare(b)).map(p => ({ path: p, bytes: 1, sha256: hash(p) }));
  return { schema: 'atlas-reference-data-publication-v4', dataset, publicationVersion: version, ...identity,
    payload: { files, fileCount: files.length, bytes: files.length, sha256: hash(files.map(f => f.path + ':' + f.sha256 + '\n').join('')) } };
}
const files = new Map();
const put = (url, value) => files.set(url, typeof value === 'string' ? value : json(value));
const busPub = publication('bus', ['services/bus.json'], { slot: 'slot-a' });
put(config.datasets.bus.baseUrl + 'manifest.json', bus);
put(config.datasets.bus.baseUrl + 'publication-manifest.json', busPub);
put(config.datasets.nptg.baseUrl + 'manifest.json', nptg);
put(config.datasets.nptg.baseUrl + 'localities/E00.json', locality);
const tndsPubs = roots.map((root, i) => {
  const pub = publication('tnds', [paths[i]], { bankId: 'A', rootId: root.id });
  put(root.baseUrl + 'manifest.json', tnds);
  put(root.baseUrl + 'publication-manifest.json', pub);
  return pub;
});
const pointer = { schema: 'atlas-data-activation-v1', publicationVersion: version,
  configurationPath: 'config/versions/' + version + '.json', configurationSha256: hash(json(config)),
  applicationCompatibility: { minimumVersion: '2.0.0-beta.2', maximumVersion: '2.0.0-beta.2' },
  statusPath: 'data/status/versions/' + version + '.json',
  manifestIdentity: { busSha256: hash(json(bus)), busPublicationSha256: hash(json(busPub)),
    tndsSha256: roots.map(() => hash(json(tnds))), tndsPublicationSha256: tndsPubs.map(p => hash(json(p))),
    nptgSha256: hash(json(nptg)), statusSha256: hash(json(status)) } };
put(endpoint.endpoint, pointer);
put(new URL(pointer.configurationPath, endpoint.endpoint).href, config);
put(new URL(pointer.statusPath, endpoint.endpoint).href, status);
const fetchImpl = async (url, options = {}) => {
  const exact = new URL(String(url)); exact.search = '';
  assert.equal(options.redirect ?? 'error', 'error');
  const body = files.get(exact.href);
  const ok = options.method === 'HEAD' ? exact.href.startsWith(base) : body !== undefined;
  return { ok, status: ok ? 200 : 404, text: async () => body ?? '' };
};
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-release-snapshot-contract-'));
try {
  const snapshot = path.join(temp, 'snapshot');
  const result = await materializeLiveSnapshot({ applicationRoot: app, snapshotRoot: snapshot, fetchImpl });
  const checked = await validateAppOnlyDataSnapshot({ snapshotRoot: snapshot, applicationSha: '1'.repeat(40),
    approvedDataIdentitySha256: result.identitySha256, fetchImpl });
  assert.equal(checked.ok, true);
  assert.equal(checked.activeTndsRootCount, 5);
  assert.equal(checked.identitySha256, result.identitySha256);
  const release = JSON.parse(await fs.readFile(path.join(app, 'atlas/config/atlas-release.json'), 'utf8'));
  const assembled = await assembleAppOnlyArtifact({ appRoot: app, snapshotRoot: snapshot, outputRoot: path.join(temp, 'app-output'),
    expectedApplicationSha: '1'.repeat(40), version: release.version, build: release.build,
    dataSources: result.sources, dataStatus: result.status, busManifest: result.bus, tndsManifests: result.tnds,
    nptgManifest: result.nptg, ibusManifest: null, ibusIndex: null, ibusStatus: result.ibusStatus });
  assert.equal(assembled.data.publicationVersion, version);
  assert.match(assembled.artifactTreeSha256, /^[0-9a-f]{64}$/);
  await assert.rejects(fs.access(path.join(temp, 'app-output/atlas/data/bus')), { code: 'ENOENT' });
  const shardUrl = config.datasets.nptg.baseUrl + 'localities/E00.json';
  put(shardUrl, 'corrupt');
  await assert.rejects(materializeLiveSnapshot({ applicationRoot: app, snapshotRoot: path.join(temp, 'corrupt'), fetchImpl }), /digest mismatch/);
  put(shardUrl, locality);
  const isolated = { ...pointer, qualificationMode: 'isolated-test' };
  put(endpoint.endpoint, isolated);
  await assert.rejects(materializeLiveSnapshot({ applicationRoot: app, snapshotRoot: path.join(temp, 'isolated'), fetchImpl }), /qualification mode/);
  console.log('PASS production snapshot preparation, five-root integrity, approved identity, corruption and isolated-attestation rejection.');
} finally {
  assert.equal(path.dirname(temp), path.resolve(os.tmpdir()));
  assert.ok(path.basename(temp).startsWith('atlas-release-snapshot-contract-'));
  await fs.rm(temp, { recursive: true, force: true });
}
