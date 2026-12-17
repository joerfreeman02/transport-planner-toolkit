import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { preparePublications } from '../../tools/atlas-data-publication/publication.mjs';
import { deriveIsolatedRuntimeStatus } from '../../tools/atlas-bus-data/derive_isolated_runtime_status.mjs';
const appRoot = process.env.ATLAS_SPRINT18_APPLICATION_ROOT
  ? path.resolve(process.env.ATLAS_SPRINT18_APPLICATION_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../');
const [{ startReviewServer }, { qualifyCandidateAssessmentDate }, { mockAccessRouting, mockMapTiles }] = await Promise.all([
  import(pathToFileURL(path.join(appRoot, 'tools/atlas-review/review-server.mjs')).href),
  import(pathToFileURL(path.join(appRoot, 'tools/atlas-bus-data/assessment-date-qualification.mjs')).href),
  import(pathToFileURL(path.join(appRoot, 'tests/atlas/browser-test-helpers.mjs')).href)
]);

const [candidateSiteArg, runtimeDataArg, productionEligibilityArg, reportArg] = process.argv.slice(2);
if (!candidateSiteArg || !runtimeDataArg || !productionEligibilityArg) throw new Error('Usage: node tests/atlas/sprint18-runtime-product-browser.mjs <prepared-candidate-site> <isolated-runtime-data-root> <production-eligibility-evidence.json> [report.json]');
const rootDir = appRoot;
const candidateSiteRoot = path.resolve(candidateSiteArg);
const candidateDataRoot = path.resolve(runtimeDataArg);
const sourceCandidateDataRoot = path.join(candidateSiteRoot, 'atlas', 'data');
const reviewPort = Number(process.env.ATLAS_RUNTIME_REVIEW_PORT ?? '18770');
if (!Number.isInteger(reviewPort) || reviewPort < 1024 || reviewPort > 65535) throw new Error('ATLAS_RUNTIME_REVIEW_PORT must be a valid non-privileged local port.');
const runtimeVersion = `qualification-${process.env.GITHUB_RUN_ID || Date.now()}-${process.env.GITHUB_RUN_ATTEMPT || '1'}`;
const temporaryRoot = process.env.ATLAS_TEST_TEMP_ROOT ? path.resolve(process.env.ATLAS_TEST_TEMP_ROOT) : os.tmpdir();
const browserScenario = ({
  waltham: { id: 'waltham-cross', address: 'Waltham Cross Bus Station, Hertfordshire', latitude: 51.6857829, longitude: -0.0330001, radius: 700, requireTfLOperatorEvidence: true, requiredRoutes: [] },
  pipers: { id: 'pipers-lane', address: 'Pipers Lane, Aley Green, Caddington', latitude: 51.852700, longitude: -0.454343, radius: 700, requireTfLOperatorEvidence: false, requiredRoutes: ['230', '231'] },
  chingford: { id: 'normanshire-drive-chingford', address: 'Normanshire Drive, Chingford', latitude: 51.616596, longitude: -0.0117893, radius: 250, requireTfLOperatorEvidence: false, requiredRoutes: ['657'] },
})[process.env.ATLAS_OPTIONAL_BROWSER_SCENARIO || 'waltham'];
if (!browserScenario) throw new Error(`Unknown optional-iBus Browser scenario: ${process.env.ATLAS_OPTIONAL_BROWSER_SCENARIO}`);
const temporary = await mkdtemp(path.join(temporaryRoot, 'atlas-optional-candidate-browser-'));
const stateFile = path.join(temporary, 'review-state.json');
let review;
let browser;
let page;
let report;
let diagnosticContext = {};
let selectedSite = null;
let assessmentPhase = null;
let assessedStops = [];
let sourcesAndChecks = '';
let renderedRows = [];
const qualificationFailures = [];
const tflResponseReads = [];
const responseBodyLimitBytes = 2 * 1024 * 1024;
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
function wordServiceRows(documentXml) {
  const tables = [...documentXml.matchAll(/<w:tbl(?:\s[^>]*)?>([\s\S]*?)<\/w:tbl>/g)].map(([, table]) =>
    [...table.matchAll(/<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/g)].map(([, row]) =>
      [...row.matchAll(/<w:tc(?:\s[^>]*)?>([\s\S]*?)<\/w:tc>/g)].map(([, cell]) => wordCellText(cell))));
  const table = tables.find(rows => rows[0]?.includes('Direction / main service pattern') && rows[0]?.includes('Typical frequency'));
  assert.ok(table, 'Word export must include its planner-facing service summary table.');
  const headers = table[0];
  return table.slice(1).map(row => Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ''])))
    .filter(row => /^[A-Z]*\d+[A-Z]*$/i.test(String(row.Route ?? '').trim()));
}
function normalizedServiceText(value) { return String(value ?? '').replace(/;/g, '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('en-GB'); }
try {
  const sourceStatusPath = path.join(sourceCandidateDataRoot, 'status', 'manifest.json');
  const sourceBusManifest = JSON.parse(await readFile(path.join(sourceCandidateDataRoot, 'bus', 'manifest.json'), 'utf8'));
  const sourceStatus = JSON.parse(await readFile(sourceStatusPath, 'utf8'));
  const generatedAt = sourceStatus.candidateGeneratedAt;
  const baseUrl = `http://127.0.0.1:${reviewPort}/__atlas-review/v2-data/`;
  const bankDefinitions = ['A', 'B'].map(bankId => ({
    id: bankId,
    allocationMode: 'service-shard-balanced-v1',
    roots: Array.from({ length: 5 }, (_, index) => {
      const id = `${bankId}${index + 1}`;
      return { id, repository: path.join(candidateDataRoot, 'tnds', id), siteUrl: `${baseUrl}tnds/${id}/` };
    })
  }));
  await mkdir(candidateDataRoot, { recursive: true });
  const prepared = await preparePublications({
    candidateSite: candidateSiteRoot, busRepository: candidateDataRoot, tndsBanks: bankDefinitions,
    candidateTndsBank: 'A', publicationVersion: runtimeVersion, generatedAt,
    busSiteUrl: baseUrl, configOutput: path.join(candidateDataRoot, 'config', 'atlas-data-sources.mjs')
  });
  await mkdir(path.join(candidateDataRoot, 'bus'), { recursive: true });
  await mkdir(path.join(candidateDataRoot, 'bus-tnds'), { recursive: true });
  await copyFile(path.join(sourceCandidateDataRoot, 'bus', 'manifest.json'), path.join(candidateDataRoot, 'bus', 'manifest.json'));
  await copyFile(path.join(sourceCandidateDataRoot, 'bus-tnds', 'manifest.json'), path.join(candidateDataRoot, 'bus-tnds', 'manifest.json'));
  await writeFile(path.join(candidateDataRoot, '.atlas-isolated-test-root'), `${JSON.stringify({ schema: 'atlas-isolated-test-publication-root-v1', mode: 'isolated-test', publicationVersion: runtimeVersion })}\n`, { flag: 'wx' });
  const isolatedStatusPath = path.join(candidateDataRoot, 'isolated-test-status.json');
  const qualificationRoot = path.join(path.dirname(path.resolve(reportArg ?? path.join(temporary, 'sprint18-runtime-report.json'))), 'runtime-qualification', runtimeVersion);
  await mkdir(qualificationRoot, { recursive: true });
  await writeFile(path.join(qualificationRoot, '.atlas-isolated-test-qualification-root.json'), `${JSON.stringify({ schema: 'atlas-isolated-test-qualification-root-v1', mode: 'isolated-test', publicationVersion: runtimeVersion })}\n`, { flag: 'wx' });
  const statusDerivation = await deriveIsolatedRuntimeStatus({
    sourceStatusPath, eligibilityEvidencePath: path.resolve(productionEligibilityArg), publicationVersion: runtimeVersion,
    applicationCommitSha: process.env.SPRINT18_APPLICATION_COMMIT_SHA || '19587ab65b59ec80a3d6026901b7f04cf8281558', outputPath: isolatedStatusPath
  });
  const planPath = path.join(candidateDataRoot, 'tnds-bank-plan.json');
  await writeFile(planPath, `${JSON.stringify({ candidateBankId: 'A', banks: bankDefinitions }, null, 2)}\n`, { flag: 'wx' });
  const { prepareRuntimeActivation } = await import(pathToFileURL(path.join(appRoot, 'tools/atlas-data-publication/runtime-activation.mjs')).href);
  const activation = await prepareRuntimeActivation({
    configFile: path.join(candidateDataRoot, 'config', 'atlas-data-sources.json'), statusFile: isolatedStatusPath,
    busRepository: candidateDataRoot, bankPlanFile: planPath, qualificationMode: 'isolated-test'
  });
  review = await startReviewServer({ rootDir, v2DataRoot: candidateDataRoot, tflIbusProfile: 'optional-preview', stateFile, preferredPort: reviewPort, maximumPort: reviewPort, openBrowser: false });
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
  const candidateDateQualification = qualifyCandidateAssessmentDate(candidateAssessmentDate, busManifest, tndsManifest);
  assert.equal(candidateDateQualification.withinPreparedSnapshotWindow, true, 'Candidate assessment date must be inside the prepared Bus freshness window.');

  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  const assessmentClock = new Date(Math.max(Date.parse(`${candidateAssessmentDate}T12:00:00Z`), Date.parse(sourceStatus.candidateGeneratedAt) + 60000));
  assert.equal(assessmentClock.toISOString().slice(0, 10), candidateAssessmentDate, 'Assessment clock must remain on the selected source-valid date.');
  await page.clock.install({ time: assessmentClock });
  const pageErrors = [];
  const ibusRequests = [];
  const tflResponses = [];
  const tflResponseEvidenceDir = reportArg ? path.join(path.dirname(path.resolve(reportArg)), 'tfl-responses') : null;
  if (tflResponseEvidenceDir) await mkdir(tflResponseEvidenceDir, { recursive: true });
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => { if (/tfl-ibus\/manifest\.json/i.test(request.url())) ibusRequests.push(request.url()); });
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.hostname !== 'api.tfl.gov.uk') return;
    const request = response.request();
    const headers = response.headers();
    const safeQueryKeys = new Set(['categories', 'date', 'direction', 'lat', 'lon', 'mode', 'modes', 'naptanId', 'radius', 'returnLines', 'stopPointId', 'stopTypes', 'time', 'timeIs', 'towards', 'useStopPointId']);
    const entry = {
      endpoint: url.pathname,
      safeQuery: [...url.searchParams.entries()].filter(([key]) => safeQueryKeys.has(key)).map(([key, value]) => [key, value]),
      method: request.method(), status: response.status(),
      responseHeaders: Object.fromEntries(['content-type', 'date', 'etag', 'last-modified', 'cache-control'].filter(key => headers[key]).map(key => [key, headers[key]])),
      effectiveAssessmentDate: candidateAssessmentDate, bodySha256: null, bodyBytes: null, bodyFile: null, bodyCapture: 'pending',
      recordCount: null, routeNumbers: [], operators: [], timetableEvidence: null,
    };
    tflResponses.push(entry);
    tflResponseReads.push((async () => {
      try {
        const contentLength = Number(headers['content-length'] ?? 0);
        if (contentLength > responseBodyLimitBytes) {
          entry.bodyCapture = 'omitted-response-exceeds-2MiB-limit';
          return;
        }
        const bytes = await response.body();
        entry.bodyBytes = bytes.length;
        entry.bodySha256 = createHash('sha256').update(bytes).digest('hex');
        if (bytes.length > responseBodyLimitBytes) {
          entry.bodyCapture = 'omitted-response-exceeds-2MiB-limit';
          return;
        }
        const bodyText = bytes.toString('utf8');
        let body;
        try { body = JSON.parse(bodyText); } catch { body = null; }
        const records = Array.isArray(body) ? body : [];
        const timetableRoutes = Array.isArray(body?.timetable?.routes) ? body.timetable.routes : Array.isArray(body?.routes) ? body.routes : [];
        const stopPoints = Array.isArray(body?.stopPoints) ? body.stopPoints : [];
        entry.recordCount = records.length || timetableRoutes.length || stopPoints.length;
        entry.routeNumbers = [...new Set([...records, ...timetableRoutes].map(row => String(row.lineName ?? row.lineId ?? row.route ?? '')).filter(Boolean))].slice(0, 30);
        entry.operators = [...new Set([...records, ...timetableRoutes].map(row => String(row.operatorName ?? row.operator ?? '')).filter(Boolean))].slice(0, 30);
        if (/timetable/i.test(url.pathname)) {
          const patterns = timetableRoutes.flatMap(route => Array.isArray(route?.stationIntervals) ? route.stationIntervals : []);
          const schedules = timetableRoutes.flatMap(route => Array.isArray(route?.schedules) ? route.schedules : []);
          const scheduledJourneys = schedules.reduce((count, schedule) => count
            + (Array.isArray(schedule?.knownJourneys) ? schedule.knownJourneys.length : 0)
            + Number(Boolean(schedule?.firstJourney)) + Number(Boolean(schedule?.lastJourney)), 0);
          const operatingPeriods = schedules.reduce((count, schedule) => count + (Array.isArray(schedule?.periods) ? schedule.periods.length : 0), 0);
          entry.timetableEvidence = { routeCount: timetableRoutes.length, patternCount: patterns.length, scheduleCount: schedules.length, scheduledJourneyCount: scheduledJourneys, operatingPeriodCount: operatingPeriods };
        }
        if (tflResponseEvidenceDir) {
          const bodyFile = `response-${String(tflResponses.indexOf(entry) + 1).padStart(3, '0')}.json`;
          await writeFile(path.join(tflResponseEvidenceDir, bodyFile), bytes);
          entry.bodyFile = path.join('tfl-responses', bodyFile).replaceAll('\\', '/');
          entry.bodyCapture = 'complete';
          await writeFile(`${path.resolve(reportArg)}.tfl-responses.partial.json`, `${JSON.stringify({ scenario: browserScenario.id, assessmentDate: candidateAssessmentDate, responses: tflResponses }, null, 2)}\n`);
        } else entry.bodyCapture = 'captured-in-memory';
      } catch (error) { entry.bodyReadError = error.message; }
      finally {
        if (tflResponseEvidenceDir) {
          await writeFile(`${path.resolve(reportArg)}.tfl-responses.partial.json`, `${JSON.stringify({ scenario: browserScenario.id, assessmentDate: candidateAssessmentDate, responses: tflResponses }, null, 2)}\n`);
        }
      }
    })());
  });
  diagnosticContext = { identity, candidateAssessmentDate, scenario: browserScenario, tflResponses, pageErrors, ibusRequests };
  await mockMapTiles(page);
  await mockAccessRouting(page);
  await page.route('https://nominatim.openstreetmap.org/**', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify([{ lat: String(browserScenario.latitude), lon: String(browserScenario.longitude), display_name: `${browserScenario.address}, England`, address: { amenity: browserScenario.address, town: browserScenario.id, county: 'Hertfordshire' } }])
  }));
  if (process.env.ATLAS_OPTIONAL_BROWSER_OFFLINE_TFL_FIXTURE === '1') {
    await page.route('https://api.tfl.gov.uk/**', route => {
      const isStopPointLookup = new URL(route.request().url()).pathname === '/StopPoint';
      const stopPoints = browserScenario.id === 'normanshire-drive-chingford' && isStopPointLookup
        ? [{ id: '490008982E', naptanId: '490008982E', commonName: 'Normanshire Drive', lat: browserScenario.latitude, lon: browserScenario.longitude, stopType: 'NaptanOnstreetBusCoachStop', lines: [{ id: '657', name: '657' }] }]
        : [];
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(isStopPointLookup ? { stopPoints } : []) });
    });
  }
  const reviewUrl = new URL(review.url);
  reviewUrl.searchParams.set('qualification', 'isolated-test');
  await page.goto(reviewUrl.href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.dataset.atlasIbusRuntimeProfile === 'intentionally-omitted-preview', null, { timeout: 15000 });
  assert.equal(await page.title(), 'ATLAS — Transport and Location Assessment');
  const modulesView = page.locator('button[data-view="modules"]');
  if (await modulesView.isVisible()) await modulesView.click();
  await page.locator('.quick-start a[href="#bus"]').click();
  await page.locator('#address').waitFor({ state: 'visible' });
  await page.locator('#address').fill(browserScenario.address);
  await page.locator('#addressForm button[type="submit"]').click();
  await page.locator('#candidateList button').filter({ hasText: 'Use this result' }).waitFor({ state: 'visible', timeout: 15000 });
  await page.locator('#candidateList button').filter({ hasText: 'Use this result' }).click();
  selectedSite = await page.locator('#siteStageSummary').innerText();
  await page.locator('#confirmAssessmentPoint').click();
  await page.locator('#radius').fill(String(browserScenario.radius));
  await page.locator('[data-workflow-step="3"]').click();
  assert.equal(await page.locator('#radius').inputValue(), String(browserScenario.radius), 'Assessment radius is reached only after normal site selection and confirmation.');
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
  assessmentPhase = await page.locator('#taskStatus').getAttribute('data-phase');
  assessedStops = await page.locator('#evidenceRows tr[data-stop-id]').evaluateAll(rows => rows.map(row => ({ id: row.dataset.stopId, name: row.querySelector('[data-label="Stop name"]')?.innerText.trim() || '' })));
  assert.ok(assessedStops.length > 0, 'The mounted prepared dataset must produce actual assessed stop rows.');
  await page.locator('[data-workflow-step="5"]').click();
  await page.locator('#sourceChecksDetails').waitFor({ state: 'visible' });
  await page.locator('#sourceChecksDetails > summary').click();
  sourcesAndChecks = (await page.locator('#sourceChecksDetails').innerText()).trim();
  await page.locator('#dataStatusDetails > summary').click();
  const optionalIbusInformation = (await page.locator('#optionalIbusInformation').innerText()).trim();
  const missingOperatorInformationVisible = /Supplementary TfL iBus operator information is unavailable\. Operator names are provided where confirmed by available sources\./.test(optionalIbusInformation);
  const optionalIbusCreatedReviewItem = /(?:review topic|assessment-wide)[^\n]*iBus|iBus[^\n]*(?:needs checking|review)/i.test(sourcesAndChecks);
  await Promise.all(tflResponseReads);
  const tflTimetableResponses = tflResponses.filter(item => /arrivals|timetable/i.test(item.endpoint));
  const tflTimetableEvidenceObserved = tflTimetableResponses.some(item => item.status >= 200 && item.status < 300
    && (item.timetableEvidence?.patternCount ?? 0) > 0
    && ((item.timetableEvidence?.scheduledJourneyCount ?? 0) > 0 || (item.timetableEvidence?.operatingPeriodCount ?? 0) > 0));
  const tflHttpFailureObserved = tflTimetableResponses.some(item => item.status >= 400);
  const tflEmptyTimetableResponseObserved = tflTimetableResponses.some(item => item.status >= 200 && item.status < 300 && item.recordCount === 0);
  renderedRows = await page.locator('.bus-service-summary tbody tr:not(.service-note)').evaluateAll(rows => rows.map(row => Object.fromEntries([...row.querySelectorAll('td[data-label]')].map(cell => [cell.dataset.label, cell.innerText.replace(/\s+/g, ' ').trim()]))));
  const browserRoutes = [...new Set(renderedRows.map(row => row.Route?.trim()).filter(value => /^[A-Z]*\d+[A-Z]*$/i.test(value ?? '')))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (const route of browserScenario.requiredRoutes) if (!browserRoutes.includes(route)) qualificationFailures.push(`Required source-derived route ${route} was absent from the rendered ${browserScenario.id} assessment.`);
  const failedTflRoutes = [...new Set(tflTimetableResponses
    .filter(item => item.status >= 400)
    .map(item => item.endpoint.match(/^\/Line\/([^/]+)\/Timetable\//i)?.[1])
    .filter(Boolean))];
  const sourceCheckLines = sourcesAndChecks.split(/\r?\n/);
  const unavailableRouteTopics = sourceCheckLines.flatMap((line, index) => {
    if (!/Timetable information was not returned for this stop/i.test(line)) return [];
    return [sourceCheckLines.slice(index + 1, index + 4).join(' ')];
  });
  const tflUnavailableQualificationVisible = !tflHttpFailureObserved
    || /(?:TfL|Transport for London)[^.;\n]{0,220}(?:unavailable|failed|incomplete|could not be checked|could not confirm)/i.test(sourcesAndChecks)
    || failedTflRoutes.some(route => unavailableRouteTopics.some(topic => (topic.match(/\b[A-Z]*\d+[A-Z]*\b/gi) ?? []).includes(route)));
  diagnosticContext = { identity, candidateAssessmentDate, scenario: browserScenario, selectedSite, assessmentPhase, assessedStops, sourcesAndChecks, renderedRows, browserRoutes, tflResponses, tflTimetableEvidenceObserved, tflHttpFailureObserved, tflEmptyTimetableResponseObserved, pageErrors, ibusRequests };
  const knownOperatorRows = renderedRows.filter(row => String(row.Operator ?? '').trim() && !/unknown|unresolved|not identified/i.test(String(row.Operator)));
  const unresolvedOperatorRows = renderedRows.filter(row => !String(row.Operator ?? '').trim() || /unknown|unresolved|not identified/i.test(String(row.Operator)));
  if (process.env.ATLAS_OPTIONAL_BROWSER_OFFLINE_TFL_FIXTURE !== '1' && browserScenario.requireTfLOperatorEvidence) {
    if (!knownOperatorRows.length) qualificationFailures.push('No identified operator was exercised in rendered service rows.');
    if (tflTimetableEvidenceObserved && unresolvedOperatorRows.length > 0 && !missingOperatorInformationVisible) qualificationFailures.push('TfL timetable evidence was returned for a service without operator attribution but the neutral iBus information is absent from Bus data details.');
    if (optionalIbusCreatedReviewItem) qualificationFailures.push('Optional iBus omission was incorrectly presented as an assessment review item.');
    if (!tflTimetableEvidenceObserved) qualificationFailures.push('No positive live TfL timetable response was observed, so the unresolved-operator case was not exercised.');
    if (tflHttpFailureObserved && !tflUnavailableQualificationVisible) qualificationFailures.push('A live TfL timetable request failed but its source limitation is absent from Sources & Checks.');
  }
  assert.ok(renderedRows.length > 0, 'Rendered Browser service summary must contain assessed timetable rows.');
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
  const wordXml = zipEntry(wordBytes, 'word/document.xml');
  const wordOptionalIbusInformationVisible = /Supplementary TfL iBus operator information is unavailable/.test(wordXml);
  if (tflTimetableEvidenceObserved && unresolvedOperatorRows.length > 0 && !wordOptionalIbusInformationVisible) qualificationFailures.push('The neutral optional-iBus information is absent from the professional Word export.');
  const wordRoutes = wordRouteNumbers(wordXml);
  const wordRows = wordServiceRows(wordXml);
  assert.deepEqual(wordRoutes, browserRoutes, 'Candidate Browser and Word service route rows must be in parity.');
  const parityFields = ['Route', 'Operator', 'Direction / main service pattern', 'Served at', 'Principal locations', 'Typical frequency', 'Operating period at stop'];
  const browserParity = renderedRows.map(row => parityFields.map(field => normalizedServiceText(row[field])));
  const wordParity = wordRows.map(row => parityFields.map(field => normalizedServiceText(row[field])));
  assert.deepEqual(browserParity, wordParity, 'Candidate Browser and Word must preserve the same operator, direction, destination/served-at, principal locations, frequency and operating period rows.');
  const mapPromise = page.waitForEvent('download', { timeout: 30000 });
  await page.locator('#exportAssessmentMap').click();
  const mapDownload = await mapPromise;
  const mapPath = path.join(downloadDir, mapDownload.suggestedFilename());
  await mapDownload.saveAs(mapPath);
  const mapBytes = await readFile(mapPath);
  assert.equal(mapBytes.subarray(0, 8).toString('ascii'), '%PDF-1.4', 'Standalone assessment map must be a PDF.');
  assert.ok(mapBytes.includes(Buffer.from('/MediaBox [0 0 1190.55 841.89]')), 'Standalone map PDF must use a landscape A3 page.');
  let retainedExports = null;
  if (reportArg) {
    const exportRoot = path.join(path.dirname(path.resolve(reportArg)), 'sprint18-runtime-exports');
    await mkdir(exportRoot, { recursive: true });
    const retainedWord = path.join(exportRoot, wordDownload.suggestedFilename());
    const retainedMap = path.join(exportRoot, mapDownload.suggestedFilename());
    await copyFile(wordPath, retainedWord);
    await copyFile(mapPath, retainedMap);
    retainedExports = { word: retainedWord, a3Map: retainedMap };
  }
  if (pageErrors.length) qualificationFailures.push(`Browser page errors: ${pageErrors.join('; ')}`);
  if (ibusRequests.length) qualificationFailures.push(`Unexpected iBus manifest requests: ${ibusRequests.join(', ')}`);
  const interactionScreenshot = reportArg ? path.join(path.dirname(path.resolve(reportArg)), qualificationFailures.length ? 'optional-candidate-browser-failure.png' : 'optional-candidate-browser-interaction.png') : null;
  if (interactionScreenshot) {
    await mkdir(path.dirname(interactionScreenshot), { recursive: true });
    await page.screenshot({ path: interactionScreenshot, fullPage: true });
  }
  await page.getByRole('button', { name: 'About' }).click();
  const releaseIdentity = (await page.locator('[data-view-panel="about"]').innerText()).trim();
  assert.match(releaseIdentity, /ATLAS Bus · Release candidate - internal qualification/);
  assert.match(releaseIdentity, /2\.0\.0-beta\.2/);
  assert.match(releaseIdentity, /ATLAS-2\.0\.0-beta\.2-20261211/);
  const candidateIdentity = (await page.locator('#reviewCandidateIdentity').innerText()).trim();
  assert.ok(candidateIdentity.includes(identity.gitRevision), 'About must disclose the exact source revision served by this review environment.');
  assert.match(candidateIdentity, /worktree (?:clean|contains local changes|state unavailable)/);
  report = {
    schema: 'atlas-s2d1-real-candidate-runtime-audit-v1',
    outcome: qualificationFailures.length ? 'FAIL' : 'PASS', failures: qualificationFailures,
    readiness: { outcome: qualificationFailures.length ? 'NOT_READY_FOR_MANUAL_ACCEPTANCE' : 'READY_FOR_TECHNICAL_DIRECTOR_REVIEW_BEFORE_MANUAL_ACCEPTANCE', failureCount: qualificationFailures.length },
    sourceAcquisition: false, publicationAttempted: false, deploymentAttempted: false,
    profile: identity.tflIbusProfile, sourceState: identity.tflIbusSourceState,
    runtimeQualification: { publicationVersion: runtimeVersion, applicationCommitSha: identity.gitRevision, activation, statusDerivation, isolatedOnly: true, livePublicationAttempted: false, deploymentAttempted: false },
    busSchema: busManifest.schema, tndsSchema: tndsManifest.schema,
    browser: {
      title: await page.title(), scenario: browserScenario, selectedSite, siteConfirmedThroughUi: true, assessmentSettingsReachedThroughUi: true,
      assessmentDate: candidateAssessmentDate, dateQualification: candidateDateQualification, assessmentPhase, assessedStops, sourcesAndChecksVisible: sourcesAndChecks.length > 0,
      releaseIdentity: { product: 'ATLAS Bus', version: '2.0.0-beta.2', build: 'ATLAS-2.0.0-beta.2-20261211', status: 'Release candidate - internal qualification', sourceRevision: identity.gitRevision, worktreeDirty: identity.worktreeDirty },
      sourcesAndChecks, renderedRows, browserRoutes, knownOperatorRows: knownOperatorRows.length,
      tflEvidence: { responseCount: tflResponses.length, timetableResponseCount: tflTimetableResponses.length, positiveTimetableEvidenceObserved: tflTimetableEvidenceObserved, httpFailureObserved: tflHttpFailureObserved, emptyTimetableResponseObserved: tflEmptyTimetableResponseObserved, unavailableQualificationVisible: tflUnavailableQualificationVisible, responses: tflResponses, timetableResponses: tflTimetableResponses },
      missingOperatorInformationVisible, optionalIbusCreatedReviewItem, wordOptionalIbusInformationVisible, acknowledgementRequiredAndCompleted: acknowledged,
      wordExport: { filename: wordDownload.suggestedFilename(), validDocxArchive: true, includesAssessmentMap: true, wordRoutes, serviceRows: wordRows.length, parityFields },
      standaloneMap: { filename: mapDownload.suggestedFilename(), validPdf: true, page: 'A3 landscape' }, interactionScreenshot, retainedExports,
      pageErrors, ibusRequests
    }
  };
} catch (error) {
  await Promise.allSettled(tflResponseReads);
  if (!report) {
    let diagnosticScreenshot = null;
    if (page && reportArg) {
      diagnosticScreenshot = path.join(path.dirname(path.resolve(reportArg)), 'optional-candidate-browser-failure.png');
      try { await mkdir(path.dirname(diagnosticScreenshot), { recursive: true }); await page.screenshot({ path: diagnosticScreenshot, fullPage: true }); } catch { diagnosticScreenshot = null; }
    }
    report = { outcome: 'FAIL', failure: error.message, diagnosticContext, selectedSite, assessmentPhase, assessedStops, sourcesAndChecks, renderedRows, diagnosticScreenshot };
    if (reportArg) await writeFile(path.resolve(reportArg), `${JSON.stringify(report, null, 2)}\n`);
  }
  throw error;
} finally {
  await browser?.close();
  await review?.close?.();
  if (review) await review.closed;
  await rm(temporary, { recursive: true, force: true });
}
if (reportArg) await writeFile(path.resolve(reportArg), `${JSON.stringify(report, null, 2)}\n`);
if (report.outcome !== 'PASS') throw new Error(`Candidate browser qualification failed after retaining Browser, source and export evidence: ${JSON.stringify(report.failures ?? report.failure)}`);
console.log(`PASS real optional-iBus candidate UI interaction, assessment, Sources & Checks, Word and map export; iBus omitted: ${JSON.stringify(report)}`);
