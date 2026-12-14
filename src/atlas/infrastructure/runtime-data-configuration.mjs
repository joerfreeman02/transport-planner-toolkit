const MAX_AGE_MS = 8 * 24 * 60 * 60 * 1000;

const sha256 = async text => {
  if (!globalThis.crypto?.subtle) throw new Error('Web Crypto is required to verify the active ATLAS data configuration.');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
};

const safeRelative = value => typeof value === 'string' && value.length > 0
  && !value.startsWith('/') && !value.includes('\\')
  && value.split('/').every(part => part && part !== '.' && part !== '..');

function pathIsWithin(pathname, prefix) {
  const clean = String(prefix).endsWith('/') ? String(prefix) : `${prefix}/`;
  return pathname.startsWith(clean);
}

function allowedDataUrl(value, { origin, dataPathPrefixes, allowLoopbackHttp = false }) {
  let url;
  try { url = new URL(String(value), `${origin}/`); } catch { throw new Error(`Invalid data URL in active configuration: ${value}`); }
  const localHttp = allowLoopbackHttp && url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if ((!localHttp && url.protocol !== 'https:') || url.origin !== origin || url.username || url.password || url.search || url.hash)
    throw new Error(`Active data URL is outside the trusted HTTPS origin: ${value}`);
  if (!dataPathPrefixes.some(prefix => pathIsWithin(url.pathname, prefix)))
    throw new Error(`Active data URL is outside the approved publication paths: ${value}`);
  return url.href.endsWith('/') ? url.href : `${url.href}/`;
}

function publicationFileHashes(publication, { dataset, publicationVersion, bankId = null, rootId = null } = {}) {
  if (publication?.schema !== 'atlas-reference-data-publication-v4'
      || publication.dataset !== dataset || publication.publicationVersion !== publicationVersion
      || (bankId && publication.bankId !== bankId) || (rootId && publication.rootId !== rootId)
      || !Array.isArray(publication.payload?.files) || !publication.payload.files.length)
    throw new Error(`Active ${dataset} publication manifest has an incompatible identity or no file integrity index.`);
  const files = {};
  for (const file of publication.payload.files) {
    if (!safeRelative(file?.path) || !/^[0-9a-f]{64}$/i.test(String(file?.sha256 ?? ''))
        || !Number.isSafeInteger(file?.bytes) || file.bytes < 0)
      throw new Error(`Active ${dataset} publication manifest contains an invalid file integrity record.`);
    const record = Object.freeze({ bytes: file.bytes, sha256: file.sha256.toLowerCase() });
    if (files[file.path] && (files[file.path].bytes !== record.bytes || files[file.path].sha256 !== record.sha256))
      throw new Error(`Active ${dataset} publication roots disagree on shared file ${file.path}.`);
    files[file.path] = record;
  }
  return files;
}

export function validateRuntimeDataSources(config, { publicationVersion, trustedOrigin, trustedDataPathPrefixes = [], qualificationMode = 'production' } = {}) {
  if (config?.schema !== 'atlas-data-sources-v2') throw new Error('Active ATLAS data configuration schema is unsupported.');
  if (!publicationVersion || config.publicationVersion !== publicationVersion) throw new Error('Active ATLAS data configuration version does not match its activation pointer.');
  if (!Array.isArray(trustedDataPathPrefixes) || trustedDataPathPrefixes.length < 1
      || trustedDataPathPrefixes.some(prefix => typeof prefix !== 'string' || !prefix.startsWith('/') || prefix === '/' || prefix.includes('..') || prefix.includes('?') || prefix.includes('#')))
    throw new Error('Trusted ATLAS data path prefixes are not configured safely by the application.');
  const origin = new URL(trustedOrigin).origin;
  const allowLoopbackHttp = qualificationMode === 'isolated-test' && new URL(origin).protocol === 'http:'
    && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname);
  const datasets = config.datasets ?? {};
  const bus = datasets.bus;
  const tnds = datasets.tnds;
  const nptg = datasets.nptg;
  if (!bus?.baseUrl || !tnds?.activeBank || !Array.isArray(tnds.activeRoots) || tnds.activeRoots.length !== 5 || !nptg?.baseUrl)
    throw new Error('Active national Bus, five-root TNDS and NPTG dataset configuration is incomplete.');
  const trusted = { origin, dataPathPrefixes: trustedDataPathPrefixes, allowLoopbackHttp };
  allowedDataUrl(bus.baseUrl, trusted);
  allowedDataUrl(nptg.baseUrl, trusted);
  const roots = new Map();
  for (const root of tnds.activeRoots) {
    if (!root?.id || roots.has(String(root.id))) throw new Error('Active TNDS roots must have unique explicit identities.');
    roots.set(String(root.id), allowedDataUrl(root.baseUrl, trusted));
  }
  if (tnds.allocationMode !== 'service-shard-balanced-v1') throw new Error('Active TNDS bank does not declare the approved service-shard-balanced allocation mode.');
  const bank = (tnds.banks ?? []).find(item => String(item.id) === String(tnds.activeBank));
  if (!bank || bank.allocationMode !== 'service-shard-balanced-v1' || bank.roots?.length !== 5)
    throw new Error('Active TNDS bank has no matching five-root balanced bank declaration.');
  for (const declaredBank of tnds.banks ?? []) {
    if (declaredBank.allocationMode !== 'service-shard-balanced-v1' || declaredBank.roots?.length !== 5)
      throw new Error(`TNDS bank ${declaredBank.id} is not a complete five-root shard-balanced bank.`);
    const ids = new Set();
    for (const root of declaredBank.roots) {
      if (!root?.id || ids.has(String(root.id))) throw new Error(`TNDS bank ${declaredBank.id} has duplicate or missing root identities.`);
      ids.add(String(root.id));
      allowedDataUrl(root.baseUrl, trusted);
    }
  }
  if (bank.roots.some((root, i) => String(root.id) !== String(tnds.activeRoots[i].id) || allowedDataUrl(root.baseUrl, trusted) !== roots.get(String(root.id))))
    throw new Error('Active TNDS roots do not match the declared active bank routing and order.');
  const pathMap = tnds.pathMap ?? {};
  if (Object.keys(pathMap).length === 0) throw new Error('Active TNDS service-shard path map is empty.');
  for (const [relativePath, target] of Object.entries(pathMap)) {
    if (!safeRelative(relativePath) || !relativePath.startsWith('services/')) throw new Error(`Invalid TNDS path-map key: ${relativePath}`);
    const targetUrl = allowedDataUrl(target, trusted);
    if (![...roots.values()].includes(targetUrl)) throw new Error(`TNDS shard ${relativePath} maps outside the active bank roots.`);
  }
  const normalise = (item, url) => Object.freeze({ ...item, baseUrl: url });
  const ibus = datasets.tflIbus?.baseUrl ? normalise(datasets.tflIbus, allowedDataUrl(datasets.tflIbus.baseUrl, trusted)) : datasets.tflIbus ?? null;
  return Object.freeze({ ...config, runtimePinnedRequests: true, datasets: Object.freeze({
    ...datasets,
    bus: normalise(bus, allowedDataUrl(bus.baseUrl, trusted)),
    tnds: Object.freeze({ ...tnds, activeRoots: Object.freeze(tnds.activeRoots.map(root => normalise(root, roots.get(String(root.id))))), pathMap: Object.freeze({ ...pathMap }) }),
    nptg: normalise(nptg, allowedDataUrl(nptg.baseUrl, trusted)),
    ...(ibus ? { tflIbus: ibus } : {})
  }) });
}

async function readJson(fetchImpl, url, { noStore = false } = {}) {
  const response = await fetchImpl(url, { cache: noStore ? 'no-store' : 'default', credentials: 'omit', redirect: 'error' });
  if (!response.ok) throw new Error(`Published ATLAS data is unavailable (HTTP ${response.status}): ${url}`);
  const text = await response.text();
  let value;
  try { value = JSON.parse(text); } catch { throw new Error(`Published ATLAS data is malformed: ${url}`); }
  return { text, value };
}

export async function loadRuntimeDataSources({ endpoint, locationOrigin, trustedDataPathPrefixes, applicationVersion = '2.0.0-beta.2', fetchImpl = globalThis.fetch, now = Date.now, qualificationMode = 'production' } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('Fetch is required to load the active ATLAS data configuration.');
  const appOrigin = new URL(locationOrigin).origin;
  const endpointUrl = new URL(endpoint);
  const localTestOrigin = qualificationMode === 'isolated-test' && endpointUrl.protocol === 'http:'
    && ['127.0.0.1', 'localhost', '[::1]'].includes(endpointUrl.hostname)
    && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(appOrigin).hostname);
  if ((!localTestOrigin && endpointUrl.protocol !== 'https:') || endpointUrl.origin !== appOrigin)
    throw new Error('The active ATLAS configuration pointer must be served from the application’s trusted same origin.');
  const refreshUrl = new URL(endpointUrl);
  refreshUrl.searchParams.set('_atlas_refresh', String(now()));
  const pointer = (await readJson(fetchImpl, refreshUrl, { noStore: true })).value;
  if (pointer?.schema !== 'atlas-data-activation-v1' || !pointer.publicationVersion || !safeRelative(pointer.configurationPath)
      || !/^config\/versions\/[A-Za-z0-9._-]+\.json$/.test(pointer.configurationPath) || !/^[0-9a-f]{64}$/i.test(String(pointer.configurationSha256 ?? '')))
    throw new Error('Active ATLAS data configuration pointer failed schema or identity validation.');
  if ((qualificationMode === 'isolated-test' && pointer.qualificationMode !== 'isolated-test')
      || (qualificationMode !== 'isolated-test' && pointer.qualificationMode !== undefined))
    throw new Error('Activation pointer qualification mode does not match the running application.');
  if (pointer.applicationCompatibility?.minimumVersion !== applicationVersion || pointer.applicationCompatibility?.maximumVersion !== applicationVersion)
    throw new Error('Active data configuration is incompatible with the running ATLAS application.');
  const configUrl = new URL(pointer.configurationPath, endpointUrl);
  if (configUrl.origin !== appOrigin || !trustedDataPathPrefixes.some(prefix => pathIsWithin(configUrl.pathname, prefix)))
    throw new Error('Versioned ATLAS data configuration escaped the application-approved publication paths.');
  const configResponse = await fetchImpl(configUrl, { cache: 'default', credentials: 'omit', redirect: 'error' });
  if (!configResponse.ok) throw new Error(`Versioned ATLAS data configuration is unavailable (HTTP ${configResponse.status}).`);
  const configText = await configResponse.text();
  if ((await sha256(configText)) !== pointer.configurationSha256.toLowerCase()) throw new Error('Versioned ATLAS data configuration SHA-256 does not match the activation pointer.');
  let config;
  try { config = JSON.parse(configText); } catch { throw new Error('Versioned ATLAS data configuration is malformed.'); }
  const validated = validateRuntimeDataSources(config, { publicationVersion: pointer.publicationVersion, trustedOrigin: endpointUrl.origin, trustedDataPathPrefixes, qualificationMode });
  const ageMs = now() - Date.parse(validated.generatedAt ?? '');
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > MAX_AGE_MS) throw new Error('Active ATLAS data configuration has missing or expired national data currentness.');
  if (!pointer.manifestIdentity || !/^[0-9a-f]{64}$/i.test(pointer.manifestIdentity.busSha256 ?? '')
      || !/^[0-9a-f]{64}$/i.test(pointer.manifestIdentity.busPublicationSha256 ?? '')
      || !/^[0-9a-f]{64}$/i.test(pointer.manifestIdentity.nptgSha256 ?? '')
      || !Array.isArray(pointer.manifestIdentity.tndsSha256) || pointer.manifestIdentity.tndsSha256.length !== 5
      || !/^[0-9a-f]{64}$/i.test(pointer.manifestIdentity.statusSha256 ?? ''))
    throw new Error('Activation pointer has incomplete Bus, TNDS, NPTG or status manifest identities.');
  const dataUrl = (base, filename) => {
    const url = new URL(filename, base);
    url.searchParams.set('_atlas_data', pointer.publicationVersion);
    return url.href;
  };
  const verify = async (url, expected) => {
    const response = await fetchImpl(url, { cache: 'default', credentials: 'omit', redirect: 'error' });
    if (!response.ok) throw new Error(`Active ATLAS data root is unavailable (HTTP ${response.status}): ${url}`);
    const text = await response.text();
    if ((await sha256(text)) !== expected.toLowerCase()) throw new Error(`Active ATLAS manifest identity mismatch: ${url}`);
    try { return JSON.parse(text); } catch { throw new Error(`Active ATLAS manifest is malformed: ${url}`); }
  };
  const busManifestPath = validated.datasets.bus.manifest || 'manifest.json';
  const busPublicationManifestPath = validated.datasets.bus.publicationManifest || 'publication-manifest.json';
  await verify(dataUrl(validated.datasets.bus.baseUrl, busManifestPath), pointer.manifestIdentity.busSha256);
  const busPublicationManifest = await verify(dataUrl(validated.datasets.bus.baseUrl, busPublicationManifestPath), pointer.manifestIdentity.busPublicationSha256);
  const runtimeFileIntegrity = { bus: publicationFileHashes(busPublicationManifest, { dataset: 'bus', publicationVersion: pointer.publicationVersion }) };
  runtimeFileIntegrity.bus[busManifestPath] = Object.freeze({ bytes: null, sha256: pointer.manifestIdentity.busSha256.toLowerCase() });
  runtimeFileIntegrity.bus[busPublicationManifestPath] = Object.freeze({ bytes: null, sha256: pointer.manifestIdentity.busPublicationSha256.toLowerCase() });
  const roots = validated.datasets.tnds.activeRoots;
  if (!Array.isArray(pointer.manifestIdentity.tndsPublicationSha256) || pointer.manifestIdentity.tndsPublicationSha256.length !== roots.length
      || pointer.manifestIdentity.tndsPublicationSha256.some(value => !/^[0-9a-f]{64}$/i.test(String(value ?? ''))))
    throw new Error('Activation pointer has incomplete TNDS publication-file identities.');
  runtimeFileIntegrity.tnds = {};
  for (let i = 0; i < roots.length; i++) {
    const root = roots[i];
    const manifestPath = root.manifest || 'manifest.json';
    const publicationManifestPath = root.publicationManifest || validated.datasets.tnds.publicationManifest || 'publication-manifest.json';
    const manifest = await verify(dataUrl(root.baseUrl, manifestPath), pointer.manifestIdentity.tndsSha256[i]);
    const publication = await verify(dataUrl(root.baseUrl, publicationManifestPath), pointer.manifestIdentity.tndsPublicationSha256[i]);
    const files = publicationFileHashes(publication, { dataset: 'tnds', publicationVersion: pointer.publicationVersion,
      bankId: validated.datasets.tnds.activeBank, rootId: root.id });
    for (const [relativePath, descriptor] of Object.entries(files)) {
      // Root manifests are independently pinned in the activation pointer. A
      // national shard publication may also list its manifest in the payload
      // inventory; merging that root-specific metadata into the shared service
      // file index would collide with the next root's manifest identity.
      if (relativePath === manifestPath || relativePath === publicationManifestPath) continue;
      const previous = runtimeFileIntegrity.tnds[relativePath];
      if (previous && (previous.bytes !== descriptor.bytes || previous.sha256 !== descriptor.sha256))
        throw new Error(`Active TNDS publication roots disagree on shared file ${relativePath}.`);
      runtimeFileIntegrity.tnds[relativePath] = descriptor;
    }
  }
  await verify(dataUrl(validated.datasets.nptg.baseUrl, validated.datasets.nptg.manifest || 'manifest.json'), pointer.manifestIdentity.nptgSha256);
  const statusUrl = new URL(pointer.statusPath, endpointUrl);
  if (!safeRelative(pointer.statusPath) || statusUrl.origin !== appOrigin || !trustedDataPathPrefixes.some(prefix => pathIsWithin(statusUrl.pathname, prefix)))
    throw new Error('Active data status path is outside the application-approved publication path.');
  const status = await verify(statusUrl, pointer.manifestIdentity.statusSha256);
  if (status.publicationVersion !== pointer.publicationVersion)
    throw new Error('Active data status identity is inconsistent with the activation pointer.');
  if (qualificationMode === 'isolated-test') {
    const attestation = status.isolatedTestQualification;
    const checks = attestation?.checks;
    const checksPassed = checks && Object.entries(checks).every(([key, check]) => key === 'optionalEnrichment'
      ? ['available', 'unavailable', 'expired', 'unsuitable'].includes(check?.tflIbus?.state)
      : check?.state === 'passed');
    if (!localTestOrigin || status.diagnosticOnly !== true || status.reviewOnly !== true || status.productionEligible !== false
        || status.publicationEligible !== false || status.plannerEligible !== false
        || attestation?.schema !== 'atlas-isolated-test-eligibility-evidence-v1' || attestation?.state !== 'passed'
        || attestation?.mode !== 'isolated-test' || attestation?.publicationVersion !== pointer.publicationVersion
        || !checksPassed)
      throw new Error('Local data status lacks a matching passed isolated-test qualification and review-only flags.');
  } else if (status.diagnosticOnly !== false || status.productionEligible !== true || status.publicationEligible !== true
      || status.plannerEligible !== true || status.isolatedTestQualification !== undefined) {
    throw new Error('Active data status identity is inconsistent or not publication eligible.');
  }
  let runtimeStatus = status;
  if (qualificationMode === 'isolated-test') {
    const attestedIbus = status.isolatedTestQualification.checks.optionalEnrichment.tflIbus;
    const declaredIbus = status.optionalSources?.tflIbus;
    if (declaredIbus && declaredIbus.state !== attestedIbus.state)
      throw new Error('Active optional iBus source state conflicts with its isolated-test qualification evidence.');
    if (!declaredIbus) runtimeStatus = { ...status, optionalSources: {
      ...(status.optionalSources ?? {}), tflIbus: attestedIbus
    } };
  }
  const ibusState = runtimeStatus.optionalSources?.tflIbus?.state;
  if (!['available', 'unavailable', 'expired', 'unsuitable'].includes(ibusState)) throw new Error('Active data status has no truthful optional iBus source state.');
  if (ibusState === 'available' && !validated.datasets.tflIbus?.baseUrl) throw new Error('Active data status marks optional iBus available but its approved dataset root is missing.');
  const configWithIntegrity = Object.freeze({ ...validated, runtimeFileIntegrity: Object.freeze({
    bus: Object.freeze(runtimeFileIntegrity.bus), tnds: Object.freeze(runtimeFileIntegrity.tnds)
  }) });
  return Object.freeze({ config: configWithIntegrity, pointer: Object.freeze(pointer), status: Object.freeze(runtimeStatus), pointerFetchedAt: now() });
}
