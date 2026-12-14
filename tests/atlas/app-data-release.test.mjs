import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assembleAppOnlyArtifact, assembleIsolatedTestAppArtifact, artifactTreeSha256, assertApplicationPinned, assertAppOnlyPreservesData, createReleaseIdentity } from '../../tools/atlas-release/release-identity.mjs';

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-release-contract-'));
try {
  const app = path.join(temp, 'app'), snapshot = path.join(temp, 'snapshot'), output = path.join(temp, 'out');
  const write = async (root, relative, value) => { const file = path.join(root, relative); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, value); };
  const sources = { schema: 'atlas-data-sources-v2', publicationVersion: 'run75-frozen', datasets: { bus: { baseUrl: 'https://data.example/bus/' }, tnds: { activeRoots: [{ id: 'root-a', baseUrl: 'https://data.example/tnds/' }] }, nptg: { baseUrl: 'https://data.example/nptg/' } } };
  const status = { generatedAt: '2026-10-25T00:00:00Z' }, busManifest = { snapshotId: 'bus-75' }, tndsManifests = [{ snapshotId: 'tnds-75' }], ibusManifest = { baseVersion: '20261025', indexPath: 'operator-index.json' }, ibusIndex = { operators: [] };
  await write(app, 'index.html', 'app root');
  await write(app, 'atlas/index.html', '<dd>2.0.0-beta.1</dd><link href="assets/css/atlas-shell.css?build=ATLAS-2.0.0-beta.1-20261025">');
  await write(app, 'atlas/config/atlas-release.json', JSON.stringify({ version: '2.0.0-beta.1', build: 'ATLAS-2.0.0-beta.1-20261025' }));
  await write(app, 'atlas/config/atlas-data-sources.json', '{"app":"must-not-win"}');
  await write(app, 'atlas/assets/js/app.mjs', 'candidate app');
  await write(app, 'atlas/data/bus/manifest.json', 'candidate must not replace data');
  await write(app, 'src/atlas/domain/example.mjs', 'module');
  await write(snapshot, 'index.html', 'preserved root');
  await write(snapshot, 'atlas/config/atlas-data-sources.json', `${JSON.stringify(sources, null, 2)}\n`);
  await write(snapshot, 'atlas/config/atlas-data-sources.mjs', `export const atlasDataSources = Object.freeze(${JSON.stringify(sources, null, 2)});`);
  await write(snapshot, 'atlas/data/status/manifest.json', `${JSON.stringify(status, null, 2)}\n`);
  await write(snapshot, 'atlas/data/tfl-ibus/manifest.json', JSON.stringify(ibusManifest));
  await write(snapshot, 'atlas/data/tfl-ibus/operator-index.json', JSON.stringify(ibusIndex));
  await write(snapshot, 'atlas/data/bus/manifest.json', JSON.stringify(busManifest));
  const nptgManifest = { schema: 'atlas-nptg-v1', generatedAt: '2026-10-25T00:00:00Z' };
  const args = { appRoot: app, snapshotRoot: snapshot, outputRoot: output, expectedApplicationSha: 'd1a478d584dc402df4d6d225a2fa797959f657d5', version: '2.0.0-beta.2', build: 'ATLAS-2.0.0-beta.2-20261123', dataSources: sources, dataStatus: status, busManifest, tndsManifests, nptgManifest, ibusManifest, ibusIndex };
  await write(snapshot, 'atlas/data/nptg/manifest.json', JSON.stringify(nptgManifest));
  const identity = await assembleAppOnlyArtifact(args);
  await assert.rejects(assembleAppOnlyArtifact({ ...args, outputRoot: path.join(temp, 'isolated-attestation'),
    dataStatus: { ...status, isolatedTestQualification: { schema: 'atlas-isolated-test-eligibility-evidence-v1', state: 'passed' } } }),
  /rejects isolated-test attestations and configurations/);
  await assert.rejects(assembleAppOnlyArtifact({ ...args, outputRoot: path.join(temp, 'isolated-config'),
    dataSources: { ...sources, qualificationMode: 'isolated-test' } }), /rejects isolated-test attestations and configurations/);
  const qualificationRoot = path.join(temp, 'isolated-qualification');
  await fs.mkdir(qualificationRoot, { recursive: true });
  await write(qualificationRoot, '.atlas-isolated-test-qualification-root.json', JSON.stringify({ schema: 'atlas-isolated-test-qualification-root-v1', mode: 'isolated-test', publicationVersion: sources.publicationVersion }));
  const isolatedEvidence = { schema: 'atlas-isolated-test-eligibility-evidence-v1', state: 'passed', mode: 'isolated-test', publicationVersion: sources.publicationVersion,
    checks: { sourceAndStructuralValidation: { state: 'passed' }, deterministicAtlasSuite: { state: 'passed' }, boundedPublicationCapacity: { state: 'passed' }, mandatorySourceCoverageAndValidity: { state: 'passed' }, optionalEnrichment: { tflIbus: { state: 'unavailable' } } } };
  const isolatedStatus = { ...status, diagnosticOnly: true, reviewOnly: true, productionEligible: false, publicationEligible: false, plannerEligible: false, isolatedTestQualification: isolatedEvidence };
  await write(snapshot, 'atlas/data/status/manifest.json', `${JSON.stringify(isolatedStatus, null, 2)}\n`);
  const isolatedArgs = { ...args, outputRoot: path.join(qualificationRoot, 'application-a'), dataStatus: isolatedStatus };
  const isolatedIdentity = await assembleIsolatedTestAppArtifact({ ...isolatedArgs, qualificationRoot, attestation: isolatedEvidence });
  assert.equal(isolatedIdentity.qualification.mode, 'isolated-test');
  assert.equal(isolatedIdentity.application.commitSha, args.expectedApplicationSha);
  assert.equal(JSON.parse(await fs.readFile(path.join(isolatedArgs.outputRoot, 'atlas/config/atlas-isolated-test-artifact.json'), 'utf8')).publicationVersion, sources.publicationVersion);
  await assert.rejects(assembleIsolatedTestAppArtifact({ ...isolatedArgs, qualificationRoot, outputRoot: path.join(temp, 'outside'), attestation: isolatedEvidence }), /must remain beneath/);
  await assert.rejects(assembleAppOnlyArtifact({ ...isolatedArgs, outputRoot: path.join(temp, 'production-from-isolated') }), /rejects isolated-test attestations/);
  await write(snapshot, 'atlas/data/status/manifest.json', `${JSON.stringify(status, null, 2)}\n`);
  assert.equal(await fs.readFile(path.join(output, 'index.html'), 'utf8'), 'app root');
  assert.equal(await fs.readFile(path.join(output, 'atlas/assets/js/app.mjs'), 'utf8'), 'candidate app');
  await assert.rejects(fs.access(path.join(output, 'atlas/data/bus/manifest.json')));
  await assert.rejects(fs.access(path.join(output, 'atlas/data/bus-tnds')));
  assert.equal(JSON.parse(await fs.readFile(path.join(output, 'atlas/config/atlas-release.json'), 'utf8')).version, '2.0.0-beta.2');
  assert.match(await fs.readFile(path.join(output, 'atlas/index.html'), 'utf8'), /2\.0\.0-beta\.2/);
  assert.equal(JSON.parse(await fs.readFile(path.join(output, 'atlas/config/atlas-release-identity.json'), 'utf8')).application.commitSha, args.expectedApplicationSha);
  assert.equal(JSON.parse(await fs.readFile(path.join(output, 'atlas/config/atlas-release-identity.json'), 'utf8')).data.dataStatusSha256, identity.data.dataStatusSha256);
  assert.equal(JSON.parse(await fs.readFile(path.join(output, 'atlas/config/atlas-release-identity.json'), 'utf8')).data.nptgManifestSha256, identity.data.nptgManifestSha256);
  assert.equal(JSON.parse(await fs.readFile(path.join(output, 'atlas/config/atlas-release-identity.json'), 'utf8')).artifactTreeSha256, await artifactTreeSha256(output));
  assertAppOnlyPreservesData(identity, structuredClone(identity));
  assert.throws(() => assertAppOnlyPreservesData(identity, { ...structuredClone(identity), data: { ...identity.data, publicationVersion: 'changed' } }), /would change approved data/);
  assert.throws(() => assertAppOnlyPreservesData(identity, { ...structuredClone(identity), data: { ...identity.data, dataStatusSha256: 'unapproved-status' } }), /would change approved data dataStatusSha256/);
  assert.throws(() => assertAppOnlyPreservesData(identity, { ...structuredClone(identity), data: { ...identity.data, nptgManifestSha256: 'unapproved-nptg' } }), /would change approved data nptgManifestSha256/);
  assertApplicationPinned(identity, { ...structuredClone(identity), data: { ...identity.data, publicationVersion: 'next-data-refresh', currentness: 'next-date' } });
  assert.throws(() => assertApplicationPinned(identity, { ...structuredClone(identity), application: { ...identity.application, commitSha: '8f1d8ae50405ec4acf38dd66d6c8f60896a5649e' } }), /replace approved application commitSha/);
  const patchedArgs = { ...args, expectedApplicationSha: '365b1d34ff5117a3e015edea6e57d8c252cf8675', build: 'ATLAS-2.0.0-beta.2-20261124' };
  const appPatchedIdentity = createReleaseIdentity({ ...patchedArgs, applicationSha: patchedArgs.expectedApplicationSha });
  assert.notEqual(identity.application.commitSha, appPatchedIdentity.application.commitSha, 'An app-only patch must have an independently identified application SHA.');
  assertAppOnlyPreservesData(identity, appPatchedIdentity);
  const refreshedIdentity = createReleaseIdentity({ ...patchedArgs, applicationSha: patchedArgs.expectedApplicationSha, dataSources: { ...sources, publicationVersion: 'approved-later-publication' }, dataStatus: { generatedAt: '2026-11-24T00:00:00Z' }, busManifest: { snapshotId: 'bus-later' }, tndsManifests: [{ snapshotId: 'tnds-later' }], nptgManifest: { schema: 'atlas-nptg-v1', generatedAt: '2026-11-24T00:00:00Z' }, ibusManifest: { ...ibusManifest, baseVersion: '20261124' }, ibusIndex: { operators: [{ id: 'later' }] } });
  assert.notDeepEqual(appPatchedIdentity.data, refreshedIdentity.data, 'The approved later data publication must have a distinct identity.');
  assert.notEqual(appPatchedIdentity.data.dataStatusSha256, refreshedIdentity.data.dataStatusSha256, 'The refreshed freshness/status manifest must have its own identity.');
  assertApplicationPinned(appPatchedIdentity, refreshedIdentity);
  assert.throws(() => assertApplicationPinned(appPatchedIdentity, { ...refreshedIdentity, application: identity.application }), /replace approved application/);
  assert.throws(() => assertApplicationPinned(appPatchedIdentity, { ...refreshedIdentity, data: Object.fromEntries(Object.entries(refreshedIdentity.data).filter(([key]) => key !== 'nptgManifestSha256')) }), /omits its NPTG manifest field/);
  assert.throws(() => createReleaseIdentity({ ...args, applicationSha: 'not-a-sha' }), /full 40-character/);
  assert.throws(() => createReleaseIdentity({ ...args, applicationSha: args.expectedApplicationSha, dataSources: { ...sources, publicationVersion: null } }), /identities are incomplete/);
  await fs.rm(path.join(snapshot, 'atlas/data/tfl-ibus'), { recursive: true, force: true });
  const noIbusOutput = path.join(temp, 'no-ibus-output');
  const noIbusIdentity = await assembleAppOnlyArtifact({ ...args, outputRoot: noIbusOutput, ibusManifest: null, ibusIndex: null, ibusStatus: { state: 'unavailable', reason: 'optional iBus was not included' } });
  assert.equal(noIbusIdentity.data.optionalSources.tflIbus.state, 'unavailable');
  await assert.rejects(fs.access(path.join(noIbusOutput, 'atlas/data/tfl-ibus')));
  assertAppOnlyPreservesData(noIbusIdentity, structuredClone(noIbusIdentity));
  console.log('Application/data release artifact contract passed (isolated fixture dry run).');
} finally {
  await fs.rm(temp, { recursive: true, force: true });
}
