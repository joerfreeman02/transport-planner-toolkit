import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const [appBase, output, runtimeEndpoint] = process.argv.slice(2);
if (!appBase || !output) throw new Error('Usage: node fetch-last-known-good.mjs <atlas-app-base-url> <output-root> [runtime-activation-endpoint]');

const root = new URL(appBase.endsWith('/') ? appBase : `${appBase}/`);
const outputRoot = path.resolve(output);
const fetchText = async url => {
  const response = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
  if (!response.ok) return null;
  return response.text();
};
const fetchBytes = async url => {
  const response = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
  return response.ok ? Buffer.from(await response.arrayBuffer()) : null;
};
const fetchRequiredText = async url => {
  const text = await fetchText(url);
  if (text === null) throw new Error(`Required last-known-good file is unavailable: ${url}`);
  return text;
};
const verifySha256 = (text, expected, label) => {
  const actual = createHash('sha256').update(text).digest('hex');
  if (!/^[0-9a-f]{64}$/i.test(String(expected ?? '')) || actual !== expected.toLowerCase())
    throw new Error(`${label} does not match the active runtime pointer identity.`);
};
const writeJson = async (relative, value) => {
  const target = path.join(outputRoot, relative);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, `${JSON.stringify(value, null, 2)}\n`);
};

let configText;
let activeRuntimePointer = null;
let runtimeStatusText = null;
if (runtimeEndpoint) {
  const endpoint = new URL(runtimeEndpoint);
  if (endpoint.protocol !== 'https:' || endpoint.origin !== root.origin) throw new Error('Runtime activation endpoint must use the application trusted HTTPS origin.');
  activeRuntimePointer = JSON.parse(await fetchRequiredText(endpoint));
  const safeRuntimePath = value => typeof value === 'string' && value.length > 0 && !value.startsWith('/')
    && !value.includes('\\') && value.split('/').every(part => part && part !== '.' && part !== '..');
  if (activeRuntimePointer.schema !== 'atlas-data-activation-v1' || !activeRuntimePointer.manifestIdentity
      || !safeRuntimePath(activeRuntimePointer.configurationPath) || !/^config\/versions\/[A-Za-z0-9._-]+\.json$/.test(activeRuntimePointer.configurationPath)
      || !safeRuntimePath(activeRuntimePointer.statusPath) || !/^data\/status\/versions\/[A-Za-z0-9._-]+\.json$/.test(activeRuntimePointer.statusPath))
    throw new Error('Active runtime pointer has an unsupported schema or incomplete manifest identity.');
  const configUrl = new URL(activeRuntimePointer.configurationPath, endpoint);
  const statusUrl = new URL(activeRuntimePointer.statusPath, endpoint);
  if (configUrl.origin !== endpoint.origin || statusUrl.origin !== endpoint.origin) throw new Error('Active runtime pointer paths escaped the trusted data publication origin.');
  configText = await fetchRequiredText(configUrl);
  verifySha256(configText, activeRuntimePointer.configurationSha256, 'Active runtime configuration');
  runtimeStatusText = await fetchRequiredText(statusUrl);
  verifySha256(runtimeStatusText, activeRuntimePointer.manifestIdentity.statusSha256, 'Active runtime status');
  const activeConfig = JSON.parse(configText);
  const activeStatus = JSON.parse(runtimeStatusText);
  if (activeConfig.publicationVersion !== activeRuntimePointer.publicationVersion
      || activeStatus.publicationVersion !== activeRuntimePointer.publicationVersion
      || activeStatus.diagnosticOnly !== false || activeStatus.productionEligible !== true
      || activeStatus.publicationEligible !== true || activeStatus.plannerEligible !== true)
    throw new Error('Active runtime config and status do not identify one production-eligible publication.');
} else {
  configText = await fetchText(new URL('config/atlas-data-sources.json', root));
}
const configPath = path.join(outputRoot, 'atlas', 'config', 'atlas-data-sources.json');
await fs.mkdir(path.dirname(configPath), { recursive: true });
if (configText) await fs.writeFile(configPath, configText);
const configModuleText = await fetchText(new URL('config/atlas-data-sources.mjs', root));
if (configModuleText) await fs.writeFile(path.join(outputRoot, 'atlas', 'config', 'atlas-data-sources.mjs'), configModuleText);
const config = configText ? JSON.parse(configText) : null;
const tnds = config?.datasets?.tnds ?? {};
const activeRoots = tnds.activeRoots ?? tnds.roots ?? [];
await writeJson('active-publication.json', {
  schema: 'atlas-last-known-good-publication-v2',
  publicationVersion: config?.publicationVersion ?? null,
  bus: { activeSlot: config?.datasets?.bus?.slot ?? null },
  tnds: { activeBank: tnds.activeBank ?? null, activeRoots, rollbackBank: tnds.rollbackBank ?? null }
});
// Keep the small legacy file for operators and older diagnostic tooling.
await writeJson('active-slots.json', {
  bus: config?.datasets?.bus?.slot ?? null,
  tnds: tnds.activeBank ?? tnds.slot ?? null,
  tndsBank: tnds.activeBank ?? null,
  tndsRoots: Object.fromEntries(activeRoots.map(item => [item.id, item.baseUrl ?? null]))
});

const fallback = { bus: new URL('data/bus/', root), tnds: new URL('data/bus-tnds/', root) };
const busBase = config?.datasets?.bus?.baseUrl ? new URL(config.datasets.bus.baseUrl, new URL('config/', root)) : fallback.bus;
const busManifest = config?.datasets?.bus?.manifest || 'manifest.json';
const busText = await fetchText(new URL(busManifest, busBase));
const busPublicationManifest = config?.datasets?.bus?.publicationManifest || 'publication-manifest.json';
const busPublicationText = await fetchText(new URL(busPublicationManifest, busBase));
if (activeRuntimePointer) {
  if (!busText || !busPublicationText) throw new Error('Active runtime Bus manifests are unavailable.');
  verifySha256(busText, activeRuntimePointer.manifestIdentity.busSha256, 'Active Bus manifest');
  verifySha256(busPublicationText, activeRuntimePointer.manifestIdentity.busPublicationSha256, 'Active Bus publication manifest');
}
if (busText) {
  const target = path.join(outputRoot, 'atlas', 'data', 'bus', 'manifest.json');
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, busText);
}
if (busPublicationText) {
  const directory = path.join(outputRoot, 'atlas', 'data', 'bus');
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, 'publication-manifest.json'), busPublicationText);
}
const tndsRoots = activeRoots.length ? activeRoots : [{ id: 'default', baseUrl: tnds.baseUrl || fallback.tnds.toString() }];
for (const [index, item] of tndsRoots.entries()) {
  if (!item?.baseUrl) continue;
  const base = new URL(item.baseUrl, new URL('config/', root));
  const text = await fetchText(new URL(tnds.manifest || 'manifest.json', base));
  if (activeRuntimePointer) {
    const expectedManifest = activeRuntimePointer.manifestIdentity.tndsSha256?.[index];
    if (!text || !expectedManifest) throw new Error(`Active TNDS root manifest ${item.id} is unavailable or unidentified.`);
    verifySha256(text, expectedManifest, `Active TNDS root ${item.id} manifest`);
  }
  const relative = index === 0 ? 'atlas/data/bus-tnds/manifest.json' : `atlas/data/bus-tnds/${item.id || `root-${index + 1}`}/manifest.json`;
  const target = path.join(outputRoot, relative);
  const directory = path.dirname(target);
  await fs.mkdir(directory, { recursive: true });
  if (text) await fs.writeFile(target, text);
  const publicationText = await fetchText(new URL(tnds.publicationManifest || 'publication-manifest.json', base));
  if (activeRuntimePointer) {
    const expectedPublication = activeRuntimePointer.manifestIdentity.tndsPublicationSha256?.[index];
    if (!publicationText || !expectedPublication) throw new Error(`Active TNDS root publication manifest ${item.id} is unavailable or unidentified.`);
    verifySha256(publicationText, expectedPublication, `Active TNDS root ${item.id} publication manifest`);
  }
  if (publicationText) await fs.writeFile(path.join(directory, 'publication-manifest.json'), publicationText);
}
const nptg = config?.datasets?.nptg;
if (nptg?.baseUrl) {
  const nptgBase = new URL(nptg.baseUrl, new URL('config/', root));
  const nptgManifest = await fetchText(new URL(nptg.manifest || 'manifest.json', nptgBase));
  if (activeRuntimePointer) {
    if (!nptgManifest) throw new Error('Active NPTG manifest is unavailable.');
    verifySha256(nptgManifest, activeRuntimePointer.manifestIdentity.nptgSha256, 'Active NPTG manifest');
  }
  if (nptgManifest) {
    const directory = path.join(outputRoot, 'atlas', 'data', 'nptg');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'manifest.json'), nptgManifest);
    const manifest = JSON.parse(nptgManifest);
    const shardPaths = [...new Set(Object.values(manifest.localityShards ?? {}).filter(value => typeof value === 'string'))];
    for (const relative of shardPaths) {
      if (!relative || relative.startsWith('/') || relative.split('/').some(part => !part || part === '.' || part === '..' || part.startsWith('.'))) throw new Error('Published NPTG manifest contains an unsafe locality-shard path.');
      const payload = await fetchBytes(new URL(relative, nptgBase));
      if (!payload) throw new Error(`Published NPTG locality shard is unavailable: ${relative}`);
      const expected = Object.values(manifest.shards ?? {}).find(item => item?.path === relative);
      const digest = createHash('sha256').update(payload).digest('hex');
      if (!expected || expected.bytes !== payload.byteLength || expected.sha256 !== digest) throw new Error(`Published NPTG locality shard failed its manifest integrity check: ${relative}`);
      const target = path.join(directory, relative);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, payload);
    }
  }
}
const status = runtimeStatusText ?? await fetchText(new URL('data/status/manifest.json', root));
if (status) {
  const target = path.join(outputRoot, 'atlas', 'data', 'status', 'manifest.json');
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, status);
}
if (activeRuntimePointer) await writeJson('active-runtime-pointer.json', activeRuntimePointer);
const releaseIdentity = await fetchText(new URL('config/atlas-release-identity.json', root));
if (releaseIdentity) {
  JSON.parse(releaseIdentity);
  const target = path.join(outputRoot, 'atlas', 'config', 'atlas-release-identity.json');
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, releaseIdentity);
}
const releaseMetadata = await fetchText(new URL('config/atlas-release.json', root));
if (releaseMetadata) {
  JSON.parse(releaseMetadata);
  const target = path.join(outputRoot, 'atlas', 'config', 'atlas-release.json');
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, releaseMetadata);
}
const ibusManifestText = await fetchText(new URL('data/tfl-ibus/manifest.json', root));
if (ibusManifestText) {
  const manifest = JSON.parse(ibusManifestText);
  const indexText = manifest.indexPath ? await fetchText(new URL(`data/tfl-ibus/${manifest.indexPath}`, root)) : null;
  const manifestTarget = path.join(outputRoot, 'atlas', 'data', 'tfl-ibus', 'manifest.json');
  await fs.mkdir(path.dirname(manifestTarget), { recursive: true });
  await fs.writeFile(manifestTarget, ibusManifestText);
  if (indexText) {
    const indexTarget = path.join(outputRoot, 'atlas', 'data', 'tfl-ibus', manifest.indexPath);
    await fs.mkdir(path.dirname(indexTarget), { recursive: true });
    await fs.writeFile(indexTarget, indexText);
  }
}
