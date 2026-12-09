import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { chromium } from 'playwright';
import { startReviewServer } from '../../tools/atlas-review/review-server.mjs';
import { mockAccessRouting, mockMapTiles } from './browser-test-helpers.mjs';

const [candidateDataArg, reportArg] = process.argv.slice(2);
if (!candidateDataArg) throw new Error('Usage: node tests/atlas/optional-ibus-review-candidate-browser.mjs <candidate-atlas-data-root> [report.json]');
const rootDir = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const candidateDataRoot = path.resolve(candidateDataArg);
const temporaryRoot = process.env.ATLAS_TEST_TEMP_ROOT ? path.resolve(process.env.ATLAS_TEST_TEMP_ROOT) : os.tmpdir();
const temporary = await mkdtemp(path.join(temporaryRoot, 'atlas-optional-candidate-browser-'));
const stateFile = path.join(temporary, 'review-state.json');
let review;
let browser;
let report;
function zipEntry(bytes, entryName) {
  for (let offset = 0; offset + 46 <= bytes.length;) {
    if (bytes.readUInt32LE(offset) !== 0x02014b50) { offset += 1; continue; }
    const method = bytes.readUInt16LE(offset + 10);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const name = bytes.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    if (name === entryName) {
      const localOffset = bytes.readUInt32LE(offset + 42);
      const localNameLength = bytes.readUInt16LE(localOffset + 26);
      const localExtraLength = bytes.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      const data = bytes.subarray(start, start + compressedSize);
      if (method === 0) return data.toString('utf8');
      if (method === 8) return inflateRawSync(data).toString('utf8');
      throw new Error(`Unsupported Word ZIP compression method ${method}.`);
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`Generated Word export did not contain ${entryName}.`);
}
function wordCellText(cell) {
  return [...cell.matchAll(/<w:t(?:\s[^>]*)?>(.*?)<\/w:t>/gs)].map(([, value]) => value
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))).join(' ');
}
function wordRouteNumbers(documentXml) {
  const tables = [...documentXml.matchAll(/<w:tbl(?:\s[^>]*)?>([\s\S]*?)<\/w:tbl>/g)].map(([, table]) =>
    [...table.matchAll(/<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/g)].map(([, row]) =>
      [...row.matchAll(/<w:tc(?:\s[^>]*)?>([\s\S]*?)<\/w:tc>/g)].map(([, cell]) => wordCellText(cell))));
  const table = tables.find(rows => rows[0]?.includes('Direction / main service pattern') && rows[0]?.includes('Typical frequency'));
  assert.ok(table, 'Word export must include its planner-facing service summary table.');
  const routeColumn = table[0].indexOf('Route');
  return [...new Set(table.slice(1).map(row => row[routeColumn]?.trim()).filter(value => /^[A-Z]*\d+[A-Z]*$/i.test(value ?? '')))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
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
  assert.ok(['atlas-prepared-bus-data-v1', 'atlas-prepared-bus-data-v2'].includes(busManifest.schema));
  assert.ok(['atlas-prepared-bus-tnds-v1', 'atlas-prepared-bus-tnds-v2'].includes(tndsManifest.schema));
  const candidateAssessmentDate = process.env.ATLAS_OPTIONAL_CANDIDATE_ASSESSMENT_DATE || busManifest.representativeDates?.wednesday;
  assert.match(String(candidateAssessmentDate), /^\d{4}-\d{2}-\d{2}$/, 'Candidate assessment must use a source-derived representative date.');
  if (busManifest.representativeDates) assert.ok(Object.values(busManifest.representativeDates).includes(candidateAssessmentDate), 'Candidate assessment date is absent from Bus source representative dates.');

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.clock.install({ time: new Date(`${candidateAssessmentDate}T12:00:00Z`) });
  const pageErrors = [];
  const ibusRequests = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => { if (/tfl-ibus\/manifest\.json/i.test(request.url())) ibusRequests.push(request.url()); });
  await mockMapTiles(page);
  await mockAccessRouting(page);
  await page.route('https://nominatim.openstreetmap.org/**', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify([{ lat: '51.6858', lon: '-0.0330', display_name: 'Waltham Cross Bus Station, Hertfordshire, England', address: { amenity: 'Waltham Cross Bus Station', town: 'Waltham Cross', county: 'Hertfordshire' } }])
  }));
  if (process.env.ATLAS_OPTIONAL_BROWSER_OFFLINE_TFL_FIXTURE === '1') {
    await page.route('https://api.tfl.gov.uk/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  }
  await page.goto(review.url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.dataset.atlasIbusRuntimeProfile === 'intentionally-omitted-preview', null, { timeout: 15000 });
  assert.equal(await page.title(), 'ATLAS — Transport and Location Assessment');
  const modulesView = page.locator('button[data-view="modules"]');
  if (await modulesView.isVisible()) await modulesView.click();
  await page.locator('.quick-start a[href="#bus"]').click();
  await page.locator('#address').waitFor({ state: 'visible' });
  await page.locator('#address').fill('Waltham Cross Bus Station, Hertfordshire');
  await page.locator('#addressForm button[type="submit"]').click();
  await page.locator('#candidateList button').filter({ hasText: 'Use this result' }).waitFor({ state: 'visible', timeout: 15000 });
  await page.locator('#candidateList button').filter({ hasText: 'Use this result' }).click();
  const selectedSite = await page.locator('#siteStageSummary').innerText();
  await page.locator('#confirmAssessmentPoint').click();
  await page.locator('#radius').fill('700');
  await page.locator('[data-workflow-step="3"]').click();
  assert.equal(await page.locator('#radius').inputValue(), '700', 'Assessment radius is reached only after normal site selection and confirmation.');
  await page.locator('[data-workflow-step="4"]').click();
  assert.equal(await page.locator('#findStops').isEnabled(), true, 'Normal workflow must enable assessment only after confirmation.');
  await page.locator('#findStops').click();
  await page.waitForFunction(() => {
    const phase = document.querySelector('#taskStatus')?.dataset.phase;
    const staged = [...document.querySelectorAll('#assessmentScope button')].some(button => button.textContent.includes('Continue full assessment'));
    return ['complete', 'partial', 'unavailable'].includes(phase) || staged;
  }, undefined, { timeout: 180000 });
  const continueStaged = page.locator('#assessmentScope button').filter({ hasText: 'Continue full assessment' });
  if (await continueStaged.count()) await continueStaged.click();
  await page.waitForFunction(() => ['complete', 'partial', 'unavailable'].includes(document.querySelector('#taskStatus')?.dataset.phase), undefined, { timeout: 180000 });
  const assessmentPhase = await page.locator('#taskStatus').getAttribute('data-phase');
  const assessedStops = await page.locator('#evidenceRows tr[data-stop-id]').evaluateAll(rows => rows.map(row => ({ id: row.dataset.stopId, name: row.querySelector('[data-label="Stop name"]')?.innerText.trim() || '' })));
  assert.ok(assessedStops.length > 0, 'The mounted prepared dataset must produce actual assessed stop rows.');
  await page.locator('[data-workflow-step="5"]').click();
  await page.locator('#sourceChecksDetails').waitFor({ state: 'visible' });
  await page.locator('#sourceChecksDetails > summary').click();
  const sourcesAndChecks = (await page.locator('#sourceChecksDetails').innerText()).trim();
  const missingOperatorQualificationVisible = /TfL iBus operator enrichment was intentionally omitted[\s\S]*?operator attribution may remain unresolved/i.test(sourcesAndChecks);
  if (process.env.ATLAS_OPTIONAL_BROWSER_OFFLINE_TFL_FIXTURE !== '1') {
    assert.equal(missingOperatorQualificationVisible, true, 'Live TfL timetable evidence without iBus must show its unresolved-operator qualification in Sources & Checks.');
  }
  const renderedRows = await page.locator('.bus-service-summary tbody tr:not(.service-note)').evaluateAll(rows => rows.map(row => Object.fromEntries([...row.querySelectorAll('td[data-label]')].map(cell => [cell.dataset.label, cell.innerText.replace(/\s+/g, ' ').trim()]))));
  assert.ok(renderedRows.length > 0, 'Rendered Browser service summary must contain assessed timetable rows.');
  const browserRoutes = [...new Set(renderedRows.map(row => row.Route?.trim()).filter(value => /^[A-Z]*\d+[A-Z]*$/i.test(value ?? '')))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  await page.locator('#goToExportBottom').click();
  const acknowledgement = page.locator('#plannerReviewAcknowledgement');
  let acknowledged = false;
  if (await acknowledgement.isVisible()) { await acknowledgement.check(); acknowledged = true; }
  const downloadDir = path.join(temporary, 'downloads');
  await mkdir(downloadDir, { recursive: true });
  const wordPromise = page.waitForEvent('download', { timeout: 30000 });
  await page.locator('#exportBusWord').click();
  const wordDownload = await wordPromise;
  const wordPath = path.join(downloadDir, wordDownload.suggestedFilename());
  await wordDownload.saveAs(wordPath);
  const wordBytes = await readFile(wordPath);
  assert.ok(wordBytes.subarray(0, 2).equals(Buffer.from('PK')), 'Word export must be a DOCX archive.');
  assert.ok(wordBytes.includes(Buffer.from('word/media/assessment-map.png')), 'Word export must preserve the default-on assessment map.');
  const wordRoutes = wordRouteNumbers(zipEntry(wordBytes, 'word/document.xml'));
  assert.deepEqual(wordRoutes, browserRoutes, 'Candidate Browser and Word service route rows must be in parity.');
  const mapPromise = page.waitForEvent('download', { timeout: 30000 });
  await page.locator('#exportAssessmentMap').click();
  const mapDownload = await mapPromise;
  const mapPath = path.join(downloadDir, mapDownload.suggestedFilename());
  await mapDownload.saveAs(mapPath);
  const mapBytes = await readFile(mapPath);
  assert.equal(mapBytes.subarray(0, 8).toString('ascii'), '%PDF-1.4', 'Standalone assessment map must be a PDF.');
  const interactionScreenshot = reportArg ? path.join(path.dirname(path.resolve(reportArg)), 'optional-candidate-browser-interaction.png') : null;
  if (interactionScreenshot) {
    await mkdir(path.dirname(interactionScreenshot), { recursive: true });
    await page.screenshot({ path: interactionScreenshot, fullPage: true });
  }
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(ibusRequests, []);
  report = {
    outcome: 'PASS', profile: identity.tflIbusProfile, sourceState: identity.tflIbusSourceState,
    busSchema: busManifest.schema, tndsSchema: tndsManifest.schema,
    browser: {
      title: await page.title(), selectedSite, siteConfirmedThroughUi: true, assessmentSettingsReachedThroughUi: true,
      assessmentDate: candidateAssessmentDate, assessmentPhase, assessedStops, sourcesAndChecksVisible: sourcesAndChecks.length > 0,
      missingOperatorQualificationVisible,
      sourcesAndChecks, renderedRows, browserRoutes, acknowledgementRequiredAndCompleted: acknowledged,
      wordExport: { filename: wordDownload.suggestedFilename(), validDocxArchive: true, includesAssessmentMap: true, wordRoutes },
      standaloneMap: { filename: mapDownload.suggestedFilename(), validPdf: true }, interactionScreenshot,
      pageErrors, ibusRequests
    }
  };
} finally {
  await browser?.close();
  await review?.close?.();
  if (review) await review.closed;
  await rm(temporary, { recursive: true, force: true });
}
if (reportArg) await writeFile(path.resolve(reportArg), `${JSON.stringify(report, null, 2)}\n`);
console.log(`PASS real optional-iBus candidate UI interaction, assessment, Sources & Checks, Word and map export; iBus omitted: ${JSON.stringify(report)}`);
