import assert from 'node:assert/strict';
import { createAuthoritativeBusTimetableAdapter } from '../../src/atlas/adapters/authoritative-bus-timetable-adapter.mjs';
import { createBusAssessment } from '../../src/atlas/application/bus-assessment.mjs';
import { buildServicePresentation } from '../../src/atlas/domain/bus-service-assessment.mjs';
import { buildBusWordTables } from '../../src/atlas/presentation/bus-word-export.mjs';
import { buildAssessmentMapExtent } from '../../src/atlas/presentation/bus-map-extent.mjs';
import { buildAssessmentMapPdf } from '../../src/atlas/presentation/bus-map-pdf.mjs';

const stop = {
  id: '490001063D', name: 'Chingford Station', indicator: 'D', latitude: 51.633, longitude: 0.0,
  routes: ['313'], timetableAuthority: 'TfL', timetableAuthorities: ['TfL'], routeAuthorities: { '313': ['TfL'] },
  walking: { status: 'routed', distanceMetres: 120 }, cycling: { status: 'routed', distanceMetres: 145 }
};
const week = { monday: [420, 450, 480], tuesday: [420, 450, 480], wednesday: [420, 450, 480], thursday: [420, 450, 480], friday: [420, 450, 480], saturday: [450], sunday: [] };
const tfl = {
  routeMetadataForLines: async () => ({ ok: true, data: [], warnings: [], provenance: { source: 'TfL' } }),
  servicesForStop: async () => ({ ok: true, data: [{
    id: 'tfl:313:outbound:regular', routeNumber: '313', operator: '', origin: 'Chingford Station', destination: 'Dame Alice Owen’s School', direction: 'outbound',
    provider: 'TfL', primaryAuthority: 'TfL', timetableSource: 'TfL', source: { provider: 'TfL', lineId: '313', routeMetadata: 'matched' },
    routePatternStopIds: ['490001063D', 'A', 'B'], routePatternStops: [{ id: '490001063D', name: 'Chingford Station' }, { id: 'A', name: 'Enfield Town' }, { id: 'B', name: 'Dame Alice Owen’s School' }],
    principalLocations: ['Enfield Town'], stopSchedules: { '490001063D': week },
    calendarEvidence: [{ daysOfWeek: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'], calendarProfileId: 'ordinary', sourceCalendarLabel: 'Monday to Friday' }],
    frequencyEvidence: [], operatingPeriodEvidence: []
  }], warnings: [], provenance: { timetableConclusion: 'MATCHED', nationalSourceAvailable: true } }),
  routeSequencesForLineDirections: async () => ({ ok: true, data: [], warnings: [], provenance: {} })
};
const emptyNational = { servicesForStops: async () => ({ ok: true, data: [], warnings: [], provenance: { source: 'BODS/TNDS', nationalSourceAvailable: true, timetableConclusion: 'NO_CURRENT_MATCH' } }) };
const timetable = createAuthoritativeBusTimetableAdapter({ tflAdapter: tfl, nationalAdapter: emptyNational, londonSupplementAdapter: emptyNational, londonCoverage: () => true, tflIbusProfile: 'optional-preview' });
const assessment = createBusAssessment({
  stopDiscovery: { nearbyStops: async () => ({ ok: true, data: [stop], evidence: [], warnings: [], provenance: { source: 'TfL StopPoint', stopCoverageComplete: true } }) },
  timetableData: timetable,
  accessRouting: { matrix: async (_site, stops, mode) => ({ ok: true, routes: stops.map(() => ({ status: 'routed', distanceMetres: mode === 'walk' ? 120 : 145, durationSeconds: 90 })), warnings: [], provenance: { source: 'test route fixture' } }) }
});
const result = await assessment.assess({ latitude: 51.633, longitude: 0.0 }, { mode: 'nearest', radius: 700, assessmentDate: '2026-12-04' });
assert.equal(result.ok, true);
assert.equal(result.nearestGroup.anchorStopId, '490001063D');
assert.equal(result.nearestGroup.anchorWalkingDistanceMetres, 120);
assert.equal(result.serviceSummaries.length, 1);
assert.equal(result.serviceSummaries[0].routeNumber, '313');
assert.deepEqual(result.serviceSummaries[0].departuresByDay.monday, [420, 450, 480]);
assert.deepEqual(result.serviceSummaries[0].calendarEvidence[0].daysOfWeek, ['monday', 'tuesday', 'wednesday', 'thursday', 'friday']);
assert.equal(result.serviceSummaries[0].operator, 'Operator not supplied in the timetable');
assert.equal(result.reviewItems.some(item => /iBus operator enrichment/i.test(item.message)), false, 'optional operator enrichment alone must not create a review gate');
assert.equal(result.warnings.some(message => /intentionally omitted in this non-production preview/i.test(message)), false, 'optional operator enrichment alone must not create an assessment-wide warning');
assert.equal(result.provenance.timetables.tflIbusSourceState, 'intentionally-omitted', 'technical provenance remains available');
const bodsOperator = { servicesForStops: async () => ({ ok: true, data: [{
  id: 'bods:313:operator-control', routeNumber: '313', operator: 'Independent Bus Operator', direction: 'outbound',
  stopSchedules: { '490001063D': week }, source: { provider: 'BODS' }, timetableSource: 'BODS'
}], warnings: [], provenance: { source: 'BODS', nationalSourceAvailable: true, timetableConclusion: 'MATCHED' } }) };
const supplementedTimetable = createAuthoritativeBusTimetableAdapter({ tflAdapter: tfl, nationalAdapter: bodsOperator, londonSupplementAdapter: bodsOperator, londonCoverage: () => true, tflIbusProfile: 'optional-preview' });
const supplemented = await supplementedTimetable.servicesForStops([stop], { site: { latitude: 51.633, longitude: 0.0 }, assessmentDate: '2026-12-04' });
const attributed = supplemented.data.find(service => service.provider === 'TfL');
assert.equal(attributed.operator, 'Independent Bus Operator', 'a safe exact-stop BODS consensus retains its operator attribution');
assert.equal(attributed.source.supplementaryOperatorEvidence.provider, 'BODS');
assert.equal((attributed.sourceWarnings ?? []).some(message => /operator attribution is unresolved/i.test(message)), false);
const browserRows = buildServicePresentation(result.serviceSummaries);
assert.equal(browserRows[0].operator, 'Operator not supplied in the timetable');
assert.equal(browserRows[0].destination, 'Dame Alice Owen’s School');
const wordTables = buildBusWordTables(result);
const wordText = wordTables.flatMap(table => table.rows ?? []).map(row => Array.isArray(row) ? row.join(' ') : String(row?.text ?? '')).join(' ');
assert.match(wordText, /Dame Alice Owen/);
assert.match(wordText, /Operator not supplied/);
assert.match(wordText, /Supplementary TfL iBus operator information is unavailable/);
assert.match(wordText, /intentionally omitted from this non-production review preview/);
const extent = buildAssessmentMapExtent({ site: { latitude: 51.633, longitude: 0.0 }, stops: [stop], radiusMetres: 700 });
assert.equal(extent.length, 2);
const a3 = buildAssessmentMapPdf(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 1200, 800);
assert.match(new TextDecoder('latin1').decode(a3), /\/MediaBox \[0 0 1190\.55 841\.89\]/);

console.log('PASS optional-iBus actual application composition, nearest-group qualification, Browser/Word view-model parity, map extent and A3 export-container controls (fixture-backed).');
