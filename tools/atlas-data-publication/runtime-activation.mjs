import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atlasRuntimeDataEndpoint } from '../../atlas/config/atlas-runtime-data-endpoint.mjs';
import { validateRuntimeDataSources } from '../../src/atlas/infrastructure/runtime-data-configuration.mjs';

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const option = name => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : null; };

async function readJson(file, label) {
  let text;
  try { text = await fs.readFile(file, 'utf8'); } catch (error) { throw new Error(`${label} is unavailable: ${error.message}`); }
  let value;
  try { value = JSON.parse(text); } catch { throw new Error(`${label} is malformed JSON.`); }
  return { text, value };
}

async function writeImmutable(file, content, expectedSha, label) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  try {
    const existing = await fs.readFile(file);
    if (sha256(existing) !== expectedSha) throw new Error(`${label} already exists with different content; refusing to replace a pinned identity.`);
    return;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await fs.writeFile(file, content, { flag: 'wx' });
}

async function writeActivePointer(busRoot, pointer) {
  const activeFile = path.join(busRoot, 'active.json');
  const temporaryPointer = path.join(busRoot, `.active-${process.pid}-${crypto.randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporaryPointer, `${JSON.stringify(pointer, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    await fs.rename(temporaryPointer, activeFile);
  } catch (error) {
    await fs.rm(temporaryPointer, { force: true }).catch(() => {});
    throw error;
  }
  return activeFile;
}

function isLoopbackHttpOrigin(value) {
  try { const url = new URL(value); return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname); }
  catch { return false; }
}

async function verifyStoredPointer(busRoot, pointer, { allowIsolatedTest = false } = {}) {
  if (pointer?.schema !== 'atlas-data-activation-v1' || !/^[A-Za-z0-9._-]+$/.test(String(pointer.publicationVersion ?? ''))
      || !/^config\/versions\/[A-Za-z0-9._-]+\.json$/.test(String(pointer.configurationPath ?? ''))
      || !/^data\/status\/versions\/[A-Za-z0-9._-]+\.json$/.test(String(pointer.statusPath ?? '')))
    throw new Error('Rollback activation pointer has an unsupported schema or unsafe versioned path.');
  const config = await readJson(path.join(busRoot, ...pointer.configurationPath.split('/')), 'Rollback runtime configuration');
  const status = await readJson(path.join(busRoot, ...pointer.statusPath.split('/')), 'Rollback runtime status');
  const testChecks = status.value.isolatedTestQualification?.checks;
  const testChecksPassed = testChecks && Object.entries(testChecks).every(([key, check]) => key === 'optionalEnrichment'
    ? ['available', 'unavailable', 'expired', 'unsuitable'].includes(check?.tflIbus?.state)
    : check?.state === 'passed');
  const testStatusValid = allowIsolatedTest && pointer.qualificationMode === 'isolated-test'
    && status.value.diagnosticOnly === true && status.value.reviewOnly === true
    && status.value.productionEligible === false && status.value.publicationEligible === false
    && status.value.plannerEligible === false && status.value.isolatedTestQualification?.schema === 'atlas-isolated-test-eligibility-evidence-v1'
    && status.value.isolatedTestQualification?.state === 'passed'
    && status.value.isolatedTestQualification?.mode === 'isolated-test'
    && status.value.isolatedTestQualification?.publicationVersion === pointer.publicationVersion
    && testChecksPassed;
  const productionStatusValid = pointer.qualificationMode === undefined
    && status.value.diagnosticOnly === false && status.value.productionEligible === true
    && status.value.publicationEligible === true && status.value.plannerEligible === true
    && status.value.isolatedTestQualification === undefined;
  if (sha256(config.text) !== pointer.configurationSha256 || config.value.publicationVersion !== pointer.publicationVersion
      || sha256(status.text) !== pointer.manifestIdentity?.statusSha256 || status.value.publicationVersion !== pointer.publicationVersion
      || (!productionStatusValid && !testStatusValid))
    throw new Error('Rollback pointer does not identify matching immutable, eligible configuration and status files.');
  return pointer;
}

export async function restoreRuntimeActivation({ busRepository, publicationVersion, qualificationMode = 'production' } = {}) {
  if (!busRepository || !/^[A-Za-z0-9._-]+$/.test(String(publicationVersion ?? '')))
    throw new Error('Runtime rollback requires a Bus repository and exact prior publication version.');
  const busRoot = path.resolve(busRepository);
  const backup = path.join(busRoot, 'rollback', 'pointers', `${publicationVersion}.json`);
  const pointer = (await readJson(backup, 'Prior activation pointer')).value;
  if (qualificationMode === 'isolated-test' && !await fs.access(path.join(busRoot, '.atlas-isolated-test-root')).then(() => true, () => false))
    throw new Error('Isolated-test rollback is restricted to a marked local qualification repository.');
  await verifyStoredPointer(busRoot, pointer, { allowIsolatedTest: qualificationMode === 'isolated-test' });
  try {
    const activeText = await fs.readFile(path.join(busRoot, 'active.json'), 'utf8');
    const active = JSON.parse(activeText);
    await verifyStoredPointer(busRoot, active, { allowIsolatedTest: qualificationMode === 'isolated-test' });
    await writeImmutable(path.join(busRoot, 'rollback', 'pointers', `${active.publicationVersion}.json`),
      activeText, sha256(activeText), 'Current activation pointer rollback snapshot');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const activePointer = await writeActivePointer(busRoot, pointer);
  return { publicationVersion, activePointer, result: 'rollback-pointer-restored' };
}

export async function prepareRuntimeActivation({ configFile, statusFile, busRepository, bankPlanFile, applicationVersion = '2.0.0-beta.2', now = Date.now(), qualificationMode = 'production' } = {}) {
  if (!configFile || !statusFile || !busRepository || !bankPlanFile) throw new Error('Runtime activation requires config, status, Bus repository, and TNDS bank plan inputs.');
  const configPath = path.resolve(configFile);
  const statusPath = path.resolve(statusFile);
  const busRoot = path.resolve(busRepository);
  const planPath = path.resolve(bankPlanFile);
  const configFileValue = await readJson(configPath, 'Validated publication configuration');
  const statusFileValue = await readJson(statusPath, 'Validated candidate status');
  const plan = (await readJson(planPath, 'TNDS bank plan')).value;
  const config = configFileValue.value;
  const version = String(config.publicationVersion ?? '');
  if (!/^[A-Za-z0-9._-]+$/.test(version)) throw new Error('Publication version is missing or unsafe for immutable runtime paths.');
  if (!['production', 'isolated-test'].includes(qualificationMode)) throw new Error('Unsupported runtime activation qualification mode.');
  const busOrigin = new URL(config.datasets.bus.baseUrl).origin;
  if (qualificationMode === 'isolated-test') {
    let marker;
    try { marker = await readJson(path.join(busRoot, '.atlas-isolated-test-root'), 'Isolated-test root marker'); }
    catch { throw new Error('Isolated-test activation is restricted to a marked qualification repository.'); }
    if (marker.value.schema !== 'atlas-isolated-test-publication-root-v1' || !isLoopbackHttpOrigin(busOrigin))
      throw new Error('Isolated-test activation requires a marked local repository and loopback-only HTTP publication URLs.');
  }
  const trustedOrigin = qualificationMode === 'production' ? new URL(atlasRuntimeDataEndpoint.endpoint).origin : busOrigin;
  const trustedDataPathPrefixes = qualificationMode === 'production' ? atlasRuntimeDataEndpoint.trustedDataPathPrefixes : ['/__atlas-review/v2-data/'];
  const validated = validateRuntimeDataSources(config, { publicationVersion: version, trustedOrigin, trustedDataPathPrefixes, qualificationMode });
  const generatedAt = Date.parse(validated.generatedAt ?? '');
  if (!Number.isFinite(generatedAt) || now - generatedAt < 0 || now - generatedAt > 8 * 24 * 60 * 60 * 1000)
    throw new Error('Candidate national-data currentness is missing, future-dated, or expired.');
  const status = statusFileValue.value;
  const testAttestation = status.isolatedTestQualification;
  const testChecks = testAttestation?.checks;
  const testChecksPassed = testChecks && Object.entries(testChecks).every(([key, check]) => key === 'optionalEnrichment'
    ? ['available', 'unavailable', 'expired', 'unsuitable'].includes(check?.tflIbus?.state)
    : check?.state === 'passed');
  const testStatusValid = qualificationMode === 'isolated-test' && status.diagnosticOnly === true && status.reviewOnly === true
    && status.productionEligible === false && status.publicationEligible === false && status.plannerEligible === false
    && testAttestation?.schema === 'atlas-isolated-test-eligibility-evidence-v1' && testAttestation.state === 'passed'
    && testAttestation.mode === 'isolated-test' && testAttestation.publicationVersion === version
    && testChecksPassed;
  const productionStatusValid = qualificationMode === 'production' && status.diagnosticOnly === false
    && status.productionEligible === true && status.publicationEligible === true && status.plannerEligible === true
    && status.isolatedTestQualification === undefined;
  if (status.publicationVersion !== version || (!testStatusValid && !productionStatusValid))
    throw new Error('Candidate status does not meet the requested production or isolated-test activation contract.');
  const busSlot = String(config.datasets.bus.slot ?? '');
  if (!['slot-a', 'slot-b'].includes(busSlot)) throw new Error('Candidate Bus slot is not one of the two bounded publication slots.');
  const candidateBusRoot = path.join(busRoot, busSlot);
  const busManifestFile = path.join(candidateBusRoot, config.datasets.bus.manifest || 'manifest.json');
  const busPublicationFile = path.join(candidateBusRoot, config.datasets.bus.publicationManifest || 'publication-manifest.json');
  const busManifest = await readJson(busManifestFile, 'Candidate Bus manifest');
  const busPublication = await readJson(busPublicationFile, 'Candidate Bus publication manifest');
  if (busPublication.value.dataset !== 'bus' || busPublication.value.publicationVersion !== version || busPublication.value.slot !== busSlot)
    throw new Error('Candidate Bus publication manifest identity does not match its selected slot and version.');

  const planBank = plan?.banks?.find(item => String(item.id) === String(config.datasets.tnds.activeBank));
  if (!planBank || plan.candidateBankId !== planBank.id || planBank.roots?.length !== 5)
    throw new Error('Selected TNDS bank does not match a complete five-root publication plan.');
  const rootById = new Map(planBank.roots.map(root => [String(root.id), root]));
  const tndsManifests = [];
  const tndsPublicationManifests = [];
  for (const root of config.datasets.tnds.activeRoots) {
    const planned = rootById.get(String(root.id));
    if (!planned?.repository) throw new Error(`TNDS root ${root.id} has no local candidate publication repository.`);
    const rootDirectory = path.resolve(planned.repository);
    const manifestPath = path.join(rootDirectory, root.manifest || 'manifest.json');
    const publicationPath = path.join(rootDirectory, root.publicationManifest || config.datasets.tnds.publicationManifest || 'publication-manifest.json');
    const [manifest, publication] = await Promise.all([
      readJson(manifestPath, `TNDS ${root.id} manifest`), readJson(publicationPath, `TNDS ${root.id} publication manifest`)
    ]);
    if (publication.value.dataset !== 'tnds' || publication.value.publicationVersion !== version
        || publication.value.bankId !== config.datasets.tnds.activeBank || publication.value.rootId !== root.id)
      throw new Error(`TNDS ${root.id} publication identity does not match the selected bank, root, and version.`);
    tndsManifests.push(manifest.text);
    tndsPublicationManifests.push(publication.text);
  }

  const nptgBase = new URL(config.datasets.nptg.baseUrl);
  const busBase = new URL(config.datasets.bus.baseUrl);
  const publicationSitePath = busBase.pathname.replace(/slot-[ab](?:\/)?$/, '');
  if (nptgBase.origin !== busBase.origin || !nptgBase.pathname.startsWith(publicationSitePath))
    throw new Error('NPTG must be served from the same Bus data publication repository.');
  const relativeNptg = path.posix.join(...nptgBase.pathname.slice(publicationSitePath.length).split('/').filter(Boolean));
  const nptgRoot = path.join(busRoot, ...relativeNptg.split('/'));
  const nptgManifest = await readJson(path.join(nptgRoot, config.datasets.nptg.manifest || 'manifest.json'), 'Candidate NPTG manifest');
  if (nptgManifest.value.publicationVersion !== version) throw new Error('Candidate NPTG manifest version differs from the Bus/TNDS publication.');

  const statusRelative = `data/status/versions/${version}.json`;
  const configRelative = `config/versions/${version}.json`;
  const configText = `${JSON.stringify(config, null, 2)}\n`;
  const statusText = `${JSON.stringify(status, null, 2)}\n`;
  const configDigest = sha256(configText);
  const statusDigest = sha256(statusText);
  const statusVersionFile = path.join(busRoot, ...statusRelative.split('/'));
  const configVersionFile = path.join(busRoot, ...configRelative.split('/'));
  await writeImmutable(configVersionFile, configText, configDigest, 'Versioned runtime config');
  await writeImmutable(statusVersionFile, statusText, statusDigest, 'Versioned data status');

  const pointer = {
    schema: 'atlas-data-activation-v1', publicationVersion: version,
    ...(qualificationMode === 'isolated-test' ? { qualificationMode } : {}),
    configurationPath: configRelative, configurationSha256: configDigest,
    applicationCompatibility: { minimumVersion: applicationVersion, maximumVersion: applicationVersion },
    statusPath: statusRelative,
    manifestIdentity: {
      busSha256: sha256(busManifest.text), busPublicationSha256: sha256(busPublication.text),
      tndsSha256: tndsManifests.map(sha256), tndsPublicationSha256: tndsPublicationManifests.map(sha256),
      nptgSha256: sha256(nptgManifest.text), statusSha256: statusDigest
    }
  };
  // Validate the complete pointer contract before making the mutable pointer visible.
  if (pointer.manifestIdentity.tndsSha256.length !== 5 || pointer.manifestIdentity.tndsPublicationSha256.length !== 5)
    throw new Error('Runtime pointer does not identify exactly five TNDS roots.');
  const activeFile = path.join(busRoot, 'active.json');
  try {
    const previousText = await fs.readFile(activeFile, 'utf8');
    const previous = JSON.parse(previousText);
    await verifyStoredPointer(busRoot, previous, { allowIsolatedTest: qualificationMode === 'isolated-test' });
    const previousPath = path.join(busRoot, 'rollback', 'pointers', `${previous.publicationVersion}.json`);
    await writeImmutable(previousPath, previousText, sha256(previousText), 'Rollback activation pointer');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await writeActivePointer(busRoot, pointer);
  return { publicationVersion: version, activePointer: activeFile, configPath: configVersionFile, statusPath: statusVersionFile,
    busManifestSha256: pointer.manifestIdentity.busSha256, tndsRootCount: pointer.manifestIdentity.tndsSha256.length,
    tndsPublicationSha256: pointer.manifestIdentity.tndsPublicationSha256, statusSha256: statusDigest };
}

async function main() {
  const rollbackVersion = option('--rollback-version');
  if (rollbackVersion) {
    console.log(JSON.stringify(await restoreRuntimeActivation({ busRepository: option('--bus-repository'), publicationVersion: rollbackVersion,
      qualificationMode: option('--mode') ?? 'production' }), null, 2));
    return;
  }
  const result = await prepareRuntimeActivation({ configFile: option('--config'), statusFile: option('--status'),
    busRepository: option('--bus-repository'), bankPlanFile: option('--bank-plan'), qualificationMode: option('--mode') ?? 'production' });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch(error => { console.error(`Runtime data activation preparation failed: ${error.message}`); process.exitCode = 1; });
