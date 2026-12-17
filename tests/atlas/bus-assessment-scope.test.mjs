import assert from 'node:assert/strict';
import { buildServiceSummaries } from '../../src/atlas/domain/bus-service-assessment.mjs';
import { buildPlannerBusServiceSummaries } from '../../src/atlas/domain/bus-planner-summary.mjs';
import { scopeBusAssessment } from '../../src/atlas/domain/bus-assessment-scope.mjs';
import { formatPlannerDistance } from '../../src/atlas/presentation/planner-distance.mjs';
import { withNumericMapReferences } from '../../src/atlas/presentation/bus-map-references.mjs';
import { buildBusWordTables, buildBusTransportStatement } from '../../src/atlas/presentation/bus-word-export.mjs';
import { plannerServiceNoteForDisplay, plannerEvidenceReviewNotes } from '../../src/atlas/domain/bus-source-presentation.mjs';

for (const [value, expected] of [[0, '~0 m'], [2.49, '~0 m'], [2.5, '~5 m'], [12.5, '~15 m'], [1234.9, '~1,235 m'], [null, ''], [-1, ''], [Infinity, '']]) {
  assert.equal(formatPlannerDistance(value), expected);
}
assert.equal(plannerServiceNoteForDisplay({ serviceNote: 'School-day journeys only. Check the operator timetable.',
  plannerNotes: { serviceQualification: 'School-day journeys only.' } }), 'Check the operator timetable.');
assert.equal(plannerServiceNoteForDisplay({ serviceNote: 'Operating days could not be fully confirmed.',
  plannerNotes: { serviceQualification: 'School-day journeys only.' } }), '');
assert.deepEqual(plannerEvidenceReviewNotes({ serviceNote: 'Operating days could not be fully confirmed.' }), ['Operating days could not be fully confirmed.']);
const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const week = minutes => Object.fromEntries(days.map(day => [day, [...minutes]]));
const stops = [
  { id: 'A', name: 'First stop', indicator: 'A', mapReference: 'A', distanceMetres: 92.2, walking: { status: 'routed', distanceMetres: 91.1 }, routes: ['10', '20'] },
  { id: 'B', name: 'Second stop', indicator: 'B', mapReference: 'B', distanceMetres: 112.2, walking: { status: 'routed', distanceMetres: 112.1 }, routes: ['10'] }
];
function record(id, routeNumber, schedules) {
  const stopIds = Object.keys(schedules);
  return { id, routeNumber, operator: 'Example Buses', origin: 'Origin', destination: 'Terminus', direction: 'Terminus',
    directionFamily: 'gtfs:0', sourceRouteIds: [routeNumber], sourceRecordIds: [id],
    routePatternStopIds: ['ORIGIN', 'A', 'B', 'TERMINUS'],
    routePatternStops: [{ id: 'ORIGIN', name: 'Origin' }, { id: 'A', name: 'First stop' }, { id: 'B', name: 'Second stop' }, { id: 'TERMINUS', name: 'Terminus' }],
    stopIds, stopSchedules: Object.fromEntries(Object.entries(schedules).map(([id, minutes]) => [id, week(minutes)])),
    departureEvidenceByDay: Object.fromEntries(days.map(day => [day, Object.entries(schedules).flatMap(([stopPointId, minutes]) => minutes.map(minute => ({ minute, stopPointId, journeyIdentity: `${id}:${day}:${minute}`, provider: 'BODS' })))])),
    calendarProfileId: 'ordinary', timetableSource: 'BODS', provider: 'BODS', primaryAuthority: 'BODS', source: { provider: 'BODS', primaryAuthority: 'BODS' } };
}
const records = [record('ten', '10', { A: [420, 450, 480], B: [425, 485] }), record('twenty', '20', { A: [430, 460] })];
const summaries = buildServiceSummaries(stops, records);
const plannerServiceSummaries = buildPlannerBusServiceSummaries(summaries, stops);
const original = { ok: true, stops, serviceSummaries: summaries, plannerServiceSummaries };
const snapshot = JSON.stringify(original);
const all = new Set(plannerServiceSummaries.map(row => row.id));
const ten = plannerServiceSummaries.find(row => row.routeNumber === '10');
assert.ok(ten && plannerServiceSummaries.some(row => row.routeNumber === '20'));
const scoped = scopeBusAssessment(original, new Set(['B']), all);
assert.deepEqual(scoped.stops.map(stop => stop.id), ['B']);
assert.deepEqual(scoped.stops[0].routes, ['10']);
assert.equal(scoped.plannerServiceSummaries.length, 1);
const row = scoped.plannerServiceSummaries[0];
assert.equal(row.id, ten.id);
assert.equal(row.frequencyBasisStopId, 'B');
assert.ok(!row.servedAtText.includes('First stop'));
assert.ok(row.servedAtText.includes('Second stop'));
assert.deepEqual(row.departuresByDay.monday, [425, 485]);
assert.match(row.servedAtText, /~110 m/);
assert.match(buildBusTransportStatement(scoped), /1 bus stop/);
const word = buildBusWordTables(withNumericMapReferences(scoped), { includeMap: true });
assert.ok(JSON.stringify(word).includes('Second stop'));
assert.ok(!JSON.stringify(word).includes('First stop'));
assert.equal(scopeBusAssessment(original, new Set(['A', 'B']), new Set()).plannerServiceSummaries.length, 0);
assert.deepEqual(scopeBusAssessment(original, new Set(['A', 'B']), new Set()).stops[0].routes, []);
assert.equal(scopeBusAssessment(original, new Set(['A', 'B']), all).plannerServiceSummaries.length, 2);
const terminalReview = { ...original, stops: [{ ...stops[0], routes: ['10','20','99'] }, stops[1]],
  reviewItems: [{ route:'99', stop:'A', code:'calendar-conflict' }, { route:'20', stop:'A', code:'calendar-conflict' }] };
const selectedTen = scopeBusAssessment(terminalReview, new Set(['A']), new Set([ten.id]));
assert.deepEqual(selectedTen.reviewItems.map(item => item.route), ['99'], 'Retain a terminal source disagreement while excluding a deliberately deselected service.');
assert.equal(scopeBusAssessment(terminalReview, new Set(['B']), all).reviewItems.length, 0, 'Remove review evidence for an excluded stop.');
assert.equal(JSON.stringify(original), snapshot, 'Selection must leave source evidence unchanged.');
console.log('Planner distance and reversible assessment-scope controls passed.');
