import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const validCommit = value => /^[0-9a-f]{40}$/i.test(String(value ?? ''));
const normaliseJson = value => `${JSON.stringify(value, null, 2)}\n`;

export async function artifactTreeSha256(root) {
  const files = [];
  async function walk(directory, relative = '') {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const name = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) await walk(path.join(directory, entry.name), name);
      else if (name !== 'atlas/config/atlas-release-identity.json') files.push(`${name}\0${sha256(await fs.readFile(path.join(root, name)))}\n`);
    }
  }
  await walk(root);
  files.sort();
  return sha256(files.join(''));
}

export function createReleaseIdentity({ applicationSha, version, build, dataSources, dataStatus, busManifest, tndsManifests, nptgManifest = null, ibusManifest = null, ibusIndex = null, ibusStatus = null }) {
  if (!validCommit(applicationSha)) throw new Error('Application commit SHA must be a full 40-character Git SHA.');
  const supportedBuild = (version === '2.0.0-beta.2' && /^ATLAS-2\.0\.0-beta\.2-[0-9]{8}$/.test(String(build)))
    || (version === '2.0.0-beta.1' && build === 'ATLAS-2.0.0-beta.1-20261025');
  if (!supportedBuild) throw new Error('Version/build is outside the known Beta.1 rollback and proposed Beta.2 identities.');
  if (dataSources?.schema !== 'atlas-data-sources-v2') throw new Error('A published atlas-data-sources-v2 configuration is required.');
  if (!dataSources.publicationVersion || !dataStatus || !dataSources.datasets?.bus?.baseUrl || !(dataSources.datasets?.tnds?.activeRoots?.length || dataSources.datasets?.tnds?.roots?.length)) throw new Error('Published Bus, TNDS and data-status identities are incomplete.');
  if (!busManifest || !tndsManifests?.length) throw new Error('Bus and TNDS manifest evidence are required.');
  if (Boolean(ibusManifest) !== Boolean(ibusIndex)) throw new Error('Optional iBus identity is contradictory: both manifest and index must be supplied together.');
  const ibusState = String(ibusStatus?.state ?? (ibusManifest ? 'available' : 'unavailable'));
  if (!['available', 'unavailable', 'expired', 'unsuitable'].includes(ibusState)) throw new Error(`Optional iBus status is invalid: ${ibusState}.`);
  if (ibusState === 'available' && (!ibusManifest || !ibusIndex)) throw new Error('Optional iBus is marked available without a complete manifest/index pair.');
  if (ibusState === 'unavailable' && (ibusManifest || ibusIndex)) throw new Error('Optional iBus is marked unavailable while an identity pair is present.');
  if (dataSources.datasets?.nptg && !nptgManifest) throw new Error('Configured NPTG dataset is missing its manifest evidence.');
  return {
    schema: 'atlas-release-identity-v1',
    application: { version, build, commitSha: applicationSha.toLowerCase() },
    data: {
      publicationVersion: dataSources.publicationVersion,
      currentness: dataStatus?.generatedAt ?? dataStatus?.snapshotDate ?? dataStatus?.candidateGeneratedAt ?? null,
      dataStatusSha256: sha256(normaliseJson(dataStatus)),
      dataSourcesSha256: sha256(normaliseJson(dataSources)),
      busManifestSha256: sha256(normaliseJson(busManifest)),
      tndsManifestSha256: tndsManifests.map(manifest => sha256(normaliseJson(manifest))).sort(),
      nptgManifestSha256: nptgManifest ? sha256(normaliseJson(nptgManifest)) : null,
      ibusManifestSha256: ibusManifest ? sha256(normaliseJson(ibusManifest)) : null,
      ibusIndexSha256: ibusIndex ? sha256(normaliseJson(ibusIndex)) : null,
      optionalSources: {
        tflIbus: {
          state: ibusState,
          reason: String(ibusStatus?.reason ?? (ibusState === 'available' ? 'valid enrichment evidence supplied' : 'no usable optional operator enrichment supplied')),
          validFrom: ibusManifest?.validFrom ?? null,
          validTo: ibusManifest?.validTo ?? null,
          manifestSha256: ibusManifest ? sha256(normaliseJson(ibusManifest)) : null,
          indexSha256: ibusIndex ? sha256(normaliseJson(ibusIndex)) : null
        }
      }
    }
  };
}

export function assertApplicationPinned(previous, next) {
  if (previous?.schema !== 'atlas-release-identity-v1' || next?.schema !== 'atlas-release-identity-v1') throw new Error('Release identity schema mismatch.');
  for (const key of ['version', 'build', 'commitSha']) {
    if (previous.application?.[key] !== next.application?.[key]) throw new Error(`Data-refresh would replace approved application ${key}.`);
  }
  if (!Object.hasOwn(next.data ?? {}, 'nptgManifestSha256')) throw new Error('Data-refresh publication identity omits its NPTG manifest field.');
  if (!next.data?.publicationVersion || !next.data?.dataStatusSha256 || !next.data?.dataSourcesSha256 || !next.data?.busManifestSha256 || !next.data?.tndsManifestSha256?.length || !Object.hasOwn(next.data, 'ibusManifestSha256') || !Object.hasOwn(next.data, 'ibusIndexSha256') || !['available', 'unavailable', 'expired', 'unsuitable'].includes(next.data?.optionalSources?.tflIbus?.state)) throw new Error('Data-refresh publication identity is incomplete.');
  return true;
}

export function assertAppOnlyPreservesData(previous, next) {
  if (previous?.schema !== 'atlas-release-identity-v1' || next?.schema !== 'atlas-release-identity-v1') throw new Error('Release identity schema mismatch.');
  for (const key of ['publicationVersion', 'currentness', 'dataStatusSha256', 'dataSourcesSha256', 'busManifestSha256', 'nptgManifestSha256', 'ibusManifestSha256', 'ibusIndexSha256', 'optionalSources']) {
    if (JSON.stringify(previous.data?.[key]) !== JSON.stringify(next.data?.[key])) throw new Error(`Application-only release would change approved data ${key}.`);
  }
  if (JSON.stringify(previous.data?.tndsManifestSha256) !== JSON.stringify(next.data?.tndsManifestSha256)) throw new Error('Application-only release would change approved TNDS manifest identities.');
  return true;
}

const protectedRelative = relative => {
  const normal = relative.replaceAll('\\', '/');
  return normal === 'atlas/config/atlas-data-sources.json' || normal === 'atlas/config/atlas-data-sources.mjs' || normal.startsWith('atlas/data/');
};

async function copyOverlay(source, target, prefix = '') {
  for (const entry of await fs.readdir(path.join(source, prefix), { withFileTypes: true })) {
    const relative = path.posix.join(prefix.replaceAll('\\', '/'), entry.name);
    if (protectedRelative(relative) || relative.split('/').some(part => ['.git', 'node_modules', 'tmp', 'tests', 'docs', '.codex'].includes(part))) continue;
    const from = path.join(source, relative), to = path.join(target, relative);
    if (entry.isDirectory()) {
      await fs.mkdir(to, { recursive: true });
      await copyOverlay(source, target, relative);
    } else {
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.copyFile(from, to);
    }
  }
}

async function assembleAppArtifact({ appRoot, snapshotRoot, outputRoot, expectedApplicationSha, version, build, dataSources, dataStatus, busManifest, tndsManifests, nptgManifest = null, ibusManifest = null, ibusIndex = null, ibusStatus = null }, mode) {
  if (!validCommit(expectedApplicationSha)) throw new Error('Expected application SHA is required.');
  if (mode === 'production' && (dataStatus?.isolatedTestQualification !== undefined
      || dataSources?.qualificationMode === 'isolated-test'
      || dataSources?.isolatedTestQualification !== undefined))
    throw new Error('Production app-only assembly rejects isolated-test attestations and configurations.');
  const identity = createReleaseIdentity({ applicationSha: expectedApplicationSha, version, build, dataSources, dataStatus, busManifest, tndsManifests, nptgManifest, ibusManifest, ibusIndex, ibusStatus });
  await fs.rm(outputRoot, { recursive: true, force: true });
  await fs.mkdir(outputRoot, { recursive: true });
  // Rebuild app code from the exact checkout, while preserving accepted root data/config from the snapshot.
  for (const relative of ['assets', 'atlas', 'modules', 'src']) {
    try { await fs.access(path.join(appRoot, relative)); } catch { if (relative === 'atlas') throw new Error('Application checkout is missing atlas/.'); else continue; }
    await copyOverlay(appRoot, outputRoot, relative);
  }
  for (const relative of ['config', 'data']) {
    try { await fs.access(path.join(snapshotRoot, relative)); } catch { continue; }
    await copyOverlay(snapshotRoot, outputRoot, relative);
  }
  for (const relative of ['index.html', '.nojekyll', 'CNAME', 'robots.txt', '404.html']) {
    try { await fs.copyFile(path.join(appRoot, relative), path.join(outputRoot, relative)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  // Carry only the accepted live source configuration and iBus/static freshness records from the snapshot.
  for (const relative of ['atlas/config/atlas-data-sources.json', 'atlas/config/atlas-data-sources.mjs', 'atlas/data/status', ...(ibusManifest ? ['atlas/data/tfl-ibus'] : []), ...(nptgManifest ? ['atlas/data/nptg'] : [])]) {
    const from = path.join(snapshotRoot, relative);
    try { await fs.access(from); } catch { throw new Error(`Accepted data snapshot is missing ${relative}.`); }
    const to = path.join(outputRoot, relative);
    await fs.rm(to, { recursive: true, force: true });
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.cp(from, to, { recursive: true, force: true });
  }
  const releaseJson = path.join(outputRoot, 'atlas/config/atlas-release.json');
  let release = {};
  try { release = JSON.parse(await fs.readFile(releaseJson, 'utf8')); } catch { /* generated release metadata is authoritative */ }
  release.version = version;
  release.build = build;
  await fs.mkdir(path.dirname(releaseJson), { recursive: true });
  await fs.writeFile(releaseJson, normaliseJson(release));
  await fs.writeFile(path.join(outputRoot, 'atlas/config/atlas-release-identity.json'), normaliseJson(identity));
  const htmlPath = path.join(outputRoot, 'atlas/index.html');
  let html = await fs.readFile(htmlPath, 'utf8');
  html = html.replaceAll('ATLAS-2.0.0-beta.1-20261025', build).replaceAll('2.0.0-beta.1', version);
  await fs.writeFile(htmlPath, html);
  const actualDataConfig = JSON.parse(await fs.readFile(path.join(outputRoot, 'atlas/config/atlas-data-sources.json'), 'utf8'));
  if (sha256(normaliseJson(actualDataConfig)) !== identity.data.dataSourcesSha256) throw new Error('Assembled artifact data-source configuration differs from the approved snapshot.');
  const configModule = await import(`${pathToFileURL(path.join(outputRoot, 'atlas/config/atlas-data-sources.mjs')).href}?verify=${Date.now()}`);
  if (sha256(normaliseJson(configModule.atlasDataSources)) !== identity.data.dataSourcesSha256) throw new Error('JavaScript and JSON data-source configurations disagree.');
  if (ibusManifest && ibusIndex) {
    const actualIbusManifest = JSON.parse(await fs.readFile(path.join(outputRoot, 'atlas/data/tfl-ibus/manifest.json'), 'utf8'));
    const actualIbusIndex = JSON.parse(await fs.readFile(path.join(outputRoot, 'atlas/data/tfl-ibus', actualIbusManifest.indexPath), 'utf8'));
    if (sha256(normaliseJson(actualIbusManifest)) !== identity.data.ibusManifestSha256 || sha256(normaliseJson(actualIbusIndex)) !== identity.data.ibusIndexSha256) throw new Error('Assembled iBus manifest/index differs from the approved snapshot.');
  } else {
    await fs.rm(path.join(outputRoot, 'atlas/data/tfl-ibus'), { recursive: true, force: true });
  }
  const actualRelease = JSON.parse(await fs.readFile(path.join(outputRoot, 'atlas/config/atlas-release.json'), 'utf8'));
  if (actualRelease.version !== version || actualRelease.build !== build) throw new Error('Assembled app version/build metadata mismatch.');
  const finalHtml = await fs.readFile(path.join(outputRoot, 'atlas/index.html'), 'utf8');
  if (!finalHtml.includes(version) || !finalHtml.includes(build)) throw new Error('About/version presentation was not updated to the requested application identity.');
  // The complete Pages upload carries application plus references, never a second national data copy.
  await fs.rm(path.join(outputRoot, 'atlas/data/bus'), { recursive: true, force: true });
  await fs.rm(path.join(outputRoot, 'atlas/data/bus-tnds'), { recursive: true, force: true });
  async function audit(root = outputRoot, prefix = '') {
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
      const relative = path.posix.join(prefix, entry.name);
      if (/(^|\/)(\.git|\.codex|node_modules|tmp|\.atlas-recovery|review-checkpoint)(\/|$)/i.test(relative)
        || /(^|\/)(\.env(?:\..*)?|.*(?:credential|secret|token|private-key).*)$/i.test(relative)) throw new Error(`Release artifact contains a private or diagnostic path: ${relative}`);
      if (entry.isDirectory()) await audit(path.join(root, entry.name), relative);
      else if (/\.(?:html?|mjs?|json|ya?ml|xml|txt|css|svg|py|sh)$/i.test(entry.name)) {
        const content = await fs.readFile(path.join(root, entry.name), 'utf8');
        if (/(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/.test(content)) throw new Error(`Release artifact contains a credential-like value: ${relative}`);
      }
    }
  }
  await audit();
  if (mode === 'isolated-test') {
    identity.qualification = { mode: 'isolated-test', attestationSha256: sha256(normaliseJson(dataStatus.isolatedTestQualification)) };
    await fs.writeFile(path.join(outputRoot, 'atlas/config/atlas-isolated-test-artifact.json'), normaliseJson({
      schema: 'atlas-isolated-test-application-artifact-v1', mode: 'isolated-test',
      applicationCommitSha: expectedApplicationSha.toLowerCase(), publicationVersion: dataSources.publicationVersion,
      attestationSha256: identity.qualification.attestationSha256
    }));
  }
  identity.artifactTreeSha256 = await artifactTreeSha256(outputRoot);
  await fs.writeFile(path.join(outputRoot, 'atlas/config/atlas-release-identity.json'), normaliseJson(identity));
  return identity;
}

export async function assembleAppOnlyArtifact(args) {
  return assembleAppArtifact(args, 'production');
}

export async function assembleIsolatedTestAppArtifact({ qualificationRoot, attestation, ...args }) {
  const root = path.resolve(qualificationRoot ?? '');
  const output = path.resolve(args.outputRoot ?? '');
  const markerPath = path.join(root, '.atlas-isolated-test-qualification-root.json');
  let rootMarker;
  try { rootMarker = JSON.parse(await fs.readFile(markerPath, 'utf8')); }
  catch { throw new Error('Isolated-test app assembly requires a marked qualification-only root.'); }
  if (rootMarker?.schema !== 'atlas-isolated-test-qualification-root-v1' || rootMarker.mode !== 'isolated-test'
      || rootMarker.publicationVersion !== args.dataSources?.publicationVersion
      || output === root || !output.startsWith(`${root}${path.sep}`))
    throw new Error('Isolated-test app output must remain beneath its marked qualification-only root.');
  const status = args.dataStatus;
  const evidence = status?.isolatedTestQualification;
  if (status?.diagnosticOnly !== true || status?.reviewOnly !== true || status?.productionEligible !== false
      || status?.publicationEligible !== false || status?.plannerEligible !== false
      || evidence?.schema !== 'atlas-isolated-test-eligibility-evidence-v1' || evidence.state !== 'passed'
      || evidence.mode !== 'isolated-test' || evidence.publicationVersion !== args.dataSources?.publicationVersion
      || JSON.stringify(evidence) !== JSON.stringify(attestation))
    throw new Error('Isolated-test app assembly requires matching, passed, review-only eligibility evidence.');
  const checks = evidence.checks;
  if (!checks || !Object.entries(checks).length || Object.entries(checks).some(([key, check]) => key === 'optionalEnrichment'
      ? !['available', 'unavailable', 'expired', 'unsuitable'].includes(check?.tflIbus?.state)
      : check?.state !== 'passed'))
    throw new Error('Isolated-test app assembly requires passed mandatory qualification checks and a truthful optional-source state.');
  return assembleAppArtifact(args, 'isolated-test');
}

export { sha256 };
