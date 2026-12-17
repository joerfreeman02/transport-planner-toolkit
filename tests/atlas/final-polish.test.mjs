import assert from 'node:assert/strict';
import { isTerminalArrivalRow } from '../../src/atlas/domain/bus-planner-summary.mjs';
import { plannerEvidenceReviewNotes, plannerNotesForDisplay, plannerServiceNoteForDisplay, plannerTimingLines, stopRoutesPresentation } from '../../src/atlas/domain/bus-source-presentation.mjs';
import { buildBusWordTables } from '../../src/atlas/presentation/bus-word-export.mjs';
import { docxBlob } from '../../assets/js/word-export.js';

const terminal = { terminusDecision: { proven:true, presentation:'arrival-only-suppress', terminalStopPointIds:['C'] },
  stopIds:['C'], rawServiceSummaries:[{ rawServiceSummaries:[{ routePatternStopIds:['A','B','C'], stopSchedules:{ C:{ monday:[600] } } }] }] };
assert.equal(isTerminalArrivalRow(terminal), true);
const record = terminal.rawServiceSummaries[0].rawServiceSummaries[0];
for (const change of [{ circular:true }, { routePatternStopIds:['A','C','D'] }, { routePatternStopIds:['C','A','C'] },
  { departureEvidenceByDay:{ monday:[{stopPointId:'C', occurrenceRole:'boarding'}] } },
  { departureEvidenceByDay:{ monday:[{stopPointId:'C'}] } }]) {
  assert.equal(isTerminalArrivalRow({ ...terminal, rawServiceSummaries:[{rawServiceSummaries:[{...record,...change}]}] }), false);
}
assert.equal(isTerminalArrivalRow({ ...terminal, terminusDecision:{ proven:false } }), false);
assert.equal(isTerminalArrivalRow({ ...terminal,
  terminusDecision:{ ...terminal.terminusDecision, arrivalEvidence:['source-arrival'], departureEvidence:[] },
  rawServiceSummaries:[{ rawServiceSummaries:[{ ...record, departureEvidenceByDay:{ monday:[{stopPointId:'C'}] } }] }] }), true);
assert.equal(isTerminalArrivalRow({ ...terminal,
  terminusDecision:{ ...terminal.terminusDecision, arrivalEvidence:['source-arrival'], departureEvidence:[] },
  rawServiceSummaries:[{ rawServiceSummaries:[{ ...record, departureEvidenceByDay:{ monday:[{stopPointId:'C', pickupType:'0'}] } }] }] }), false);

const service = { routeNumber:'X', publicRouteNumbers:['X'],
  serviceNote:'Intermediate stop patterns vary, including Oak Road, Market Square; other intermediate calls also vary. Operating days could not be fully confirmed; check the timetable before use.',
  plannerNotes:{ serviceQualification:'X – weekdays only', reviewNote:'Destination requires review before formal use.' },
  typicalFrequencyLines:['Mon-Fri: 2 journeys/day','Sat-Sun: No scheduled service','Calendar not confirmed (additional): Mon-Fri: 1 journey/day'],
  operatingPeriodLines:['Mon-Fri: 08:00–16:00','Sat-Sun: No scheduled service'],
  rawServiceSummaries:[{ rawServiceSummaries:[
    { routePatternStops:[{name:'Oak Road'},{name:'Market Square'}] },
    { routePatternStops:[{name:'Market Square'},{name:'Station'}] }
  ] }] };
assert.equal(plannerServiceNoteForDisplay(service), 'Some journeys also serve Oak Road.');
assert.equal(plannerNotesForDisplay(service).serviceQualification, 'X – weekdays only', 'Unconfirmed timing prevents redundant-calendar suppression');
assert.equal(plannerNotesForDisplay({ ...service, plannerNotes:{ serviceQualification:'Intermediate stop patterns vary, including Oak Road and Market Square.' } }).serviceQualification, 'Some journeys also serve Oak Road.');
const confirmed = { ...service, typicalFrequencyLines:service.typicalFrequencyLines.slice(0,2) };
assert.equal(plannerNotesForDisplay(confirmed).serviceQualification, null);
assert.deepEqual(plannerTimingLines(service,'typicalFrequencyLines'), service.typicalFrequencyLines.slice(0,2));
assert.ok(plannerEvidenceReviewNotes(service).some(note => note.includes('Calendar not confirmed')));
assert.equal(stopRoutesPresentation({ routes:[], hadRecordedRoutes:true }), 'No selected service');
assert.match(stopRoutesPresentation({ routes:[] }), /No routes recorded/);

const result = { ok:true, stops:[], plannerServiceSummaries:[{...service, directionPatternText:'Towards Station',
  servedAtText:'Station', principalLocationsText:'Station', publicRouteFamilyKey:'X' }],
  reviewItems:[{ code:'service-source-evidence', route:'X', source:'TNDS', message:'Operating days could not be fully confirmed; check the timetable before use.' }] };
const tables = buildBusWordTables(result);
const serviceText = JSON.stringify(tables[1]);
assert.doesNotMatch(serviceText, /Operating days could not|Calendar not confirmed|Service qualification|Intermediate stop patterns vary/);
assert.match(serviceText, /Some journeys also serve Oak Road/);
assert.ok(tables.some(table => /Sources & Checks/.test(table.caption)));
const xml = new TextDecoder().decode(new Uint8Array(await docxBlob('Bus',tables).arrayBuffer()));
assert.match(xml, /<w:tblHeader\/>/);
assert.match(xml, /<w:keepNext\/>/);
assert.match(xml, /Operating days need checking/);
console.log('PASS final polish evidence separation, ordered patterns, terminal roles and Word pagination.');
