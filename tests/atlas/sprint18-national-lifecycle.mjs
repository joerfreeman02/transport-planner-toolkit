// Qualification-only lifecycle rehearsal against the prepared national candidate.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { preparePublications } from '../../tools/atlas-data-publication/publication.mjs';
import { deriveIsolatedRuntimeStatus } from '../../tools/atlas-bus-data/derive_isolated_runtime_status.mjs';
import { mockAccessRouting, mockMapTiles } from './browser-test-helpers.mjs';

const [siteArg, runtimeArg, appArg, rollbackArg, eligibilityArg, reportArg] = process.argv.slice(2);
if (![siteArg, runtimeArg, appArg, rollbackArg, eligibilityArg, reportArg].every(Boolean))
  throw new Error('Pass candidate, isolated runtime, exact application and rollback checkouts, eligibility and report paths.');
const [site, runtime, app, rollback, eligibility, report] =
  [siteArg, runtimeArg, appArg, rollbackArg, eligibilityArg, reportArg].map(item => path.resolve(item));
assert.equal(process.env.GITHUB_ACTIONS, 'true', 'This rehearsal runs only in the isolated qualification job.');
assert.ok(process.env.RUNNER_TEMP && process.env.GITHUB_RUN_ID, 'A hosted runner identity is required.');
assert.equal(runtime, path.resolve(process.env.RUNNER_TEMP, 'atlas-runtime-product-candidate'));
const appSha = process.env.SPRINT18_APPLICATION_COMMIT_SHA;
const rollbackSha = process.env.SPRINT18_ROLLBACK_COMMIT_SHA;
for (const [root, expected] of [[app, appSha], [rollback, rollbackSha]]) {
  assert.match(expected ?? '', /^[a-f0-9]{40}$/);
  assert.equal(execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), expected);
}
assert.notEqual(appSha, rollbackSha);
const sha = value => createHash('sha256').update(value).digest('hex');
const readJson = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const marker = await readJson(path.join(runtime, '.atlas-isolated-test-root'));
assert.equal(marker.schema, 'atlas-isolated-test-publication-root-v1');
const initialPointerBytes = await fs.readFile(path.join(runtime, 'active.json'));
const initialPointer = JSON.parse(initialPointerBytes);
assert.equal(initialPointer.qualificationMode, 'isolated-test');
assert.equal(initialPointer.publicationVersion, marker.publicationVersion);
const config = await readJson(path.join(runtime, initialPointer.configurationPath));
const origin = new URL(config.datasets.bus.baseUrl).origin;
assert.equal(new URL(origin).hostname, '127.0.0.1');
const version = config.publicationVersion;
const port = Number(new URL(origin).port);
const candidateData = path.join(site, 'atlas/data');
const sourceStatusPath = path.join(candidateData, 'status/manifest.json');
const sourceStatus = await readJson(sourceStatusPath);
const busManifest = await readJson(path.join(candidateData, 'bus/manifest.json'));
const date = busManifest.representativeDates.wednesday;
const appRelease = await readJson(path.join(app, 'atlas/config/atlas-release.json'));
const { assembleIsolatedTestAppArtifact, assertAppOnlyPreservesData } =
  await import(pathToFileURL(path.join(app, 'tools/atlas-release/release-identity.mjs')).href);
const { prepareRuntimeActivation, restoreRuntimeActivation } =
  await import(pathToFileURL(path.join(app, 'tools/atlas-data-publication/runtime-activation.mjs')).href);
const { startReviewServer } = await import(pathToFileURL(path.join(app, 'tools/atlas-review/review-server.mjs')).href);

// This directory is created exclusively for this rehearsal. Never overwrite an
// existing checkout, application artifact, publication or production pointer.
const scratch = path.join(path.dirname(runtime), 'atlas-national-lifecycle-' + String(process.env.GITHUB_RUN_ID));
await fs.mkdir(scratch);
const qualificationRoot = path.join(scratch, 'qualification');
await fs.mkdir(qualificationRoot);
await fs.writeFile(path.join(qualificationRoot, '.atlas-isolated-test-qualification-root.json'),
  JSON.stringify({ schema: 'atlas-isolated-test-qualification-root-v1', mode: 'isolated-test', publicationVersion: version }), { flag: 'wx' });
const snapshot = path.join(scratch, 'snapshot');
await fs.mkdir(path.join(snapshot, 'atlas/config'), { recursive: true });
await fs.mkdir(path.join(snapshot, 'atlas/data/status'), { recursive: true });
for (const ext of ['json', 'mjs'])
  await fs.copyFile(path.join(runtime, 'config', 'atlas-data-sources.' + ext), path.join(snapshot, 'atlas/config', 'atlas-data-sources.' + ext));
const statusPath = path.join(runtime, 'isolated-test-status.json');
const status = await readJson(statusPath);
await fs.copyFile(statusPath, path.join(snapshot, 'atlas/data/status/manifest.json'));
const nptgRelative = new URL(config.datasets.nptg.baseUrl).pathname.replace(new URL(config.datasets.bus.baseUrl).pathname.replace(/slot-[ab]\/$/, ''), '').replace(/^\//, '');
assert.match(nptgRelative, /^nptg\/slot-[ab]\/?$/);
const nptgPath = path.join(runtime, ...nptgRelative.split('/').filter(Boolean));
await fs.cp(nptgPath, path.join(snapshot, 'atlas/data/nptg'), { recursive: true });
const nptgManifest = await readJson(path.join(nptgPath, 'manifest.json'));
const tndsManifests = await Promise.all(config.datasets.tnds.activeRoots.map(root => readJson(path.join(runtime, 'tnds', root.id, 'manifest.json'))));
const assembly = {
  snapshotRoot: snapshot, qualificationRoot, attestation: status.isolatedTestQualification,
  version: appRelease.version, build: appRelease.build, dataSources: config, dataStatus: status,
  busManifest, tndsManifests, nptgManifest, ibusStatus: status.optionalSources?.tflIbus ?? { state: 'unavailable' }
};
const appA = path.join(qualificationRoot, 'app-a'), appB = path.join(qualificationRoot, 'app-b');
const identityA = await assembleIsolatedTestAppArtifact({ ...assembly, appRoot: rollback, outputRoot: appA, expectedApplicationSha: rollbackSha });
const identityB = await assembleIsolatedTestAppArtifact({ ...assembly, appRoot: app, outputRoot: appB, expectedApplicationSha: appSha });
assertAppOnlyPreservesData(identityA, identityB);
const codeA = await fs.readFile(path.join(appA, 'atlas/assets/js/app.mjs'));
const codeB = await fs.readFile(path.join(appB, 'atlas/assets/js/app.mjs'));
assert.notEqual(sha(codeA), sha(codeB), 'The application artifacts must differ in actual application code.');
assert.notEqual(identityA.artifactTreeSha256, identityB.artifactTreeSha256);

const browser = await chromium.launch({ headless: true });
const outcomes = [];
async function assess(rootDir, expectedApp, expectedVersion, phase) {
  const server = await startReviewServer({ rootDir, v2DataRoot: runtime, stateFile: path.join(scratch, phase + '-state.json'),
    preferredPort: port, maximumPort: port, tflIbusProfile: 'optional-preview', openBrowser: false });
  const page = await browser.newPage();
  try {
    const assessmentClock = new Date(Math.max(Date.parse(date + 'T12:00:00Z'), Date.parse(sourceStatus.candidateGeneratedAt) + 60000));
    assert.equal(assessmentClock.toISOString().slice(0, 10), date, 'Assessment clock must stay on the selected date.');
    await page.clock.install({ time: assessmentClock });
    await mockMapTiles(page);
    await mockAccessRouting(page);
    await page.route('https://nominatim.openstreetmap.org/**', route => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify([{ lat: '51.852700', lon: '-0.454343',
        display_name: 'Pipers Lane, Aley Green, Caddington, England', address: { amenity: 'Pipers Lane', town: 'Caddington' } }])
    }));
    const url = new URL(server.url);
    url.searchParams.set('qualification', 'isolated-test');
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.body.dataset.atlasIbusRuntimeProfile === 'intentionally-omitted-preview');
    const modules = page.locator('button[data-view="modules"]');
    if (await modules.isVisible()) await modules.click();
    await page.locator('.quick-start a[href="#bus"]').click();
    await page.locator('#address').fill('Pipers Lane, Aley Green, Caddington');
    await page.locator('#addressForm button[type="submit"]').click();
    const result = page.locator('#candidateList button').filter({ hasText: 'Use this result' });
    await result.waitFor({ state: 'visible', timeout: 15000 });
    await result.click();
    await page.locator('#confirmAssessmentPoint').click();
    await page.locator('#radius').fill('700');
    await page.locator('[data-workflow-step="3"]').click();
    await page.locator('[data-workflow-step="4"]').click();
    await page.locator('#findStops').click();
    await page.waitForFunction(() => ['complete', 'partial', 'unavailable'].includes(document.querySelector('#taskStatus')?.dataset.phase)
      || [...document.querySelectorAll('#assessmentScope button')].some(button => button.textContent.includes('Continue full assessment')), null, { timeout: 180000 });
    const more = page.locator('#assessmentScope button').filter({ hasText: 'Continue full assessment' });
    if (await more.count()) await more.click();
    await page.waitForFunction(() => ['complete', 'partial', 'unavailable'].includes(document.querySelector('#taskStatus')?.dataset.phase), null, { timeout: 180000 });
    const rows = await page.evaluate(() => ({
      stops: [...document.querySelectorAll('#evidenceRows tr[data-stop-id]')].map(row => row.dataset.stopId),
      routes: [...document.querySelectorAll('.bus-service-summary tbody tr:not(.service-note) td[data-label="Route"]')].map(cell => cell.textContent.trim()).sort(),
      publication: document.querySelector('#activeDataPublication')?.textContent
    }));
    assert.ok(rows.stops.length && rows.routes.includes('230') && rows.routes.includes('231'), phase + ': national assessment missing');
    const release = await page.evaluate(async () => (await fetch('/atlas/config/atlas-release-identity.json')).json());
    const pointerBytes = await fs.readFile(path.join(runtime, 'active.json'));
    const pointer = JSON.parse(pointerBytes);
    assert.equal(release.application.commitSha, expectedApp);
    assert.equal(pointer.publicationVersion, expectedVersion);
    assert.equal(release.data.publicationVersion, version, 'The application artifact retains its original data identity.');
    if (expectedApp === appSha) assert.equal(rows.publication, expectedVersion, phase + ': displayed active publication');
    const outcome = { phase, application: release.application.commitSha, artifactTreeSha256: release.artifactTreeSha256,
      publicationVersion: pointer.publicationVersion, pointerSha256: sha(pointerBytes), configurationSha256: pointer.configurationSha256,
      manifestIdentity: pointer.manifestIdentity, stops: rows.stops, routes: rows.routes };
    outcomes.push(outcome);
    return outcome;
  } finally {
    await page.close();
    await server.close();
    await server.closed;
  }
}

try {
  const a1 = await assess(appA, rollbackSha, version, 'application-a');
  const b1 = await assess(appB, appSha, version, 'application-b');
  const a2 = await assess(appA, rollbackSha, version, 'application-rollback');
  assert.equal(a1.pointerSha256, b1.pointerSha256);
  assert.equal(a1.pointerSha256, a2.pointerSha256);
  assert.deepEqual(a1.stops, b1.stops);
  assert.deepEqual(a1.routes, b1.routes);
  assert.deepEqual(a1.stops, a2.stops);

  const alternateVersion = version + '-alternate';
  // The production preparer replaces its repository contents. Prepare into a
  // separate empty root, then move only the new inactive slots into the
  // isolated runtime; the active pointer and bank remain untouched.
  const alternateRoot = path.join(scratch, 'alternate-publication');
  await fs.mkdir(alternateRoot);
  const banks = ['A', 'B'].map(id => ({ id, allocationMode: 'service-shard-balanced-v1',
    roots: Array.from({ length: 5 }, (_, i) => ({ id: id + (i + 1), repository: path.join(alternateRoot, 'tnds', id + (i + 1)),
      siteUrl: origin + '/__atlas-review/v2-data/tnds/' + id + (i + 1) + '/' })) }));
  const alternateConfig = path.join(scratch, 'alternate-atlas-data-sources.mjs');
  const prepared = await preparePublications({ candidateSite: site, busRepository: alternateRoot, tndsBanks: banks,
    activeBusSlot: config.datasets.bus.slot, activeTndsBank: 'A', candidateTndsBank: 'B', previousConfig: config,
    publicationVersion: alternateVersion, generatedAt: sourceStatus.candidateGeneratedAt,
    busSiteUrl: origin + '/__atlas-review/v2-data/', configOutput: alternateConfig });
  for (const relative of ['slot-b', 'nptg/slot-b', ...Array.from({ length: 5 }, (_, i) => 'tnds/B' + (i + 1))]) {
    const destination = path.join(runtime, relative);
    await assert.rejects(fs.access(destination), { code: 'ENOENT' });
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.rename(path.join(alternateRoot, relative), destination);
  }
  const alternateStatus = path.join(runtime, 'isolated-test-status-alternate.json');
  await deriveIsolatedRuntimeStatus({ sourceStatusPath, eligibilityEvidencePath: eligibility, publicationVersion: alternateVersion,
    applicationCommitSha: appSha, outputPath: alternateStatus });
  const plan = path.join(scratch, 'alternate-bank-plan.json');
  const runtimeBanks = banks.map(bank => ({ ...bank, roots: bank.roots.map(root => ({
    ...root, repository: path.join(runtime, 'tnds', root.id)
  })) }));
  await fs.writeFile(plan, JSON.stringify({ candidateBankId: 'B', banks: runtimeBanks }), { flag: 'wx' });
  await prepareRuntimeActivation({ configFile: alternateConfig.replace(/\.mjs$/, '.json'), statusFile: alternateStatus,
    busRepository: runtime, bankPlanFile: plan, qualificationMode: 'isolated-test' });
  const dataB = await assess(appB, appSha, alternateVersion, 'data-b');
  assert.notEqual(dataB.pointerSha256, a1.pointerSha256);
  assert.equal(prepared.config.datasets.tnds.activeBank, 'B');
  await restoreRuntimeActivation({ busRepository: runtime, publicationVersion: version, qualificationMode: 'isolated-test' });
  const dataA = await assess(appB, appSha, version, 'data-rollback');
  assert.equal(dataA.pointerSha256, sha(initialPointerBytes));
  assert.equal(dataA.artifactTreeSha256, dataB.artifactTreeSha256);
  assert.deepEqual(dataA.stops, dataB.stops);
  assert.deepEqual(dataA.routes, dataB.routes);
  await fs.mkdir(path.dirname(report), { recursive: true });
  await fs.writeFile(report, JSON.stringify({ schema: 'atlas-national-lifecycle-rehearsal-v1', state: 'passed',
    isolatedOnly: true, livePublicationAttempted: false, candidateStatusSha256: sha(await fs.readFile(sourceStatusPath)),
    productionEligibilityEvidenceSha256: sha(await fs.readFile(eligibility)),
    applicationArtifacts: [identityA, identityB], outcomes }, null, 2) + '\n');
  console.log('PASS genuine national app switch/rollback and independent data activation/rollback.');
} finally {
  await browser.close();
}
