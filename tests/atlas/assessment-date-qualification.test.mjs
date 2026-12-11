import assert from 'node:assert/strict';
import { gtfsCalendarRunsOnDate, qualifyCandidateAssessmentDate } from '../../tools/atlas-bus-data/assessment-date-qualification.mjs';

const bus = { snapshotDate: '2026-12-10', refreshAfterDays: 8, representativeDates: { monday: '2026-12-14', wednesday: '2026-12-16' } };
const tnds = { validFrom: '2026-12-10T00:00:00Z', validTo: '2027-09-10T23:59:59Z' };

assert.equal(qualifyCandidateAssessmentDate('2026-12-11', bus, tnds).withinPreparedSnapshotAndTimetableValidity, true);
assert.equal(qualifyCandidateAssessmentDate('2026-12-14', bus, tnds).withinPreparedSnapshotAndTimetableValidity, true);
const legacyTndsQualification = qualifyCandidateAssessmentDate('2026-12-11', bus, { generatedAt: '2026-12-10T10:22:35Z' });
assert.equal(legacyTndsQualification.withinPreparedSnapshotWindow, true);
assert.equal(legacyTndsQualification.withinPreparedSnapshotAndTimetableValidity, null);
assert.equal(legacyTndsQualification.timetableValidity.status, 'not-declared-in-manifest');
assert.throws(() => qualifyCandidateAssessmentDate('2026-12-09', bus, tnds), /Bus snapshot window/);
assert.throws(() => qualifyCandidateAssessmentDate('2026-12-19', bus, tnds), /Bus snapshot window/);
assert.throws(() => qualifyCandidateAssessmentDate('2026-12-09', bus, { ...tnds, validFrom: '2026-12-10' }), /Bus snapshot window/);
assert.throws(() => qualifyCandidateAssessmentDate('2026-12-14', bus, { ...tnds, validTo: '2026-12-13' }), /TNDS validity/);
assert.throws(() => qualifyCandidateAssessmentDate('2026-02-30', bus, tnds), /real calendar date/);
assert.throws(() => qualifyCandidateAssessmentDate('2026-12-11', { ...bus, refreshAfterDays: 'unknown' }, tnds), /refresh-after/);

// Contract-only historical fixture from the former expectation; it is not live GTFS evidence.
const historicCalendarControl = {
  daysOfWeek: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
  validFrom: '2026-11-27', validTo: '2027-08-27',
  dateExceptionDetails: [{ date: '2026-11-30', exceptionType: 2 }],
};
assert.equal(gtfsCalendarRunsOnDate(historicCalendarControl, '2026-11-30'), false, 'historical 30 November exception remains a no-service day');
assert.equal(gtfsCalendarRunsOnDate(historicCalendarControl, '2026-12-01'), true, 'historical weekday service resumes when no exception applies');
const currentCalendar = { ...historicCalendarControl, validFrom: '2026-12-10', validTo: '2027-09-10', dateExceptionDetails: [] };
assert.equal(gtfsCalendarRunsOnDate(currentCalendar, '2026-11-30'), false, 'a newer feed outside its validity must not be required to carry a superseded date exception');
assert.equal(gtfsCalendarRunsOnDate(currentCalendar, '2026-12-14'), true, 'current Monday is serviceable within the new source validity');

console.log('PASS assessment dates are checked against prepared Bus freshness and TNDS validity; historical and current GTFS calendar periods remain separately enforced.');
