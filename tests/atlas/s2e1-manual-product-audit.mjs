import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { canonicalTflReplayKey, readTflReplayCapture, safeTflUrlForReport } from '../../tools/atlas-release/tfl-replay-privacy.mjs';
import { launchAtlasBrowser } from './playwright-launch.mjs';
import { createPreparedBusDataAdapter } from '../../src/atlas/adapters/prepared-bus-data-adapter.mjs';
import { createSite, confirmSite } from '../../src/atlas/domain/site.mjs';
import { createRuntimeIdentity } from '../../tools/atlas-review/review-server.mjs';

const [candidateArg, reportArg] = process.argv.slice(2);
if (!candidateArg) throw new Error('Usage: node tests/atlas/s2e1-manual-product-audit.mjs <Run-75-candidate-root> [report.json]');
const candidateRoot = path.resolve(candidateArg);
const repositoryRoot = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const applicationRoot = process.env.ATLAS_AUDIT_APP_ROOT ? path.resolve(process.env.ATLAS_AUDIT_APP_ROOT) : repositoryRoot;
assert.notEqual(candidateRoot, repositoryRoot, 'The frozen candidate data root must be separate from the production code checkout.');
const candidateManifestPaths = {
  bus: path.join(candidateRoot, 'atlas', 'data', 'bus', 'manifest.json'),
  tnds: path.join(candidateRoot, 'atlas', 'data', 'bus-tnds', 'manifest.json')
};
const candidateManifestDigests = Object.fromEntries(await Promise.all(Object.entries(candidateManifestPaths).map(async ([source, manifestPath]) => {
  const bytes = await readFile(manifestPath);
  return [source, `sha256:${createHash('sha256').update(bytes).digest('hex')}`];
})));
const run75BusManifest = JSON.parse(await readFile(candidateManifestPaths.bus, 'utf8'));
assert.equal(candidateManifestDigests.bus, 'sha256:1195f19b55d476600060d89b4a56517e039032f39f9a917ad49647ffec89df4f', 'Bus-data manifest is not the one from immutable Run #75.');
assert.equal(candidateManifestDigests.tnds, 'sha256:2cc49b4ac5081fd23557024bfaf0b2809d4a207ce07e7de306d2b1e48bde727f', 'TNDS manifest is not the one from immutable Run #75.');
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const tflWalthamOperatingFixture = JSON.parse(await readFile(path.join(repositoryRoot, 'tests/atlas/fixtures/tfl-waltham-stop-a-operating-period-1a.json'), 'utf8'));
const tflWalthamByLine = new Map(tflWalthamOperatingFixture.requests.map(request => [String(request.lineId), request.response]));
const tflIbusRoot = process.env.ATLAS_TEST_TFL_IBUS_ROOT
  ? path.resolve(process.env.ATLAS_TEST_TFL_IBUS_ROOT)
  : path.join(repositoryRoot, 'atlas/data/tfl-ibus');
const runtimeIdentity = await createRuntimeIdentity(applicationRoot, path.join(candidateRoot, 'atlas', 'data'), tflIbusRoot);
const enfieldIbusIndex = JSON.parse(await readFile(path.join(tflIbusRoot, '20261009/operator-index.json'), 'utf8'));
const enfieldTflCapture = JSON.parse(await readFile(path.join(repositoryRoot, 'tests/atlas/fixtures/enfield-route313-tfl-capture-2026-10-23.json'), 'utf8'));
const enfieldTflResponses = new Map(enfieldTflCapture.responses.map(response => [response.path, response]));
const capturedEnfieldStop = enfieldTflCapture.stopPoint;
const enfieldStopKCapture = JSON.parse(await readFile(path.join(repositoryRoot, 'tests/atlas/fixtures/enfield-route313-stop-k-timetable-2026-10-23.json'), 'utf8'));
const enfieldStopTCapture = JSON.parse(await readFile(path.join(repositoryRoot, 'tests/atlas/fixtures/tfl-313-inbound-stop-t-2026-10-23.json'), 'utf8'));
const enfieldAssessmentStops = [
  { id: '490001101K', name: 'Enfield Town Station', lat: 51.65241, lon: -0.07863, indicator: 'K', timetable: enfieldStopKCapture.response },
  { id: '490006587E', name: 'Enfield Town / Church Street', lat: 51.65221, lon: -0.08306, indicator: 'E', timetable: enfieldTflResponses.get('/Line/313/Timetable/490006587E')?.body },
  { id: '490008903E', name: 'Ladysmith Road', lat: 51.65226, lon: -0.07408, indicator: '->E', timetable: enfieldStopTCapture }
];
if (enfieldAssessmentStops.some(stop => !stop.timetable)) throw new Error('Captured Enfield multi-stop timetable responses are incomplete.');
const capturedEnfieldRegular = enfieldTflCapture.observedServices.find(service => service.intervalId === '0' && service.direction === 'inbound' && service.calendarProfileId === 'non-school-day');
const capturedEnfieldSchoolWorking = enfieldTflCapture.observedServices.find(service => service.intervalId === '1' && service.direction === 'inbound' && service.calendarProfileId === 'school-day');
if (!capturedEnfieldRegular || !capturedEnfieldSchoolWorking || capturedEnfieldRegular.routeMetadata !== 'matched' || capturedEnfieldSchoolWorking.routeMetadata !== 'incomplete') throw new Error('Captured Enfield 313 regular and school-working evidence is incomplete.');
assert.deepEqual([capturedEnfieldRegular.departureCountsByDay.monday, capturedEnfieldRegular.departureCountsByDay.friday], [56, 56], 'Actual captured route-313 regular interval must retain its weekday population.');
assert.equal(capturedEnfieldSchoolWorking.departureCountsByDay.monday, 1, 'Actual captured school-working interval must remain a separate one-journey/day record.');
assert.equal(capturedEnfieldRegular.operatorEvidence?.operator?.name, 'Arriva London North', 'Actual captured iBus evidence must resolve the regular route-313 operator.');
const enfieldControls = [
  { id: 'enfield-313-e2e', label: 'Enfield route 313 captured TfL service control', latitude: 51.651670, longitude: -0.079460, radius: 400, focusRoutes: ['313'] },
  { id: 'enfield-329-e2e', label: 'Enfield route 329 frozen candidate operator control', latitude: 51.65167, longitude: -0.07946, radius: 250, focusRoutes: ['329'] }
];
const enfieldFixtures = new Map();
if (process.env.ATLAS_C4_ENFIELD_EVIDENCE_ONLY === '1') {
  const busRoot = path.join(candidateRoot, 'atlas', 'data', 'bus');
  const candidateFetch = async input => {
    const pathname = new URL(input).pathname;
    const marker = '/atlas/data/bus/';
    const index = pathname.indexOf(marker);
    if (index < 0) return new Response('', { status: 404 });
    const relative = decodeURIComponent(pathname.slice(index + marker.length));
    const file = path.resolve(busRoot, relative);
    if (file !== path.join(busRoot, 'manifest.json') && !file.startsWith(`${busRoot}${path.sep}`)) return new Response('', { status: 404 });
    try { return new Response(await readFile(file), { status: 200 }); }
    catch { return new Response('', { status: 404 }); }
  };
  const prepared = createPreparedBusDataAdapter({ fetchImpl: candidateFetch, baseUrl: 'http://candidate.local/atlas/data/bus/', busFileUrl: relative => new URL(relative, 'http://candidate.local/atlas/data/bus/').toString(), timeoutMs: 120000 });
  const probeSite = confirmSite(createSite({ suppliedAddress: 'Enfield Town', displayAddress: 'Enfield Town', latitude: enfieldControls[0].latitude, longitude: enfieldControls[0].longitude, assessmentPoint: { method: 'coordinates_entered' } }), { confirmedAt: '2026-10-22T00:00:00Z' });
  const stopResult = await prepared.nearbyStops(probeSite, { radius: 2000 });
  if (!stopResult.ok) throw new Error(`Frozen candidate Enfield stop lookup failed: ${stopResult.message}`);
  const route313Response = pathname => enfieldTflResponses.get(pathname)?.body ?? null;
  const route313Route = route313Response('/Line/313/Route');
  const route313Sequence = route313Response('/Line/313/Route/Sequence/inbound');
  if (!route313Route || !route313Sequence) throw new Error('Captured Enfield TfL route-313 API responses are incomplete.');
  const route313Operator = capturedEnfieldRegular.operator;
  if (route313Operator !== 'Arriva London North') throw new Error('Captured productive iBus identity bridge did not resolve Arriva London North.');
  const route313StopPoints = enfieldAssessmentStops.map(stop => ({
    id: stop.id, naptanId: stop.id, commonName: stop.name, name: stop.name, lat: stop.lat, lon: stop.lon,
    stopType: 'NaptanPublicBusCoachTram', indicator: stop.indicator,
    lines: [{ id: '313', name: '313' }]
  }));
  enfieldFixtures.set('enfield-313-e2e', {
    routeNumber: '313', stopId: '490001101K', stopName: 'Enfield Town Station', operator: route313Operator,
    operatorEvidence: capturedEnfieldRegular.operatorEvidence, stopPoints: route313StopPoints,
    route: route313Route, timetables: new Map(enfieldAssessmentStops.map(stop => [stop.id, stop.timetable])), sequences: { inbound: route313Sequence },
    fixtureProvenance: 'Exact captured TfL Route and RouteSequence responses plus unedited TimetableResponse bodies for Enfield stops K, E and T. The full assessment coordinates and 400 m radius reproduce the failed served assessment composition; the normal interval and incomplete school-working interval remain unedited.'
  });
  const candidate329Result = await prepared.servicesForStops(stopResult.data ?? []);
  if (!candidate329Result.ok) throw new Error(`Frozen candidate Enfield timetable lookup failed: ${candidate329Result.message}`);
  const candidate329Services = (candidate329Result.data ?? []).filter(service => String(service.routeNumber) === '329');
  const candidate329UsableAtStops = candidate329Services.flatMap(service => Object.entries(service.stopSchedules ?? {})
    .filter(([, schedule]) => Object.values(schedule ?? {}).some(day => Array.isArray(day) && day.length > 0))
    .map(([stopId]) => ({ serviceId: service.id ?? null, stopId, operator: service.operator ?? null, provider: service.provider ?? service.timetableSource ?? service.source?.provider ?? null })));
  const route329ServiceStopIds = new Set(candidate329UsableAtStops.map(evidence => String(evidence.stopId)));
  const route329StopCandidates = (stopResult.data ?? []).filter(stop => (stop.routes ?? []).some(value => String(value) === '329'));
  const route329Stop = route329StopCandidates.find(stop => String(stop.id) === '490006588R' && route329ServiceStopIds.has(String(stop.id)));
  if (!route329Stop) throw new Error('Frozen Run #75 candidate has no Enfield BODS route-329 stop within 2,000 metres of the control point.');
    enfieldFixtures.set('enfield-329-e2e', {
    stopId: String(route329Stop.id), stopName: String(route329Stop.name), routeNumber: '329',
    // Inside Greater London the normal app selects TfL stop discovery. Project
    // only this exact Run #75 NaPTAN stop identity, coordinates and route
    // associations into that local API boundary fixture. The real candidate
    // supplies all timetable/operator evidence; none is fabricated here.
    stopPoints: [{ id: String(route329Stop.id), naptanId: String(route329Stop.id), commonName: String(route329Stop.name), lat: Number(route329Stop.latitude), lon: Number(route329Stop.longitude), stopType: 'NaptanPublicBusCoachTram', lines: (route329Stop.routes ?? []).map(id => ({ id: String(id), name: String(id) })) }],
    stopFixtureProvenance: 'Run #75 candidate NaPTAN stop identity, coordinates and route associations; no live TfL response and no synthetic timetable/operator evidence.',
    route: [],
    timetable: { lineId: '329', lineName: '329', direction: '', timetable: { departureStopId: String(route329Stop.id), routes: [] } },
    sequence: { lineId: '329', direction: 'outbound', stopPointSequences: [] },
    candidateStopRoutes: route329Stop.routes ?? [], candidateServices: candidate329Services.map(service => ({ id: service.id ?? null, operator: service.operator ?? null, provider: service.provider ?? service.timetableSource ?? service.source?.provider ?? null, stopsWithSchedules: Object.entries(service.stopSchedules ?? {}).filter(([, schedule]) => Object.values(schedule ?? {}).some(day => Array.isArray(day) && day.length > 0)).map(([stopId]) => stopId) })), usableCandidateEvidenceAtStops: candidate329UsableAtStops
  });
}
const controls = [
  { id: 'pipers-lane', label: 'Pipers Lane', latitude: 51.852700, longitude: -0.454343, radius: 700 },
  { id: 'pipers-route46', label: 'Pipers Lane route 46 frequency control', latitude: 51.852700, longitude: -0.454343, radius: 1200 },
  { id: 'redricks-route24-terminal', label: 'River Way Rdbt StopPoint 1500TMPLFLD2 Route 24 terminal-role control', latitude: 51.7925678, longitude: 0.1267994, radius: 100, focusRoutes: ['24'] },
  { id: 'redricks-route417-opposite', label: 'River Way opposite StopPoint 1500IM2689B Route 417 window control', latitude: 51.7854402, longitude: 0.1181416, radius: 100, focusRoutes: ['417'] },
  { id: 'waltham-route16-plain', label: 'Waltham Route 16/16C uninstrumented control', latitude: 51.686144, longitude: -0.035707, radius: 700, focusRoutes: ['16', '16C'] },
  { id: 'waltham-cross', label: '47 Berkley Avenue, Waltham Cross', latitude: 51.686144, longitude: -0.035707, radius: 700 },
  { id: 'waltham-cross-nearest', label: '47 Berkley Avenue, Waltham Cross nearest logical stop group', latitude: 51.686144, longitude: -0.035707, radius: 700, assessmentMode: 'nearest' },
  { id: 'abbotts-rise-nearest', label: 'Abbotts Rise public stop pair, Stanstead Abbotts', latitude: 51.78711445, longitude: 0.01104605, radius: 700, assessmentMode: 'nearest', focusRoutes: ['25', '25B', '25C', '33', '35', '35B', '35C'] },
  { id: 'tufton', label: 'Tufton Road, Chingford Mount control point', latitude: 51.613869, longitude: -0.020303, radius: 700 },
  { id: 'grove-road', label: 'Grove Road, Chingford', latitude: 51.616596, longitude: -0.0117893, radius: 250 },
  { id: 'long-lane-route203', label: 'Long Lane, Hounslow', latitude: 51.456210, longitude: -0.462970, radius: 400 },
  { id: 'chingford', label: 'Normanshire Drive, Chingford', latitude: 51.616596, longitude: -0.0117893, radius: 250 },
  { id: 'hoddesdon-the-drive', label: 'The Drive, Hoddesdon', latitude: 51.7630, longitude: -0.0105, radius: 700 },
  { id: 'wycliffe-stonehouse', label: 'Stroud, GL5 3DS', latitude: 51.745347, longitude: -2.218151, radius: 1400 },
  { id: 'mk5-route5', label: 'Milton Keynes Route 5 control', latitude: 52.040000, longitude: -0.760000, radius: 700 },
  { id: 'pe1', label: 'PE1 2TL', latitude: 52.577554, longitude: -0.242489, radius: 500 }
];
if (process.env.ATLAS_C4_ENFIELD_EVIDENCE_ONLY === '1') controls.splice(0, controls.length, ...enfieldControls);
if (process.env.ATLAS_AUDIT_CONTROL === 'pearcroft-route65') controls.splice(0, controls.length, { id: 'pearcroft-route65', label: 'Pearcroft Road public stop 1600GLS313', latitude: 51.74319, longitude: -2.27813, radius: 120 });
else if (process.env.ATLAS_AUDIT_CONTROL === 'abbotts-rise-full') controls.splice(0, controls.length, { id: 'abbotts-rise-full', label: 'Abbotts Rise public stop pair, Stanstead Abbotts full-radius control', latitude: 51.78711445, longitude: 0.01104605, radius: 700, focusRoutes: ['25', '25B', '25C', '33', '35', '35B', '35C'] });
else if (process.env.ATLAS_AUDIT_CONTROL) {
  const selectedControls = new Set(process.env.ATLAS_AUDIT_CONTROL.split(',').map(value => value.trim()).filter(Boolean));
  controls.splice(0, controls.length, ...controls.filter(control => selectedControls.has(control.id)));
}
const stageTraceRequiredControls = new Set(['waltham-cross', 'waltham-cross-nearest', 'abbotts-rise-nearest', 'pe1']);
if (controls.some(control => stageTraceRequiredControls.has(control.id)) && process.env.ATLAS_C4_TRACE_OPERATOR_STAGES !== '1' && process.env.ATLAS_AUDIT_UNINSTRUMENTED !== '1') {
  throw new Error('The Waltham, Abbotts Rise and PE1 acceptance assertions require production-stage traces. Rerun with ATLAS_C4_TRACE_OPERATOR_STAGES=1; do not treat missing trace fields as product failures.');
}
const chingfordRouteMetadata657 = { id: '657', routeSections: [
  { id: '657-out', direction: 'outbound', originationName: "Salisbury Hall Sainsbury's", destinationName: "Bancroft's School" },
  { id: '657-in', direction: 'inbound', originationName: "Bancroft's School", destinationName: "Salisbury Hall Sainsbury's" }
] };
const chingfordStops657 = [
  { id: 'GROVE-P', name: 'Grove Road', indicator: 'P' },
  { id: 'MAPLETON-HA', name: 'Mapleton Road', indicator: 'HA' },
  { id: 'GROVE-N', name: 'Grove Road', indicator: 'N' },
  { id: '657-END', name: "Bancroft's School" },
  { id: '657-ORIGIN', name: "Salisbury Hall Sainsbury's" }
];
function chingfordTimetable657({ stopId, direction, patternId, destination, time, adjacentTime, adjacentId }) {
  return {
    lineId: '657', lineName: '657', direction, stations: chingfordStops657,
    timetable: { departureStopId: stopId, routes: [{ stationIntervals: [{ id: patternId, intervals: [
      { stopId, timeToArrival: 0 }, { stopId: adjacentId, timeToArrival: 2 }, { stopId: destination === "Bancroft's School" ? '657-END' : '657-ORIGIN', timeToArrival: 40 }
    ] }], schedules: [{ name: 'Schooldays', knownJourneys: [{ intervalId: patternId, vehicleJourneyId: `657-${direction}-morning`, stopTimes: [
      { stopId, departureTime: { hour: Math.floor(time / 60), minute: time % 60 } },
      { stopId: adjacentId, departureTime: { hour: Math.floor(adjacentTime / 60), minute: adjacentTime % 60 } }
    ] }] }] }] }
  };
}
const chingfordTimetables657 = {
  'GROVE-P': chingfordTimetable657({ stopId: 'GROVE-P', direction: 'outbound', patternId: '657-out', destination: "Bancroft's School", time: 476, adjacentTime: 478, adjacentId: 'MAPLETON-HA' }),
  'GROVE-N': chingfordTimetable657({ stopId: 'GROVE-N', direction: 'inbound', patternId: '657-in', destination: "Salisbury Hall Sainsbury's", time: 982, adjacentTime: 984, adjacentId: '657-ORIGIN' })
};
const report = { schema: 'atlas-bus-s2e1-normal-product-browser-word-audit-v1', candidateRoot, candidateRun: '39430415441', candidateArtifactId: '12275615359', candidateDigest: 'sha256:5cad24e0a47a4c77a8ec8616d746bf9f538404420fcb9505f297607632e1a471', candidateProducerSha: '151199cc914c235870f444d26b03c2309edbd035', candidateManifestDigests, runtimeIdentity, acquisitionAttempted: false, publicationAttempted: false, deploymentAttempted: false, controls: {}, failures: [] };
const acceptanceVisualDirectory = process.env.ATLAS_ACCEPTANCE_SCREENSHOT_DIR ? path.resolve(process.env.ATLAS_ACCEPTANCE_SCREENSHOT_DIR) : null;
if (process.env.ATLAS_C4_ENFIELD_EVIDENCE_ONLY === '1') report.enfieldIbusFixture = {
  source: 'Exact captured Enfield TfL Route, TimetableResponse and RouteSequence bodies plus checked-in 20261009 iBus evidence; route 329 stop identity and timetable/operator evidence remain candidate-backed; no live TfL requests.',
  baseVersion: enfieldIbusIndex.baseVersion,
  validFrom: enfieldIbusIndex.validFrom,
  validTo: enfieldIbusIndex.validTo,
  route313: {
    captureSchema: enfieldTflCapture.schema, capturedAt: enfieldTflCapture.capturedAt, assessmentDate: enfieldTflCapture.assessmentDate,
    stopId: enfieldFixtures.get('enfield-313-e2e').stopId, operatorName: enfieldFixtures.get('enfield-313-e2e').operator,
    operatorEvidence: enfieldFixtures.get('enfield-313-e2e').operatorEvidence, fixtureProvenance: enfieldFixtures.get('enfield-313-e2e').fixtureProvenance,
    regularService: capturedEnfieldRegular, schoolWorking: capturedEnfieldSchoolWorking
  },
  route329CandidateStop: { stopId: enfieldFixtures.get('enfield-329-e2e').stopId, name: enfieldFixtures.get('enfield-329-e2e').stopName, latitude: Number(enfieldControls[1].latitude), longitude: Number(enfieldControls[1].longitude), stopFixtureProvenance: enfieldFixtures.get('enfield-329-e2e').stopFixtureProvenance, candidateRoutes: enfieldFixtures.get('enfield-329-e2e').candidateStopRoutes, candidateServices: enfieldFixtures.get('enfield-329-e2e').candidateServices, usableCandidateEvidenceAtStops: enfieldFixtures.get('enfield-329-e2e').usableCandidateEvidenceAtStops },
  route329ServiceLineMappings: enfieldIbusIndex.serviceLines.filter(line => String(line.serviceLineNo) === '329'),
  route329ProductivePatterns: enfieldIbusIndex.patterns.filter(pattern => String(pattern.serviceLineNo) === '329' && Number(pattern.patternType) === 1).length
};
report.enfieldCoverage = process.env.ATLAS_C4_ENFIELD_EVIDENCE_ONLY === '1'
  ? 'Dedicated evidence-only mode replays the exact captured TfL 313 Route, TimetableResponse and RouteSequence bodies with the captured MatchedStop and uses Run #75 for national supplementation; route 329 stop identity and timetable/operator evidence remain frozen-candidate-backed. No live TfL request is made.'
  : 'The normal-shell audit intentionally does not fabricate TfL StopPoint records; with live TfL disabled, the frozen candidate contains no TfL StopPoint response fixture for Enfield.';
const errors = [];
report.chingfordFixtureNote = 'Chingford route 657 browser regression uses the existing fixture-backed timetable golden. Fixture StopPoint coordinates are anchored at the confirmed control point solely for deterministic radius matching and are not represented as live TfL location evidence.';
const failedRequests = [];
const failedResponses = [];
const externalRequests = [];
const statusManifestFallbacks = [];
const tflReplayRequests = [];
const liveTflCaptures = [];
const recordedTflReplayMisses = [];
const recordedTflReplayCounts = new Map();
const recordedTflResponseQueues = new Map();
if (process.env.ATLAS_TFL_REPLAY_CAPTURE) {
  const { capture: recordedCapture } = await readTflReplayCapture(path.resolve(process.env.ATLAS_TFL_REPLAY_CAPTURE));
  if (recordedCapture.schema !== 'atlas-tfl-live-response-capture-v1') throw new Error('Recorded TfL replay capture has an unexpected schema.');
  for (const response of recordedCapture.responses ?? []) {
    const key = canonicalTflReplayKey(response.method, response.url);
    recordedTflResponseQueues.set(key, [...(recordedTflResponseQueues.get(key) ?? []), response]);
  }
}
const walthamNearestStopDistances = new Map([
  ['-0.03109,51.68560', 510],
  ['-0.03135,51.68573', 522],
  ['-0.03135,51.68563', 535],
  ['-0.03112,51.68551', 548],
  ['-0.03113,51.68546', 561]
]);
report.walthamNearestRoutingFixtureNote = 'Nearest-mode Browser/Word regression uses the Product Owner-confirmed five Waltham Cross Bus Station StopPoints and their reported approximate 510–561 m routed-walk range as deterministic matrix evidence. It does not claim a fresh live OSRM calculation.';
let server;
let browser;
let activeControl = null;

function zipEntry(bytes, entryName) {
  const signature = 0x02014b50;
  for (let offset = 0; offset + 46 <= bytes.length;) {
    if (bytes.readUInt32LE(offset) !== signature) { offset += 1; continue; }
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

function wordText(xml) {
  return [...xml.matchAll(/<w:t(?:\s[^>]*)?>(.*?)<\/w:t>/gs)].map(match => match[1]
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))).join(' ');
}

function wordParagraphs(xml) {
  return [...xml.matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g)].map(([, paragraph]) => wordText(paragraph));
}

function wordTables(xml) {
  return [...xml.matchAll(/<w:tbl(?:\s[^>]*)?>([\s\S]*?)<\/w:tbl>/g)].map(([, table]) =>
    [...table.matchAll(/<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/g)].map(([, row]) =>
      [...row.matchAll(/<w:tc(?:\s[^>]*)?>([\s\S]*?)<\/w:tc>/g)].map(([, cell]) => wordText(cell))));
}

function fail(id, reason) { report.failures.push({ id, reason }); }

function expectedRun75FreshnessQualification(busManifest, assessmentDate) {
  const generatedAt = Date.parse(busManifest?.generatedAt ?? '');
  if (!Number.isFinite(generatedAt)) return 'The national bus timetable snapshot has no recorded preparation date';
  const assessmentTime = new Date(`${assessmentDate}T12:00:00Z`).getTime();
  const ageDays = Math.floor((assessmentTime - generatedAt) / 86400000);
  const refreshAfterDays = Number.isFinite(Number(busManifest?.refreshAfterDays))
    ? Number(busManifest.refreshAfterDays) : 8;
  return ageDays > refreshAfterDays
    ? `The national bus timetable snapshot is ${ageDays} days old`
    : null;
}

try {
  server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
      if (pathname === '/__atlas-review/identity') {
        response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        response.end(JSON.stringify(runtimeIdentity));
        return;
      }
      if (pathname === '/atlas/data/status/manifest.json') {
        // The immutable review candidate and code checkout do not carry the
        // separately published freshness-status manifest. Return an empty
        // local response so the normal app handles status as unavailable
        // without turning this unrelated missing file into a 404/browser error.
        statusManifestFallbacks.push(pathname);
        response.writeHead(204);
        response.end();
        return;
      }
      const candidateDataMarker = pathname.startsWith('/atlas/data/bus-tnds/') ? '/atlas/data/bus-tnds/' : pathname.startsWith('/atlas/data/bus/') ? '/atlas/data/bus/' : null;
      const tflIbusMarker = pathname.startsWith('/atlas/data/tfl-ibus/') ? '/atlas/data/tfl-ibus/' : null;
      const root = candidateDataMarker
        ? path.join(candidateRoot, pathname.startsWith('/atlas/data/bus-tnds/') ? 'atlas/data/bus-tnds' : 'atlas/data/bus')
        : tflIbusMarker ? tflIbusRoot : applicationRoot;
      const marker = candidateDataMarker || tflIbusMarker;
      const relative = marker ? pathname.slice(marker.length) : pathname.replace(/^\/+/, '');
      const target = relative.endsWith('/') ? `${relative}index.html` : relative || 'index.html';
      const file = path.resolve(root, target);
      if (file !== root && !file.startsWith(`${root}${path.sep}`)) throw new Error('Unsafe static path.');
      let bytes = await readFile(file);
      if (file === path.join(applicationRoot, 'atlas', 'index.html')) {
        const html = bytes.toString('utf8').replace(/<body\b[^>]*>/i, tag => `${tag.slice(0, -1)} data-atlas-test-build="${runtimeIdentity.buildMarker}">`);
        bytes = Buffer.from(html, 'utf8');
      }
      if (process.env.ATLAS_C4_TRACE_OPERATOR_STAGES === '1' && pathname === '/atlas/assets/js/app.mjs') {
        let appSource = bytes.toString('utf8');
        const assignment = '  currentBusResult = result;';
        const plannerImport = 'import { buildBusTimetablePresentationNote,';
        if (!appSource.includes(plannerImport)) throw new Error('Expected the production planner-summary import for the C4 trace hook.');
        appSource = appSource.replace(plannerImport, 'import { buildPlannerServiceGroups, buildBusTimetablePresentationNote,');
        const assignmentIndex = appSource.indexOf(assignment);
        if (assignmentIndex < 0) throw new Error('Expected a production assessment result assignment for the C4 trace hook.');
        const observer = `${assignment}\n  window.__ATLAS_C4_OPERATOR_TRACE__ = (routeNumber, selectedStopId = null) => {\n    const routeRecords = (records, selectedStopId) => (records ?? []).filter(record => String(record.routeNumber) === String(routeNumber)).map(record => { const schedule = record.stopSchedules?.[selectedStopId] ?? record.departuresByStopAndDay?.[selectedStopId] ?? {}; const population = record.canonicalDeparturePopulationAll ?? record.canonicalDeparturePopulation ?? {}; const counts = value => Array.isArray(value) ? value.length : null; return { id: record.id ?? null, routeNumber: record.routeNumber ?? null, operator: record.operator ?? null, provider: record.provider ?? null, timetableSource: record.timetableSource ?? null, origin: record.origin ?? null, destination: record.destination ?? null, direction: record.direction ?? null, stopDirection: record.stopDirection ?? null, presentationDestination: record.presentationDestination ?? null, destinationDecision: record.destinationDecision ?? null, destinationEndpointDecision: record.destinationEndpointDecision ?? null, directionFamily: record.directionFamily ?? null, directionPatternText: record.directionPatternText ?? null, calendarProfileId: record.calendarProfileId ?? null, routePatternStopIds: record.routePatternStopIds ?? [], routePatternStopNames: record.routePatternStopNames ?? [], plannerLocalityPatternStops: (record.plannerLocalityPatternStops ?? []).map(stop => ({ id: stop.id ?? null, name: stop.name ?? stop.commonName ?? null, locality: stop.locality ?? stop.localityName ?? stop.nptgLocalityName ?? null })), principalLocations: record.principalLocations ?? [], principalLocationState: record.principalLocationState ?? null, serviceNote: record.serviceNote ?? null, sourceRecordIds: record.sourceRecordIds ?? [], stopIds: record.stopIds ?? [], servedAtStopId: record.servedAtStopId ?? null, frequencyBasisStopId: record.frequencyBasisStopId ?? null, calendarProfileIds: record.calendarProfileIds ?? [], calendarProfileLabel: record.calendarProfileLabel ?? null, plannerNotes: record.plannerNotes ?? null, principalLocationsText: record.principalLocationsText ?? null, canonicalCounts: Object.fromEntries(Object.entries(population).map(([day,value]) => [day, counts(value)])), selectedStopCounts: Object.fromEntries(Object.entries(schedule).map(([day,value]) => [day, counts(value)])), typicalFrequencyLines: record.typicalFrequencyLines ?? null, operatingPeriodLines: record.operatingPeriodLines ?? null, shortWorkingClassification: record.shortWorkingClassification ?? null, grouping: record.publicServiceGroupingDecision ? { principalPattern: record.publicServiceGroupingDecision.principalPattern ?? null, shortWorkingRecordIds: record.publicServiceGroupingDecision.shortWorkingRecordIds ?? [], branchVariantRecordIds: record.publicServiceGroupingDecision.branchVariantRecordIds ?? [], deduplicatedSourceRecordIds: record.publicServiceGroupingDecision.deduplicatedSourceRecordIds ?? [] } : null, canonicalSamples: Object.fromEntries(Object.entries(record.canonicalDeparturePopulationAll ?? {}).map(([day, entries]) => [day, (entries ?? []).slice(0, 100).map(entry => ({ minute: entry.minute, sourceRecordId: entry.sourceRecordId, authorityProvider: entry.authorityProvider, provider: entry.provider, primaryAuthority: entry.primaryAuthority, journeyIdentity: entry.journeyIdentity }))])) }; });\n    const summarizeStop = stop => ({ id: stop.id ?? stop.sourceId ?? null, name: stop.name ?? null, latitude: stop.latitude ?? null, longitude: stop.longitude ?? null, distanceMetres: stop.distanceMetres ?? null, routes: stop.routes ?? [], timetableAuthority: stop.timetableAuthority ?? null, timetableAuthorities: stop.timetableAuthorities ?? [], routeAuthorities: stop.routeAuthorities ?? null, timetableCallEligible: stop.timetableCallEligible ?? null, logicalGroupRefs: stop.logicalGroupRefs ?? [], logicalGroupIds: stop.logicalGroupIds ?? [], stopAreaName: stop.stopAreaName ?? null, stopAreaId: stop.stopAreaId ?? null });
    return { routeNumber, allDiscoveredStops: (result.stops ?? []).map(summarizeStop), stops: (result.stops ?? []).filter(stop => (stop.routes ?? []).some(route => String(route) === String(routeNumber))).map(summarizeStop), stopProvenance: result.provenance?.stops ?? null, composedServices: routeRecords(result.services, selectedStopId), normalizedServiceSummaries: routeRecords(result.serviceSummaries, selectedStopId), plannerRows: routeRecords(result.plannerServiceSummaries, selectedStopId), serviceGroups: ['242','202'].includes(String(routeNumber)) ? buildPlannerServiceGroups(result.serviceSummaries ?? [], result.stops ?? []).filter(group => String(group.routeNumber) === String(routeNumber)).map(group => ({ id: group.serviceIdentity, operator: group.operatorNames, principal: group.principal?.id, services: (group.services ?? []).map(service => ({ id: service.id, keys: Object.keys(service), recordIds: service.sourceRecordIds ?? [], source: service.source ?? null, timetableSource: service.timetableSource ?? null, provider: service.provider ?? null, frequencyEvidenceSource: service.frequencyEvidenceSource ?? null, sourceProvider: service.source?.provider ?? null, sourcePrimaryAuthority: service.source?.primaryAuthority ?? null, operator: service.operator, origin: service.origin, destination: service.destination, provider: service.timetableSource, patternLength: service.routePatternStopIds?.length ?? 0, days: Object.fromEntries(Object.entries(service.stopSchedules ?? {}).map(([stopId,schedule]) => [stopId, Object.entries(schedule).filter(([,values]) => values?.length).map(([day]) => day)])), variants: service.publicServiceGroupingDecision ?? null })) })) : [], terminalRows: (result.plannerServiceSummaries ?? []).filter(row => String(row.routeNumber) === String(routeNumber)).map(row => ({ id: row.id, destination: row.destination, frequencyBasisStopId: row.frequencyBasisStopId, terminusDecision: row.terminusDecision ?? null, sourceIds: row.sourceRecordIds ?? [], routeFamilyMembers: (row.routeFamilyMembers ?? []).map(member => ({ routeNumber: member.routeNumber, operator: member.operator, origin: member.origin, destination: member.destination, directionPatternText: member.directionPatternText, principalLocations: member.principalLocations, frequencyLines: member.frequencyLines, operatingPeriodLines: member.operatingPeriodLines, calendarProfileIds: member.calendarProfileIds, calendarProfileLabels: member.calendarProfileLabels, departureCountsByDay: member.departureCountsByDay, serviceVariants: member.serviceVariants, frequencyBasisStopId: member.frequencyBasisStopId, terminusDecision: member.terminusDecision, sourceRecordIds: member.sourceRecordIds, serviceNote: member.serviceNote })), publicRouteFamilyDecision: row.publicRouteFamilyDecision ?? null })), timetableProvenance: result.provenance?.timetables ?? null };\n  };`;
        bytes = Buffer.from(`${appSource.slice(0, assignmentIndex)}${observer}${appSource.slice(assignmentIndex + assignment.length)}`, 'utf8');
      }
      const extension = path.extname(file).toLowerCase();
      const type = ({ '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.gz': 'application/gzip', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' })[extension] || 'application/octet-stream';
      response.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'content-length': bytes.length, ...(extension === '.mjs' || extension === '.js' ? { 'cache-control': 'no-store' } : {}) });
      response.end(bytes);
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  const baseUrl = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/`));
  });
  browser = await launchAtlasBrowser(chromium, { headless: true });
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const run75AssessmentDate = run75BusManifest.representativeDates?.wednesday || run75BusManifest.snapshotDate;
  assert.match(String(run75AssessmentDate), /^\d{4}-\d{2}-\d{2}$/, 'Run #75 Browser replay must use a source-derived date from its frozen Bus manifest.');
  assert.ok(run75AssessmentDate >= String(enfieldIbusIndex.validFrom).slice(0, 10) && run75AssessmentDate <= String(enfieldIbusIndex.validTo).slice(0, 10), 'Run #75 Browser replay date must fall within the retained iBus evidence validity interval.');
  await page.clock.install({ time: new Date(`${run75AssessmentDate}T12:00:00Z`) });
  const cacheSession = await context.newCDPSession(page);
  await cacheSession.send('Network.setCacheDisabled', { cacheDisabled: true });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('requestfailed', request => failedRequests.push({ url: safeTflUrlForReport(request.url()), error: request.failure()?.errorText || 'unknown' }));
  page.on('response', response => { if (response.status() >= 400) failedResponses.push({ url: safeTflUrlForReport(response.url()), status: response.status() }); });
  page.on('request', request => {
    const url = new URL(request.url());
    if (!['127.0.0.1', 'localhost', 'tile.openstreetmap.org', 'routing.openstreetmap.de', 'api.tfl.gov.uk', 'nominatim.openstreetmap.org'].includes(url.hostname)) externalRequests.push(request.url());
  });
  await page.route('https://nominatim.openstreetmap.org/**', route => {
    const control = activeControl;
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify([{
      lat: String(control.latitude), lon: String(control.longitude), display_name: control.label,
      address: { road: control.label, city: control.label, country: 'United Kingdom' }
    }]) });
  });
  await page.route('https://tile.openstreetmap.org/**', route => route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN48e4TAAWKAskksmNxAAAAAElFTkSuQmCC', 'base64') }));
  await page.route('https://routing.openstreetmap.de/**', route => {
    const url = route.request().url();
    if (url.includes('/table/')) {
      const points = decodeURIComponent(url.split('/').at(-1).split('?')[0]).split(';');
      const nearestControl = activeControl?.assessmentMode === 'nearest';
      const distances = points.map((point, index) => {
        if (!nearestControl) return index ? 100 : 0;
        const [longitude, latitude] = point.split(',').map(Number);
        const key = `${longitude.toFixed(5)},${latitude.toFixed(5)}`;
        if (activeControl?.id === 'waltham-cross-nearest') return index === 0 ? 0 : walthamNearestStopDistances.get(key) ?? 900;
        if (activeControl?.id === 'abbotts-rise-nearest') {
          const [longitude, latitude] = point.split(',').map(Number);
          const [siteLongitude, siteLatitude] = [activeControl.longitude, activeControl.latitude];
          const radians = value => value * Math.PI / 180;
          const dLat = radians(latitude - siteLatitude);
          const dLon = radians(longitude - siteLongitude);
          const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(siteLatitude)) * Math.cos(radians(latitude)) * Math.sin(dLon / 2) ** 2;
          return Math.round(6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 1.25);
        }
        return index === 0 ? 0 : 900;
      });
      const durations = distances.map(distance => Math.round(distance / 1.2));
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ code: 'Ok', distances: [distances], durations: [durations] }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ code: 'Ok', routes: [{ distance: 100, duration: 60, geometry: { type: 'LineString', coordinates: [[-0.03, 51.68], [-0.031, 51.681]] } }] }) });
  });
  await page.route('https://api.tfl.gov.uk/**', route => {
    const replayUrl = new URL(route.request().url());
    const reportUrl = new URL(safeTflUrlForReport(replayUrl.toString()));
    if (activeControl?.id?.startsWith('enfield-')) tflReplayRequests.push({ control: activeControl.id, path: reportUrl.pathname, query: reportUrl.search.slice(1) });
    if (process.env.ATLAS_TFL_REPLAY_CAPTURE && ['tufton', 'grove-road'].includes(activeControl?.id)) {
      const request = route.request();
      const key = canonicalTflReplayKey(request.method(), request.url());
      const queue = recordedTflResponseQueues.get(key) ?? [];
      const captured = queue.shift();
      if (captured) {
        recordedTflResponseQueues.set(key, queue);
        recordedTflReplayCounts.set(key, (recordedTflReplayCounts.get(key) ?? 0) + 1);
        tflReplayRequests.push({ control: activeControl.id, path: reportUrl.pathname, query: reportUrl.search.slice(1), source: 'recorded live TfL response' });
        const headers = { ...(captured.headers ?? {}), 'access-control-allow-origin': '*' };
        return route.fulfill({ status: captured.status, headers, body: Buffer.from(captured.bodyBase64, 'base64') });
      }
      recordedTflReplayMisses.push({ control: activeControl.id, method: request.method(), url: safeTflUrlForReport(request.url()) });
      return route.abort('failed');
    }
    if (process.env.ATLAS_AUDIT_LIVE_TFL === '1' && ['tufton', 'grove-road'].includes(activeControl?.id)) {
      tflReplayRequests.push({ control: activeControl.id, path: reportUrl.pathname, query: reportUrl.search.slice(1), source: 'live TfL' });
      return (async () => {
        const response = await route.fetch({ timeout: 30000 });
        const body = await response.body();
        liveTflCaptures.push({
          control: activeControl.id,
          method: route.request().method(),
          url: route.request().url(),
          status: response.status(),
          headers: Object.fromEntries(['content-type', 'date', 'last-modified', 'etag'].flatMap(name => response.headers()[name] ? [[name, response.headers()[name]]] : [])),
          bodyBase64: body.toString('base64')
        });
        await route.fulfill({ response, body });
      })();
    }
    if (activeControl?.id === 'waltham-cross') {
      const url = new URL(route.request().url());
      let body = [];
      if (url.pathname === '/StopPoint') {
        body = { stopPoints: [{
          id: tflWalthamOperatingFixture.requestedStopPointId,
          naptanId: tflWalthamOperatingFixture.requestedStopPointId,
          commonName: 'Waltham Cross Bus Station', indicator: 'Stop A',
          lat: 51.6851, lon: -0.0341, stopType: 'NaptanPublicBusCoachTram',
          lines: ['217', '317', '327'].map(id => ({ id, name: id }))
        }] };
      } else {
        const timetableMatch = url.pathname.match(/^\/Line\/([^/]+)\/Timetable\/([^/]+)$/);
        if (timetableMatch && decodeURIComponent(timetableMatch[2]) === tflWalthamOperatingFixture.requestedStopPointId) {
          const response = tflWalthamByLine.get(decodeURIComponent(timetableMatch[1]));
          if (response) {
            body = structuredClone(response);
            const stations = body.timetable.routes.flatMap(item => item.stationIntervals.flatMap(pattern => pattern.intervals.map(interval => ({ id: interval.stopId, name: interval.stopId }))));
            body.stations = stations;
            body.stops = stations;
            body.timetable.departureStopId = tflWalthamOperatingFixture.requestedStopPointId;
          }
        }
      }
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    }
    if (activeControl?.id?.startsWith('enfield-') && enfieldFixtures.has(activeControl.id)) {
      const fixture = enfieldFixtures.get(activeControl.id);
      const url = new URL(route.request().url());
      let body = [];
      if (url.pathname === '/StopPoint') body = { stopPoints: fixture.stopPoints };
      else if (url.pathname.endsWith('/Route') && decodeURIComponent(url.pathname.split('/')[2] ?? '').split(',').includes(String(fixture.routeNumber ?? '313'))) body = [fixture.route];
      else if (url.pathname.startsWith(`/Line/${fixture.routeNumber ?? '313'}/Timetable/`)) body = fixture.timetables?.get(decodeURIComponent(url.pathname.split('/').at(-1))) ?? [];
      else if (url.pathname.startsWith(`/Line/${fixture.routeNumber ?? '313'}/Route/Sequence/`)) body = fixture.sequences?.[url.pathname.split('/').at(-1)] ?? [];
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    }
    if (!['chingford', 'grove-road'].includes(activeControl?.id)) return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '[]' });
    const url = new URL(route.request().url());
    let body = [];
    if (url.pathname === '/StopPoint') body = { stopPoints: ['GROVE-P', 'GROVE-N'].map((id, index) => ({ id, naptanId: id, commonName: 'Grove Road', indicator: index ? 'N' : 'P', towards: index ? "Salisbury Hall Sainsbury's" : "Bancroft's School", lat: 51.616596, lon: -0.0117893, stopType: 'NaptanPublicBusCoachTram', lines: [{ id: '657', name: '657' }] })) };
    else if (url.pathname === '/Line/657/Route') body = [chingfordRouteMetadata657];
    else if (url.pathname === '/Line/657/Timetable/GROVE-P') body = chingfordTimetables657['GROVE-P'];
    else if (url.pathname === '/Line/657/Timetable/GROVE-N') body = chingfordTimetables657['GROVE-N'];
    else if (url.pathname.startsWith('/Line/657/Route/Sequence/')) {
      const direction = url.pathname.endsWith('/inbound') ? 'inbound' : 'outbound';
      body = { lineId: '657', direction, stopPointSequences: [{ branchId: direction === 'inbound' ? 2 : 1, serviceType: 'Regular', stopPoint: direction === 'inbound'
        ? [{ naptanId: '657-END' }, { naptanId: 'GROVE-N' }, { naptanId: '657-ORIGIN' }]
        : [{ naptanId: '657-ORIGIN' }, { naptanId: 'GROVE-P' }, { naptanId: '657-END' }] }] };
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  });
  for (const control of controls) {
    activeControl = control;
    const outcome = { label: control.label, assessmentCoordinates: { latitude: control.latitude, longitude: control.longitude } };
    try {
      await page.goto(new URL('atlas/', baseUrl).href, { waitUntil: 'domcontentloaded', timeout: 30000 });
      const servedBuildMarker = await page.locator('body').getAttribute('data-atlas-test-build');
      assert.equal(servedBuildMarker, runtimeIdentity.buildMarker, 'The actual headless review page must identify the application-code fingerprint being served.');
      const servedIdentity = await (await fetch(new URL('__atlas-review/identity', baseUrl))).json();
      assert.equal(servedIdentity.applicationCodeSha256, runtimeIdentity.applicationCodeSha256, 'The runtime identity endpoint and served marker must refer to the same code fingerprint.');
      if (acceptanceVisualDirectory && control.id === 'pipers-lane') {
        await mkdir(acceptanceVisualDirectory, { recursive: true });
        await page.screenshot({ path: path.join(acceptanceVisualDirectory, '01-home-header.png'), fullPage: true });
        const aboutNav = page.locator('button[data-view="about"]');
        await aboutNav.hover();
        const hoverBackground = await aboutNav.evaluate(button => getComputedStyle(button).backgroundColor);
        assert.equal(hoverBackground, 'rgba(0, 0, 0, 0)', `Top navigation hover must stay transparent on the navy shell (got ${hoverBackground}).`);
        await aboutNav.click();
        assert.match(await page.locator('[data-view-panel="about"]').innerText(), /National Public Transport Gazetteer \(NPTG\)/);
        await page.mouse.move(0, 0);
        const navBackgrounds = await page.locator('.app-header nav button').evaluateAll(buttons => buttons.map(button => ({ label: button.innerText, className: button.className, style: button.getAttribute('style'), background: getComputedStyle(button).backgroundColor, focused: document.activeElement === button, hovered: button.matches(':hover'), matchedBackgroundRules: [...document.styleSheets].flatMap(sheet => { try { return [...sheet.cssRules]; } catch { return []; } }).filter(rule => { try { return rule.selectorText && button.matches(rule.selectorText) && rule.style?.background; } catch { return false; } }).map(rule => ({ selector: rule.selectorText, background: rule.style.background, important: rule.style.getPropertyPriority('background') })) })));
        assert.ok(navBackgrounds.every(button => button.background === 'rgba(0, 0, 0, 0)'), `Header navigation buttons must remain transparent outside the orange active underline: ${JSON.stringify(navBackgrounds)}`);
        await page.screenshot({ path: path.join(acceptanceVisualDirectory, '02-about-nptg.png'), fullPage: true });
        await page.locator('button[data-view="modules"]').click();
      }
      const modulesView = page.locator('button[data-view="modules"]');
      if (await modulesView.isVisible()) await modulesView.click();
      await page.locator('.quick-start a[href="#bus"]').click();
      await page.locator('#address').waitFor({ state: 'visible', timeout: 10000 });
      if (acceptanceVisualDirectory && control.id === 'waltham-cross') await page.screenshot({ path: path.join(acceptanceVisualDirectory, '03-step1-initial.png'), fullPage: true });
      await page.locator('#address').fill(control.label);
      await page.locator('#addressForm button[type="submit"]').click();
      if (acceptanceVisualDirectory && control.id === 'waltham-cross') await page.locator('#candidateList button').filter({ hasText: 'Use this result' }).waitFor({ state: 'visible' });
      if (acceptanceVisualDirectory && control.id === 'waltham-cross') await page.screenshot({ path: path.join(acceptanceVisualDirectory, '04-step1-candidate.png'), fullPage: true });
      await page.locator('#candidateList button').filter({ hasText: 'Use this result' }).click();
      if (acceptanceVisualDirectory && control.id === 'waltham-cross') await page.screenshot({ path: path.join(acceptanceVisualDirectory, '05-step2-adjustable-point.png'), fullPage: true });
      const step2Containment = await page.evaluate(() => {
        const panel = document.querySelector('#location-step-card').getBoundingClientRect();
        const map = document.querySelector('#siteMapFrame').getBoundingClientRect();
        const viewportWidth = document.documentElement.clientWidth;
        return { panelRight: panel.right, mapLeft: map.left, mapRight: map.right, viewportWidth, clipped: panel.right > viewportWidth + 1 || map.right > viewportWidth + 1 || (panel.left < map.right && panel.right > map.left && Math.min(panel.bottom, map.bottom) > Math.max(panel.top, map.top)) };
      });
      if (control.id === 'waltham-cross') assert.equal(step2Containment.clipped, false, `Step 2 encroaches on/clips against map: ${JSON.stringify(step2Containment)}`);
      outcome.step2Containment = step2Containment;
      await page.locator('#confirmAssessmentPoint').click();
      if (acceptanceVisualDirectory && control.id === 'waltham-cross') await page.screenshot({ path: path.join(acceptanceVisualDirectory, '06-step1-confirmed-compact-step2.png'), fullPage: true });
      await page.locator('#radius').fill(String(control.radius));
      await page.locator('[data-workflow-step="3"]').click();
      if (control.id === 'waltham-cross') {
        await page.waitForTimeout(100);
        assert.equal(await page.locator('#stops-step').innerText(), 'Assessment settings', 'Stage 3 must identify the assessment settings stage.');
        const radiusState = await page.evaluate(() => ({
          value: Number(document.querySelector('#radius').value),
          hasCircle: window.__ATLAS_BUS_UI__.hasRadiusCircle(),
          circle: window.__ATLAS_BUS_UI__.getRadiusCircleState(),
          canvas: [...document.querySelectorAll('#siteMap .leaflet-overlay-pane canvas')].some(element => {
            const bounds = element.getBoundingClientRect();
            return bounds.width > 0 && bounds.height > 0;
          })
        }));
        assert.equal(radiusState.hasCircle, true, 'The selected radius remains visible on the persistent site map.');
        assert.ok(radiusState.circle, 'The actual Leaflet radius overlay must be inspectable.');
        assert.equal(radiusState.circle.radius, radiusState.value, 'The displayed circle uses the selected assessment radius.');
        assert.equal(radiusState.circle.color.toLowerCase(), '#154a8b', 'The persistent assessment radius uses the approved supporting blue.');
        assert.equal(radiusState.canvas, true, 'The Leaflet canvas that renders the persistent radius must be visible.');
        const circleBounds = radiusState.circle.bounds;
        const mapBounds = radiusState.circle.viewBounds;
        const fitsMap = circleBounds.south >= mapBounds.south && circleBounds.west >= mapBounds.west && circleBounds.north <= mapBounds.north && circleBounds.east <= mapBounds.east;
        assert.equal(fitsMap, true, `The map did not fit the selected radius: ${JSON.stringify(radiusState)}`);
        outcome.persistentRadius = radiusState;
      }
      if (acceptanceVisualDirectory && control.id === 'waltham-cross') await page.screenshot({ path: path.join(acceptanceVisualDirectory, '07-settings-visible-radius.png'), fullPage: true });
      await page.locator('[data-workflow-step="4"]').click();
      if (acceptanceVisualDirectory && control.id === 'waltham-cross') await page.screenshot({ path: path.join(acceptanceVisualDirectory, '08-run-assessment.png'), fullPage: true });
      if (control.id === 'waltham-cross') assert.equal(await page.locator('#stops-step').innerText(), 'Run assessment', 'Stage 4 must identify the run-assessment stage.');
      assert.equal(await page.locator('#findStops').isEnabled(), true, 'Normal workflow did not enable Bus assessment after confirming the site.');
      await page.locator(control.assessmentMode === 'nearest' ? '#findNearestStops' : '#findStops').click();
      await page.locator('#taskStatusMessage').waitFor({ state: 'visible', timeout: 180000 });
      const continueStaged = page.locator('#assessmentScope button').filter({ hasText: 'Continue full assessment' });
      await page.waitForFunction(() => {
        const phase = document.querySelector('#taskStatus')?.dataset.phase;
        const terminal = ['complete', 'partial', 'unavailable'].includes(phase);
        const staged = [...document.querySelectorAll('#assessmentScope button')].some(button => button.textContent.includes('Continue full assessment'));
        return terminal || staged;
      }, undefined, { timeout: 180000 });
      if (await continueStaged.count()) await continueStaged.click();
      try {
        await page.waitForFunction(() => ['complete', 'partial', 'unavailable'].includes(document.querySelector('#taskStatus')?.dataset.phase), undefined, { timeout: 180000 });
      } catch (error) {
        const lastStatus = await page.evaluate(() => ({
          phase: document.querySelector('#taskStatus')?.dataset.phase || null,
          message: document.querySelector('#taskStatusMessage')?.textContent?.trim() || null,
          busy: document.querySelector('#taskStatus')?.getAttribute('aria-busy') || null,
          stagedScopeVisible: document.querySelector('#assessmentScope')?.hidden === false
        }));
        throw new Error(`${error.message}; last normal-workflow state: ${JSON.stringify(lastStatus)}`);
      }
      outcome.assessmentParameters = {
        selectionMode: control.assessmentMode === 'nearest' ? 'nearest-stop-group' : 'radius',
        requestedRadiusMetres: control.radius,
        effectiveRadiusMetres: control.assessmentMode === 'nearest' ? null : control.radius
      };
      outcome.assessedStopRows = await page.locator('#evidenceRows tr[data-stop-id]').evaluateAll(rows => rows.map(row => ({
        id: row.dataset.stopId,
        name: row.querySelector('[data-label="Stop name"]')?.innerText.trim() || '',
        walking: row.querySelector('[data-label="Walking distance / time"]')?.innerText.trim() || ''
      })));
      if (control.id === 'waltham-cross') {
        assert.equal(await page.locator('#taskStatus').isVisible(), true, 'The completed progress card must remain visible with Results.');
        const expectedWalthamStatus = 'Assessment execution complete · source or routing checks incomplete';
        assert.equal(await page.locator('#taskStatusMessage').innerText(), expectedWalthamStatus, 'Waltham retains the incomplete state while exact route/stop source checks require review.');
        assert.equal(await page.locator('#stopStatus').isHidden(), true, 'The completed assessment must not repeat review wording in the adjacent callout.');
        const reviewBadge = (await page.locator('#taskStatusReviewBadge').innerText()).trim();
        const cardReviewCount = Number(reviewBadge.match(/^([0-9]+) items? require review$/)?.[1] || 0);
        assert.ok(cardReviewCount > 0, 'The frozen Waltham review case must show its review count in the completion card.');
        assert.equal(await page.locator('#resultFreshness').innerText(), expectedWalthamStatus, 'Results freshness must agree with unresolved Waltham source checks without repeating the review count.');
        const sourceReviewBadge = await page.locator('#sourceReviewBadge').evaluate(element => ({
          text: element.innerText.trim(),
          topics: Number(element.dataset.topicCount || 0),
          records: Number(element.dataset.recordCount || 0)
        }));
        const sourceReviewCount = sourceReviewBadge.records;
        const sourceReviewTopicCount = sourceReviewBadge.topics;
        assert.equal(cardReviewCount, sourceReviewCount, 'The progress card must agree with the Sources & Checks review count.');
        assert.ok(sourceReviewTopicCount > 0 || sourceReviewCount === 0, 'Sources & Checks must report distinct topics separately from underlying evidence records.');
        const desktopLayout = await page.locator('#taskStatus').evaluate(element => ({
          cardWidth: element.clientWidth, cardScrollWidth: element.scrollWidth,
          stages: [...element.querySelectorAll('.task-stages li')].map(stage => ({ label: stage.textContent.trim(), width: stage.clientWidth, scrollWidth: stage.scrollWidth, whiteSpace: getComputedStyle(stage).whiteSpace }))
        }));
        assert.ok(desktopLayout.cardWidth > 0 && desktopLayout.cardScrollWidth <= desktopLayout.cardWidth + 1, `Desktop progress card overflows: ${JSON.stringify(desktopLayout)}`);
        assert.ok(desktopLayout.stages.every(stage => stage.whiteSpace === 'nowrap' && stage.scrollWidth <= stage.width + 1), `Desktop stage labels wrap or overlap: ${JSON.stringify(desktopLayout.stages)}`);
        const screenshotDirectory = process.env.ATLAS_PROGRESS_SCREENSHOT_DIR ? path.resolve(process.env.ATLAS_PROGRESS_SCREENSHOT_DIR) : null;
        if (screenshotDirectory) {
          await mkdir(screenshotDirectory, { recursive: true });
          await page.locator('#taskStatus').screenshot({ path: path.join(screenshotDirectory, 'assessment-progress-desktop.png') });
        }
        await page.setViewportSize({ width: 390, height: 844 });
        const narrowLayout = await page.locator('#taskStatus').evaluate(element => ({
          cardWidth: element.clientWidth, cardScrollWidth: element.scrollWidth,
          stages: [...element.querySelectorAll('.task-stages li')].map(stage => ({ label: stage.textContent.trim(), width: stage.clientWidth, scrollWidth: stage.scrollWidth, whiteSpace: getComputedStyle(stage).whiteSpace }))
        }));
        assert.ok(narrowLayout.cardWidth > 0 && narrowLayout.cardScrollWidth <= narrowLayout.cardWidth + 1, `Narrow progress card overflows: ${JSON.stringify(narrowLayout)}`);
        assert.equal(narrowLayout.stages.length, 5, 'Narrow progress card must retain all five assessment stages.');
        assert.ok(narrowLayout.stages.every(stage => stage.whiteSpace === 'nowrap' && stage.scrollWidth <= stage.width + 1), `Narrow stage labels wrap or overlap: ${JSON.stringify(narrowLayout.stages)}`);
        if (screenshotDirectory) await page.locator('#taskStatus').screenshot({ path: path.join(screenshotDirectory, 'assessment-progress-narrow.png') });
        await page.setViewportSize({ width: 1440, height: 1000 });
        outcome.progressCardVisualChecks = { completedLabel: expectedWalthamStatus, reviewBadge, duplicateCallout: false, desktopStages: desktopLayout.stages, narrowStages: narrowLayout.stages, screenshotsCaptured: Boolean(screenshotDirectory) };
        if (acceptanceVisualDirectory) await page.screenshot({ path: path.join(acceptanceVisualDirectory, '09-step5-complete-desktop.png'), fullPage: true });
      }
      if (control.assessmentMode === 'nearest') {
        const modeLabel = (await page.locator('#assessmentModeSummary').innerText()).trim();
        assert.match(modeLabel, /^Nearest stop group · /, 'Nearest results must identify the selected logical stop-group mode.');
        assert.doesNotMatch(modeLabel, /radius|\b700\s*m\b/i, 'Nearest results must not imply that a configured radius selected the stop group.');
        const evidenceSummary = (await page.locator('#evidenceSummary').innerText()).trim();
        const assessedStopCount = Number(evidenceSummary.match(/([0-9]+) assessed\b/)?.[1] || evidenceSummary.match(/([0-9]+) stops? assessed\b/)?.[1] || 0);
        assert.ok(assessedStopCount > 0, `Nearest assessment must report an assessed stop population: ${evidenceSummary}`);
        outcome.nearestModeLabel = modeLabel;
        outcome.evidenceSummary = evidenceSummary;
        outcome.assessedStopCount = assessedStopCount;
        outcome.assessedStopRows = await page.locator('#evidenceRows tr[data-stop-id]').evaluateAll(rows => rows.map(row => ({ id: row.dataset.stopId, name: row.querySelector('[data-label="Stop name"]')?.innerText.trim() || '', walking: row.querySelector('[data-label="Walking distance / time"]')?.innerText.trim() || '' })));
        if (control.id === 'waltham-cross-nearest') {
        assert.deepEqual(outcome.assessedStopRows.map(stop => stop.id).sort(), ['210021703420', '210021703425', '210021703430', '210021703435', '210021703440'].sort(), 'Waltham nearest assessment must retain the Product Owner-confirmed five-stop Bus Station logical group.');
        assert.ok(outcome.assessedStopRows.every(stop => Number(stop.walking.match(/[0-9]+/g)?.[0]) >= 510 && Number(stop.walking.match(/[0-9]+/g)?.[0]) <= 561), 'Waltham nearest stop walking distances must match the Product Owner-reported 510–561 m range.');
        }
        if (acceptanceVisualDirectory) await page.screenshot({ path: path.join(acceptanceVisualDirectory, 'nearest-step5-results.png'), fullPage: true });
      }
      if (process.env.ATLAS_C4_TRACE_OPERATOR_STAGES === '1' && control.id.startsWith('enfield-')) {
        const tracedRoute = control.id === 'enfield-313-e2e' ? '313' : '329';
        outcome.operatorStageTrace = await page.evaluate(route => window.__ATLAS_C4_OPERATOR_TRACE__?.(route) ?? null, tracedRoute);
        assert.ok(outcome.operatorStageTrace, 'Production assessment result was not exposed to the test-only C4 trace observer.');
      }
      if (process.env.ATLAS_C4_TRACE_OPERATOR_STAGES === '1' && ['waltham-cross', 'waltham-cross-nearest'].includes(control.id)) {
        if (control.id === 'waltham-cross') {
          outcome.route66Trace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('66') ?? null);
          assert.ok(outcome.route66Trace, 'Production assessment result was not exposed to the test-only route-66 trace observer.');
          outcome.route279Trace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('279', '210021703425') ?? null);
          assert.ok(outcome.route279Trace, 'Production assessment result was not exposed to the test-only route-279 trace observer.');
          outcome.route217Trace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('217', '210021703420') ?? null);
          outcome.route317Trace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('317', '210021703420') ?? null);
          outcome.route327Trace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('327', '210021703420') ?? null);
        outcome.route13Trace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('13', '210021703430') ?? null);
        outcome.route15Trace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('15', '210021703430') ?? null);
        outcome.route16Trace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('16', '210021703430') ?? null);
        outcome.route16CTrace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('16C', '210021703430') ?? null);
        outcome.route212Trace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('212', '210021703430') ?? null);
        }
        outcome.route242Trace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('242') ?? null);
      }
      if (process.env.ATLAS_C4_TRACE_OPERATOR_STAGES === '1' && control.id === 'abbotts-rise-nearest') {
        outcome.routeTraces = {};
        for (const route of control.focusRoutes) {
          outcome.routeTraces[route] = {};
          for (const stopId of ['210021303500', '210021309320']) {
            outcome.routeTraces[route][stopId] = await page.evaluate(({ route, stopId }) => window.__ATLAS_C4_OPERATOR_TRACE__?.(route, stopId) ?? null, { route, stopId });
          }
        }
      }
      if (process.env.ATLAS_C4_TRACE_OPERATOR_STAGES === '1' && control.id === 'pipers-lane') {
        outcome.pipers230StageTrace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('230') ?? null);
        assert.ok(outcome.pipers230StageTrace, 'Production assessment result was not exposed to the test-only Pipers route-230 trace observer.');
      }
      if (process.env.ATLAS_C4_TRACE_OPERATOR_STAGES === '1' && control.id === 'wycliffe-stonehouse') {
        outcome.route64Trace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('64') ?? null);
        outcome.route65Trace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('65', '1600GLA90863') ?? null);
        assert.ok(outcome.route64Trace && outcome.route65Trace, 'Wycliffe route 64/65 production evidence trace is unavailable.');
        const route65PlannerRow = outcome.route65Trace.plannerRows.find(row => row.routeNumber === '65' && row.directionFamily === 'gtfs:0');
        assert.equal(route65PlannerRow?.frequencyBasisStopId, '1600GLA90863', 'Route 65 frequency must remain based on the selected Merrywalks stop.');
        assert.deepEqual([route65PlannerRow?.canonicalCounts?.monday, route65PlannerRow?.canonicalCounts?.saturday, route65PlannerRow?.canonicalCounts?.sunday], [12, 12, 5], 'Route 65 unified public row must retain the full observed Run #75 daily population without dropping a path group.');
        const route65Monday = route65PlannerRow?.canonicalSamples?.monday ?? [];
        assert.equal(route65Monday.length, 12, 'Route 65 Monday source evidence count must equal the displayed canonical population.');
        assert.equal(new Set(route65Monday.map(item => item.minute)).size, route65Monday.length, 'Route 65 must not double-count same-minute departures across source paths.');
        const route65SourceCounts = Object.values(Object.groupBy(route65Monday, item => item.sourceRecordId)).map(entries => entries.length).sort((left, right) => left - right);
        assert.deepEqual(route65SourceCounts, [3, 4, 5], 'Route 65 must retain each of its three distinct same-operator path populations.');
        assert.match(route65PlannerRow?.serviceNote ?? '', /Intermediate stop patterns vary, including .+/i, 'Route 65 unified presentation must name source-supported intermediate pattern variations.');
      }
      if (process.env.ATLAS_C4_TRACE_OPERATOR_STAGES === '1' && control.id === 'pearcroft-route65') {
        outcome.pearcroftRoute65Trace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('65', '1600GLS313') ?? null);
        assert.ok(outcome.pearcroftRoute65Trace?.normalizedServiceSummaries?.length >= 2, 'Pearcroft Route 65 trace must retain separate source summaries at StopPoint 1600GLS313.');
      }
      if (process.env.ATLAS_C4_TRACE_OPERATOR_STAGES === '1' && control.id === 'pe1') {
        outcome.pe1202StageTrace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('202') ?? null);
        assert.ok(outcome.pe1202StageTrace, 'Production assessment result was not exposed to the test-only PE1 route-202 trace observer.');
        outcome.pe1x4StageTrace = await page.evaluate(() => window.__ATLAS_C4_OPERATOR_TRACE__?.('X4') ?? null);
      }
      const serviceTable = page.locator('.bus-service-summary');
      const wrap = serviceTable.locator('xpath=ancestor::div[contains(@class,"table-wrap")]');
      const scroll = await wrap.evaluate(element => ({ client: element.clientWidth, scroll: element.scrollWidth }));
      assert.ok(scroll.scroll <= scroll.client + 1, `Bus Service Summary has horizontal overflow (${scroll.scroll}px > ${scroll.client}px).`);
      const pageWidth = await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
      assert.ok(pageWidth.scroll <= pageWidth.client + 1, `Normal planner page has horizontal overflow (${pageWidth.scroll}px > ${pageWidth.client}px).`);
      const sourceHeader = serviceTable.locator('thead th').last();
      assert.equal(await sourceHeader.innerText(), 'Source', 'Source must remain the final planner-facing column.');
      const sourceRows = serviceTable.locator('tbody tr:not(.service-note) td[data-label="Source"]');
      const rowCount = await sourceRows.count();
      assert.ok(rowCount > 0, 'Normal rendered Bus assessment has no service rows.');
      if (control.id === 'waltham-cross') {
        const routeCheckbox = page.getByRole('checkbox', { name: 'Include route 242', exact: true }).first();
        await routeCheckbox.scrollIntoViewIfNeeded();
        if (acceptanceVisualDirectory) await routeCheckbox.locator('xpath=ancestor::tr[1]').screenshot({ path: path.join(acceptanceVisualDirectory, '10-route242-checkbox-before.png') });
        await routeCheckbox.focus();
        const routeControl = await routeCheckbox.elementHandle();
        const routeBefore = await page.evaluate(() => ({ y: window.scrollY, stage: document.body.dataset.busWorkflowStage, count: document.querySelector('#evidenceSummary').innerText, wording: document.querySelector('#assessmentWording').innerText }));
        await routeCheckbox.uncheck();
        const routeAfter = await page.evaluate(element => ({ y: window.scrollY, stage: document.body.dataset.busWorkflowStage, focused: document.activeElement === element, count: document.querySelector('#evidenceSummary').innerText, wording: document.querySelector('#assessmentWording').innerText }), routeControl);
        assert.ok(Math.abs(routeAfter.y - routeBefore.y) <= 2, `Route checkbox changed page scroll by ${routeAfter.y - routeBefore.y}px.`);
        assert.equal(routeAfter.stage, routeBefore.stage, 'Route selection must not navigate the workflow stage.');
        assert.equal(routeAfter.focused, true, 'Route checkbox focus must remain on the interacted control.');
        if (acceptanceVisualDirectory) await routeCheckbox.locator('xpath=ancestor::tr[1]').screenshot({ path: path.join(acceptanceVisualDirectory, '11-route242-checkbox-after.png') });
        assert.notEqual(routeAfter.count, routeBefore.count, 'Selected service count must update after route exclusion.');
        assert.notEqual(routeAfter.wording, routeBefore.wording, 'Assessment Summary wording must update after route exclusion.');
        await routeCheckbox.check();
        const routeRestored = await page.evaluate(element => ({ y: window.scrollY, stage: document.body.dataset.busWorkflowStage, focused: document.activeElement === element }), routeControl);
        assert.ok(Math.abs(routeRestored.y - routeAfter.y) <= 2, 'Restoring the route must not move the page.');
        assert.equal(routeRestored.stage, routeBefore.stage, 'Restoring a route must not navigate the workflow stage.');
        assert.equal(routeRestored.focused, true, 'Route checkbox focus must remain after re-inclusion.');
        const stopCheckbox = page.locator('#evidenceRows input[type=checkbox]').first();
        await stopCheckbox.scrollIntoViewIfNeeded();
        await stopCheckbox.focus();
        const stopControl = await stopCheckbox.elementHandle();
        const stopBefore = await page.evaluate(() => ({ y: window.scrollY, count: document.querySelector('#evidenceSummary').innerText }));
        await stopCheckbox.uncheck();
        const stopAfter = await page.evaluate(element => ({ y: window.scrollY, focused: document.activeElement === element, count: document.querySelector('#evidenceSummary').innerText }), stopControl);
        assert.ok(Math.abs(stopAfter.y - stopBefore.y) <= 2, `Stop checkbox changed page scroll by ${stopAfter.y - stopBefore.y}px.`);
        assert.equal(stopAfter.focused, true, 'Stop checkbox focus must remain on the interacted control.');
        await stopCheckbox.check();
        assert.equal(await page.evaluate(element => document.activeElement === element, stopControl), true, 'Stop checkbox focus must remain after re-inclusion.');
      }
      const sourceSamples = [];
      for (const index of [...new Set([0, Math.floor((rowCount - 1) / 2), rowCount - 1])]) {
        const cell = sourceRows.nth(index);
        await cell.scrollIntoViewIfNeeded();
        const visible = await cell.evaluate(element => {
          const panel = element.closest('.table-wrap').getBoundingClientRect();
          const bounds = element.getBoundingClientRect();
          return { left: bounds.left >= panel.left - 1, right: bounds.right <= panel.right + 1, text: element.innerText.trim() };
        });
        assert.ok(visible.left && visible.right, `Source cell at table row ${index + 1} is not horizontally visible.`);
        sourceSamples.push({ row: index + 1, ...visible });
      }
      const technical = page.locator('#developerDiagnostics');
      assert.equal(await technical.getAttribute('hidden') !== null, true, 'Developer diagnostics must be absent from ordinary planner mode.');
      await page.locator('details > summary').filter({ hasText: /Sources\s*&\s*Checks/i }).click();
      const normalChecksText = await page.locator('#plannerChecks').innerText();
      const sourceReviewBadge = await page.locator('#sourceReviewBadge').evaluate(element => ({
        text: element.innerText.trim(),
        topics: Number(element.dataset.topicCount || 0),
        records: Number(element.dataset.recordCount || 0)
      }));
      assert.ok((sourceReviewBadge.topics > 0 && sourceReviewBadge.records > 0) || /No review items/.test(sourceReviewBadge.text), `Sources & Checks did not expose distinct topic and evidence counts: ${sourceReviewBadge.text}`);
      if (sourceReviewBadge.topics > 0) {
        assert.ok(sourceReviewBadge.topics <= sourceReviewBadge.records, 'topic count cannot exceed its evidence-record count');
      }
      if (control.id === 'waltham-cross') assert.match(normalChecksText, /Result:\s*Assessment execution complete · source or routing checks incomplete/, 'Sources & Checks must retain the same partial state as the Waltham result badge and progress card.');
      if (control.id === 'waltham-cross') {
        const expectedFreshness = expectedRun75FreshnessQualification(run75BusManifest, run75AssessmentDate);
        if (expectedFreshness) assert.ok(normalChecksText.includes(expectedFreshness), `Sources & Checks must reflect Run #75 manifest freshness: ${expectedFreshness}.`);
        else assert.doesNotMatch(normalChecksText, /The national bus timetable snapshot is \d+ days old|has no recorded preparation date/, 'The exact Run #75 manifest is inside its declared refresh window.');
        assert.match(normalChecksText, /Transport for London bus stop records were returned for this location/);
        assert.match(normalChecksText, /Other routes and stops continue to use their national timetable source/);
        assert.match(normalChecksText, /How timetable periods and frequency ranges are used/);
        assert.match(normalChecksText, /Bus Station — Stop [A-Z]/, 'collapsed review topics use the assessed physical bus stop name and indicator');
        assert.doesNotMatch(normalChecksText, /\bBODS\b|\bTNDS\b|\bTfL\b|\bOSRM\b|\bNPTG\b|StopPoint\s+\d|210021703\d{3}/i, 'normal Sources & Checks hides system acronyms and numeric stop identities');
        assert.doesNotMatch(normalChecksText, /national-primary|operating-period\/frequency evidence|exact scheduled journeys/i);
      }
      if (acceptanceVisualDirectory && control.id === 'waltham-cross') await page.locator('#sourceChecksDetails').screenshot({ path: path.join(acceptanceVisualDirectory, '12-sources-checks.png') });
      if (acceptanceVisualDirectory && control.id === 'waltham-cross') {
        await page.locator('#plannerChecks > ul li > details').evaluateAll(elements => elements.forEach(element => { element.open = true; }));
        await page.locator('#sourceChecksDetails').screenshot({ path: path.join(acceptanceVisualDirectory, '12-sources-checks-explained.png') });
        await page.locator('#plannerChecks > ul li > details').evaluateAll(elements => elements.forEach(element => { element.open = false; }));
      }
      await page.locator('#plannerChecks details').evaluateAll(elements => elements.forEach(element => { element.open = true; }));
      const checksText = await page.locator('#plannerChecks').innerText();
      if (control.id === 'waltham-cross') {
        assert.match(checksText, /What happened\?/);
        assert.match(checksText, /Effect on this assessment/);
        assert.match(checksText, /What to do/);
        assert.match(checksText, /The displayed frequency for Routes 217, 317, 327 is based on timetable evidence at Bus Station — Stop [A-Z]/);
        assert.match(checksText, /These additional Transport for London timetable checks found no matching information for some bus stops/);
        assert.match(checksText, /Technical evidence and source references/);
        assert.match(checksText, /exact bus stop identifier: 210021703440/);
      }
      await page.locator('#plannerChecks details').evaluateAll(elements => elements.forEach(element => { element.open = false; }));
      outcome.sourcesAndChecks = normalChecksText;
      outcome.expandedSourcesAndChecks = checksText;
      outcome.sourceReviewBadge = sourceReviewBadge.text;
      outcome.sourceReviewTopicCount = sourceReviewBadge.topics;
      outcome.sourceReviewRecordCount = sourceReviewBadge.records;
      const resultFreshnessText = await page.locator('#resultFreshness').innerText();
      if (/0 evidence items? need review/i.test(resultFreshnessText)) {
        assert.doesNotMatch(checksText, /review (?:the affected )?service evidence before formal use|review the incomplete evidence before formal use/i,
          'A zero-review/complete status must not coexist with a material review-before-use instruction in Points to note.');
      }


      assert.doesNotMatch(checksText, /SpecialDaysOperation|TNDS .*special dates require review/i, 'Sources and checks exposes raw per-service special-day warnings.');
      const rendered = await serviceTable.locator('tbody tr:not(.service-note)').evaluateAll(rows => rows.map(row => Object.fromEntries([...row.querySelectorAll('td[data-label]')].map(cell => [cell.dataset.label, cell.innerText.replace(/\s+/g, ' ').trim()]))));
      outcome.renderedRows = rendered;
      if (control.id === 'long-lane-route203') {
        const route203Rows = rendered.filter(row => row.Route === '203');
        assert.equal(route203Rows.length, 2, 'Long Lane must show both Route 203 directions.');
        const staines = route203Rows.find(row => /Staines|Elmsleigh/i.test(row['Direction / main service pattern']));
        const hounslow = route203Rows.find(row => /Hounslow/i.test(row['Direction / main service pattern']));
        assert.ok(staines && hounslow, 'Route 203 planner rows must expose their direction-specific destinations.');
        assert.match(staines['Principal locations'], /Ashford Hospital Entrance.*Stanwell.*Ashford.*Staines|Stanwell.*Ashford Hospital Entrance.*Ashford.*Staines/i);
        assert.match(hounslow['Principal locations'], /East Bedfont.*Hatton.*Hatton Cross.*Cranford.*Hounslow West.*Hounslow/i);
        for (const row of [staines, hounslow]) {
          assert.doesNotMatch(row['Typical frequency'], /Sat:\s*Typically every ~5\s*mins|Sun:\s*Typically every ~5\s*mins/i, 'Route 203 weekend frequencies must not be driven by isolated short gaps.');
          assert.match(row['Typical frequency'], /Sat:\s*(?:Typically )?every ~2[0-9](?:\s*[–-]\s*(?:2[0-9]|30))?\s*mins/i, 'Route 203 Saturday must show the representative 20–30 minute cadence.');
          assert.match(row['Typical frequency'], /Sun:\s*(?:Typically )?every ~(?:2[5-9]|30)(?:\s*[–-]\s*30)?\s*mins/i, 'Route 203 Sunday must show the representative near-30-minute cadence.');
        }
        assert.doesNotMatch(`${staines['Principal locations']} ${hounslow['Principal locations']}`, /See route origin \/ destination|Unresolved/i);
        outcome.route203BrowserRows = route203Rows;
        const route555Hatton = rendered.find(row => row.Route === '555' && /Hatton Cross/i.test(row['Direction / main service pattern'] || ''));
        const routeN555Rows = rendered.filter(row => row.Route === 'N555');
        assert.ok(route555Hatton, 'Long Lane must present the dominant Route 555 pattern towards Hatton Cross.');
        assert.match(route555Hatton['Typical frequency'], /30[–-]40 mins/i, 'Route 555 frequency at the assessed stop must include the proven Hatton Cross short-working departures.');
        assert.doesNotMatch(route555Hatton['Direction / main service pattern'], /Heathrow Central/i, 'the combined stop frequency must not imply that every journey continues to Heathrow Central.');
        assert.ok(routeN555Rows.length >= 2, 'The frozen open-ended TNDS N555 record remains visible in both passenger directions.');
        outcome.longLane555 = { route555Hatton, n555Rows: routeN555Rows };
      }
      const renderedServiceNotes = await serviceTable.locator('tbody tr.service-note').allInnerTexts();
      outcome.renderedServiceNotes = renderedServiceNotes;
      if (control.id === 'abbotts-rise-nearest') {
        if (process.env.ATLAS_C4_TRACE_OPERATOR_STAGES === '1') {
        const route25Trace = outcome.routeTraces?.['25'] ?? {};
        const families25 = Object.values(route25Trace).flatMap(trace => trace?.terminalRows ?? [])
          .filter(row => row.publicRouteFamilyDecision?.memberRouteNumbers?.includes('25B'));
        const family25B = families25.flatMap(row => row.routeFamilyMembers ?? []).find(member => member.routeNumber === '25B');
        assert.ok(family25B, 'Route 25B must remain a structured member of the proven Route 25 family.');
        assert.equal(family25B.departureCountsByDay?.monday, 5, 'The Route 25B family member must retain the five distinct weekday endpoint trips.');
        assert.equal(family25B.departureCountsByDay?.saturday, 3, 'The Route 25B family member must retain three Saturday endpoint trips.');
        assert.equal(family25B.departureCountsByDay?.sunday, 0, 'Route 25B must not imply Sunday availability.');
        assert.equal(family25B.sourceRecordIds?.length, 2, 'Both Route 25B destination patterns must remain in the family member provenance.');
        const family25BVariants = new Map((family25B.serviceVariants ?? []).map(variant => [variant.destination, variant.departureCountsByDay]));
        assert.deepEqual(family25BVariants.get('Station Road'), { monday: 2, tuesday: 2, wednesday: 2, thursday: 2, friday: 2, saturday: 2, sunday: 0 },
          'The Station Road child pattern must retain its own 2 weekday / 2 Saturday departures.');
        assert.deepEqual(family25BVariants.get("Sainsbury's"), { monday: 3, tuesday: 3, wednesday: 3, thursday: 3, friday: 3, saturday: 1, sunday: 0 },
          'The Sainsbury’s child pattern must retain its own 3 weekday / 1 Saturday departures.');
        const family25Cs = [...new Map(Object.values(route25Trace).flatMap(trace => trace?.terminalRows ?? [])
          .flatMap(row => row.routeFamilyMembers ?? []).filter(member => member.routeNumber === '25C')
          .map(member => [`${member.origin}|${member.destination}|${(member.sourceRecordIds ?? []).join('|')}`, member])).values()];
        assert.equal(family25Cs.length, 2, 'Both Route 25C directions must remain separate structured family members.');
        assert.ok(family25Cs.every(member => member.departureCountsByDay?.monday === 1
          && member.departureCountsByDay?.saturday === 0 && member.departureCountsByDay?.sunday === 0),
        'Each Route 25C direction must retain its single weekday journey and no weekend service.');
        assert.ok(family25Cs.every(member => member.serviceVariants?.length === 1
          && Object.values(member.serviceVariants[0].departureCountsByDay).filter(count => count > 0).length === 5),
        'Each Route 25C direction must retain its own destination and weekday-only population.');
        }
        assert.match(renderedServiceNotes.join(' '), /Route 25B also serves .*Station Road: Mon-Fri: 2 journeys\/day; Sat: 2 journeys\/day;.*Sainsbury's: Mon-Fri: 3 journeys\/day; Sat: 1 journey\/day; no Sunday service/i,
          'The family note must preserve each Route 25B destination-specific population separately from the principal Route 25 service.');
        assert.match(renderedServiceNotes.join(' '), /route 25C .*Mon-Fri: 1 journey\/day; no weekend service/i,
          'The family note must disclose the materially limited Route 25C weekday-only service.');
        assert.match(renderedServiceNotes.join(' '), /route 25C (?:also serves|operates to) Harlow Town Centre Temp Bus Station \(Mon-Fri: 1 journey\/day; no weekend service\)/i,
          'The family note must retain Route 25C’s distinct one-per-weekday Harlow journey even though its destination overlaps the Route 25 principal corridor.');
        const route35Rows = rendered.filter(row => row.Route === '35');
        assert.equal(route35Rows.length, 2, 'Run #75 must retain both Route 35 public directions.');
        const route35Stortford = route35Rows.find(row => /Bishops Stortford Interchange/i.test(row['Direction / main service pattern']));
        const route35Hertford = route35Rows.find(row => /Hertford Bus Station/i.test(row['Direction / main service pattern']));
        assert.ok(route35Stortford && route35Hertford, 'Route 35 directions must remain distinct and correctly headed.');
        assert.match(route35Stortford['Operating period at stop'], /06:21/);
        assert.match(route35Hertford['Operating period at stop'], /06:30.*20:03/);
        assert.ok(renderedServiceNotes.some(note => /Route 35 journeys operate from St Margaret's Railway Station/i.test(note)), 'The short-origin note must identify St Margaret\'s as an origin, not as a destination.');
        const route35cRows = rendered.filter(row => row.Route === '35C');
        assert.equal(route35cRows.length, 2, 'Abbotts Rise must retain both public Route 35C directions.');
        const toBirchwood = route35cRows.find(row => /Birchwood High School/i.test(row['Direction / main service pattern']));
        assert.ok(toBirchwood, 'Abbotts Rise must retain the Route 35C direction towards Birchwood High School.');
        assert.match(toBirchwood['Typical frequency'], /Mon-Fri: 3 journeys\/day/, 'Run #75 must retain all three published weekday journeys for this direction.');
        assert.doesNotMatch(`${toBirchwood['Typical frequency']} ${toBirchwood['Operating period at stop']} ${renderedServiceNotes.join(' ')}`, /School-day journeys only/i, 'A school-named destination alone must not qualify all three journeys as school-day-only.');
        assert.match(checksText, /Route 35C.*no journey-level calendar evidence/i, 'Sources & Checks must retain the unresolved school/term calendar source label.');
        const route35b = control.focusRoutes.includes('35B') ? rendered.filter(row => row.Route === '35B') : [];
        assert.equal(route35b.length, 0, 'Route 35B terminating at Abbotts Rise must not be advertised as a departing service.');
        assert.match(renderedServiceNotes.join(' '), /Route 35B also serves Abbotts Rise \(terminating arrivals only; no departures from this stop\)/i,
          'The subordinate family note must disclose that Route 35B calls are terminating arrivals, not useful departing service from Abbotts Rise.');
        const route35bTrace = outcome.routeTraces?.['35B']?.['210021303500'];
        if (route35bTrace) {
          assert.equal(route35bTrace.plannerRows.length, 0, 'Arrival-only Route 35B must have no planner departure row.');
          assert.ok(route35bTrace.composedServices.every(service => service.destination === 'Abbotts Rise'
            && ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].every(day => service.selectedStopCounts?.[day] === 1)),
          'Run #75 retains the six scheduled Route 35B terminal arrival calls in source evidence while excluding them from boardable planner departures.');
        }
      }
      if (control.id === 'long-lane-route203') {
        assert.match(renderedServiceNotes.join(' '), /Less frequent journeys continue beyond Hatton Cross[^.]*Heathrow Central/i, 'the less-frequent Heathrow Central extension must remain disclosed in the route note.');
        assert.doesNotMatch(renderedServiceNotes.join(' '), /Short workings:\s*Some route 555 journeys operate to Hatton Cross/i, 'the dominant Hatton Cross pattern must not be redundantly described as a short-working note.');
        assert.doesNotMatch(renderedServiceNotes.join(' '), /Short workings:\s*Some route 555 journeys operate to Heathrow Central/i, 'the Heathrow Central extension must not be mislabeled as a short working.');
      }
      const byRoute = new Map();
      for (const row of rendered) {
        const route = row.Route || '';
        byRoute.set(route, [...(byRoute.get(route) ?? []), row]);
      }
      const duplicatePresentations = [...byRoute].flatMap(([route, rows]) => {
        const keys = rows.map(row => [row['Direction / main service pattern'], row['Principal locations'], row['Typical frequency']].join('|').toLowerCase().replace(/\s+/g, ' ').trim());
        return new Set(keys).size !== keys.length ? [route] : [];
      });
      assert.equal(duplicatePresentations.length, 0, `Normal planner shows visually duplicate rows for routes ${duplicatePresentations.join(', ')}.`);
      const unexplainedMultiRows = [...byRoute].filter(([, rows]) => rows.length > 2 && rows.some(row => !row['Direction / main service pattern'] || !row['Principal locations']));
      assert.equal(unexplainedMultiRows.length, 0, `Routes with more than two rows need visible direction and principal-branch labels: ${unexplainedMultiRows.map(([route]) => route).join(', ')}.`);
      await page.locator('#goToExportBottom').click();
      await page.locator('#includeMapInWord').waitFor({ state: 'visible' });
      if (acceptanceVisualDirectory && control.id === 'waltham-cross') await page.screenshot({ path: path.join(acceptanceVisualDirectory, '13-step6-export.png'), fullPage: true });
      const reviewGate = page.locator('#plannerReviewGate');
      const acknowledgementRequired = !(await reviewGate.isHidden());
      if (acknowledgementRequired) {
        assert.equal(await page.locator('#plannerReviewAcknowledgement').isChecked(), false, 'Review acknowledgement must reset for each newly composed assessment.');
        assert.equal(await page.locator('#exportBusWord').isDisabled(), true, 'Formal Word export must wait for review acknowledgement.');
        await page.locator('#plannerReviewAcknowledgement').check();
        assert.match(await page.locator('#plannerReviewGateStatus').innerText(), /remain recorded/i);
      }
      outcome.acknowledgement = { required: acknowledgementRequired, checked: acknowledgementRequired ? await page.locator('#plannerReviewAcknowledgement').isChecked() : false, exportEnabled: !(await page.locator('#exportBusWord').isDisabled()) };
      assert.equal(await page.locator('#includeMapInWord').isChecked(), true, 'Word map inclusion defaults ON.');
      const downloadPromise = page.waitForEvent('download', { timeout: 30000 }).catch(error => ({ downloadError: error }));
      await page.locator('#exportBusWord').click();
      const download = await downloadPromise;
      if (download.downloadError) throw new Error(`Word export did not download: ${await page.locator('#exportStatus').innerText()} (${download.downloadError.message})`);
      const wordDirectory = reportArg ? path.join(path.dirname(path.resolve(reportArg)), 'word-exports') : os.tmpdir();
      await mkdir(wordDirectory, { recursive: true });
      const wordPath = path.join(wordDirectory, `atlas-s2e1-${control.id}.docx`);
      await download.saveAs(wordPath);
      const docxBytes = await readFile(wordPath);
      const documentXml = zipEntry(docxBytes, 'word/document.xml');
      assert.ok(docxBytes.includes(Buffer.from('word/media/assessment-map.png')), 'Map-on Word export must embed the generated assessment PNG.');
      assert.match(documentXml, /w:sz w:val="12"/, 'Word table cells must use 6 pt text.');
      assert.match(documentXml, /<w:trPr><w:cantSplit\/><\/w:trPr>/, 'Word service table rows must stay together across page breaks.');
      const exportedWordText = wordText(documentXml);
      outcome.wordText = exportedWordText;
      assert.doesNotMatch(exportedWordText, /review Sources & Checks/i, `${control.id} Word export leaked an internal review instruction into professional output.`);
      assert.doesNotMatch(exportedWordText, /&amp;/i, `${control.id} Word export contains an HTML entity instead of rendered text.`);
      if (control.id === 'hoddesdon-the-drive') {
        assert.match(renderedServiceNotes.join(' '), /from Lister Hospital to Brookfield Centre[^)]*Sun: 7 journeys\/day/i,
          'Hoddesdon Browser must identify the 7-trip Sunday Route 907A population by its retained origin.');
        assert.match(renderedServiceNotes.join(' '), /from Stevenage Bus Station to Brookfield Centre[^)]*Sun: 2 journeys\/day/i,
          'Hoddesdon Browser must identify the separate 2-trip Sunday Route 907A population by its retained origin.');
        assert.match(exportedWordText, /from Lister Hospital to Brookfield Centre[^)]*Sun: 7 journeys\/day/i,
          'Hoddesdon Word must identify the 7-trip Sunday Route 907A population by its retained origin.');
        assert.match(exportedWordText, /from Stevenage Bus Station to Brookfield Centre[^)]*Sun: 2 journeys\/day/i,
          'Hoddesdon Word must identify the separate 2-trip Sunday Route 907A population by its retained origin.');
      }
      if (control.id === 'abbotts-rise-nearest') {
        assert.match(exportedWordText, /Route 25B also serves .*Station Road: Mon-Fri: 2 journeys\/day; Sat: 2 journeys\/day; no Sunday service; Sainsbury's: Mon-Fri: 3 journeys\/day; Sat: 1 journey\/day; no Sunday service/i,
          'The Word assessment must preserve the destination-specific Route 25B family departure populations.');
        assert.match(exportedWordText, /route 25C .*Mon-Fri: 1 journey\/day; no weekend service/i,
          'The Word assessment must preserve the same Route 25C family frequency note.');
        assert.match(exportedWordText, /route 25C also serves Harlow Town Centre Temp Bus Station \(Mon-Fri: 1 journey\/day; no weekend service\)/i,
          'The Word assessment must disclose Route 25C’s limited Harlow journey separately from the principal Route 25 frequency.');
      }
      if (control.id === 'waltham-cross-nearest') {
        assert.match(exportedWordText, /in the nearest logical stop group at /i, 'Nearest Waltham Word wording must state that the assessed stops are from the nearest logical stop group.');
        assert.doesNotMatch(exportedWordText, /within the assessed area/i, 'Nearest Waltham Word wording must not describe the assessment as a full-radius area.');
      }
      assert.doesNotMatch(exportedWordText, /ATLAS|Planner review required|Additional source evidence remains available/i, 'Planning-facing Word must exclude internal platform and review language.');
      assert.doesNotMatch(download.suggestedFilename(), /ATLAS/i, 'External Word filename must not contain the internal product name.');
      const exportedWordParagraphs = wordParagraphs(documentXml);
      const exportedWordTables = wordTables(documentXml);
      const wordServiceTable = exportedWordTables.find(table => table[0]?.includes('Direction / main service pattern') && table[0]?.includes('Typical frequency'));
      assert.ok(wordServiceTable, 'Generated Word export has no planner-facing Bus Service Summary table.');
      const wordHeaders = wordServiceTable[0];
      const wordRows = wordServiceTable.slice(1).map(cells => Object.fromEntries(wordHeaders.map((header, index) => [header, cells[index] ?? ''])));
      if (control.id === 'long-lane-route203') {
        const word203Rows = wordRows.filter(row => row.Route === '203');
        assert.equal(word203Rows.length, 2, 'Word must retain both Route 203 directions.');
        for (const browserRow of outcome.route203BrowserRows) {
          const wordRow = word203Rows.find(row => row['Direction / main service pattern'] === browserRow['Direction / main service pattern']);
          assert.ok(wordRow, `Word is missing Route 203 direction ${browserRow['Direction / main service pattern']}.`);
          assert.equal(wordRow['Principal locations'], browserRow['Principal locations'], 'Word and Browser Route 203 principal locations must materially match.');
        }
        outcome.route203WordRows = word203Rows;
        const word555Hatton = wordRows.find(row => row.Route === '555' && /Hatton Cross/i.test(row['Direction / main service pattern'] || ''));
        assert.ok(word555Hatton, 'Word must present the dominant Route 555 Hatton Cross pattern.');
        assert.match(word555Hatton['Typical frequency'], /30[–-]40 mins/i, 'Word must preserve the combined Route 555 stop frequency.');
        assert.match(exportedWordText, /Less frequent journeys continue beyond Hatton Cross[^.]*Heathrow Central/i, 'Word must disclose the lower-frequency Heathrow Central extension.');
        assert.doesNotMatch(exportedWordText, /Short workings:\s*Some route 555 journeys operate to Hatton Cross/i, 'Word must not redundantly describe the dominant Hatton Cross pattern as a short working.');
        assert.doesNotMatch(exportedWordText, /Short workings:\s*Some route 555 journeys operate to Heathrow Central/i, 'Word must not label the Heathrow Central extension as a short working.');
      }
      outcome.renderedRows = rendered;
      outcome.renderedServiceNotes = renderedServiceNotes;
      outcome.generatedWordRows = wordRows;
      const parityFields = ['Route', 'Operator', 'Direction / main service pattern', 'Served at', 'Principal locations', 'Typical frequency', 'Operating period at stop'];
      const normalized = value => String(value ?? '').replace(/[’‘]/g, "'").replace(/\s*;\s*/g, ' ').replace(/\s+/g, ' ').trim();
      for (const browserRow of rendered) {
        const wordRow = wordRows.find(candidate => normalized(candidate.Route) === normalized(browserRow.Route)
          && normalized(candidate['Direction / main service pattern']) === normalized(browserRow['Direction / main service pattern'])
          && normalized(candidate['Served at']) === normalized(browserRow['Served at'])
          && normalized(candidate['Typical frequency']) === normalized(browserRow['Typical frequency'])
          && normalized(candidate['Operating period at stop']) === normalized(browserRow['Operating period at stop']));
        assert.ok(wordRow, `Generated Word row is missing browser route/direction/assessed-stop row ${browserRow.Route} ${browserRow['Direction / main service pattern']} ${browserRow['Served at']}.`);
        for (const field of parityFields) assert.equal(normalized(wordRow[field]), normalized(browserRow[field]), `Browser/Word ${field} differs for route ${browserRow.Route}.`);
      }
      if (control.id.startsWith('enfield-')) {
        const browser313 = rendered.filter(row => normalized(row.Route).replace(/[†‡]/g, '') === '313');
        if (control.id === 'enfield-313-e2e') {
        assert.ok(browser313.length, 'Enfield production Browser did not render the captured-response TfL 313 service.');
        assert.ok(browser313.some(row => /Typically every ~20 mins/.test(row['Typical frequency']) && /Every ~30 mins/.test(row['Typical frequency'])), 'Enfield production Browser did not retain the actual normal 313 timetable population.');
        assert.ok(browser313.every(row => !/1 journey\/day/i.test(row['Typical frequency'])), 'The incomplete one-trip school interval must not replace the normal 313 principal row.');
        assert.match(renderedServiceNotes.join(' '), /Short workings: Some route 313 journeys operate to .*Crown Road \(EN1\) \(School-day journeys only\)\./i, 'The Run #75 school-day short working must remain visible as a subordinate route qualification, alongside any other evidenced short workings.');
        const route313BrowserText = `${browser313.map(row => `${row['Typical frequency']} ${row['Operating period at stop']}`).join(' ')} ${renderedServiceNotes.join(' ')}`;
        assert.doesNotMatch(route313BrowserText, /Non-school days only\. School-day journeys only\./i, 'Enfield Browser must not generate contradictory route-313 calendar wording.');
        assert.doesNotMatch(route313BrowserText, /313\s*[–-]\s*(?:School-day journeys only|Non-school days only)\./i, 'Enfield Browser must not classify the whole route-313 principal as school-only or non-school-only.');
        const expectedOperator313 = normalized(enfieldFixtures.get('enfield-313-e2e').operator);
        assert.ok(browser313.every(row => normalized(row.Operator) === expectedOperator313), `Enfield route 313 Browser operator differs from the active iBus operator ${expectedOperator313}.`);
        const word313 = wordRows.filter(row => normalized(row.Route).replace(/[†‡]/g, '') === '313');
        assert.equal(word313.length, browser313.length, 'Enfield route 313 Browser/Word row counts differ.');
        assert.ok(word313.every(row => normalized(row.Operator) === expectedOperator313), `Enfield route 313 Word operator differs from the active iBus operator ${expectedOperator313}.`);
        assert.doesNotMatch(exportedWordText, /Non-school days only\. School-day journeys only\./i, 'Enfield Word must not generate contradictory route-313 calendar wording.');
        assert.doesNotMatch(exportedWordText, /313\s*[–-]\s*(?:School-day journeys only|Non-school days only)\./i, 'Enfield Word must not classify the whole route-313 principal as school-only or non-school-only.');
        assert.match(exportedWordText, /Short workings: Some route 313 journeys operate to .*Crown Road \(EN1\) \(School-day journeys only\)\./i, 'Generated Word must preserve the Run #75 subordinate route-313 short-working qualification, alongside any other evidenced short workings.');
        const browser329 = rendered.filter(row => normalized(row.Route) === '329');
        const word329 = wordRows.filter(row => normalized(row.Route) === '329');
        outcome.enfieldOperatorTrace = {
          route313: { browser: browser313.map(row => row.Operator), word: word313.map(row => row.Operator), matching: true },
          route329: { browserRowCount: browser329.length, wordRowCount: word329.length, browser: browser329.map(row => row.Operator), word: word329.map(row => row.Operator), matching: browser329.length === word329.length && browser329.every((row, index) => normalized(row.Operator) === normalized(word329[index]?.Operator)) },
          route329IndexEvidence: { serviceLineMappings: enfieldIbusIndex.serviceLines.filter(line => String(line.serviceLineNo) === '329'), productivePatterns: enfieldIbusIndex.patterns.filter(pattern => String(pattern.serviceLineNo) === '329' && Number(pattern.patternType) === 1).length }
        };
        assert.equal(outcome.enfieldOperatorTrace.route329.matching, true, 'Enfield route 329 Browser and Word operator values differ.');
        } else {
          const browser329 = rendered.filter(row => normalized(row.Route) === '329');
          const word329 = wordRows.filter(row => normalized(row.Route) === '329');
          const stopId329 = enfieldFixtures.get('enfield-329-e2e').stopId;
          assert.equal(browser329.length, 0, 'The accepted Enfield route-329 control must not fabricate a resolved planner service row from conflicting candidate evidence.');
          assert.equal(word329.length, 0, 'The accepted Enfield route-329 control must not fabricate a resolved Word summary row from conflicting candidate evidence.');
          assert.match(checksText, /Route 329 · Stop 490006588R · timetable source: This route\/stop timetable request remained unresolved/i, 'Browser Sources & checks must expose the accepted route-329 unresolved timetable evidence.');
          assert.doesNotMatch(exportedWordText, /Planner review required|routes 329 at one or more assessed stops/i, 'Internal route-329 evidence review stays in Sources & Checks, not the planning report.');
          const candidateRecordsAtStop = enfieldFixtures.get('enfield-329-e2e').candidateServices.filter(service => service.stopsWithSchedules.includes(stopId329));
          const candidateOperatorsAtStop = [...new Set(candidateRecordsAtStop.map(service => normalized(service.operator)).filter(Boolean))].sort();
          assert.ok(candidateRecordsAtStop.length >= 2, 'Candidate evidence must show the competing BODS route-329 records at the assessed stop.');
          assert.ok(candidateOperatorsAtStop.length > 1, 'Candidate BODS records must demonstrate conflicting operator mappings; do not infer one.');
          const serviceLineMappings = enfieldIbusIndex.serviceLines.filter(line => String(line.serviceLineNo) === '329');
          const productivePatterns = enfieldIbusIndex.patterns.filter(pattern => String(pattern.serviceLineNo) === '329' && Number(pattern.patternType) === 1).length;
          assert.equal(serviceLineMappings.length, 0, 'The applicable iBus index must remain without a route-329 Service_Line mapping.');
          assert.equal(productivePatterns, 0, 'The applicable iBus index must remain without a productive route-329 pattern.');
          outcome.enfieldRoute329OperatorTrace = {
            control: { latitude: control.latitude, longitude: control.longitude, stopId: stopId329, stopName: enfieldFixtures.get('enfield-329-e2e').stopName },
            stopFixtureProvenance: enfieldFixtures.get('enfield-329-e2e').stopFixtureProvenance,
            browserServiceRowCount: browser329.length, wordServiceRowCount: word329.length,
            browserServiceRows: browser329.map(row => ({ route: row.Route, operator: row.Operator })),
            browserSourcesAndChecksUnresolvedEvidence: checksText.split('\n').find(line => /Route 329/.test(line) && /operator evidence/i.test(line)) ?? null,
            wordReviewQualification: null,
            candidateRecordsAtStop, candidateOperatorsAtStop,
            iBusServiceLineMappings: serviceLineMappings, iBusProductivePatterns: productivePatterns,
            unresolvedEvidence: `Route 329 · Stop ${stopId329} · timetable source: unresolved`,
            conclusion: 'At the accepted Run #75 route-329 control, conflicting BODS records do not become a fabricated resolved summary row. Browser Sources & Checks retains unresolved operator evidence; no operator is stated in the planning-facing report.'
          };
        }
      }
      outcome.status = await page.locator('#taskStatusMessage').innerText();
      outcome.evidenceSummary = (await page.locator('#evidenceSummary').innerText()).trim();
      outcome.renderedRows = rendered;
      outcome.renderedServiceNotes = renderedServiceNotes;
      outcome.routesWithMoreThanTwoRows = [...byRoute].filter(([, rows]) => rows.length > 2).map(([route, rows]) => ({ route, rows }));
      outcome.sourceColumn = { visibleOnTopMiddleBottom: true, samples: sourceSamples, overflow: scroll };
      outcome.technicalDetailsHidden = true;
      outcome.expandedSourcesAndChecks = checksText;

      outcome.wordFilename = download.suggestedFilename();
      outcome.wordArtifact = wordPath;
      outcome.wordText = exportedWordText;
      if (control.id === 'pipers-lane') {
        const rows230 = rendered.filter(row => /^230$/i.test(row.Route || ''));
        assert.equal(rows230.length, 1, `Pipers normal UI must present one 230 principal row; got ${rows230.length}.`);
        assert.match(rows230[0].Source, /BODS/i, 'Pipers route 230 must identify BODS as its primary displayed timetable source.');
        assert.match(rows230[0]['Served at'] || '', /\*/i, 'Pipers route 230 row must identify the selected assessed stop that controls its frequency.');
        assert.ok(renderedServiceNotes.some(note => /230.*Circular service/i.test(note)), 'Pipers route 230 circular evidence is missing from the normal service presentation.');
        assert.match(rows230[0]['Direction / main service pattern'], /^Circular\b/i, 'Pipers route 230 Browser row must retain its proven circular classification.');
        assert.ok(rendered.some(row => row.Route === '231'), 'Pipers TNDS-only route 231 must remain available in the normal planner.');
        assert.doesNotMatch(rows230[0]['Typical frequency'], /5\s*mins/i, 'Pipers rendered route 230 must not show five-minute inflation.');
        assert.match(rows230[0]['Typical frequency'], /Sun: No scheduled service/i, 'Pipers rendered BODS-primary route 230 must retain the frozen Sunday no-service calendar.');
        assert.match(exportedWordText, /230[\s\S]{0,500}Sun: No scheduled service/i, 'Generated Word export does not preserve the route 230 Sunday no-service calendar.');
        assert.match(exportedWordText, /230.*60\s*mins/i, 'Generated Word export does not preserve the hourly route 230 frequency.');
        assert.match(exportedWordText, /Circular service: Route 230 operates as a circular service/i, 'Generated Word export is missing the route-230 circular qualification.');
        assert.equal(wordRows.filter(row => row.Route === '230').length, 1, 'Pipers Word export must express circularity without creating a duplicate route-230 service row.');
        assert.doesNotMatch(exportedWordText, /(?:every|~)\s*5\s*mins/i, 'Pipers Word export must not retain five-minute route frequency inflation.');
        const route231Rows = rendered.filter(row => row.Route === '231');
        assert.equal(route231Rows.length, 2, 'Pipers Route 231 must retain its two direction rows.');
        assert.match(route231Rows.find(row => /Dunstable Asda/i.test(row['Direction / main service pattern']))?.['Served at'] || '', /Hillcrest Park\s+[—-]\s+o\/s/i, 'Outbound Route 231 must use the exact Hillcrest Park O/S StopPoint.');
        assert.match(checksText, /Route 231 · Stop 021028151 · TNDS: Route 231 operating-day records conflicted/i, 'Route 231 calendar warning must remain scoped to the distinct inbound Hillcrest Park StopPoint.');
        outcome.route231FrozenSourceReview = {
          displayedSaturdayPopulation: route231Rows.find(row => /Dunstable Asda/i.test(row['Direction / main service pattern']))?.['Typical frequency'] ?? null,
          sourceReviewStopId: '021028151',
          outboundHillcrestStopId: '021024640',
          currentOperatorSaturdayParity: 'source-version difference: the June 2026 Parish Council timetable explicitly lists Woodside, Hillcrest Park 09:04 on Saturdays; the newer TNDS snapshot is valid from 2026-10-12 and supplies three unique outbound times. The operator website still links its 2025 timetable, so post-October operator confirmation is unavailable.'
        };
      }
      if (control.id === 'redricks-route24-terminal') {
        const route24 = rendered.filter(row => row.Route === '24');
        assert.ok(route24.length > 0, 'The exact River Way Rdbt StopPoint must retain its frozen Route 24 source row.');
        assert.ok(route24.some(row => /1500TMPLFLD2|River Way Rdbt/i.test(row['Served at'] || '')), 'Route 24 must remain tied to the exact River Way Rdbt selected StopPoint.');
        assert.match(checksText, /Route 24 · Stop 1500TMPLFLD2 · BODS: Frozen BODS data at this selected terminal does not retain stop-time boarding or alighting roles/i,
          'The exact Route 24 terminal must retain its internal boarding-role uncertainty disclosure.');
        assert.ok(route24.some(row => /18:51/.test(row['Operating period at stop'] || '')), 'The frozen 18:51 terminal time must remain available as source evidence.');
        assert.doesNotMatch(exportedWordText, /Sources & Checks|Evidence items to review|boarding eligibility cannot be independently confirmed|Destination endpoint decision requires review/i,
          'Word must keep internal Route 24 source review and endpoint diagnostics excluded.');
        outcome.exactStopControl = { stopPointId: '1500TMPLFLD2', route: '24', rows: route24 };
      }
      if (control.id === 'redricks-route417-opposite') {
        const route417 = rendered.filter(row => row.Route === '417');
        assert.ok(route417.length > 0, 'The exact River Way opposite StopPoint must retain its frozen Route 417 source row.');
        assert.ok(outcome.assessedStopRows.some(stop => stop.id === '1500IM2689B'), 'The opposite River Way StopPoint must be assessed as its own physical stop.');
        assert.ok(outcome.assessedStopRows.some(stop => stop.id === '1500IM2689'), 'The nearby adjacent River Way/Tesco-side StopPoint must remain distinct from the opposite stop.');
        const oppositeRows = route417.filter(row => /River Way\s*[—-]\s*opp/i.test(row['Served at'] || ''));
        const adjacentRows = route417.filter(row => /River Way\s*[—-]\s*adj/i.test(row['Served at'] || ''));
        assert.ok(oppositeRows.some(row => /08:14/i.test(row['Operating period at stop'] || '') && /19:14.*23:14/i.test(row['Operating period at stop'] || '')), 'Route 417 at River Way opposite must preserve its separate morning and evening windows.');
        assert.ok(adjacentRows.length > 0, 'The adjacent Tesco-side River Way service must not be substituted for the opposite-stop 417 control.');
        assert.match(exportedWordText, /417[\s\S]{0,600}08:14[\s\S]{0,100}19:14.*23:14/i, 'Word must preserve the same exact-stop Route 417 morning and evening service windows.');
        assert.doesNotMatch(exportedWordText, /Sources & Checks|Evidence items to review|boarding eligibility cannot be independently confirmed|Destination endpoint decision requires review/i,
          'Word must keep the internal Route 24 source review and endpoint diagnostics excluded.');
        outcome.exactStopControl = { stopPointId: '1500IM2689B', route: '417', rows: route417 };
      }
      if (control.id === 'waltham-route16-plain') {
        const route16 = rendered.find(row => row.Route === '16');
        const route16c = rendered.find(row => row.Route === '16C');
        assert.ok(route16 && route16c, 'The uninstrumented Waltham Browser control must retain Route 16 and the Route 16C golden control.');
        assert.match(route16['Operating period at stop'] || '', /Sat: Approx\. 07:10–19:10/, 'Route 16 must retain the published Saturday last pick-up at 19:10.');
        assert.doesNotMatch(route16['Operating period at stop'] || '', /19:38/, 'The later 19:38 set-down-only call must not be advertised as a boarding departure.');
        assert.match(route16c['Operating period at stop'] || '', /Sun: Approx\. 08:00–19:45/, 'Route 16C Sunday 19:45 must remain unaffected.');
        assert.match(checksText, /Route 16 · Stop 210021703430 · BODS: Frozen BODS data at this selected terminal does not retain stop-time boarding or alighting roles/i,
          'Route 16 must retain its exact Stop C source-role uncertainty in Sources & Checks.');
        assert.doesNotMatch(exportedWordText, /Sources & Checks|Evidence items to review|boarding eligibility cannot be independently confirmed/i,
          'Word must keep the internal Route 16 source-role uncertainty excluded.');
        outcome.route16Plain = { route16, route16c, stopPointId: '210021703430', selectedStopIds: outcome.assessedStopRows.map(stop => stop.id) };
      }
      if (control.id === 'pearcroft-route65') {
        const browser65 = rendered.filter(row => row.Route === '65');
        const word65 = wordRows.filter(row => row.Route === '65');
        assert.equal(browser65.length, 2, 'Pearcroft Route 65 must retain its two distinct journey-pattern rows.');
        assert.equal(word65.length, 2, 'Pearcroft Word export must retain the same two Route 65 patterns.');
        assert.ok(browser65.every(row => /Dursley/i.test(row['Direction / main service pattern'] || '')), 'Pearcroft Route 65 patterns must retain their Dursley destination.');
        assert.notEqual(browser65[0]['Principal locations'], browser65[1]['Principal locations'], 'Different downstream Route 65 stop patterns must not be consolidated.');
        for (const browserRow of browser65) {
          const wordRow = word65.find(row => normalized(row['Principal locations']) === normalized(browserRow['Principal locations']));
          assert.ok(wordRow, 'Pearcroft Word export is missing a Browser Route 65 pattern.');
          for (const field of ['Served at', 'Principal locations', 'Typical frequency', 'Operating period at stop']) assert.equal(normalized(wordRow[field]).replace(/;/g, ''), normalized(browserRow[field]).replace(/;/g, ''), `Pearcroft Route 65 Browser/Word ${field} diverged.`);
        }
        assert.ok(renderedServiceNotes.some(note => /Route 65 journeys also serve Village Hall/i.test(note)), 'Pearcroft supplementary Village Hall journeys must remain disclosed.');
        outcome.pearcroftRoute65 = { browserRows: browser65, wordRows: word65, distinctPatterns: true };
      }
      if (control.id === 'pipers-route46') {
        const rows46 = rendered.filter(row => /^46$/i.test(row.Route || ''));
        const frequency46 = rows46.map(row => row['Typical frequency'] || '').join(' ');
        assert.ok(rows46.length >= 1, 'Pipers extended-radius control must render route 46 from the frozen candidate.');
        assert.ok(rows46.every(row => /\*/.test(row['Served at'] || '')), 'Pipers route 46 frequency must be tied to the selected assessed stop.');
        assert.doesNotMatch(frequency46, /(?:every|~)\s*(?:5|15)\s*[–-]\s*60\s*mins|(?:every|~)\s*5\s*mins/i, 'Pipers route 46 must not combine duplicate/cross-stop headways into a falsely frequent 5–60 or 15–60 minute range.');
        assert.match(frequency46, /(?:every\s*~?\s*(?:55|56|57|58|59|60)|~\s*(?:55|56|57|58|59|60))\s*mins/i, 'Pipers route 46 selected-stop population should present the candidate-supported broadly hourly service.');
        const word46 = wordRows.filter(row => normalized(row.Route) === '46');
        assert.ok(word46.length, 'Pipers route 46 must remain in generated Word output.');
        assert.ok(word46.every(row => /\*/.test(row['Served at'] || '')), 'Pipers Word route 46 frequency must identify its selected assessed stop.');
        assert.doesNotMatch(word46.map(row => row['Typical frequency']).join(' '), /(?:every|~)\s*(?:5|15)\s*[–-]\s*60\s*mins|(?:every|~)\s*5\s*mins/i, 'Pipers Word route 46 must not retain duplicate/cross-stop frequency inflation.');
        assert.match(word46.map(row => row['Typical frequency']).join(' '), /(?:every\s*~?\s*(?:55|56|57|58|59|60)|~\s*(?:55|56|57|58|59|60))\s*mins/i, 'Pipers Word route 46 should preserve the broadly hourly selected-stop frequency.');
      }
      if (control.id === 'waltham-cross') {
        assert.doesNotMatch(`${checksText} ${exportedWordText}`, /Planner review required for:\s*(?:217|279|317|327|491|N279)|timetable data unavailable\/incomplete for 1 assessed stop/i, 'Waltham output contains a known false review/incomplete warning.');
        const rows217 = rendered.filter(row => /^217$/i.test(row.Route || ''));
        assert.ok(rows217.length, 'Waltham route 217 operating-period regression control is missing.');
        assert.doesNotMatch(rows217.map(row => row['Operating period at stop']).join(' '), /00:05\s*[–-]\s*00:25/i, 'Waltham route 217 must not collapse to the reported late-night-only period.');
        assert.ok(rows217.some(row => /TfL/i.test(row.Source) && /04:00.*00:59/i.test(row['Operating period at stop'])), 'Waltham route 217 must retain the fixture-backed full TfL span at the selected stop in the normal Browser table.');
        assert.match(exportedWordText, /217[\s\S]{0,1200}04:00.*00:59/i, 'Waltham Word export does not preserve the fixture-backed route 217 operating span.');
        assert.doesNotMatch(exportedWordText, /Source\s*:\s*TfL/i, 'Word output remains source-neutral while Browser identifies TfL authority.');
        const route66Rows = rendered.filter(row => row.Route === '66' && /Arriva Herts/i.test(row.Operator || '') && /Towards Loughton Station/i.test(row['Direction / main service pattern'] || ''));
        assert.ok(route66Rows.length, 'Waltham Browser must retain the regular frozen-candidate BODS route-66 service at Stop C.');
        assert.ok(route66Rows.some(row => /Typically every ~30[–-]40 mins/i.test(row['Typical frequency']) && /05:29.*19:05/i.test(row['Operating period at stop'])), 'Waltham Browser route 66 must reflect the full regular Stop C departures and 05:29–19:05 span.');
        const route66WordRows = wordRows.filter(row => row.Route === '66' && /Arriva Herts/i.test(row.Operator || '') && /Towards Loughton Station/i.test(row['Direction / main service pattern'] || ''));
        assert.ok(route66WordRows.length, 'Waltham Word must retain the regular frozen-candidate BODS route-66 service.');
        assert.ok(route66WordRows.some(row => /Typically every ~30[–-]40 mins/i.test(row['Typical frequency']) && /05:29.*19:05/i.test(row['Operating period at stop'])), 'Waltham Word route 66 must materially match the corrected Browser service.');
        assert.doesNotMatch(route66WordRows.map(row => `${row['Typical frequency']} ${row['Operating period at stop']}`).join(' '), /2 journeys\/day|1 journey\/day/, 'Waltham route 66 Word row must not retain the historical 2/1 collapse.');
        if (route66Rows.length) outcome.route66BrowserWord = { browser: route66Rows.map(row => ({frequency:row['Typical frequency'],period:row['Operating period at stop']})), word: route66WordRows.map(row => ({frequency:row['Typical frequency'],period:row['Operating period at stop']})), selectedStop:'210021703430' };
        const route13 = rendered.find(row => row.Route === '13');
        assert.ok(route13, 'Waltham route 13 principal row is missing.');
        assert.match(route13['Direction / main service pattern'] || '', /Towards\s+The Talbot/i, 'Waltham route 13 principal direction is missing.');
        assert.match(route13['Principal locations'] || '', /Waltham Cross.*Waltham Abbey.*Epping.*St Margaret's Hospital.*North Weald/i, 'Waltham route 13 should summarize the locality progression and retain its hospital landmark.');
        assert.doesNotMatch(route13['Principal locations'] || '', /(?:^|, )Railway Station(?:,|$)|St Margaret's Hospital - main Rd/i, 'Waltham route 13 must not duplicate or leave ambiguous facility labels.');
        const route15 = rendered.find(row => row.Route === '15');
        assert.ok(route15, 'Waltham route 15 principal row is missing.');
        assert.match(route15['Principal locations'] || '', /Waltham Cross.*Waltham Abbey.*Nazeing.*Bumbles Green.*Broadley Common.*Harlow/i, 'Waltham route 15 should present its ordered locality progression through Harlow.');
        const route242 = rendered.filter(row => row.Route === '242');
        assert.equal(route242.length, 2, `Waltham route 242 must show the two proven operator/service identities; received ${route242.length}.`);
        assert.ok(route242.some(row => /Uno/i.test(row.Operator || '') && /Potters Bar/i.test(row['Direction / main service pattern'] || '') && /Mon-Fri:.*60/i.test(row['Typical frequency'] || '')), 'Waltham Browser route 242 must retain Uno’s weekday Potters Bar service.');
        assert.ok(route242.some(row => /Central Connect/i.test(row.Operator || '') && /Welham Green/i.test(row['Direction / main service pattern'] || '') && /Sun:.*120/i.test(row['Typical frequency'] || '')), 'Waltham Browser route 242 must retain Central Connect’s Sunday Welham Green service.');
        assert.ok(renderedServiceNotes.some(note => /Some route 242 journeys operate to Brookfield Centre/i.test(note)), 'Waltham Browser must retain the single Brookfield journey as an Uno short-working note.');
        assert.ok(renderedServiceNotes.some(note => /Some route 242 journeys operate to Dame Alice Owen'?s School \(weekdays only\)/i.test(note)), 'Waltham Browser must retain the distinct weekday Dame Alice Owen’s School variant.');
        assert.doesNotMatch(renderedServiceNotes.join(' '), /Some route 242 journeys operate to Potters Bar/i, 'Waltham Browser must not repeat the Uno principal destination as a Route 242 short working.');
        assert.match(exportedWordText, /Some route 242 journeys operate to Dame Alice Owen'?s School \(weekdays only\)/i, 'Waltham Word must retain the distinct weekday Dame Alice Owen’s School variant.');
        assert.match(exportedWordText, /Some route 242 journeys operate to Brookfield Centre/i, 'Waltham Word must retain Brookfield Centre separately.');
        assert.doesNotMatch(exportedWordText, /Some route 242 journeys operate to Potters Bar/i, 'Waltham Word must not repeat the Uno principal destination as a Route 242 short working.');
        const route16 = rendered.find(row => row.Route === '16');
        const route16C = rendered.find(row => row.Route === '16C');
        const route212 = rendered.find(row => row.Route === '212');
        assert.match(route16?.['Direction / main service pattern'] || '', /^Circular/i, 'Waltham route 16 must be presented as circular.');
        assert.match(`${route16?.['Typical frequency']} ${route16?.['Operating period at stop']}`, /every ~30.*08:15.*21:40/i, 'Waltham route 16 must use departure-only terminal frequency and period evidence.');
        assert.match(route16C?.['Direction / main service pattern'] || '', /^Circular/i, 'Waltham route 16C must be presented as circular.');
        assert.match(`${route16C?.['Typical frequency']} ${route16C?.['Operating period at stop']}`, /every ~60.*08:00.*19:45/i, 'Waltham route 16C must include the frozen exact-terminal 19:45 boarding short working.');
        assert.match(route212?.['Direction / main service pattern'] || '', /^Circular/i, 'Waltham TNDS route 212 must be presented as circular.');
        assert.match(`${route212?.['Typical frequency']} ${route212?.['Operating period at stop']}`, /4 journeys\/day.*09:50.*15:00/i, 'Waltham route 212 must reflect all four frozen TNDS departures at the selected Bus Station stop.');
        if (process.env.ATLAS_C4_TRACE_OPERATOR_STAGES === '1') {
          const route212Trace = outcome.route212Trace?.plannerRows?.find(row => row.routeNumber === '212');
          assert.equal(route212Trace?.frequencyBasisStopId, '210021703420', 'Waltham route 212 must use the established Stop C frequency-basis identity.');
          assert.equal(route212Trace?.canonicalCounts?.monday, 4, 'Waltham route 212 Monday count must match the immutable Run #75 schedule evidence.');
          assert.deepEqual(route212Trace?.canonicalSamples?.monday?.map(item => [item.journeyIdentity, item.minute]), [['1', 590], ['2', 680], ['3', 772], ['4', 900]], 'Waltham route 212 must retain the four source journeys, without arrivals or fabricated departures.');
          const route212ComposedSourceIds = outcome.route212Trace?.composedServices?.find(service => service.routeNumber === '212')?.sourceRecordIds ?? [];
          assert.ok(route212ComposedSourceIds.some(id => /PF9000012-11.*pattern:JP_212_PF9000012-11-2/.test(id))
            && route212ComposedSourceIds.some(id => /PF9000012-11.*pattern:JP_212_PF9000012-11-3/.test(id)), 'Waltham route 212 composed-source evidence must retain the later two TNDS pattern record IDs.');
        }
        assert.doesNotMatch(`${checksText} ${exportedWordText}`, /principal locations could not be safely mapped/i, 'Waltham must not retain stale principal-location warnings after final rows resolve those patterns.');
        assert.doesNotMatch(`${checksText} ${exportedWordText}`, /Stamford Hill \(Rookwood Road\) and Rookwood Road/i, 'Route 279 must not name the same short-working destination twice.');
        await page.locator('#includeMapInWord').uncheck();
        const mapOffDownloadPromise = page.waitForEvent('download', { timeout: 30000 });
        await page.locator('#exportBusWord').click();
        const mapOffDownload = await mapOffDownloadPromise;
        const mapOffPath = path.join(wordDirectory, `atlas-s2e1-${control.id}-map-off.docx`);
        await mapOffDownload.saveAs(mapOffPath);
        const mapOffBytes = await readFile(mapOffPath);
        const mapOffXml = zipEntry(mapOffBytes, 'word/document.xml');
        assert.equal(mapOffBytes.includes(Buffer.from('word/media/assessment-map.png')), false, 'Map-off Word export must not embed an assessment map.');
        assert.doesNotMatch(mapOffXml, /Map reference|\[\d+\]/, 'Map-off Word export must remove the reference column and all numeric map references.');
        outcome.wordMapModes = { mapOnEmbedded: true, mapOffEmbedded: false, mapOffReferencesRemoved: true };
        const standaloneMapPromise = page.waitForEvent('download', { timeout: 30000 });
        await page.locator('#exportAssessmentMap').click();
        const standaloneMap = await standaloneMapPromise;
        const standaloneMapPath = path.join(wordDirectory, `atlas-s2e1-${control.id}-standalone-map.pdf`);
        await standaloneMap.saveAs(standaloneMapPath);
        const standaloneMapBytes = await readFile(standaloneMapPath);
        assert.equal(standaloneMapBytes.subarray(0, 8).toString('ascii'), '%PDF-1.4', 'Standalone assessment map must be a generated PDF.');
        assert.ok(standaloneMapBytes.includes(Buffer.from('/MediaBox [0 0 1190.55 841.89]')), 'Standalone map PDF must use a landscape A3 page.');
        assert.match(standaloneMap.suggestedFilename(), /^Bus Assessment Map/i, 'Standalone map must use a neutral planning-facing filename.');
        assert.doesNotMatch(standaloneMap.suggestedFilename(), /ATLAS/i, 'Standalone map filename must not expose the internal product name.');
        assert.doesNotMatch(await page.locator('body').innerText(), /\?\?\?/,'Browser output must never expose broken stop labels.');
        outcome.standaloneMap = { format: 'PDF', page: 'A3 landscape', validSignature: true, neutralFilename: standaloneMap.suggestedFilename() };
      }
      if (control.id === 'waltham-cross-nearest') {
        const standaloneMapPromise = page.waitForEvent('download', { timeout: 30000 });
        await page.locator('#exportAssessmentMap').click();
        const standaloneMap = await standaloneMapPromise;
        const standaloneMapPath = path.join(wordDirectory, `atlas-s2e1-${control.id}-standalone-map.pdf`);
        await standaloneMap.saveAs(standaloneMapPath);
        const standaloneMapBytes = await readFile(standaloneMapPath);
        assert.equal(standaloneMapBytes.subarray(0, 8).toString('ascii'), '%PDF-1.4', 'Nearest-group assessment must provide a valid standalone map PDF.');
        assert.match(standaloneMap.suggestedFilename(), /^Bus Assessment Map/i, 'Nearest-group map must use a neutral planning-facing filename.');
        outcome.standaloneMap = { format: 'PDF', validSignature: true, assessmentRadiusImplied: false, neutralFilename: standaloneMap.suggestedFilename() };
      }
      if (['chingford', 'grove-road'].includes(control.id)) {
        const route657Rows = rendered.filter(row => row.Route === '657');
        assert.equal(route657Rows.length, 2, 'Chingford golden control must retain both route 657 directions.');
        assert.ok(route657Rows.every(row => /TfL/i.test(row.Source || '')), 'Chingford route 657 remains TfL-primary.');
        assert.ok(route657Rows.every(row => /Mon-Fri(?: \(School days\))?: 1 journey\/day/i.test(row['Typical frequency'])), 'Chingford route 657 remains one weekday school-day journey per evidenced direction.');
        assert.ok(route657Rows.every(row => /Sat-Sun: No scheduled service/i.test(row['Typical frequency']) && !/Sat-Sun \(School days\)/i.test(row['Typical frequency'])), 'Chingford route 657 remains unscheduled at weekends without implying a weekend schoolday calendar.');
        assert.ok(route657Rows.every(row => !/Unresolved/i.test(row['Principal locations'] || '')), 'Chingford route 657 fixture must retain safe TfL principal locations.');
        if (control.id === 'grove-road' && (process.env.ATLAS_AUDIT_LIVE_TFL === '1' || process.env.ATLAS_TFL_REPLAY_CAPTURE)) {
          assert.match(route657Rows.map(row => row['Operating period at stop']).join(' '), /07:55/i, 'Live Grove Road Route 657 morning departure must remain visible.');
          assert.match(route657Rows.map(row => row['Operating period at stop']).join(' '), /16:26/i, 'Live Grove Road Route 657 afternoon departure must remain visible.');
        } else assert.match(route657Rows.map(row => row['Operating period at stop']).join(' '), /07:56|16:22/, 'Chingford Route 657 fixture golden timetable times changed.');
        outcome.chingford657Rows = route657Rows;
      }
      if (control.id === 'pe1') {
        const route4pRows = rendered.filter(row => row.Route === '4P' && /TransportConnect/i.test(row.Operator || ''));
        assert.ok(route4pRows.some(row => /Demand-responsive service area; specific locations not supplied/i.test(row['Principal locations'] || '')),
          'PE1 Word/Browser must use a truthful professional fallback for the unresolved BODS 4P principal pattern.');
        assert.match(renderedServiceNotes.join(' '), /CallConnect operates flexibly; published times are notional, and journeys must be booked in advance/i,
          'PE1 Browser must disclose the bookable flexible service and notional published times for the evidenced CallConnect pattern.');
        assert.match(exportedWordText, /CallConnect operates flexibly; published times are notional, and journeys must be booked in advance/i,
          'PE1 Word must disclose the bookable flexible service and notional published times for the evidenced CallConnect pattern.');
        assert.match(checksText, /4P|Queensgate|BODS/i,
          'PE1 internal Sources & Checks must retain the unresolved source evidence for the 4P pattern.');
        assert.doesNotMatch(exportedWordText, /Unresolved — review Sources & Checks/i,
          'PE1 Word must not expose internal review instructions in the principal-locations cell.');
        const rows202 = rendered.filter(row => row.Route === '202');
        const word202 = wordRows.filter(row => row.Route === '202');
        assert.equal(rows202.length, 2, `PE1 route 202 must preserve its two distinct useful departing patterns; received ${rows202.length}.`);
        assert.equal(word202.length, 2, `PE1 Word route 202 must preserve the two Browser patterns; received ${word202.length}.`);
        const austerby202 = rows202.find(row => /Austerby/i.test(row['Direction / main service pattern'] || ''));
        const bourne202 = rows202.find(row => /Bourne Bus Station/i.test(row['Direction / main service pattern'] || ''));
        assert.ok(austerby202 && bourne202, 'PE1 route 202 must preserve the distinct Austerby/Helpston and Bourne/Bainton departing patterns.');
        assert.notEqual(austerby202, bourne202, 'PE1 Bourne/Bainton branch is distinct from the Austerby principal pattern.');
        const terminal202 = outcome.pe1202StageTrace?.terminalRows ?? [];
        const retainedArrivalIds202 = terminal202.flatMap(row => row.terminusDecision?.arrivalEvidence ?? []);
        assert.ok(retainedArrivalIds202.some(id => /east_midlands:4866:0:/.test(id) || /PF0007016:2-4[0-4]/.test(id)), 'PE1 route 202 must retain its Queensgate-arriving journeys in the departing rows’ terminus evidence.');
        assert.ok(!terminal202.some(row => /Peterborough Bus Station/i.test(row.destination || '')), 'PE1 route 202 duplicate arrival planner row must stay suppressed at the Queensgate terminus.');
        assert.match(austerby202['Served at'] || '', /Bay 9/i, 'PE1 Austerby pattern must retain the Queensgate Bay 9 assessed-stop population.');
        assert.match(austerby202['Typical frequency'] || '', /Mon-Fri: 1 journey\/day/i, 'PE1 Austerby pattern is one weekday journey, separate from the Bourne branch.');
        assert.match(austerby202['Operating period at stop'] || '', /07:10/i, 'PE1 Austerby pattern must retain its selected-stop 07:10 departure.');
        assert.match(bourne202['Served at'] || '', /Bay 9/i, 'PE1 Bourne/Bainton branch must retain the Queensgate Bay 9 selected stop.');
        assert.match(bourne202['Principal locations'] || '', /Phillips Court/i, 'PE1 Bourne branch must retain its distinct intermediate Phillips Court path.');
        assert.match(bourne202['Typical frequency'] || '', /Mon-Fri: 1 journey\/day/i, 'PE1 Bourne/Bainton branch must remain a distinct weekday journey population.');
        assert.match(bourne202['Operating period at stop'] || '', /07:45/i, 'PE1 Bourne/Bainton branch must retain its selected-stop 07:45 departure.');
        for (const [label, browserRow] of [['Austerby', austerby202], ['Bourne', bourne202]]) {
          const wordRow = word202.find(candidate => candidate['Direction / main service pattern'] === browserRow['Direction / main service pattern']);
          assert.ok(wordRow, `PE1 Word export is missing the ${label} route-202 pattern.`);
          for (const field of ['Served at', 'Principal locations', 'Typical frequency', 'Operating period at stop']) {
            const normalizedWord = wordRow[field].replace(/;\s*/g, ' ').replace(/\s+/g, ' ').trim();
            const normalizedBrowser = browserRow[field].replace(/;\s*/g, ' ').replace(/\s+/g, ' ').trim();
            assert.equal(normalizedWord, normalizedBrowser, `PE1 Browser/Word ${label} route-202 ${field} diverged.`);
          }
        }
        assert.doesNotMatch(renderedServiceNotes.join(' '), /Additional services: Some route 202 journeys also serve Bourne Bus Station\./i, 'PE1 Browser must not repeat the Bourne destination as an additional-services note.');
        assert.doesNotMatch(exportedWordText, /Additional services: Some route 202 journeys also serve Bourne Bus Station\./i, 'PE1 Word must not repeat the Bourne destination as an additional-services note.');
        const rows102 = rendered.filter(row => row.Route === '102');
        const keys102 = rows102.map(row => [row['Direction / main service pattern'], row['Principal locations'], row['Typical frequency']].join('|').toLowerCase().replace(/\s+/g, ' ').trim());
        assert.ok(rows102.length > 0 && new Set(keys102).size === keys102.length, `PE1 route 102 has no rendered rows or duplicate presentations (${rows102.length} total, ${new Set(keys102).size} distinct).`);
        const rowsX4 = rendered.filter(row => row.Route === 'X4');
        const x4Notes = renderedServiceNotes.filter(note => /\bX4\b/i.test(note) && /Kings School/i.test(note)).join(' ');
        // Queensgate is an X4 route terminus: the reciprocal arriving
        // direction is retained in evidence and intentionally suppressed as
        // a duplicate useful planner row. Keep the regular departing service
        // visible alongside its route-scoped school short-working note.
        const x4BrowserAccepted = rowsX4.length >= 1
          && rowsX4.some(row => /Towards Corby/i.test(row['Direction / main service pattern']))
          && rowsX4.some(row => /Sat:|Sun:/i.test(`${row['Typical frequency']} ${row['Operating period at stop']}`))
          && /X4.*Kings School.*(?:School-day journeys only|weekdays only)/i.test(x4Notes);
        assert.ok(x4BrowserAccepted, `PE1 X4 does not visibly preserve its regular departing principal service and a route-scoped qualified school short working in the normal browser UI. Rendered X4 rows=${rowsX4.length}; X4 note text=${JSON.stringify(x4Notes)}.`);
        assert.doesNotMatch(x4Notes, /X4\s*[–-]\s*School-day journeys only\./i, 'PE1 X4 must not be labelled school-only as a whole route.');
        assert.doesNotMatch(exportedWordText, /X4\s*[–-]\s*School-day journeys only\./i, 'PE1 Word must not classify the whole X4 as school-only.');
        const x4WordShortWorking = exportedWordParagraphs.filter(paragraph => /Short workings:/i.test(paragraph)
          && /\bX4\b/i.test(paragraph) && /Kings School/i.test(paragraph)).join(' ');
        assert.match(x4WordShortWorking, /X4\b[^.]*Kings School[^.]*(?:School-day journeys only|weekdays only)/i, 'PE1 Word export does not preserve the qualification within the X4 school short-working paragraph.');
        assert.ok(rows102.every(row => row['Direction / main service pattern'] && row['Principal locations']), 'Remaining PE1 route 102 rows lack visible distinction labels.');
        const inflatedFrequencyControls = [
          ['1', /Werrington Centre/i, 'Mon-Fri'],
          ['5', /Yaxley/i, 'Sun'],
          ['33', /City Hospital/i, 'Mon-Sat']
        ];
        for (const [route, direction, days] of inflatedFrequencyControls) {
          const row = rendered.find(candidate => candidate.Route === route && direction.test(candidate['Direction / main service pattern'] || ''));
          assert.ok(row, `PE1 route ${route} selected direction ${direction} is missing.`);
          assert.match(row['Served at'] || '', /\*/, `PE1 route ${route} ${direction} does not identify its selected assessed stop.`);
          const dayPattern = days === 'Mon-Fri' ? 'Mon-(?:Fri|Sat|Sun)' : days;
          const frequency = row['Typical frequency'].match(new RegExp('(?:^|\\s)' + dayPattern + ':\\s*([\\s\\S]*?)(?=\\s(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:-|:)|$)', 'i'))?.[1];
          assert.ok(frequency, `PE1 route ${route} has no ${days} frequency for selected direction ${direction}.`);
          assert.doesNotMatch(frequency, /(?:every|~)\s*5\s*mins/i, `PE1 route ${route} ${direction} remains approximately every five minutes in ${days}.`);
        }
        assert.doesNotMatch(exportedWordText, /1[\s\S]{0,300}Towards Werrington Centre[\s\S]{0,250}(?:every|~)\s*5\s*mins/i, 'PE1 Word route 1 Werrington frequency remains inflated.');
        assert.doesNotMatch(exportedWordText, /5[\s\S]{0,300}Towards Yaxley[\s\S]{0,250}Sun:[^\n]{0,50}(?:every|~)\s*5\s*mins/i, 'PE1 Word route 5 Yaxley Sunday frequency remains inflated.');
        assert.doesNotMatch(exportedWordText, /33[\s\S]{0,300}Towards City Hospital[\s\S]{0,250}(?:every|~)\s*5\s*mins/i, 'PE1 Word route 33 City Hospital frequency remains inflated.');
        for (const route of ['27', '101', '201']) {
          const routeGlobalQualification = new RegExp(`Service qualification:\\s*[^.]*\\b${route}\\s*[–-]\\s*(?:School-day journeys only|Non-school days only)`, 'i');
          assert.doesNotMatch(renderedServiceNotes.join(' '), routeGlobalQualification,
            `PE1 Browser route ${route} must not receive a whole-route calendar qualification from a variant.`);
          assert.doesNotMatch(exportedWordText, routeGlobalQualification,
            `PE1 Word route ${route} must not receive a whole-route calendar qualification from a variant.`);
        }
        assert.doesNotMatch(renderedServiceNotes.join(' '), /Service qualification:\s*Operating days could not be fully confirmed/i,
          'PE1 Browser must not show an unscoped operating-days qualification left by route 101 calendar evidence.');
        assert.doesNotMatch(exportedWordText, /Service qualification:\s*Operating days could not be fully confirmed/i,
          'PE1 Word must not show an unscoped operating-days qualification left by route 101 calendar evidence.');
      }
      if (control.id === 'enfield') {
        for (const route of ['121', '191', 'W8']) {
          const routeRows = rendered.filter(row => row.Route === route);
          if (routeRows.length) {
            const routeNotes = renderedServiceNotes.filter(note => new RegExp(`(?:^|\\b)${route}(?:\\b|\\s*[–-])`, 'i').test(note)).join(' ');
            assert.doesNotMatch(`${routeRows.map(row => `${row['Typical frequency']} ${row['Operating period at stop']}`).join(' ')} ${routeNotes}`,
              new RegExp(`${route}\\s*[–-]\\s*School-day journeys only|School-day journeys only\\.?`, 'i'), `Enfield normal term-time route ${route} was classified as school-only.`);
          }
        }
        const route629 = rendered.filter(row => row.Route === '629');
        if (route629.length) {
          const route629Notes = renderedServiceNotes.filter(note => /(?:^|\b)629(?:\b|\s*[–-])/i.test(note)).join(' ');
          assert.match(`${route629.map(row => `${row['Typical frequency']} ${row['Operating period at stop']}`).join(' ')} ${route629Notes}`, /School days|School-day journeys only/i,
            'Enfield 629 must remain qualified as a school-day service where present.');
        }
      }
      if (!outcome.standaloneMap) {
        const standaloneMapPromise = page.waitForEvent('download', { timeout: 30000 });
        await page.locator('#exportAssessmentMap').click();
        const standaloneMap = await standaloneMapPromise;
        const standaloneMapPath = path.join(wordDirectory, `atlas-s2e1-${control.id}-standalone-map.pdf`);
        await standaloneMap.saveAs(standaloneMapPath);
        const standaloneMapBytes = await readFile(standaloneMapPath);
        assert.equal(standaloneMapBytes.subarray(0, 8).toString('ascii'), '%PDF-1.4', 'Standalone assessment map must be a generated PDF.');
        assert.ok(standaloneMapBytes.includes(Buffer.from('/MediaBox [0 0 1190.55 841.89]')), 'Standalone map PDF must use a landscape A3 page.');
        assert.match(standaloneMap.suggestedFilename(), /^Bus Assessment Map/i, 'Standalone map must use a neutral planning-facing filename.');
        assert.doesNotMatch(standaloneMap.suggestedFilename(), /ATLAS/i, 'Standalone map filename must not expose the internal product name.');
        outcome.standaloneMap = { format: 'PDF', page: 'A3 landscape', validSignature: true, neutralFilename: standaloneMap.suggestedFilename() };
      }
      report.controls[control.id] = outcome;
    } catch (error) {
      outcome.outcome = 'FAIL';
      outcome.error = error.message;
      try { outcome.exportStatus = await page.locator('#exportStatus').innerText(); } catch {}
      try { outcome.visibleStatus = (await page.locator('#taskStatusMessage').innerText()).trim(); } catch {}
      try { outcome.visibleRows = await page.locator('#serviceTable tbody tr:not(.service-note)').evaluateAll(rows => rows.map(row => [...row.querySelectorAll('td[data-label]')].map(cell => [cell.dataset.label, cell.innerText.replace(/\s+/g, ' ').trim()]))); } catch {}
      try { outcome.visibleStopIds = await page.locator('#evidenceRows tr[data-stop-id]').evaluateAll(rows => rows.map(row => row.dataset.stopId)); } catch {}
      report.controls[control.id] = outcome;
      fail(control.id, error.message);
    }
  }
  const expectedTfl400s = process.env.ATLAS_AUDIT_LIVE_TFL === '1' || process.env.ATLAS_TFL_REPLAY_CAPTURE
    ? failedResponses.filter(response => response.url.startsWith('https://api.tfl.gov.uk/') && response.status === 400).length
    : 0;
  const handledTfl400ConsoleErrors = errors.filter(message => /Failed to load resource: the server responded with a status of 400 \(Bad Request\)/i.test(message)).length;
  const unhandledErrors = errors.filter(message => !/Failed to load resource: the server responded with a status of 400 \(Bad Request\)/i.test(message));
  assert.equal(handledTfl400ConsoleErrors, expectedTfl400s, 'Live or recorded TfL HTTP 400 responses and browser console reports must reconcile exactly.');
  assert.equal(unhandledErrors.length, 0, `Browser console errors: ${unhandledErrors.join('; ')}`);
  assert.equal(failedRequests.length, 0, `Failed browser requests: ${JSON.stringify(failedRequests)}`);
  const expectedRecordedTfl400s = process.env.ATLAS_AUDIT_LIVE_TFL === '1' || process.env.ATLAS_TFL_REPLAY_CAPTURE
    ? failedResponses.filter(response => response.url.startsWith('https://api.tfl.gov.uk/') && response.status === 400)
    : [];
  const unexpectedHttpFailures = failedResponses.filter(response => !expectedRecordedTfl400s.includes(response));
  assert.equal(unexpectedHttpFailures.length, 0, `Unexpected HTTP failures: ${JSON.stringify(unexpectedHttpFailures)}`);
  for (const response of expectedRecordedTfl400s) {
    const match = response.url.match(/\/Line\/([^/]+)\/Timetable\/([^/?]+)/i);
    assert.ok(match, `Captured TfL HTTP 400 did not identify its route and StopPoint: ${response.url}`);
    const route = decodeURIComponent(match[1]);
    const stopId = decodeURIComponent(match[2]);
    const routeEvidence = Object.values(report.controls).map(control => control.expandedSourcesAndChecks || control.sourcesAndChecks).join('\n');
    assert.match(routeEvidence, new RegExp(`Route ${route}[^\\n]*Stop ${stopId}`, 'i'), `The captured TfL HTTP 400 for ${route} / ${stopId} is not scoped to a Sources & Checks item.`);
  }
  assert.equal(externalRequests.length, 0, `Unexpected external requests: ${externalRequests.join(', ')}`);
} catch (error) {
  fail('audit-harness', error.message);
} finally {
  await browser?.close();
  if (server?.listening) await new Promise(resolve => server.close(resolve));
}

report.browserErrors = errors;
report.runtimeIdentity.assessmentRuns = controls.map(control => {
  const outcome = report.controls[control.id] ?? {};
  return {
    controlId: control.id,
    selectionMode: outcome.assessmentParameters?.selectionMode ?? (control.assessmentMode === 'nearest' ? 'nearest-stop-group' : 'radius'),
    requestedRadiusMetres: outcome.assessmentParameters?.requestedRadiusMetres ?? control.radius,
    effectiveRadiusMetres: outcome.assessmentParameters?.effectiveRadiusMetres ?? (control.assessmentMode === 'nearest' ? null : control.radius),
    selectedStopIds: (outcome.assessedStopRows ?? []).map(stop => String(stop.id)).sort(),
    resultState: outcome.status ?? outcome.outcome ?? 'completed'
  };
});
const fullWalthamCount = Number(report.controls['waltham-cross']?.evidenceSummary?.match(/([0-9]+) assessed\b/)?.[1] || 0);
const nearestWalthamCount = Number(report.controls['waltham-cross-nearest']?.assessedStopCount || 0);
if (fullWalthamCount && nearestWalthamCount) {
  try { assert.ok(nearestWalthamCount < fullWalthamCount, `Nearest Waltham must retain a smaller logical stop group than the full-radius assessment (${nearestWalthamCount} vs ${fullWalthamCount}).`); }
  catch (error) { report.failures.push({ id: 'waltham-cross-nearest', reason: error.message }); }
}
report.tflReplayRequests = tflReplayRequests;
if (process.env.ATLAS_TFL_REPLAY_CAPTURE) {
  const unusedResponses = [...recordedTflResponseQueues.entries()].flatMap(([key, queue]) => queue.map(response => ({ key, status: response.status })));
  report.recordedTflReplay = { capturePath: 'privacy-safe TfL replay fixture', matchedResponses: [...recordedTflReplayCounts.values()].reduce((sum, count) => sum + count, 0), misses: recordedTflReplayMisses, unusedResponses };
  const captureBytes = await readFile(path.resolve(process.env.ATLAS_TFL_REPLAY_CAPTURE));
  report.runtimeIdentity.tflEvidence = {
    mode: 'captured TfL response replay',
    capturePath: 'privacy-safe TfL replay fixture',
    captureSha256: createHash('sha256').update(captureBytes).digest('hex'),
    matchedResponses: report.recordedTflReplay.matchedResponses,
    misses: report.recordedTflReplay.misses.length,
    unusedResponses: report.recordedTflReplay.unusedResponses.length,
    failedBrowserRequests: failedRequests.length,
    expectedHttp400s: failedResponses.filter(response => response.url.startsWith('https://api.tfl.gov.uk/') && response.status === 400).map(response => ({ url: safeTflUrlForReport(response.url), status: response.status }))
  };
  if (recordedTflReplayMisses.length || unusedResponses.length) fail('recorded-TfL-replay', `Exact recorded TfL replay mismatch: ${JSON.stringify(report.recordedTflReplay)}`);
}
if (liveTflCaptures.length) {
  const capturePath = path.resolve(process.env.ATLAS_TFL_CAPTURE_PATH || 'tmp/atlas-live-tfl-replay-capture.json');
  const captureDocument = { schema: 'atlas-tfl-live-response-capture-v1', capturedAt: new Date().toISOString(), sourceEnvironment: 'live TfL API responses captured during isolated headless review-v2 replay', candidateRoot, candidateManifestDigests, responses: liveTflCaptures };
  const captureBytes = Buffer.from(JSON.stringify(captureDocument, null, 2));
  await mkdir(path.dirname(capturePath), { recursive: true });
  await writeFile(capturePath, captureBytes);
  report.liveTflCapture = { path: capturePath, responseCount: liveTflCaptures.length, sha256: createHash('sha256').update(captureBytes).digest('hex') };
}
report.failedRequests = failedRequests;
report.failedResponses = failedResponses;
report.externalRequests = externalRequests;
report.statusManifestFallbacks = statusManifestFallbacks;
report.statusManifestNote = 'The Run #75 candidate and production checkout do not include the separately published status manifest; the localhost audit supplies 204 No Content, and the normal app reports status unavailable. This response is independent of Bus assessment data.';
report.readiness = report.failures.length ? 'NOT_READY_FOR_MANUAL_RE-ACCEPTANCE' : 'READY_FOR_TECHNICAL_DIRECTOR_REVIEW_BEFORE_MANUAL_RE-ACCEPTANCE';
report.candidateRoot = 'immutable Run #75 candidate data root';
report.runtimeIdentity.worktreeRoot = 'application checkout';
report.runtimeIdentity.v2DataRoot = 'immutable Run #75 candidate data root';
report.runtimeIdentity.tflIbusDataRoot = 'coherent Run #75 iBus fixture';
delete report.runtimeIdentity.rootId;
delete report.runtimeIdentity.v2RootId;
delete report.runtimeIdentity.tflIbusRootId;
if (report.recordedTflReplay) report.recordedTflReplay.capturePath = 'privacy-reviewed TfL replay fixture';
if (report.runtimeIdentity.tflEvidence) report.runtimeIdentity.tflEvidence.capturePath = 'privacy-reviewed TfL replay fixture';
if (report.liveTflCapture) report.liveTflCapture.path = 'live TfL capture path withheld';
report.controls = Object.fromEntries(Object.entries(report.controls).map(([controlId, result]) => [controlId, {
  status: result.status ?? result.outcome ?? 'completed',
  acknowledgementRecorded: Boolean(result.acknowledgement),
  wordExportVerified: Boolean(result.wordArtifact),
  mapExportVerified: Boolean(result.standaloneMap),
  assessedStopCount: result.assessedStopRows?.length ?? 0,
  sourceReviewItemCount: result.sourceReviewRecordCount ?? 0,
  technicalDetailsHidden: result.technicalDetailsHidden ?? true
}]));
delete report.runtimeIdentity.assessmentRuns;
if (reportArg) {
  const destination = path.resolve(reportArg);
  await mkdir(path.dirname(destination), { recursive: true });
  await (await import('node:fs/promises')).writeFile(destination, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (report.failures.length) {
  const annotation = report.failures.map(failure => `${failure.id}: ${failure.reason}`).join(' | ')
    .replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  process.stdout.write(`::error title=Normal-product acceptance failure::${annotation}\n`);
  process.exitCode = 1;
}
