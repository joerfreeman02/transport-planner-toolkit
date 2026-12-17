import {
  DAY_ORDER,
  LIMITED_SERVICE_JOURNEY_THRESHOLD,
  calculateOperatingPeriods,
  combineOperatingPeriodEvidence,
  calculateTypicalServiceFrequency,
  formatOperatingPeriod,
  formatTypicalFrequency,
  formatServiceOriginDestination,
  derivePrincipalLocations,
  selectOperatingPeriodEvidence,
  selectAuthoritativeDepartureEvidence
} from './bus-service-assessment.mjs';
import { formatPlannerDistance } from '../presentation/planner-distance.mjs';
import { hasScheduledEvidence } from './scheduled-evidence.mjs';
import { calendarProfileLabel, deriveCalendarProfileId } from './service-calendar.mjs';
import {
  endpointIdentity,
  hasResolvedExactEndpointEvidence,
  assessedEndpointSupport,
  hasPublicServiceCopyEvidence,
  isUnspecifiedOperator,
  makePublicServiceGroupingDecision,
  makeTerminusDecision,
  recurringContainedShortWorking,
  sourceAuthorityRank
} from './bus-grouping.mjs';
import {
  circularClassificationIsProven,
  plannerCircularWording,
  resolveCircularServiceDecision
} from './circular-service-decision.mjs';
import { operatorFamilyCompatible, operatorTokens } from './operator-family.mjs';
import { normalizeBusText, professionalPrincipalLocationsFallback } from './bus-text.mjs';

export const PLANNER_METHODOLOGY_NOTE = '* Stop used for the frequency and operating-period information shown. The Served at column lists assessed route stops within the selected search radius, not the complete route stop list. Frequency and operating period are based on the closest of those stops with suitable timetable evidence.';
export const PLANNER_TERMINUS_PRESENTATION_NOTE = 'Where an assessed stop is the route terminus, the table shows the useful departing direction only; arriving journeys terminating at that stop are not listed separately.';
export const SCHOOL_HOLIDAY_VARIATION_NOTE = 'Timetable may vary during school holidays.';
export const SEPARATE_TIMETABLE_MARKER = '†';

const UNKNOWN_CALENDAR_PROFILE = 'unresolved';
const CALENDAR_PROFILE_ORDER = Object.freeze(['ordinary', 'school-day', 'term-time', 'non-school-day', 'holiday', 'other-resolved', UNKNOWN_CALENDAR_PROFILE]);
const CALENDAR_PROFILE_LABELS = Object.freeze({
  ordinary: 'Standard days',
  'school-day': 'School days',
  'term-time': 'Term time',
  'non-school-day': 'Non-school days',
  holiday: 'Holidays',
  'other-resolved': 'Specific calendar',
  unresolved: 'Calendar not confirmed'
});

function text(value) { return normalizeBusText(value).trim(); }
function normal(value) { return text(value).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim(); }
function unique(values) { return [...new Set((values ?? []).map(text).filter(Boolean))]; }
function numeric(values) { return unique(values).map(Number).filter(Number.isFinite).sort((a, b) => a - b); }
function stopId(stop) { return text(stop?.id || stop?.sourceId); }
function emptySchedule() { return Object.fromEntries(DAY_ORDER.map(day => [day, []])); }

function plannerTimetableSource(services = []) {
  const labels = unique(services.flatMap(service => [
    service?.source?.primaryAuthority,
    service?.primaryAuthority,
    service?.source?.provider,
    service?.provider,
    service?.timetableSource
  ]));
  const providers = new Set();
  for (const label of labels) {
    if (/tfl/i.test(label)) providers.add('TfL');
    if (/\bbods\b|bus open data/i.test(label)) providers.add('BODS');
    if (/\btnds\b|traveline national dataset/i.test(label)) providers.add('TNDS');
  }
  return ['TfL', 'BODS', 'TNDS'].find(provider => providers.has(provider)) || null;
}

function calendarProfileFromService(service) {
  const explicit = text(service?.calendarProfileId || service?.source?.calendarProfileId).toLowerCase();
  if (explicit) return explicit;
  const evidence = service?.calendarEvidence ?? service?.operatingCalendarEvidence ?? [];
  const profiles = unique((Array.isArray(evidence) ? evidence : [evidence]).map(item => {
    if (!item || typeof item !== 'object') return '';
    const itemProfile = text(item?.calendarProfileId).toLowerCase();
    if (itemProfile) return itemProfile;
    const hasCalendarAssertion = Boolean(item?.resolved !== undefined || item?.calendarResolved !== undefined
      || item?.resolutionStatus || item?.daysOfWeek?.length || item?.days?.length
      || item?.schoolDayOnly || item?.termTimeOnly || item?.nonSchoolDayOnly || item?.holidayOnly);
    if (!hasCalendarAssertion) return '';
    return deriveCalendarProfileId({
      resolved: Boolean(item?.resolved ?? item?.calendarResolved ?? item?.daysOfWeek?.length ?? item?.days?.length),
      schoolDayOnly: Boolean(item?.schoolDayOnly),
      termTimeOnly: Boolean(item?.termTimeOnly),
      nonSchoolDayOnly: Boolean(item?.nonSchoolDayOnly),
      holidayOnly: Boolean(item?.holidayOnly)
    });
  }));
  return profiles.length === 1 ? profiles[0] : profiles.length > 1 ? UNKNOWN_CALENDAR_PROFILE : null;
}

function calendarProfileAuthorityKey(service) {
  // An unqualified all-days source participates in the ordinary profile.
  // Keep it aligned with profileEligibleServices and the no-service authority
  // scope so a higher-authority unlabelled timetable can arbitrate an
  // explicitly ordinary supplementary copy.
  return calendarProfileFromService(service) || 'ordinary';
}

function calendarProfileFromEntry(service, item) {
  const explicit = text(item?.calendarProfileId).toLowerCase();
  if (explicit) return explicit;
  const hasCalendarAssertion = Boolean(item?.resolved !== undefined || item?.calendarResolved !== undefined
    || item?.resolutionStatus || item?.daysOfWeek?.length || item?.days?.length
    || item?.schoolDayOnly || item?.termTimeOnly || item?.nonSchoolDayOnly || item?.holidayOnly);
  return hasCalendarAssertion ? deriveCalendarProfileId({
    resolved: Boolean(item?.resolved ?? item?.calendarResolved ?? item?.daysOfWeek?.length ?? item?.days?.length),
    schoolDayOnly: Boolean(item?.schoolDayOnly), termTimeOnly: Boolean(item?.termTimeOnly),
    nonSchoolDayOnly: Boolean(item?.nonSchoolDayOnly), holidayOnly: Boolean(item?.holidayOnly)
  }) : calendarProfileFromService(service);
}

function hasCalendarMetadata(service) {
  const explicit = text(service?.calendarProfileId || service?.source?.calendarProfileId);
  if (explicit) return true;
  const evidence = service?.calendarEvidence ?? service?.operatingCalendarEvidence ?? [];
  if ((Array.isArray(evidence) ? evidence : [evidence]).some(item => calendarProfileFromEntry({}, item))) return true;
  return DAY_ORDER.some(day => (service?.departureEvidenceByDay?.[day] ?? []).some(item => text(item?.calendarProfileId)));
}

function calendarProfileIdsForEntry(entry) {
  const profiles = unique(entry?.calendarProfileIds ?? [entry?.calendarProfileId]).map(value => text(value).toLowerCase()).filter(Boolean);
  return profiles;
}

function orderedCalendarProfiles(values) {
  return unique(values).map(value => text(value).toLowerCase()).filter(Boolean).sort((first, second) => {
    const left = CALENDAR_PROFILE_ORDER.indexOf(first), right = CALENDAR_PROFILE_ORDER.indexOf(second);
    return (left < 0 ? CALENDAR_PROFILE_ORDER.length : left) - (right < 0 ? CALENDAR_PROFILE_ORDER.length : right) || first.localeCompare(second);
  });
}

function calendarProfileDisplayLabel(profileId) {
  return CALENDAR_PROFILE_LABELS[profileId] || calendarProfileLabel(profileId) || 'Calendar-specific service';
}

function isTermTimeProfile(profileId) {
  return ['school-day', 'term-time'].includes(text(profileId).toLowerCase());
}

function isNonSchoolProfile(profileId) {
  return ['non-school-day', 'holiday'].includes(text(profileId).toLowerCase());
}

function separateTimetableProfileIds(profileIds = []) {
  const ids = unique(profileIds).map(value => value.toLowerCase());
  return Object.freeze({
    termTime: Object.freeze(ids.filter(isTermTimeProfile)),
    nonSchool: Object.freeze(ids.filter(isNonSchoolProfile))
  });
}

function datePart(value) {
  const raw = text(value);
  if (!raw) return '';
  const explicit = raw.match(/^(\d{4}-\d{2}-\d{2})/u)?.[1];
  if (explicit) return explicit;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : '';
}

export function assessmentDateForBusPresentation(result = {}) {
  return [
    result?.assessmentDate,
    result?.provenance?.assessmentDate
  ].map(datePart).find(Boolean) || null;
}

export function plannerRouteDisplayNumber(row = {}) {
  const routeNumber = text(row?.routeNumber);
  return routeNumber && row?.hasSeparateTimetablePair ? `${routeNumber}${SEPARATE_TIMETABLE_MARKER}` : routeNumber;
}

export function buildBusTimetablePresentationNote(result = {}, rows = []) {
  if (!(rows ?? []).some(row => row?.hasSeparateTimetablePair)) return null;
  const assessmentDate = assessmentDateForBusPresentation(result);
  if (!assessmentDate) return null;
  return `Assessment date ${assessmentDate}. Where separate term-time and school-holiday timetables are published, the term-time timetable is shown. Routes marked ${SEPARATE_TIMETABLE_MARKER} have separate timetables. Service validity dates and operating days vary by route.`;
}

function directionKey(service) {
  const family = text(service?.directionFamily);
  if (family) return family.toLowerCase();
  const direction = text(service?.direction || service?.stopDirection || service?.destination || service?.origin);
  return normal(direction) || 'direction-not-supplied';
}

function explicitDirectionMarker(service) {
  const family = text(service?.directionFamily).toLowerCase();
  if (family && !/^headsign:/.test(family)) return family;
  const direction = normal(service?.direction || service?.stopDirection);
  if (/^(?:inbound|outbound|northbound|southbound|eastbound|westbound|clockwise|anticlockwise|north|south|east|west)$/.test(direction)) return direction;
  return '';
}

function canonicalFamilyDirectionMarker(service) {
  const family = text(service?.directionFamily).toLowerCase();
  if (/^(?:inbound|outbound|northbound|southbound|eastbound|westbound|clockwise|anticlockwise|north|south|east|west)$/.test(family)) return family;
  const direction = normal(service?.direction || service?.stopDirection);
  if (/^(?:inbound|outbound|northbound|southbound|eastbound|westbound|clockwise|anticlockwise|north|south|east|west)$/.test(direction)) return direction;
  return '';
}

function sourceDirectionMarker(value) {
  return /^(?:inbound|outbound|northbound|southbound|eastbound|westbound|clockwise|anticlockwise|north|south|east|west)$/i.test(text(value));
}

function operatorIdentityKey(value) {
  return [...operatorTokens(value)].sort().join(' ');
}

function operatorDisplayNames(services) {
  const authorityRank = service => {
    const provider = text(service?.source?.primaryAuthority || service?.primaryAuthority || service?.source?.provider || service?.provider || service?.timetableSource);
    if (/\btfl\b|transport for london/i.test(provider)) return 3;
    if (/\bbods\b|bus open data/i.test(provider)) return 2;
    if (/\btnds\b|traveline national dataset/i.test(provider)) return 1;
    return sourceAuthorityRank(service);
  };
  const ranked = services.map(service => ({ service, rank: authorityRank(service) }));
  const winningRank = Math.max(0, ...ranked.map(item => item.rank));
  const winningServices = winningRank > 0 ? ranked.filter(item => item.rank === winningRank).map(item => item.service) : services;
  let candidates = unique(winningServices.map(service => service?.operator)).filter(value => !isUnspecifiedOperator(value));
  if (!candidates.length && winningRank > 0) {
    // A winning authority may omit the operator while a structurally
    // corroborated copy carries it. Preserve the winning timetable source,
    // borrowing only a named operator supported by the same public service.
    candidates = unique(ranked
      .filter(item => item.rank < winningRank && !isUnspecifiedOperator(item.service?.operator))
      .filter(item => winningServices.some(winner => operatorFamilyCompatible(winner, item.service)
        && hasPublicServiceCopyEvidence(winner, item.service)))
      .map(item => item.service.operator));
  }
  const families = new Map();
  for (const candidate of candidates) {
    const key = operatorIdentityKey(candidate) || normal(candidate);
    const current = families.get(key) ?? [];
    current.push(candidate);
    families.set(key, current);
  }
  return [...families.values()]
    .map(names => names.slice().sort((left, right) => normal(left).length - normal(right).length || left.localeCompare(right))[0])
    .sort((left, right) => left.localeCompare(right));
}

function serviceLineageIds(service) {
  return unique([
    service?.serviceLineageId,
    ...(service?.sourceRouteIds ?? []),
    service?.source?.routeId,
    service?.routeId
  ]);
}

function sameServiceLineage(first, second) {
  const left = new Set(serviceLineageIds(first).map(normal));
  return serviceLineageIds(second).some(value => left.has(normal(value)));
}

function operatorEvidenceConflicts(services, operatorNames) {
  if (operatorNames.length < 2) return false;
  const lineagesByOperator = new Map(operatorNames.map(name => [operatorIdentityKey(name), new Set()]));
  for (const service of services) {
    const identity = operatorIdentityKey(service?.operator);
    const lineages = lineagesByOperator.get(identity);
    if (!lineages) continue;
    for (const lineage of serviceLineageIds(service).map(normal).filter(Boolean)) lineages.add(lineage);
  }
  const entries = [...lineagesByOperator.values()];
  for (let leftIndex = 0; leftIndex < entries.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < entries.length; rightIndex += 1) {
      const left = entries[leftIndex];
      const right = entries[rightIndex];
      if (!left.size || !right.size || ![...left].some(lineage => right.has(lineage))) return true;
    }
  }
  return false;
}

function validLocation(value) {
  const valueText = text(value);
  if (!valueText || /^(?:origin|destination) not supplied|destination not resolved$/i.test(valueText)) return '';
  return normal(valueText);
}

function endpointPair(service) {
  return {
    origin: endpointIdentity(service, 'origin') || validLocation(service?.origin),
    destination: endpointIdentity(service, 'destination') || validLocation(service?.destination)
  };
}

function endpointValues(service) {
  return unique([endpointPair(service).origin, endpointPair(service).destination]);
}

function endpointRelationship(first, second) {
  const left = endpointValues(first);
  const right = new Set(endpointValues(second));
  return left.length > 0 && left.some(value => right.has(value));
}

function reverseEndpointRelationship(first, second) {
  const left = endpointPair(first), right = endpointPair(second);
  return Boolean(left.origin && left.destination && right.origin && right.destination
    && left.origin === right.destination && left.destination === right.origin
    && !(left.origin === right.origin && left.destination === right.destination));
}

function explicitPattern(service) {
  return (service?.routePatternStopIds ?? []).map(text).filter(Boolean);
}
function orderedPatternNames(service) {
  const named = Array.isArray(service?.routePatternStops)
    ? service.routePatternStops.map(stop => text(stop?.name ?? stop?.commonName)).filter(Boolean)
    : Array.isArray(service?.routePatternStopNames) ? service.routePatternStopNames.map(text).filter(Boolean) : [];
  return named;
}

function strictSubsequence(shorter, longer) {
  if (!shorter.length || shorter.length > longer.length) return false;
  let cursor = 0;
  for (const value of shorter) {
    const index = longer.indexOf(value, cursor);
    if (index < 0) return false;
    cursor = index + 1;
  }
  return true;
}

function commonPatternPrefixLength(left, right) {
  let length = 0;
  while (length < left.length && length < right.length && left[length] === right[length]) length += 1;
  return length;
}

function comparablePatternValues(first, second) {
  const leftIds = explicitPattern(first).map(normal).filter(Boolean);
  const rightIds = explicitPattern(second).map(normal).filter(Boolean);
  const leftNames = orderedPatternNames(first).map(normal).filter(Boolean);
  const rightNames = orderedPatternNames(second).map(normal).filter(Boolean);
  const sharedIds = new Set(leftIds.filter(id => rightIds.includes(id)));
  // Provider-local names are a fallback only.  When the two feeds expose a
  // comparable physical-ID sequence, those IDs are the authoritative
  // corridor evidence even if the display names differ.
  if (leftIds.length >= 2 && rightIds.length >= 2
    && leftIds.length === rightIds.length && sharedIds.size >= 2) return [leftIds, rightIds];
  if (leftNames.length >= 2 && rightNames.length >= 2
    && leftNames.length === rightNames.length) return [leftNames, rightNames];
  return [leftIds, rightIds];
}

function disjointValues(left, right) {
  const rightSet = new Set(right);
  return left.every(value => !rightSet.has(value));
}

function materialDivergentTails(left, right, commonLength) {
  const leftTail = left.slice(commonLength), rightTail = right.slice(commonLength);
  return leftTail.length >= 2 && rightTail.length >= 2 && disjointValues(leftTail, rightTail);
}

function materialDivergentHeads(left, right, commonLength) {
  const leftHead = left.slice(0, left.length - commonLength), rightHead = right.slice(0, right.length - commonLength);
  return leftHead.length >= 2 && rightHead.length >= 2 && disjointValues(leftHead, rightHead);
}

function materialDivergentInternalCorridors(left, right) {
  const leftInternal = left.slice(1, -1), rightInternal = right.slice(1, -1);
  return leftInternal.length >= 2 && rightInternal.length >= 2 && disjointValues(leftInternal, rightInternal);
}

function hardCorridorSeparation(first, second) {
  const [leftPattern, rightPattern] = comparablePatternValues(first, second);
  if (leftPattern.length < 2 || rightPattern.length < 2) return false;
  const sharedPrefix = commonPatternPrefixLength(leftPattern, rightPattern);
  if (sharedPrefix >= 2 && materialDivergentTails(leftPattern, rightPattern, sharedPrefix)) return true;
  const sharedSuffix = commonPatternPrefixLength([...leftPattern].reverse(), [...rightPattern].reverse());
  if (sharedSuffix >= 2 && materialDivergentHeads(leftPattern, rightPattern, sharedSuffix)) return true;
  const leftEndpoints = endpointPair(first), rightEndpoints = endpointPair(second);
  return leftEndpoints.origin && leftEndpoints.destination
    && leftEndpoints.origin === rightEndpoints.origin
    && leftEndpoints.destination === rightEndpoints.destination
    && materialDivergentInternalCorridors(leftPattern, rightPattern);
}

function provenPatternRelationship(first, second) {
  const left = explicitPattern(first);
  const right = explicitPattern(second);
  if (!left.length || !right.length) return false;
  return strictSubsequence(left, right) || strictSubsequence(right, left);
}

function longestCommonSubsequenceLength(left, right) {
  const previous = Array(right.length + 1).fill(0);
  for (const leftValue of left) {
    const current = Array(right.length + 1).fill(0);
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] = leftValue === right[rightIndex - 1]
        ? previous[rightIndex - 1] + 1
        : Math.max(previous[rightIndex], current[rightIndex - 1]);
    }
    for (let rightIndex = 0; rightIndex < previous.length; rightIndex += 1) previous[rightIndex] = current[rightIndex];
  }
  return previous.at(-1) ?? 0;
}

function reversePatternRelationship(first, second) {
  const left = explicitPattern(first), right = explicitPattern(second);
  if (left.length < 2 || right.length < 2) return false;
  const forwardRelationship = strictSubsequence(left, right) || strictSubsequence(right, left);
  if (forwardRelationship) return false;
  if (closedPhysicalShape(first) || closedPhysicalShape(second)) return false;
  return longestCommonSubsequenceLength(left, [...right].reverse()) >= 2;
}

function compatibleSchoolSpecificWorking(first, second) {
  if (schoolEndpoint(first) === schoolEndpoint(second)) return false;
  if (routeGroupKey(first) !== routeGroupKey(second) || !operatorFamilyCompatible(first, second)) return false;
  if (directionKey(first) === 'direction-not-supplied' || directionKey(first) !== directionKey(second)) return false;
  const left = endpointPair(first), right = endpointPair(second);
  if (!left.origin || left.origin !== right.origin || sharedStopIds(first, second).size === 0) return false;
  return schoolRestrictedLocalVariants([first, second]).length === 1;
}

function sharedPatternValues(first, second) {
  const right = new Set(explicitPattern(second));
  return new Set(explicitPattern(first).filter(value => right.has(value)));
}

function corridorNames(service) {
  return unique([...(service?.principalLocations ?? []), ...orderedPatternNames(service)]).map(normal).filter(Boolean);
}

function sharedCorridorNames(first, second) {
  const right = new Set(corridorNames(second));
  return new Set(corridorNames(first).filter(value => right.has(value)));
}

function sharedStopIds(first, second) {
  const right = new Set(unique([...(second?.stopIds ?? []), ...(second?.assessedStops ?? [])]));
  return new Set(unique([...(first?.stopIds ?? []), ...(first?.assessedStops ?? [])]).filter(value => right.has(value)));
}

function patternCorridorRelationship(first, second) {
  if (recurringContainedShortWorking(first, second) || recurringContainedShortWorking(second, first)) return true;
  if (reverseEndpointRelationship(first, second) || reversePatternRelationship(first, second)) return false;
  const sameLineage = sameServiceLineage(first, second);
  const sameDirection = directionKey(first) === directionKey(second) && directionKey(first) !== 'direction-not-supplied';
  const endpointOverlap = endpointRelationship(first, second);
  const sharedPatterns = sharedPatternValues(first, second);
  const sharedNames = sharedCorridorNames(first, second);
  const sharedStops = sharedStopIds(first, second);
  if (provenPatternRelationship(first, second)) return true;
  if (sharedPatterns.size >= 2) return true;
  if (sameLineage && sharedNames.size >= 2) return true;
  if (sameLineage && sameDirection && (endpointOverlap || sharedNames.size > 0 || sharedStops.size >= 2)) return true;
  if (sameDirection && endpointOverlap && (sameLineage || sharedPatterns.size > 0 || sharedStops.size >= 2)) return true;
  return false;
}

function markerAliasPairs(services) {
  const byEndpoint = new Map();
  for (const service of services) {
    const pair = endpointPair(service);
    if (!pair.origin || !pair.destination) continue;
    const key = `${pair.origin}|${pair.destination}`;
    const current = byEndpoint.get(key) ?? [];
    current.push(service);
    byEndpoint.set(key, current);
  }
  const aliases = [];
  for (const endpointServices of byEndpoint.values()) {
    const markers = unique(endpointServices.map(explicitDirectionMarker).filter(Boolean));
    // A directed endpoint pair with exactly two feed-local markers is a
    // useful cross-feed alias.  Endpoint pairs with three or more markers
    // are directionally ambiguous and must be resolved by stronger evidence.
    if (markers.length !== 2) continue;
    const first = endpointServices.find(service => explicitDirectionMarker(service) === markers[0]);
    const second = endpointServices.find(service => explicitDirectionMarker(service) === markers[1]);
    const firstSource = normal(first?.timetableSource || first?.frequencyEvidenceSource || first?.source?.provider || first?.provider);
    const secondSource = normal(second?.timetableSource || second?.frequencyEvidenceSource || second?.source?.provider || second?.provider);
    // Marker aliasing is a cross-feed reconciliation rule.  Within one
    // source, a marker conflict remains meaningful direction evidence.
    if (first && second && firstSource && secondSource && firstSource !== secondSource && operatorFamilyCompatible(first, second)) aliases.push({ first, second });
  }
  return aliases;
}

function markerAliasMatch(first, second, aliases) {
  const leftMarker = explicitDirectionMarker(first), rightMarker = explicitDirectionMarker(second);
  if (!leftMarker || !rightMarker || leftMarker === rightMarker) return false;
  return aliases.some(alias => {
    const aliasLeft = explicitDirectionMarker(alias.first), aliasRight = explicitDirectionMarker(alias.second);
    return ((leftMarker === aliasLeft && rightMarker === aliasRight
      && operatorFamilyCompatible(first, alias.first) && operatorFamilyCompatible(second, alias.second))
      || (leftMarker === aliasRight && rightMarker === aliasLeft
        && operatorFamilyCompatible(first, alias.second) && operatorFamilyCompatible(second, alias.first)));
  });
}

function connectedServiceComponents(services) {
  const aliases = markerAliasPairs(services);
  const compatiblePairs = new Set();
  for (let left = 0; left < services.length; left += 1) {
    for (let right = left + 1; right < services.length; right += 1) {
      if (!compatibleDirection(services[left], services[right], aliases)) continue;
      compatiblePairs.add(`${left}:${right}`);
    }
  }
  const ambiguousMarkerChoice = new Map();
  for (let index = 0; index < services.length; index += 1) {
    if (explicitDirectionMarker(services[index])) continue;
    const connectedMarkers = new Set();
    for (const pair of compatiblePairs) {
      const [left, right] = pair.split(':').map(Number);
      if (left !== index && right !== index) continue;
      const other = left === index ? right : left;
      const marker = explicitDirectionMarker(services[other]);
      if (marker) connectedMarkers.add(marker);
    }
    if (connectedMarkers.size > 1) ambiguousMarkerChoice.set(index, [...connectedMarkers][0]);
  }
  // A short working or markerless connector that is compatible with two
  // services which are themselves hard-separated is ambiguous evidence.  It
  // must remain auditable, but it cannot be allowed to choose a principal
  // branch based on input order.
  const ambiguousIndexes = new Set();
  for (let connector = 0; connector < services.length; connector += 1) {
    for (let left = 0; left < services.length; left += 1) {
      if (left === connector) continue;
      const leftPair = connector < left ? `${connector}:${left}` : `${left}:${connector}`;
      if (!compatiblePairs.has(leftPair)) continue;
      for (let right = left + 1; right < services.length; right += 1) {
        if (right === connector) continue;
        const rightPair = connector < right ? `${connector}:${right}` : `${right}:${connector}`;
        const leftMarker = explicitDirectionMarker(services[left]);
        const rightMarker = explicitDirectionMarker(services[right]);
        const connectorMarker = explicitDirectionMarker(services[connector]);
        const leftEndpoints = endpointPair(services[left]);
        const rightEndpoints = endpointPair(services[right]);
        const connectorEndpoints = endpointPair(services[connector]);
        const sharesCommonOrigin = connectorEndpoints.origin
          && leftEndpoints.origin && rightEndpoints.origin
          && connectorEndpoints.origin === leftEndpoints.origin
          && connectorEndpoints.origin === rightEndpoints.origin;
        const sharesCommonDestination = connectorEndpoints.destination
          && leftEndpoints.destination && rightEndpoints.destination
          && connectorEndpoints.destination === leftEndpoints.destination
          && connectorEndpoints.destination === rightEndpoints.destination;
        const markerEvidenceIsAmbiguous = !connectorMarker
          || (leftMarker && rightMarker && connectorMarker === leftMarker && connectorMarker === rightMarker);
        const connectorIsACommonShortWorking = (provenPatternRelationship(services[connector], services[left])
          && provenPatternRelationship(services[connector], services[right]))
          || recurringContainedShortWorking(services[connector], services[left])
          || recurringContainedShortWorking(services[connector], services[right]);
        if (compatiblePairs.has(rightPair) && hardCorridorSeparation(services[left], services[right])
          && markerEvidenceIsAmbiguous && (sharesCommonOrigin || sharesCommonDestination)
          && connectorIsACommonShortWorking) {
          ambiguousIndexes.add(connector);
        }
      }
    }
  }
  const components = [];
  const visited = new Set();
  for (let start = 0; start < services.length; start += 1) {
    if (visited.has(start) || ambiguousIndexes.has(start)) continue;
    const queue = [start];
    const component = [];
    const componentIndexes = [];
    visited.add(start);
    while (queue.length) {
      const current = queue.shift();
      component.push(services[current]);
      componentIndexes.push(current);
      for (let candidate = 0; candidate < services.length; candidate += 1) {
        if (visited.has(candidate) || ambiguousIndexes.has(candidate) || candidate === current) continue;
        const pair = current < candidate ? `${current}:${candidate}` : `${candidate}:${current}`;
        if (!compatiblePairs.has(pair)) continue;
        // Check all accepted and reserved members before reserving a
        // candidate; this keeps component formation independent of queue
        // order when a hard corridor conflict is present.
        const reservedConflict = [...componentIndexes, ...queue]
          .some(index => hardCorridorSeparation(services[index], services[candidate]));
        const reservedOperatorConflict = [...componentIndexes, ...queue]
          .some(index => operatorServiceSeparation(services[index], services[candidate]));
        const queuedContinuation = [...componentIndexes, ...queue].some(index => provenPatternRelationship(services[index], services[candidate])
          || recurringContainedShortWorking(services[index], services[candidate])
          || recurringContainedShortWorking(services[candidate], services[index]));
        if ((reservedConflict && !queuedContinuation) || reservedOperatorConflict) continue;
        const currentChoice = ambiguousMarkerChoice.get(current);
        const candidateChoice = ambiguousMarkerChoice.get(candidate);
        const currentMarker = explicitDirectionMarker(services[candidate]);
        const candidateMarker = explicitDirectionMarker(services[current]);
        if ((currentChoice && currentMarker && currentChoice !== currentMarker)
          || (candidateChoice && candidateMarker && candidateChoice !== candidateMarker)) continue;
        visited.add(candidate);
        queue.push(candidate);
      }
    }
    const ambiguousServices = [...ambiguousIndexes]
      .filter(index => componentIndexes.some(member => compatiblePairs.has(
        member < index ? `${member}:${index}` : `${index}:${member}`)))
      .map(index => services[index]);
    Object.defineProperty(component, 'ambiguousServices', {
      value: Object.freeze(ambiguousServices), enumerable: false
    });
    components.push(component);
  }
  return components;
}

function serviceOperatingDays(service) {
  const evidence = DAY_ORDER.filter(day => (service?.departureEvidenceByDay?.[day] ?? []).length > 0
    || (service?.departuresByDay?.[day] ?? []).length > 0
    || (service?.frequencyByDay?.[day] && service.frequencyByDay[day].noService !== true));
  if (evidence.length) return evidence;
  const schedules = [service?.stopSchedules, service?.departuresByStopAndDay, service?.calendarSchedulesByProfile]
    .filter(value => value && typeof value === 'object');
  return DAY_ORDER.filter(day => schedules.some(byStopOrProfile => Object.values(byStopOrProfile).some(schedule =>
    Array.isArray(schedule?.[day]) && schedule[day].length > 0)));
}

function lowVolumeContainedRouteVariant(shorter, longer) {
  if (routeGroupKey(shorter) !== routeGroupKey(longer)
    || !operatorFamilyCompatible(shorter, longer)) return false;
  const shortPattern = explicitPattern(shorter), longPattern = explicitPattern(longer);
  if (shortPattern.length < 10 || longPattern.length <= shortPattern.length) return false;
  const commonPrefix = commonPatternPrefixLength(shortPattern, longPattern);
  if (commonPrefix < 8 || commonPrefix / shortPattern.length < 0.7) return false;
  const shortOrigin = validLocation(shorter?.origin), longOrigin = validLocation(longer?.origin);
  const exactPatternOrigin = shortPattern[0] === longPattern[0];
  if (!exactPatternOrigin && (!shortOrigin || shortOrigin !== longOrigin)) return false;
  const shortLines = [shorter?.typicalFrequencyLines, shorter?.frequency]
    .flatMap(value => Array.isArray(value) ? value : value ? [value] : []).map(text);
  const longLines = [longer?.typicalFrequencyLines, longer?.frequency]
    .flatMap(value => Array.isArray(value) ? value : value ? [value] : []).map(text);
  const shortIsOneTrip = shortLines.some(line => /\b1\s+journey\s*\/\s*day\b/i.test(line))
    || DAY_ORDER.some(day => scheduledDayCount(shorter, day) === 1);
  const longerIsRegular = longLines.some(line => /\b(?:every|typically every|approx\. every)\s*~?\s*\d+\s*(?:-|–|to\s*)?\d*\s*mins?\b/i.test(line))
    || DAY_ORDER.some(day => scheduledDayCount(longer, day) >= 2);
  return shortIsOneTrip && longerIsRegular;
}

function operatorServiceSeparation(first, second) {
  if (routeGroupKey(first) !== routeGroupKey(second) || operatorFamilyCompatible(first, second)
    || isUnspecifiedOperator(first?.operator) || isUnspecifiedOperator(second?.operator)) return false;
  // Service identity must use the source record's authority. A selected
  // frequency source can be supplementary and must not mask the operator's
  // primary pattern provenance while components are being formed.
  const firstProvider = normal(first?.source?.primaryAuthority || first?.source?.provider || first?.provider || first?.timetableSource || first?.frequencyEvidenceSource);
  const secondProvider = normal(second?.source?.primaryAuthority || second?.source?.provider || second?.provider || second?.timetableSource || second?.frequencyEvidenceSource);
  if (!['bods', 'tnds'].includes(firstProvider) || !['bods', 'tnds'].includes(secondProvider)
    || (firstProvider === 'tnds' && secondProvider === 'tnds')) return false;
  const leftPattern = explicitPattern(first), rightPattern = explicitPattern(second);
  if (leftPattern.length < 3 || rightPattern.length < 3) return false;
  const left = endpointPair(first), right = endpointPair(second);
  // Different source feeds can anchor the same named terminal to distinct
  // platform StopPoint IDs. Preserve the source names as terminal-group
  // evidence when comparing public operator variants.
  const leftOriginLabel = validLocation(first?.origin), rightOriginLabel = validLocation(second?.origin);
  const leftDestinationLabel = validLocation(first?.destination), rightDestinationLabel = validLocation(second?.destination);
  const sameOrigin = Boolean((left.origin && left.origin === right.origin)
    || (leftOriginLabel && leftOriginLabel === rightOriginLabel));
  const sameOutboundCorridor = sameOrigin && Boolean((left.destination && right.destination)
    || (leftDestinationLabel && rightDestinationLabel));
  const distinctOutboundDestination = sameOutboundCorridor && Boolean(
    (left.destination && right.destination && left.destination !== right.destination)
    || (leftDestinationLabel && rightDestinationLabel && leftDestinationLabel !== rightDestinationLabel));
  const sameTerminal = (leftIdentity, rightIdentity, leftLabel, rightLabel) => Boolean(
    (leftIdentity && leftIdentity === rightIdentity) || (leftLabel && leftLabel === rightLabel));
  const distinctOperatorServicesMeetAtTerminal = sameTerminal(left.origin, right.origin, leftOriginLabel, rightOriginLabel)
    || sameTerminal(left.destination, right.destination, leftDestinationLabel, rightDestinationLabel)
    || sameTerminal(left.destination, right.origin, leftDestinationLabel, rightOriginLabel)
    || sameTerminal(left.origin, right.destination, leftOriginLabel, rightDestinationLabel);
  const materiallyDifferentPatterns = leftPattern.length !== rightPattern.length
    || leftPattern.some((id, index) => id !== rightPattern[index]);
  const leftDays = serviceOperatingDays(first), rightDays = serviceOperatingDays(second);
  const disjointDays = leftDays.length > 0 && rightDays.length > 0 && !leftDays.some(day => rightDays.includes(day));
  return distinctOperatorServicesMeetAtTerminal && materiallyDifferentPatterns && disjointDays
    && (distinctOutboundDestination || leftPattern.length !== rightPattern.length);
}

function compatibleDirection(first, second, aliases = []) {
  // Separate only proven different outbound services; same-service copies and
  // short-working variants remain eligible for the established reconciliation.
  if (operatorServiceSeparation(first, second)) return false;
  // Operator and feed identity are evidence fields, not public direction
  // identity.  The same route-direction can therefore be represented by
  // more than one current operator or prepared feed.
  if (compatibleSchoolSpecificWorking(first, second)) return true;
  if (recurringContainedShortWorking(first, second) || recurringContainedShortWorking(second, first)) return true;
  if (lowVolumeContainedRouteVariant(first, second) || lowVolumeContainedRouteVariant(second, first)) return true;
  if (hardCorridorSeparation(first, second)) return false;
  if (reverseEndpointRelationship(first, second)) return false;
  if (hasPublicServiceCopyEvidence(first, second)) return true;
  const leftEndpoints = endpointPair(first), rightEndpoints = endpointPair(second);
  if (leftEndpoints.origin && leftEndpoints.destination && rightEndpoints.origin && rightEndpoints.destination) {
    if (leftEndpoints.origin === rightEndpoints.origin || leftEndpoints.destination === rightEndpoints.destination) {
      // When both endpoint pairs are complete, physical endpoint orientation
      // is the primary public-direction evidence.  BODS/TNDS and operator
      // feeds may use different local markers for the same direction, so a
      // marker conflict must not split an otherwise evidenced corridor.
      const exactEndpointPair = leftEndpoints.origin === rightEndpoints.origin && leftEndpoints.destination === rightEndpoints.destination;
      const markerConflict = explicitDirectionMarker(first)
        && explicitDirectionMarker(second)
        && explicitDirectionMarker(first) !== explicitDirectionMarker(second);
      const sharedStops = sharedStopIds(first, second);
      const leftPattern = explicitPattern(first);
      const rightPattern = explicitPattern(second);
      const commonPrefixLength = commonPatternPrefixLength(leftPattern, rightPattern);
      const leftTailLength = leftPattern.length - commonPrefixLength;
      const rightTailLength = rightPattern.length - commonPrefixLength;
      const leftDestinationInRightPattern = orderedPatternNames(second).some(name => normal(name) === leftEndpoints.destination);
      const rightDestinationInLeftPattern = orderedPatternNames(first).some(name => normal(name) === rightEndpoints.destination);
      const materiallyDivergentBranchPatterns = leftPattern.length >= 2
        && rightPattern.length >= 2
        && commonPrefixLength >= 2
        && leftTailLength >= 2
        && rightTailLength >= 2
        && !provenPatternRelationship(first, second)
        && !leftDestinationInRightPattern
        && !rightDestinationInLeftPattern
        && (leftEndpoints.origin !== rightEndpoints.origin || leftEndpoints.destination !== rightEndpoints.destination);
      // A shared route lineage, direction label and trunk do not, by themselves,
      // prove that two complete patterned services are one public row.  When
      // both patterns share an ordered trunk and then carry material unique
      // tails to different endpoints, retain two physical branches.  A genuine
      // short working remains eligible because its pattern is a strict ordered
      // subsequence and therefore cannot satisfy both tail thresholds.
      if (materiallyDivergentBranchPatterns) return false;
      const corridorEvidence = exactEndpointPair
        || sameServiceLineage(first, second)
        || provenPatternRelationship(first, second)
        || sharedPatternValues(first, second).size > 0
        || (sameServiceLineage(first, second) && sharedCorridorNames(first, second).size > 0)
        || sharedStops.size >= 2;
      // A cross-feed marker conflict is safe only with an exact directed
      // endpoint pair or at least two shared physical stops.  This permits
      // BODS/TNDS variants to meet while preventing a marker from bridging
      // opposite directions through a single central stop.
      if (markerConflict) return markerAliasMatch(first, second, aliases)
        || sharedStops.size >= 2
        || provenPatternRelationship(first, second);
      return corridorEvidence;
    }
  }
  const leftMarker = explicitDirectionMarker(first);
  const rightMarker = explicitDirectionMarker(second);
  if (leftMarker && rightMarker) return leftMarker === rightMarker && patternCorridorRelationship(first, second);
  const leftPattern = explicitPattern(first);
  const rightPattern = explicitPattern(second);
  if (leftPattern.length && rightPattern.length) return patternCorridorRelationship(first, second);
  if (directionKey(first) === directionKey(second)) return patternCorridorRelationship(first, second);
  return endpointRelationship(first, second);
}
function routeGroupKey(service) {
  // Circular/linear is a service-family characteristic, not a row identity.
  // Keep the evidence available on the resulting row while allowing a
  // circular classification variant to consolidate with its principal
  // direction when the route/pattern evidence supports that relationship.
  return normal(service?.routeNumber).replace(/\s+/g, '');
}

function publicRouteNumberStem(service) {
  const route = text(service?.routeNumber).toUpperCase().replace(/\s+/g, '');
  if (/^N\d/.test(route)) return '';
  const match = route.match(/^(\d+)([A-Z]+)?$/);
  return match ? match[1] : '';
}

function publicRouteFamilyCandidate(first, second) {
  const left = publicRouteNumberStem(first), right = publicRouteNumberStem(second);
  if (!left || left !== right || routeGroupKey(first) === routeGroupKey(second)) return false;
  if (!operatorFamilyCompatible(first, second) || !compatibleDirection(first, second)) return false;
  return sameServiceLineage(first, second)
    || provenPatternRelationship(first, second)
    || sharedPatternValues(first, second).size >= 2;
}

function publicRouteFamilyBuckets(services = []) {
  const records = [...(services ?? [])];
  const parent = records.map((_, index) => index);
  const find = index => parent[index] === index ? index : (parent[index] = find(parent[index]));
  const join = (left, right) => { const a = find(left), b = find(right); if (a !== b) parent[b] = a; };
  for (let left = 0; left < records.length; left += 1) for (let right = left + 1; right < records.length; right += 1) {
    if (publicRouteFamilyCandidate(records[left], records[right])) join(left, right);
  }
  const buckets = new Map();
  records.forEach((service, index) => {
    const root = find(index);
    const key = publicRouteNumberStem(service) && records.some((candidate, candidateIndex) => find(candidateIndex) === root && candidateIndex !== index)
      ? `family:${publicRouteNumberStem(service)}`
      : `route:${routeGroupKey(service)}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(service);
  });
  return buckets;
}

function closedPhysicalShape(service) {
  const pattern = explicitPattern(service);
  const names = orderedPatternNames(service).map(normal).filter(Boolean);
  const endpoints = endpointPair(service);
  return (pattern.length > 1 && pattern[0] === pattern.at(-1))
    || (names.length > 1 && names[0] === names.at(-1))
    || Boolean(endpoints.origin && endpoints.destination && endpoints.origin === endpoints.destination);
}

function hasTwoWayDirectionEvidence(services) {
  const markers = unique((services ?? []).map(explicitDirectionMarker).filter(Boolean));
  return markers.length > 1;
}

function resolveCircularPresentation(component, routeFamilyServices = component) {
  const relevantServices = (routeFamilyServices ?? []).filter(service => component.includes(service)
    || component.some(member => operatorFamilyCompatible(member, service)
      && sameServiceLineage(member, service)
      && patternCorridorRelationship(member, service)));
  const hasClosedCircularEvidence = component.some(service => Boolean(service?.circular) && closedPhysicalShape(service));
  const hasOpenLinearEvidence = relevantServices.some(service => service?.circular === false && !closedPhysicalShape(service));
  // A source may label one direction as a loop while the route family also
  // contains an open counterpart.  Once both direction markers and an open
  // pattern are present in the family, the loop label is not a safe public
  // row identity (the deployed 310 evidence is the motivating case).
  if (hasTwoWayDirectionEvidence(routeFamilyServices) && hasOpenLinearEvidence) return false;
  if (hasClosedCircularEvidence) return true;
  return component.some(service => Boolean(service?.circular));
}

function candidateStopIds(component) {
  return unique(component.flatMap(service => [service.frequencyBasisStopId, ...(service.stopIds ?? []), ...(service.assessedStops ?? [])]));
}

function strictPatternSubsequence(shorter, longer) {
  const left = explicitPattern(shorter);
  const right = explicitPattern(longer);
  if (left.length < 2 || left.length >= right.length) return false;
  let cursor = 0;
  for (const stopId of left) {
    const match = right.indexOf(stopId, cursor);
    if (match < 0) return false;
    cursor = match + 1;
  }
  return true;
}

const principalPatternServicesCache = new WeakMap();

function schoolEndpoint(service) {
  return /\bschool\b/i.test([
    service?.origin, service?.destination, service?.stopDirection, service?.direction
  ].map(text).join(' '));
}

function scheduledDayCount(service, day) {
  return Math.max(
    (service?.departuresByDay?.[day] ?? []).length,
    (service?.departureEvidenceByDay?.[day] ?? []).length
  );
}

function serviceRunsOnDay(service, day) {
  if (scheduledDayCount(service, day) > 0) return true;
  const dayLabel = {
    monday: '(?:Mon|Monday)', tuesday: '(?:Tue|Tuesday)', wednesday: '(?:Wed|Wednesday)',
    thursday: '(?:Thu|Thursday)', friday: '(?:Fri|Friday)', saturday: '(?:Sat|Saturday)', sunday: '(?:Sun|Sunday)'
  }[day];
  const labels = [service?.typicalFrequencyLines, service?.frequency, service?.operatingPeriodLines, service?.operatingPeriod]
    .flatMap(value => Array.isArray(value) ? value : value ? [value] : []).map(text);
  return labels.some(line => !/^\s*[^:]+:\s*(?:no scheduled service|no timetable|not scheduled)\b/i.test(line)
    && new RegExp(`^\\s*${dayLabel}(?:\\s*[-–]\\s*(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday))?\\s*:`, 'i').test(line));
}

function schoolRestrictedLocalVariants(component = []) {
  const peersRunAtWeekends = component.some(service => !schoolEndpoint(service)
    && (serviceRunsOnDay(service, 'saturday') || serviceRunsOnDay(service, 'sunday')));
  if (!peersRunAtWeekends) return [];
  return component.filter(service => {
    if (!schoolEndpoint(service)) return false;
    const explicitlyRestricted = ['school-day', 'term-time'].includes(calendarProfileFromService(service))
      || /school[- ]days? only|school-day service|term[- ]time only/i.test(text(service?.serviceNote));
    if (explicitlyRestricted) return true;
    const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday']
      .some(day => serviceRunsOnDay(service, day));
    return weekdays && !serviceRunsOnDay(service, 'saturday') && !serviceRunsOnDay(service, 'sunday');
  });
}

function hasSchoolEndpointWithRegularWeekendService(component = []) {
  return component.some(schoolEndpoint)
    && component.some(service => !schoolEndpoint(service)
      && (serviceRunsOnDay(service, 'saturday') || serviceRunsOnDay(service, 'sunday')));
}

function principalPatternServices(component = []) {
  if (principalPatternServicesCache.has(component)) return principalPatternServicesCache.get(component);
  const shortWorkingIds = new Set();
  // Reuse the same professional short-working decision used for the row’s
  // retained variant evidence.  It also recognises endpoint-contained
  // patterns when provider-local stop IDs cannot be compared directly.
  for (const principal of component) {
    const decision = makePublicServiceGroupingDecision({ services: component, principal });
    for (const id of decision.shortWorkingRecordIds ?? []) {
      const service = component.find(candidate => plannerRecordIds(candidate).includes(id));
      if (service && ['school-day', 'term-time'].includes(calendarProfileFromService(service))) shortWorkingIds.add(id);
    }
  }
  for (const service of component) {
    if (['school-day', 'term-time'].includes(calendarProfileFromService(service))
      && component.some(candidate => candidate !== service
      && !reverseEndpointRelationship(service, candidate)
      && strictPatternSubsequence(service, candidate))) plannerRecordIds(service).forEach(id => shortWorkingIds.add(id));
  }
  // Some frozen BODS/GTFS and TNDS extracts carry the actual operating-day
  // population but omit calendar taxonomy.  When a school-named local branch
  // runs only on weekdays and the same public direction has weekend service,
  // keep that branch as variant evidence without letting it choose the
  // representative stop for the public timetable.  The composition is
  // already constrained to one connected public-service component; its
  // alternate endpoint remains in retained service/variant evidence.
  for (const service of schoolRestrictedLocalVariants(component)) {
    plannerRecordIds(service).forEach(id => shortWorkingIds.add(id));
  }
  // A school-named local endpoint alongside the same connected public
  // direction’s regular weekend timetable is retained as a visible variant,
  // even when source calendar metadata is labelled ordinary or omitted.
  // The regular weekend evidence identifies the principal pattern; the
  // school endpoint remains available for the row’s short-working note.
  if (hasSchoolEndpointWithRegularWeekendService(component)) {
    for (const service of component.filter(schoolEndpoint)) {
      plannerRecordIds(service).forEach(id => shortWorkingIds.add(id));
    }
  }
  const principal = component.filter(service => !plannerRecordIds(service).some(id => shortWorkingIds.has(id)));
  const result = principal.length ? principal : component;
  principalPatternServicesCache.set(component, result);
  return result;
}

function hasTimetableEvidenceAt(service, id) {
  const stop = text(id);
  if (!stop) return false;
  const hasScheduledEntries = DAY_ORDER.some(day => (service?.departuresByDay?.[day] ?? []).length || (service?.departureEvidenceByDay?.[day] ?? []).length);
  const hasFrequencyEvidence = (service?.frequencyEvidence ?? []).length > 0
    || (service?.typicalFrequencyLines ?? service?.frequency ?? []).length > 0;
  if (text(service?.frequencyBasisStopId) === stop && (hasScheduledEntries || hasFrequencyEvidence)) return true;
  if (DAY_ORDER.some(day => (service?.departureEvidenceByDay?.[day] ?? []).some(item => text(item?.stopPointId) === stop))) return true;
  const candidates = unique([...(service?.stopIds ?? []), ...(service?.assessedStops ?? [])]);
  const hasUnboundEntries = DAY_ORDER.some(day => [
    ...(service?.departuresByDay?.[day] ?? []),
    ...(service?.departureEvidenceByDay?.[day] ?? [])
  ].some(item => !text(item?.stopPointId)));
  return hasUnboundEntries && candidates.length === 1 && candidates[0] === stop;
}

function stopRank(stop) {
  const walking = stop?.walking?.status === 'routed' ? Number(stop.walking.distanceMetres) : Number.POSITIVE_INFINITY;
  const distance = Number(stop?.distanceMetres);
  return [Number.isFinite(walking) ? 0 : 1, Number.isFinite(walking) ? walking : Number.POSITIVE_INFINITY, Number.isFinite(distance) ? 0 : 1, Number.isFinite(distance) ? distance : Number.POSITIVE_INFINITY, stopId(stop)];
}

function compareStopRank(first, second) {
  const left = stopRank(first);
  const right = stopRank(second);
  for (let index = 0; index < left.length - 1; index += 1) if (left[index] !== right[index]) return left[index] - right[index];
  return left.at(-1).localeCompare(right.at(-1));
}

function selectRepresentativeStop(component, stops) {
  const byId = new Map((stops ?? []).map(stop => [stopId(stop), stop]).filter(([id]) => id));
  // A local short working can serve a nearer stop while the ordinary
  // principal pattern also serves another assessed stop.  In that case the
  // short working must not select the headline timetable basis for the
  // entire public direction.  Keep the short-working evidence in the group;
  // select among stops served by its non-subsequence principal patterns.
  const principalServices = principalPatternServices(component);
  const ids = candidateStopIds(principalServices);
  const evidenceIds = ids.filter(id => principalServices.some(service => hasTimetableEvidenceAt(service, id)));
  const hasSchoolAndRegularWeekendEvidence = hasSchoolEndpointWithRegularWeekendService(component);
  const regularWeekendEvidenceIds = hasSchoolAndRegularWeekendEvidence
    ? ids.filter(id => component.some(service => !schoolEndpoint(service)
      && (serviceRunsOnDay(service, 'saturday') || serviceRunsOnDay(service, 'sunday'))
      && hasTimetableEvidenceAt(service, id)))
    : [];
  const candidateIds = regularWeekendEvidenceIds.length ? regularWeekendEvidenceIds : evidenceIds.length ? evidenceIds : ids;
  const candidates = candidateIds.map(id => byId.get(id)).filter(Boolean);
  const stop = [...candidates].sort(compareStopRank)[0] ?? null;
  const fallbackId = (candidateIds[0] || ids[0]) || null;
  return { stop, id: stopId(stop) || fallbackId, name: text(stop?.name) || text(component.find(service => service.frequencyBasisStopId === fallbackId)?.frequencyBasisStopName) || null };
}

function serviceAtRepresentative(service, representativeId) {
  if (!representativeId) return false;
  const basis = text(service?.frequencyBasisStopId);
  if (basis) return basis === representativeId;
  if (DAY_ORDER.some(day => (service?.departureEvidenceByDay?.[day] ?? []).some(item => text(item?.stopPointId) === representativeId))) return true;
  const candidates = unique([...(service?.stopIds ?? []), ...(service?.assessedStops ?? [])]);
  const hasUnboundEntries = DAY_ORDER.some(day => [
    ...(service?.departuresByDay?.[day] ?? []),
    ...(service?.departureEvidenceByDay?.[day] ?? [])
  ].some(item => !text(item?.stopPointId)));
  if (hasUnboundEntries) return candidates.length === 1 && candidates[0] === representativeId;
  return false;
}

function departureIdentity(item) {
  return text(item?.journeyIdentity || item?.journeyId || item?.sourceJourneyId || item?.vehicleJourneyCode || item?.tripId || item?.vehicleJourneyId || item?.journeyCode);
}

function plannerEvidenceSourceRank(service = {}, item = null) {
  const providers = [item?.authorityProvider, item?.provider, item?.primaryAuthority,
    service?.source?.primaryAuthority, service?.primaryAuthority, service?.source?.provider,
    service?.provider, service?.timetableSource]
    .map(value => text(value).toLowerCase());
  if (providers.some(provider => /\btfl\b|transport for london/.test(provider))) return 3;
  if (providers.some(provider => /\bbods\b|bus open data/.test(provider))) return 2;
  if (providers.some(provider => /\btnds\b|traveline national dataset/.test(provider))) return 1;
  return 0;
}

function primaryProvider(service, item = null) {
  return text(item?.primaryAuthority
    || item?.provider
    || service?.primaryAuthority
    || service?.source?.primaryAuthority
    || service?.provider
    || service?.source?.provider
    || service?.timetableSource) || null;
}

function serviceDepartureEntries(service, representativeId) {
  if (!serviceAtRepresentative(service, representativeId)) return [];
  const evidence = service?.departureEvidenceByDay;
  const hasEvidence = evidence && DAY_ORDER.some(day => Array.isArray(evidence[day]));
  return DAY_ORDER.flatMap(day => {
    const explicitEntries = hasEvidence && Array.isArray(evidence[day]) ? evidence[day] : null;
    const hasStopScopedEntries = explicitEntries?.some(item => text(item?.stopPointId));
    const scopedEntries = hasStopScopedEntries
      ? explicitEntries.filter(item => text(item?.stopPointId) === representativeId)
      : explicitEntries;
    // Explicit per-stop evidence is authoritative even when it is empty at
    // the selected stop.  Falling back to the aggregate route schedule in
    // that case reintroduces departures belonging to other stops and can
    // inflate the planner's assessed-stop frequency.
    const entries = explicitEntries !== null ? scopedEntries : (service?.departuresByDay?.[day] ?? []);
    return entries.map(item => {
      const minute = Number(item?.minute ?? item?.departureMinute ?? item?.time ?? item);
      if (!Number.isFinite(minute)) return null;
      const calendarProfileId = calendarProfileFromEntry(service, item);
      const occurrenceRole = text(item?.occurrenceRole || item?.terminalOccurrenceRole || item?.stopOccurrenceRole).toLowerCase()
        || (item?.isTerminatingArrival === true || (item?.isArrival === true && item?.isDeparture !== true) ? 'arrival' : '')
        || (item?.isBoardingDeparture === true || (item?.isDeparture === true && item?.isArrival !== true) ? 'departure' : '')
        || (item?.patternOccurrenceIndex === 0 || item?.isFirstPatternOccurrence === true ? 'departure' : '')
        || (item?.isLastPatternOccurrence === true ? 'arrival' : '');
      return {
        day,
        minute,
        stopPointId: text(item?.stopPointId) || representativeId,
        journeyIdentity: departureIdentity(item) || null,
        provider: primaryProvider(service, item),
        authorityProvider: text(item?.authorityProvider || item?.provider || service?.source?.provider || service?.provider || service?.timetableSource || item?.primaryAuthority || primaryProvider(service, item)) || null,
        sourceRecordId: text(item?.sourceRecordId || service?.id) || null,
        routeNumber: text(item?.routeNumber || service?.routeNumber),
        operator: text(item?.operator || service?.operator),
        direction: text(item?.direction || service?.direction || service?.destination || service?.origin),
        origin: text(item?.origin || service?.origin),
        destination: text(item?.destination || service?.destination),
        calendarProfileId,
        calendarProfileIds: [calendarProfileId],
        occurrenceRole: occurrenceRole || null,
        patternOccurrenceIndex: Number.isFinite(Number(item?.patternOccurrenceIndex)) ? Number(item.patternOccurrenceIndex) : null,
        patternOccurrenceCount: Number.isFinite(Number(item?.patternOccurrenceCount)) ? Number(item.patternOccurrenceCount) : null
      };
    }).filter(Boolean);
  });
}

function exactEndpointAtStop(service, side, representativeId) {
  const decision = service?.[`${side}EndpointDecision`] ?? {};
  const ids = unique([
    service?.[`${side}StopPointId`],
    ...(service?.[`${side}StopPointIds`] ?? []),
    decision.primaryEndpointStopPointId,
    decision.endpointStopPointId,
    ...(decision.endpointStopPointIds ?? [])
  ]);
  const directExactId = text(service?.[`${side}StopPointId`]) === representativeId;
  return (directExactId || decision.exactEvidence === true || decision.exact === true) && ids.includes(representativeId);
}

function sourceAssertsCircular(service) {
  return service?.circular === true || service?.authoritativeCircular === true || service?.source?.circular === true;
}

function isClosedCircularTerminalService(service, representativeId, circularClassificationProven = false) {
  const originAtStop = exactEndpointAtStop(service, 'origin', representativeId);
  const destinationAtStop = exactEndpointAtStop(service, 'destination', representativeId);
  const endpointIdsOverlap = unique([
      service?.originStopPointId,
      ...(service?.originStopPointIds ?? []),
      service?.originEndpointDecision?.primaryEndpointStopPointId,
      service?.originEndpointDecision?.endpointStopPointId,
      ...(service?.originEndpointDecision?.endpointStopPointIds ?? [])
    ]).some(id => unique([
      service?.destinationStopPointId,
      ...(service?.destinationStopPointIds ?? []),
      service?.destinationEndpointDecision?.primaryEndpointStopPointId,
      service?.destinationEndpointDecision?.endpointStopPointId,
      ...(service?.destinationEndpointDecision?.endpointStopPointIds ?? [])
    ]).includes(id));
  const sourceTerminalAndLocalityAgree = normal(service?.origin) === normal(service?.destination)
    && Boolean(text(service?.originEndpointDecision?.nptgLocalityCode))
    && text(service?.originEndpointDecision?.nptgLocalityCode) === text(service?.destinationEndpointDecision?.nptgLocalityCode);
  return (sourceAssertsCircular(service) || circularClassificationProven)
    && originAtStop
    && (destinationAtStop || (circularClassificationProven && (endpointIdsOverlap || sourceTerminalAndLocalityAgree)));
}

function median(values) {
  const ordered = values.filter(value => Number.isFinite(value)).sort((left, right) => left - right);
  if (!ordered.length) return null;
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function inferBoardingEntriesForCircularTerminal(entries) {
  const ordered = entries.slice().sort((left, right) => left.minute - right.minute);
  if (ordered.length < 4 || ordered.some(entry => entry.occurrenceRole)) return ordered.filter(entry => entry.occurrenceRole !== 'arrival');
  const gaps = ordered.slice(1).map((entry, index) => entry.minute - ordered[index].minute);
  const typicalGap = median(gaps);
  if (!Number.isFinite(typicalGap) || typicalGap <= 0) return ordered;
  const shortGapThreshold = Math.max(5, typicalGap * 0.6);
  const shortGapCount = gaps.filter(gap => gap > 0 && gap <= shortGapThreshold).length;
  if (shortGapCount < 2) return ordered;
  // Prepared GTFS snapshots can omit stop_sequence/pickup_type while retaining
  // both terminal observations. A repeated short gap immediately before the
  // boarding observation is the remaining generic evidence for the arrival;
  // remove only that earlier member, and keep all other timetable evidence.
  const returningTerminalCalls = new Set(gaps.flatMap((gap, index) => gap > 0 && gap <= shortGapThreshold ? [index] : []));
  const boardingCalls = ordered.filter((entry, index) => !returningTerminalCalls.has(index));
  // A final unpaired call is a terminal return once repeated arrival then
  // departure pairs have established the circular stop's cadence. Keep the
  // opening call (the first useful departure), and omit only that closing
  // observation, which has no later boarding call to pair with it.
  const pairedCallsExist = returningTerminalCalls.size >= 2;
  const lastGapIsReturnLeg = gaps.at(-1) > shortGapThreshold;
  const lastIsUnpaired = boardingCalls.at(-1) === ordered.at(-1);
  if (pairedCallsExist && lastIsUnpaired && lastGapIsReturnLeg && boardingCalls.length > 1) boardingCalls.pop();
  return boardingCalls;
}

function normaliseCircularTerminalEntries(entries) {
  const withRoles = entries.filter(entry => entry.occurrenceRole === 'departure' || entry.occurrenceRole === 'arrival');
  const untyped = entries.filter(entry => !entry.occurrenceRole);
  if (withRoles.length) return [...withRoles.filter(entry => entry.occurrenceRole !== 'arrival'), ...untyped];
  return inferBoardingEntriesForCircularTerminal(entries);
}

function semanticDepartureKey(entry) {
  return [entry.routeNumber, entry.direction, entry.origin, entry.destination, entry.stopPointId, entry.day, entry.minute, entry.calendarProfileId].map(normal).join('|');
}

function semanticRouteKey(entry) {
  // Feed adapters can label the same directional timetable with a headsign
  // in one source and a generic "outbound"/"inbound" value in another.
  // When both endpoints are known, use those as the service identity and
  // retain direction only as a fallback for endpoint-free evidence.
  const hasEndpoints = Boolean(text(entry.origin) && text(entry.destination));
  return [entry.routeNumber, entry.operator, hasEndpoints ? '' : entry.direction, entry.origin, entry.destination, entry.stopPointId].map(normal).join('|');
}

function deduplicateDepartureEntries(entries) {
  const bySemantic = new Map();
  const byStrongIdentity = new Map();
  const output = [];
  const ordered = entries.slice().sort((first, second) => DAY_ORDER.indexOf(first.day) - DAY_ORDER.indexOf(second.day) || first.minute - second.minute || (departureIdentity(first) ? 0 : 1) - (departureIdentity(second) ? 0 : 1) || semanticDepartureKey(first).localeCompare(semanticDepartureKey(second)));
  for (const entry of ordered) {
    const semantic = semanticDepartureKey(entry);
    const existing = bySemantic.get(semantic) ?? [];
    const identity = departureIdentity(entry);
    const strongKey = identity ? [entry.routeNumber, identity, entry.stopPointId, entry.day, entry.minute].map(normal).join('|') : null;
    const identityEntries = strongKey ? (byStrongIdentity.get(strongKey) ?? []) : [];
    // A stable physical journey identity is authoritative when the semantic
    // departure agrees.  Keep a provider-scoped copy when the same local ID
    // is attached to materially different route semantics; that is not safe
    // evidence that the two records describe one physical departure.
    const provider = normal(entry.provider) || 'provider-unspecified';
    const duplicateCandidate = strongKey
      ? identityEntries.find(candidate => (normal(candidate.provider) || 'provider-unspecified') === provider || semanticDepartureKey(candidate) === semantic)
      : null;
    if (duplicateCandidate) {
      duplicateCandidate.calendarProfileIds = unique([...calendarProfileIdsForEntry(duplicateCandidate), ...calendarProfileIdsForEntry(entry)]);
      duplicateCandidate.calendarProfileId = duplicateCandidate.calendarProfileIds.length === 1 ? duplicateCandidate.calendarProfileIds[0] : null;
      continue;
    }
    if (!strongKey && existing.length > 0) continue;
    if (strongKey) {
      identityEntries.push(entry);
      byStrongIdentity.set(strongKey, identityEntries);
    }
    existing.push(entry);
    bySemantic.set(semantic, existing);
    output.push(entry);
  }
  return output;
}

function isSameDestinationBoardableOriginVariant(service, principal, stopId, shortWorkingIds = new Set()) {
  if (!serviceAtRepresentative(service, stopId)) return false;
  if (normal(plannerDestination(service)) !== normal(plannerDestination(principal))) return false;
  if (!normal(plannerOrigin(service)) || normal(plannerOrigin(service)) === normal(plannerOrigin(principal))) return false;
  if (['school-day', 'term-time', 'non-school-day', 'holiday'].includes(calendarProfileFromService(service))) return false;
  return !materialServiceNotesForService(service).some(note => /school-day journeys only|non-school days only|term-time service|operates in term time only|holidays only|timetable varies between school and non-school days/i.test(note));
}

function canonicalDeparturePopulation(component, representativeId, main, plannerServiceGroup = null) {
  const eligible = component.filter(service => serviceAtRepresentative(service, representativeId));
  const shortWorkingIds = new Set(plannerServiceGroup?.publicServiceGroupingDecision?.shortWorkingRecordIds ?? []);
  const circularClassificationProven = plannerServiceGroup?.circularServiceDecision?.classification === 'circular';
  const terminalEvidence = (plannerServiceGroup?.terminusDecision?.proven
    && plannerServiceGroup.terminusDecision.terminalStopPointIds?.includes(representativeId)
    || circularClassificationProven)
    && eligible.some(service => isClosedCircularTerminalService(service, representativeId, circularClassificationProven));
  const isShortWorking = service => [serviceIdForPlanner(service), ...(service?.sourceRecordIds ?? [])]
    .filter(Boolean).some(id => shortWorkingIds.has(id));
  const shortWorkingBoardingAtCircularTerminal = service => terminalEvidence
    && isShortWorking(service)
    && exactEndpointAtStop(service, 'origin', representativeId)
    && serviceDepartureEntries(service, representativeId).some(entry => entry.occurrenceRole !== 'arrival');
  const principalEligible = eligible.filter(service => !isShortWorking(service)
    || isSameDestinationBoardableOriginVariant(service, main, representativeId, shortWorkingIds));
  // A short working is retained in the raw service group and planner
  // annotations, but it does not inflate the principal public timetable's
  // frequency merely because it serves the same assessed stop. If the group
  // contains no separately identified principal, retain the original
  // population rather than silently dropping the only available service.
  const populationRecords = principalEligible.length ? principalEligible : eligible.length ? eligible : (main ? [main] : []);
  const authoritativeRecords = populationRecords.filter(service => !populationRecords.some(candidate => candidate !== service
    && text(candidate?.routeNumber) === text(service?.routeNumber)
    && calendarProfileAuthorityKey(candidate) === calendarProfileAuthorityKey(service)
    && plannerEvidenceSourceRank(candidate) > plannerEvidenceSourceRank(service)
    && operatorFamilyCompatible(candidate, service)
    && !reverseEndpointRelationship(candidate, service)
    && endpointDirectionCompatible(candidate, service)));
  const records = authoritativeRecords.length ? authoritativeRecords : populationRecords;
  const circularBaseEntries = [];
  const otherBaseEntries = [];
  for (const service of records) {
    const serviceEntries = serviceDepartureEntries(service, representativeId);
    const circularTerminal = terminalEvidence && isClosedCircularTerminalService(service, representativeId, circularClassificationProven);
    if (terminalEvidence && !circularTerminal && exactEndpointAtStop(service, 'destination', representativeId) && !exactEndpointAtStop(service, 'origin', representativeId)) continue;
    if (circularTerminal) {
      circularBaseEntries.push(...DAY_ORDER.flatMap(day => normaliseCircularTerminalEntries(serviceEntries.filter(entry => entry.day === day))));
      continue;
    }
    if (terminalEvidence && shortWorkingBoardingAtCircularTerminal(service)) continue;
    otherBaseEntries.push(...serviceEntries);
  }
  const circularBaseLastByDay = new Map(DAY_ORDER.map(day => [day, Math.max(-Infinity, ...circularBaseEntries.filter(entry => entry.day === day).map(entry => entry.minute))]));
  const laterCircularShortWorkingEntries = terminalEvidence
    ? eligible.filter(service => shortWorkingBoardingAtCircularTerminal(service)
      && !isClosedCircularTerminalService(service, representativeId, circularClassificationProven))
      .flatMap(service => serviceDepartureEntries(service, representativeId).filter(entry => entry.occurrenceRole !== 'arrival'
        && entry.minute > (circularBaseLastByDay.get(entry.day) ?? -Infinity)))
    : [];
  // A non-circular contained short working is part of the same passenger
  // direction at this boarding stop. Include its departures only when the
  // evidence proves the same route/profile, compatible operator, shared
  // assessed stop, and strict ordered containment. Circular terminal
  // short-working handling remains separate because its repeated calls are
  // normalized as arrivals/returns above.
  const existingDepartureKeys = new Set([...circularBaseEntries, ...otherBaseEntries].map(entry => [entry.day, entry.stopPointId || representativeId, entry.minute].join('|')));
  const containedDepartureKeys = new Set();
  const containedShortWorkingEntries = !terminalEvidence && principalEligible.length
    ? eligible.filter(service => isShortWorking(service)
      && text(service?.routeNumber) === text(main?.routeNumber)
      && calendarProfileAuthorityKey(service) === calendarProfileAuthorityKey(main)
      && operatorFamilyCompatible(service, main)
      && !reverseEndpointRelationship(service, main)
      && (endpointDirectionCompatible(service, main)
        || Boolean(endpointIdentity(service, 'origin') && endpointIdentity(service, 'origin') === endpointIdentity(main, 'origin')))
      && serviceAtRepresentative(service, representativeId)
      && recurringContainedShortWorking(service, main)
      && strictPatternSubsequence(service, main))
      .flatMap(service => serviceDepartureEntries(service, representativeId).filter(entry => {
        if (entry.occurrenceRole === 'arrival') return false;
        const key = [entry.day, entry.stopPointId || representativeId, entry.minute].join('|');
        if (existingDepartureKeys.has(key) || containedDepartureKeys.has(key)) return false;
        containedDepartureKeys.add(key);
        return true;
      }))
    : [];
  const collectedEntries = deduplicateDepartureEntries([...circularBaseEntries, ...otherBaseEntries, ...laterCircularShortWorkingEntries, ...containedShortWorkingEntries]);
  // A late, exact-origin short working can disambiguate the nearby terminal
  // return call on the circular pattern. Re-normalize only when such an
  // operating-period extension exists; the principal stream and its
  // frequency remain unchanged for unaffected circular services.
  const shortWorkingDisambiguatedReturns = new Set(laterCircularShortWorkingEntries.flatMap(departure => circularBaseEntries
    .filter(entry => entry.day === departure.day
      && !entry.occurrenceRole
      && departure.minute > entry.minute
      && departure.minute - entry.minute <= 5)));
  const terminalStream = shortWorkingDisambiguatedReturns.size
    ? collectedEntries.filter(entry => !shortWorkingDisambiguatedReturns.has(entry))
    : collectedEntries;
  const entries = terminalEvidence && laterCircularShortWorkingEntries.length
    ? DAY_ORDER.flatMap(day => normaliseCircularTerminalEntries(terminalStream.filter(entry => entry.day === day)))
    : terminalStream;
  // Preserve the existing per-pattern source arbitration for departures. A
  // primary source's explicit zero-service day is also authoritative across
  // endpoint variants; otherwise a supplementary feed can invent service on
  // a day the primary timetable explicitly says has none.
  const noServiceAuthorityByRouteProfileDay = new Map();
  const authorityScope = (routeNumber, profile, day, stopPointId) => [normal(routeNumber), profile, day, stopPointId].join('|');
  // Calendar authority is broader than the departure population: an exact
  // selected-stop zero-service day on a higher-authority short working still
  // constrains supplementary records for the same route/profile/stop.
  for (const service of eligible) {
    const serviceRank = plannerEvidenceSourceRank(service);
    if (!serviceRank) continue;
    const serviceEvidence = service?.departureEvidenceByDay ?? {};
    const serviceSchedules = service?.departuresByDay ?? {};
    const scopedServiceEntries = serviceDepartureEntries(service, representativeId);
    for (const day of DAY_ORDER) {
      const hasExplicitDay = Array.isArray(serviceEvidence[day]) || Array.isArray(serviceSchedules[day]);
      if (!hasExplicitDay || scopedServiceEntries.some(entry => entry.day === day)) continue;
      const profile = calendarProfileFromService(service) || 'ordinary';
      const scope = authorityScope(service?.routeNumber, profile, day, representativeId);
      noServiceAuthorityByRouteProfileDay.set(scope, Math.max(noServiceAuthorityByRouteProfileDay.get(scope) ?? 0, serviceRank));
    }
  }
  const authorityByProfile = new Map();
  for (const entry of entries) {
    const profile = calendarProfileIdsForEntry(entry)[0] || 'ordinary';
    const scope = [profile, semanticRouteKey(entry)].join('|');
    authorityByProfile.set(scope, Math.max(authorityByProfile.get(scope) ?? 0, plannerEvidenceSourceRank({}, entry)));
  }
  const authoritativeEntries = entries.filter(entry => {
    const profile = calendarProfileIdsForEntry(entry)[0] || 'ordinary';
    const routeDayScope = authorityScope(entry.routeNumber, profile, entry.day, entry.stopPointId);
    const entryAuthority = plannerEvidenceSourceRank({}, entry);
    if ((noServiceAuthorityByRouteProfileDay.get(routeDayScope) ?? 0) > entryAuthority) return false;
    const scope = [profile, semanticRouteKey(entry)].join('|');
    const highestAuthority = authorityByProfile.get(scope) ?? 0;
    return highestAuthority === 0 || entryAuthority === highestAuthority;
  });
  const schedules = emptySchedule();
  for (const entry of authoritativeEntries) schedules[entry.day].push(entry.minute);
  for (const day of DAY_ORDER) schedules[day].sort((first, second) => first - second);
  return { entries: authoritativeEntries, schedules, eligible, circularTerminal: Boolean(terminalEvidence) };
}

function endpointDirectionCompatible(first, second) {
  const firstEndpoint = endpointIdentity(first, 'destination');
  const secondEndpoint = endpointIdentity(second, 'destination');
  if (firstEndpoint && secondEndpoint && firstEndpoint === secondEndpoint) return true;
  const firstDestination = normal(plannerDestination(first));
  const secondDestination = normal(plannerDestination(second));
  if (firstDestination && secondDestination
    && (firstDestination === secondDestination || firstDestination.includes(secondDestination) || secondDestination.includes(firstDestination))) return true;
  const firstDestinationContext = normal(`${plannerDestination(first)} ${first?.direction ?? ''}`);
  const secondDestinationContext = normal(`${plannerDestination(second)} ${second?.direction ?? ''}`);
  return Boolean(firstDestination && secondDestination
    && (firstDestinationContext.includes(secondDestination) || secondDestinationContext.includes(firstDestination)));
}

function hasDistinctSchoolNonSchoolPatterns(component) {
  const school = component.filter(service => isTermTimeProfile(calendarProfileFromService(service)));
  const nonSchool = component.filter(service => isNonSchoolProfile(calendarProfileFromService(service)));
  const samePattern = (first, second) => {
    const left = explicitPattern(first).map(text).filter(Boolean);
    const right = explicitPattern(second).map(text).filter(Boolean);
    if (left.length && right.length) return left.length === right.length && left.every((id, index) => id === right[index]);
    return normal(plannerOrigin(first)) === normal(plannerOrigin(second))
      && normal(plannerDestination(first)) === normal(plannerDestination(second));
  };
  return school.some(first => nonSchool.some(second => !samePattern(first, second)));
}

function higherAuthorityEquivalentPatterns(component, relatedServices, representativeId) {
  // A peer may replace this component's population only when it outranks the
  // strongest source already represented here. Comparing against any one
  // weaker member lets an equal-rank record from a different route pattern
  // displace the component's own primary timetable (for example a sparse
  // endpoint pattern replacing the full through service).
  const componentHighestRank = Math.max(0, ...component.map(plannerEvidenceSourceRank));
  const peers = (relatedServices ?? []).filter(candidate => !component.includes(candidate)
    && text(candidate?.routeNumber) === text(component[0]?.routeNumber)
    && hasTimetableEvidenceAt(candidate, representativeId)
    && plannerEvidenceSourceRank(candidate) > componentHighestRank
    && component.some(service => operatorFamilyCompatible(candidate, service)
      && calendarProfileAuthorityKey(candidate) === calendarProfileAuthorityKey(service)
      && !reverseEndpointRelationship(candidate, service)
      && endpointDirectionCompatible(candidate, service)));
  if (!peers.length) return [];
  const highestRank = Math.max(...peers.map(service => plannerEvidenceSourceRank(service)));
  return peers.filter(service => plannerEvidenceSourceRank(service) === highestRank);
}

function schedulesFromEntries(entries) {
  const schedules = emptySchedule();
  for (const entry of entries) schedules[entry.day].push(entry.minute);
  for (const day of DAY_ORDER) schedules[day].sort((first, second) => first - second);
  return schedules;
}

function physicalDepartureKey(entry) {
  const identity = departureIdentity(entry);
  return identity ? [entry.routeNumber, identity, entry.stopPointId, entry.day, entry.minute].map(normal).join('|') : null;
}

function calendarPartition(entries, profileId, ordinaryEntries, hasOrdinaryProfile) {
  const candidates = entries.filter(entry => {
    const profiles = calendarProfileIdsForEntry(entry);
    // Missing supplementary taxonomy can corroborate an authoritative
    // ordinary calendar, but must not be relabelled as restricted or
    // unresolved calendar evidence.
    return profiles.includes(profileId)
      || (profileId === 'ordinary' && profiles.length === 0)
      || (profileId === null && profiles.length === 0);
  });
  const ordinaryPhysicalJourneys = hasOrdinaryProfile && profileId !== 'ordinary'
    ? new Set(ordinaryEntries.map(physicalDepartureKey).filter(Boolean))
    : new Set();
  const partitionEntries = profileId !== 'ordinary' && ordinaryPhysicalJourneys.size
    ? candidates.filter(entry => {
      const key = physicalDepartureKey(entry);
      return !key || !ordinaryPhysicalJourneys.has(key);
    })
    : candidates;
  return { entries: partitionEntries, schedules: schedulesFromEntries(partitionEntries) };
}

function profileFrequencyEvidence(component, representativeId, profileId) {
  return component.filter(service => serviceAtRepresentative(service, representativeId)).flatMap(service => (service.frequencyEvidence ?? [])
    .filter(item => !item.stopPointId || text(item.stopPointId) === representativeId)
    .filter(item => calendarProfileFromEntry(service, item) === profileId));
}

function profileOperatingPeriodEvidence(component, representativeId, profileId) {
  const records = component.filter(service => serviceAtRepresentative(service, representativeId));
  const selected = selectOperatingPeriodEvidence(records, representativeId);
  const targetProfile = text(profileId).toLowerCase();
  const byDay = Object.fromEntries(DAY_ORDER.map(day => [day, (selected.byDay?.[day] ?? []).filter(item => {
    const itemProfile = text(item?.calendarProfileId).toLowerCase();
    return itemProfile === targetProfile
      || (targetProfile === 'ordinary' && !itemProfile)
      || (!targetProfile && (!itemProfile || itemProfile === 'ordinary'));
  })]));
  return { byDay, warnings: selected.warnings, state: selected.state };
}

function supplementaryAuditForServices(component, representativeId) {
  const byDay = Object.fromEntries(DAY_ORDER.map(day => [day, []]));
  for (const service of component ?? []) for (const day of DAY_ORDER) {
    for (const entry of service?.supplementaryDepartureEvidenceByDay?.[day] ?? []) {
      if (text(entry?.stopPointId) && text(entry.stopPointId) !== representativeId) continue;
      byDay[day].push(entry);
    }
  }
  return Object.freeze(byDay);
}

function profileEligibleServices(component, representativeId, profileId) {
  return component.filter(service => serviceAtRepresentative(service, representativeId)
    && serviceDepartureEntries(service, representativeId).some(entry => {
      const profiles = calendarProfileIdsForEntry(entry);
      return profiles.includes(profileId) || ((profileId === 'ordinary' || profileId === null) && profiles.length === 0);
    }));
}

function profileFrequencyAuthorityServices(component, representativeId, profileId) {
  const candidates = profileEligibleServices(component, representativeId, profileId);
  const authorityByServicePattern = new Map();
  const servicePatternKey = service => [profileId, service?.routeNumber, service?.direction, service?.origin, service?.destination]
    .map(normal).join('|');
  for (const service of candidates) {
    const key = servicePatternKey(service);
    authorityByServicePattern.set(key, Math.max(authorityByServicePattern.get(key) ?? 0, plannerEvidenceSourceRank(service)));
  }
  return candidates.filter(service => {
    const highestAuthority = authorityByServicePattern.get(servicePatternKey(service)) ?? 0;
    return highestAuthority === 0 || plannerEvidenceSourceRank(service) === highestAuthority;
  });
}

function calculateProfileResult(component, representativeId, profileId, partition, circularTerminal = false) {
  const eligible = profileEligibleServices(component, representativeId, profileId);
  const frequencyEligible = profileFrequencyAuthorityServices(component, representativeId, profileId);
  const evidence = profileFrequencyEvidence(frequencyEligible.length ? frequencyEligible : component, representativeId, profileId);
  const operatingEvidence = profileOperatingPeriodEvidence(eligible.length ? eligible : component, representativeId, profileId);
  const calculationEvidence = frequencyEligible.length <= 1 || frequencyEligible.every(service => (service.frequencyEvidence ?? [])
    .some(item => (!item.stopPointId || text(item.stopPointId) === representativeId) && calendarProfileFromEntry(service, item) === profileId)) ? evidence : [];
  const frequencyByDay = Object.freeze(Object.fromEntries(DAY_ORDER.map(day => [day, calculateTypicalServiceFrequency(partition.schedules[day], { day, frequencyEvidence: calculationEvidence })])));
  const operatingPopulation = selectAuthoritativeDepartureEvidence(Object.fromEntries(DAY_ORDER.map(day => [
    day,
    partition.entries.filter(entry => entry.day === day)
  ])));
  const supplementaryDepartureEvidenceByDay = supplementaryAuditForServices(component, representativeId);
  const supplementaryDepartureAuditWarnings = Object.freeze(unique(component.flatMap(service => service?.supplementaryDepartureAuditWarnings ?? [])));
  const combinedPeriods = combineOperatingPeriodEvidence(operatingPopulation.schedules, operatingEvidence.byDay);
  const plannerPeriods = circularTerminal
    ? Object.fromEntries(DAY_ORDER.map(day => {
      const usefulDepartures = partition.entries.filter(entry => entry.day === day).map(entry => entry.minute).filter(Number.isFinite);
      if (!usefulDepartures.length) return [day, null];
      const firstMinute = Math.min(...usefulDepartures), lastMinute = Math.max(...usefulDepartures);
      const clock = minute => `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
      return [day, Object.freeze({ firstMinute, lastMinute, first: clock(firstMinute), last: clock(lastMinute), overnight: lastMinute >= 1440, departureCount: usefulDepartures.length, exactDepartureCount: usefulDepartures.length, exactDepartureMinute: usefulDepartures.length === 1 ? firstMinute : null, singleExactDeparture: usefulDepartures.length === 1, evidenceFirstMinute: firstMinute, evidenceLastMinute: lastMinute })];
    }))
    : combinedPeriods.periods;
  // A resolved TfL authority difference is already retained as structured
  // audit evidence. Its supplementary span warning must not be promoted to a
  // planner conflict; only unresolved operating-period evidence or a genuine
  // combined-period conflict requires intervention.
  const periodWarnings = [...operatingEvidence.warnings, ...combinedPeriods.warnings];
  return Object.freeze({
    entries: Object.freeze(partition.entries),
    schedules: Object.freeze(partition.schedules),
    periods: plannerPeriods,
    frequencyByDay,
    frequencyLines: Object.freeze(formatTypicalFrequency(frequencyByDay)),
    operatingLines: Object.freeze(formatOperatingPeriod(plannerPeriods)),
    frequencyEvidence: Object.freeze(evidence),
    operatingPeriodEvidence: Object.freeze(Object.values(operatingEvidence.byDay).flat()),
    operatingPeriodEvidenceState: periodWarnings.length ? 'conflict' : operatingEvidence.state,
    operatingPeriodReviewWarnings: Object.freeze(periodWarnings),
    operatingPeriodReviewRequired: periodWarnings.length > 0,
    operatingPeriodAuthority: Object.freeze({
      provider: operatingPopulation.authoritativeProvider || operatingPopulation.provider,
      supplementaryProviders: Object.freeze(unique(DAY_ORDER.flatMap(day => supplementaryDepartureEvidenceByDay[day].map(entry => entry?.provider)))),
      supplementaryDepartureEvidenceRetained: supplementaryDepartureEvidenceByDay,
      auditWarnings: supplementaryDepartureAuditWarnings,
      warnings: Object.freeze(operatingPopulation.warnings)
    })
  });
}

function composeRepresentativeSchoolTermWeek(termTimeResults = [], ordinaryResult = null) {
  const weekdayResults = termTimeResults.filter(Boolean);
  const entriesByDay = Object.fromEntries(DAY_ORDER.map(day => {
    const sources = (day === 'saturday' || day === 'sunday')
      ? (ordinaryResult ? [ordinaryResult] : [])
      : weekdayResults;
    return [day, deduplicateDepartureEntries(sources.flatMap(result => (result.entries ?? []).filter(entry => entry.day === day)))];
  }));
  const schedules = Object.fromEntries(DAY_ORDER.map(day => [day, entriesByDay[day].map(entry => entry.minute).sort((first, second) => first - second)]));
  const frequencyEvidence = DAY_ORDER.flatMap(day => {
    const sources = (day === 'saturday' || day === 'sunday')
      ? (ordinaryResult ? [ordinaryResult] : [])
      : weekdayResults;
    return sources.flatMap(result => (result.frequencyEvidence ?? []).filter(item => item?.day === day));
  });
  const operatingPeriodEvidence = DAY_ORDER.flatMap(day => {
    const sources = (day === 'saturday' || day === 'sunday')
      ? (ordinaryResult ? [ordinaryResult] : [])
      : weekdayResults;
    return sources.flatMap(result => (result.operatingPeriodEvidence ?? []).filter(item => item?.day === day));
  });
  const frequencyByDay = Object.freeze(Object.fromEntries(DAY_ORDER.map(day => [
    day,
    calculateTypicalServiceFrequency(schedules[day], { day, frequencyEvidence: frequencyEvidence.filter(item => item?.day === day) })
  ])));
  const combinedPeriods = combineOperatingPeriodEvidence(schedules, Object.fromEntries(DAY_ORDER.map(day => [
    day,
    operatingPeriodEvidence.filter(item => item?.day === day)
  ])));
  const reviewWarnings = unique([
    ...weekdayResults.flatMap(result => result.operatingPeriodReviewWarnings ?? []),
    ...(ordinaryResult?.operatingPeriodReviewWarnings ?? []),
    ...combinedPeriods.warnings
  ]);
  const entries = DAY_ORDER.flatMap(day => entriesByDay[day]);
  return Object.freeze({
    entries: Object.freeze(entries),
    schedules: Object.freeze(schedules),
    periods: Object.freeze(combinedPeriods.periods),
    frequencyByDay,
    frequencyLines: Object.freeze(formatTypicalFrequency(frequencyByDay)),
    operatingLines: Object.freeze(formatOperatingPeriod(combinedPeriods.periods)),
    frequencyEvidence: Object.freeze(frequencyEvidence),
    operatingPeriodEvidence: Object.freeze(operatingPeriodEvidence),
    operatingPeriodEvidenceState: reviewWarnings.length ? 'conflict' : 'resolved',
    operatingPeriodReviewWarnings: Object.freeze(reviewWarnings),
    operatingPeriodReviewRequired: reviewWarnings.length > 0
  });
}

function calendarQualifiedLines(lines, profileId, additional = false) {
  const label = calendarProfileDisplayLabel(profileId) + (additional ? ' (additional)' : '');
  return lines.map(line => /:\s*No scheduled service$/i.test(text(line)) ? line : `${label}: ${line}`);
}

function hasCalendarTaxonomyNote(note) {
  return /^(?:School-day journeys only\.|School days only\.|Non-school days only\.|Term-time service\.|Timetable varies between school and non-school days\.)$/i.test(text(note));
}

function principalJourneyKeys(service, representativeId) {
  return new Set(serviceDepartureEntries(service, representativeId).map(entry => physicalDepartureKey(entry) || semanticDepartureKey(entry)));
}

function principalSupport(service, component, representativeId) {
  const destination = normal(plannerDestination(service));
  const destinationServices = component.filter(candidate => normal(plannerDestination(candidate)) === destination);
  const destinationJourneys = new Set(destinationServices.flatMap(candidate => [...principalJourneyKeys(candidate, representativeId)]));
  const journeys = principalJourneyKeys(service, representativeId);
  return {
    destinationJourneys: destinationJourneys.size,
    destinationRecords: destinationServices.length,
    journeys: journeys.size,
    activity: Number(service.recordActivity) || 0
  };
}

function circularAuthorityRank(service) {
  const rank = value => {
    const provider = text(value).toLowerCase();
    if (/\btfl\b|transport for london/.test(provider)) return 3;
    if (/\bbods\b|bus open data/.test(provider)) return 2;
    if (/\btnds\b|traveline national dataset/.test(provider)) return 1;
    return 0;
  };
  const declaredPrimary = rank(service?.source?.primaryAuthority || service?.primaryAuthority);
  if (declaredPrimary) return declaredPrimary;
  const source = rank(service?.source?.provider || service?.provider || service?.timetableSource);
  if (source) return source;
  const provenance = rank(service?.source?.provenance || service?.sourceProvenance);
  return provenance || sourceAuthorityRank(service);
}

function circularPrincipal(component, main, representativeId) {
  const winningRank = Math.max(0, ...component.map(circularAuthorityRank));
  if (!winningRank) return main;
  const authoritative = component.filter(service => circularAuthorityRank(service) === winningRank);
  return [...authoritative].sort((first, second) => compareMain(first, second, representativeId, authoritative))[0] || main;
}

function compareMain(first, second, representativeId, component = [first, second]) {
  if (recurringContainedShortWorking(first, second)) return 1;
  if (recurringContainedShortWorking(second, first)) return -1;
  const firstSupport = principalSupport(first, component, representativeId);
  const secondSupport = principalSupport(second, component, representativeId);
  const profiles = new Set(component.map(calendarProfileFromService));
  const restrictedVariant = ([...profiles].some(profile => ['school-day', 'term-time'].includes(profile))
    && [...profiles].some(profile => ['ordinary', 'non-school-day', 'holiday', ''].includes(profile)))
    || schoolRestrictedLocalVariants(component).length > 0
    || hasSchoolEndpointWithRegularWeekendService(component);
  const destinationEvidenceComparison = restrictedVariant
    ? [
      Number(serviceRunsOnDay(second, 'saturday') || serviceRunsOnDay(second, 'sunday'))
        - Number(serviceRunsOnDay(first, 'saturday') || serviceRunsOnDay(first, 'sunday')),
      secondSupport.destinationJourneys - firstSupport.destinationJourneys,
      secondSupport.destinationRecords - firstSupport.destinationRecords,
      secondSupport.journeys - firstSupport.journeys,
      secondSupport.activity - firstSupport.activity,
      assessedEndpointSupport(second) - assessedEndpointSupport(first)
    ]
    : [
      assessedEndpointSupport(second) - assessedEndpointSupport(first),
      secondSupport.destinationJourneys - firstSupport.destinationJourneys,
      secondSupport.destinationRecords - firstSupport.destinationRecords,
      secondSupport.journeys - firstSupport.journeys,
      secondSupport.activity - firstSupport.activity
    ];
  const resolvedDestinationComparison = Number(resolvedPlannerDestination(second)) - Number(resolvedPlannerDestination(first));
  const supportComparison = destinationEvidenceComparison.find(value => value !== 0) || 0;
  return (restrictedVariant ? supportComparison || resolvedDestinationComparison : resolvedDestinationComparison || supportComparison)
    || sourceAuthorityRank(second) - sourceAuthorityRank(first)
    || (second.routePatternExtent ?? explicitPattern(second).length) - (first.routePatternExtent ?? explicitPattern(first).length)
    || (second.principalLocations?.length ?? 0) - (first.principalLocations?.length ?? 0)
    || (text(first.origin) + '|' + text(first.destination) + '|' + text(first.id)).localeCompare(text(second.origin) + '|' + text(second.destination) + '|' + text(second.id));
}

function dominantContainedPresentationPattern(component, principal, representativeId) {
  const principalJourneys = principalJourneyKeys(principal, representativeId).size;
  const candidates = component.filter(service => service !== principal
    && !/^(?:(?:the )?(?:bus )?station|(?:the )?(?:town|city) cent(?:re|er)|bus stop|destination not (?:supplied|resolved))$/i.test(text(service.destination))
    && recurringContainedShortWorking(service, principal)
    && principalJourneyKeys(service, representativeId).size >= Math.max(8, principalJourneys * 2));
  return candidates.sort((first, second) => principalJourneyKeys(second, representativeId).size - principalJourneyKeys(first, representativeId).size
    || text(first.destination).localeCompare(text(second.destination)))[0] ?? principal;
}

function frequencyEvidence(component, representativeId) {
  return component.filter(service => serviceAtRepresentative(service, representativeId))
    .flatMap(service => (service.frequencyEvidence ?? []).filter(item => !item.stopPointId || text(item.stopPointId) === representativeId));
}

function plannerDirection(service) {
  const value = text(service?.stopDirection || service?.direction);
  if (!value || /^(?:gtfs|headsign):/i.test(value)) return '';
  return value;
}

function displayEndpointText(value) {
  return text(value).replace(/\s+arrival\s*$/i, '').trim();
}

function directionPatternText(service) {
  const sourceDestination = text(service?.destination);
  const destination = displayEndpointText(sourceDestination);
  const sourceDirection = plannerDirection(service);
  const direction = displayEndpointText(sourceDirection);
  const directionTarget = direction.replace(/^towards\s+/i, '').trim();
  if (service?.circular) {
    const names = orderedPatternNames(service);
    const target = destination && !sourceDirectionMarker(destination) && !/^(?:destination not supplied|destination not resolved)$/i.test(destination)
      ? destination
      : names[0] || '';
    const anchor = unique([...names, ...(service?.principalLocations ?? [])]).find(name => normal(name) !== normal(target) && normal(name) !== normal(service?.origin));
    let value = target && anchor ? `Circular — ${target} via ${anchor}` : '';
    if (!value && names.length > 1 && normal(names[0]) === normal(names.at(-1))) value = `Circular — starts/ends at ${names[0]}`;
    if (!value) value = 'Circular service';
    return direction ? `${value} (${direction})` : value;
  }
  const locality = text(service?.destinationLocality || service?.destinationLocalityName || service?.destinationQualifier);
  const destinationIsUsable = destination && !/^(?:destination not supplied|destination not resolved)$/i.test(destination);
  const directionAddsEndpointIdentity = destinationIsUsable
    && directionTarget
    && !sourceDirectionMarker(directionTarget)
    && !/[,;]|\bvia\b/i.test(directionTarget)
    && normal(directionTarget) !== normal(destination)
    && normal(directionTarget).endsWith(normal(destination));
  const target = directionAddsEndpointIdentity ? directionTarget : destinationIsUsable
    ? destination
    : direction && !sourceDirectionMarker(direction) ? direction : '';
  if (!target || sourceDirectionMarker(target)) return 'Destination not resolved';
  return locality && normal(locality) !== normal(target) ? `Towards ${target} (${locality})` : `Towards ${target}`;
}

function servedAtText(representative) {
  const stop = representative.stop;
  const name = text(stop?.name) || representative.name || 'Representative stop not supplied';
  const indicator = text(stop?.indicator);
  const distance = stop?.walking?.status === 'routed' ? Number(stop.walking.distanceMetres) : Number(stop?.distanceMetres);
  const suffix = Number.isFinite(distance) ? ' · ' + formatPlannerDistance(distance) : '';
  return name + (indicator ? ' — ' + indicator : '') + suffix;
}

function materialServiceNote(note) {
  const value = text(note);
  if (!value) return null;
  if (value.toLowerCase() === SCHOOL_HOLIDAY_VARIATION_NOTE.toLowerCase()) return SCHOOL_HOLIDAY_VARIATION_NOTE;
  if (/operating days could not be fully confirmed|calendar applicability is not confirmed|unresolved calendar/i.test(value)) return 'Operating days could not be fully confirmed; check the timetable before use.';
  if (/school[- ]?days?.*non[- ]school|non[- ]school.*school[- ]?days?/i.test(value)) return 'Timetable varies between school and non-school days.';
  if (/non[- ]school|school holidays?/i.test(value)) return 'Non-school days only.';
  if (/school[- ]?days?(?:[- ]only)?|schooldays?/i.test(value)) return 'School-day journeys only.';
  if (/term[- ]time|term[- ]only/i.test(value)) return 'Term-time service.';
  // A source circular assertion is BUS-CIRC evidence only.  It must not leak
  // into planner prose unless the ordered-pattern decision proves a loop.
  if (/circular service/i.test(value)) return null;
  if (/^Includes scheduled short workings or route variants/i.test(value)) return null;
  if (/^\d+ scheduled variants are retained/i.test(value)) return null;
  if (/^(?:Schedule integrity note:|TfL supplied|ATLAS retained|source (?:evidence|processing)|representative stop.*(?:evidence|frequency)|(?:frequency|operating[- ]period).*evidence|timetable evidence.*(?:derived|retained)|full tfl route origin|the timetable did not supply|tfl route metadata|the scheduled evidence is retained|limited service:\s*no more than three scheduled journeys)/i.test(value)) return null;
  return value;
}

function materialServiceNotesForService(service) {
  const raw = text(service?.serviceNote);
  const route = text(service?.routeNumber);
  const routeMentioned = route && new RegExp(`\\b${route.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\b`, 'i').test(raw);
  if (routeMentioned && /non[- ]school/i.test(raw)) return [`Route ${route} operates on non-school days only.`];
  if (route && /(?:school[- ]?days?|schooldays?)/i.test(raw) && new RegExp(`\\b${route.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\b`, 'i').test(raw)) {
    return ['School-day journeys only.'];
  }
  if (route && /term[- ]time|term[- ]only/i.test(raw) && new RegExp(`\\b${route.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\b`, 'i').test(raw)) {
    return [`Route ${route} operates in term time only.`];
  }
  return raw.split(/(?<=[.!?])\s+(?=[A-Z])/u).map(materialServiceNote).filter(Boolean);
}

function noteAppliesToCanonicalPopulation(note, schedules, service = {}) {
  const representedDays = DAY_ORDER.filter(day => (schedules[day] ?? []).length);
  if (/limited service|no more than three scheduled journeys/i.test(note)) return representedDays.length > 0 && representedDays.every(day => (schedules[day] ?? []).length <= 3);
  if (/weekday-only service/i.test(note)) return representedDays.length > 0 && !representedDays.some(day => day === 'saturday' || day === 'sunday');
  if (/^(?:School days only|School-day journeys only)\.$/i.test(note) && text(service?.calendarProfileId).toLowerCase() === 'school-day') return true;
  if (!/non[- ]school/i.test(note) && /school\s*days?/i.test(note) && representedDays.some(day => day === 'saturday' || day === 'sunday')) return false;
  return true;
}

function materialServiceNotesForComponent(component, fallbackSchedules = {}, groupingDecision = null) {
  const variantIds = new Set([
    ...(groupingDecision?.shortWorkingRecordIds ?? []),
    ...(groupingDecision?.branchVariantRecordIds ?? []),
    ...(groupingDecision?.calendarVariantRecordIds ?? [])
  ]);
  const recordIdsFor = service => unique([serviceIdForPlanner(service), ...(service?.sourceRecordIds ?? [])]).filter(Boolean);
  const isVariant = service => recordIdsFor(service).some(id => variantIds.has(id));
  const hasUnrestrictedPrincipal = component.some(service => {
    if (isVariant(service)) return false;
    return !['school-day', 'non-school-day', 'holiday'].includes(calendarProfileFromService(service));
  });
  return unique(component.flatMap(service => materialServiceNotesForService(service)
    .filter(note => !(hasUnrestrictedPrincipal
      && isVariant(service)
      && /^(?:School-day journeys only\.|Non-school days only\.|Term-time service\.|Route .* operates in term time only\.|Holidays only\.|Operating days could not be fully confirmed; check the timetable before use\.)$/i.test(note)))
    .filter(note => noteAppliesToCanonicalPopulation(note,
      hasCalendarMetadata(service) ? (service?.departuresByDay ?? service?.stopSchedules ?? {}) : fallbackSchedules, service))));
}

function preparedEndpointDisplay(service, side = 'destination') {
  const evidence = service?.endpointEvidence?.[side];
  const first = evidence && typeof evidence === 'object' ? Object.values(evidence)[0] : null;
  const name = text(first?.naptanCommonName || first?.stopAreas?.[0]?.name);
  const locality = text(first?.nptgLocalityName);
  if (name && locality && /^(?:bus|coach) station$/i.test(name)) return `${locality} ${name}`;
  return name;
}

function plannerDestination(service) {
  const destination = text(service?.destinationEndpointDecision?.chosenDisplayName
    || service?.destinationEndpointDecision?.chosen
    || preparedEndpointDisplay(service, 'destination')
    || service?.destination);
  return destination && !/^(?:destination not supplied|destination not resolved)$/i.test(destination) && !sourceDirectionMarker(destination)
    ? destination
    : '';
}

function destinationLocalityCandidates(service) {
  const endpoint = Array.isArray(service?.routePatternStops) ? service.routePatternStops.at(-1) : null;
  return unique([
    service?.destinationLocality,
    service?.destinationLocalityName,
    service?.destinationQualifier,
    service?.destinationLocalityEvidence?.name,
    service?.destinationLocalityEvidence?.locality,
    endpoint?.locality,
    endpoint?.localityName,
    endpoint?.nptgLocalityName,
    endpoint?.nptgLocality?.name
  ]).filter(candidate => !/^(?:unknown|not supplied|not resolved|unspecified|various)$/i.test(candidate));
}

function plannerDestinationDecision(service) {
  const resolved = service?.destinationEndpointDecision;
  if (resolved?.chosenDisplayName || resolved?.chosen) return resolved;
  const raw = plannerDestination(service);
  const locality = destinationLocalityCandidates(service).find(candidate => normal(candidate) !== normal(raw));
  if (raw && locality && /\b(?:bus|coach)?\s*(?:station|stand|bay|platform|stop|interchange)\b/i.test(raw)) {
    // Compatibility for direct, pre-BUS-DEST domain callers. Production
    // assessment records carry destinationEndpointDecision from the exact-ID
    // resolver above and therefore never use locality-only evidence.
    return Object.freeze({ raw, rawEndpointText: raw, chosen: locality, chosenDisplayName: locality, simplified: true, decisionType: 'legacy-locality-fallback', reason: 'Destination stand or stop wording was simplified using supplied locality evidence.', evidence: locality });
  }
  return Object.freeze({ raw, rawEndpointText: raw, chosen: raw, chosenDisplayName: raw, simplified: false, decisionType: raw ? 'source-retained' : 'unresolved', reason: raw ? 'The supplied destination wording was retained.' : 'No resolved destination was supplied.', evidence: locality || null });
}

function plannerOrigin(service) {
  const origin = text(service?.originEndpointDecision?.chosenDisplayName
    || service?.originEndpointDecision?.chosen
    || service?.origin);
  return origin && !/^(?:origin not supplied|origin not resolved)$/i.test(origin) && !sourceDirectionMarker(origin)
    ? origin
    : '';
}

function serviceEndpointDecision(service, side) {
  if (side === 'destination') return plannerDestinationDecision(service);
  const resolved = service?.originEndpointDecision;
  if (resolved?.chosenDisplayName || resolved?.chosen) return resolved;
  const raw = text(service?.origin);
  return Object.freeze({
    raw,
    rawEndpointText: raw,
    chosen: raw,
    chosenDisplayName: raw,
    decisionType: raw ? 'source-retained' : 'unresolved',
    reason: raw ? 'The supplied origin wording was retained.' : 'No resolved origin was supplied.',
    unresolved: !raw,
    conflict: false
  });
}

function endpointDecisionQuality(decision = {}) {
  const label = text(decision?.chosenDisplayName || decision?.chosen);
  const contextual = decision?.decisionType === 'street-landmark-qualified'
    || (text(decision?.nptgLocalityName) && /\([^)]*\)/u.test(label));
  const exact = Boolean(decision?.exactEvidence || /exact endpoint|prepared-exact-endpoint|runtime-exact-endpoint/i.test(text(decision?.evidenceSource)));
  return [
    Number(!decision?.unresolved && exact),
    Number(contextual),
    Number(Boolean(text(decision?.nptgLocalityName))),
    Number(Boolean(text(decision?.stopArea?.name))),
    Number(Boolean(label))
  ];
}

function compareEndpointDecisionQuality(left, right) {
  const leftScore = endpointDecisionQuality(left), rightScore = endpointDecisionQuality(right);
  for (let index = 0; index < leftScore.length; index += 1) {
    if (leftScore[index] !== rightScore[index]) return rightScore[index] - leftScore[index];
  }
  return text(left?.chosenDisplayName || left?.chosen).localeCompare(text(right?.chosenDisplayName || right?.chosen));
}

function serviceEndpointStopPointIds(service, side) {
  const decision = service?.[`${side}EndpointDecision`] || {};
  return unique([
    service?.[`${side}StopPointId`],
    ...(service?.[`${side}StopPointIds`] ?? []),
    decision.primaryEndpointStopPointId,
    decision.endpointStopPointId,
    ...(decision.endpointStopPointIds ?? [])
  ]);
}

function preferredServiceEndpointDecision(services, side, principal) {
  const principalDecision = serviceEndpointDecision(principal, side);
  const principalExact = hasResolvedExactEndpointEvidence(principal, side);
  const identity = principalExact ? endpointIdentity(principal, side) : '';
  const principalPrimaryId = text(principal?.[`${side}StopPointId`]
    || principalDecision?.primaryEndpointStopPointId
    || principalDecision?.endpointStopPointId);
  const aliases = (services ?? [])
    .filter(service => hasResolvedExactEndpointEvidence(service, side))
    .filter(service => principalExact
      ? Boolean(identity && !identity.startsWith('source:') && endpointIdentity(service, side) === identity)
      : Boolean(principalPrimaryId && serviceEndpointStopPointIds(service, side).includes(principalPrimaryId)))
    .map(service => serviceEndpointDecision(service, side))
    .filter(decision => text(decision?.chosenDisplayName || decision?.chosen));
  return aliases.sort(compareEndpointDecisionQuality)[0] || principalDecision;
}

function destinationNames(values) {
  const names = unique(values).filter(Boolean);
  const normalised = names.map(name => ({ name, key: normal(name), words: normal(name).split(' ').filter(Boolean) }));
  return normalised
    .filter(candidate => !normalised.some(other => other !== candidate && other.words.length > candidate.words.length && other.key.includes(candidate.key)))
    .map(candidate => candidate.name)
    .slice(0, 4);
}

function alternateDestinations(component, main) {
  const mainDestination = normal(plannerDestination(main));
  return destinationNames(component.map(plannerDestination).filter(value => normal(value) !== mainDestination));
}

function preparedEndpointLocalities(service, side = 'origin') {
  const evidence = service?.endpointEvidence?.[side];
  if (!evidence || typeof evidence !== 'object') return [];
  return unique(Object.values(evidence).map(entry => entry?.nptgLocalityName).filter(Boolean));
}

function originVariantNames(sourceServices, group) {
  const headlineOrigins = new Set(group.map(({ row }) => normal(row.origin)).filter(Boolean));
  return unique(sourceServices.flatMap(service => preparedEndpointLocalities(service, 'origin')))
    .filter(name => !headlineOrigins.has(normal(name)));
}

function variantCalendarQualification(service) {
  const raw = text(service?.serviceNote);
  const profile = calendarProfileFromService(service);
  if (profile === 'non-school-day' || /non[- ]school/i.test(raw)) return 'non-school days only';
  if (profile === 'school-day' || /\bschool[- ]?days?\b|\bschooldays?\b/i.test(raw)) return 'School-day journeys only';
  if (profile === 'term-time' || /term[- ]time|term[- ]only/i.test(raw)) return 'term time only';
  if (profile === 'holiday' || /holiday/i.test(raw)) return 'holidays only';
  if (schoolEndpoint(service)
    && ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'].some(day => serviceRunsOnDay(service, day))
    && !serviceRunsOnDay(service, 'saturday') && !serviceRunsOnDay(service, 'sunday')) return 'weekdays only';
  return '';
}

function variantNote(component, main, groupingDecision) {
  const endpoints = unique(component.map(service => text(service.origin) + ' → ' + text(service.destination)));
  const patterns = unique(component.map(service => explicitPattern(service).map(text).join('>')).filter(Boolean));
  const journeyIdentitySets = component.map(service => new Set(DAY_ORDER.flatMap(day => (service.departureEvidenceByDay?.[day] ?? []).map(item => departureIdentity(item)).filter(Boolean))));
  const sharedJourneyIdentity = journeyIdentitySets.length > 1 && journeyIdentitySets.every(set => set.size)
    && journeyIdentitySets.every(set => set.size === journeyIdentitySets[0].size)
    && [...journeyIdentitySets[0]].every(identity => journeyIdentitySets.every(set => set.has(identity)));
  const hasVariant = component.length > 1 && ((endpoints.length > 1 && !sharedJourneyIdentity)
    || patterns.length > 1
    || component.some(service => Number(service.patternVariantCount) > 1));
  if (!hasVariant) return null;
  const principalDestinationValue = normal(plannerDestination(main));
  const principalOriginEndpoint = endpointPair(main).origin;
  const duplicateIds = new Set(groupingDecision?.deduplicatedSourceRecordIds ?? []);
  const shortIds = new Set(groupingDecision?.shortWorkingRecordIds ?? []);
  const branchIds = new Set(groupingDecision?.branchVariantRecordIds ?? []);
  const calendarIds = new Set(groupingDecision?.calendarVariantRecordIds ?? []);
  const candidates = component
    .filter(service => service !== main)
    .filter(service => !plannerRecordIds(service).some(id => duplicateIds.has(id)))
    .map(service => {
      const ids = plannerRecordIds(service);
      const destination = plannerDestination(service);
      const kind = ids.some(id => shortIds.has(id)) ? 'short working' : ids.some(id => branchIds.has(id)) ? 'route variant' : ids.some(id => calendarIds.has(id)) ? 'calendar variant' : 'variant';
      const qualification = hasSchoolAndNonSchoolProfiles(component) ? '' : variantCalendarQualification(service);
      const origin = plannerOrigin(service);
      const originDiffers = origin && normal(origin) !== normal(plannerOrigin(main));
      const returnsToAssessedOrigin = endpointPair(service).destination && principalOriginEndpoint
        && endpointPair(service).destination === principalOriginEndpoint
        && originDiffers;
      const endpointRole = kind === 'short working' && originDiffers && normal(destination) === principalDestinationValue ? 'origin' : 'destination';
      return { route: text(service.routeNumber) || 'Route not supplied', destination: endpointRole === 'origin' ? origin : destination, endpointRole, kind, qualification, returnsToAssessedOrigin };
    })
    .filter(item => !item.returnsToAssessedOrigin && item.destination && (item.endpointRole === 'origin' || normal(item.destination) !== principalDestinationValue || item.qualification));
  const grouped = new Map();
  for (const item of candidates) {
    const key = `${item.kind}|${item.endpointRole}|${normal(item.destination)}|${normal(item.qualification)}`;
    const current = grouped.get(key) ?? { ...item, routes: [] };
    if (!current.routes.includes(item.route)) current.routes.push(item.route);
    grouped.set(key, current);
  }
  const notes = [...grouped.values()].map(item => {
    const route = item.routes.length > 1 ? item.routes.join(' / ') : item.routes[0];
    const prefix = item.kind === 'short working' ? 'Additional short workings' : item.kind === 'route variant' ? 'Additional route variants' : 'Additional variants';
    const preposition = item.endpointRole === 'origin' ? 'from' : 'towards';
    return `${route} – ${prefix} ${preposition} ${item.destination}${item.qualification ? ` (${item.qualification})` : ''}.`;
  });
  const unresolvedStructuralVariant = component.some(service => {
    const ids = plannerRecordIds(service);
    return ids.some(id => shortIds.has(id) || branchIds.has(id)) && !plannerDestination(service);
  });
  if (unresolvedStructuralVariant) return null;
  return notes.length ? notes.join(' ') : 'Additional short workings and timetable variants operate.';
}

function hasSchoolAndNonSchoolProfiles(services = []) {
  const profiles = new Set(services.map(calendarProfileFromService));
  return profiles.has('school-day') && profiles.has('non-school-day');
}

function serviceIdForPlanner(service) {
  return text(service?.id || service?.sourceRecordId);
}

function plannerRecordIds(service) {
  const sourceIds = unique(service?.sourceRecordIds ?? []);
  return sourceIds.length ? sourceIds : [serviceIdForPlanner(service)].filter(Boolean);
}

export function resolvedPlannerDestination(service) {
  const destination = plannerDestination(service);
  const direction = plannerDirection(service);
  return Boolean(destination && !/^(?:destination not supplied|destination not resolved)$/i.test(destination) && !sourceDirectionMarker(destination))
    || Boolean(direction && !sourceDirectionMarker(direction));
}

export function plannerSourceWarning(service) {
  const route = text(service?.routeNumber) || 'Unknown route';
  const warnings = [];
  if (!resolvedPlannerDestination(service)) warnings.push(`Route ${route} — one timetable pattern could not be assigned a complete route identity. It is retained as a concise review item and under Detailed Evidence.`);
  return warnings;
}

function principalText(main) {
  const locations = unique(main?.principalLocations ?? []);
  if (locations.length) return locations.join(', ');
  if (main?.principalLocationState === 'unresolved') return professionalPrincipalLocationsFallback(main);
  const destination = text(main?.destinationEndpointDecision?.chosenDisplayName || main?.destinationEndpointDecision?.chosen || main?.destination);
  return destination && !/^(?:destination not supplied|destination not resolved)$/i.test(destination)
    ? destination
    : professionalPrincipalLocationsFallback(main);
}

function plannerPrincipalLocations(main, basisStopId, component = [main]) {
  const candidates = [main, ...(component ?? []).filter(service => service !== main)]
    .filter(service => (service?.plannerLocalityPatternStops?.length ?? 0) >= 3)
    .sort((left, right) => Number(right === main) - Number(left === main)
      || (right.plannerLocalityPatternStops.length - left.plannerLocalityPatternStops.length));
  const candidate = candidates[0] ?? main;
  const fallback = unique(candidate?.principalLocations ?? main?.principalLocations ?? []);
  const calls = candidate?.plannerLocalityPatternStops ?? [];
  const patternIds = explicitPattern(candidate);
  if (calls.length < 3) return fallback;
  let ordered = calls;
  if (calls.length === patternIds.length) {
    let start = patternIds.indexOf(String(basisStopId ?? ''));
    if (start < 0) start = 0;
    ordered = [...calls.slice(start + 1), ...((candidate?.circular || patternIds[0] === patternIds.at(-1)) ? calls.slice(0, start) : [])];
  }
  const named = ordered.filter(call => text(call?.locality || call?.localityName || call?.nptgLocalityName || call?.localityQualifier || call?.parentLocality)
    || text(call?.name || call?.commonName));
  const localityOf = call => text(call?.locality || call?.localityName || call?.nptgLocalityName || call?.localityQualifier || call?.parentLocality);
  const localityChain = unique(named.map(localityOf).filter(Boolean));
  if (localityChain.length < 3) {
    const namedIntermediate = named.map(call => text(call?.name || call?.commonName))
      .filter(name => /\bcourt\b/i.test(name));
    const derived = derivePrincipalLocations(ordered);
    const all = unique([...fallback.slice(0, 2), ...namedIntermediate, ...fallback.slice(2), ...derived]);
    return all.slice(0, 9);
  }
  const result = [];
  const add = value => {
    const label = text(value).replace(/\s*[-,]\s*main\s+(?:road|rd)\s*$/i, '').trim();
    if (!label || /^(?:railway|train|bus)?\s*station$/i.test(label)) return;
    if (!result.some(existing => normal(existing) === normal(label))) result.push(label);
  };
  add(localityOf(named[0]) || text(named[0]?.name || named[0]?.commonName));
  const courtNames = unique(named.map(call => text(call?.name || call?.commonName)).filter(name => /\bcourt\b/i.test(name)));
  const includeUniqueCourt = courtNames.length === 1 ? courtNames[0] : null;
  for (const call of named) {
    const name = text(call?.name || call?.commonName);
    if (name && /hospital|airport|university|interchange|shopping centre|town centre|city centre/i.test(name)) add(name);
    if (includeUniqueCourt && normal(name) === normal(includeUniqueCourt)) add(name);
    const locality = localityOf(call);
    if (locality && normal(locality) !== normal(result.at(-1))) add(locality);
  }
  if (result.length <= 9) return result;
  if (includeUniqueCourt && result.includes(includeUniqueCourt)) {
    return unique([...result.slice(0, 6), includeUniqueCourt, ...result.slice(-2)]).slice(0, 9);
  }
  return [...result.slice(0, 6), ...result.slice(-3)];
}

function plannerStopLabel(stop, { basis = false } = {}) {
  const name = text(stop?.name) || stopId(stop) || 'Selected stop';
  const indicator = text(stop?.indicator);
  const distance = stop?.walking?.status === 'routed' ? Number(stop.walking.distanceMetres) : Number(stop?.distanceMetres);
  const suffix = Number.isFinite(distance) ? ` · ${formatPlannerDistance(distance)}` : '';
  const reference = text(stop?.mapReference);
  return `${name}${indicator ? ` — ${indicator}` : ''}${suffix}${reference ? ` [${reference}]` : ''}${basis ? '*' : ''}`;
}

function publicDirectionIdentity(component, main) {
  const pairs = component.map(endpointPair).filter(pair => pair.origin || pair.destination);
  const origins = unique(pairs.map(pair => pair.origin));
  const destinations = unique(pairs.map(pair => pair.destination));
  if (origins.length === 1 && destinations.length > 0) return `from:${origins[0]}`;
  if (destinations.length === 1 && origins.length > 0) return `to:${destinations[0]}`;
  return `marker:${directionKey(main)}`;
}

/**
 * A PlannerServiceGroup is the public-service abstraction between prepared
 * timetable records and presentation rows. It intentionally keeps operator,
 * feed, stop, calendar and pattern evidence as members of one group rather
 * than treating any one source record as the row identity.
 */
function buildPlannerServiceGroup(component, stops, main, representative, publicRouteFamilyKey = null, circularServices = component) {
  const byId = new Map((stops ?? []).map(stop => [stopId(stop), stop]).filter(([id]) => id));
  const ids = candidateStopIds(component);
  const evidenceIds = ids.filter(id => component.some(service => hasTimetableEvidenceAt(service, id)));
  // `stopIds` is the served-stop evidence set; it must not be reduced to the
  // single stop used for headline calculations.  The evidenceIds set is only
  // used to identify a safe timetable basis below.
  const servedIds = ids.filter(id => byId.has(id));
  const orderedStops = servedIds.map(id => byId.get(id)).sort(compareStopRank);
  const basisId = representative.id || evidenceIds[0] || ids[0] || null;
  const servedStopEvidence = orderedStops.map(stop => Object.freeze({
    id: stopId(stop),
    name: text(stop?.name) || null,
    indicator: text(stop?.indicator) || null,
    mapReference: text(stop?.mapReference) || null,
    logicalGroupLabel: text(stop?.logicalGroupLabel) || null,
    distanceMetres: Number.isFinite(Number(stop?.distanceMetres)) ? Number(stop.distanceMetres) : null,
    walkingDistanceMetres: stop?.walking?.status === 'routed' && Number.isFinite(Number(stop.walking.distanceMetres)) ? Number(stop.walking.distanceMetres) : null,
    timetableBasis: stopId(stop) === basisId,
    label: plannerStopLabel(stop, { basis: stopId(stop) === basisId })
  }));
  const rawOperatorNames = unique(component.map(service => service?.operator));
  const sourceRecordIds = unique(component.flatMap(service => service?.sourceRecordIds ?? [service?.id]));
  const endpointEvidence = unique(component.map(service => `${text(service.origin)} → ${text(service.destination)}`)).sort();
  const endpointIdentity = endpointEvidence.map(value => normal(value)).join('~');
  const originDecision = preferredServiceEndpointDecision(component, 'origin', main);
  const destinationDecision = preferredServiceEndpointDecision(component, 'destination', main);
  const baseGroupingDecision = makePublicServiceGroupingDecision({
    services: component,
    principal: main,
    publicRouteFamilyKey,
    ambiguousServices: component.ambiguousServices ?? []
  });
  const visibleSchoolVariantIds = hasSchoolEndpointWithRegularWeekendService(component)
    ? component.filter(schoolEndpoint).map(serviceIdForPlanner)
    : [];
  const groupingDecision = visibleSchoolVariantIds.length
    ? Object.freeze({
      ...baseGroupingDecision,
      shortWorkingRecordIds: Object.freeze(unique([
        ...(baseGroupingDecision.shortWorkingRecordIds ?? []),
        ...visibleSchoolVariantIds
      ]))
    })
    : baseGroupingDecision;
  const variantSourceIds = new Set([
    ...(groupingDecision.shortWorkingRecordIds ?? []),
    ...(groupingDecision.branchVariantRecordIds ?? [])
  ]);
  const operatorNames = operatorDisplayNames(component);
  const operatorEvidenceConflict = operatorEvidenceConflicts(component, operatorNames);
  const circularServiceDecision = resolveCircularServiceDecision(circularServices, { principal: circularPrincipal(circularServices, main, representative.id), component });
  const terminusDecision = makeTerminusDecision({
    services: component,
    principal: main,
    assessedStops: stops,
    circularDecision: circularServiceDecision
  });
  return Object.freeze({
    serviceIdentity: `${routeGroupKey(main)}|${publicDirectionIdentity(component, main)}|${endpointIdentity}`,
    routeNumber: text(main?.routeNumber) || 'Not supplied',
    publicDirection: publicDirectionIdentity(component, main),
    principalDestination: destinationDecision.chosen || null,
    principalOrigin: originDecision.chosen || text(main?.origin) || null,
    originEndpointDecision: originDecision,
    destinationEndpointDecision: destinationDecision,
    operatorNames: Object.freeze(operatorNames),
    operatorEvidenceConflict,
    rawOperatorNames: Object.freeze(rawOperatorNames),
    operatorIdentities: Object.freeze(unique(rawOperatorNames.map(operatorIdentityKey))),
    servedStops: Object.freeze(servedStopEvidence),
    timetableBasis: Object.freeze({
      stopId: basisId,
      name: text(byId.get(basisId)?.name) || text(representative.name) || null,
      label: servedStopEvidence.find(stop => stop.id === basisId)?.label || plannerStopLabel(representative.stop, { basis: true })
    }),
    sourceRecordIds: Object.freeze(sourceRecordIds),
    ambiguousEvidence: Object.freeze([...(component.ambiguousServices ?? [])]),
    services: Object.freeze(component),
    sourceServiceCount: component.length,
    alternateDestinations: Object.freeze(alternateDestinations(component, main)),
    publicServiceGroupingDecision: groupingDecision,
    circularServiceDecision,
    terminusDecision,
    endpointEvidence: Object.freeze(endpointEvidence),
    calendarEvidence: Object.freeze(component.flatMap(service => service.calendarEvidence ?? [])),
    patternEvidence: Object.freeze(component.map(service => Object.freeze({
      id: text(service.id) || null,
      stopIds: Object.freeze([...(service.routePatternStopIds ?? [])]),
      names: Object.freeze(orderedPatternNames(service))
    })))
  });
}

export function buildPlannerServiceGroups(serviceSummaries = [], stops = []) {
  // Route-family presentation is intentionally downstream of public-service
  // grouping. A numbered family retains separate child public services while
  // common patterns reconcile compatible BODS/TNDS copies.
  const grouped = new Map();
  for (const service of serviceSummaries ?? []) {
    const key = `route:${routeGroupKey(service)}`;
    const current = grouped.get(key) ?? [];
    current.push(service);
    grouped.set(key, current);
  }
  return [...grouped.entries()].flatMap(([publicRouteFamilyKey, services]) => connectedServiceComponents(services).map(component => {
    const representative = selectRepresentativeStop(component, stops);
    const main = [...component].sort((first, second) => compareMain(first, second, representative.id, component))[0];
    return Object.freeze({ ...buildPlannerServiceGroup(component, stops, main, representative, publicRouteFamilyKey, services), publicRouteFamilyKey });
  }));
}

function profileLines(lines, profileLabel) {
  if (!profileLabel) return lines;
  const label = calendarProfileDisplayLabel(profileLabel);
  return lines.map(line => /:\s*No scheduled service$/i.test(text(line)) ? line : line.replace(/^([^:]+):\s*/, `$1 (${label}): `));
}

function buildPlannerRow(component, stops, componentIndex, routeFamilyServices = component, publicRouteFamilyKey = null, serviceGroupOverride = null) {
  const representative = selectRepresentativeStop(component, stops);
  const main = [...component].sort((first, second) => compareMain(first, second, representative.id, component))[0];
  const presentationPattern = dominantContainedPresentationPattern(component, main, representative.id);
  const plannerServiceGroup = serviceGroupOverride || buildPlannerServiceGroup(component, stops, main, representative, publicRouteFamilyKey);
  const destinationDecision = plannerServiceGroup.destinationEndpointDecision || serviceEndpointDecision(main, 'destination');
  const presentationDestinationDecision = presentationPattern === main
    ? destinationDecision
    : serviceEndpointDecision(presentationPattern, 'destination');
  const originDecision = plannerServiceGroup.originEndpointDecision || serviceEndpointDecision(main, 'origin');
  const circularServiceDecision = plannerServiceGroup.circularServiceDecision
    || resolveCircularServiceDecision(component, { principal: main, component });
  const rowCircular = circularClassificationIsProven(circularServiceDecision);
  const authoritativeEquivalentPatterns = higherAuthorityEquivalentPatterns(component, routeFamilyServices, representative.id);
  const shortWorkingIds = new Set(plannerServiceGroup.publicServiceGroupingDecision?.shortWorkingRecordIds ?? []);
  const equivalentWithShortWorkings = authoritativeEquivalentPatterns.length
    ? [...authoritativeEquivalentPatterns, ...component.filter(service => plannerRecordIds(service).some(id => shortWorkingIds.has(id)))]
    : [];
  const canonical = authoritativeEquivalentPatterns.length
    ? canonicalDeparturePopulation(equivalentWithShortWorkings, representative.id, authoritativeEquivalentPatterns[0], plannerServiceGroup)
    : canonicalDeparturePopulation(component, representative.id, main, plannerServiceGroup);
  const principalComponent = component.filter(service => !plannerRecordIds(service).some(id => shortWorkingIds.has(id)));
  const profileComponent = principalComponent.length ? principalComponent : component;
  const variantRecordIds = new Set([
    ...(plannerServiceGroup.publicServiceGroupingDecision?.shortWorkingRecordIds ?? []),
    ...(plannerServiceGroup.publicServiceGroupingDecision?.branchVariantRecordIds ?? []),
    ...(plannerServiceGroup.publicServiceGroupingDecision?.calendarVariantRecordIds ?? [])
  ]);
  const scopedCalendarVariantServices = component.filter(service => {
    if (!plannerRecordIds(service).some(id => variantRecordIds.has(id))) return false;
    const profile = calendarProfileFromService(service);
    const restrictedProfile = ['school-day', 'term-time', 'non-school-day', 'holiday'].includes(profile);
    const scopedCalendarNote = materialServiceNotesForService(service)
      .some(note => /school-day journeys only|non-school days only|term-time service|operates in term time only|holidays only|timetable varies between school and non-school days/i.test(note));
    return restrictedProfile || scopedCalendarNote;
  });
  const scopedCalendarVariantIds = new Set(scopedCalendarVariantServices.flatMap(plannerRecordIds));
  const principalProfileComponent = profileComponent.filter(service => !plannerRecordIds(service).some(id => variantRecordIds.has(id)));
  const isVariantDeparture = entry => {
    const sourceRecordId = text(entry?.sourceRecordId);
    const patternIdentity = text(entry?.patternIdentity);
    if ([...scopedCalendarVariantIds].some(id => id === sourceRecordId || id === patternIdentity
      || (patternIdentity && id.includes(`:pattern:${patternIdentity}`)))) return true;
    return calendarProfileIdsForEntry(entry).includes(UNKNOWN_CALENDAR_PROFILE)
      && scopedCalendarVariantServices.some(service => text(entry?.routeNumber) === text(service.routeNumber)
        && normal(entry?.origin) === normal(plannerOrigin(service))
        && normal(entry?.destination) === normal(plannerDestination(service)));
  };
  const profileIds = orderedCalendarProfiles([
    ...profileComponent.map(calendarProfileFromService),
    ...canonical.entries.flatMap(calendarProfileIdsForEntry),
    ...(canonical.entries.some(entry => calendarProfileIdsForEntry(entry).length === 0 && plannerEvidenceSourceRank({}, entry) === 2)
      && canonical.entries.some(entry => calendarProfileIdsForEntry(entry).some(profile => profile !== 'ordinary') && plannerEvidenceSourceRank({}, entry) === 1)
      ? ['ordinary'] : [])
  ]);
  const hasOrdinaryProfile = profileIds.includes('ordinary');
  const ordinaryEntries = canonical.entries.filter(entry => calendarProfileIdsForEntry(entry).includes('ordinary'));
  const profileResults = new Map(profileIds.map(profileId => [
    profileId,
    calculateProfileResult(profileComponent, representative.id, profileId, calendarPartition(canonical.entries, profileId, ordinaryEntries, hasOrdinaryProfile), canonical.circularTerminal)
  ]));
  const effectiveProfileIds = profileIds.filter(profileId => profileResults.get(profileId).entries.length);
  const separateTimetableProfiles = separateTimetableProfileIds(effectiveProfileIds);
  const allComponentProfiles = new Set(component.map(calendarProfileFromService));
  const hasSchoolNonSchoolEvidence = [...allComponentProfiles].some(isTermTimeProfile)
    && [...allComponentProfiles].some(isNonSchoolProfile);
  const hasDistinctSchoolNonSchoolPattern = hasSchoolNonSchoolEvidence && hasDistinctSchoolNonSchoolPatterns(component);
  const samePatternSchoolNonSchoolEvidence = hasSchoolNonSchoolEvidence && !hasDistinctSchoolNonSchoolPattern;
  const hasSchoolHolidayProfiles = separateTimetableProfiles.termTime.length > 0 && separateTimetableProfiles.nonSchool.length > 0;
  const schoolHolidayVariant = hasSchoolHolidayProfiles && hasOrdinaryProfile;
  const displayProfileId = schoolHolidayVariant
    ? separateTimetableProfiles.termTime[0]
    : effectiveProfileIds.includes('ordinary') ? 'ordinary'
      : [...effectiveProfileIds].sort((left, right) => profileResults.get(right).entries.length - profileResults.get(left).entries.length
        || CALENDAR_PROFILE_ORDER.indexOf(left) - CALENDAR_PROFILE_ORDER.indexOf(right))[0] ?? profileIds[0] ?? null;
  const selectedProfileResult = profileResults.get(displayProfileId) ?? calculateProfileResult(profileComponent, representative.id, displayProfileId, calendarPartition(canonical.entries, displayProfileId, ordinaryEntries, hasOrdinaryProfile), canonical.circularTerminal);
  const displayResult = schoolHolidayVariant
    ? composeRepresentativeSchoolTermWeek(
      separateTimetableProfiles.termTime.map(profileId => profileResults.get(profileId)).filter(Boolean),
      profileResults.get('ordinary')
    )
    : selectedProfileResult;
  const mixedProfileOutput = (effectiveProfileIds.length > 1 && !schoolHolidayVariant
    && (!hasSchoolNonSchoolEvidence || hasDistinctSchoolNonSchoolPattern))
    || (hasSchoolNonSchoolEvidence && !hasOrdinaryProfile && hasDistinctSchoolNonSchoolPattern);
  const outputProfileIds = mixedProfileOutput ? effectiveProfileIds : [displayProfileId];
  const principalProfileIds = orderedCalendarProfiles([
    ...principalProfileComponent.map(calendarProfileFromService),
    ...canonical.entries.filter(entry => !isVariantDeparture(entry)).flatMap(calendarProfileIdsForEntry)
  ]);
  const unresolvedNeedsQualification = principalProfileIds.includes(UNKNOWN_CALENDAR_PROFILE)
    && (principalProfileIds.length > 1 || principalProfileComponent.some(hasCalendarMetadata));
  const displayFrequencyLines = [...displayResult.frequencyLines];
  const displayOperatingLines = [...displayResult.operatingLines];
  let frequencyLines = displayFrequencyLines;
  let operatingLines = displayOperatingLines;
  if (mixedProfileOutput) {
    frequencyLines = outputProfileIds.flatMap(profileId => calendarQualifiedLines(profileResults.get(profileId).frequencyLines, profileId, hasOrdinaryProfile && profileId !== 'ordinary'));
    operatingLines = outputProfileIds.flatMap(profileId => calendarQualifiedLines(profileResults.get(profileId).operatingLines, profileId, hasOrdinaryProfile && profileId !== 'ordinary'));
  } else if (!schoolHolidayVariant && !samePatternSchoolNonSchoolEvidence && displayProfileId !== 'ordinary' && (displayProfileId !== UNKNOWN_CALENDAR_PROFILE || unresolvedNeedsQualification)) {
    frequencyLines = profileLines(displayFrequencyLines, displayProfileId);
    operatingLines = profileLines(displayOperatingLines, displayProfileId);
  }
  const calendarProfileId = profileIds.length === 1 ? profileIds[0] : null;
  const calendarProfile = calendarProfileLabel(calendarProfileId);
  const profileNotes = [];
  if (mixedProfileOutput) profileNotes.push('Timetable varies between school and non-school days; each frequency line is labelled.');
  if (unresolvedNeedsQualification) profileNotes.push('Operating days could not be fully confirmed; check the timetable before use.');
  const notes = materialServiceNotesForComponent(component, displayResult.schedules, plannerServiceGroup.publicServiceGroupingDecision)
    .filter(note => !((hasSchoolHolidayProfiles || hasSchoolNonSchoolEvidence) && hasCalendarTaxonomyNote(note)));
  if (presentationPattern !== main) {
    const shorterDestination = text(presentationPattern.destination);
    const longerDestination = text(main.destination);
    if (shorterDestination && longerDestination) notes.push(`Less frequent journeys continue beyond ${shorterDestination} to ${longerDestination}.`);
  }
  notes.push(...profileNotes);
  const ids = unique(component.flatMap(service => service.sourceRecordIds ?? []));
  const groupingDecision = Object.freeze({
    ...plannerServiceGroup.publicServiceGroupingDecision,
    deduplicatedSourceRecordIds: Object.freeze(plannerServiceGroup.publicServiceGroupingDecision.deduplicatedSourceRecordIds ?? [])
  });
  const principalLocations = plannerPrincipalLocations(presentationPattern, representative.id, component);
  const displayDestination = presentationDestinationDecision.chosen || text(presentationPattern.destination) || destinationDecision.chosen;
  const richerMatchedDirection = [main, ...component]
    .map(service => text(service?.direction))
    .filter(direction => {
      const cleanedDirection = displayEndpointText(direction).replace(/^towards\s+/i, '').trim();
      const cleanedDestination = displayEndpointText(displayDestination);
      return cleanedDirection && cleanedDestination
        && !/[,;]|\bvia\b/i.test(cleanedDirection)
        && !sourceDirectionMarker(cleanedDirection)
        && normal(cleanedDirection) !== normal(cleanedDestination)
        && normal(cleanedDirection).endsWith(normal(cleanedDestination));
    })
    .sort((first, second) => displayEndpointText(second).length - displayEndpointText(first).length)[0];
  const profileSchedules = Object.freeze(Object.fromEntries(profileIds.map(profileId => [profileId, profileResults.get(profileId).schedules])));
  const profilePopulations = Object.freeze(Object.fromEntries(profileIds.map(profileId => [profileId, profileResults.get(profileId).entries])));
  const profileFrequency = Object.freeze(Object.fromEntries(profileIds.map(profileId => [profileId, profileResults.get(profileId).frequencyByDay])));
  const profilePeriods = Object.freeze(Object.fromEntries(profileIds.map(profileId => [profileId, profileResults.get(profileId).periods])));
  const profileEvidence = Object.freeze(Object.fromEntries(profileIds.map(profileId => [profileId, profileResults.get(profileId).frequencyEvidence])));
  const servedAtLines = plannerServiceGroup.servedStops.map(stop => stop.label);
  const servedStopIds = unique(plannerServiceGroup.servedStops.map(stop => stop.id));
  const row = {
    id: 'planner:' + plannerServiceGroup.serviceIdentity + '|' + (componentIndex + 1),
    routeNumber: text(main.routeNumber) || 'Not supplied',
    timetableSource: plannerTimetableSource(component),
    // A planner-facing row must never expose the adapter's unresolved
    // operator placeholder.  The source-level warning remains available in
    // Detailed Evidence; a genuinely unresolved public operator is blank.
    operator: plannerServiceGroup.operatorEvidenceConflict ? '' : plannerServiceGroup.operatorNames.join(' · '),
    operatorEvidenceConflict: plannerServiceGroup.operatorEvidenceConflict,
    origin: text(main.origin) || 'Origin not supplied',
    destination: destinationDecision.chosen || text(main.destination) || 'Destination not resolved',
    presentationDestination: presentationDestinationDecision.chosen || text(presentationPattern.destination) || null,
    presentationExtensionDestination: presentationPattern === main ? null : text(main.destination) || null,
    rawDestination: destinationDecision.raw || text(main.destination) || null,
    rawOrigin: originDecision.raw || text(main.origin) || null,
    originEndpointDecision: originDecision,
    destinationDecision,
    direction: text(main.direction),
    stopDirection: text(main.stopDirection) || null,
    circular: rowCircular,
    calendarProfileId,
    calendarProfileLabel: calendarProfile,
    calendarProfileIds: Object.freeze(profileIds),
    calendarProfileLabels: Object.freeze(profileIds.map(calendarProfileDisplayLabel)),
    hasSeparateTimetablePair: hasSchoolHolidayProfiles || hasSchoolNonSchoolEvidence,
    directionFamily: directionKey(main),
    directionPatternText: directionPatternText({
      ...presentationPattern,
      direction: richerMatchedDirection || (rowCircular || !displayDestination || sourceDirectionMarker(displayDestination) ? plannerDirection(presentationPattern) : ''),
      stopDirection: richerMatchedDirection ? '' : presentationPattern.stopDirection,
      destination: displayDestination,
      destinationLocality: null,
      circular: rowCircular,
      circularServiceDecision
    }),
    servedAtStopId: representative.id,
    servedAtText: servedAtLines.join('\n') || servedAtText(representative),
    servedAtStops: Object.freeze(servedAtLines),
    servedStopEvidence: plannerServiceGroup.servedStops,
    timetableBasisStopLabel: plannerServiceGroup.timetableBasis.label,
    frequencyBasisStopId: representative.id,
    frequencyBasisStopName: representative.name,
    principalLocations: Object.freeze(principalLocations),
    principalLocationState: principalLocations.length ? 'resolved' : main.principalLocationState || 'unresolved',
    principalLocationsText: principalLocations.length ? principalLocations.join(', ') : principalText(main),
    typicalFrequency: displayResult.frequencyByDay[DAY_ORDER.find(day => !displayResult.frequencyByDay[day].noService) ?? 'monday'],
    typicalFrequencyLines: Object.freeze(frequencyLines),
    typicalFrequencyText: frequencyLines.join('\n'),
    frequencyByDay: displayResult.frequencyByDay,
    operatingPeriods: displayResult.periods,
    operatingPeriodLines: Object.freeze(operatingLines),
    departuresByDay: Object.freeze(displayResult.schedules),
    canonicalDeparturePopulation: Object.freeze(Object.fromEntries(DAY_ORDER.map(day => [day, Object.freeze(displayResult.entries.filter(entry => entry.day === day))]))),
    canonicalDeparturePopulationAll: Object.freeze(Object.fromEntries(DAY_ORDER.map(day => [day, Object.freeze(canonical.entries.filter(entry => entry.day === day))]))),
    calendarSchedulesByProfile: profileSchedules,
    calendarDeparturePopulationByProfile: profilePopulations,
    calendarFrequencyByProfile: profileFrequency,
    calendarOperatingPeriodsByProfile: profilePeriods,
    calendarOperatingPeriodEvidenceByProfile: Object.freeze(Object.fromEntries(profileIds.map(profileId => [profileId, profileResults.get(profileId).operatingPeriodEvidence]))),
    calendarFrequencyEvidenceByProfile: profileEvidence,
    frequencyEvidence: Object.freeze(displayResult.frequencyEvidence),
    operatingPeriodEvidence: Object.freeze(displayResult.operatingPeriodEvidence),
    operatingPeriodEvidenceState: displayResult.operatingPeriodEvidenceState,
    operatingPeriodReviewWarnings: Object.freeze(displayResult.operatingPeriodReviewWarnings),
    operatingPeriodReviewRequired: displayResult.operatingPeriodReviewRequired,
    serviceNote: unique(notes).join(' '),
    routeGroupKey: routeGroupKey(main),
    publicRouteFamilyKey: publicRouteFamilyKey || routeGroupKey(main),
    stopIds: Object.freeze(servedStopIds.length ? servedStopIds : (representative.id ? [representative.id] : unique(component.flatMap(service => service.stopIds ?? [])))),
    sourceRecordIds: Object.freeze(ids),
    variantCount: component.length,
    variantServiceIds: Object.freeze(unique(component.map(service => service.id))),
    routePatternExtent: Math.max(0, ...component.map(service => Number(service.routePatternExtent) || explicitPattern(service).length)),
    routePatternStops: Object.freeze([...(main.routePatternStops ?? [])]),
    recordActivity: Math.max(0, ...component.map(service => Number(service.recordActivity) || 0)),
    presentation: Object.freeze({ principalLocationsText: principalLocations.length ? principalLocations.join(', ') : principalText(main), rank: 0 }),
    rawServiceSummaries: Object.freeze(component),
    ambiguousServiceSummaries: Object.freeze([...(component.ambiguousServices ?? [])]),
    plannerServiceGroup,
    circularServiceDecision,
    operatorRawNames: plannerServiceGroup.rawOperatorNames,
    operatorIdentities: plannerServiceGroup.operatorIdentities,
    sourceSelection: canonical.eligible.length ? 'representative-stop scheduled evidence' : 'representative-stop summary fallback',
    routeVariantNote: variantNote(component, presentationPattern, groupingDecision),
    alternateDestinationNames: Object.freeze(alternateDestinations(component, main)),
    materialAlternateDestinations: groupingDecision.materialDestinationEvidence,
    publicServiceGroupingDecision: groupingDecision,
    sourceAuthority: groupingDecision.authority,
    terminusDecision: plannerServiceGroup.terminusDecision,
    sourceWarnings: Object.freeze(unique(component.flatMap(service => service.sourceWarnings ?? [])))
  };
  return Object.freeze(row);
}

function familyRowsServices(row) {
  return row?.rawServiceSummaries?.length ? [...row.rawServiceSummaries] : [row];
}

function familyDirectionMarker(row) {
  const markers = unique(familyRowsServices(row).map(canonicalFamilyDirectionMarker).filter(Boolean));
  return markers.length === 1 ? markers[0] : 'direction-not-supplied';
}

function familyStem(row) {
  return publicRouteNumberStem({ routeNumber: row?.routeNumber });
}

function familyPrincipalScore(row) {
  const profileIds = row?.calendarProfileIds ?? [];
  const stem = familyStem(row);
  const departurePopulation = Object.values(row?.canonicalDeparturePopulationAll ?? {}).flat().length;
  return Object.freeze({
    routeNumber: text(row?.routeNumber),
    exactFamilyStem: Number(Boolean(stem) && text(row?.routeNumber).toUpperCase() === text(stem).toUpperCase()),
    endpointSupport: assessedEndpointSupport(row),
    patternExtent: Number(row?.routePatternExtent) || 0,
    ordinaryCalendar: Number(profileIds.includes('ordinary')),
    timetablePopulation: departurePopulation,
    activity: Number(row?.recordActivity) || 0,
    principalLocationCount: row?.principalLocations?.length ?? 0
  });
}

function compareFamilyPrincipalEvidence(left, right) {
  const leftScore = familyPrincipalScore(left), rightScore = familyPrincipalScore(right);
  return rightScore.exactFamilyStem - leftScore.exactFamilyStem
    || rightScore.endpointSupport - leftScore.endpointSupport
    || rightScore.patternExtent - leftScore.patternExtent
    || rightScore.ordinaryCalendar - leftScore.ordinaryCalendar
    || rightScore.timetablePopulation - leftScore.timetablePopulation
    || rightScore.activity - leftScore.activity
    || rightScore.principalLocationCount - leftScore.principalLocationCount
    || leftScore.routeNumber.localeCompare(rightScore.routeNumber, undefined, { numeric: true });
}

function selectFamilyPrincipal(members) {
  const ordered = [...members].sort(compareFamilyPrincipalEvidence);
  const first = ordered[0] || null;
  const second = ordered[1] || null;
  const firstScore = first ? familyPrincipalScore(first) : null;
  const secondScore = second ? familyPrincipalScore(second) : null;
  const evidenceDifference = firstScore && secondScore
    ? ['exactFamilyStem', 'endpointSupport', 'patternExtent', 'ordinaryCalendar', 'timetablePopulation', 'activity', 'principalLocationCount']
      .some(field => firstScore[field] !== secondScore[field])
    : Boolean(first);
  return Object.freeze({
    principal: first,
    clear: evidenceDifference,
    principalRouteNumber: firstScore?.routeNumber || null,
    evidence: Object.freeze(ordered.map(row => Object.freeze(familyPrincipalScore(row))))
  });
}

function rowEndpointValues(row) {
  return unique(familyRowsServices(row).flatMap(service => endpointValues(service)));
}

function rowOperatorCompatible(left, right) {
  return familyRowsServices(left).some(first => familyRowsServices(right).some(second => operatorFamilyCompatible(first, second)));
}

function rowSharedStops(left, right) {
  const rightIds = new Set(unique([...(right?.stopIds ?? []), ...(right?.servedStopEvidence ?? []).map(stop => stop.id), ...(right?.rawServiceSummaries ?? []).flatMap(service => [...(service.stopIds ?? []), ...(service.assessedStops ?? [])])]));
  return unique([...(left?.stopIds ?? []), ...(left?.servedStopEvidence ?? []).map(stop => stop.id), ...(left?.rawServiceSummaries ?? []).flatMap(service => [...(service.stopIds ?? []), ...(service.assessedStops ?? [])])]).filter(id => rightIds.has(id));
}

function rowSharedCorridor(left, right) {
  const rightNames = new Set(unique([...(right?.principalLocations ?? []), ...(right?.rawServiceSummaries ?? []).flatMap(service => service.principalLocations ?? [])].map(normal)));
  return unique([...(left?.principalLocations ?? []), ...(left?.rawServiceSummaries ?? []).flatMap(service => service.principalLocations ?? [])].map(normal)).filter(value => rightNames.has(value));
}

function rowPatternOverlap(left, right) {
  const rightValues = new Set(familyRowsServices(right).flatMap(service => explicitPattern(service)));
  return unique(familyRowsServices(left).flatMap(service => explicitPattern(service)).filter(value => rightValues.has(value)));
}

function rowLineageOverlap(left, right) {
  const rightValues = new Set(familyRowsServices(right).flatMap(service => serviceLineageIds(service).map(normal)));
  return unique(familyRowsServices(left).flatMap(service => serviceLineageIds(service).filter(value => rightValues.has(normal(value)))));
}

function publicRouteFamilyPairEvidence(left, right) {
  const sharedStops = rowSharedStops(left, right);
  const sharedCorridor = rowSharedCorridor(left, right);
  const patternOverlap = rowPatternOverlap(left, right);
  const lineageOverlap = rowLineageOverlap(left, right);
  const endpointOverlap = rowEndpointValues(left).filter(value => rowEndpointValues(right).includes(value));
  const leftDirection = familyDirectionMarker(left);
  const rightDirection = familyDirectionMarker(right);
  const explicitDirectionMatch = leftDirection !== 'direction-not-supplied'
    && rightDirection !== 'direction-not-supplied'
    && leftDirection === rightDirection;
  const alignedEndpointOrientation = familyRowsServices(left).some(first => familyRowsServices(right).some(second => {
    const firstEndpoints = endpointPair(first);
    const secondEndpoints = endpointPair(second);
    const sharesOrigin = Boolean(firstEndpoints.origin && firstEndpoints.origin === secondEndpoints.origin);
    const sharesDestination = Boolean(firstEndpoints.destination && firstEndpoints.destination === secondEndpoints.destination);
    return (sharesOrigin || sharesDestination) && !reverseEndpointRelationship(first, second);
  }));
  const sameDirection = leftDirection !== 'direction-not-supplied' && rightDirection !== 'direction-not-supplied'
    ? explicitDirectionMatch
    : alignedEndpointOrientation;
  const reverseDirection = familyRowsServices(left).some(first => familyRowsServices(right).some(second => reverseEndpointRelationship(first, second)));
  const hardSeparation = familyRowsServices(left).some(first => familyRowsServices(right).some(second => hardCorridorSeparation(first, second)));
  const operatorCompatible = rowOperatorCompatible(left, right);
  // Endpoint stand/stop identifiers can be shared by separate branches at an
  // interchange; they are not, by themselves, evidence of a common corridor.
  // Require at least two ordered pattern stops or two named corridor places.
  const commonTrunk = patternOverlap.length >= 2 || sharedCorridor.length >= 2;
  const endpointRelationshipEvidence = endpointOverlap.length > 0 || lineageOverlap.length > 0;
  const proven = !hardSeparation
    && !reverseDirection
    && operatorCompatible
    && sameDirection
    && commonTrunk
    && endpointRelationshipEvidence;
  return Object.freeze({
    leftRouteNumber: text(left?.routeNumber) || null,
    rightRouteNumber: text(right?.routeNumber) || null,
    sharedStopPointIds: Object.freeze(sharedStops),
    sharedCorridorPlaces: Object.freeze(sharedCorridor),
    sharedPatternStopIds: Object.freeze(patternOverlap),
    sharedLineageIds: Object.freeze(lineageOverlap),
    sharedEndpointPlaces: Object.freeze(endpointOverlap),
    operatorCompatible,
    sameDirection,
    reverseDirection,
    hardCorridorSeparation: hardSeparation,
    commonTrunk,
    endpointRelationship: endpointRelationshipEvidence,
    relationship: endpointOverlap.length ? 'shared-endpoint-or-terminal' : lineageOverlap.length ? 'shared-lineage' : commonTrunk ? 'shared-trunk' : 'none',
    proven
  });
}

function familyMemberRelationship(left, right, evidence) {
  const leftEndpoints = rowEndpointValues(left);
  const rightEndpoints = rowEndpointValues(right);
  const shared = evidence.sharedEndpointPlaces;
  return Object.freeze({
    from: text(left?.routeNumber) || null,
    to: text(right?.routeNumber) || null,
    relationship: shared.length
      ? (leftEndpoints.includes(shared[0]) && rightEndpoints.includes(shared[0]) ? 'shared corridor endpoint' : 'shared corridor')
      : evidence.sharedLineageIds.length ? 'lineage-related member' : 'common assessed trunk',
    sharedEndpointPlaces: shared,
    differingEndpointPlaces: Object.freeze(unique([...leftEndpoints, ...rightEndpoints].filter(value => !shared.includes(value))))
  });
}

/**
 * Presentation-family decision.  This deliberately runs after public-service
 * grouping: a family row is a compact view over separate child services, not
 * a new public-service identity and not a reason to weaken endpoint exactness.
 */
export function buildPublicRouteFamilyDecisions(rows = []) {
  const buckets = new Map();
  for (const row of rows ?? []) {
    const stem = familyStem(row);
    if (!stem || /^n/i.test(text(row?.routeNumber))) continue;
    const key = stem;
    const members = buckets.get(key) ?? [];
    members.push(row);
    buckets.set(key, members);
  }
  const decisions = [];
  for (const [stem, candidates] of buckets) {
    // Source direction labels such as `gtfs:0` are provider-local identifiers,
    // not a shared direction vocabulary. Cluster only rows with pairwise
    // semantic evidence; complete-link membership prevents a short working or
    // common trunk from bridging opposed directions or unrelated branches.
    const clusters = [];
    const orderedCandidates = [...candidates].sort((left, right) =>
      text(left?.routeNumber).localeCompare(text(right?.routeNumber), undefined, { numeric: true })
      || text(left?.id).localeCompare(text(right?.id)));
    for (const candidate of orderedCandidates) {
      const eligible = clusters.filter(cluster => !cluster.some(row => text(row?.routeNumber) === text(candidate?.routeNumber))
        && cluster.every(row => publicRouteFamilyPairEvidence(row, candidate).proven));
      if (eligible.length === 1) eligible[0].push(candidate);
      else clusters.push([candidate]);
    }
    for (const [clusterIndex, members] of clusters.entries()) {
    const marker = unique(members.map(familyDirectionMarker).filter(value => value !== 'direction-not-supplied'));
    const key = `${stem}|${marker.length === 1 ? marker[0] : `evidence:${clusterIndex + 1}`}`;
    const memberRouteNumbers = unique(members.map(row => row.routeNumber)).sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
    const pairEvidence = [];
    const memberRelationships = [];
    for (let left = 0; left < members.length; left += 1) for (let right = left + 1; right < members.length; right += 1) {
      const evidence = publicRouteFamilyPairEvidence(members[left], members[right]);
      pairEvidence.push(evidence);
      memberRelationships.push(familyMemberRelationship(members[left], members[right], evidence));
    }
    const hardSeparation = pairEvidence.some(evidence => evidence.hardCorridorSeparation || evidence.reverseDirection);
    const unresolved = members.some(row => row.unresolvedPublicIdentity)
      || pairEvidence.some(evidence => !evidence.sameDirection || !evidence.operatorCompatible);
    const principalSelection = selectFamilyPrincipal(members);
    const proven = memberRouteNumbers.length > 1
      && members.length > 1
      && pairEvidence.length > 0
      && pairEvidence.every(evidence => evidence.proven)
      // An unresolved circular assertion is still a material route-family
      // distinction: do not collapse it into a sibling route before BUS-CIRC
      // has enough ordered evidence to prove the relationship.
      && !members.some(row => row.circular || row.circularServiceDecision?.classification === 'unresolved-review')
      && !hardSeparation
      && principalSelection.clear;
    const state = proven
      ? 'proven-family'
      : hardSeparation
        ? 'materially-divergent-member'
        : unresolved
          ? 'unresolved-review'
          : 'separate-service';
    const reasons = proven
      ? ['The route-number stem is supported by compatible operator evidence, a common assessed trunk/corridor, a shared direction and a related terminal or lineage relationship.', 'Child route numbers remain separate structured members; frequency, calendar and destination evidence is not combined.']
      : hardSeparation
        ? ['The route-number stem is not sufficient: endpoint orientation or corridor evidence materially diverges.']
      : unresolved
        ? ['Family evidence is incomplete or ambiguous; no presentation consolidation was made.']
        : !principalSelection.clear
          ? ['The family relationship is evidenced, but no principal member was deterministically supported; no presentation consolidation was made.']
        : ['The route-number stem did not meet the minimum semantic-family evidence required for one presentation family.'];
    decisions.push(Object.freeze({
      type: 'PublicRouteFamilyDecision',
      state,
      candidateStem: key.split('|')[0],
      familyKey: `family:${key}`,
      memberRouteNumbers: Object.freeze(memberRouteNumbers),
      memberPlannerServiceGroupIds: Object.freeze(members.map(row => text(row?.plannerServiceGroup?.serviceIdentity) || text(row?.id)).filter(Boolean)),
      memberRowIds: Object.freeze(members.map(row => text(row?.id)).filter(Boolean)),
      supportingSemanticEvidence: Object.freeze(pairEvidence),
      sharedCorridor: Object.freeze(unique(pairEvidence.flatMap(evidence => evidence.sharedCorridorPlaces))),
      operatorCompatibility: pairEvidence.length ? pairEvidence.every(evidence => evidence.operatorCompatible) : true,
      endpointTerminusEvidence: Object.freeze(pairEvidence.map(evidence => Object.freeze({ sharedEndpointPlaces: evidence.sharedEndpointPlaces, relationship: evidence.relationship }))),
      branchMemberRelationships: Object.freeze(memberRelationships),
      principalRouteNumber: principalSelection.principalRouteNumber,
      principalMemberRowId: text(principalSelection.principal?.id) || null,
      principalSelectionEvidence: principalSelection.evidence,
      calendars: Object.freeze(unique(members.flatMap(row => row.calendarProfileIds ?? []))),
      reasons: Object.freeze(reasons),
      unresolved: state === 'unresolved-review'
    }));
    }
  }
  return decisions;
}

function familyMemberForPresentation(row) {
  const canonicalPopulation = row?.canonicalDeparturePopulationAll ?? {};
  return Object.freeze({
    routeNumber: text(row?.routeNumber) || null,
    operator: text(row?.operator) || null,
    origin: text(row?.origin) || null,
    destination: text(row?.destination) || null,
    principalLocations: Object.freeze([...(row?.principalLocations ?? [])]),
    principalLocationsText: text(row?.principalLocationsText) || null,
    destinationEndpointDecision: row?.destinationDecision ?? row?.destinationEndpointDecision ?? null,
    originEndpointDecision: row?.originEndpointDecision ?? null,
    frequencyBasisStopId: text(row?.frequencyBasisStopId) || null,
    terminusDecision: row?.terminusDecision ?? null,
    destinationLocality: text(row?.destinationLocality || row?.destinationLocalityName) || null,
    routePatternExtent: Number(row?.routePatternExtent) || 0,
    recordActivity: Number(row?.recordActivity) || 0,
    directionPatternText: text(row?.directionPatternText) || null,
    calendarProfileIds: Object.freeze([...(row?.calendarProfileIds ?? [])]),
    calendarProfileLabels: Object.freeze([...(row?.calendarProfileLabels ?? [])]),
    frequencyLines: Object.freeze([...(row?.typicalFrequencyLines ?? [])]),
    operatingPeriodLines: Object.freeze([...(row?.operatingPeriodLines ?? [])]),
    departureCountsByDay: Object.freeze(Object.fromEntries(DAY_ORDER.map(day => [day, (canonicalPopulation[day] ?? []).length]))),
    serviceVariants: Object.freeze(familyMemberServiceVariants(row).map(variant => Object.freeze({
      origin: variant.origin,
      destination: variant.destination,
      departureCountsByDay: Object.freeze(variant.departureCountsByDay)
    }))),
    serviceNote: text(row?.serviceNote) || null,
    routeVariantNote: text(row?.routeVariantNote) || null,
    sourceRecordIds: Object.freeze([...(row?.sourceRecordIds ?? [])]),
    alternateDestinationNames: Object.freeze([...(row?.alternateDestinationNames ?? [])]),
    materialAlternateDestinations: Object.freeze([...(row?.materialAlternateDestinations ?? [])]),
    materialDestinationEvidence: Object.freeze([...(row?.publicServiceGroupingDecision?.materialDestinationEvidence ?? [])]),
    variantDestinationEvidence: Object.freeze((row?.publicServiceGroupingDecision?.variantDestinationEvidence ?? []).map(variant => Object.freeze({ ...variant }))),
    publicServiceGroupingDecision: row?.publicServiceGroupingDecision ?? null,
    plannerServiceGroupId: text(row?.plannerServiceGroup?.serviceIdentity) || null
  });
}

function mergePublicRouteFamilyRows(members, decision) {
  const principal = members.find(member => text(member.id) === text(decision.principalMemberRowId)) || members.find(member => text(member.routeNumber) === text(decision.principalRouteNumber));
  const ordered = [principal, ...members
    .filter(member => member !== principal)
    .sort((left, right) => text(left.routeNumber).localeCompare(text(right.routeNumber), undefined, { numeric: true }) || text(left.id).localeCompare(text(right.id)))]
    .filter(Boolean);
  const representative = principal || ordered[0];
  const memberRouteNumbers = decision.memberRouteNumbers;
  const label = memberRouteNumbers.join(' / ');
  const routeFamilyMembers = Object.freeze(ordered.map(familyMemberForPresentation));
  // The family row is a compact principal-service presentation.  The full
  // member matrix remains in `routeFamilyMembers` and the technical decision,
  // but the normal planner row shows only the representative service's
  // frequency and operating period.
  const familyFrequencyLines = Object.freeze(ordered.flatMap(row => (row.typicalFrequencyLines ?? []).map(line => `${row.routeNumber}: ${line}`)));
  const familyOperatingPeriodLines = Object.freeze(ordered.flatMap(row => (row.operatingPeriodLines ?? []).map(line => `${row.routeNumber}: ${line}`)));
  const familyNote = `Route family ${label}: member destinations, calendars, frequencies and operating periods are retained per route number.`;
  const routeVariantNotes = unique(ordered.flatMap(row => [row.routeVariantNote, row.routeGroupNote]));
  const memberServiceNotes = unique(ordered.flatMap(row => [row.serviceNote]));
  const sourceRecordIds = unique(ordered.flatMap(row => row.sourceRecordIds ?? []));
  const rawServiceSummaries = [...new Map(ordered.flatMap(row => row.rawServiceSummaries ?? []).map(service => [text(service.id) || JSON.stringify(service), service])).values()];
  const operatorNames = unique(ordered.map(row => row.operator)).filter(Boolean);
  return Object.freeze({
    ...representative,
    id: `planner:${decision.familyKey}`,
    routeNumber: text(representative.routeNumber) || label,
    routeNumbers: Object.freeze(memberRouteNumbers),
    publicRouteNumbers: Object.freeze(memberRouteNumbers),
    memberRouteNumbers: Object.freeze(memberRouteNumbers),
    // The normal family row is the selected principal public service.  Child
    // operators remain in routeFamilyMembers and source evidence.
    operator: text(representative.operator) || operatorNames.join(' · '),
    typicalFrequencyLines: representative.typicalFrequencyLines,
    typicalFrequencyText: representative.typicalFrequencyText,
    operatingPeriodLines: representative.operatingPeriodLines,
    familyFrequencyAttribution: 'member-attributed; no combined family frequency asserted',
    familyFrequencyLines: familyFrequencyLines,
    familyOperatingPeriodLines: familyOperatingPeriodLines,
    familyCalendarProfilesByRoute: Object.freeze(Object.fromEntries(ordered.map(row => [row.routeNumber, Object.freeze([...(row.calendarProfileIds ?? [])])]))),
    hasSeparateTimetablePair: ordered.some(row => row.hasSeparateTimetablePair),
    routeFamilyMembers,
    routeFamilyLabel: label,
    routeFamilyNote: familyNote,
    serviceNote: memberServiceNotes.join(' '),
    routeVariantNote: routeVariantNotes.length ? routeVariantNotes.join(' ') : null,
    routeGroupNote: null,
    publicRouteFamilyKey: decision.familyKey,
    publicRouteFamilyDecision: decision,
    sourceRecordIds: Object.freeze(sourceRecordIds),
    rawServiceSummaries: Object.freeze(rawServiceSummaries),
    variantCount: ordered.reduce((total, row) => total + (Number(row.variantCount) || 1), 0),
    variantServiceIds: Object.freeze(unique(ordered.flatMap(row => row.variantServiceIds ?? []))),
    operatorRawNames: Object.freeze(unique(ordered.flatMap(row => row.operatorRawNames ?? []))),
    operatorIdentities: Object.freeze(unique(ordered.flatMap(row => row.operatorIdentities ?? []))),
    sourceWarnings: Object.freeze(unique(ordered.flatMap(row => row.sourceWarnings ?? [])))
  });
}

function collapsePublicRouteFamilies(rows) {
  const decisions = buildPublicRouteFamilyDecisions(rows);
  const byRowId = new Map(decisions.flatMap(decision => decision.memberRowIds.map(id => [id, decision])));
  const consumed = new Set();
  const output = [];
  for (const row of rows) {
    if (consumed.has(row.id)) continue;
    const decision = byRowId.get(row.id);
    const members = decision ? rows.filter(candidate => decision.memberRowIds.includes(candidate.id)) : [row];
    if (decision?.state === 'proven-family' && decision.memberRouteNumbers.length > 1) {
      output.push(mergePublicRouteFamilyRows(members, decision));
      members.forEach(member => consumed.add(member.id));
    } else {
      output.push(Object.freeze({ ...row, publicRouteFamilyDecision: decision ?? null }));
      consumed.add(row.id);
    }
  }
  return output;
}

function plannerSourceKind(row) {
  const provider = normal(row?.timetableSource || row?.source?.provider || row?.provider);
  return /\bbods\b/.test(provider) ? 'BODS' : /\btnds\b/.test(provider) ? 'TNDS' : '';
}

function plannerCopyKey(row) {
  const direction = normal(text(row?.directionPatternText).replace(/\s*\([^()]*\)/g, ' '));
  const locations = unique(row?.principalLocations ?? []).map(normal).sort();
  const profiles = unique(row?.calendarProfileIds ?? []).map(normal).sort();
  const stopId = text(row?.servedAtStopId || row?.frequencyBasisStopId);
  if (!direction || !locations.length || !stopId || row?.unresolvedPublicIdentity) return null;
  return JSON.stringify([
    normal(row?.routeNumber),
    normal(row?.operator),
    stopId,
    direction,
    locations,
    profiles
  ]);
}

function routeStopDirectionCalendarKey(row) {
  const direction = normal(text(row?.directionPatternText).replace(/\s*\([^()]*\)/g, ' '));
  const stopId = text(row?.servedAtStopId || row?.frequencyBasisStopId);
  const destination = normal(row?.destinationDecision?.chosenDisplayName || row?.destinationEndpointDecision?.chosenDisplayName || row?.destination);
  if (!direction || !destination || !stopId || row?.unresolvedPublicIdentity) return null;
  return JSON.stringify([normal(row?.routeNumber), stopId, direction, destination]);
}

function plannerCalendarProfiles(row) {
  return unique(row?.calendarProfileIds?.length ? row.calendarProfileIds : ['ordinary']).map(normal).sort();
}

function plannerActiveDays(row) {
  const frequencyDays = row?.frequencyByDay;
  if (frequencyDays && typeof frequencyDays === 'object') {
    return DAY_ORDER.filter(day => frequencyDays[day]?.noService === false || Number(frequencyDays[day]?.departureCount) > 0);
  }
  return DAY_ORDER.filter(day => (row?.typicalFrequencyLines ?? []).some(line => {
    const noService = /^\s*[^:]+:\s*(?:no scheduled service|no timetable|not scheduled)\b/i.test(String(line));
    const dayLabel = {
      monday: '(?:Mon|Monday)', tuesday: '(?:Tue|Tuesday)', wednesday: '(?:Wed|Wednesday)',
      thursday: '(?:Thu|Thursday)', friday: '(?:Fri|Friday)', saturday: '(?:Sat|Saturday)', sunday: '(?:Sun|Sunday)'
    }[day];
    return !noService && new RegExp(`^\\s*${dayLabel}(?:\\s*[-–]\\s*(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday))?\\s*:`, 'i').test(String(line));
  }));
}

function canonicalDepartureKeys(row) {
  return Object.entries(row?.canonicalDeparturePopulationAll ?? {}).flatMap(([day, entries]) => (entries ?? []).map(entry => JSON.stringify([
    day, Number(entry?.minute), text(entry?.sourceRecordId), text(entry?.journeyIdentity)
  ])));
}

function populationContainsAll(container, candidate) {
  const containerKeys = new Set(canonicalDepartureKeys(container));
  const candidateKeys = canonicalDepartureKeys(candidate);
  return candidateKeys.length > 0 && candidateKeys.every(key => containerKeys.has(key));
}

function collapseCrossProviderPlannerCopies(rows = []) {
  const buckets = new Map();
  for (const row of rows) {
    const key = routeStopDirectionCalendarKey(row);
    const source = plannerSourceKind(row);
    if (!key || !source) continue;
    const members = buckets.get(key) ?? [];
    members.push(row);
    buckets.set(key, members);
  }
  const consumed = new Set();
  const replacements = new Map();
  for (const [key, members] of buckets) {
    const bods = members.filter(row => plannerSourceKind(row) === 'BODS');
    const tnds = members.filter(row => plannerSourceKind(row) === 'TNDS');
    // This is a planner presentation reconciliation only. Exact copies can
    // collapse as before. A TNDS row already classified as a short working
    // may also join the BODS principal when route, assessed stop, public
    // direction, destination and calendar agree; source/operator labels and
    // extra branch wording remain in the retained source evidence.
    if (bods.length !== 1 || tnds.length !== 1 || bods.length + tnds.length !== members.length) continue;
    const bodsRow = bods[0], tndsRow = tnds[0];
    const exactCopies = plannerCopyKey(tndsRow) === plannerCopyKey(bodsRow);
    const subordinateSupplementary = (() => {
      const row = tndsRow;
      const annotations = plannerAnnotationTaxonomy(row);
      return (annotations.shortWorkingEntries?.length ?? 0) > 0 || (annotations.additionalServiceEntries?.length ?? 0) > 0;
    })();
    const samePublicOperator = operatorFamilyCompatible(bodsRow, tndsRow);
    const sameCalendar = JSON.stringify(plannerCalendarProfiles(bodsRow)) === JSON.stringify(plannerCalendarProfiles(tndsRow));
    const sameOperatingDays = JSON.stringify(plannerActiveDays(bodsRow)) === JSON.stringify(plannerActiveDays(tndsRow));
    const sameDaySupplementary = samePublicOperator && sameCalendar && sameOperatingDays;
    const tndsCarriesBodsPopulation = samePublicOperator && sameCalendar && populationContainsAll(tndsRow, bodsRow);
    if (!exactCopies && !subordinateSupplementary && !sameDaySupplementary && !tndsCarriesBodsPopulation) continue;
    // National BODS remains the primary planner authority. TNDS may add
    // supplementary annotations or provenance, but cannot replace its row.
    const principal = bodsRow;
    const supplementary = principal === bodsRow ? [tndsRow] : [bodsRow];
    const copies = supplementary.map(row => Object.freeze({
      source: plannerSourceKind(row),
      sourceRowId: row.id,
      sourceRecordIds: Object.freeze([...(row.sourceRecordIds ?? [])]),
      endpointDecision: row.destinationDecision ?? null,
      groupingDecision: row.publicServiceGroupingDecision ?? null,
      frequencyLines: Object.freeze([...(row.typicalFrequencyLines ?? [])]),
      operatingPeriodLines: Object.freeze([...(row.operatingPeriodLines ?? [])])
    }));
    replacements.set(principal.id, Object.freeze({
      ...principal,
      timetableSource: 'BODS',
      sourceRecordIds: Object.freeze(unique([...principal.sourceRecordIds, ...supplementary.flatMap(row => row.sourceRecordIds ?? [])])),
      crossProviderPlannerCopies: Object.freeze(copies),
      rawServiceSummaries: Object.freeze([...new Map([
        ...(principal.rawServiceSummaries ?? []),
        ...supplementary.flatMap(row => row.rawServiceSummaries ?? [])
      ].map(service => [text(service?.id) || JSON.stringify(service), service])).values()])
    }));
    for (const row of members) consumed.add(row.id);
  }
  return rows.flatMap(row => {
    if (consumed.has(row.id)) return replacements.has(row.id) ? [replacements.get(row.id)] : [];
    return [row];
  });
}

function endpointLocationKeys(decision = {}) {
  return unique([
    decision.stopArea?.id,
    ...(decision.stopAreas ?? []).map(area => area?.id),
    ...(decision.endpointLogicalGroupIds ?? []),
    decision.endpointLogicalPlaceId,
    decision.nptgLocalityCode,
    decision.nptgLocalityName,
    decision.endpointStopPointId,
    ...(decision.endpointStopPointIds ?? [])
  ]).map(normal).filter(Boolean);
}

function familyLocationItems(member) {
  const destinationDecision = member?.destinationEndpointDecision ?? {};
  const endpointLabels = unique([
    destinationDecision.chosenDisplayName,
    destinationDecision.chosen,
    destinationDecision.rawEndpointText,
    member?.destination
  ]).map(normal).filter(Boolean);
  const endpointKeys = endpointLocationKeys(destinationDecision);
  const variantIdentities = (member?.variantDestinationEvidence ?? []).map(variant => ({
    label: normal(variant.destination),
    keys: unique([...(variant.endpointPlaceKeys ?? []), ...(variant.endpointStopPointIds ?? [])]).map(normal).filter(Boolean)
  }));
  const labels = unique([
    ...(member?.materialDestinationEvidence ?? []),
    ...(member?.materialAlternateDestinations ?? []),
    ...(member?.alternateDestinationNames ?? []),
    ...(member?.variantDestinationEvidence ?? []).map(variant => variant.destination),
    member?.destination,
    ...(member?.principalLocations ?? [])
  ]);
  return labels.map(label => Object.freeze({
    label,
    identityKeys: Object.freeze(endpointLabels.includes(normal(label))
      ? endpointKeys
      : variantIdentities.find(variant => variant.label === normal(label))?.keys ?? []),
    textKey: normal(label)
  }));
}

function sameFamilyLocation(left, right) {
  if (left.identityKeys.length && right.identityKeys.length) return left.identityKeys.some(key => right.identityKeys.includes(key));
  if (left.identityKeys.length || right.identityKeys.length) return false;
  return left.textKey === right.textKey;
}

function sameStructuredPlannerPlace(leftKeys = [], rightKeys = []) {
  const left = leftKeys.map(normal).filter(Boolean);
  const right = rightKeys.map(normal).filter(Boolean);
  const strong = keys => keys.filter(key => /^(?:stop-area|stop-point):/i.test(key));
  const leftStrong = strong(left), rightStrong = strong(right);
  // Exact StopArea/StopPoint evidence is authoritative.  If both sides have
  // it, only a shared canonical key proves aliasing; locality/place labels
  // cannot override a physical mismatch.
  if (leftStrong.length || rightStrong.length) {
    return leftStrong.length > 0 && rightStrong.length > 0
      && rightStrong.some(key => leftStrong.includes(key));
  }
  const leftPlace = new Set(left.filter(key => /^(?:place|place-name):/i.test(key)));
  return right.some(key => leftPlace.has(key));
}

function plannerServiceDestinationKeys(service) {
  const looksLikeDecision = service && (service.endpointStopPointId || service.primaryEndpointStopPointId || service.stopArea || service.chosenDisplayName || service.chosen);
  return endpointLocationKeys(looksLikeDecision ? service : (service?.destinationEndpointDecision ?? service?.destinationDecision ?? {}));
}

function sameCanonicalPlannerEndpoint(left, right, side = 'destination') {
  if (!left || !right) return false;
  const leftExact = hasResolvedExactEndpointEvidence(left, side);
  const rightExact = hasResolvedExactEndpointEvidence(right, side);
  if (!leftExact && !rightExact) return false;
  if (leftExact && rightExact) {
    const leftIdentity = endpointIdentity(left, side), rightIdentity = endpointIdentity(right, side);
    if (leftIdentity && rightIdentity && !leftIdentity.startsWith('source:') && leftIdentity === rightIdentity) return true;
  }
  const leftIds = new Set(serviceEndpointStopPointIds(left, side));
  return serviceEndpointStopPointIds(right, side).some(id => leftIds.has(id));
}

function plannerNaturalList(values = []) {
  const items = values.map(text).filter(Boolean);
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

function familyMemberServiceVariants(member = {}) {
  const basisStopId = text(member.frequencyBasisStopId);
  const variants = new Map();
  for (const service of member.rawServiceSummaries ?? []) {
    const origin = text(plannerOrigin(service));
    const destination = text(plannerDestination(service));
    if (!destination) continue;
    const key = `${normal(origin)}|${normal(destination)}`;
    const current = variants.get(key) ?? { origin, destination, entries: [] };
    current.entries.push(...serviceDepartureEntries(service, basisStopId).filter(entry => entry.occurrenceRole !== 'arrival'));
    variants.set(key, current);
  }
  return [...variants.values()].map(variant => {
    const entries = deduplicateDepartureEntries(variant.entries);
    return {
      ...variant,
      departureCountsByDay: Object.fromEntries(DAY_ORDER.map(day => [day, entries.filter(entry => entry.day === day).length]))
    };
  }).filter(variant => Object.values(variant.departureCountsByDay).some(count => count > 0));
}

function availabilityDetailFromCounts(counts = {}) {
  const weekdayCounts = DAY_ORDER.slice(0, 5).map(day => Number(counts[day]) || 0);
  const saturday = Number(counts.saturday) || 0;
  const sunday = Number(counts.sunday) || 0;
  const details = [];
  if (weekdayCounts.every(count => count === weekdayCounts[0]) && weekdayCounts[0] > 0) {
    details.push(`Mon-Fri: ${weekdayCounts[0]} ${weekdayCounts[0] === 1 ? 'journey' : 'journeys'}/day`);
  } else {
    for (const [index, day] of DAY_ORDER.slice(0, 5).entries()) {
      const count = weekdayCounts[index];
      if (count > 0) details.push(`${day.slice(0, 1).toUpperCase() + day.slice(1, 3)}: ${count} ${count === 1 ? 'journey' : 'journeys'}/day`);
    }
  }
  if (saturday > 0) details.push(`Sat: ${saturday} ${saturday === 1 ? 'journey' : 'journeys'}/day`);
  if (sunday > 0) details.push(`Sun: ${sunday} ${sunday === 1 ? 'journey' : 'journeys'}/day`);
  if (weekdayCounts.every(count => count === 0)) details.push('no weekday service');
  if (saturday === 0 && sunday === 0) details.push('no weekend service');
  else if (sunday === 0) details.push('no Sunday service');
  return details.join('; ');
}

function familyMemberAvailabilityNote(member = {}) {
  const terminus = member.terminusDecision;
  if (terminus?.proven
    && terminus.terminalStopPointIds?.includes(member.frequencyBasisStopId)
    && terminus.terminalSides?.includes('destination')
    && !terminus.terminalSides.includes('origin')) return 'terminating arrivals only; no departures from this stop';
  const variants = member.serviceVariants ?? familyMemberServiceVariants(member);
  const variantCounts = variants.map(variant => DAY_ORDER.map(day => variant.departureCountsByDay[day]));
  if (variants.length > 1 && variantCounts.some(counts => JSON.stringify(counts) !== JSON.stringify(variantCounts[0]))) {
    const repeatedDestinations = new Set(variants.map(variant => normal(variant.destination))
      .filter((destination, index, destinations) => destination && destinations.indexOf(destination) !== index));
    const detail = variants.map(variant => `${repeatedDestinations.has(normal(variant.destination))
      ? `from ${variant.origin || 'an unlabelled origin'} to ` : ''}${variant.destination}: ${availabilityDetailFromCounts(variant.departureCountsByDay)}`).join('; ');
    return detail;
  }
  const counts = member.departureCountsByDay ?? {};
  const weekdayCounts = DAY_ORDER.slice(0, 5).map(day => Number(counts[day]) || 0);
  const saturday = Number(counts.saturday) || 0;
  const sunday = Number(counts.sunday) || 0;
  const activeCounts = [...weekdayCounts, saturday, sunday].filter(count => count > 0);
  if (!activeCounts.length || Math.max(...activeCounts) > 6) return '';
  return availabilityDetailFromCounts(counts);
}

function familyMemberAvailabilityDiffers(member = {}, principal = {}) {
  return DAY_ORDER.some(day => Number(member.departureCountsByDay?.[day] ?? 0) !== Number(principal.departureCountsByDay?.[day] ?? 0))
    || JSON.stringify(member.calendarProfileIds ?? []) !== JSON.stringify(principal.calendarProfileIds ?? []);
}

function plannerAdditionalSentence(entries = []) {
  const grouped = new Map();
  for (const entry of entries) {
    const route = text(entry?.routeNumber);
    const locations = unique(entry?.locations ?? []);
    if (!route || !locations.length) continue;
    const current = grouped.get(route) ?? { locations: [], variantKinds: new Set(), serviceDetails: [] };
    for (const location of locations) if (!current.locations.some(existing => normal(existing) === normal(location))) current.locations.push(location);
    if (text(entry?.variantKind)) current.variantKinds.add(text(entry.variantKind));
    for (const serviceDetail of unique([...(entry?.serviceDetails ?? []), entry?.serviceDetail])) {
      if (serviceDetail && !current.serviceDetails.some(existing => normal(existing) === normal(serviceDetail))) current.serviceDetails.push(serviceDetail);
    }
    grouped.set(route, current);
  }
  const multipleEntries = grouped.size > 1;
  return [...grouped.entries()].map(([route, entry], index) => {
    const { locations, variantKinds, serviceDetails } = entry;
    const placeText = plannerNaturalList(locations);
    const detailText = serviceDetails.length ? ` (${serviceDetails.join('; ')})` : '';
    if (variantKinds.has('branch-variant') && locations.length === 1) {
      return `Some route ${route} journeys also serve ${placeText}${detailText}`;
    }
    const verb = locations.length > 1
      ? (multipleEntries ? 'also serves' : 'provides connections to')
      : (multipleEntries ? 'operates to' : 'also serves');
    const routeLabel = index === 0 ? 'Route' : 'route';
    return `${routeLabel} ${route} ${verb} ${placeText}${detailText}`;
  }).join('; ');
}

function plannerShortWorkingSentence(entries = []) {
  const grouped = new Map();
  for (const entry of entries) {
    const route = text(entry?.routeNumber);
    const location = text(entry?.location);
    const endpointRole = entry?.endpointRole === 'origin' ? 'origin' : 'destination';
    if (!route || !location) continue;
    const key = `${route}|${endpointRole}`;
    const current = grouped.get(key) ?? { route, endpointRole, locations: [] };
    const qualification = text(entry?.qualification);
    const label = `${location}${qualification ? ` (${qualification})` : ''}`;
    if (!current.locations.some(existing => normal(existing) === normal(label))) current.locations.push(label);
    grouped.set(key, current);
  }
  return [...grouped.values()].map(({ route, endpointRole, locations }) => {
    const placeText = locations.length > 1 ? `${locations.slice(0, -1).join(', ')} and ${locations.at(-1)}` : locations[0];
    return `Some route ${route} journeys operate ${endpointRole === 'origin' ? 'from' : 'to'} ${placeText}`;
  }).join('; ');
}

function humanQualification(value) {
  const raw = text(value).replace(/[.]+$/u, '');
  if (!raw) return '';
  if (/operating days could not be fully confirmed|calendar applicability is not confirmed|unresolved calendar/i.test(raw)) return 'Operating days could not be fully confirmed; check the timetable before use';
  const route = raw.match(/^Route\s+([^–-]+?)\s*[–-]\s*(.+)$/i);
  const qualifier = route ? route[2] : raw;
  if (/non[- ]school/i.test(qualifier)) return route ? `Route ${route[1].trim()} operates on non-school days only` : 'Runs on non-school days only';
  if (/\bschool(?:[- ]day)?(?: journeys)? only\b|\bschool-day\b/i.test(qualifier)) return 'School-day journeys only';
  if (/term[- ]time|term[- ]only/i.test(qualifier)) return route ? `Route ${route[1].trim()} operates during term time only` : 'Operates during term time only';
  if (/holiday/i.test(qualifier)) return route ? `Route ${route[1].trim()} operates on holidays only` : 'Operates on holidays only';
  return raw;
}

export function plannerAnnotationTaxonomy(row) {
  const additionalServices = [];
  const shortWorkings = [];
  const qualifications = [];
  const additionalServiceEntries = [];
  const shortWorkingEntries = [];
  const mainDestination = normal(row?.presentationDestination || plannerDestination(row));
  const presentationExtensionDestination = normal(row?.presentationExtensionDestination);
  const mainOrigin = normal(plannerOrigin(row) || row?.origin);
  const assessedTerminus = normal(row?.terminusDecision?.assessedPlace);
  const annotationPattern = service => unique([
    ...(service?.circularPatternStopIds?.length ? service.circularPatternStopIds : service?.routePatternStopIds ?? []),
    ...(service?.orderedPatternEndpoints ?? []),
    ...(service?.source?.orderedPatternEndpoints ?? []),
    ...(service?.routePatternStops ?? []).map(stop => typeof stop === 'string' ? stop : stop?.id || stop?.sourceId)
  ]);
  const annotationEvidenceKey = (service, route, location) => {
    const pattern = annotationPattern(service);
    const endpoint = [service?.origin, service?.destination].map(normal).filter(Boolean);
    return [route, location, pattern.length ? pattern.join('>') : endpoint.join('|')].map(normal).join('|');
  };
  const annotationPatternComplete = service => {
    return annotationPattern(service).length >= 3;
  };
  const addUnique = (target, value) => {
    const clean = text(value);
    if (clean && !target.some(existing => normal(existing) === normal(clean))) target.push(clean);
  };
  const addAdditionalEntry = (route, locations, variantKind = null, service = null, serviceDetail = '') => {
    const cleanLocations = unique(locations);
    if (!text(route) || !cleanLocations.length) return;
    const existingIndex = additionalServiceEntries.findIndex(entry => entry.routeNumber === text(route)
      && entry.locations.length === cleanLocations.length
      && entry.locations.every((location, index) => normal(location) === normal(cleanLocations[index])));
    if (existingIndex < 0) additionalServiceEntries.push(Object.freeze({
        routeNumber: text(route),
        locations: Object.freeze(cleanLocations),
        variantKind: text(variantKind) || null,
        serviceDetails: Object.freeze(text(serviceDetail) ? [text(serviceDetail)] : []),
        evidenceKey: annotationEvidenceKey(service, route, cleanLocations.join('|')),
        patternComplete: annotationPatternComplete(service),
        pattern: Object.freeze(annotationPattern(service))
      }));
    else {
      const existing = additionalServiceEntries[existingIndex];
      const serviceDetails = unique([...(existing.serviceDetails ?? []), text(serviceDetail)]);
      if ((!existing.variantKind && text(variantKind)) || serviceDetails.length !== (existing.serviceDetails?.length ?? 0)) {
        additionalServiceEntries[existingIndex] = Object.freeze({
          ...existing,
          ...( !existing.variantKind && text(variantKind) ? { variantKind: text(variantKind) } : {} ),
          serviceDetails: Object.freeze(serviceDetails)
        });
      }
    }
    addUnique(additionalServices, `${text(route)} – ${cleanLocations.join(', ')}`);
  };
  const addShortWorkingEntry = (route, location, service = null, variantKind = null, qualification = '', endpointRole = 'destination') => {
    const cleanLocation = text(location);
    if (!text(route) || !cleanLocation) return;
    const evidenceKey = annotationEvidenceKey(service, route, cleanLocation);
    const locationAliases = value => {
      const label = text(value);
      return new Set([normal(label), ...[...label.matchAll(/\(([^)]+)\)/g)].map(match => normal(match[1]))].filter(Boolean));
    };
    const aliases = locationAliases(cleanLocation);
    const existingIndex = shortWorkingEntries.findIndex(entry => entry.routeNumber === text(route)
      && (entry.evidenceKey === evidenceKey
        || [...locationAliases(entry.location)].some(alias => aliases.has(alias))));
    if (existingIndex >= 0) {
      const existing = shortWorkingEntries[existingIndex];
      const preferredLocation = cleanLocation.includes('(') && !existing.location.includes('(') ? cleanLocation : existing.location;
      if ((!existing.qualification && text(qualification)) || preferredLocation !== existing.location) {
        shortWorkingEntries[existingIndex] = Object.freeze({ ...existing, location: preferredLocation, evidenceKey: preferredLocation === cleanLocation ? evidenceKey : existing.evidenceKey, ...( !existing.qualification && text(qualification) ? { qualification: text(qualification) } : {} ) });
      }
      if (preferredLocation !== existing.location) {
        const oldLabel = `${text(route)} – ${existing.location}`;
        const oldString = shortWorkings.findIndex(value => normal(value) === normal(oldLabel));
        if (oldString >= 0) shortWorkings.splice(oldString, 1);
        addUnique(shortWorkings, `${text(route)} – ${preferredLocation}`);
      }
      return;
    }
    shortWorkingEntries.push(Object.freeze({
      routeNumber: text(route),
      location: cleanLocation,
      endpointRole,
      variantKind: text(variantKind) || null,
      qualification: text(qualification) || null,
      evidenceKey,
      patternComplete: annotationPatternComplete(service),
      pattern: Object.freeze(annotationPattern(service))
    }));
    addUnique(shortWorkings, `${text(route)} – ${cleanLocation}`);
  };
  const services = row?.rawServiceSummaries?.length ? [...row.rawServiceSummaries] : [];
  const variantRecordIds = new Set([
    ...(row?.publicServiceGroupingDecision?.shortWorkingRecordIds ?? []),
    ...(row?.publicServiceGroupingDecision?.branchVariantRecordIds ?? []),
    ...(row?.publicServiceGroupingDecision?.calendarVariantRecordIds ?? [])
  ]);
  const serviceRecordIds = service => unique([serviceIdForPlanner(service), ...(service?.sourceRecordIds ?? [])]).filter(Boolean);
  const isVariantService = service => serviceRecordIds(service).some(id => variantRecordIds.has(id));
  const isShortWorkingService = service => serviceRecordIds(service).some(id => shortWorkingRecordIds.has(id));
  const hasUnrestrictedPrincipal = services.some(service => !isVariantService(service)
    && !['school-day', 'non-school-day', 'holiday'].includes(calendarProfileFromService(service)));
  const mixedSchoolCalendar = hasSchoolAndNonSchoolProfiles(services);
  const hasFlexibleCallConnectSource = services.some(service => {
    const sourceText = [service?.operator, service?.direction, service?.origin, service?.destination,
      ...(service?.routePatternStopNames ?? []), ...(service?.routePatternStops ?? []).map(stop => typeof stop === 'string' ? stop : stop?.name ?? stop?.commonName)]
      .map(text).join(' ');
    return /callconnect/i.test(sourceText) && /demand\s+responsive\s+area/i.test(sourceText);
  });
  if (hasFlexibleCallConnectSource) addUnique(qualifications,
    'CallConnect operates flexibly; published times are notional, and journeys must be booked in advance. Check availability with the operator.');
  const shortWorkingRecordIds = new Set(row?.publicServiceGroupingDecision?.shortWorkingRecordIds ?? []);
  const variantQualificationNotes = new Set(services.filter(service => isVariantService(service))
    .flatMap(service => materialServiceNotesForService(service).map(note => materialServiceNote(note) || note)));
  const principalEndpointService = services.find(service => normal(plannerDestination(service)) === mainDestination) || services[0] || null;
  const duplicateIds = new Set(row?.publicServiceGroupingDecision?.deduplicatedSourceRecordIds ?? []);
  const principalSourceIds = new Set(services[0]?.sourceRecordIds ?? []);
  const samePhysicalJourney = services.length > 1
    && new Set(services.flatMap(service => service.sourceRecordIds ?? [service.id]).map(text).filter(Boolean)).size === 1
    && new Set(services.map(service => `${text(service.origin)}|${text(service.destination)}`)).size > 1;
  const familyRow = row?.publicRouteFamilyDecision?.state === 'proven-family' && (row?.routeNumbers?.length ?? 0) > 1;

  if (familyRow) {
    const members = [...(row.routeFamilyMembers ?? [])];
    const principal = members.find(member => text(member.routeNumber) === text(row.publicRouteFamilyDecision?.principalRouteNumber)) || members[0];
    const principalLocations = familyLocationItems(principal);
    for (const member of members.filter(candidate => candidate !== principal)) {
      const memberRoute = text(member.routeNumber || row.routeNumber);
      const uniqueLocations = familyLocationItems(member)
        .filter(location => location.textKey && location.textKey !== assessedTerminus)
        .filter(location => !principalLocations.some(principalLocation => sameFamilyLocation(location, principalLocation)))
        .map(location => location.label);
      const serviceDetail = familyMemberAvailabilityNote(member);
      if (uniqueLocations.length) addAdditionalEntry(memberRoute, uniqueLocations, null, member, serviceDetail);
      else if (serviceDetail && familyMemberAvailabilityDiffers(member, principal) && text(member.destination)) {
        addAdditionalEntry(memberRoute, [text(member.destination)], null, member, serviceDetail);
      }
      const profiles = (member.calendarProfileLabels ?? []).filter(label => label
        && !/^standard days$/i.test(label)
        && !/^calendar not confirmed$/i.test(label)
        && !/^unresolved$/i.test(label));
      for (const profile of profiles) addUnique(qualifications, `${member.routeNumber} – ${profile.toLowerCase()}`);
    }
  }

  const decisionVariants = samePhysicalJourney ? [] : (row?.publicServiceGroupingDecision?.variantDestinationEvidence ?? []);
  const mainDestinationKeys = plannerServiceDestinationKeys(row?.destinationDecision ?? row?.destinationEndpointDecision);
  for (const variant of decisionVariants) {
    if (presentationExtensionDestination && normal(variant.destination) === presentationExtensionDestination) continue;
    const idSet = new Set(variant.sourceRecordIds ?? []);
    if ([...idSet].some(id => principalSourceIds.has(id))) continue;
    if (variant.sourceRecordIds?.length && [...idSet].every(id => duplicateIds.has(id))) continue;
    const service = services.find(candidate => [...idSet].includes(serviceIdForPlanner(candidate))
      || (candidate.sourceRecordIds ?? []).some(sourceId => idSet.has(sourceId)))
      || services.find(candidate => text(candidate.routeNumber) === text(variant.routeNumber) && normal(plannerDestination(candidate)) === normal(variant.destination));
    const destination = plannerDestination(service)
      || (/^(?:destination not supplied|destination not resolved)$/i.test(text(variant.destination)) ? '' : text(variant.destination));
    const origin = text(plannerOrigin(service));
    const route = text(variant.routeNumber || service?.routeNumber || row.routeNumber);
    if (!destination && !origin) continue;
    const variantKeys = unique([...(variant.endpointPlaceKeys ?? []), ...(variant.endpointStopPointIds ?? []), ...plannerServiceDestinationKeys(service)]);
    const sameMainPlace = destination && (sameCanonicalPlannerEndpoint(service, principalEndpointService)
      || sameStructuredPlannerPlace(mainDestinationKeys, variantKeys));
    const shortWorkingVariant = variant.kind === 'short-working' || isShortWorkingService(service);
    const variantOnlyQualification = hasUnrestrictedPrincipal && isVariantService(service);
    // A qualification attached to the explicitly identified short-working
    // entry describes that entry only. Keep it even when the route's wider
    // calendar population is mixed; suppressing it here loses useful scope.
    const scopedQualification = shortWorkingVariant
      ? variantCalendarQualification(service)
      : (!mixedSchoolCalendar && variantOnlyQualification ? variantCalendarQualification(service) : '');
    if ((shortWorkingVariant && origin && normal(origin) !== mainOrigin)
      || (origin && normal(destination) === mainDestination && normal(origin) !== mainOrigin)) {
      const location = origin || destination;
       addShortWorkingEntry(route, location, service, shortWorkingVariant ? 'short-working' : variant.kind, scopedQualification, 'origin');
    } else if (shortWorkingVariant && destination && !sameMainPlace && normal(destination) !== mainDestination && normal(destination) !== assessedTerminus) {
       addShortWorkingEntry(route, destination, service, 'short-working', scopedQualification);
    } else if (destination && !sameMainPlace && normal(destination) !== mainDestination && normal(destination) !== assessedTerminus) {
       addAdditionalEntry(route, [destination], variant.kind, service);
    }
    const qualification = mixedSchoolCalendar || shortWorkingVariant || variantOnlyQualification ? '' : variantCalendarQualification(service);
    if (qualification) addUnique(qualifications, `${route} – ${qualification}`);
  }

  if (!familyRow && !samePhysicalJourney) {
    const shortWorkingSourceIds = new Set(row?.publicServiceGroupingDecision?.shortWorkingRecordIds ?? []);
    for (const service of services) {
      const id = serviceIdForPlanner(service);
      if (!id || duplicateIds.has(id)) continue;
      if ((service.sourceRecordIds ?? []).some(sourceId => principalSourceIds.has(sourceId)) && service !== services[0]) continue;
      const destination = plannerDestination(service);
      if (presentationExtensionDestination && normal(destination) === presentationExtensionDestination) continue;
      const origin = plannerOrigin(service);
      if (!destination && !origin) continue;
      const originDiffers = origin && normal(origin) !== mainOrigin;
      const route = service.routeNumber || row.routeNumber;
      const serviceKeys = plannerServiceDestinationKeys(service);
      const sameMainPlace = destination && (sameCanonicalPlannerEndpoint(service, principalEndpointService)
        || sameStructuredPlannerPlace(mainDestinationKeys, serviceKeys));
      const knownShortWorking = serviceRecordIds(service).some(id => shortWorkingSourceIds.has(id));
      const variantOnlyQualification = hasUnrestrictedPrincipal && isVariantService(service);
      const scopedQualification = knownShortWorking
        ? variantCalendarQualification(service)
        : (!mixedSchoolCalendar && variantOnlyQualification ? variantCalendarQualification(service) : '');
      if (knownShortWorking && originDiffers && destination && (normal(destination) === mainDestination || sameMainPlace)) {
         addShortWorkingEntry(route, origin, service, null, scopedQualification, 'origin');
      }
      else if (knownShortWorking && destination && normal(destination) !== mainDestination && !sameMainPlace && normal(destination) !== assessedTerminus) {
         addShortWorkingEntry(route, destination, service, 'short-working', scopedQualification);
      }
      else if (originDiffers && destination && (normal(destination) === mainDestination || sameMainPlace)) {
         addShortWorkingEntry(route, origin, service, null, '', 'origin');
      }
      else if (destination && !sameMainPlace && normal(destination) !== mainDestination && normal(destination) !== assessedTerminus) {
         addAdditionalEntry(route, [destination], null, service);
      }
      const qualification = mixedSchoolCalendar || knownShortWorking || variantOnlyQualification ? '' : variantCalendarQualification(service);
      if (qualification) addUnique(qualifications, `${service.routeNumber || row.routeNumber} – ${qualification}`);
    }
    // Preserve material alternate destinations even when the source-record
    // identity filter above correctly suppresses a duplicate service record.
    // The structured annotation is the single planner-facing display; the
    // legacy routeGroupNote remains only as an audit/backward-compatibility
    // field for older callers.
    for (const destination of unique([
      ...(row.materialAlternateDestinations ?? []),
      ...(row.alternateDestinationNames ?? []),
      ...services.map(service => plannerDestination(service))
    ])) {
      if (presentationExtensionDestination && normal(destination) === presentationExtensionDestination) continue;
      const matchingVariant = decisionVariants.find(variant => normal(variant.destination) === normal(destination));
      const matchingService = services.find(service => normal(plannerDestination(service)) === normal(destination));
      const candidateKeys = matchingVariant
        ? unique([...(matchingVariant.endpointPlaceKeys ?? []), ...(matchingVariant.endpointStopPointIds ?? [])])
        : plannerServiceDestinationKeys(matchingService);
      const sameMainPlace = sameCanonicalPlannerEndpoint(matchingService, principalEndpointService)
        || sameStructuredPlannerPlace(mainDestinationKeys, candidateKeys);
      const isShortVariant = matchingVariant?.kind === 'short-working'
        || (matchingService?.sourceRecordIds ?? []).some(sourceId => (row?.publicServiceGroupingDecision?.shortWorkingRecordIds ?? []).includes(sourceId));
      if (isShortVariant && normal(destination) !== mainDestination && !sameMainPlace && normal(destination) !== assessedTerminus) {
         addShortWorkingEntry(row.routeNumber, destination, matchingService, 'short-working');
      }
      else if (!sameMainPlace && normal(destination) !== mainDestination && normal(destination) !== assessedTerminus) {
         addAdditionalEntry(row.routeNumber, [destination], matchingVariant?.kind, matchingService);
      }
    }
  }

  const rowQualification = materialServiceNote(row?.serviceNote);
  if (rowQualification && !(hasUnrestrictedPrincipal && variantQualificationNotes.has(rowQualification))
    && !(row?.hasSeparateTimetablePair && /^(?:School-day journeys only\.|School days only\.|Non-school days only\.|Term-time service\.)$/i.test(rowQualification))
    && /school|term(?:[- ]time|[- ]only)|non-school|circular|holiday|calendar|operating days could not be fully confirmed/i.test(rowQualification)
    && rowQualification.toLowerCase() !== SCHOOL_HOLIDAY_VARIATION_NOTE.toLowerCase()
    && !/circular service/i.test(rowQualification)
    && !qualifications.some(existing => normal(existing).includes(normal(rowQualification)))) addUnique(qualifications, rowQualification);
  const shortLocation = value => text(value).replace(/^[^–-]+[–-]\s*/u, '');
  const retainedShortWorkingEntries = presentationExtensionDestination
    ? shortWorkingEntries.filter(entry => normal(entry.location) !== presentationExtensionDestination)
    : shortWorkingEntries;
  const compactShortWorkings = shortWorkings.filter(candidate => (!presentationExtensionDestination || normal(shortLocation(candidate)) !== presentationExtensionDestination)
    && !shortWorkings.some(other => other !== candidate
    && normal(shortLocation(other)).includes(normal(shortLocation(candidate)))));
  // One ordered-pattern evidence item can have only one semantic display.
  // Distinct patterns retain separate keys, so a real branch and a real short
  // working may still coexist in the same public route row.
  const annotationLabel = (route, location) => `${normal(route)}|${normal(location)}`;
  const additionalEvidenceKeys = new Set(additionalServiceEntries.map(entry => entry.evidenceKey).filter(Boolean));
  const additionalLabels = new Set(additionalServiceEntries.flatMap(entry => entry.locations.map(location => annotationLabel(entry.routeNumber, location))));
  const shortWorkingWins = new Set(retainedShortWorkingEntries.filter(entry => {
    const sameLabel = additionalLabels.has(annotationLabel(entry.routeNumber, entry.location));
    if (!sameLabel) return false;
    const additional = additionalServiceEntries.find(candidate => candidate.routeNumber === entry.routeNumber
      && candidate.locations.some(location => normal(location) === normal(entry.location)));
    if (!additional) return false;
    if (additionalEvidenceKeys.has(entry.evidenceKey)) return entry.variantKind === 'short-working';
    const strictContained = entry.pattern.length >= 2
      && additional.pattern.length > entry.pattern.length
      && strictSubsequence(entry.pattern, additional.pattern);
    return strictContained;
  }).map(entry => annotationLabel(entry.routeNumber, entry.location)));
  const exclusiveAdditionalServiceEntries = additionalServiceEntries
    .map(entry => Object.freeze({
      ...entry,
      locations: Object.freeze(entry.locations.filter(location => !shortWorkingWins.has(annotationLabel(entry.routeNumber, location))))
    }))
    .filter(entry => entry.locations.length);
  const exclusiveShortWorkingEntries = retainedShortWorkingEntries.filter(entry => {
    if (shortWorkingWins.has(annotationLabel(entry.routeNumber, entry.location))) return true;
    if (additionalEvidenceKeys.has(entry.evidenceKey)) return false;
    return !additionalLabels.has(annotationLabel(entry.routeNumber, entry.location));
  });
  const notes = Object.freeze({
    terminus: row?.terminusDecision?.proven && row.terminusDecision.terminalSides?.includes('origin')
      ? text(row.terminusDecision.assessedPlace) || null : null,
    additionalServices: exclusiveAdditionalServiceEntries.length ? plannerAdditionalSentence(exclusiveAdditionalServiceEntries) : null,
    additionalServiceEntries: Object.freeze(exclusiveAdditionalServiceEntries),
    shortWorkings: exclusiveShortWorkingEntries.length ? plannerShortWorkingSentence(exclusiveShortWorkingEntries) : (exclusiveAdditionalServiceEntries.length ? null : (compactShortWorkings.length ? compactShortWorkings.join('; ') : null)),
    shortWorkingEntries: Object.freeze(exclusiveShortWorkingEntries),
    serviceQualification: qualifications.length ? qualifications.join('; ') : null,
    circularService: plannerCircularWording(row?.circularServiceDecision),
    reviewNote: row?.unresolvedPublicIdentity
      ? 'Destination requires review before formal use.'
      : row?.operatingPeriodReviewRequired ? 'Operating-period evidence requires review before formal use.' : null
  });
  return notes;
}

function formattedPlannerAnnotations(notes = {}) {
  const sentence = value => text(value).replace(/[.]+$/u, '');
  const qualificationText = notes.serviceQualification && /operating days could not be fully confirmed/i.test(notes.serviceQualification)
    ? humanQualification(notes.serviceQualification)
    : notes.serviceQualification?.split(';').map(humanQualification).filter(Boolean).join('; ');
  return [
    notes.terminus ? `Route terminus: ${sentence(notes.terminus)}.` : null,
    notes.additionalServices ? `Additional services: ${sentence(notes.additionalServices)}.` : null,
    notes.shortWorkings ? `Short workings: ${sentence(notes.shortWorkings)}.` : null,
    qualificationText ? `Service note: ${sentence(qualificationText)}.` : null,
    notes.circularService ? `Circular service: ${notes.circularService.replace(/\.$/, '')}.` : null,
    notes.reviewNote ? `Review note: ${notes.reviewNote}` : null
  ].filter(Boolean);
}

function legacyVariantDestinations(group) {
  const headlineDestinations = new Set(group.map(({ row }) => normal(plannerDestination(row))));
  const sourceServices = group.flatMap(({ row }) => row.rawServiceSummaries ?? []);
  const alternatives = destinationNames([
    ...sourceServices.map(service => plannerDestination(service)),
    ...group.flatMap(({ row }) => row.alternateDestinationNames ?? [])
  ].filter(destination => !headlineDestinations.has(normal(destination))));
  const terminalVariant = sourceServices.find(service => {
    const destination = plannerDestination(service);
    const patternNames = orderedPatternNames(service);
    return destination && !headlineDestinations.has(normal(destination)) && patternNames.at(-1)
      && normal(destination) === normal(patternNames.at(-1));
  });
  if (terminalVariant) {
    const terminalDestination = plannerDestination(terminalVariant);
    const index = alternatives.findIndex(destination => normal(destination) === normal(terminalDestination));
    if (index > 0) alternatives.unshift(...alternatives.splice(index, 1));
  }
  const hubAlternative = alternatives.find(destination => /\b(?:bus|coach)\s+station\b|\binterchange\b|\bterminal\b/i.test(destination));
  if (hubAlternative) {
    const index = alternatives.indexOf(hubAlternative);
    if (index > 0) alternatives.unshift(...alternatives.splice(index, 1));
  }
  return { alternatives, origins: originVariantNames(sourceServices, group) };
}

function legacyVariantCompatibilityNote(group) {
  const { alternatives, origins } = legacyVariantDestinations(group);
  const originNote = origins.length === 1 ? ` from ${origins[0]}` : origins.length > 1 ? ` from ${origins.slice(0, -1).join(', ')} and ${origins.at(-1)}` : '';
  if (alternatives.length === 1) return `Additional variants and short workings operate, including journeys${originNote} towards ${alternatives[0]}.`;
  if (alternatives.length > 1) return `Additional variants and short workings operate, including journeys${originNote} towards ${alternatives.slice(0, -1).join(', ')} and ${alternatives.at(-1)}.`;
  if (origins.length) return `Additional variants and short workings operate, including journeys from ${origins.join(' and ')}.`;
  return 'Additional short workings and timetable variants operate.';
}

function combineIntermediatePatternNotes(notes = []) {
  const pattern = /^Intermediate stop patterns vary, including (.+)\.$/i;
  const matches = notes.map(note => ({ note, match: text(note).match(pattern) })).filter(item => item.match);
  if (matches.length < 2) return notes;
  const combined = `Intermediate stop patterns vary, including ${unique(matches.map(item => item.match[1])).join('; ')}.`;
  const first = notes.indexOf(matches[0].note);
  const filtered = notes.filter(note => !matches.some(item => item.note === note));
  filtered.splice(Math.min(first, filtered.length), 0, combined);
  return filtered;
}

function attachRouteNotes(rows) {
  const prepared = rows.map(row => Object.freeze({ ...row, plannerNotes: plannerAnnotationTaxonomy(row) }));
  const groups = new Map();
  prepared.forEach((row, index) => { const key = row.publicRouteFamilyKey || row.routeGroupKey; if (!groups.has(key)) groups.set(key, []); groups.get(key).push({ row, index }); });
  const notesFor = row => {
    const qualifications = new Set(text(row?.plannerNotes?.serviceQualification).split(';').map(value => normal(value)));
    const notes = unique(text(row.serviceNote).split(/(?<=[.!?])\s+(?=[A-Z])/u).map(materialServiceNote).filter(Boolean))
      .filter(note => !qualifications.has(normal(note)))
      .filter(note => !(row?.hasSeparateTimetablePair && /^(?:School-day journeys only\.|School days only\.|Non-school days only\.|Term-time service\.)$/i.test(note)));
    return combineIntermediatePatternNotes(notes);
  };
  const structuredQualification = note => /school[- ]?days?|term[- ]time|non[- ]school|holiday|operating days could not be fully confirmed/i.test(text(note));
  const sharedTaxonomy = new Set(['School-day journeys only.', 'School days only.', 'Term-time service.', 'Non-school days only.', 'Circular service.']);
  const updates = new Map();
  for (const group of groups.values()) {
    const principalDestinations = new Set(group.flatMap(({ row }) => [
      plannerDestination(row), row?.destinationDecision?.chosenDisplayName, row?.destinationEndpointDecision?.chosenDisplayName,
      row?.presentationExtensionDestination
    ]).map(normal).filter(Boolean));
    const notesForRow = row => {
      const notes = row.plannerNotes ?? {};
      const entries = (notes.additionalServiceEntries ?? []).map(entry => ({
        ...entry,
        locations: (entry.locations ?? []).filter(location =>
          (Boolean(entry.serviceDetails?.length) && row.publicRouteFamilyDecision?.state === 'proven-family')
          || !principalDestinations.has(normal(location)))
      })).filter(entry => entry.locations.length);
      const shortWorkingEntries = (notes.shortWorkingEntries ?? []).filter(entry => !principalDestinations.has(normal(entry.location)));
      return Object.freeze({
        ...notes,
        additionalServiceEntries: Object.freeze(entries.map(entry => Object.freeze(entry))),
        additionalServices: entries.length ? plannerAdditionalSentence(entries) : null,
        shortWorkingEntries: Object.freeze(shortWorkingEntries),
        shortWorkings: shortWorkingEntries.length ? plannerShortWorkingSentence(shortWorkingEntries) : null
      });
    };
    const rowNotes = group.map(({ row }) => notesFor(row));
    const shared = [...sharedTaxonomy].filter(note => rowNotes.length > 1 && rowNotes.every(notes => notes.includes(note)));
    const familyRow = group.length === 1 && group[0].row.publicRouteFamilyDecision?.state === 'proven-family';
    const samePhysicalGroup = group.some(({ row }) => {
      const sourceIds = (row.rawServiceSummaries ?? []).flatMap(service => service.sourceRecordIds ?? [service.id]).map(text).filter(Boolean);
      return sourceIds.length > 1
        && new Set(sourceIds).size === 1
        && new Set((row.rawServiceSummaries ?? []).map(service => `${text(service.origin)}|${text(service.destination)}`)).size > 1;
    });
    const hasVariant = !samePhysicalGroup && (
      (!familyRow && group.some(({ row }) => row.routeVariantNote))
    );
    let routeNotes = [...shared];
    const taxonomyNotes = unique(group.flatMap(({ row }) => formattedPlannerAnnotations(notesForRow(row))));
    const detailedAdditional = group.some(({ row }) => Boolean(notesForRow(row).additionalServices));
    const hasShortWorkingTaxonomy = group.some(({ row }) => row.plannerNotes?.shortWorkings);
    let legacyAdditionalServices = [];
    if (detailedAdditional && !hasShortWorkingTaxonomy && !familyRow) {
      // The structured planner annotation is now the public wording. Keep
      // the legacy compatibility field available to callers, but do not add
      // raw destination lists or the generic "additional variants" banner.
      routeNotes.push(...taxonomyNotes.filter(note => !shared.some(sharedNote => normal(note).includes(normal(sharedNote)))));
    }
    else if (taxonomyNotes.length) routeNotes.push(...taxonomyNotes.filter(note => !shared.some(sharedNote => normal(note).includes(normal(sharedNote)))));
    else if (hasVariant) {
      const attributedVariantNotes = unique(group.map(({ row }) => row.routeVariantNote));
      if (attributedVariantNotes.length) routeNotes.push(...attributedVariantNotes);
      else routeNotes.push('Additional short workings and timetable variants operate.');
    }
    const mergedAdditionalServiceEntries = [];
    const mergedShortWorkingEntries = [];
    const mergedQualifications = [];
    const mergeEntry = (target, entry) => {
      const route = text(entry?.routeNumber);
      const location = text(entry?.location);
      const locations = unique(entry?.locations ?? []);
      const signature = `${route}|${location}|${locations.join('|')}`;
      if (!route || (!location && !locations.length)) return;
      const existingIndex = target.findIndex(existing => existing.__signature === signature);
      if (existingIndex < 0) {
        target.push({ ...entry, __signature: signature });
        return;
      }
      // Same route and endpoint can be contributed by more than one planner
      // row. Preserve the strongest scoped annotation instead of letting an
      // earlier unqualified copy mask a later qualified short-working.
      const existing = target[existingIndex];
      target[existingIndex] = {
        ...existing,
        serviceDetails: Object.freeze(unique([...(existing.serviceDetails ?? []), ...(entry.serviceDetails ?? [])])),
        ...(!existing.qualification && entry.qualification ? { qualification: entry.qualification } : {}),
        ...(existing.variantKind !== 'short-working' && entry.variantKind === 'short-working' ? { variantKind: 'short-working' } : {}),
        ...(!existing.patternComplete && entry.patternComplete ? { patternComplete: true, pattern: entry.pattern } : {})
      };
    };
    group.forEach(({ row }) => {
      (notesForRow(row).additionalServiceEntries ?? []).forEach(entry => mergeEntry(mergedAdditionalServiceEntries, entry));
      (notesForRow(row).shortWorkingEntries ?? []).forEach(entry => mergeEntry(mergedShortWorkingEntries, entry));
      text(row.plannerNotes?.serviceQualification).split(';').map(text).filter(Boolean).forEach(qualification => {
        if (!mergedQualifications.some(existing => normal(existing) === normal(qualification))) mergedQualifications.push(qualification);
      });
    });
    // Preserve the historical compatibility note for mixed legacy rows while
    // keeping the structured planner taxonomy exclusive.  The public Browser
    // and Word annotations use plannerNotes; routeGroupNote remains an audit
    // field for callers that still expect one consolidated Additional sentence.
    if (detailedAdditional && hasShortWorkingTaxonomy && !familyRow) {
      const legacyEntries = [
        ...mergedAdditionalServiceEntries,
        ...mergedShortWorkingEntries.map(entry => ({ ...entry, locations: [entry.location] }))
      ];
      const legacySentence = plannerAdditionalSentence(legacyEntries);
      routeNotes = routeNotes.filter(note => !/^Short workings:/i.test(note) && !/^Additional services:/i.test(note));
      if (legacySentence) routeNotes.push(`Additional services: ${legacySentence}.`);
    }
    const mergedPlannerNotes = position => {
      if (position !== group.length - 1) return null;
      const row = group.at(-1).row;
      const additionalEntries = mergedAdditionalServiceEntries.map(({ __signature, ...entry }) => entry);
      const shortEntries = mergedShortWorkingEntries.map(({ __signature, ...entry }) => entry);
      const additionalEvidenceKeys = new Set(additionalEntries.map(entry => entry.evidenceKey).filter(Boolean));
      const additionalLabels = new Set(additionalEntries.flatMap(entry => entry.locations.map(location => `${normal(entry.routeNumber)}|${normal(location)}`)));
      const exclusiveShortEntries = shortEntries.filter(entry => {
        if (additionalEvidenceKeys.has(entry.evidenceKey)) return false;
        const sameLabel = additionalLabels.has(`${normal(entry.routeNumber)}|${normal(entry.location)}`);
        if (!sameLabel) return true;
        const additional = additionalEntries.find(candidate => candidate.routeNumber === entry.routeNumber
          && candidate.locations.some(location => normal(location) === normal(entry.location)));
        return Boolean(entry.patternComplete && additional?.patternComplete);
      });
      return Object.freeze({
        ...notesForRow(row),
        additionalServices: additionalEntries.length ? plannerAdditionalSentence(additionalEntries) : notesForRow(row).additionalServices || null,
        additionalServiceEntries: Object.freeze(additionalEntries),
        shortWorkings: exclusiveShortEntries.length ? plannerShortWorkingSentence(exclusiveShortEntries) : (additionalEntries.length ? null : notesForRow(row).shortWorkings || null),
        shortWorkingEntries: Object.freeze(exclusiveShortEntries),
        serviceQualification: mergedQualifications.length ? mergedQualifications.join('; ') : row.plannerNotes?.serviceQualification || null
      });
    };
    group.forEach(({ row, index }, position) => {
      const remainingNotes = notesFor(row).filter(note => !shared.includes(note)
        && !/^Circular service\.$/i.test(note)
        && !(row.plannerNotes?.serviceQualification && structuredQualification(note)
          && /operating days could not be fully confirmed/i.test(note)));
      const plannerNotes = mergedPlannerNotes(position) || (position === group.length - 1 && legacyAdditionalServices.length
        ? Object.freeze({
          ...row.plannerNotes,
          additionalServices: unique([
            ...(text(row.plannerNotes?.additionalServices).split(';').map(text).filter(Boolean)),
            ...legacyAdditionalServices
          ]).join('; ')
        })
        : row.plannerNotes);
      updates.set(index, { serviceNote: remainingNotes.join(' '), plannerNotes, routeGroupNote: position === group.length - 1 ? routeNotes.join(' ') || null : null });
    });
  }
  return prepared.map((row, index) => Object.freeze({ ...row, ...(updates.get(index) ?? { routeGroupNote: null }) }));
}

function rowSourceRecords(row) {
  return row?.plannerServiceGroup?.services ?? row?.services ?? [];
}

function rowEndpointNames(row, side) {
  return unique(rowSourceRecords(row).flatMap(service => [
    service?.[`${side}EndpointDecision`]?.chosenDisplayName,
    service?.[`${side}EndpointDecision`]?.chosen,
    service?.[side]
  ]).map(text).filter(value => value && !/^(?:origin|destination) not supplied|destination not resolved$/i.test(value)));
}

function exactDepartureAnchor(row, stopId) {
  if (!stopId) return false;
  return rowSourceRecords(row).some(service => {
    const ids = explicitPattern(service);
    return ids[0] === stopId
      && (text(service.frequencyBasisStopId) === stopId
        || (service.stopIds ?? service.assessedStops ?? []).map(text).includes(stopId));
  });
}

function exactArrivalTerminalAnchor(row, stopId) {
  if (!stopId) return false;
  return rowSourceRecords(row).some(service => {
    const ids = explicitPattern(service);
    return ids.at(-1) === stopId
      && (text(service.frequencyBasisStopId) === stopId
        || (service.stopIds ?? service.assessedStops ?? []).map(text).includes(stopId));
  });
}

function activeLogicalStopGroups(stops, stopId) {
  const stop = (stops ?? []).find(candidate => text(candidate?.id || candidate?.sourceId) === stopId);
  return unique((stop?.logicalGroupRefs ?? [])
    .filter(ref => text(ref?.source).toLowerCase() === 'naptan'
      && text(ref?.status).toLowerCase() === 'active'
      && ref?.targetExists === true)
    .map(ref => ref?.id));
}

function sameProvenTerminalGroup(firstStopId, secondStopId, stops) {
  if (firstStopId && firstStopId === secondStopId) return { sameStopPoint: true, groupIds: [] };
  const right = new Set(activeLogicalStopGroups(stops, secondStopId));
  const groupIds = activeLogicalStopGroups(stops, firstStopId).filter(id => right.has(id));
  return groupIds.length ? { sameStopPoint: false, groupIds } : null;
}

function pairedReciprocalTerminusDeparture(departing, arriving, stops = []) {
  if (!departing || !arriving || departing === arriving) return false;
  if (text(departing.routeNumber).toUpperCase() !== text(arriving.routeNumber).toUpperCase()) return false;
  const arrivalStopId = text(arriving.frequencyBasisStopId || arriving.servedAtStopId);
  const departureStopId = text(departing.frequencyBasisStopId || departing.servedAtStopId);
  const terminalGroup = sameProvenTerminalGroup(arrivalStopId, departureStopId, stops);
  if (!terminalGroup || !exactDepartureAnchor(departing, departureStopId) || !exactArrivalTerminalAnchor(arriving, arrivalStopId)) return false;
  const arrivalServices = rowSourceRecords(arriving);
  const departureServices = rowSourceRecords(departing);
  const hasCompatibleOperator = departureServices.some(outbound => arrivalServices.some(inbound => operatorFamilyCompatible(outbound, inbound)));
  if (!hasCompatibleOperator) return false;
  const originNames = new Set(rowEndpointNames(arriving, 'origin').map(normal));
  const reciprocalDestination = rowEndpointNames(departing, 'destination').some(name => originNames.has(normal(name)));
  const exactEndpointIdentity = departureServices.some(outbound => arrivalServices.some(inbound => {
    return hasResolvedExactEndpointEvidence(outbound, 'destination')
      && endpointIdentity(outbound, 'destination') === endpointIdentity(inbound, 'origin');
  }));
  return reciprocalDestination || exactEndpointIdentity
    ? Object.freeze({ arrivalStopId, departureStopId, sameStopPoint: terminalGroup.sameStopPoint, groupIds: terminalGroup.groupIds, reciprocalEndpoint: true })
    : false;
}

function promotePairedDepartureRows(rows, stops = []) {
  const pairedArrivals = new Map();
  const pairedDepartures = new Map();
  for (let arrivalIndex = 0; arrivalIndex < rows.length; arrivalIndex += 1) {
    const arriving = rows[arrivalIndex];
    const arrivalAlreadyProven = arriving.terminusDecision?.proven
      && arriving.terminusDecision.presentation === 'arrival-only-suppress';
    // Pairing may extend an existing physical-stop proof across a logical
    // StopArea. For an unproven arrival, only distinct StopPoints in a shared
    // active group can add the missing terminal proof; reciprocal labels at
    // the same StopPoint alone must not remove an ordinary opposite direction.
    if (arriving.terminusDecision?.status === 'through-service') continue;
    for (let departureIndex = 0; departureIndex < rows.length; departureIndex += 1) {
      if (arrivalIndex === departureIndex) continue;
      const departing = rows[departureIndex];
      if (departing.terminusDecision?.status === 'through-service') continue;
      const evidence = pairedReciprocalTerminusDeparture(departing, arriving, stops);
      if (!evidence) continue;
      if (!arrivalAlreadyProven && evidence.sameStopPoint) continue;
      pairedArrivals.set(arrivalIndex, [...(pairedArrivals.get(arrivalIndex) ?? []), { row: departing, evidence }]);
      pairedDepartures.set(departureIndex, [...(pairedDepartures.get(departureIndex) ?? []), { row: arriving, evidence }]);
    }
  }
  if (!pairedArrivals.size) return rows;
  return rows.map(row => {
    const rowIndex = rows.indexOf(row);
    const arrivingPairs = pairedArrivals.get(rowIndex) ?? [];
    const departingPairs = pairedDepartures.get(rowIndex) ?? [];
    if (!arrivingPairs.length && !departingPairs.length) return row;
    if (row.terminusDecision?.proven) {
      if (row.terminusDecision.presentation !== 'arrival-only-suppress' || !arrivingPairs.length) return row;
      const groupPairs = arrivingPairs.filter(pair => pair.evidence.groupIds.length);
      const canonicalPlace = groupPairs.map(pair => text(pair.row.terminusDecision?.assessedPlace))
        .find(value => value && !/^bus station$/i.test(value));
      if (!canonicalPlace || canonicalPlace === row.terminusDecision.assessedPlace) return row;
      const terminusDecision = Object.freeze({
        ...row.terminusDecision,
        assessedPlace: canonicalPlace,
        note: `${canonicalPlace} is the route terminus.`,
        evidence: Object.freeze({
          ...(row.terminusDecision.evidence ?? {}),
          pairedDepartureSourceRecordIds: Object.freeze(groupPairs.flatMap(pair => pair.row.sourceRecordIds ?? [])),
          activeNaPTANLogicalGroupIds: Object.freeze(unique(groupPairs.flatMap(pair => pair.evidence.groupIds)))
        })
      });
      return Object.freeze({ ...row, terminusDecision });
    }
    if (!arrivingPairs.length && row.terminusDecision?.proven
      && row.terminusDecision.presentation === 'departing-only') return row;
    const proofPairs = [...arrivingPairs, ...departingPairs];
    const primaryPair = proofPairs[0];
    const stopIds = unique(proofPairs.flatMap(pair => [pair.evidence.arrivalStopId, pair.evidence.departureStopId]));
    const groupIds = unique(proofPairs.flatMap(pair => pair.evidence.groupIds));
    const groupStop = (stops ?? []).find(stop => stopIds.includes(text(stop?.id || stop?.sourceId)));
    const fallbackPlace = [groupStop?.logicalGroupName, groupStop?.stopAreaName, groupStop?.stopArea?.name,
      groupStop?.name && groupStop?.locality ? `${groupStop.locality} ${groupStop.name}` : groupStop?.name]
      .map(text).find(Boolean);
    const pairedTerminalPlace = proofPairs.map(pair => text(pair.row.terminusDecision?.assessedPlace))
      .find(value => value && !/^bus station$/i.test(value));
    const logicalGroupPlace = groupIds.length ? pairedTerminalPlace || fallbackPlace : '';
    const place = text(logicalGroupPlace || row.terminusDecision?.assessedPlace
      || primaryPair.row.terminusDecision?.assessedPlace || 'assessed bus station');
    const existing = row.terminusDecision ?? {};
    if (arrivingPairs.length) {
      const arrivalEvidence = unique([
        ...(existing.arrivalEvidence ?? []),
        ...row.sourceRecordIds ?? [],
        ...arrivingPairs.flatMap(pair => pair.row.sourceRecordIds ?? [])
      ]);
      const terminusDecision = Object.freeze({
        ...existing, type: 'TerminusDecision', status: 'proven-terminus', presentation: 'arrival-only-suppress',
        proven: true, assessedPlace: place, terminalSides: Object.freeze(['destination']),
        terminalStopPointIds: Object.freeze(unique([...(existing.terminalStopPointIds ?? []), ...stopIds])),
        arrivalEvidence: Object.freeze(arrivalEvidence), departureEvidence: Object.freeze([]),
        reason: 'The exact ordered arrival ends at a StopPoint in an active NaPTAN logical StopArea shared with the reciprocal departing pattern; no onward call follows that terminal.',
        note: `${place} is the route terminus.`,
        evidence: Object.freeze({ ...(existing.evidence ?? {}), pairedDepartureSourceRecordIds: Object.freeze(arrivingPairs.flatMap(pair => pair.row.sourceRecordIds ?? [])), activeNaPTANLogicalGroupIds: Object.freeze(groupIds), exactArrivalStopPointAnchor: primaryPair.evidence.arrivalStopId })
      });
      return Object.freeze({ ...row, terminusDecision });
    }
    const arrivalIds = unique([
      ...(existing.arrivalEvidence ?? []),
      ...departingPairs.flatMap(pair => pair.row.terminusDecision?.arrivalEvidence ?? []),
      ...departingPairs.flatMap(pair => pair.row.sourceRecordIds ?? [])
    ]);
    const stopId = text(row.frequencyBasisStopId || row.servedAtStopId);
    const terminusDecision = Object.freeze({
      ...existing,
      type: 'TerminusDecision',
      status: 'proven-terminus',
      presentation: 'departing-only',
      proven: true,
      assessedPlace: place,
      terminalSides: Object.freeze(['origin']),
      terminalStopPointIds: Object.freeze(unique([...(row.terminusDecision?.terminalStopPointIds ?? []), stopId])),
      arrivalEvidence: Object.freeze(arrivalIds),
      departureEvidence: Object.freeze(unique([...(row.sourceRecordIds ?? []), ...(existing.departureEvidence ?? [])])),
      reason: 'The departing ordered pattern starts at the exact assessed StopPoint in an active NaPTAN logical StopArea shared with the paired arrival, and its destination reciprocates the arrival origin.',
      note: `${place} is the route terminus.`,
      evidence: Object.freeze({
        ...(existing.evidence ?? {}),
        pairedArrivalSourceRecordIds: Object.freeze(departingPairs.flatMap(pair => pair.row.sourceRecordIds ?? [])),
        activeNaPTANLogicalGroupIds: Object.freeze(groupIds),
        exactDepartingStopPointAnchor: stopId
      })
    });
    return Object.freeze({ ...row, terminusDecision });
  });
}

export function foldLowVolumeContainedPlannerRows(rows = []) {
  const output = [...rows];
  const patternFor = row => row?.publicServiceGroupingDecision?.principalPattern?.orderedRoutePatternStopIds ?? [];
  const hasOneTripDay = row => (row?.typicalFrequencyLines ?? []).some(line => /\b1\s+journey\s*\/\s*day\b/i.test(text(line)));
  const hasRegularService = row => (row?.typicalFrequencyLines ?? []).some(line => /\b(?:every|typically every|approx\. every)\s*~?\s*\d+\s*(?:-|–|to\s*)?\d*\s*mins?\b/i.test(text(line)));
  const commonPrefixLength = (left, right) => {
    let index = 0;
    while (index < left.length && index < right.length && left[index] === right[index]) index += 1;
    return index;
  };
  for (const shortRow of rows) {
    if (!hasOneTripDay(shortRow)) continue;
    const shortPattern = patternFor(shortRow);
    if (shortPattern.length < 10) continue;
    const principalRow = output.find(candidate => candidate !== shortRow
      && text(candidate.routeNumber) === text(shortRow.routeNumber)
      && operatorFamilyCompatible(candidate, shortRow)
      && hasRegularService(candidate)
      && text(candidate.frequencyBasisStopId) === text(shortRow.frequencyBasisStopId)
      && normal(candidate.origin) === normal(shortRow.origin)
      && patternFor(candidate).length > shortPattern.length
      && commonPrefixLength(shortPattern, patternFor(candidate)) >= 8
      && commonPrefixLength(shortPattern, patternFor(candidate)) / shortPattern.length >= 0.7);
    if (!principalRow) continue;
    const extraDestination = text(shortRow.destination);
    const note = extraDestination ? `Some route ${shortRow.routeNumber} journeys operate to ${extraDestination}` : '';
    const notes = unique([principalRow.serviceNote, note].map(text).filter(Boolean));
    const shortIds = unique(shortRow.sourceRecordIds ?? []);
    const grouping = principalRow.publicServiceGroupingDecision ?? {};
    const mergedGrouping = Object.freeze({
      ...grouping,
      shortWorkingRecordIds: Object.freeze(unique([...(grouping.shortWorkingRecordIds ?? []), ...shortIds])),
      groupedSourceRecordIds: Object.freeze(unique([...(grouping.groupedSourceRecordIds ?? []), ...shortIds])),
      sourceRecordIds: Object.freeze(unique([...(grouping.sourceRecordIds ?? []), ...shortIds]))
    });
    const merged = Object.freeze({
      ...principalRow,
      sourceRecordIds: Object.freeze(unique([...(principalRow.sourceRecordIds ?? []), ...shortIds])),
      publicServiceGroupingDecision: mergedGrouping,
      serviceNote: notes.map(note => text(note).replace(/[.]+$/u, '')).filter(Boolean).join('. '),
      variantCount: (Number(principalRow.variantCount) || 0) + (Number(shortRow.variantCount) || 0) + 1
    });
    output[output.indexOf(principalRow)] = merged;
    output.splice(output.indexOf(shortRow), 1);
  }
  return output;
}

// An exact ordered terminal is an arrival even without a reciprocal departure in scope.
export function isTerminalArrivalRow(row) {
  const decision = row.terminusDecision;
  const stops = row.stopIds ?? [];
  if (!decision?.proven || decision.presentation !== 'arrival-only-suppress' || !stops.length
    || !stops.every(id => (decision.terminalStopPointIds ?? []).includes(id))) return false;
  const records = (row.rawServiceSummaries ?? []).flatMap(summary => summary.rawServiceSummaries ?? [summary]);
  return stops.every(id => {
    const matching = records.filter(record => hasScheduledEvidence(record.stopSchedules?.[id]));
    return matching.length > 0 && matching.every(record => {
      if (record.circular) return false;
      const pattern = explicitPattern(record);
      const endpoints = record.source?.orderedPatternEndpoints ?? record.orderedPatternEndpoints ?? [];
      const ordered = pattern.length ? pattern : endpoints.map(text).filter(Boolean);
      const departures = Object.values(record.departureEvidenceByDay ?? {}).flat();
      const calls = [...(record.nonBoardingCalls ?? []), ...departures];
      const boarding = calls.some(call => {
        if (text(call?.stopPointId) !== text(id)) return false;
        const role = text(call?.occurrenceRole || call?.terminalOccurrenceRole || call?.stopOccurrenceRole);
        if (/^(?:boarding|pickup|departure|origin)$/i.test(role) || ['0','2','3'].includes(text(call?.pickupType))) return true;
        // Some TNDS terminal calls carry times without a pickup role. Suppress
        // these only when the terminus decision has separate arrival evidence.
        const corroboratedArrival = (decision.arrivalEvidence?.length ?? 0) > 0
          && (decision.departureEvidence?.length ?? 0) === 0;
        return departures.includes(call) && !corroboratedArrival
          && !/^(?:arrival|set-down-only|non-boarding)$/i.test(role) && text(call?.pickupType) !== '1';
      });
      return !boarding && ordered.length >= 2 && ordered.at(-1) === id && !ordered.slice(0, -1).includes(id);
    });
  });
}


export function buildPlannerBusServiceSummaries(serviceSummaries = [], stops = []) {
  const sourceRecords = serviceSummaries ?? [];
  // Keep every source summary in the domain grouping input.  Supplementary
  // national copies are suppressed at planner-row level by one public group,
  // but remain available in `publicServiceGroupingDecision.sourceRecordIds`.
  const plannerRecords = sourceRecords;
  const serviceGroups = buildPlannerServiceGroups(plannerRecords, stops);
  const provisionalRows = [];
  const componentIndexes = new Map();
  for (const serviceGroup of serviceGroups) {
    const component = serviceGroup.services;
    const routeKey = serviceGroup.publicRouteFamilyKey || routeGroupKey(component[0]);
    const index = componentIndexes.get(routeKey) ?? 0;
    componentIndexes.set(routeKey, index + 1);
    const routeFamilyServices = serviceGroups.filter(group => group.publicRouteFamilyKey === routeKey).flatMap(group => group.services);
    const row = buildPlannerRow(component, stops, index, routeFamilyServices, routeKey, serviceGroup);
    if (resolvedPlannerDestination(row)) provisionalRows.push(row);
    else {
      const unresolvedOrdinaryVariant = component.some(service => !resolvedPlannerDestination(service)
        && ['ordinary', 'non-school-day', 'holiday', ''].includes(calendarProfileFromService(service)));
      const representedByResolvedRow = !unresolvedOrdinaryVariant
        && routeFamilyServices.some(service => service !== component[0] && resolvedPlannerDestination(service));
      if (!representedByResolvedRow) provisionalRows.push(Object.freeze({ ...row, destination: 'Destination requires review', directionPatternText: 'Destination requires review', unresolvedPublicIdentity: true, serviceNote: unique([row.serviceNote, 'Destination requires review before formal use.']).join(' ') }));
    }
  }
  let familyRows = promotePairedDepartureRows(collapseCrossProviderPlannerCopies(collapsePublicRouteFamilies(provisionalRows)), stops);
  const plannerRouteNumbers = row => new Set(row?.publicRouteNumbers ?? row?.routeNumbers ?? [row?.routeNumber]);
  const sharesPlannerRouteNumber = (first, second) => [...plannerRouteNumbers(first)].some(route => plannerRouteNumbers(second).has(route));
  const hasDepartingTerminus = row => familyRows.some(candidate => candidate !== row
    && sharesPlannerRouteNumber(candidate, row)
    && (candidate.publicRouteFamilyKey === row.publicRouteFamilyKey
      || candidate.publicRouteFamilyDecision?.candidateStem === row.publicRouteFamilyDecision?.candidateStem)
    && candidate.terminusDecision?.proven
    && candidate.terminusDecision.terminalSides.includes('origin')
    && candidate.terminusDecision.assessedPlace === row.terminusDecision?.assessedPlace);
  const suppressedArrivals = familyRows.filter(row => row.terminusDecision?.presentation === 'arrival-only-suppress' && hasDepartingTerminus(row));
  let rows = foldLowVolumeContainedPlannerRows(familyRows.filter(row => !suppressedArrivals.includes(row) && !isTerminalArrivalRow(row)));
  rows = rows.map(row => {
    if (!row.terminusDecision?.proven || !row.terminusDecision.terminalSides.includes('origin')) return row;
    const matchedSuppressed = suppressedArrivals.filter(candidate => candidate.routeNumber === row.routeNumber
      && sharesPlannerRouteNumber(candidate, row)
      && (candidate.publicRouteFamilyKey === row.publicRouteFamilyKey
        || candidate.publicRouteFamilyDecision?.candidateStem === row.publicRouteFamilyDecision?.candidateStem)
      && candidate.terminusDecision?.assessedPlace === row.terminusDecision.assessedPlace);
    if (!matchedSuppressed.length) return row;
    const arrivalIds = [...new Set([...row.terminusDecision.arrivalEvidence, ...matchedSuppressed.flatMap(candidate => candidate.terminusDecision.arrivalEvidence)])];
    const terminusDecision = Object.freeze({
      ...row.terminusDecision,
      arrivalEvidence: Object.freeze(arrivalIds),
      suppressedArrivalSourceRecordIds: Object.freeze(matchedSuppressed.flatMap(candidate => candidate.sourceRecordIds))
    });
    return Object.freeze({ ...row, terminusDecision });
  });
  const sorted = rows.sort((first, second) => text(first.routeNumber).localeCompare(text(second.routeNumber), undefined, { numeric: true })
    || text(first.operator).localeCompare(text(second.operator))
    || (Number(second.variantCount) || 0) - (Number(first.variantCount) || 0)
    || text(first.directionPatternText).localeCompare(text(second.directionPatternText))
    || text(first.id).localeCompare(text(second.id)));
  return attachRouteNotes(sorted);
}

// The assessment pipeline resolves endpoints and source evidence before it
// returns plannerServiceSummaries. Rebuilding those rows from raw service
// summaries in the UI discards those decisions and can silently shorten a
// principal-location chain. Use the resolved rows when present; retain the
// builder as a compatibility path for older callers.
export function plannerServiceSummariesForResult(result) {
  if (Array.isArray(result?.plannerServiceSummaries)) return result.plannerServiceSummaries;
  return buildPlannerBusServiceSummaries(result?.serviceSummaries ?? [], result?.stops ?? []);
}

export const buildPlannerBusServiceSummary = buildPlannerBusServiceSummaries;

export function buildPlannerSummaryAudit(rows = [], expectedRowCounts = {}) {
  const routeNumbers = unique([
    ...Object.keys(expectedRowCounts ?? {}),
    ...(rows ?? []).flatMap(row => row?.publicRouteNumbers ?? row?.routeNumbers ?? [row?.routeNumber])
  ]).sort((first, second) => first.localeCompare(second, undefined, { numeric: true }));
  const audit = routeNumbers.map(routeNumber => {
    const routeRows = (rows ?? []).filter(row => (row?.publicRouteNumbers ?? row?.routeNumbers ?? [row?.routeNumber]).map(text).includes(routeNumber));
    return Object.freeze({
      routeNumber,
      rowCount: routeRows.length,
      expectedRowCount: Number.isFinite(Number(expectedRowCounts?.[routeNumber])) ? Number(expectedRowCounts[routeNumber]) : null,
      aboveExpected: Number.isFinite(Number(expectedRowCounts?.[routeNumber])) && routeRows.length > Number(expectedRowCounts[routeNumber]),
      rows: Object.freeze(routeRows.map(row => Object.freeze({
        directionIdentity: text(row?.directionFamily || row?.direction || row?.stopDirection) || 'direction-not-supplied',
        corridorIdentity: text(row?.principalLocationsText || row?.directionPatternText) || 'corridor-not-supplied',
        representativeStop: text(row?.servedAtStopId || row?.frequencyBasisStopId) || null,
        operatorFamily: normal(row?.operator) || 'operator-not-supplied',
        headlineDestination: text(row?.destination) || 'destination-not-supplied',
        variantCount: Number(row?.variantCount) || 0,
        servedStopIds: Object.freeze(unique(row?.servedStopEvidence?.map(stop => stop.id) ?? row?.stopIds ?? [])),
        timetableBasisStopId: text(row?.plannerServiceGroup?.timetableBasis?.stopId || row?.frequencyBasisStopId) || null,
        operatorEvidence: Object.freeze(unique(row?.plannerServiceGroup?.rawOperatorNames ?? row?.operatorRawNames ?? [])),
        groupIdentity: text(row?.plannerServiceGroup?.serviceIdentity) || null
      })))
    });
  });
  return Object.freeze({
    routes: Object.freeze(audit),
    aboveExpectedRoutes: Object.freeze(audit.filter(route => route.aboveExpected).map(route => route.routeNumber))
  });
}

export { directionPatternText, servedAtText, formatServiceOriginDestination };
