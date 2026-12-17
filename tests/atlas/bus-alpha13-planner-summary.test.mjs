import assert from 'node:assert/strict';
import { buildPlannerBusServiceSummaries, directionPatternText, foldLowVolumeContainedPlannerRows, plannerServiceSummariesForResult, plannerSourceWarning } from '../../src/atlas/domain/bus-planner-summary.mjs';
import { buildServiceSummaries, calculateTypicalServiceFrequency } from '../../src/atlas/domain/bus-service-assessment.mjs';
import { createAtlasTaskStatus, formatAtlasTaskStatus } from '../../src/atlas/presentation/atlas-task-status.mjs';
import { buildBusWordTables } from '../../src/atlas/presentation/bus-word-export.mjs';

const week = {
  monday: [360, 420, 480, 540, 600, 660],
  tuesday: [360, 420, 480, 540, 600, 660],
  wednesday: [360, 420, 480, 540, 600, 660],
  thursday: [360, 420, 480, 540, 600, 660],
  friday: [360, 420, 480, 540, 600, 660],
  saturday: [480, 540],
  sunday: [600]
};

assert.equal(directionPatternText({ destination: 'Transport Hub arrival', direction: 'Gloucester Transport Hub arrival' }), 'Towards Gloucester Transport Hub', 'A richer matched direction may clarify a generic endpoint name, while terminal-arrival wording stays out of the public label.');
assert.equal(directionPatternText({ destination: 'Transport Hub', direction: 'northbound' }), 'Towards Transport Hub', 'A compass direction cannot replace a more specific destination name.');
assert.equal(directionPatternText({ destination: 'The Talbot', direction: 'North Weald, The Talbot' }), 'Towards The Talbot', 'A comma-separated locality sequence is not an endpoint alias.');
assert.equal(directionPatternText({ destination: 'St Cross', direction: 'St Cross' }), 'Towards St Cross', 'Legitimate place names ending in a double-s sequence remain unchanged.');
const stop = { id: 'A', name: 'Waltham Cross Bus Station', indicator: 'G', distanceMetres: 110, walking: { status: 'routed', distanceMetres: 82 } };
const secondStop = { id: 'B', name: 'Waltham Cross Bus Station', indicator: 'H', distanceMetres: 95, walking: { status: 'routed', distanceMetres: 120 } };
const base = { routeNumber: '657', operator: 'Example Buses', direction: 'outbound', directionFamily: 'gtfs:0', origin: 'Waltham Cross', destination: 'Chingford', principalLocations: ['Enfield', 'Chingford Mount'], routePatternStopIds: ['A', 'B', 'C'], frequencyBasisStopId: 'A', stopIds: ['A'], departuresByDay: week, frequencyEvidence: [], sourceRecordIds: ['main'], serviceNote: 'School-day-only service.' };

const recovered158 = Object.freeze({ id: 'planner:158|towards-chingford', routeNumber: '158', operator: 'Arriva London North', direction: 'towards Chingford Mount', origin: 'Stratford Bus Station', destination: 'Chingford Mount', principalLocations: ['Stratford New Town', 'Leyton', 'Walthamstow Central', 'Walthamstow', 'Blackhorse Road', 'Higham Hill', 'Highams Park', 'Chingford Mount'], principalLocationsText: 'Stratford New Town, Leyton, Walthamstow Central, Walthamstow, Blackhorse Road, Higham Hill, Highams Park, Chingford Mount', stopIds: ['A'], sourceRecordIds: ['tfl:158:inbound', 'bods:158:fallback'], timetableSource: 'TfL', principalLocationState: 'resolved' });
const degraded158 = { ...base, routeNumber: '158', direction: 'inbound', origin: 'Stratford Bus Station', destination: 'Chingford Mount', principalLocations: ['Hall Lane'], stopIds: ['A'], id: 'raw:158' };
const resolved158Rows = plannerServiceSummariesForResult({ plannerServiceSummaries: [recovered158], serviceSummaries: [degraded158], stops: [stop] });
assert.deepEqual(resolved158Rows, [recovered158], 'Browser/Word selection must retain endpoint-resolved planner locations instead of rebuilding from a weaker raw summary.');
const resolved158WordRows = buildBusWordTables({ ok: true, stops: [stop], plannerServiceSummaries: resolved158Rows, serviceSummaries: [degraded158] })[1].rows;
assert.match(resolved158WordRows.map(row => Object.values(row).join(' ')).join(' '), /Stratford New Town.*Highams Park.*Chingford Mount/, 'Word presentation retains the complete resolved 158 principal-location chain.');
const legacyPlannerRows = plannerServiceSummariesForResult({ serviceSummaries: [base], stops: [stop] });
assert.deepEqual(legacyPlannerRows, buildPlannerBusServiceSummaries([base], [stop]), 'Legacy callers without resolved planner rows retain the existing builder behavior.');

const planner = buildPlannerBusServiceSummaries([
  base,
  { ...base, id: 'short', origin: 'Waltham Cross', destination: 'Enfield', routePatternStopIds: ['A', 'B'], departuresByDay: { ...week, monday: [360], tuesday: [360], wednesday: [360], thursday: [360], friday: [360], saturday: [], sunday: [] }, frequencyBasisStopId: 'A', stopIds: ['A'], sourceRecordIds: ['short'], serviceNote: 'Includes scheduled short workings or route variants in this direction; the main origin/destination shown is the most extensive pattern in the source timetable.' },
  { ...base, id: 'other-stop', frequencyBasisStopId: 'B', stopIds: ['B'], departuresByDay: { ...week, monday: [720, 780, 840], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: [], sunday: [] }, sourceRecordIds: ['other-stop'] },
  { ...base, id: 'branch', destination: 'Hoddesdon', routePatternStopIds: ['X', 'Y'], frequencyBasisStopId: 'A', stopIds: ['A'], departuresByDay: { ...week, monday: [400, 500], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: [], sunday: [] }, sourceRecordIds: ['branch'] },
  { ...base, id: 'inbound', direction: 'inbound', directionFamily: 'gtfs:1', origin: 'Chingford', destination: 'Waltham Cross', routePatternStopIds: ['C', 'B', 'A'], frequencyBasisStopId: 'A', stopIds: ['A'], departuresByDay: week, sourceRecordIds: ['inbound'] }
], [stop, secondStop]);

assert.equal(planner.length, 3, 'main direction, genuine branch and opposite direction remain distinct');
const main = planner.find(row => row.destination === 'Chingford');
assert.ok(main);
assert.equal(main.servedAtText, 'Waltham Cross Bus Station — G · ~80 m*\nWaltham Cross Bus Station — H · ~120 m');
assert.deepEqual(main.departuresByDay.monday, [360, 420, 480, 540, 600, 660], 'same-stop short-working departures do not inflate the unrestricted principal frequency, while the short working remains represented');
assert.deepEqual(main.typicalFrequencyLines, ['Mon-Fri: Every ~60 mins', 'Sat: 2 journeys/day', 'Sun: 1 journey/day']);
assert.match(main.operatingPeriodLines.join(' '), /Sun: Departs approx\. 10:00/);
assert.doesNotMatch(main.serviceNote, /School-day journeys only\./, 'a school-day qualification is not shown alongside retained weekend departures');
assert.doesNotMatch(main.serviceNote, /Includes scheduled short workings/);
assert.match(main.plannerNotes?.shortWorkings ?? '', /Enfield/i, 'the excluded same-stop short-working remains a planner-visible variant');
assert.equal(main.directionPatternText, 'Towards Chingford');
assert.equal(planner.filter(row => row.routeNumber === '657').length, 3);

const boardableSameDestinationOriginVariant = buildPlannerBusServiceSummaries([
  {
    id: 'r35-principal', routeNumber: 'R35', operator: 'Fixture operator', timetableSource: 'BODS',
    origin: 'Bus Station', destination: 'Interchange', direction: 'Interchange', directionFamily: 'gtfs:1',
    routePatternStopIds: ['ORIGIN', 'ASSESS', 'NEXT', 'DEST'], stopIds: ['ASSESS'], frequencyBasisStopId: 'ASSESS',
    departuresByDay: { monday: [571, 631, 691, 751, 811, 871, 978, 1056, 1116], tuesday: [571, 631, 691, 751, 811, 871, 978, 1056, 1116], wednesday: [571, 631, 691, 751, 811, 871, 978, 1056, 1116], thursday: [571, 631, 691, 751, 811, 871, 978, 1056, 1116], friday: [571, 631, 691, 751, 811, 871, 978, 1056, 1116], saturday: [], sunday: [] },
    sourceRecordIds: ['r35-principal']
  }, {
    id: 'r35-midway-origin', routeNumber: 'R35', operator: 'Fixture operator', timetableSource: 'BODS',
    origin: "St Margaret's Railway Station", destination: 'Interchange', direction: 'Interchange', directionFamily: 'gtfs:1',
    routePatternStopIds: ['MIDWAY', 'ASSESS', 'NEXT', 'DEST'], stopIds: ['ASSESS'], frequencyBasisStopId: 'ASSESS',
    departuresByDay: { monday: [381], tuesday: [381], wednesday: [381], thursday: [381], friday: [381], saturday: [], sunday: [] },
    sourceRecordIds: ['r35-midway-origin']
  }
], [{ id: 'ASSESS', name: 'Abbotts Rise', indicator: 'adj' }]);
assert.equal(boardableSameDestinationOriginVariant.length, 1, 'A same-direction departure with a shorter origin and the same downstream destination belongs to the assessed public direction.');
assert.equal(boardableSameDestinationOriginVariant[0].canonicalDeparturePopulationAll.monday.length, 10, 'The unique 06:21 midpoint-origin departure must remain in the 9-journey principal timetable.');
assert.match(boardableSameDestinationOriginVariant[0].operatingPeriodLines.join(' '), /Mon-Fri: .*06:21/);
assert.match(boardableSameDestinationOriginVariant[0].plannerNotes?.shortWorkings ?? '', /from St Margaret/i, 'The later origin is presented as an origin variant, never as a destination.');

const differentlyDatedCrossSourceRows = buildPlannerBusServiceSummaries([
  { ...base, id: 'bods-current-overlap', routeNumber: 'X5', timetableSource: 'BODS', validFrom: '2026-01-01', validTo: '2026-12-31', destination: 'Town Centre', principalLocations: ['Northgate'], sourceRecordIds: ['bods-current-overlap'] },
  { ...base, id: 'tnds-overlapping-revision', routeNumber: 'X5', timetableSource: 'TNDS', validFrom: '2026-06-01', validTo: '2027-05-31', destination: 'Town Centre', principalLocations: ['Northgate'], sourceRecordIds: ['tnds-overlapping-revision'] }
], [stop]);
assert.equal(differentlyDatedCrossSourceRows.length, 1, 'the established public family remains consolidated under BODS authority');
assert.equal(differentlyDatedCrossSourceRows[0].timetableSource, 'BODS');
assert.ok(differentlyDatedCrossSourceRows.every(row => !row.sourceWarnings.some(warning => /BODS and TNDS evidence/i.test(warning))));

const word = buildBusWordTables({ ok: true, stops: [], plannerServiceSummaries: [main], serviceSummaries: [] });
assert.deepEqual(word[1].headers, ['Route', 'Operator', 'Direction / main service pattern', 'Served at', 'Principal locations', 'Typical frequency', 'Operating period at stop']);
assert.equal(word[1].rows[0][3], main.servedAtText);
assert.match(word[1].prelude, /frequency and operating-period information/);

assert.equal(formatAtlasTaskStatus({ phase: 'finding-stops' }), 'Step 1 of 5 · Finding nearby stops');
assert.equal(formatAtlasTaskStatus({ phase: 'routing-stops', completed: 2, total: 4 }), 'Step 2 of 5 · Routing stops — 2 of 4');
assert.equal(formatAtlasTaskStatus({ phase: 'checking-timetables', completed: 12, total: 31 }), 'Step 3 of 5 · Checking timetables — 12 of 31');
assert.match(formatAtlasTaskStatus({ phase: 'checking-timetables', waiting: true }), /Waiting briefly/);
assert.equal(formatAtlasTaskStatus({ phase: 'complete' }), 'Assessment complete');
assert.equal(formatAtlasTaskStatus({ phase: 'complete', reviewCount: 1 }), 'Assessment execution complete · professional evidence review required');
assert.equal(formatAtlasTaskStatus({ phase: 'partial', detail: 'one source was unavailable' }), 'Assessment execution complete · source or routing checks incomplete');
assert.equal(formatAtlasTaskStatus({ phase: 'partial', detail: '1 evidence item needs review' }), 'Assessment execution complete · source or routing checks incomplete');
assert.equal(formatAtlasTaskStatus({ phase: 'partial', detail: '2 evidence items need review' }), 'Assessment execution complete · source or routing checks incomplete');
assert.equal(formatAtlasTaskStatus({ phase: 'unavailable' }), 'Assessment unavailable');

const statusMessage = { textContent: '' };
const statusRegion = { dataset: {}, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } };
const statusProgress = { hidden: false, max: 0, value: 0, dataset: {}, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; } };
const statusCount = { textContent: '' };
const statusReviewBadge = { hidden: true, textContent: '' };
const statusStages = Array.from({ length: 5 }, () => ({ dataset: {}, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; } }));
const taskStatus = createAtlasTaskStatus({ messageElement: statusMessage, regionElement: statusRegion, progressElement: statusProgress, countElement: statusCount, reviewElement: statusReviewBadge, stageElements: statusStages });
taskStatus.update({ phase: 'checking-timetables', completed: 12, total: 31 });
assert.equal(statusMessage.textContent, 'Step 3 of 5 · Checking timetables — 12 of 31');
assert.equal(statusProgress.hidden, false);
assert.equal(statusProgress.max, 31);
assert.equal(statusProgress.value, 12);
assert.equal(statusProgress.dataset.progressMode, 'determinate');
assert.equal(statusCount.textContent, '12 of 31');
assert.equal(statusRegion.attributes['aria-busy'], 'true');
assert.deepEqual(statusStages.map(stage => stage.dataset.state), ['complete', 'complete', 'active', 'upcoming', 'upcoming']);
taskStatus.update({ phase: 'partial', detail: 'one timetable request failed', reviewCount: 3 });
assert.equal(statusMessage.textContent, 'Assessment execution complete · source or routing checks incomplete');
assert.equal(statusReviewBadge.hidden, false);
assert.equal(statusReviewBadge.textContent, '3 items require review');
assert.equal(statusProgress.hidden, true);
assert.equal(statusRegion.attributes['aria-busy'], 'false');
assert.deepEqual(statusStages.map(stage => stage.dataset.state), ['complete', 'complete', 'complete', 'complete', 'complete']);
taskStatus.reset();
assert.equal(statusReviewBadge.hidden, true);

const evidence = (minutes, prefix, extra = {}) => minutes.map((minute, index) => ({ minute, journeyIdentity: `${prefix}-${index}`, ...extra }));
const plannerRecord = ({ routeNumber = '279', destination = 'Theobalds Grove', direction = 'outbound', pattern = ['A', 'B', 'C'], departures = [], ids = 'journey', serviceNote = '', ...extra } = {}) => ({
  id: `${routeNumber}-${destination}-${pattern.join('-')}-${ids}`,
  routeNumber,
  operator: 'TfL',
  origin: 'Waltham Cross',
  destination,
  direction,
  directionFamily: direction,
  routePatternStopIds: pattern,
  principalLocations: ['Waltham Cross', 'Theobalds Grove'],
  frequencyBasisStopId: 'A',
  stopIds: ['A'],
  departuresByDay: { monday: departures, tuesday: departures, wednesday: departures, thursday: departures, friday: departures, saturday: [], sunday: [] },
  departureEvidenceByDay: { monday: evidence(departures, ids), tuesday: evidence(departures, ids), wednesday: evidence(departures, ids), thursday: evidence(departures, ids), friday: evidence(departures, ids), saturday: [], sunday: [] },
  frequencyEvidence: [],
  sourceRecordIds: [ids],
  serviceNote,
  ...extra
});
const coherentStops = [
  { id: 'A', name: 'Waltham Cross Bus Station', indicator: 'G', distanceMetres: 110, walking: { status: 'routed', distanceMetres: 82 } },
  { id: 'B', name: 'Waltham Cross Bus Station', indicator: 'H', distanceMetres: 95, walking: { status: 'routed', distanceMetres: 120 } }
];

const route279Departures = [300, 310, 320, 330, 340, 350, 360, 460, 470, 480, 490, 500, 510, 520, 530, 540, 550, 560, 570, 580, 590, 600, 1500];
const route279 = buildPlannerBusServiceSummaries([
  plannerRecord({ pattern: ['A', 'B', 'C', 'D'], departures: route279Departures, ids: '279-journey' }),
  plannerRecord({ pattern: ['A', 'B', 'C'], departures: route279Departures, ids: '279-journey' })
], coherentStops);
assert.equal(route279.length, 1, 'many same-direction patterns consolidate to one planner row');
assert.equal(route279[0].departuresByDay.monday.length, route279Departures.length, 'duplicate timetable representations do not inflate the canonical departure population');
assert.match(route279[0].typicalFrequencyLines[0], /Approx\. every \d+ mins \(irregular\)/, 'frequent irregular service uses a rounded average headway');
const route417Window = buildPlannerBusServiceSummaries([
  plannerRecord({ routeNumber: '417', departures: [493, 1153, 1213, 1273, 1333, 1393], ids: '417-window-control' })
], coherentStops)[0];
assert.equal(route417Window.operatingPeriodLines[0], 'Mon-Fri: Approx. 08:13; Approx. 19:13–23:13', 'the route 417-shaped selected-stop timetable exposes its long gap');
const route417Word = buildBusWordTables({ ok: true, stops: [], plannerServiceSummaries: [route417Window], serviceSummaries: [] })[1].rows.find(row => Array.isArray(row) && row[0] === '417');
assert.equal(route417Word[6], route417Window.operatingPeriodLines.join('\n'), 'Word carries the same separated windows as the Browser summary');
assert.equal(route279[0].operatingPeriodLines[0], 'Mon-Fri: Approx. 05:00–10:00; Approx. 01:00 (next day)', 'a long daytime-to-next-day gap is disclosed as separate exact-departure windows');
assert.equal(route279[0].servedAtStopId, 'A');
assert.equal(route279[0].frequencyBasisStopId, 'A');
assert.equal(route279[0].canonicalDeparturePopulation.monday.every(item => item.stopPointId === 'A'), true);
assert.equal(route279[0].routeGroupNote, 'Additional short workings and timetable variants operate.'); // legacy audit field; not planner-facing
assert.equal(route279[0].directionPatternText, 'Towards Theobalds Grove');
const route279RepeatedPatternNote = buildPlannerBusServiceSummaries([
  plannerRecord({ routeNumber: '279', ids: '279-note', serviceNote: 'Intermediate stop patterns vary, including East Street. Intermediate stop patterns vary, including West Street.' })
], coherentStops)[0];
assert.equal(route279RepeatedPatternNote.serviceNote, 'Intermediate stop patterns vary, including East Street; West Street.', 'shared intermediate-pattern wording is stated once while both source-supported examples remain');
const route279RepeatedPatternWord = buildBusWordTables({ ok: true, stops: [], plannerServiceSummaries: [route279RepeatedPatternNote], serviceSummaries: [] })[1].rows.find(row => !Array.isArray(row) && /Intermediate stop patterns vary/.test(row.text));
assert.match(route279RepeatedPatternWord.text, /East Street; West Street/);
assert.equal((route279RepeatedPatternWord.text.match(/Intermediate stop patterns vary/g) ?? []).length, 1, 'Word uses the same deduplicated route note as the Browser summary');

const sameTime = buildPlannerBusServiceSummaries([
  plannerRecord({ routeNumber: 'Q', departures: [420], ids: 'same-physical' }),
  plannerRecord({ routeNumber: 'Q', pattern: ['A', 'B'], departures: [420], ids: 'same-physical' }),
  plannerRecord({ routeNumber: 'Q', departures: [420], ids: 'different-physical' })
], coherentStops)[0];
assert.equal(sameTime.departuresByDay.monday.length, 2, 'distinguishable same-time physical journeys remain distinct while duplicate identities collapse');

const samePhysicalDifferentEndpoints = buildPlannerBusServiceSummaries([
  plannerRecord({ routeNumber: 'P', destination: 'Terminal One', pattern: ['A', 'B'], departures: [420], ids: 'physical-1' }),
  plannerRecord({ routeNumber: 'P', origin: 'Remote Origin', destination: 'Terminal Two', pattern: ['A', 'B'], departures: [420], ids: 'physical-1' })
], coherentStops)[0];
assert.equal(samePhysicalDifferentEndpoints.departuresByDay.monday.length, 1, 'one physical journey is not double-counted when endpoint representations differ');
assert.equal(samePhysicalDifferentEndpoints.routeGroupNote, null, 'endpoint representations for one physical journey do not create a false variant note');

const distinctPhysicalJourneys = buildPlannerBusServiceSummaries([
  plannerRecord({ routeNumber: 'P2', pattern: ['A', 'B'], departures: [420], ids: 'physical-1' }),
  plannerRecord({ routeNumber: 'P2', pattern: ['A', 'B'], departures: [420], ids: 'physical-2' })
], coherentStops)[0];
assert.equal(distinctPhysicalJourneys.departuresByDay.monday.length, 2, 'distinct physical journeys at one minute remain separate');
const providerIdentityCollision = buildPlannerBusServiceSummaries([
  plannerRecord({ routeNumber: 'PN', destination: 'One Terminal', ids: 'shared-id', departures: [420], timetableSource: 'BODS' }),
  plannerRecord({ routeNumber: 'PN', destination: 'Two Terminal', ids: 'shared-id', departures: [420], timetableSource: 'TNDS' })
], coherentStops)[0];
assert.equal(providerIdentityCollision.departuresByDay.monday.length, 2, 'source-local journey IDs do not collide across providers when route semantics differ');

const mondayJourney = plannerRecord({ routeNumber: 'D', departures: [], ids: 'day-journey' });
const tuesdayJourney = plannerRecord({ routeNumber: 'D', departures: [], ids: 'day-journey' });
for (const day of ['tuesday', 'wednesday', 'thursday', 'friday']) mondayJourney.departuresByDay[day] = [];
for (const day of ['monday', 'wednesday', 'thursday', 'friday']) tuesdayJourney.departuresByDay[day] = [];
mondayJourney.departuresByDay.monday = [420];
tuesdayJourney.departuresByDay.tuesday = [420];
for (const day of ['tuesday', 'wednesday', 'thursday', 'friday']) mondayJourney.departureEvidenceByDay[day] = [];
for (const day of ['monday', 'wednesday', 'thursday', 'friday']) tuesdayJourney.departureEvidenceByDay[day] = [];
mondayJourney.departureEvidenceByDay.monday = [{ minute: 420, journeyIdentity: 'day-journey' }];
tuesdayJourney.departureEvidenceByDay.tuesday = [{ minute: 420, journeyIdentity: 'day-journey' }];
const daySeparated = buildPlannerBusServiceSummaries([mondayJourney, tuesdayJourney], coherentStops)[0];
assert.deepEqual(daySeparated.departuresByDay.monday, [420]);
assert.deepEqual(daySeparated.departuresByDay.tuesday, [420], 'the strong identity key includes service day');

const route13 = buildPlannerBusServiceSummaries([
  plannerRecord({ routeNumber: '13', destination: 'North Weald', pattern: ['A', 'B', 'C'], departures: [360, 420, 480, 540, 600, 660, 720, 780, 840, 900, 960, 1020, 1080, 1140, 1200, 1260, 1320, 1380], ids: '13-main' }),
  plannerRecord({ routeNumber: '13', destination: 'North Weald', pattern: ['A', 'B'], departures: [390, 450, 510], ids: '13-short', serviceNote: 'Limited service: no more than three scheduled journeys on any represented day.' })
], coherentStops)[0];
assert.equal(route13.departuresByDay.monday.length, 18, 'principal-route frequency excludes three same-stop short-working trips');
assert.doesNotMatch(route13.serviceNote, /Limited service|no more than three/i, 'limited-service notes are recalculated after consolidation');
assert.equal(route13.routeGroupNote, 'Additional short workings and timetable variants operate.'); // legacy audit field; not planner-facing
assert.equal(route13.directionPatternText, 'Towards North Weald');

const punctuationSafeNotes = foldLowVolumeContainedPlannerRows([
  { routeNumber: 'PUNCT', operator: 'Example Buses', origin: 'Waltham Cross', destination: 'Theobalds Grove', frequencyBasisStopId: 'A', typicalFrequencyLines: ['Mon-Fri: Every ~120 mins'], serviceNote: 'Journeys vary in the intermediate stops served.', publicServiceGroupingDecision: { principalPattern: { orderedRoutePatternStopIds: ['A','B','C','D','E','F','G','H','I','J','K','L'] } }, sourceRecordIds: ['punct-main'], variantCount: 1 },
  { routeNumber: 'PUNCT', operator: 'Example Buses', origin: 'Waltham Cross', destination: 'Harlow', frequencyBasisStopId: 'A', typicalFrequencyLines: ['Mon-Fri: 1 journey/day'], publicServiceGroupingDecision: { principalPattern: { orderedRoutePatternStopIds: ['A','B','C','D','E','F','G','H','I','J'] } }, sourceRecordIds: ['punct-short'], variantCount: 1 }
]);
assert.equal(punctuationSafeNotes.length, 1, 'a low-volume contained short working remains in its principal route row');
assert.doesNotMatch(punctuationSafeNotes[0].serviceNote, /served\.;/);
assert.match(punctuationSafeNotes[0].serviceNote, /served\. Some route PUNCT journeys operate to Harlow/);

const mixedPatternEvidence = buildPlannerBusServiceSummaries([
  plannerRecord({ routeNumber: 'E', departures: [420, 480, 540, 600, 660, 720], ids: 'e-main', frequencyEvidence: [{ periodType: 'FrequencyMinutes', day: 'monday', lowestFrequency: 10, highestFrequency: 10 }] }),
  plannerRecord({ routeNumber: 'E', pattern: ['A', 'B'], departures: [450, 510], ids: 'e-short' })
], coherentStops)[0];
assert.equal(mixedPatternEvidence.frequencyByDay.monday.basis, 'frequency-band', 'the principal pattern frequency band remains valid after the identified short working is excluded from the population');

const directionRows = buildPlannerBusServiceSummaries([
  plannerRecord({ routeNumber: 'R', destination: 'North Terminal', direction: 'outbound', pattern: ['A', 'B'], departures: [420], ids: 'north' }),
  plannerRecord({ routeNumber: 'R', origin: 'North', destination: 'Waltham Cross', direction: 'inbound', pattern: ['B', 'A'], departures: [420], ids: 'south' })
], coherentStops);
assert.equal(directionRows.length, 2, 'opposite directions never combine');

const bridgedDirections = buildPlannerBusServiceSummaries([
  plannerRecord({ routeNumber: 'BR', direction: 'inbound', pattern: ['A', 'B', 'C'], departures: [420], ids: 'br-in' }),
  plannerRecord({ routeNumber: 'BR', direction: '', directionFamily: '', destination: 'Bridge Terminal', pattern: ['B'], departures: [420], ids: 'br-ambiguous' }),
  plannerRecord({ routeNumber: 'BR', direction: 'outbound', pattern: ['C', 'B', 'A'], departures: [420], ids: 'br-out' })
], coherentStops);
assert.equal(bridgedDirections.length, 2, 'an ambiguous direction record cannot bridge two opposite direction components');
assert.ok(bridgedDirections.every(row => row.rawServiceSummaries.length < 3));

const unresolvedRecord = plannerRecord({ routeNumber: 'U', destination: '', direction: '', directionFamily: '', pattern: ['A', 'B'], departures: [420], ids: 'u' });
assert.equal(buildPlannerBusServiceSummaries([unresolvedRecord], coherentStops)[0].destination, 'Destination requires review', 'unresolved route identity remains visible as a review row');
assert.match(plannerSourceWarning(unresolvedRecord).join(' '), /Detailed Evidence/);

const operatorRecords = buildPlannerBusServiceSummaries([
  plannerRecord({ routeNumber: 'OP', ids: 'resolved' }),
  plannerRecord({ routeNumber: 'OP', ids: 'unresolved-operator', operator: '' })
], coherentStops);
assert.equal(operatorRecords.length, 1, 'an unresolved operator duplicate does not become a second planner row');

const internalNotes = buildPlannerBusServiceSummaries([plannerRecord({ routeNumber: 'N', departures: [420], ids: 'notes', serviceNote: 'TfL route metadata did not establish full route identity. Limited service: no more than three scheduled journeys on any represented day.' })], coherentStops)[0];
assert.doesNotMatch(internalNotes.serviceNote, /route metadata|limited service|no more than three/i, 'source diagnostics and redundant limited banners stay out of planner service notes');

const separateRoutes = buildPlannerBusServiceSummaries(['13', '13A', '13B', '13C'].map(routeNumber => plannerRecord({ routeNumber, departures: [420], ids: routeNumber, ...(routeNumber === '13' ? { recordActivity: 20 } : {}) })), coherentStops);
assert.equal(separateRoutes.length, 1, 'evidenced lettered route variants consolidate into one public family');
assert.equal(separateRoutes[0].routeGroupNote, null, 'identical variant evidence does not create a spurious additional-variant note');

const circularRows = buildPlannerBusServiceSummaries([
  plannerRecord({ routeNumber: 'C', destination: 'Town Centre', direction: 'Clockwise', pattern: ['A', 'B', 'C'], departures: [420], ids: 'clockwise', circular: true }),
  plannerRecord({ routeNumber: 'C', destination: 'Town Centre', direction: 'Anticlockwise', pattern: ['C', 'B', 'A'], departures: [420], ids: 'anticlockwise', circular: true })
], coherentStops);
assert.equal(circularRows.length, 2, 'circular directions remain distinct where timetable evidence distinguishes them');
const namedCircular = buildPlannerBusServiceSummaries([plannerRecord({ routeNumber: '230', destination: 'Lyons Community Centre', direction: 'Southeastbound', circular: true, pattern: ['A', 'B', 'A'], departures: [420], ids: 'named-circular', routePatternStops: [{ id: 'A', name: 'Lyons Community Centre' }, { id: 'B', name: 'Caddington Woods' }, { id: 'A', name: 'Lyons Community Centre' }] })], coherentStops)[0];
assert.equal(namedCircular.directionPatternText, 'Circular — Lyons Community Centre via Caddington Woods (Southeastbound)');
const distinctEndpoint310 = buildPlannerBusServiceSummaries([plannerRecord({ routeNumber: '310', origin: 'Hertford Bus Station', destination: 'Waltham Cross Bus Station', direction: 'towards Waltham Cross Bus Station', pattern: ['HERTFORD-BS', 'HODDESDON', 'WALTHAM-CROSS-BS'], departures: [480], ids: 'distinct-endpoints', circular: false })], coherentStops)[0];
assert.equal(distinctEndpoint310.directionPatternText, 'Towards Waltham Cross Bus Station');
assert.doesNotMatch(distinctEndpoint310.directionPatternText, /^Circular —/);
const sharedRouteCharacteristics = buildPlannerBusServiceSummaries([
  plannerRecord({ routeNumber: '46', direction: 'outbound', directionFamily: 'outbound', destination: 'North Terminal', serviceNote: 'School days only.' }),
  plannerRecord({ routeNumber: '46', direction: 'inbound', directionFamily: 'inbound', origin: 'North Terminal', destination: 'South Terminal', pattern: ['C', 'B', 'A'], serviceNote: 'School days only.' })
], coherentStops);
assert.equal(sharedRouteCharacteristics.filter(row => row.routeGroupNote === 'School-day journeys only.').length, 1, 'shared route characteristics are emitted once after the route group');
assert.equal(sharedRouteCharacteristics.filter(row => row.serviceNote.includes('School days')).length, 0);

const single = buildPlannerBusServiceSummaries([plannerRecord({ routeNumber: '657', departures: [982], ids: '657-single' })], coherentStops)[0];
assert.equal(single.typicalFrequencyLines[0], 'Mon-Fri: 1 journey/day');
assert.match(single.operatingPeriodLines[0], /Departs approx\. 16:22/);

const builtSummary = buildServiceSummaries([{ id: 'A', name: 'Waltham Cross Bus Station', walking: { status: 'routed', distanceMetres: 82 } }], [{
  id: 'record', routeNumber: '231', operator: 'Example', origin: 'Pipers Lane', destination: 'Bedford', direction: 'outbound', stopSchedules: { A: { monday: [678], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: [], sunday: [] } }
}])[0];
assert.equal(builtSummary.departureEvidenceByDay.monday[0].minute, 678, 'raw summary retains traceable departure evidence for planner deduplication');

const wordTable = buildBusWordTables({ ok: true, stops: [], plannerServiceSummaries: [route279[0]], serviceSummaries: [] })[1];
const wordRows = wordTable.rows;
assert.equal(wordRows[0][2], route279[0].directionPatternText, 'Word consumes the same direction model as Browser');
assert.equal(wordRows[0][5], route279[0].typicalFrequencyText, 'Word consumes the same frequency model as Browser');
assert.equal(wordRows[0][6], route279[0].operatingPeriodLines.join('\n'), 'Word consumes the same separated windows and overnight chronology as Browser');
assert.equal(wordTable.prelude, '* Stop used for the frequency and operating-period information shown. The Served at column lists assessed route stops within the selected search radius, not the complete route stop list. Frequency and operating period are based on the closest of those stops with suitable timetable evidence.', 'Word carries a concise external methodology note once before the table');
const reviewWordRows = buildBusWordTables({ ok: true, stops: [], plannerServiceSummaries: [], serviceSummaries: [], reviewItems: [{ route: '279', stop: 'A', source: 'TfL', message: 'Review this timetable evidence.' }] })[1].rows;
assert.equal(reviewWordRows.some(row => !Array.isArray(row) && /^Planner review required:/i.test(row.text)), false, 'planning-facing Word omits internal planner-review warning rows');
assert.equal(reviewWordRows.some(row => !Array.isArray(row) && /Review this timetable evidence|Stop A/.test(row.text)), false, 'Word keeps raw review diagnostics out of the document');

const variable = calculateTypicalServiceFrequency([300, 310, 320, 330, 340, 350, 365, 380], { day: 'monday' });
assert.equal(variable.classification, 'variable-frequency');
assert.match(variable.valueText, /Typically every/);
console.log('PASS Alpha.13 coherence, canonical departure population, deduplication, frequency-rate, note and Browser/Word parity regressions.');
console.log('PASS Alpha.13 planner summary, Word parity and task-status contracts.');
