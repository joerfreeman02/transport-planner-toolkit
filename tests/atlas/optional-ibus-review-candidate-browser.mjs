import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startReviewServer } from '../../tools/atlas-review/review-server.mjs';

const [candidateDataArg, reportArg] = process.argv.slice(2);
if (!candidateDataArg) throw new Error('Usage: node tests/atlas/optional-ibus-review-candidate-browser.mjs <candidate-atlas-data-root> [report.json]');
const rootDir = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const candidateDataRoot = path.resolve(candidateDataArg);
const temporary = await mkdtemp(path.join(os.tmpdir(), 'atlas-optional-candidate-browser-'));
const stateFile = path.join(temporary, 'review-state.json');
let review;
let browser;
let report;
try {
  review = await startReviewServer({ rootDir, v2DataRoot: candidateDataRoot, tflIbusProfile: 'optional-preview', stateFile, preferredPort: 0, maximumPort: 0, openBrowser: false });
  const identity = await (await fetch(new URL('/__atlas-review/identity', review.url))).json();
  assert.equal(identity.tflIbusProfile, 'optional-preview');
  assert.equal(identity.tflIbusSourceState, 'intentionally-omitted-from-preview-runtime');
  const mountedBus = await fetch(new URL('/__atlas-review/v2-data/bus/manifest.json', review.url));
  const mountedTnds = await fetch(new URL('/__atlas-review/v2-data/bus-tnds/manifest.json', review.url));
  assert.equal(mountedBus.status, 200, 'candidate Bus manifest is mounted into the actual review server');
  assert.equal(mountedTnds.status, 200, 'candidate TNDS manifest is mounted into the actual review server');
  const busManifest = await mountedBus.json();
  const tndsManifest = await mountedTnds.json();
  assert.equal(busManifest.schema, 'atlas-prepared-bus-data-v2');
  assert.ok(['atlas-prepared-bus-tnds-v1', 'atlas-prepared-bus-tnds-v2'].includes(tndsManifest.schema));

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const pageErrors = [];
  const ibusRequests = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => { if (/tfl-ibus\/manifest\.json/i.test(request.url())) ibusRequests.push(request.url()); });
  await page.goto(review.url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.dataset.atlasIbusRuntimeProfile === 'intentionally-omitted-preview', null, { timeout: 15000 });
  assert.equal(await page.title(), 'ATLAS — Transport and Location Assessment');
  await page.evaluate(() => { window.location.hash = 'bus'; });
  await page.waitForSelector('#addressForm');
  await page.waitForSelector('#siteMap');
  await page.waitForSelector('#radius');
  await page.waitForSelector('#findStops');
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(ibusRequests, []);
  report = {
    outcome: 'PASS', profile: identity.tflIbusProfile, sourceState: identity.tflIbusSourceState,
    busSchema: busManifest.schema, tndsSchema: tndsManifest.schema,
    browser: { title: await page.title(), busFormAccessible: true, mapElementAccessible: true, fullAssessmentControlPresent: true, pageErrors, ibusRequests }
  };
} finally {
  await browser?.close();
  await review?.close?.();
  if (review) await review.closed;
  await rm(temporary, { recursive: true, force: true });
}
if (reportArg) await (await import('node:fs/promises')).writeFile(path.resolve(reportArg), `${JSON.stringify(report, null, 2)}\n`);
console.log(`PASS real candidate Browser shell and mounted Bus/TNDS manifests; iBus omitted: ${JSON.stringify(report)}`);
