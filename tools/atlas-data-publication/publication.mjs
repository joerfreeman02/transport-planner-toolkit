import crypto from 'node:crypto';
import { normalizeNptgSourceHash, validateNptgLocalityShardPaths } from '../../src/atlas/infrastructure/nptg-contract.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

export const PAGES_DATASET_LIMIT_BYTES = 1_000_000_000;
export const PUBLICATION_SAFETY_MARGIN_BYTES = 100_000_000;
export const SAFE_PUBLICATION_LIMIT_BYTES = PAGES_DATASET_LIMIT_BYTES - PUBLICATION_SAFETY_MARGIN_BYTES;
export const PUBLICATION_METADATA_BUDGET_BYTES = 1_000_000;
export const SAFE_GIT_BLOB_LIMIT_BYTES = 95 * 1024 * 1024;
export const SITE_HEALTH_MARKER_FILE = 'atlas-publication-site.json';
export const SITE_HEALTH_MARKER = Object.freeze({ schema: 'atlas-publication-site-v1' });
export const TNDS_REGIONS = Object.freeze(['EA', 'EM', 'NE', 'NW', 'SE', 'SW', 'WM', 'Y']);
export const PUBLICATION_SLOTS = Object.freeze(['slot-a', 'slot-b']);

async function filesUnder(root, current = root) {
  const entries = [];
  for (const entry of (await fs.readdir(current, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === '.git') continue;
    const absolute = path.join(current, entry.name);
    if (entry.isDirectory()) entries.push(...await filesUnder(root, absolute));
    else if (entry.isFile()) entries.push({ path: path.relative(root, absolute).replaceAll(path.sep, '/'), absolute });
  }
  return entries;
}

async function digestFile(absolute) {
  return crypto.createHash('sha256').update(await fs.readFile(absolute)).digest('hex');
}

export async function measurePublicationTree(root) {
  const files = [];
  for (const item of await filesUnder(root)) {
    const stat = await fs.stat(item.absolute);
    files.push({ path: item.path, bytes: stat.size, sha256: await digestFile(item.absolute) });
  }
  const ordered = files.sort((a, b) => a.path.localeCompare(b.path));
  const aggregate = crypto.createHash('sha256');
  for (const item of ordered) aggregate.update(`${item.path}:${item.sha256}\n`);
  return { root, files: ordered, fileCount: ordered.length, bytes: ordered.reduce((sum, item) => sum + item.bytes, 0), sha256: aggregate.digest('hex'), largest: [...ordered].sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path)).slice(0, 10) };
}

export function assertPublicationFits(measurement, label, limit = SAFE_PUBLICATION_LIMIT_BYTES) {
  assertPublicationGitBlobsFit(measurement, label);
  if (measurement.bytes > limit) throw new Error(`${label} publication is ${measurement.bytes} bytes across ${measurement.fileCount} files; the safe bounded-publication limit is ${limit} bytes (GitHub Pages limit ${PAGES_DATASET_LIMIT_BYTES} bytes, leaving ${PUBLICATION_SAFETY_MARGIN_BYTES} bytes safety margin).`);
  return measurement;
}

export function assertPublicationGitBlobsFit(measurement, label, limit = SAFE_GIT_BLOB_LIMIT_BYTES) {
  const oversized = (measurement.files ?? []).find(file => file.bytes > limit);
  if (oversized) throw new Error(`${label} contains file ${oversized.path} at ${oversized.bytes} bytes, exceeding the safe Git blob limit of ${limit} bytes. Stop and report an architectural publication blocker; authoritative content must not be truncated or split silently.`);
  return measurement;
}

function capacitySummary(bytes) {
  return { bytes, safeLimitBytes: SAFE_PUBLICATION_LIMIT_BYTES, fitsSafeLimit: bytes <= SAFE_PUBLICATION_LIMIT_BYTES, overSafeLimitBytes: Math.max(0, bytes - SAFE_PUBLICATION_LIMIT_BYTES), safetyMarginRemainingBytes: Math.max(0, SAFE_PUBLICATION_LIMIT_BYTES - bytes) };
}

export function normaliseBaseUrl(value) {
  const url = new URL(String(value));
  return url.href.endsWith('/') ? url.href : `${url.href}/`;
}

function snapshotUrl(siteUrl) { return normaliseBaseUrl(siteUrl); }
function slotUrl(siteUrl, slot) { return `${normaliseBaseUrl(siteUrl)}${slot}/`; }

function normaliseRoot(root, index = 0) {
  return { id: String(root.id ?? `root-${index + 1}`), repository: root.repository, siteUrl: root.siteUrl ?? root.baseUrl, activeSlot: root.activeSlot ?? null, ...(Array.isArray(root.regions) ? { regions: root.regions.map(value => String(value).toUpperCase()) } : {}) };
}

function publicRoot(root) {
  return { id: root.id, baseUrl: normaliseBaseUrl(root.baseUrl ?? root.siteUrl), regions: [...(root.regions ?? [])].sort((a, b) => a.localeCompare(b)), fileCount: root.fileCount ?? null, bytes: root.bytes ?? null, sha256: root.sha256 ?? null, manifest: root.manifest ?? 'manifest.json', publicationManifest: root.publicationManifest ?? 'publication-manifest.json' };
}

export function createRollbackPublicationSnapshot(config) {
  if (!config?.datasets?.bus || !config?.datasets?.tnds || !config.publicationVersion) return null;
  const bus = config.datasets.bus;
  const tnds = config.datasets.tnds;
  return {
    schema: 'atlas-reference-data-rollback-v1',
    publicationVersion: config.publicationVersion,
    generatedAt: config.generatedAt ?? null,
    datasets: {
      bus: { baseUrl: bus.baseUrl, slot: bus.slot ?? null, manifest: bus.manifest ?? 'manifest.json', publicationManifest: bus.publicationManifest ?? 'publication-manifest.json', pathRoots: bus.pathRoots ?? [], pathMap: bus.pathMap ?? {} },
      tnds: { baseUrl: tnds.baseUrl, slot: tnds.slot ?? null, activeBank: tnds.activeBank ?? null, activeRoots: tnds.activeRoots ?? tnds.roots ?? [], roots: tnds.roots ?? tnds.activeRoots ?? [], manifest: tnds.manifest ?? 'manifest.json', publicationManifest: tnds.publicationManifest ?? 'publication-manifest.json', pathRoots: tnds.pathRoots ?? [], pathMap: tnds.pathMap ?? {} },
      nptg: config.datasets.nptg ? structuredClone(config.datasets.nptg) : null
    }
  };
}

export function buildAtlasDataSources({ publicationVersion, generatedAt, busSiteUrl, tndsSiteUrl, busBaseUrl, tndsBaseUrl, busSlot, tndsSlot, tndsPathRoots = [], tndsPathMap = {}, tndsPublicationRoots = [], activeTndsBank = null, rollbackTndsBank = null, rollbackPublication = null, tndsBanks = [], nptgDataset = null }) {
  const roots = tndsPublicationRoots.map(publicRoot);
  const activeBankId = typeof activeTndsBank === 'string' ? activeTndsBank : activeTndsBank?.id ?? null;
  const rollbackBank = rollbackTndsBank ? { id: rollbackTndsBank.id, roots: (rollbackTndsBank.roots ?? []).map(publicRoot) } : null;
  const resolvedBusUrl = busBaseUrl ?? (busSiteUrl ? slotUrl(busSiteUrl, busSlot) : null);
  const resolvedTndsUrl = tndsBaseUrl ?? roots[0]?.baseUrl ?? (tndsSiteUrl ? snapshotUrl(tndsSiteUrl) : null);
  const bus = { baseUrl: resolvedBusUrl ? normaliseBaseUrl(resolvedBusUrl) : null, slot: busSlot ?? null, manifest: 'manifest.json', publicationManifest: 'publication-manifest.json', pathRoots: [], pathMap: {} };
  const tnds = { baseUrl: resolvedTndsUrl ? normaliseBaseUrl(resolvedTndsUrl) : null, slot: tndsSlot ?? null, activeBank: activeBankId, allocationMode: 'service-shard-balanced-v1', activeRoots: roots, rollbackBank, banks: tndsBanks.map(bank => ({ ...bank, allocationMode: bank.allocationMode ?? 'service-shard-balanced-v1' })), manifest: 'manifest.json', publicationManifest: 'publication-manifest.json', pathRoots: tndsPathRoots, pathMap: tndsPathMap, roots };
  return { schema: 'atlas-data-sources-v2', publicationVersion, generatedAt, rollbackPublication, datasets: { bus, tnds, nptg: nptgDataset } };
}

export function renderAtlasDataSourcesModule(config) { return `// Generated after every reference-data publication passes validation.\nexport const atlasDataSources = Object.freeze(${JSON.stringify(config, null, 2)});\n`; }

export function regionFromTndsPath(relativePath) {
  const matches = [...String(relativePath).toUpperCase().matchAll(/(?:^|[\\/_.-])(EA|EM|NE|NW|SE|SW|WM|Y)(?=[\\/_.-]|$)/g)].map(match => match[1]);
  const regions = [...new Set(matches)];
  if (regions.length !== 1) throw new Error(`TNDS service shard ${relativePath} does not map to exactly one authoritative region (${TNDS_REGIONS.join(', ')}).`);
  return regions[0];
}

export function allocateTndsRegions(measurement, expectedRegions = TNDS_REGIONS, { allowMissing = false } = {}) {
  const regions = Object.fromEntries(TNDS_REGIONS.map(region => [region, { region, files: [], fileCount: 0, bytes: 0, largest: [] }]));
  for (const item of measurement.files.filter(file => file.path.toLowerCase().startsWith('services/'))) {
    const region = regionFromTndsPath(item.path);
    regions[region].files.push({ path: item.path, bytes: item.bytes, sha256: item.sha256 });
    regions[region].fileCount += 1;
    regions[region].bytes += item.bytes;
  }
  for (const allocation of Object.values(regions)) allocation.largest = [...allocation.files].sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path)).slice(0, 3);
  const expected = [...new Set(expectedRegions.map(region => String(region).toUpperCase()))];
  const invalid = expected.filter(region => !TNDS_REGIONS.includes(region));
  if (invalid.length) throw new Error(`TNDS publication contains unsupported expected region identities: ${invalid.join(', ')}.`);
  const missing = expected.filter(region => regions[region].fileCount === 0);
  if (missing.length && !allowMissing) throw new Error(`TNDS publication is missing expected national region shard groups: ${missing.join(', ')}.`);
  return { expectedRegions: expected, regions };
}

function compareNumberArrays(left, right) { for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return left[index] - right[index]; return 0; }
function compareAssignments(left, right) { for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return left[index] - right[index]; return 0; }

/** Allocate complete regions across one TNDS bank using an exact minimax search. */
export function allocateTndsPublicationRoots(measurement, { expectedRegions = TNDS_REGIONS, rootIds = [], rootRegionAssignments = null, allocationMode = 'region-minimax-v1', allowAdditionalRoots = false, metadataBudgetBytes = PUBLICATION_METADATA_BUDGET_BYTES, allowOverCapacityForDiagnostics = false } = {}) {
  const regional = allocateTndsRegions(measurement, expectedRegions);
  const commonFiles = measurement.files.filter(file => !file.path.toLowerCase().startsWith('services/')).map(file => ({ path: file.path, bytes: file.bytes, sha256: file.sha256 }));
  const commonBytes = commonFiles.reduce((sum, file) => sum + file.bytes, 0);
  const ids = [...new Set((rootIds ?? []).map(String))];
  if (!ids.length) throw new Error('TNDS publication allocation requires explicit configured root identities; refusing to assume a three-root bank.');
  if (ids.length > regional.expectedRegions.length && !allowAdditionalRoots) throw new Error(`Configured TNDS publication roots (${ids.length}) exceed the number of authoritative regions (${regional.expectedRegions.length}).`);
  if (allocationMode === 'service-shard-balanced-v1') {
    if (rootRegionAssignments != null) throw new Error('Service-shard allocation cannot be combined with whole-region assignments.');
    const roots = ids.map(id => ({ id, regions: [], files: [...commonFiles], fileCount: commonFiles.length, candidateBytes: commonBytes }));
    const shards = regional.expectedRegions.flatMap(region => regional.regions[region].files).sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
    const shardToRoot = {};
    for (const shard of shards) {
      const ranked = roots.map((root, index) => ({ root, index, projected: root.candidateBytes + shard.bytes + metadataBudgetBytes }))
        .sort((a, b) => a.projected - b.projected || a.index - b.index);
      const target = ranked[0];
      if (!allowOverCapacityForDiagnostics && target.projected > SAFE_PUBLICATION_LIMIT_BYTES) {
        throw new Error(`TNDS service shard ${shard.path} cannot fit any configured root below the safe ${SAFE_PUBLICATION_LIMIT_BYTES}-byte root ceiling; smallest projected requirement is ${target.projected} bytes.`);
      }
      target.root.files.push(shard);
      target.root.fileCount += 1;
      target.root.candidateBytes += shard.bytes;
      target.root.regions.push(regionFromTndsPath(shard.path));
      if (shardToRoot[shard.path]) throw new Error(`TNDS shard ${shard.path} was allocated more than once.`);
      shardToRoot[shard.path] = target.root.id;
    }
    const required = shards.map(file => file.path).sort();
    const allocated = Object.keys(shardToRoot).sort();
    if (required.length !== allocated.length || required.some((file, index) => file !== allocated[index])) throw new Error('TNDS service-shard allocation is incomplete or duplicated.');
    for (const root of roots) {
      root.regions = [...new Set(root.regions)].sort();
      root.files.sort((a, b) => a.path.localeCompare(b.path));
      root.projectedCurrentFootprintBytes = root.candidateBytes + metadataBudgetBytes;
      root.projectedCandidateRollbackOverheadBytes = root.projectedCurrentFootprintBytes;
      root.projectedTotalPublicationFootprintBytes = root.projectedCurrentFootprintBytes;
      root.safetyMarginRemainingBytes = SAFE_PUBLICATION_LIMIT_BYTES - root.projectedTotalPublicationFootprintBytes;
      root.largest = [...root.files].sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path)).slice(0, 10);
      root.fit = root.projectedTotalPublicationFootprintBytes <= SAFE_PUBLICATION_LIMIT_BYTES;
      if (!allowOverCapacityForDiagnostics && !root.fit) throw new Error(`TNDS service-shard root ${root.id} exceeds the safe root ceiling.`);
    }
    return { expectedRegions: regional.expectedRegions, commonFiles, commonBytes, metadataBudgetBytes, roots, shardToRoot, regionAllocation: regional, projectedTotalAcrossRootsBytes: roots.reduce((sum, root) => sum + root.projectedTotalPublicationFootprintBytes, 0), objective: { type: allocationMode, tieBreak: 'largest-shard-first-then-lowest-projected-root-then-configured-root-order', stableAcrossCandidateSizes: false } };
  }
  if (allocationMode !== 'region-minimax-v1') throw new Error(`Unsupported TNDS publication allocation mode ${allocationMode}.`);
  const orderedRegions = regional.expectedRegions.map(region => regional.regions[region]).sort((a, b) => b.bytes - a.bytes || a.region.localeCompare(b.region));
  if (!orderedRegions.length) throw new Error('TNDS publication contains no authoritative service shards.');
  if (rootRegionAssignments != null) {
    if (!Array.isArray(rootRegionAssignments) || rootRegionAssignments.length !== ids.length) throw new Error('Configured TNDS root-region assignments must describe every publication root exactly once.');
    const commonFiles = measurement.files.filter(file => !file.path.toLowerCase().startsWith('services/')).map(file => ({ path: file.path, bytes: file.bytes, sha256: file.sha256 }));
    const assignments = new Map();
    for (const item of rootRegionAssignments) {
      const id = String(item?.id ?? '');
      const regions = item?.regions;
      if (!id || !ids.includes(id) || assignments.has(id) || !Array.isArray(regions) || !regions.length) throw new Error('Configured TNDS root-region assignment is malformed or duplicated.');
      assignments.set(id, regions.map(value => String(value).toUpperCase()).sort());
    }
    if (ids.some(id => !assignments.has(id))) throw new Error('Configured TNDS root-region assignments omit a configured root.');
    const assigned = [...assignments.values()].flat();
    if (assigned.length !== regional.expectedRegions.length || new Set(assigned).size !== assigned.length || regional.expectedRegions.some(region => !assigned.includes(region))) throw new Error('Configured TNDS root-region assignments must cover every authoritative region exactly once.');
    const roots = ids.map(id => {
      const regions = assignments.get(id);
      const files = [...commonFiles, ...regions.flatMap(region => regional.regions[region].files)];
      const candidateBytes = files.reduce((sum, file) => sum + file.bytes, 0);
      const projectedTotalPublicationFootprintBytes = candidateBytes + metadataBudgetBytes;
      const root = { id, regions, files: files.sort((a, b) => a.path.localeCompare(b.path)), fileCount: files.length, candidateBytes, projectedCurrentFootprintBytes: projectedTotalPublicationFootprintBytes, projectedCandidateRollbackOverheadBytes: projectedTotalPublicationFootprintBytes, projectedTotalPublicationFootprintBytes, safetyMarginRemainingBytes: Math.max(0, SAFE_PUBLICATION_LIMIT_BYTES - projectedTotalPublicationFootprintBytes), largest: [...files].sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path)).slice(0, 10), fit: projectedTotalPublicationFootprintBytes <= SAFE_PUBLICATION_LIMIT_BYTES };
      if (!root.fit && !allowOverCapacityForDiagnostics) throw new Error(`Configured TNDS root ${id} regions ${regions.join(', ')} require ${projectedTotalPublicationFootprintBytes} bytes; the safe root ceiling is ${SAFE_PUBLICATION_LIMIT_BYTES} bytes. Preserve the configured assignments and report the capacity blocker.`);
      return root;
    });
    const shardToRoot = {};
    for (const root of roots) for (const file of root.files.filter(item => item.path.toLowerCase().startsWith('services/'))) {
      if (shardToRoot[file.path]) throw new Error(`TNDS shard ${file.path} was allocated more than once.`);
      shardToRoot[file.path] = root.id;
    }
    const expectedFiles = regional.expectedRegions.flatMap(region => regional.regions[region].files).map(file => file.path).sort();
    const allocatedFiles = Object.keys(shardToRoot).sort();
    if (expectedFiles.length !== allocatedFiles.length || expectedFiles.some((file, index) => file !== allocatedFiles[index])) throw new Error('Configured TNDS root-region assignments do not allocate every service shard exactly once.');
    return { expectedRegions: regional.expectedRegions, commonFiles, commonBytes: commonFiles.reduce((sum, file) => sum + file.bytes, 0), metadataBudgetBytes, roots, shardToRoot, regionAllocation: regional, projectedTotalAcrossRootsBytes: roots.reduce((sum, root) => sum + root.projectedTotalPublicationFootprintBytes, 0), objective: { type: 'configured-root-region-assignments', stableAcrossCandidateSizes: true } };
  }
  const loads = Array(ids.length).fill(0);
  const assignments = Array(orderedRegions.length).fill(-1);
  let best = null;
  function score() { const totals = loads.map(load => commonBytes + load + metadataBudgetBytes); return { max: Math.max(...totals), sortedTotals: [...totals].sort((a, b) => b - a), assignments: [...assignments], totals }; }
  function better(candidate, current) { if (!current) return true; if (candidate.max !== current.max) return candidate.max < current.max; const loadOrder = compareNumberArrays(candidate.sortedTotals, current.sortedTotals); if (loadOrder !== 0) return loadOrder < 0; return compareAssignments(candidate.assignments, current.assignments) < 0; }
  function search(index) {
    if (index === orderedRegions.length) { if (ids.length <= orderedRegions.length && loads.some(load => load === 0)) return; const candidate = score(); if (candidate.max <= SAFE_PUBLICATION_LIMIT_BYTES && better(candidate, best)) best = candidate; return; }
    const region = orderedRegions[index];
    const seenLoads = new Set();
    for (let rootIndex = 0; rootIndex < ids.length; rootIndex += 1) {
      if (seenLoads.has(loads[rootIndex])) continue;
      seenLoads.add(loads[rootIndex]);
      if (commonBytes + loads[rootIndex] + region.bytes + metadataBudgetBytes > SAFE_PUBLICATION_LIMIT_BYTES) continue;
      loads[rootIndex] += region.bytes; assignments[index] = rootIndex; search(index + 1); loads[rootIndex] -= region.bytes; assignments[index] = -1;
    }
  }
  search(0);
  if (!best) { const largest = Math.max(...orderedRegions.map(region => commonBytes + region.bytes + metadataBudgetBytes)); throw new Error(`Configured TNDS publication roots cannot contain the complete candidate below the safe ${SAFE_PUBLICATION_LIMIT_BYTES}-byte root ceiling; largest indivisible requirement is ${largest} bytes. Stop and report the capacity blocker.`); }
  const roots = ids.map(id => ({ id, regions: [], files: [...commonFiles], fileCount: commonFiles.length, candidateBytes: commonBytes, projectedCurrentFootprintBytes: commonBytes + metadataBudgetBytes, projectedCandidateRollbackOverheadBytes: commonBytes + metadataBudgetBytes, projectedTotalPublicationFootprintBytes: commonBytes + metadataBudgetBytes, safetyMarginRemainingBytes: SAFE_PUBLICATION_LIMIT_BYTES - commonBytes - metadataBudgetBytes }));
  const shardToRoot = {};
  orderedRegions.forEach((region, index) => { const root = roots[best.assignments[index]]; root.regions.push(region.region); root.files.push(...region.files); root.fileCount += region.fileCount; root.candidateBytes += region.bytes; for (const file of region.files) { if (shardToRoot[file.path]) throw new Error(`TNDS shard ${file.path} was allocated more than once.`); shardToRoot[file.path] = root.id; } });
  const requiredFiles = regional.expectedRegions.flatMap(region => regional.regions[region].files).map(file => file.path).sort();
  const allocatedFiles = Object.keys(shardToRoot).sort();
  if (requiredFiles.length !== allocatedFiles.length || requiredFiles.some((file, index) => file !== allocatedFiles[index])) throw new Error('TNDS shard allocation is incomplete or duplicated.');
  for (const root of roots) { root.regions.sort((a, b) => a.localeCompare(b)); root.files.sort((a, b) => a.path.localeCompare(b.path)); root.projectedCurrentFootprintBytes = root.candidateBytes + metadataBudgetBytes; root.projectedCandidateRollbackOverheadBytes = root.projectedCurrentFootprintBytes; root.projectedTotalPublicationFootprintBytes = root.projectedCurrentFootprintBytes; root.safetyMarginRemainingBytes = SAFE_PUBLICATION_LIMIT_BYTES - root.projectedTotalPublicationFootprintBytes; root.largest = [...root.files].sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path)).slice(0, 10); root.fit = root.projectedTotalPublicationFootprintBytes <= SAFE_PUBLICATION_LIMIT_BYTES; }
  return { expectedRegions: regional.expectedRegions, commonFiles, commonBytes, metadataBudgetBytes, roots: roots.filter(root => root.regions.length), shardToRoot, regionAllocation: regional, projectedTotalAcrossRootsBytes: roots.reduce((sum, root) => sum + root.projectedTotalPublicationFootprintBytes, 0), objective: { type: 'exact-minimax', largestRootBytes: best.max, tieBreak: 'descending-footprint-then-root-order' } };
}

async function readManifest(root) { return JSON.parse(await fs.readFile(path.join(root, 'manifest.json'), 'utf8')); }
function publicFiles(measurement) { return measurement.files.map(file => ({ path: file.path, bytes: file.bytes, sha256: file.sha256 })); }
const exists = target => fs.stat(target).then(() => true).catch(() => false);

async function writePublicationManifest(destination, dataset, publicationVersion, payloadMeasurement, generatedAt, { bankId = null, rootId = null, slot = null, regionAllocation = null, sourceSha256 = payloadMeasurement.sha256, sourceManifest = null } = {}) {
  const manifest = sourceManifest ?? await readManifest(destination);
  const publication = { schema: 'atlas-reference-data-publication-v4', dataset, bankId, rootId, slot, publicationVersion, generatedAt, datasetManifest: 'manifest.json', sourceManifest: { schema: manifest.schema, generatedAt: manifest.generatedAt ?? null, snapshotDate: manifest.snapshotDate ?? null, source: manifest.source ?? null, regions: manifest.regions ?? manifest.sources?.bods?.regions?.map(region => region.region) ?? null, expectedRegions: manifest.expectedRegions ?? null, serviceShardPaths: Object.values(manifest.serviceShards ?? {}).flat().map(item => typeof item === 'string' ? item : item?.path).filter(Boolean).sort(), sourceSha256 }, regionAllocation, payload: { fileCount: payloadMeasurement.fileCount, bytes: payloadMeasurement.bytes, sha256: payloadMeasurement.sha256, files: publicFiles(payloadMeasurement) } };
  await fs.writeFile(path.join(destination, 'publication-manifest.json'), `${JSON.stringify(publication, null, 2)}\n`);
}

async function writeSiteHealthMarker(destination) {
  await fs.writeFile(path.join(destination, SITE_HEALTH_MARKER_FILE), `${JSON.stringify(SITE_HEALTH_MARKER)}\n`);
}

function otherSlot(activeSlot) { if (!activeSlot) return PUBLICATION_SLOTS[0]; if (!PUBLICATION_SLOTS.includes(activeSlot)) throw new Error(`Active publication slot must be slot-a or slot-b, received ${activeSlot}.`); return PUBLICATION_SLOTS.find(slot => slot !== activeSlot); }

async function replaceRepositoryContents(repository, staging) {
  await fs.mkdir(repository, { recursive: true });
  for (const entry of await fs.readdir(repository)) if (entry !== '.git') await fs.rm(path.join(repository, entry), { recursive: true, force: true });
  for (const entry of await fs.readdir(staging)) await fs.cp(path.join(staging, entry), path.join(repository, entry), { recursive: true });
}

async function copyCandidateSubset(candidateRoot, destination, selectedPaths = null) {
  const selected = selectedPaths ? new Set(selectedPaths) : null;
  for (const item of await filesUnder(candidateRoot)) { if (selected && item.path.toLowerCase().startsWith('services/') && !selected.has(item.path)) continue; const target = path.join(destination, item.path); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.copyFile(item.absolute, target); }
}

async function copySelectedFiles(candidateRoot, destination, selectedPaths) {
  for (const relative of selectedPaths) {
    const source = path.join(candidateRoot, relative);
    const target = path.join(destination, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(source, target);
  }
}

async function stageBusPublication({ candidateSite, repository, activeSlot, publicationVersion, generatedAt }) {
  const candidateRoot = path.join(candidateSite, 'atlas', 'data', 'bus');
  const source = await measurePublicationTree(candidateRoot);
  const candidateSlot = otherSlot(activeSlot);
  const staging = path.join(path.dirname(repository), `.atlas-bus-staging-${process.pid}`);
  await fs.rm(staging, { recursive: true, force: true });
  try {
    await fs.mkdir(staging, { recursive: true }); await fs.writeFile(path.join(staging, '.nojekyll'), ''); await writeSiteHealthMarker(staging);
    if (activeSlot && await exists(path.join(repository, activeSlot))) await fs.cp(path.join(repository, activeSlot), path.join(staging, activeSlot), { recursive: true });
    if (await exists(path.join(repository, 'nptg'))) await fs.cp(path.join(repository, 'nptg'), path.join(staging, 'nptg'), { recursive: true });
    await copyCandidateSubset(candidateRoot, path.join(staging, candidateSlot));
    const payload = await measurePublicationTree(path.join(staging, candidateSlot));
    await writePublicationManifest(path.join(staging, candidateSlot), 'bus', publicationVersion, payload, generatedAt, { slot: candidateSlot, sourceSha256: source.sha256 });
    const candidateMeasurement = assertPublicationFits(await measurePublicationTree(path.join(staging, candidateSlot)), 'BUS candidate slot');
    const totalSite = assertPublicationFits(await measurePublicationTree(staging), 'BUS total site including rollback slot');
    const auditDirectory = path.join(staging, 'audit'); await fs.mkdir(auditDirectory, { recursive: true });
    if (await exists(path.join(repository, 'audit', 'current.json'))) await fs.copyFile(path.join(repository, 'audit', 'current.json'), path.join(auditDirectory, 'previous.json'));
    const audit = { schema: 'atlas-reference-data-publication-audit-v3', publicationVersion, generatedAt, dataset: 'bus', sourceSha256: source.sha256, candidateSha256: candidateMeasurement.sha256, candidateBytes: candidateMeasurement.bytes, candidateFiles: candidateMeasurement.fileCount, activeSlot: activeSlot ?? null, candidateSlot };
    await fs.writeFile(path.join(auditDirectory, 'current.json'), `${JSON.stringify(audit, null, 2)}\n`);
    await fs.writeFile(path.join(staging, 'publication-state.json'), `${JSON.stringify({ schema: 'atlas-reference-data-publication-state-v4', dataset: 'bus', publicationVersion, generatedAt, lifecycle: 'candidate-ready', activeSlot: activeSlot ?? null, candidateSlot, previousSlot: activeSlot ?? null, safetyLimitBytes: SAFE_PUBLICATION_LIMIT_BYTES, candidate: { fileCount: candidateMeasurement.fileCount, bytes: candidateMeasurement.bytes, sha256: candidateMeasurement.sha256 }, totalSite: { fileCount: totalSite.fileCount, bytes: totalSite.bytes, sha256: totalSite.sha256 }, audit: { current: 'audit/current.json', previous: 'audit/previous.json' } }, null, 2)}\n`);
    const finalMeasurement = assertPublicationFits(await measurePublicationTree(staging), 'BUS total site including lifecycle metadata');
    await replaceRepositoryContents(repository, staging);
    return { dataset: 'bus', source, candidate: candidateMeasurement, totalSite: finalMeasurement, activeSlot: activeSlot ?? null, candidateSlot, previousSlot: activeSlot ?? null };
  } finally { await fs.rm(staging, { recursive: true, force: true }); }
}

export async function buildNptgPublicationManifest({ busManifest, candidateRoot, publicationVersion, generatedAt }) {
  if (busManifest?.schema !== 'atlas-prepared-bus-data-v2') throw new Error('NPTG publication requires an atlas-prepared-bus-data-v2 candidate.');
  const sourceHash = normalizeNptgSourceHash(busManifest.sources?.nptg, 'Prepared Bus NPTG source');
  const keys = validateNptgLocalityShardPaths(busManifest.localityShards);
  if (busManifest.localityShardHashes !== undefined) {
    const hashes = busManifest.localityShardHashes;
    if (!hashes || typeof hashes !== 'object' || Array.isArray(hashes)
        || JSON.stringify(keys) !== JSON.stringify(Object.keys(hashes).sort())) throw new Error('Prepared NPTG locality shard hashes do not match the shard map.');
  }
  const shards = {};
  for (const key of keys) {
    const relative = busManifest.localityShards[key];
    const absolute = path.join(candidateRoot, relative);
    const stat = await fs.stat(absolute);
    const sha256 = await digestFile(absolute);
    const shardBytes = await fs.readFile(absolute);
    const shardJson = relative.endsWith('.gz') ? gunzipSync(shardBytes).toString('utf8') : shardBytes.toString('utf8');
    const locality = JSON.parse(shardJson);
    if (locality?.schema !== 'atlas-prepared-nptg-localities-v1' || locality?.shardKey !== key || !Array.isArray(locality.localities)) throw new Error(`Prepared NPTG locality shard structure is invalid: ${key}`);
    const builderHash = busManifest.localityShardHashes?.[key];
    if (builderHash !== undefined && (!/^[a-f0-9]{64}$/i.test(String(builderHash)) || builderHash.toLowerCase() !== sha256)) throw new Error(`Prepared NPTG locality shard differs from its builder identity: ${key}`);
    shards[key] = { path: relative, bytes: stat.size, sha256 };
  }
  return {
    schema: 'atlas-prepared-nptg-v1',
    baseVersion: String(busManifest.sources.nptg.schemaVersion ?? busManifest.version ?? publicationVersion),
    publicationVersion,
    generatedAt,
    source: { url: busManifest.sources.nptg.url ?? 'https://naptan.api.dft.gov.uk/v1/nptg', sha256: sourceHash, sourceHash },
    localityShardKeyLength: busManifest.localityShardKeyLength,
    localityShards: Object.fromEntries(Object.entries(busManifest.localityShards).sort(([left], [right]) => left.localeCompare(right))),
    shards,
    counts: { localities: busManifest.counts?.localityCount ?? null, districts: busManifest.counts?.districtCount ?? null }
  };
}

export async function materializeNptgReviewSnapshot({ candidateSite, publicationVersion, generatedAt }) {
  const busRoot = path.join(candidateSite, 'atlas', 'data', 'bus');
  const outputRoot = path.join(candidateSite, 'atlas', 'data', 'nptg');
  const busManifest = await readManifest(busRoot);
  const status = await readManifest(path.join(candidateSite, 'atlas', 'data', 'status'));
  const preparedHash = normalizeNptgSourceHash(busManifest.sources?.nptg, 'Prepared Bus NPTG source');
  const statusHash = normalizeNptgSourceHash(status.sources?.nptg, 'Refresh-status NPTG source');
  if (preparedHash !== statusHash) throw new Error('Prepared Bus and refresh-status NPTG source hashes conflict.');
  const manifest = await buildNptgPublicationManifest({ busManifest, candidateRoot: busRoot, publicationVersion, generatedAt });
  const paths = Object.values(manifest.localityShards);
  if (await exists(outputRoot)) throw new Error('Review NPTG output already exists; refusing to mix candidate and baseline locality files.');
  await fs.mkdir(outputRoot, { recursive: false });
  try {
    await copySelectedFiles(busRoot, outputRoot, paths);
    await fs.writeFile(path.join(outputRoot, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    for (const [key, descriptor] of Object.entries(manifest.shards)) {
      const shardPath = path.join(outputRoot, descriptor.path);
      const stat = await fs.stat(shardPath);
      if (stat.size !== descriptor.bytes || await digestFile(shardPath) !== descriptor.sha256) {
        throw new Error(`Review NPTG locality shard failed identity verification: ${key}`);
      }
    }
    return { manifest, measurement: await measurePublicationTree(outputRoot) };
  } catch (error) {
    await fs.rm(outputRoot, { recursive: true, force: true });
    throw error;
  }
}

async function stageNptgPublication({ candidateSite, repository, busSiteUrl, activeSlot, publicationVersion, generatedAt }) {
  const candidateRoot = path.join(candidateSite, 'atlas', 'data', 'bus');
  const busManifest = await readManifest(candidateRoot);
  if (busManifest?.schema !== 'atlas-prepared-bus-data-v2') return null;
  const status = await readManifest(path.join(candidateSite, 'atlas', 'data', 'status'));
  if (normalizeNptgSourceHash(status.sources?.nptg, 'Refresh-status NPTG source') !== normalizeNptgSourceHash(busManifest.sources?.nptg, 'Prepared Bus NPTG source')) throw new Error('Prepared Bus and refresh-status NPTG source hashes conflict.');
  const manifest = await buildNptgPublicationManifest({ busManifest, candidateRoot, publicationVersion, generatedAt });
  const candidateSlot = otherSlot(activeSlot);
  const staging = path.join(path.dirname(repository), `.atlas-nptg-${candidateSlot}-staging-${process.pid}`);
  await fs.rm(staging, { recursive: true, force: true });
  const target = path.join(repository, 'nptg', candidateSlot);
  try {
    await fs.mkdir(staging, { recursive: true });
    const paths = Object.values(manifest.localityShards);
    await copySelectedFiles(candidateRoot, staging, paths);
    await fs.writeFile(path.join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    const payload = assertPublicationFits(await measurePublicationTree(staging), `NPTG ${candidateSlot}`);
    await fs.rm(target, { recursive: true, force: true });
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.cp(staging, target, { recursive: true });
    const totalSite = assertPublicationFits(await measurePublicationTree(repository), 'BUS and NPTG total Pages site');
    return { dataset: 'nptg', slot: candidateSlot, manifest, payload, totalSite, baseUrl: slotUrl(busSiteUrl, `nptg/${candidateSlot}`) };
  } finally { await fs.rm(staging, { recursive: true, force: true }); }
}

// Compatibility entry point for the Bus snapshot integration harness. TNDS
// callers use preparePublications so the complete inactive bank is staged as
// one guarded operation.
export async function stageBoundedPublication(options) {
  if (options.dataset === 'bus') return stageBusPublication(options);
  if (options.dataset === 'tnds') {
    if (!options.tndsRoot?.id || !options.tndsRoot?.bankId) throw new Error('TNDS root staging requires explicit configured bank and root identities.');
    const allocation = options.tndsRootAllocation ?? allocateTndsPublicationRoots(await measurePublicationTree(path.join(options.candidateSite, 'atlas', 'data', 'bus-tnds')), { rootIds: [options.tndsRoot?.id].filter(Boolean) });
    return stageTndsBankRoot({ candidateSite: options.candidateSite, repository: options.repository, bankId: options.tndsRoot.bankId, rootDefinition: options.tndsRoot, allocation, publicationVersion: options.publicationVersion, generatedAt: options.generatedAt });
  }
  throw new Error(`Unsupported bounded publication dataset: ${options.dataset}`);
}

async function stageTndsBankRoot({ candidateSite, repository, bankId, rootDefinition, allocation, publicationVersion, generatedAt }) {
  const candidateRoot = path.join(candidateSite, 'atlas', 'data', 'bus-tnds');
  const source = await measurePublicationTree(candidateRoot);
  const rootAllocation = allocation.roots.find(root => root.id === rootDefinition.id);
  if (!rootAllocation) throw new Error(`No deterministic TNDS allocation exists for configured root ${rootDefinition.id}.`);
  const staging = path.join(path.dirname(repository), `.atlas-tnds-${bankId}-${rootDefinition.id}-staging-${process.pid}`);
  await fs.rm(staging, { recursive: true, force: true });
  try {
    await fs.mkdir(staging, { recursive: true }); await fs.writeFile(path.join(staging, '.nojekyll'), ''); await writeSiteHealthMarker(staging);
    await copyCandidateSubset(candidateRoot, staging, rootAllocation.files.map(file => file.path));
    const payload = await measurePublicationTree(staging);
    await writePublicationManifest(staging, 'tnds', publicationVersion, payload, generatedAt, { bankId, rootId: rootDefinition.id, sourceSha256: source.sha256, sourceManifest: await readManifest(candidateRoot), regionAllocation: { allocationMode: allocation.objective.type, bankId, rootId: rootDefinition.id, regions: rootAllocation.regions, files: rootAllocation.files.map(file => ({ path: file.path, bytes: file.bytes, sha256: file.sha256 })) } });
    const candidateMeasurement = assertPublicationFits(await measurePublicationTree(staging), `TNDS bank ${bankId} root ${rootDefinition.id}`);
    const auditDirectory = path.join(staging, 'audit'); await fs.mkdir(auditDirectory, { recursive: true });
    if (await exists(path.join(repository, 'audit', 'current.json'))) await fs.copyFile(path.join(repository, 'audit', 'current.json'), path.join(auditDirectory, 'previous.json'));
    const audit = { schema: 'atlas-reference-data-publication-audit-v3', publicationVersion, generatedAt, dataset: 'tnds', bankId, rootId: rootDefinition.id, sourceSha256: source.sha256, candidateSha256: candidateMeasurement.sha256, candidateBytes: candidateMeasurement.bytes, candidateFiles: candidateMeasurement.fileCount, regions: rootAllocation.regions, allocationMode: allocation.objective.type, allocation: { bytes: rootAllocation.candidateBytes, fileCount: rootAllocation.fileCount } };
    await fs.writeFile(path.join(auditDirectory, 'current.json'), `${JSON.stringify(audit, null, 2)}\n`);
    await fs.writeFile(path.join(staging, 'publication-state.json'), `${JSON.stringify({ schema: 'atlas-reference-data-publication-state-v4', dataset: 'tnds', bankId, rootId: rootDefinition.id, publicationVersion, generatedAt, lifecycle: 'candidate-ready', regions: rootAllocation.regions, candidate: { fileCount: candidateMeasurement.fileCount, bytes: candidateMeasurement.bytes, sha256: candidateMeasurement.sha256 }, safetyLimitBytes: SAFE_PUBLICATION_LIMIT_BYTES, audit: { current: 'audit/current.json', previous: 'audit/previous.json' } }, null, 2)}\n`);
    const finalMeasurement = assertPublicationFits(await measurePublicationTree(staging), `TNDS bank ${bankId} root ${rootDefinition.id} including lifecycle metadata`);
    await replaceRepositoryContents(repository, staging);
    return { dataset: 'tnds', bankId, root: rootDefinition.id, source, payload, candidate: candidateMeasurement, totalSite: finalMeasurement, regions: rootAllocation.regions };
  } finally { await fs.rm(staging, { recursive: true, force: true }); }
}

function normaliseTndsBanks({ tndsBanks = [], tndsRepository, tndsSiteUrl, tndsPublicationRoots = [], candidateTndsBank = null }) {
  if (tndsBanks.length) return tndsBanks.map(bank => ({ id: String(bank.id), allocationMode: bank.allocationMode ?? 'region-minimax-v1', roots: (bank.roots ?? []).map(normaliseRoot) }));
  const roots = tndsPublicationRoots;
  if (!roots.length || roots.some(root => !root?.id || !root?.repository || !root?.siteUrl)) throw new Error('TNDS publication requires explicit configured banks or root identities; refusing a legacy single-root fallback.');
  return [{ id: String(candidateTndsBank ?? 'A'), allocationMode: 'region-minimax-v1', roots: roots.map(normaliseRoot) }];
}

function oppositeBankId(activeBankId, banks) { if (!activeBankId) return banks[0]?.id ?? null; const candidates = banks.filter(bank => bank.id !== activeBankId); if (!candidates.length) throw new Error(`TNDS dual-bank configuration has no opposite bank to overwrite; active bank is ${activeBankId}.`); return candidates[0].id; }
export function selectOppositeTndsBank(activeBankId, banks) { const normalised = banks.map(bank => ({ ...bank, id: String(bank.id) })); const id = oppositeBankId(activeBankId, normalised); return normalised.find(bank => bank.id === id); }

export async function preparePublications({ candidateSite, busRepository, tndsRepository, publicationVersion, generatedAt, busSiteUrl, tndsSiteUrl, activeBusSlot = null, activeTndsSlot = null, activeTndsBank = null, candidateTndsBank = null, tndsBanks = [], tndsPublicationRoots = [], previousConfig = null, configOutput }) {
  const banks = normaliseTndsBanks({ tndsBanks, tndsRepository, tndsSiteUrl, tndsPublicationRoots, candidateTndsBank });
  const candidateBank = candidateTndsBank ? banks.find(bank => bank.id === String(candidateTndsBank)) : selectOppositeTndsBank(activeTndsBank, banks);
  if (!candidateBank) throw new Error(`Configured TNDS candidate bank ${candidateTndsBank} is not present in the bank contract.`);
  if (activeTndsBank && candidateBank.id === String(activeTndsBank)) throw new Error(`Refusing to overwrite active TNDS bank ${activeTndsBank}.`);
  if (!candidateBank.roots.length) throw new Error(`TNDS candidate bank ${candidateBank.id} has no configured roots.`);
  const tndsRootPath = path.join(candidateSite, 'atlas', 'data', 'bus-tnds');
  const tndsFullMeasurement = await measurePublicationTree(tndsRootPath);
  const hasConfiguredRegions = candidateBank.roots.every(root => Array.isArray(root.regions) && root.regions.length > 0);
  const allocation = allocateTndsPublicationRoots(tndsFullMeasurement, { expectedRegions: TNDS_REGIONS, rootIds: candidateBank.roots.map(root => root.id), rootRegionAssignments: hasConfiguredRegions ? candidateBank.roots : null, allocationMode: candidateBank.allocationMode, allowAdditionalRoots: false });
  const bus = await stageBusPublication({ candidateSite, repository: busRepository, activeSlot: activeBusSlot, publicationVersion, generatedAt });
  const nptg = await stageNptgPublication({ candidateSite, repository: busRepository, busSiteUrl, activeSlot: previousConfig?.datasets?.nptg?.slot ?? null, publicationVersion, generatedAt });
  bus.totalSite = assertPublicationFits(await measurePublicationTree(busRepository), 'BUS total site including NPTG candidate and rollback slot');
  const tnds = [];
  for (const root of candidateBank.roots) tnds.push(await stageTndsBankRoot({ candidateSite, repository: root.repository, bankId: candidateBank.id, rootDefinition: root, allocation, publicationVersion, generatedAt }));
  const configRoots = allocation.roots.map(root => { const source = candidateBank.roots.find(item => item.id === root.id); const staged = tnds.find(item => item.root === root.id); return { id: root.id, baseUrl: snapshotUrl(source.siteUrl), regions: root.regions, fileCount: staged.payload.fileCount, bytes: staged.payload.bytes, sha256: staged.payload.sha256, manifest: 'manifest.json', publicationManifest: 'publication-manifest.json' }; });
  const tndsPathMap = {};
  for (const root of allocation.roots) { const source = candidateBank.roots.find(item => item.id === root.id); for (const file of root.files.filter(item => item.path.toLowerCase().startsWith('services/'))) tndsPathMap[file.path] = snapshotUrl(source.siteUrl); }
  const rollbackRoots = previousConfig?.datasets?.tnds?.activeRoots ?? previousConfig?.datasets?.tnds?.roots ?? [];
  const nptgDataset = nptg ? { baseUrl: nptg.baseUrl, slot: nptg.slot, manifest: 'manifest.json', publicationManifest: null, sourceSha256: nptg.manifest.source.sha256, schema: nptg.manifest.schema } : null;
  const runtimeBanks = banks.map(bank => ({
    id: bank.id,
    allocationMode: bank.allocationMode,
    roots: bank.roots.map(root => ({
      id: root.id,
      baseUrl: snapshotUrl(root.siteUrl),
      regions: root.regions ?? []
    }))
  }));
  const config = buildAtlasDataSources({ publicationVersion, generatedAt, busSiteUrl, tndsSiteUrl, busSlot: bus.candidateSlot, tndsBaseUrl: configRoots[0]?.baseUrl, tndsPathMap, tndsPublicationRoots: configRoots, activeTndsBank: candidateBank.id, rollbackTndsBank: activeTndsBank ? { id: String(activeTndsBank), roots: rollbackRoots } : null, rollbackPublication: createRollbackPublicationSnapshot(previousConfig), tndsBanks: runtimeBanks, nptgDataset });
  await fs.mkdir(path.dirname(configOutput), { recursive: true }); await fs.writeFile(configOutput, renderAtlasDataSourcesModule(config)); await fs.writeFile(configOutput.replace(/\.mjs$/i, '.json'), `${JSON.stringify(config, null, 2)}\n`);
  return { config, bus, nptg, tnds, tndsAllocation: allocation, candidateBank, banks, safetyLimitBytes: SAFE_PUBLICATION_LIMIT_BYTES, pagesLimitBytes: PAGES_DATASET_LIMIT_BYTES, safetyMarginBytes: PUBLICATION_SAFETY_MARGIN_BYTES };
}

export async function measureCandidateDatasets(candidateSite, { measureTree = measurePublicationTree, rootIds, rootRegionAssignments = null, allocationMode = 'region-minimax-v1', allowOverCapacityForDiagnostics = false } = {}) {
  if (!Array.isArray(rootIds) || rootIds.length === 0) throw new Error('Candidate measurement requires the configured inactive TNDS root identities; refusing to assume a three-root bank.');
  const candidateData = path.join(candidateSite, 'atlas', 'data'); const bus = await measureTree(path.join(candidateData, 'bus')); const tndsRoot = path.join(candidateData, 'bus-tnds'); const tnds = await measureTree(tndsRoot); const busManifest = await readManifest(path.join(candidateData, 'bus')); const manifest = await readManifest(tndsRoot); const regions = allocateTndsRegions(tnds, TNDS_REGIONS, { allowMissing: true }); const complete = TNDS_REGIONS.every(region => regions.regions[region].fileCount > 0); const rootPlan = complete ? allocateTndsPublicationRoots(tnds, { expectedRegions: TNDS_REGIONS, rootIds, rootRegionAssignments, allocationMode, allowOverCapacityForDiagnostics }) : { roots: [], shardToRoot: {}, projectedTotalAcrossRootsBytes: 0 }; const nptgPath = path.join(candidateData, 'nptg'); const tflIbusPath = path.join(candidateData, 'tfl-ibus'); const nptg = await exists(nptgPath) ? await measureTree(nptgPath) : null; const tflIbus = await exists(tflIbusPath) ? await measureTree(tflIbusPath) : null; const combinedBusNptgBytes = bus.bytes + (nptg?.bytes ?? 0); const proposedGroups = { bus: [{ group: 'national-bus-and-nptg', ...capacitySummary(combinedBusNptgBytes), files: bus.fileCount + (nptg?.fileCount ?? 0) }], tnds: [{ group: 'national-tnds', ...capacitySummary(tnds.bytes), files: tnds.fileCount }, ...TNDS_REGIONS.map(region => ({ group: `tnds-${region}`, ...capacitySummary(regions.regions[region].bytes), files: regions.regions[region].fileCount, region }))] };
  const allDataFiles = [...bus.files, ...(nptg?.files ?? []), ...(tflIbus?.files ?? []), ...tnds.files];
  const maximumFileBytes = allDataFiles.reduce((maximum, file) => Math.max(maximum, file.bytes), 0);
  const completeCandidateBytes = bus.bytes + (nptg?.bytes ?? 0) + (tflIbus?.bytes ?? 0) + tnds.bytes;
  const fullBlueGreenBytes = 2 * completeCandidateBytes + PUBLICATION_METADATA_BUDGET_BYTES;
  const oversizedFiles = allDataFiles.filter(file => file.bytes > SAFE_GIT_BLOB_LIMIT_BYTES).map(file => ({ ...file, excessBytes: file.bytes - SAFE_GIT_BLOB_LIMIT_BYTES }));
  return { diagnosticSchema: 'atlas-publication-capacity-diagnostic-v3', correction: 'BUS-RECOVERY-0D.3A', safetyLimitBytes: SAFE_PUBLICATION_LIMIT_BYTES, pagesLimitBytes: PAGES_DATASET_LIMIT_BYTES, gitBlobLimitBytes: SAFE_GIT_BLOB_LIMIT_BYTES, safetyMarginBytes: PUBLICATION_SAFETY_MARGIN_BYTES, bus: { source: 'prepared-candidate', coverage: 'national-bus-candidate', fixtureOrIncomplete: false, generatedAt: busManifest.generatedAt ?? null, candidateBytes: bus.bytes, candidateFiles: bus.fileCount, ...capacitySummary(bus.bytes), projectedCurrentFootprintBytes: bus.bytes, projectedCandidateRollbackOverheadBytes: bus.bytes + PUBLICATION_METADATA_BUDGET_BYTES, projectedTotalPublicationFootprintBytes: 2 * bus.bytes + PUBLICATION_METADATA_BUDGET_BYTES, projectedBlueGreenBytes: bus.bytes * 2, projectedBlueGreenFitsSafeLimit: 2 * bus.bytes + PUBLICATION_METADATA_BUDGET_BYTES <= SAFE_PUBLICATION_LIMIT_BYTES, sha256: bus.sha256, largest: bus.largest, largestShards: bus.largest }, nptg: nptg ? { bytes: nptg.bytes, fileCount: nptg.fileCount, sha256: nptg.sha256, largest: nptg.largest } : null, combinedBusAndNptg: { bytes: combinedBusNptgBytes, ...capacitySummary(combinedBusNptgBytes) }, tflIbus: tflIbus ? { bytes: tflIbus.bytes, fileCount: tflIbus.fileCount, ...capacitySummary(tflIbus.bytes), sha256: tflIbus.sha256, largest: tflIbus.largest, safeGitBlobLimitBytes: SAFE_GIT_BLOB_LIMIT_BYTES, oversizedFiles: tflIbus.files.filter(file => file.bytes > SAFE_GIT_BLOB_LIMIT_BYTES).map(file => ({ ...file, excessBytes: file.bytes - SAFE_GIT_BLOB_LIMIT_BYTES })), allFilesFitSafeGitBlobLimit: tflIbus.files.every(file => file.bytes <= SAFE_GIT_BLOB_LIMIT_BYTES), projectedCurrentFootprintBytes: tflIbus.bytes, projectedRollbackFootprintBytes: 2 * tflIbus.bytes + PUBLICATION_METADATA_BUDGET_BYTES } : null, maximumBusNptgIbusFileBytes: maximumFileBytes, completeCandidate: { currentFootprintBytes: completeCandidateBytes, candidateAndRollbackBytes: fullBlueGreenBytes, duplicatedCandidateBytes: 2 * completeCandidateBytes, metadataAndManifestOverheadBudgetBytes: PUBLICATION_METADATA_BUDGET_BYTES, projectedBlueGreenFitsSafeTotalLimit: fullBlueGreenBytes <= SAFE_PUBLICATION_LIMIT_BYTES, oversizedGitBlobs: oversizedFiles }, tnds: { source: manifest.source ?? 'unknown', coverage: complete ? 'complete-national-region-set' : 'fixture-or-incomplete-region-set', fixtureOrIncomplete: !complete, freshAcquisitionEvidence: 'This measures the supplied candidate; freshness is established by the acquisition run and is not inferred from bytes.', candidateBytes: tnds.bytes, candidateFiles: tnds.fileCount, ...capacitySummary(tnds.bytes), projectedBlueGreenBytes: 2 * tnds.bytes, projectedBlueGreenFitsSafeLimit: 2 * tnds.bytes + PUBLICATION_METADATA_BUDGET_BYTES <= SAFE_PUBLICATION_LIMIT_BYTES, sha256: tnds.sha256, largest: tnds.largest, largestShards: tnds.largest, regions }, proposedPublication: { bankRootCount: rootIds.length, rootIds: [...rootIds], allocationMode: rootPlan.objective?.type ?? allocationMode, objective: rootPlan.objective ?? null, commonFiles: rootPlan.commonFiles ?? [], commonBytes: rootPlan.commonBytes ?? 0, metadataBudgetBytes: rootPlan.metadataBudgetBytes ?? PUBLICATION_METADATA_BUDGET_BYTES, roots: rootPlan.roots, projectedTotalAcrossRootsBytes: rootPlan.projectedTotalAcrossRootsBytes, allRootsFitSafeLimit: rootPlan.roots.length > 0 && rootPlan.roots.every(root => root.fit), safetyMarginRemainingBytes: rootPlan.roots.reduce((sum, root) => sum + root.safetyMarginRemainingBytes, 0), shardToRoot: rootPlan.shardToRoot }, proposedPublicationGroups: proposedGroups };
}

export async function promoteBoundedPublication({ repository, candidateSlot, publicationVersion }) { const statePath = path.join(repository, 'publication-state.json'); const state = JSON.parse(await fs.readFile(statePath, 'utf8')); if (state.lifecycle !== 'candidate-ready' || state.candidateSlot !== candidateSlot || state.publicationVersion !== publicationVersion) throw new Error('Only the validated Bus candidate can be promoted.'); const promoted = { ...state, lifecycle: 'current', currentSlot: candidateSlot, activeSlot: candidateSlot, previousSlot: state.currentSlot ?? state.activeSlot ?? null, candidateSlot: null, applicationConfigVersion: publicationVersion }; await fs.writeFile(statePath, `${JSON.stringify(promoted, null, 2)}\n`); return promoted; }
export async function rollbackBoundedPublication({ repository }) { const statePath = path.join(repository, 'publication-state.json'); const state = JSON.parse(await fs.readFile(statePath, 'utf8')); const previousSlot = state.previousSlot; if (!previousSlot || !PUBLICATION_SLOTS.includes(previousSlot) || !(await exists(path.join(repository, previousSlot)))) throw new Error('No recoverable previous Bus publication slot is available.'); const rolledBack = { ...state, lifecycle: 'rolled-back', currentSlot: previousSlot, activeSlot: previousSlot, candidateSlot: state.currentSlot ?? state.activeSlot ?? null, previousSlot: null, applicationConfigVersion: null }; await fs.writeFile(statePath, `${JSON.stringify(rolledBack, null, 2)}\n`); return rolledBack; }

export function rollbackToOppositeBank(config) {
  const rollback = config?.rollbackPublication;
  if (!rollback?.publicationVersion || !rollback.datasets?.bus || !rollback.datasets?.tnds) throw new Error('No complete validated previous ATLAS publication snapshot is recorded in the deployed configuration.');
  const next = { schema: 'atlas-data-sources-v2', publicationVersion: rollback.publicationVersion, generatedAt: rollback.generatedAt ?? null, rollbackPublication: createRollbackPublicationSnapshot(config), datasets: structuredClone(rollback.datasets) };
  const currentTnds = config.datasets.tnds;
  next.datasets.tnds.rollbackBank = currentTnds.activeBank ? { id: currentTnds.activeBank, roots: currentTnds.activeRoots ?? currentTnds.roots ?? [] } : null;
  next.datasets.tnds.banks = currentTnds.banks ?? [];
  next.datasets.nptg = rollback.datasets.nptg ?? null;
  return next;
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, values) => { if (value.startsWith('--')) pairs.push([value.slice(2), values[index + 1]]); return pairs; }, []));
  const required = ['candidate-site', 'bus-repository', 'version', 'generated-at', 'bus-site-url', 'config-output']; for (const key of required) if (!args[key]) throw new Error(`Missing --${key}`);
  const bankPlan = args['tnds-bank-plan'] ? JSON.parse(await fs.readFile(path.resolve(args['tnds-bank-plan']), 'utf8')) : null;
  const banks = bankPlan?.banks ?? (args['tnds-banks-json'] ? JSON.parse(args['tnds-banks-json']) : []);
  const result = await preparePublications({ candidateSite: path.resolve(args['candidate-site']), busRepository: path.resolve(args['bus-repository']), tndsRepository: args['tnds-repository'] ? path.resolve(args['tnds-repository']) : undefined, tndsBanks: banks, candidateTndsBank: bankPlan?.candidateBankId ?? args['candidate-tnds-bank'], activeTndsBank: bankPlan?.activeBankId ?? args['active-tnds-bank'] ?? null, previousConfig: bankPlan?.previousConfig ?? null, publicationVersion: args.version, generatedAt: args['generated-at'], busSiteUrl: args['bus-site-url'], tndsSiteUrl: args['tnds-site-url'], activeBusSlot: args['active-bus-slot'] || null, configOutput: path.resolve(args['config-output']) });
  console.log(JSON.stringify({ correction: 'BUS-RECOVERY-0D.3A', safetyLimitBytes: result.safetyLimitBytes, bus: { candidateBytes: result.bus.candidate.bytes, totalSiteBytes: result.bus.totalSite.bytes, activeSlot: result.bus.activeSlot, candidateSlot: result.bus.candidateSlot }, tnds: { activeBank: result.candidateBank.id, roots: result.tnds.map(root => ({ root: root.root, candidateBytes: root.candidate.bytes, payloadBytes: root.payload.bytes, totalSiteBytes: root.totalSite.bytes, regions: root.regions })) }, allocation: result.tndsAllocation, config: result.config }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(`Reference-data publication preparation failed: ${error.message}`); process.exitCode = 1; });
