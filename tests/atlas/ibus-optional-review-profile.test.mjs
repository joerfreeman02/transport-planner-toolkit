import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startReviewServer } from '../../tools/atlas-review/review-server.mjs';

const rootDir = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const temporary = await mkdtemp(path.join(os.tmpdir(), 'atlas-ibus-optional-preview-'));
const dataRoot = path.join(temporary, 'atlas-data');
const stateFile = path.join(temporary, 'review-state.json');
let review;
let browser;
try {
  for (const dataset of ['bus', 'bus-tnds']) {
    await mkdir(path.join(dataRoot, dataset), { recursive: true });
    await writeFile(path.join(dataRoot, dataset, 'manifest.json'), JSON.stringify({ dataset, experimental: true }));
  }
  review = await startReviewServer({ rootDir, preferredPort: 0, maximumPort: 0, stateFile, v2DataRoot: dataRoot, tflIbusProfile: 'optional-preview', openBrowser: false });
  assert.match(review.url, /\?review=v2&ibus-preview=optional#modules$/);
  const identity = await (await fetch(new URL('/__atlas-review/identity', review.url))).json();
  assert.equal(identity.tflIbusProfile, 'optional-preview');
  assert.equal(identity.tflIbusSourceState, 'intentionally-omitted-from-preview-runtime');
  assert.equal(identity.preparedSources.tflIbus.runtimeState, 'intentionally-omitted-from-preview-runtime');
  assert.equal(identity.preparedSources.tflIbus.storedSourceState, 'manifest-not-present');
  const html = await (await fetch(review.url)).text();
  assert.match(html, /data-atlas-ibus-profile="optional-preview"/);
  assert.equal((await (await fetch(new URL('/__atlas-review/status', review.url))).json()).tflIbusProfile, 'optional-preview');
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const pageErrors = [];
  const ibusRequests = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => { if (/tfl-ibus\/manifest\.json/i.test(request.url())) ibusRequests.push(request.url()); });
  await page.goto(review.url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.dataset.atlasIbusRuntimeProfile === 'intentionally-omitted-preview', null, { timeout: 10000 });
  assert.equal(await page.title(), 'ATLAS — Transport and Location Assessment');
  assert.equal(await page.locator('body').getAttribute('data-atlas-ibus-runtime-profile'), 'intentionally-omitted-preview', pageErrors.join(' | '));
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(ibusRequests, [], 'the optional runtime must not load iBus');
  await browser.close();
  browser = null;
  await assert.rejects(startReviewServer({ rootDir, preferredPort: 0, maximumPort: 0, stateFile, tflIbusProfile: 'optional-preview', openBrowser: false }), /mounted non-production V2 review candidate/);
  console.log('PASS optional-iBus real headless application profile, no-iBus load, loopback V2 mount and non-production-only guard.');
} finally {
  await browser?.close();
  await review?.close?.();
  if (review) await review.closed;
  await rm(temporary, { recursive: true, force: true });
}
