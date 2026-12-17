// Read-only production data inspection and application artifact assembly.
// This helper never publishes, deploys, or changes a runtime pointer.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';
const safe = relative => typeof relative === 'string' && !relative.includes('\\')
  && relative.split('/').every(part => part && part !== '.' && part !== '..' && !part.startsWith('.'));
const load = (root, relative) => import(pathToFileURL(path.join(root, relative)).href);
async function write(root, relative, text) {
  assert.ok(safe(relative), 'Unsafe snapshot path');
  const file = path.join(root, ...relative.split('/'));
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text, { flag: 'wx' });
}

export async function materializeLiveSnapshot({ applicationRoot, snapshotRoot, fetchImpl = globalThis.fetch }) {
  const { atlasRuntimeDataEndpoint: endpoint } = await load(applicationRoot, 'atlas/config/atlas-runtime-data-endpoint.mjs');
  const { loadRuntimeDataSources } = await load(applicationRoot, 'src/atlas/infrastructure/runtime-data-configuration.mjs');
  const { renderAtlasDataSourcesModule } = await load(applicationRoot, 'tools/atlas-data-publication/publication.mjs');
  const { dataPublicationIdentity, verifyIbusFixture } = await load(applicationRoot, 'tools/atlas-release/release-boundary.mjs');
  const origin = new URL(endpoint.endpoint).origin;
  const loaded = await loadRuntimeDataSources({ endpoint: endpoint.endpoint, locationOrigin: origin,
    trustedDataPathPrefixes: endpoint.trustedDataPathPrefixes, applicationVersion: endpoint.applicationVersion, fetchImpl });
  const { pointer, status } = loaded;
  assert.equal(pointer.qualificationMode, undefined, 'Production only');
  const read = async (url, expected) => {
    const target = new URL(url);
    assert.equal(target.origin, origin, 'Untrusted data origin');
    assert.ok(endpoint.trustedDataPathPrefixes.some(prefix => target.pathname.startsWith(prefix)), 'Untrusted data path');
    const response = await fetchImpl(target, { cache: 'no-store', credentials: 'omit', redirect: 'error' });
    if (!response.ok) throw new Error('Data unavailable: ' + target + ' HTTP ' + response.status);
    const text = await response.text();
    if (expected) assert.equal(hash(text), expected.toLowerCase(), 'Published data digest mismatch: ' + target);
    return { text, value: JSON.parse(text) };
  };
  const versioned = async (base, relative, digest) => {
    assert.ok(safe(relative), 'Unsafe published path');
    const url = new URL(relative, base);
    url.searchParams.set('_atlas_data', pointer.publicationVersion);
    return read(url, digest);
  };
  const config = await read(new URL(pointer.configurationPath, endpoint.endpoint), pointer.configurationSha256);
  const sources = config.value;
  const statusRecord = await read(new URL(pointer.statusPath, endpoint.endpoint), pointer.manifestIdentity.statusSha256);
  assert.deepEqual(statusRecord.value, status);
  await fs.mkdir(snapshotRoot);
  await write(snapshotRoot, 'active-runtime-pointer.json', json(pointer));
  await write(snapshotRoot, 'atlas/config/atlas-data-sources.json', config.text);
  await write(snapshotRoot, 'atlas/config/atlas-data-sources.mjs', renderAtlasDataSourcesModule(sources));
  await write(snapshotRoot, 'atlas/data/status/manifest.json', statusRecord.text);
  const bus = await versioned(sources.datasets.bus.baseUrl, sources.datasets.bus.manifest || 'manifest.json', pointer.manifestIdentity.busSha256);
  const busPub = await versioned(sources.datasets.bus.baseUrl, sources.datasets.bus.publicationManifest || 'publication-manifest.json', pointer.manifestIdentity.busPublicationSha256);
  await write(snapshotRoot, 'atlas/data/bus/manifest.json', bus.text);
  await write(snapshotRoot, 'atlas/data/bus/publication-manifest.json', busPub.text);
  const tnds = [];
  for (const [index, root] of sources.datasets.tnds.activeRoots.entries()) {
    assert.match(root.id, /^[A-Za-z0-9_-]+$/);
    const manifest = await versioned(root.baseUrl, root.manifest || 'manifest.json', pointer.manifestIdentity.tndsSha256[index]);
    const publication = await versioned(root.baseUrl, root.publicationManifest || sources.datasets.tnds.publicationManifest || 'publication-manifest.json',
      pointer.manifestIdentity.tndsPublicationSha256[index]);
    const prefix = index ? 'atlas/data/bus-tnds/' + root.id : 'atlas/data/bus-tnds';
    await write(snapshotRoot, prefix + '/manifest.json', manifest.text);
    await write(snapshotRoot, prefix + '/publication-manifest.json', publication.text);
    tnds.push(manifest.value);
  }
  const nptg = await versioned(sources.datasets.nptg.baseUrl, sources.datasets.nptg.manifest || 'manifest.json', pointer.manifestIdentity.nptgSha256);
  await write(snapshotRoot, 'atlas/data/nptg/manifest.json', nptg.text);
  for (const [key, relative] of Object.entries(nptg.value.localityShards ?? {})) {
    const descriptor = nptg.value.shards?.[key];
    assert.ok(safe(relative) && relative.startsWith('localities/') && descriptor?.path === relative
      && /^[0-9a-f]{64}$/i.test(descriptor.sha256), 'Invalid NPTG shard identity');
    const shard = await versioned(sources.datasets.nptg.baseUrl, relative, descriptor.sha256);
    assert.equal(Buffer.byteLength(shard.text), descriptor.bytes, 'NPTG shard length mismatch');
    await write(snapshotRoot, 'atlas/data/nptg/' + relative, shard.text);
  }
  let ibus = null, ibusStatus = { state: 'unavailable', reason: 'optional iBus enrichment files are not present in the approved data snapshot' };
  if (sources.datasets.tflIbus?.baseUrl) {
    const ibusBase = sources.datasets.tflIbus.baseUrl;
    const declared = status.optionalSources?.tflIbus;
    assert.match(declared?.manifestSha256 ?? '', /^[0-9a-f]{64}$/i, 'Optional iBus manifest identity is required');
    assert.match(declared?.indexSha256 ?? '', /^[0-9a-f]{64}$/i, 'Optional iBus index identity is required');
    const manifest = await versioned(ibusBase, 'manifest.json', declared.manifestSha256);
    assert.ok(safe(manifest.value.indexPath), 'Unsafe iBus index path');
    const index = await versioned(ibusBase, manifest.value.indexPath, declared.indexSha256);
    await write(snapshotRoot, 'atlas/data/tfl-ibus/manifest.json', manifest.text);
    await write(snapshotRoot, 'atlas/data/tfl-ibus/' + manifest.value.indexPath, index.text);
    ibus = await verifyIbusFixture(path.join(snapshotRoot, 'atlas/data/tfl-ibus'));
    const now = Date.now(), start = Date.parse(ibus.manifest.validFrom), end = Date.parse(ibus.manifest.validTo);
    assert.ok(Number.isFinite(start) && Number.isFinite(end) && start <= now, 'Invalid iBus validity');
    ibusStatus = end < now ? { state: 'expired', reason: 'optional iBus enrichment expired at ' + ibus.manifest.validTo }
      : { state: 'available', reason: 'valid optional iBus enrichment identity supplied' };
  }
  const canonical = value => hash(json(value));
  const identity = dataPublicationIdentity({ dataSources: sources, dataStatus: status,
    busManifestSha256: canonical(bus.value), tndsManifestSha256: tnds.map(canonical),
    nptgManifestSha256: canonical(nptg.value), ibusManifestSha256: ibus ? canonical(ibus.manifest) : null,
    ibusIndexSha256: ibus ? canonical(ibus.index) : null, ibusStatus });
  return { pointer, sources, status, bus: bus.value, tnds, nptg: nptg.value, ibus, ibusStatus, identitySha256: hash(json(identity)) };
}

async function main() {
  const [mode, appArg, snapshotArg, sha, approved, outputArg] = process.argv.slice(2);
  assert.ok(['inspect', 'prepare'].includes(mode) && appArg && snapshotArg, 'Expected inspect|prepare application snapshot SHA [approved SHA output]');
  assert.match(sha ?? '', /^[0-9a-f]{40}$/);
  const app = path.resolve(appArg), snapshot = path.resolve(snapshotArg);
  assert.equal(execFileSync('git', ['-C', app, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), sha);
  assert.equal(execFileSync('git', ['-C', app, 'status', '--porcelain'], { encoding: 'utf8' }).trim(), '');
  if (mode === 'prepare') { assert.match(approved ?? '', /^[0-9a-f]{64}$/); assert.ok(outputArg); }
  const data = await materializeLiveSnapshot({ applicationRoot: app, snapshotRoot: snapshot });
  if (mode === 'prepare') assert.equal(data.identitySha256, approved, 'Live data differs from approved identity');
  const { validateAppOnlyDataSnapshot } = await load(app, 'tools/atlas-release/app-only-data-preflight.mjs');
  const check = await validateAppOnlyDataSnapshot({ snapshotRoot: snapshot, applicationSha: sha,
    approvedDataIdentitySha256: mode === 'prepare' ? approved : data.identitySha256 });
  assert.equal(check.identitySha256, data.identitySha256);
  if (mode === 'inspect') {
    console.log(JSON.stringify({ publicationVersion: data.sources.publicationVersion, identitySha256: data.identitySha256,
      pointer: data.pointer, references: check.availableReferences }, null, 2));
    return;
  }
  const output = path.resolve(outputArg);
  await assert.rejects(fs.access(output), { code: 'ENOENT' }, 'Refusing to replace an existing output');
  const { assembleAppOnlyArtifact } = await load(app, 'tools/atlas-release/release-identity.mjs');
  const release = JSON.parse(await fs.readFile(path.join(app, 'atlas/config/atlas-release.json'), 'utf8'));
  const identity = await assembleAppOnlyArtifact({ appRoot: app, snapshotRoot: snapshot, outputRoot: output,
    expectedApplicationSha: sha, version: release.version, build: release.build, dataSources: data.sources,
    dataStatus: data.status, busManifest: data.bus, tndsManifests: data.tnds, nptgManifest: data.nptg,
    ibusManifest: data.ibus?.manifest ?? null, ibusIndex: data.ibus?.index ?? null, ibusStatus: data.ibusStatus });
  console.log(JSON.stringify({ identity, pointerSha256: hash(json(data.pointer)) }, null, 2));
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
