import assert from 'node:assert/strict';
import { loadRuntimeDataSources, validateRuntimeDataSources } from '../../src/atlas/infrastructure/runtime-data-configuration.mjs';

const now = Date.parse('2026-12-11T12:00:00Z');
const enc = value => `${JSON.stringify(value, null, 2)}\n`;
const hash = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map(x => x.toString(16).padStart(2, '0')).join('');
const origin = 'https://joerfreeman02.github.io';
const prefix = '/atlas-bus-data/';
const makeConfig = (version = 's18-data-1', generatedAt = '2026-12-11T10:00:00Z') => {
  const roots = ['a1', 'a2', 'a3', 'a4', 'a5'].map(id => ({ id, baseUrl: `${origin}${prefix}tnds/${id}/`, manifest: 'manifest.json' }));
  return {
    schema: 'atlas-data-sources-v2', publicationVersion: version, generatedAt,
    datasets: {
      bus: { baseUrl: `${origin}${prefix}bus/`, manifest: 'manifest.json' },
      tnds: { activeBank: 'A', allocationMode: 'service-shard-balanced-v1', activeRoots: roots,
        banks: [{ id: 'A', allocationMode: 'service-shard-balanced-v1', roots }],
        pathMap: { 'services/EA/example.json': roots[0].baseUrl } },
      nptg: { baseUrl: `${origin}${prefix}nptg/`, manifest: 'manifest.json' }
    }
  };
};
const manifests = {
  [`${origin}${prefix}bus/manifest.json`]: { schema: 'bus', version: 's18-data-1' },
  [`${origin}${prefix}bus/publication-manifest.json`]: { schema: 'atlas-reference-data-publication-v4', dataset: 'bus', publicationVersion: 's18-data-1', payload: { files: [{ path: 'services/21002.json.gz', bytes: 4, sha256: 'a'.repeat(64) }] } },
  [`${origin}${prefix}nptg/manifest.json`]: { schema: 'nptg', version: 's18-data-1' },
  ...Object.fromEntries(['a1', 'a2', 'a3', 'a4', 'a5'].flatMap(id => [
    [`${origin}${prefix}tnds/${id}/manifest.json`, { schema: 'tnds', root: id }],
    [`${origin}${prefix}tnds/${id}/publication-manifest.json`, { schema: 'atlas-reference-data-publication-v4', dataset: 'tnds', bankId: 'A', rootId: id, publicationVersion: 's18-data-1', payload: { files: [{ path: `services/EA/${id}.json.gz`, bytes: 4, sha256: id.padEnd(64, 'a').slice(0, 64) }] } }]
  ]))
};
const status = { schema: 'atlas-data-status-v1', publicationVersion: 's18-data-1', diagnosticOnly: false, productionEligible: true, publicationEligible: true, plannerEligible: true,
  optionalSources: { tflIbus: { state: 'unavailable', reason: 'not included in this national candidate' } } };

async function fixture({ version = 's18-data-1', generatedAt, statusValue, mutatePointer, omitUrl, badConfigHash = false } = {}) {
  const configText = enc(makeConfig(version, generatedAt));
  const manifestTexts = Object.fromEntries(await Promise.all(Object.entries(manifests).map(async ([url, value]) => [url, enc(value)])));
  const statusText = enc(statusValue ?? { ...status, publicationVersion: version });
  const pointer = {
    schema: 'atlas-data-activation-v1', publicationVersion: version,
    configurationPath: `config/versions/${version}.json`, configurationSha256: badConfigHash ? '0'.repeat(64) : await hash(configText),
    applicationCompatibility: { minimumVersion: '2.0.0-beta.2', maximumVersion: '2.0.0-beta.2' }, statusPath: 'data/status/manifest.json',
    manifestIdentity: { busSha256: await hash(manifestTexts[`${origin}${prefix}bus/manifest.json`]),
      busPublicationSha256: await hash(manifestTexts[`${origin}${prefix}bus/publication-manifest.json`]),
      tndsSha256: await Promise.all(['a1', 'a2', 'a3', 'a4', 'a5'].map(id => hash(manifestTexts[`${origin}${prefix}tnds/${id}/manifest.json`]))),
      tndsPublicationSha256: await Promise.all(['a1', 'a2', 'a3', 'a4', 'a5'].map(id => hash(manifestTexts[`${origin}${prefix}tnds/${id}/publication-manifest.json`]))),
      nptgSha256: await hash(manifestTexts[`${origin}${prefix}nptg/manifest.json`]), statusSha256: await hash(statusText) }
  };
  mutatePointer?.(pointer);
  const pointerUrl = `${origin}${prefix}active.json`;
  const configUrl = `${origin}${prefix}config/versions/${version}.json`;
  const statusUrl = `${origin}${prefix}data/status/manifest.json`;
  const payloads = new Map([[pointerUrl, enc(pointer)], [configUrl, configText], [statusUrl, statusText], ...Object.entries(manifestTexts)]);
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    const exact = new URL(String(url)); exact.search = '';
    const body = payloads.get(exact.href);
    if (body === undefined || String(url).includes(omitUrl ?? '\u0000')) return { ok: false, status: 404, text: async () => '' };
    return { ok: true, status: 200, text: async () => body };
  };
  return { fetchImpl, calls, pointerUrl, configUrl };
}

const valid = validateRuntimeDataSources(makeConfig(), { publicationVersion: 's18-data-1', trustedOrigin: origin, trustedDataPathPrefixes: [prefix] });
assert.equal(valid.datasets.tnds.activeRoots.length, 5);
const loopbackConfig = JSON.parse(JSON.stringify(makeConfig()));
const localOrigin = 'http://127.0.0.1:8772';
for (const dataset of [loopbackConfig.datasets.bus, loopbackConfig.datasets.nptg, ...loopbackConfig.datasets.tnds.activeRoots, ...loopbackConfig.datasets.tnds.banks.flatMap(bank => bank.roots)])
  dataset.baseUrl = dataset.baseUrl.replace(origin, localOrigin);
for (const key of Object.keys(loopbackConfig.datasets.tnds.pathMap)) loopbackConfig.datasets.tnds.pathMap[key] = loopbackConfig.datasets.tnds.pathMap[key].replace(origin, localOrigin);
assert.equal(validateRuntimeDataSources(loopbackConfig, { publicationVersion: 's18-data-1', trustedOrigin: localOrigin,
  trustedDataPathPrefixes: [prefix], qualificationMode: 'isolated-test' }).datasets.tnds.activeRoots.length, 5);
assert.throws(() => validateRuntimeDataSources(loopbackConfig, { publicationVersion: 's18-data-1', trustedOrigin: localOrigin,
  trustedDataPathPrefixes: [prefix] }), /trusted HTTPS origin/);
assert.throws(() => validateRuntimeDataSources(makeConfig(), { publicationVersion: 's18-data-1', trustedOrigin: origin, trustedDataPathPrefixes: ['/'] }), /configured safely/);
assert.throws(() => validateRuntimeDataSources({ ...makeConfig(), schema: 'wrong' }, { publicationVersion: 's18-data-1', trustedOrigin: origin, trustedDataPathPrefixes: [prefix] }), /schema/);
assert.throws(() => validateRuntimeDataSources({ ...makeConfig(), datasets: { ...makeConfig().datasets, tnds: { ...makeConfig().datasets.tnds, activeRoots: makeConfig().datasets.tnds.activeRoots.slice(0, 4) } } }, { publicationVersion: 's18-data-1', trustedOrigin: origin, trustedDataPathPrefixes: [prefix] }), /five-root/);

const ok = await fixture();
const loaded = await loadRuntimeDataSources({ endpoint: ok.pointerUrl, locationOrigin: origin, trustedDataPathPrefixes: [prefix], fetchImpl: ok.fetchImpl, now: () => now });
assert.equal(loaded.config.publicationVersion, 's18-data-1');
assert.equal(loaded.config.runtimeFileIntegrity.bus['services/21002.json.gz'].sha256, 'a'.repeat(64));
assert.equal(loaded.config.runtimeFileIntegrity.tnds['services/EA/a1.json.gz'].bytes, 4);
assert.equal(loaded.status.optionalSources.tflIbus.state, 'unavailable');
const testOnlyStatus = { ...status, isolatedTestQualification: { schema: 'atlas-isolated-test-eligibility-evidence-v1', state: 'passed', mode: 'isolated-test' } };
const testOnlyFixture = await fixture({ statusValue: testOnlyStatus });
await assert.rejects(loadRuntimeDataSources({ endpoint: testOnlyFixture.pointerUrl, locationOrigin: origin,
  trustedDataPathPrefixes: [prefix], fetchImpl: testOnlyFixture.fetchImpl, now: () => now }), /not publication eligible/);
assert.equal(ok.calls[0].options.cache, 'no-store', 'only mutable activation pointer bypasses caches');
assert.equal(ok.calls.some(call => call.url === ok.configUrl && call.options.cache === 'default'), true, 'version-pinned config can use normal immutable caching');
await assert.rejects(loadRuntimeDataSources({ endpoint: ok.pointerUrl, locationOrigin: 'https://other.example', trustedDataPathPrefixes: [prefix], fetchImpl: ok.fetchImpl, now: () => now }), /same origin/);
const badHash = await fixture({ badConfigHash: true });
await assert.rejects(loadRuntimeDataSources({ endpoint: badHash.pointerUrl, locationOrigin: origin, trustedDataPathPrefixes: [prefix], fetchImpl: badHash.fetchImpl, now: () => now }), /SHA-256/);
const badPath = await fixture({ mutatePointer: pointer => { pointer.configurationPath = 'https://evil.example/payload.json'; } });
await assert.rejects(loadRuntimeDataSources({ endpoint: badPath.pointerUrl, locationOrigin: origin, trustedDataPathPrefixes: [prefix], fetchImpl: badPath.fetchImpl, now: () => now }), /pointer failed/);
const incompatible = await fixture({ mutatePointer: pointer => { pointer.applicationCompatibility.maximumVersion = '3.0.0'; } });
await assert.rejects(loadRuntimeDataSources({ endpoint: incompatible.pointerUrl, locationOrigin: origin, trustedDataPathPrefixes: [prefix], fetchImpl: incompatible.fetchImpl, now: () => now }), /incompatible/);
const stale = await fixture({ generatedAt: '2026-11-01T00:00:00Z' });
await assert.rejects(loadRuntimeDataSources({ endpoint: stale.pointerUrl, locationOrigin: origin, trustedDataPathPrefixes: [prefix], fetchImpl: stale.fetchImpl, now: () => now }), /expired national data currentness/);
const unavailable = await fixture({ omitUrl: '/nptg/manifest.json' });
await assert.rejects(loadRuntimeDataSources({ endpoint: unavailable.pointerUrl, locationOrigin: origin, trustedDataPathPrefixes: [prefix], fetchImpl: unavailable.fetchImpl, now: () => now }), /data root is unavailable/);
const falseIbus = await fixture({ statusValue: { ...status, optionalSources: { tflIbus: { state: 'mystery' } } } });
await assert.rejects(loadRuntimeDataSources({ endpoint: falseIbus.pointerUrl, locationOrigin: origin, trustedDataPathPrefixes: [prefix], fetchImpl: falseIbus.fetchImpl, now: () => now }), /truthful optional iBus/);
console.log('PASS runtime config identity, five-root routing, immutable-config hash, pinned manifests, compatibility, freshness, trusted paths, optional-iBus status, and fail-closed root errors.');
