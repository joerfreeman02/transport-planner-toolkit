function fail(message) {
  throw new Error(message);
}

function parseUtcDate(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(`${label} must be an ISO calendar date.`);
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) fail(`${label} is not a real calendar date.`);
  return timestamp;
}

function dayOnly(value, label) {
  const date = String(value ?? '').slice(0, 10);
  parseUtcDate(date, label);
  return date;
}

export function qualifyCandidateAssessmentDate(assessmentDate, busManifest, tndsManifest) {
  const assessmentAt = parseUtcDate(assessmentDate, 'Assessment date');
  const snapshotDate = dayOnly(busManifest?.snapshotDate, 'Bus snapshot date');
  const snapshotAt = parseUtcDate(snapshotDate, 'Bus snapshot date');
  const refreshAfterDays = Number(busManifest?.refreshAfterDays);
  if (!Number.isInteger(refreshAfterDays) || refreshAfterDays < 0) fail('Bus refresh-after period is missing or invalid.');
  const refreshThrough = new Date(snapshotAt + refreshAfterDays * 86_400_000).toISOString().slice(0, 10);
  if (assessmentAt < snapshotAt || assessmentAt > parseUtcDate(refreshThrough, 'Bus refresh-through date')) {
    fail(`Assessment date ${assessmentDate} is outside the prepared Bus snapshot window ${snapshotDate} through ${refreshThrough}.`);
  }

  const hasTndsStart = tndsManifest?.validFrom !== undefined && tndsManifest?.validFrom !== null && tndsManifest?.validFrom !== '';
  const hasTndsEnd = tndsManifest?.validTo !== undefined && tndsManifest?.validTo !== null && tndsManifest?.validTo !== '';
  if (hasTndsStart !== hasTndsEnd) fail('TNDS validity interval is incomplete.');
  let timetableValidity = { status: 'not-declared-in-manifest' };
  if (hasTndsStart) {
    const validFrom = dayOnly(tndsManifest.validFrom, 'TNDS validFrom');
    const validTo = dayOnly(tndsManifest.validTo, 'TNDS validTo');
    if (assessmentDate < validFrom || assessmentDate > validTo) {
      fail(`Assessment date ${assessmentDate} is outside prepared TNDS validity ${validFrom} through ${validTo}.`);
    }
    timetableValidity = { status: 'verified', validFrom, validTo };
  }

  return {
    assessmentDate,
    busSnapshotDate: snapshotDate,
    busRefreshThrough: refreshThrough,
    timetableValidity,
    withinPreparedSnapshotWindow: true,
    withinPreparedSnapshotAndTimetableValidity: timetableValidity.status === 'verified' ? true : null,
  };
}

export function gtfsCalendarRunsOnDate(calendar, assessmentDate) {
  const timestamp = parseUtcDate(assessmentDate, 'GTFS assessment date');
  if (!calendar || typeof calendar !== 'object') return false;
  const validFrom = dayOnly(calendar.validFrom, 'GTFS validFrom');
  const validTo = dayOnly(calendar.validTo, 'GTFS validTo');
  if (assessmentDate < validFrom || assessmentDate > validTo) return false;
  const exception = (calendar.dateExceptionDetails ?? []).find(item => item.date === assessmentDate);
  if (exception?.exceptionType === 1) return true;
  if (exception?.exceptionType === 2) return false;
  const weekday = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][new Date(timestamp).getUTCDay()];
  return (calendar.daysOfWeek ?? []).includes(weekday);
}
