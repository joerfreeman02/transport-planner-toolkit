import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createAuthoritativeBusTimetableAdapter } from '../../src/atlas/adapters/authoritative-bus-timetable-adapter.mjs';
import { createTflIbusOperatorAdapter } from '../../src/atlas/adapters/tfl-ibus-operator-adapter.mjs';
import { createBusAssessment } from '../../src/atlas/application/bus-assessment.mjs';
import { buildBusWordTables } from '../../src/atlas/presentation/bus-word-export.mjs';

const indexPath = process.env.ATLAS_TEST_TFL_IBUS_INDEX_PATH;
if (!indexPath) throw new Error('Set ATLAS_TEST_TFL_IBUS_INDEX_PATH to the derived candidate official iBus index.');
const index = JSON.parse(await fs.readFile(path.resolve(indexPath), 'utf8'));
const pattern = index.patterns.find(row => row.serviceLineNo === '166' && row.patternIdx === '5329');
assert.ok(pattern, 'the official candidate retains productive route 166 pattern 5329');
assert.equal(pattern.completeness, 'incomplete');
assert.deepEqual(pattern.unresolvedStopReferences.map(row => [row.sequenceNo, row.stopPointIdx, row.mappingStatus]), [[52, '25963', 'missing-naptan-code']]);
assert.equal(pattern.orderedStopPointIds.length, 0, 'a shortened ordered NaPTAN sequence is never presented as complete');
assert.ok(pattern.orderedStopReferences.length >= 52 && pattern.orderedStopReferences.every((row, position, rows) => position === 0 || row.sequenceNo > rows[position - 1].sequenceNo), 'all source references survive in strict sequence order');
assert.equal(pattern.orderedStopReferences.find(row => row.sequenceNo === 52)?.stopPointIdx, '25963');

const first = pattern.orderedStopReferences[0];
const last = pattern.orderedStopReferences.at(-1);
const assessed = pattern.orderedStopReferences.find(row => row.mappingStatus === 'resolved' && row.sequenceNo > 1 && row.sequenceNo < 52)
  ?? pattern.orderedStopReferences.find(row => row.mappingStatus === 'resolved');
assert.ok(first?.naptanCode && last?.naptanCode && assessed?.naptanCode);
const routePatternStopIds = pattern.orderedStopReferences.map(row => row.naptanCode ?? `unmapped:${row.stopPointIdx}`);
const activeJourney = pattern.journeys.find(journey => journey.calendarEvidence.some(row => row.calendarDay === index.assessmentDate && row.blockRunsOnDay === true));
assert.ok(activeJourney, 'the affected productive pattern has active schedule evidence on the candidate date');
const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const activeWeekday = dayNames[new Date(`${index.assessmentDate}T12:00:00Z`).getUTCDay()];
const service = {
  id: 'tfl:166:partial-pattern-review', routeNumber: '166', operator: '', origin: 'Candidate pattern origin',
  destination: 'Candidate pattern destination', direction: 'outbound',
  originStopPointId: first.naptanCode, destinationStopPointId: last.naptanCode,
  routePatternStopIds, stopSchedules: { [assessed.naptanCode]: Object.fromEntries(dayNames.map(day => [day, day === activeWeekday ? [420] : []])) },
  source: { provider: 'TfL', lineId: '166', requestedLineId: '166', requestedStopPointId: assessed.naptanCode, routePatternStartIsAssessedStop: false }
};
const tfl = {
  servicesForStop: async () => ({ ok: true, data: [service], warnings: [], provenance: { source: 'TfL', timetableConclusion: 'MATCHED' } }),
  routeSequencesForLineDirections: async requests => ({ ok: true, data: requests.map(request => ({ ...request, sequences: [] })), warnings: [], provenance: {} })
};
const national = { servicesForStops: async () => ({ ok: true, data: [], warnings: [], provenance: { source: 'BODS', nationalSourceAvailable: true } }) };
const timetableData = createAuthoritativeBusTimetableAdapter({
  tflAdapter: tfl, nationalAdapter: national, londonSupplementAdapter: national,
  tflIbusOperatorAdapter: createTflIbusOperatorAdapter({ index, clock: () => new Date(`${index.assessmentDate}T12:00:00`) }),
  londonCoverage: () => true
});
const stop = {
  id: assessed.naptanCode, name: 'Route 166 affected pattern control', routes: ['166'],
  timetableAuthority: 'TfL', timetableAuthorities: ['TfL'], routeAuthorities: { '166': ['TfL'] },
  latitude: 51.5, longitude: -0.1, distanceMetres: 0
};
const assessmentApp = createBusAssessment({
  stopDiscovery: { nearbyStops: async () => ({ ok: true, data: [stop], warnings: [], provenance: { source: 'TfL StopPoint', stopCoverageComplete: true } }) },
  timetableData,
  accessRouting: { matrix: async (_site, stops) => ({ ok: true, routes: stops.map(() => ({ status: 'routed', distanceMetres: 100, durationSeconds: 60 })), warnings: [], provenance: {} }) }
});
const assessment = await assessmentApp.assess({ latitude: 51.5, longitude: -0.1 }, { mode: 'full', assessmentDate: index.assessmentDate });
const review = assessment.reviewItems.find(item => item.code === 'service-source-evidence' && item.route === '166');
assert.ok(review, 'Sources & Checks exposes an actionable qualification for the affected assessment');
assert.equal(review.stop, assessed.naptanCode);
assert.match(review.message, /pattern 5329.*Stop_Point_Idx 25963, sequence 52/);
assert.match(review.message, /No service-absence conclusion is supported/);
assert.notEqual(assessment.services.find(row => row.routeNumber === '166')?.operator, activeJourney.operatorName,
  'the incomplete iBus pattern does not provide an operator claim');

const word = buildBusWordTables(assessment);
assert.match(JSON.stringify(word), /Stop_Point_Idx 25963, sequence 52/,
  'the same scoped source qualification is preserved in Word evidence output');
console.log('PASS official 166/5329 candidate assessment qualification; Sources & Checks and Word preserve the unresolved source reference.');
