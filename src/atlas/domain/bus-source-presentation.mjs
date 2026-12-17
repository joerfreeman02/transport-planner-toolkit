import { hasScheduledEvidenceAt } from './scheduled-evidence.mjs';
import { normalizeBusText } from './bus-text.mjs';

export const TIMETABLE_PRESENTATION_LABELS = Object.freeze({
  tfl: 'Transport for London scheduled timetables',
  national: 'Department for Transport bus timetables'
});

export const STOP_PRESENTATION_LABELS = Object.freeze({
  tfl: 'Transport for London StopPoint',
  national: 'Department for Transport NaPTAN'
});

/** A nearby NaPTAN record without route or matched timetable evidence. */
export function isOtherNearbyStopRecord(stop = {}) {
  const routes = (stop.routes ?? []).map(value => String(value ?? '').trim()).filter(Boolean);
  if (String(stop.transportMode ?? '').toLowerCase() !== 'bus_coach' || routes.length || stop.timetableMatch === true) return false;
  return !['MATCHED', 'SUPPLEMENTED', 'FALLBACK'].includes(String(stop.timetableEvidenceStatus ?? '').toUpperCase());
}

/** Strip only the non-actionable legacy variant banner; preserve all evidence-qualified notes. */
export function plannerFacingServiceNote(value) {
  const generic = /^(?:Additional short workings and timetable variants operate\.|Additional variants and short workings operate\.)$/i;
  return normalizeBusText(value).trim().split(/(?<=[.!?])\s+/u).filter(sentence => !generic.test(sentence.trim())).join(' ').trim();
}

/** Plain-English route evidence for an assessed stop or an unselected candidate. */
export function stopRoutesPresentation(stop = {}, { selectedForReport = true } = {}) {
  const routes = [...new Set((stop.routes ?? []).map(value => String(value ?? '').trim()).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, 'en-GB', { numeric: true }));
  let result;
  const timetableStatus = String(stop.timetableEvidenceStatus ?? '').toUpperCase();
  if (routes.length) result = routes.join(', ');
  else if (stop.hadRecordedRoutes) result = 'No selected service';
  else {
    const status = timetableStatus;
    if (stop.groupCompleted === true && stop.timetableMatch === false) result = 'No routes recorded by NaPTAN · candidate not assessed in detail';
    else if (status === 'NO_ROUTES') result = 'No routes recorded by NaPTAN · authoritative stop source recorded no routes';
    else if (status === 'NO_CURRENT_MATCH') result = 'No routes recorded by NaPTAN · no current timetable match';
    else if (status === 'SOURCE_UNAVAILABLE' || status === 'PARTIAL') result = 'No routes recorded by NaPTAN · timetable evidence unavailable or incomplete';
    else if (status === 'MATCHED' || status === 'SUPPLEMENTED' || status === 'FALLBACK') result = 'Timetable evidence matched · route label unavailable';
    else result = 'No routes recorded by NaPTAN · candidate not assessed in detail';
  }
  if (!selectedForReport) result += ' · not included in report';
  return result;
}

export function partialTimetableQualification(stops = []) {
  const affected = (stops ?? []).filter(stop => ['SOURCE_UNAVAILABLE', 'PARTIAL'].includes(String(stop?.timetableEvidenceStatus ?? '').toUpperCase()) && (stop?.routes ?? []).length);
  if (!affected.length) return null;
  return 'Some route/stop timetable evidence needs review; see Sources & Checks for the affected route, stop and provider.';
}

const text = value => String(value ?? '').trim();
const normal = value => text(value).toLowerCase();

export function timetableProviderKindsFromText(value) {
  const source = text(value);
  return [...new Set([
    /TfL|Transport for London/i.test(source) ? 'tfl' : null,
    /BODS|Bus Open Data|Department for Transport bus timetable/i.test(source) ? 'national' : null,
    /TNDS|Traveline National Dataset/i.test(source) ? 'national' : null
  ].filter(Boolean))];
}

export function timetableProviderLabelsFromText(value) {
  const source = text(value);
  return [...new Set([
    /BODS|Bus Open Data|Department for Transport bus timetable/i.test(source) ? 'BODS' : null,
    /TNDS|Traveline National Dataset/i.test(source) ? 'TNDS' : null
  ].filter(Boolean))];
}

export function timetableProviderKinds(service = {}) {
  return timetableProviderKindsFromText([service.timetableSource, service.source?.provider].filter(Boolean).join(' '));
}

function unique(values) { return [...new Set(values.filter(Boolean))]; }

function allTfLRequestsFailed(provenance) {
  return Boolean(provenance.tflTimetableAttempted)
    && Number(provenance.failedRequests || 0) > 0
    && Number(provenance.successfulRequests || 0) === 0;
}

function structuredTimetableScope(provenance = {}) {
  const hasScope = ['tflTimetableAttempted', 'nationalTimetableAttempted', 'nationalSupplementaryAttempted', 'nationalEvidenceRequired', 'nationalEvidenceNotRequired']
    .some(field => Object.prototype.hasOwnProperty.call(provenance, field));
  if (hasScope) return null;
  const source = text(provenance.source);
  if (/TfL scheduled timetable authority/i.test(source)) return ['tfl'];
  if (/Department for Transport Bus Open Data Service|Traveline National Dataset/i.test(source)) return ['national'];
  const inferred = timetableProviderKindsFromText(source);
  return inferred.length === 1 ? inferred : [];
}

export function buildTimetableSourcePresentation(provenance = {}, services = []) {
  const serviceKinds = new Set((services ?? []).flatMap(timetableProviderKinds));
  const legacyKinds = structuredTimetableScope(provenance) ?? [];
  const tflAttempted = provenance.tflTimetableAttempted === true || serviceKinds.has('tfl') || legacyKinds.includes('tfl');
  const nationalAttempted = provenance.nationalTimetableAttempted === true || serviceKinds.has('national') || legacyKinds.includes('national');
  const labels = [];
  if (tflAttempted) labels.push(`${TIMETABLE_PRESENTATION_LABELS.tfl}${allTfLRequestsFailed(provenance) ? ' (unavailable)' : ''}`);
  if (nationalAttempted) labels.push(`${TIMETABLE_PRESENTATION_LABELS.national}${provenance.nationalSourceAvailable === false ? ' (unavailable)' : ''}`);
  return Object.freeze({
    providers: Object.freeze(unique([
      tflAttempted ? 'tfl' : null,
      nationalAttempted ? 'national' : null
    ])),
    label: labels.join(' + ') || 'No timetable source was checked',
    tflTimetableAttempted: tflAttempted,
    nationalTimetableAttempted: nationalAttempted
  });
}

function routeAuthorityKinds(stop = {}) {
  const routeAuthorities = stop.routeAuthorities && typeof stop.routeAuthorities === 'object'
    ? Object.values(stop.routeAuthorities).flatMap(values => Array.isArray(values) ? values : [values])
    : (stop.timetableAuthorities ?? [stop.timetableAuthority]);
  const kinds = new Set();
  for (const authority of routeAuthorities.map(normal).filter(Boolean)) {
    if (authority === 'tfl' || authority.includes('transport for london')) kinds.add('tfl');
    else kinds.add('national');
  }
  return kinds;
}

function identityForStop(identity, stopId) {
  return text(identity).endsWith(`|${stopId}`);
}

export function buildStopTimetableSourcePresentation(stop = {}, provenance = {}, services = []) {
  const stopId = text(stop.id || stop.sourceId);
  const authorityKinds = routeAuthorityKinds(stop);
  const legacyKinds = structuredTimetableScope(provenance) ?? [];
  const matchedKinds = new Set((services ?? [])
    .filter(service => hasScheduledEvidenceAt(service, stopId))
    .flatMap(timetableProviderKinds));
  const tflRequestForStop = (provenance.tflTimetableRequestIdentities ?? []).some(identity => identityForStop(identity, stopId));
  const nationalScopeForStop = (provenance.nationalTimetableStopIds ?? []).map(text).includes(stopId);
  const hasTflRequestScope = Object.prototype.hasOwnProperty.call(provenance, 'tflTimetableRequestIdentities');
  const hasNationalStopScope = Object.prototype.hasOwnProperty.call(provenance, 'nationalTimetableStopIds');
  const tflRelevant = authorityKinds.has('tfl') || tflRequestForStop || matchedKinds.has('tfl');
  const nationalRelevant = authorityKinds.has('national') || nationalScopeForStop || matchedKinds.has('national');
  const tflAttemptedForStop = tflRequestForStop || matchedKinds.has('tfl') || legacyKinds.includes('tfl') || (provenance.tflTimetableAttempted === true && !hasTflRequestScope && authorityKinds.has('tfl'));
  const nationalAttemptedForStop = nationalScopeForStop || matchedKinds.has('national') || legacyKinds.includes('national') || (provenance.nationalTimetableAttempted === true && !hasNationalStopScope && authorityKinds.has('national'));
  const checked = [];
  const unavailable = [];
  if (tflRelevant && tflAttemptedForStop) {
    if (allTfLRequestsFailed(provenance) && !matchedKinds.has('tfl')) unavailable.push('TfL');
    else checked.push('TfL');
  }
  if (nationalRelevant && nationalAttemptedForStop) {
    if (provenance.nationalSourceAvailable === false && !matchedKinds.has('national')) unavailable.push('BODS/TNDS');
    else checked.push(...(provenance.nationalTimetableProviders?.length ? provenance.nationalTimetableProviders : ['BODS/TNDS']));
  }
  return Object.freeze({
    checked: Object.freeze(unique(checked)),
    unavailable: Object.freeze(unique(unavailable)),
    label: unique(checked).join(' / '),
    unavailableLabel: unique(unavailable).join(' / ')
  });
}

export function buildStopDiscoverySourceLabel(provenance = {}) {
  const nationalAvailable = provenance.nationalStopSourceAvailable === true;
  const tflAvailable = provenance.tflStopSourceAvailable === true;
  if (!provenance.crossBoundaryTfLAttempted && tflAvailable && provenance.nationalStopSourceAvailable == null) return 'Transport for London';
  if (nationalAvailable && tflAvailable) return `${STOP_PRESENTATION_LABELS.national} + ${STOP_PRESENTATION_LABELS.tfl}`;
  if (nationalAvailable) return STOP_PRESENTATION_LABELS.national;
  if (tflAvailable) return STOP_PRESENTATION_LABELS.tfl;
  return 'Bus stop sources unavailable';
}

// Suppress only sentences already expressed by the structured row. Keep any
// remaining restrictions and evidence qualifications in their original order.
export function plannerServiceNoteForDisplay(service = {}) {
  const key = value => normalizeBusText(String(value ?? '')).toLowerCase()
    .replace(/^(?:route terminus|additional services|short workings|service qualification|circular service|review note):\s*/u, '')
    .replace(/[^a-z0-9]+/gu, ' ').trim();
  const structured = new Set([
    ...Object.values(service.plannerNotes ?? {}),
    ...(service.typicalFrequencyLines ?? []), ...(service.operatingPeriodLines ?? [])
  ].map(key).filter(Boolean));
  return plannerFacingServiceNote(service.serviceNote).split(/(?<=[.!?])\s+/u)
    .filter(sentence => sentence && !structured.has(key(sentence)) && !isPlannerEvidenceReview(sentence))
    .map(sentence => intermediatePatternWording(sentence, service))
    .filter(Boolean).join(' ');
}

// Keep evidence requiring verification out of the professional service table.
export function isPlannerEvidenceReview(value) {
  return /operating days could not be fully confirmed|calendar (?:not confirmed|applicability is not confirmed|evidence (?:is |remains )?unresolved)|unresolved calendar|requires review before formal use|check the timetable before use/i.test(text(value));
}

function intermediatePatternWording(sentence, service) {
  const match = sentence.match(/^Intermediate stop patterns vary, including (.+?)(?:; other intermediate calls also vary)?\.$/i);
  if (!match) return sentence;
  const records = (service.rawServiceSummaries ?? []).flatMap(item => item.rawServiceSummaries ?? [item]);
  const patterns = records.map(record => {
    const stops = record.plannerLocalityPatternStops?.length ? record.plannerLocalityPatternStops : record.routePatternStops ?? [];
    return new Set(stops.map(stop => normalizeBusText(stop?.name || stop?.commonName || stop?.locality || stop?.localityName).toLowerCase()).filter(Boolean));
  }).filter(pattern => pattern.size);
  if (patterns.length < 2) return '';
  const names = match[1].split(/,\s*|;\s*|\s+and\s+/u).map(name => name.trim()).filter(name => {
    const key = name.toLowerCase() === 'the stop labelled “school”' ? 'school' : name.toLowerCase();
    const count = patterns.filter(pattern => pattern.has(key)).length;
    return count > 0 && count < patterns.length;
  });
  if (!names.length) return '';
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return `Some journeys also serve ${list}.`;
}

export function plannerTimingLines(service, field) {
  const lines = service[field] ?? [];
  const confirmed = lines.filter(line => !/^Calendar not confirmed(?: \(additional\))?:/i.test(text(line)));
  return confirmed.length ? confirmed : ['Not confirmed'];
}

export function plannerNotesForDisplay(service = {}) {
  const notes = service.plannerNotes ?? {};
  const frequency = service.typicalFrequencyLines ?? [];
  const periods = service.operatingPeriodLines ?? [];
  const weekdaysShown = [...frequency, ...periods].some(line => /Mon-Fri:/i.test(text(line)))
    && [...frequency, ...periods].some(line => /Sat-Sun: No scheduled service/i.test(text(line)))
    && ![...frequency, ...periods].some(line => /Calendar not confirmed/i.test(text(line)));
  const qualifications = text(notes.serviceQualification).split(';').map(part => part.trim()).filter(part => {
    if (!part || isPlannerEvidenceReview(part) || /^check the timetable before use\.?$/i.test(part)) return false;
    const weekdays = part.match(/^(?:Route\s+)?([\w]+)\s*[–-]\s*weekdays only\.?$/i);
    const routes = service.publicRouteNumbers ?? [service.routeNumber];
    return !(weekdays && weekdaysShown && routes.length === 1 && String(routes[0]).toLowerCase() === weekdays[1].toLowerCase());
  }).map(part => intermediatePatternWording(part, service)).filter(Boolean);
  return { ...notes, serviceQualification: qualifications.join('; ') || null, reviewNote: null };
}

export function plannerEvidenceReviewNotes(service = {}) {
  const notes = [service.serviceNote, service.plannerNotes?.serviceQualification, service.plannerNotes?.reviewNote]
    .flatMap(value => text(value).split(/(?<=[.!?])\s+/u)).filter(isPlannerEvidenceReview);
  const unconfirmed = [...(service.typicalFrequencyLines ?? []), ...(service.operatingPeriodLines ?? [])]
    .filter(line => /^Calendar not confirmed(?: \(additional\))?:/i.test(text(line)));
  return [...new Set([...notes, ...unconfirmed].map(text).filter(Boolean))];
}
