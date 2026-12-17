import {
  buildControlledBusWording,
  buildServiceSummaries,
  collectServiceWarnings,
  groupStopsForPresentation,
  selectNearestStopGroup
} from '../domain/bus-service-assessment.mjs';
import { buildPlannerBusServiceSummaries, plannerSourceWarning, resolvedPlannerDestination } from '../domain/bus-planner-summary.mjs';
import { DEFAULT_TFL_REQUEST_LIMIT } from '../adapters/tfl-request-scheduler.mjs';
import { deriveTimetableConclusion, hasScheduledEvidence } from '../domain/scheduled-evidence.mjs';
import { buildStopTimetableSourcePresentation, plannerEvidenceReviewNotes } from '../domain/bus-source-presentation.mjs';
import { reviewItemTaxonomy } from '../domain/review-item-taxonomy.mjs';
import { resolvePlannerEndpointDecisions } from '../domain/planner-endpoint-decision.mjs';

export const TFL_REQUEST_WINDOW_LIMIT = DEFAULT_TFL_REQUEST_LIMIT;
export const TFL_ASSESSMENT_FIXED_REQUESTS = 2;
export const TFL_SAFE_DETAILED_PAIR_LIMIT = TFL_REQUEST_WINDOW_LIMIT - TFL_ASSESSMENT_FIXED_REQUESTS;

function routingFor(result, index) { return result?.routes?.[index] ?? Object.freeze({ status: 'unavailable', distanceMetres: null, durationSeconds: null }); }
function stopKey(stop) { return String(stop?.id || stop?.sourceId || ''); }
function routePairs(stops) { return new Set((stops ?? []).flatMap(stop => (stop.routes ?? []).map(route => `${route}|${stopKey(stop)}`))); }
function hasServiceForStops(services, stops) {
  const selectedIds = new Set(stops.map(stopKey));
  return (services ?? []).some(service => Object.entries(service.stopSchedules ?? {}).some(([id, schedule]) => selectedIds.has(id) && hasScheduledEvidence(schedule)));
}

function routeAuthorities(stop, route) {
  const explicit = stop?.routeAuthorities && typeof stop.routeAuthorities === 'object' ? stop.routeAuthorities[route] : null;
  if (Array.isArray(explicit)) return explicit.map(value => String(value).trim().toLowerCase());
  if (explicit) return [String(explicit).trim().toLowerCase()];
  if (stop?.routeAuthorities && typeof stop.routeAuthorities === 'object') return [];
  return (stop?.timetableAuthorities ?? [stop?.timetableAuthority]).map(value => String(value ?? '').trim().toLowerCase()).filter(Boolean);
}

function requiresNationalEvidence(stop) {
  if (stop?.routeAuthorities && typeof stop.routeAuthorities === 'object') {
    return Object.keys(stop.routeAuthorities).some(route => routeAuthorities(stop, route).some(authority => authority !== 'tfl'));
  }
  return routeAuthorities(stop, '').some(authority => authority !== 'tfl') || !routeAuthorities(stop, '').length;
}

function nationalEvidenceUnavailableForStop(stop, provenance = {}) {
  const unresolvedRoutes = new Set((provenance.nationalUnresolvedRoutes ?? []).map(route => String(route)));
  const nationalUnavailable = provenance.nationalSourceAvailable === false;
  if (!nationalUnavailable && !unresolvedRoutes.size) return false;
  if (stop?.routeAuthorities && typeof stop.routeAuthorities === 'object') {
    return Object.keys(stop.routeAuthorities).some(route => (unresolvedRoutes.has(String(route)) || nationalUnavailable) && routeAuthorities(stop, route).some(authority => authority !== 'tfl'));
  }
  return requiresNationalEvidence(stop);
}

function incompleteTimetableIdentitiesForStop(stop, provenance = {}, services = []) {
  const identitySuffix = `|${stopKey(stop)}`;
  return [...new Set([
    ...(provenance.unresolvedRequestIdentities ?? []),
    ...(provenance.nationalUnresolvedRequestIdentities ?? []),
    ...(provenance.unprocessedRequestIdentities ?? []),
    ...(provenance.quarantinedRequestIdentities ?? [])
  ].map(String).filter(identity => identity.endsWith(identitySuffix)))];
}

function exactRouteStopEvidence(stop, route, services = [], provenance = {}) {
  const stopId = stopKey(stop);
  const identity = `${route}|${stopId}`;
  const unresolvedSets = [
    ['TfL', provenance.unresolvedRequestIdentities ?? []],
    [provenance.nationalTimetableProviders?.join('/') || 'BODS/TNDS', provenance.nationalUnresolvedRequestIdentities ?? []],
    ['timetable source', provenance.unprocessedRequestIdentities ?? []],
    ['BODS/TNDS', provenance.quarantinedRequestIdentities ?? []]
  ];
  const unresolvedProviders = [...new Set(unresolvedSets.filter(([, identities]) => identities.map(String).includes(identity)).map(([provider]) => provider))];
  const noCurrent = (provenance.noCurrentRequestIdentities ?? []).map(String).includes(identity);
  const matches = (services ?? []).filter(service => String(service.routeNumber ?? '').trim() === String(route)
    && hasScheduledEvidence(service.stopSchedules?.[stopId] || {}));
  const sources = [...new Set(matches.map(sourceLabel))];
  const authorities = routeAuthorities(stop, route);
  const status = matches.length
    ? unresolvedProviders.length || noCurrent ? 'PARTIAL' : sources.some(source => /fallback/i.test(source)) ? 'FALLBACK' : 'MATCHED'
    : noCurrent ? 'NO_CURRENT_MATCH' : unresolvedProviders.length ? 'SOURCE_UNAVAILABLE' : 'RECORDED_UNVERIFIED';
  return Object.freeze({
    route: String(route), stopId, authorities: Object.freeze(authorities), status,
    scheduledEvidence: matches.length > 0, sources: Object.freeze(sources),
    unresolvedProviders: Object.freeze(unresolvedProviders), noCurrentMatch: noCurrent
  });
}

function failedTimetableEvidenceForStop(stop, provenance = {}) {
  const id = stopKey(stop);
  return (provenance.unresolvedStopIds ?? []).map(String).includes(id)
    || (provenance.failedShardDiagnostics ?? []).some(item => (item.stopIds ?? []).map(String).includes(id));
}

function hasCheckedTimetableEvidenceForStop(stop, provenance = {}) {
  const id = stopKey(stop);
  return (provenance.checkedStopIds ?? []).map(String).includes(id)
    || hasNoCurrentTimetableConclusionForStop(stop, provenance);
}

function hasNoCurrentTimetableConclusionForStop(stop, provenance = {}) {
  const identitySuffix = `|${stopKey(stop)}`;
  return (provenance.noCurrentRequestIdentities ?? []).map(String).some(identity => identity.endsWith(identitySuffix));
}

function timetableConclusion(result, selection) {
  const explicit = result?.timetableConclusion || result?.provenance?.timetableConclusion;
  const provenance = result?.provenance ?? {};
  return deriveTimetableConclusion({
    hasScheduledService: hasServiceForStops(result?.data, selection.stops),
    explicitNoCurrentMatch: explicit === 'NO_CURRENT_MATCH',
    unresolvedRequestIdentities: [
      ...(provenance.unresolvedRequestIdentities ?? []),
      ...(provenance.nationalUnresolvedRequestIdentities ?? [])
    ],
    unprocessedRequestIdentities: provenance.unprocessedRequestIdentities ?? [],
    unprocessedRequests: provenance.unprocessedRequests,
    nationalSourceAvailable: provenance.nationalSourceAvailable,
    nationalUnresolvedRoutes: provenance.nationalUnresolvedRoutes ?? [],
    failedRequests: provenance.failedRequests,
    unavailable: !result?.ok || provenance.unavailable === true,
    semanticUnresolved: explicit === 'UNRESOLVED',
    quarantine: Boolean(provenance.quarantine || provenance.quarantinedRequestIdentities?.length)
  });
}

function sourceLabel(service) {
  const source = String(service?.timetableSource || service?.source?.provider || '').trim();
  if (/fallback/i.test(source)) return /TNDS/i.test(source) ? 'TNDS fallback' : 'BODS fallback';
  if (/TfL\s*\+\s*BODS/i.test(source)) return 'TfL + BODS supplementary';
  if (/TfL/i.test(source)) return 'TfL';
  if (/TNDS/i.test(source)) return 'TNDS';
  if (/BODS|Bus Open Data/i.test(source)) return 'BODS';
  return source || 'timetable source';
}

function checkedSourceLabels(stop, provenance = {}, services = []) {
  return buildStopTimetableSourcePresentation(stop, provenance, services).checked;
}

function buildStopTimetableEvidence(stop, services, servicesResult) {
  const provenance = servicesResult?.provenance ?? {};
  if (stop?.timetableCallEligible === false) return Object.freeze({ status: 'NOT_A_TIMETABLE_CALL_POINT', label: 'Station access/infrastructure point · scheduled calls are not expected here', sources: [] });
  const incompleteIdentities = incompleteTimetableIdentitiesForStop(stop, provenance, services);
  const incompleteCount = incompleteIdentities.length;
  const incompleteLabel = `timetable evidence unresolved or incomplete for ${incompleteCount} route${incompleteCount === 1 ? '' : 's'}`;
  const matched = (services ?? []).filter(service => hasScheduledEvidence(service.stopSchedules?.[stopKey(stop)] || {}));
  const labels = [...new Set(matched.map(sourceLabel))];
  const exactFailure = failedTimetableEvidenceForStop(stop, provenance) || incompleteCount > 0;
  const exactSuccess = hasCheckedTimetableEvidenceForStop(stop, provenance);
  const nationalIncomplete = !exactSuccess && nationalEvidenceUnavailableForStop(stop, provenance);
  if (labels.length) {
    if (nationalIncomplete) return Object.freeze({ status: 'PARTIAL', label: `Matched · ${labels.join(' + ')} · national timetable source unavailable for required route coverage`, sources: labels });
    if (incompleteCount) return Object.freeze({ status: 'PARTIAL', label: `Matched · ${labels.join(' + ')} · ${incompleteLabel}`, sources: labels });
    const status = labels.some(label => /fallback/i.test(label)) ? 'FALLBACK' : labels.some(label => /supplementary/i.test(label)) ? 'SUPPLEMENTED' : 'MATCHED';
    return Object.freeze({ status, label: `Matched · ${labels.join(' + ')}`, sources: labels });
  }
  const sourcePresentation = buildStopTimetableSourcePresentation(stop, provenance, services);
  const checked = sourcePresentation.checked;
  if (incompleteCount) return Object.freeze({ status: 'SOURCE_UNAVAILABLE', label: `Timetable source unavailable · ${incompleteLabel}`, sources: checked });
  if (exactFailure) return Object.freeze({ status: 'SOURCE_UNAVAILABLE', label: `Timetable source unavailable · ${incompleteLabel}`, sources: checked });
  if (hasNoCurrentTimetableConclusionForStop(stop, provenance)) {
    return Object.freeze({ status: 'NO_CURRENT_MATCH', label: `No current match · ${checked.join('/') || 'timetable sources'} checked`, sources: checked });
  }
  if (!(stop.routes ?? []).length && exactSuccess) return Object.freeze({ status: 'NO_ROUTES', label: 'No routes recorded by the authoritative stop source', sources: checked });
  if (exactSuccess && servicesResult?.ok && !matched.length) return Object.freeze({ status: 'NO_CURRENT_MATCH', label: `No current match · ${checked.join('/') || 'timetable sources'} checked`, sources: checked });
  if (!servicesResult?.ok) return Object.freeze({ status: 'SOURCE_UNAVAILABLE', label: 'Timetable source unavailable', sources: checked });
  if (Number(provenance.unprocessedRequests || 0) > 0) return Object.freeze({ status: 'SOURCE_UNAVAILABLE', label: 'Timetable source unavailable · timetable request scope was incomplete', sources: checked });
  if ((Number(provenance.failedRequests || 0) > 0 || provenance.unavailable === true) && !exactSuccess) return Object.freeze({ status: 'SOURCE_UNAVAILABLE', label: 'Timetable source unavailable', sources: checked });
  if (nationalIncomplete) return Object.freeze({ status: 'SOURCE_UNAVAILABLE', label: 'Timetable source unavailable · required national evidence could not be checked', sources: checked });
  if ((provenance.timetableConclusion || servicesResult?.timetableConclusion) === 'UNRESOLVED') return Object.freeze({ status: 'SOURCE_UNAVAILABLE', label: 'Timetable source unavailable · evidence remained unresolved', sources: checked });
  const explicitConclusion = provenance.timetableConclusion || servicesResult?.timetableConclusion;
  if (!(stop.routes ?? []).length && servicesResult?.ok && !Number(provenance.failedRequests || 0) && provenance.sourceCompleteness !== 'PARTIAL' && explicitConclusion && explicitConclusion !== 'UNRESOLVED') return Object.freeze({ status: 'NO_ROUTES', label: 'No routes recorded by the authoritative stop source', sources: checked });
  if (((provenance.timetableConclusion || servicesResult?.timetableConclusion) === 'NO_CURRENT_MATCH' && checked.length) || hasNoCurrentTimetableConclusionForStop(stop, provenance)) {
    return Object.freeze({ status: 'NO_CURRENT_MATCH', label: `No current match · ${checked.join('/') || 'timetable sources'} checked`, sources: checked });
  }
  return Object.freeze({ status: 'SOURCE_UNAVAILABLE', label: 'Timetable source unavailable · no scheduled evidence was established', sources: checked });
}

function requestParts(identity) {
  const parts = String(identity ?? '').split('|');
  return { route: parts[0] || null, stop: parts.slice(1).join('|') || null };
}

export function createReviewItem({ code, severity = 'warning', actionability = 'review', route = null, stop = null, source = 'timetable source', message, id = null } = {}) {
  const cleanMessage = String(message ?? '').trim();
  if (!cleanMessage) return null;
  const taxonomy = reviewItemTaxonomy(code);
  return Object.freeze({ id: id || String(code) + ':unassigned', code, category: taxonomy.category, severity, actionability, route: route ? String(route) : null, stop: stop ? String(stop) : null, source, message: cleanMessage });
}

function buildReviewItems({ selectedStops = [], services = [], serviceSummaries = [], plannerServiceSummaries = [], servicesResult = null, warnings = [], prepared = null, stopCoverageComplete = true, routingComplete = true } = {}) {
  const items = new Map();
  const add = ({ code, severity = 'warning', actionability = 'review', route = null, stop = null, source = 'timetable source', message, factKey = null, groupKey = null }) => {
    const item = createReviewItem({ code, severity, actionability, route, stop, source, message, id: code + ':' + items.size });
    if (!item) return;
    const key = groupKey
      ? [code, route, groupKey, item.message].map(value => String(value ?? '').toLowerCase()).join('|')
      : [code, route, factKey ?? stop, source, item.message].map(value => String(value ?? '').toLowerCase()).join('|');
    if (!items.has(key)) items.set(key, item);
  };
  const provenance = servicesResult?.provenance ?? {};
  const tflRequestIdentities = new Set((provenance.tflTimetableRequestIdentities ?? []).map(String));
  const safelyPresentedBodsRouteStops = new Map();
  for (const service of serviceSummaries ?? []) {
    const authority = [...(service.sourceAuthorities ?? []), ...(service.sourceProviders ?? []), service.timetableSource, service.provider]
      .map(value => String(value ?? '')).join(' ');
    if (!/\bBODS\b/i.test(authority) || !service.frequencyByDay || (service.calendarReconciliation ?? []).length
      || (service.plannerReviewWarnings ?? []).length || service.operatingPeriodEvidenceState === 'conflict'
      || (service.operatingPeriodReviewWarnings ?? []).length
      || (service.sourceWarnings ?? []).some(warning => /calendar/i.test(String(warning)))) continue;
    const route = String(service.routeNumber ?? '').trim();
    if (!route) continue;
    const stops = safelyPresentedBodsRouteStops.get(route) ?? new Set();
    for (const stop of service.stopIds ?? []) stops.add(String(stop));
    safelyPresentedBodsRouteStops.set(route, stops);
  }
  const materialIdentityIssues = new Map();
  for (const service of services ?? []) {
    const diagnostics = (service.sourceAuthorityDiagnostics ?? []).filter(diagnostic => diagnostic?.classification === 'material-identity-ambiguity' && (diagnostic.materialFields ?? []).length);
    if (!diagnostics.length) continue;
    const route = String(service.routeNumber ?? '').trim();
    const stop = String(service.source?.assessedStopPointId || service.source?.requestedStopPointId || service.frequencyBasisStopId || Object.keys(service.stopSchedules ?? {})[0] || '').trim();
    if (!route) continue;
    const key = `${route.toLowerCase()}|${stop}`;
    const issue = materialIdentityIssues.get(key) ?? { route, stop, fields: new Set(), providers: new Set(), authorities: new Set() };
    for (const diagnostic of diagnostics) {
      for (const field of diagnostic.materialFields) issue.fields.add(String(field));
      if (diagnostic.provider) issue.providers.add(String(diagnostic.provider));
      if (diagnostic.authoritativeProvider) issue.authorities.add(String(diagnostic.authoritativeProvider));
    }
    materialIdentityIssues.set(key, issue);
  }
  for (const issue of materialIdentityIssues.values()) {
    const fields = [...issue.fields].sort();
    const supplementary = [...issue.providers].sort().join(' + ') || 'supplementary national';
    const authority = [...issue.authorities].sort().join(' + ') || 'TfL';
    add({
      code: 'supplementary-identity-conflict', route: issue.route, stop: issue.stop,
      source: `${authority} / ${supplementary}`,
      factKey: fields.join('|'),
      message: `Material ${supplementary} disagreement with ${authority} evidence affects ${fields.join(', ')}; the authoritative schedule was retained, but route identity requires professional review before formal use.`
    });
  }
  for (const service of plannerServiceSummaries ?? []) for (const message of plannerEvidenceReviewNotes(service)) {
    add({ code: 'service-source-evidence', route: service.routeNumber,
      stop: service.frequencyBasisStopId, source: service.timetableSource || service.provider || 'timetable source', message });
  }
  for (const service of serviceSummaries ?? []) for (const message of service.plannerReviewWarnings ?? []) {
    const route = String(service.routeNumber ?? '').trim();
    const providers = [...(service.sourceAuthorities ?? []), ...(service.sourceProviders ?? []), service.timetableSource, service.provider]
      .map(value => String(value ?? '')).join(' ').trim().split(/\s*\+\s*|\s*,\s*/).filter(Boolean);
    const tndsOnly = providers.length > 0 && providers.every(value => /TNDS|Traveline National Dataset/i.test(value));
    const tndsHasSafeBodsCounterpart = tndsOnly && (service.stopIds ?? []).some(stop => safelyPresentedBodsRouteStops.get(route)?.has(String(stop)));
    if (tndsHasSafeBodsCounterpart) continue;
    add({
      code: 'service-source-evidence',
      route,
      stop: service.frequencyBasisStopId,
      source: service.frequencyEvidenceSource || service.provider || 'TNDS',
      groupKey: `calendar-reconciliation:${route}`,
      message
    });
  }
  const stopById = new Map((selectedStops ?? []).map(stop => [stopKey(stop), stop]));
  const hasSafeNationalPrimaryFallback = (route, stop, stopRecord) => {
    const authorities = (stopRecord?.routeAuthorities?.[String(route ?? '')] ?? []).map(value => String(value).toLowerCase());
    return authorities.some(value => /\bbods\b/.test(value))
      && !authorities.some(value => /\btfl\b|transport for london/.test(value))
      && safelyPresentedBodsRouteStops.get(String(route ?? ''))?.has(String(stop ?? '')) === true;
  };
  const nationalUnresolved = new Set((provenance.nationalUnresolvedRequestIdentities ?? []).map(String));
  const noCurrentIdentities = new Set((provenance.noCurrentRequestIdentities ?? []).map(String));
  for (const identity of [...(provenance.unresolvedRequestIdentities ?? []), ...(provenance.nationalUnresolvedRequestIdentities ?? [])]) {
    const parts = requestParts(identity);
    const stopRecord = stopById.get(String(parts.stop ?? ''));
    const provider = nationalUnresolved.has(String(identity)) ? (provenance.nationalTimetableProviders?.join('/') || 'BODS/TNDS') : tflRequestIdentities.has(String(identity)) ? 'TfL' : 'timetable source';
    const fallback = [...(services ?? []), ...(serviceSummaries ?? [])].some(service => String(service.routeNumber ?? '').trim() === String(parts.route ?? '')
      && /BODS/i.test(String(service.timetableSource || service.source?.provider || ''))
      && (hasScheduledEvidence(service.stopSchedules?.[String(parts.stop ?? '')] || {})
        || (service.stopIds ?? []).map(String).includes(String(parts.stop ?? ''))
        || String(service.frequencyBasisStopId ?? '') === String(parts.stop ?? '')));
    const resolvedByNationalAuthority = provider === 'TfL' && hasSafeNationalPrimaryFallback(parts.route, parts.stop, stopRecord);
    add({
      code: 'unresolved-timetable-request', route: parts.route, stop: parts.stop, source: provider,
      severity: resolvedByNationalAuthority ? 'information' : 'warning',
      actionability: resolvedByNationalAuthority ? 'diagnostic' : 'review',
      message: `Route ${parts.route ?? 'unknown'} at ${stopRecord?.name || 'the recorded stop'} (stop ${parts.stop ?? 'unknown'}): ${provider} timetable evidence remained unresolved${fallback ? '; exact-stop BODS evidence is retained and any frequency shown is based on that schedule' : '; no exact-stop schedule from this request is available, so do not rely on a frequency for this route/stop'}.${resolvedByNationalAuthority ? ' BODS is the recorded authority at this StopPoint and supplies the displayed schedule, so this supplementary TfL result requires no separate planner action.' : ' The stop-source route association is preserved.'}`
    });
  }
  for (const identity of noCurrentIdentities) {
    if ([...(provenance.unresolvedRequestIdentities ?? []), ...(provenance.nationalUnresolvedRequestIdentities ?? [])].map(String).includes(identity)) continue;
    const parts = requestParts(identity);
    const stopRecord = stopById.get(String(parts.stop ?? ''));
    const provider = tflRequestIdentities.has(identity) ? 'TfL' : (provenance.nationalTimetableProviders?.join('/') || 'BODS/TNDS');
    const recorded = (stopRecord?.routes ?? []).map(String).includes(String(parts.route ?? ''));
    if (!recorded) continue;
    const resolvedByNationalAuthority = provider === 'TfL' && hasSafeNationalPrimaryFallback(parts.route, parts.stop, stopRecord);
    add({
      code: 'no-current-timetable-match', route: parts.route, stop: parts.stop, source: provider,
      severity: resolvedByNationalAuthority ? 'information' : 'warning',
      actionability: resolvedByNationalAuthority ? 'diagnostic' : 'review',
      message: `Route ${parts.route} is recorded at ${stopRecord?.name || 'this stop'} (stop ${parts.stop}); ${provider} returned no current timetable match for this exact stop. No departure was added, and this result does not establish that the public route is absent elsewhere.${resolvedByNationalAuthority ? ' BODS is the recorded authority at this StopPoint and supplies the displayed schedule, so this supplementary TfL result requires no separate planner action.' : ''}`
    });
  }
  for (const row of plannerServiceSummaries ?? []) if (row.operatorEvidenceConflict) {
    add({
      code: 'unresolved-operator-evidence',
      route: row.routeNumber,
      stop: row.frequencyBasisStopId,
      source: 'operator evidence',
      factKey: (row.operatorRawNames ?? []).map(String).sort().join('|'),
      message: 'Operator evidence is unresolved or conflicting; ATLAS has therefore not stated an operator.'
    });
  }
  for (const failure of provenance.failedShardDiagnostics ?? []) {
    const affected = (failure.stopIds ?? []).map(String);
    const targets = affected.length ? affected : [null];
    for (const stop of targets) add({ code: 'timetable-shard-failure', stop, source: provenance.source || 'prepared timetable source', factKey: failure.key || failure.path, message: `Prepared timetable evidence was incomplete for ${failure.key || failure.path || 'a selected shard'}; successful shards were retained and affected routes were not treated as absent.` });
  }
  for (const identity of [...(provenance.unprocessedRequestIdentities ?? [])]) {
    const parts = requestParts(identity);
    add({ code: 'unprocessed-timetable-request', route: parts.route, stop: parts.stop, source: 'timetable source', message: 'This route/stop timetable request was outside the processed assessment scope; no zero-service conclusion was made.' });
  }
  if (Number(provenance.unprocessedRequests || 0) > 0 && !(provenance.unprocessedRequestIdentities ?? []).length) add({ code: 'unprocessed-timetable-scope', source: 'timetable source', stop: selectedStops[0]?.id, message: `${Number(provenance.unprocessedRequests)} timetable request${Number(provenance.unprocessedRequests) === 1 ? '' : 's'} remained outside the processed assessment scope; review the omitted route/stop evidence.` });
  for (const identity of provenance.quarantinedRequestIdentities ?? []) {
    const parts = requestParts(identity);
    add({ code: 'quarantined-timetable-request', route: parts.route, stop: parts.stop, source: 'TNDS/BODS', message: 'A timetable pattern was quarantined because its source identity or affected StopPoint evidence was incomplete.' });
  }
  if (provenance.nationalUnresolvedRoutes?.length) for (const route of provenance.nationalUnresolvedRoutes) {
    const exactStops = [...new Set([...(provenance.nationalUnresolvedRequestIdentities ?? []), ...(provenance.unresolvedRequestIdentities ?? [])].map(String).map(requestParts).filter(parts => parts.route === String(route) && parts.stop).map(parts => parts.stop))];
    const targets = exactStops.length ? exactStops : [null];
    for (const stop of targets) add({ code: 'national-route-evidence', route, stop, source: 'BODS/TNDS', message: 'Required national timetable evidence could not be checked for this route; do not infer zero service.' });
  }
  const specialDayProfileIssues = new Map();
  for (const service of services) for (const warning of [...(service.sourceWarnings ?? []), ...(service.qualifications ?? [])]) {
    const specialDayProfile = String(warning).match(/unsupported complex operating profile \(SpecialDaysOperation\)/i);
    if (specialDayProfile) {
      const route = String(service.routeNumber ?? '').trim();
      const source = String(service.timetableSource || service.source?.provider || 'timetable source').trim();
      const stop = String(service.frequencyBasisStopId || Object.keys(service.stopSchedules ?? {})[0] || '').trim();
      const tndsOnlyEvidence = /TNDS|Traveline National Dataset/i.test(source);
      if (tndsOnlyEvidence && route && stop && safelyPresentedBodsRouteStops.get(route)?.has(stop)) continue;
      if (!route) {
        add({ code: 'service-source-evidence', route: null, stop, source, message: String(warning) });
        continue;
      }
      const key = [route, source].map(value => value.toLowerCase()).join('|');
      const issue = specialDayProfileIssues.get(key) ?? { route, source, stops: new Set(), profiles: new Set() };
      if (stop) issue.stops.add(stop);
      const profile = String(warning).match(/\b(?:TNDS\s+)?([^\s]+)\s+has an unsupported complex operating profile/i)?.[1];
      const identity = profile || (service.sourceRecordIds ?? []).map(String).sort().join(',') || String(service.id ?? warning);
      issue.profiles.add(identity);
      specialDayProfileIssues.set(key, issue);
      continue;
    }
    if (!/could not|unresolved|unsupported|quarantin|incomplete|not supplied|no deterministically/i.test(String(warning))) continue;
    add({ code: 'service-source-evidence', route: service.routeNumber, stop: service.frequencyBasisStopId || Object.keys(service.stopSchedules ?? {})[0], source: service.timetableSource || service.source?.provider || 'timetable source', message: String(warning) });
  }
  for (const issue of specialDayProfileIssues.values()) {
    const count = issue.profiles.size;
    add({
      code: 'service-source-evidence',
      route: issue.route,
      stop: [...issue.stops].sort((left, right) => left.localeCompare(right)).join(', ') || null,
      source: issue.source,
      groupKey: `special-days-profile:${issue.source}`,
      message: `${issue.source} supplied ${count} timetable pattern${count === 1 ? '' : 's'} with unsupported complex special-day operating profiles; operating days remain unresolved and no timetable days were fabricated.`
    });
  }
  const directionalLocationIssues = new Map();
  const safelyResolvedPrincipalSources = new Set((plannerServiceSummaries ?? [])
    .filter(row => row?.principalLocationState !== 'unresolved' && (row?.principalLocations?.length ?? 0) > 0)
    .flatMap(row => (row?.rawServiceSummaries ?? []).flatMap(service => [
      service?.id,
      ...(service?.sourceRecordIds ?? [])
    ]).map(value => String(value ?? '').trim()).filter(Boolean)));
  const resolvedPrincipalRoutes = new Set((plannerServiceSummaries ?? [])
    .filter(row => row?.principalLocationState !== 'unresolved' && (row?.principalLocations?.length ?? 0) > 0)
    .flatMap(row => [row.routeNumber, ...(row.publicRouteNumbers ?? []), ...(row.routeNumbers ?? [])]
      .map(value => String(value ?? '').trim()).filter(Boolean)));
  const unresolvedPrincipalRoutes = new Set((plannerServiceSummaries ?? [])
    .filter(row => row?.principalLocationState === 'unresolved' || !(row?.principalLocations?.length ?? 0))
    .flatMap(row => [row.routeNumber, ...(row.publicRouteNumbers ?? []), ...(row.routeNumbers ?? [])]
      .map(value => String(value ?? '').trim()).filter(Boolean)));
  for (const service of serviceSummaries) for (const warning of service.sourceWarnings ?? []) {
    if (!/principal locations could not be safely mapped/i.test(String(warning))) continue;
    const sourceIds = [service?.id, ...(service?.sourceRecordIds ?? [])].map(value => String(value ?? '').trim()).filter(Boolean);
    if (sourceIds.length && sourceIds.every(id => safelyResolvedPrincipalSources.has(id))) continue;
    const route = String(service.routeNumber ?? '').trim();
    if (route && resolvedPrincipalRoutes.has(route) && !unresolvedPrincipalRoutes.has(route)) continue;
    const message = String(warning).trim();
    const key = route || message.toLowerCase();
    const issue = directionalLocationIssues.get(key) ?? { route, messages: new Set(), sources: new Set(), stops: new Set() };
    issue.messages.add(message);
    const stop = String(service.frequencyBasisStopId ?? '').trim();
    if (stop) issue.stops.add(stop);
    const source = service.timetableSource || service.frequencyEvidenceSource || service.provider || service.source?.provider || 'timetable source';
    issue.sources.add(String(source).trim());
    directionalLocationIssues.set(key, issue);
  }
  for (const issue of directionalLocationIssues.values()) add({
    code: 'directional-principal-location',
    route: issue.route,
    stop: [...issue.stops].sort((left, right) => left.localeCompare(right)).join(', ') || null,
    source: [...issue.sources].sort((left, right) => left.localeCompare(right)).join(' + '),
    factKey: 'principal-location-unresolved',
    message: issue.messages.size === 1 ? [...issue.messages][0] : 'Principal locations could not be safely mapped for one or more timetable patterns; review the source journey pattern.'
  });
  for (const service of serviceSummaries) if (!service.routeNumber || !resolvedPlannerDestination(service)) add({ code: 'planner-route-identity', route: service.routeNumber, stop: service.frequencyBasisStopId, source: service.frequencyEvidenceSource || 'timetable source', message: 'The timetable pattern did not provide a complete planner-facing destination; review Detailed Evidence before using the row.' });
  for (const service of serviceSummaries) for (const side of ['origin', 'destination']) {
    const decision = service[`${side}EndpointDecision`];
    if (!decision || (!decision.unresolved && !decision.conflict)) continue;
    if (!materialPlannerEndpointUncertainty(service, side, decision)) continue;
    const sourceIdentity = [...new Set((service.sourceRecordIds ?? []).map(value => String(value ?? '').trim()).filter(Boolean))].sort().join(',');
    const intervalIdentity = [service.source?.lineId, service.source?.directionId || service.directionFamily || service.direction, service.source?.intervalId, service.source?.calendarProfileId || service.calendarProfileId, side].map(value => String(value ?? '').trim()).join('|');
    const factIdentity = decision.conflict
      ? conflictEndpointFactIdentity(service, side, decision)
      : `${side}:${sourceIdentity || 'no-source-record'}:${intervalIdentity}`;
    const routeIdentity = String(service.routeNumber ?? '').trim();
    const directionIdentity = String(service.directionFamily || service.direction || '').trim().toLowerCase();
    const destinationIdentity = String(resolvedPlannerDestination(service) || service.destination || '').trim().toLowerCase();
    const routeSequence = service.tflRouteSequenceEvidence ?? {};
    const topologyIdentity = JSON.stringify(routeSequence.routeTopologyIdentities?.length
      ? routeSequence.routeTopologyIdentities.map(identity => ({ branchId: String(identity?.branchId ?? '').trim(), sectionIds: [...(identity?.sectionIds ?? [])].map(String).map(value => value.trim()).filter(Boolean).sort() })).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))
      : { branchId: String(routeSequence.matchedSequence?.branchId ?? routeSequence.branchId ?? '').trim(), sectionIds: (routeSequence.matchedSections ?? routeSequence.matchedRouteSections ?? []).map(section => String(section?.id ?? section?.routeSectionId ?? '').trim()).filter(Boolean).sort() });
    const repeatedOriginGroup = side === 'origin' && decision.unresolved && !decision.conflict && routeIdentity && directionIdentity
      ? `public-service-origin:${routeIdentity}:${directionIdentity}:${destinationIdentity}:${topologyIdentity}:${String(decision.reason || '').trim().toLowerCase()}`
      : null;
    add({ code: 'planner-endpoint-resolution', route: service.routeNumber, stop: decision.endpointStopPointId || service.frequencyBasisStopId, source: decision.provider || service.frequencyEvidenceSource || 'timetable source', factKey: factIdentity, groupKey: repeatedOriginGroup, message: `${side[0].toUpperCase() + side.slice(1)} endpoint decision requires review: ${decision.reason}` });
  }
  if (!stopCoverageComplete) add({ code: 'stop-source-coverage', stop: selectedStops[0]?.id, source: 'NaPTAN', message: 'Stop-source coverage was incomplete; the returned stop set does not establish an authoritative zero-stop conclusion.' });
  if (!routingComplete) for (const stop of selectedStops.filter(item => item.walking?.status !== 'routed' || item.cycling?.status !== 'routed')) add({ code: 'access-routing', stop: stop.id, source: 'OSRM', message: 'Walking or cycling access could not be routed for this stop; review access distances before formal use.' });
  if (servicesResult && !servicesResult.ok && !Number(provenance.unprocessedRequests || 0) && !Number(provenance.failedRequests || 0)) add({ code: 'timetable-source-unavailable', stop: selectedStops[0]?.id, source: provenance.source || 'timetable source', message: 'The timetable source did not return a usable result for this assessment; review the source response before formal use.' });
  for (const warning of warnings ?? []) {
    const message = String(warning ?? '').trim();
    if (!message || !/(?:review .*before formal use|review the affected service evidence|evidence remains unresolved|operator evidence.*(?:unresolved|conflicting))/i.test(message)) continue;
    add({ code: 'material-assessment-warning', source: 'assessment evidence', message });
  }
  if (!serviceSummaries.length && servicesResult?.ok) add({ code: 'no-planner-summary', stop: selectedStops[0]?.id, source: 'timetable source', message: 'No planner-facing timetable row was established from the selected-stop evidence.' });
  return [...items.values()];
}

function conflictEndpointFactIdentity(service, side, decision) {
  const endpointIds = [...new Set((decision.endpointStopPointIds ?? decision.requestedEndpointStopPointIds ?? []).map(value => String(value ?? '').trim()).filter(Boolean))].sort();
  const oppositeSide = side === 'origin' ? 'destination' : 'origin';
  const opposite = service[`${oppositeSide}EndpointDecision`];
  const oppositeIds = [...new Set((opposite?.endpointStopPointIds ?? opposite?.requestedEndpointStopPointIds ?? []).map(value => String(value ?? '').trim()).filter(Boolean))].sort();
  const sequence = service.tflRouteSequenceEvidence ?? {};
  const topologyIdentities = sequence.routeTopologyIdentities?.length
    ? sequence.routeTopologyIdentities.map(identity => ({
      branchId: String(identity?.branchId ?? '').trim(),
      sectionIds: [...(identity?.sectionIds ?? [])].map(String).map(value => value.trim()).filter(Boolean).sort()
    }))
    : [{
      branchId: String(sequence.matchedSequence?.branchId ?? sequence.branchId ?? '').trim(),
      sectionIds: (sequence.matchedSections ?? sequence.matchedRouteSections ?? []).map(section => String(section?.id ?? section?.routeSectionId ?? '').trim()).filter(Boolean).sort()
    }];
  const topologyIdentity = JSON.stringify(topologyIdentities.sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))));
  const oppositeText = String(service[oppositeSide] ?? '').trim().toLowerCase();
  return [
    'conflict', side,
    service.source?.lineId ?? service.routeNumber,
    service.source?.directionId ?? service.directionFamily ?? service.direction,
    service.source?.serviceType ?? service.serviceType,
    topologyIdentity,
    endpointIds.join(','),
    oppositeIds.join(',') || oppositeText
  ].map(value => String(value ?? '').trim().toLowerCase()).join('|');
}

function materialPlannerEndpointUncertainty(service, side, decision) {
  if (service?.plannerEndpointMateriality === 'non-material') return false;
  if (service?.plannerEndpointMateriality === 'material') return true;
  if (!decision.unresolved) return false;
  const routeKnown = Boolean(String(service?.routeNumber ?? '').trim());
  const directionKnown = Boolean(String(service?.directionFamily || service?.direction || '').trim());
  const structuralAmbiguity = service?.plannerStructuralBranchResolved === false
    || service?.plannerServiceFamilyResolved === false
    || service?.shortWorkingIdentityResolved === false
    || service?.tflRouteSequenceEvidence?.status === 'ambiguous-or-incomplete-link';
  if (side === 'origin' && routeKnown && directionKnown && resolvedPlannerDestination(service) && !structuralAmbiguity) return false;
  if (decision.conflict && side !== 'origin') return true;
  return true;
}

function partialDetail(reviewItems) {
  const count = reviewItems.length;
  return `${count} evidence item${count === 1 ? '' : 's'} ${count === 1 ? 'needs' : 'need'} review`;
}

export function createBusAssessment({ stopDiscovery, timetableData, accessRouting, referenceData = null } = {}) {
  if (!stopDiscovery?.nearbyStops || !timetableData?.servicesForStops || !accessRouting?.matrix) throw new Error('Stop discovery, timetable data and access routing are required.');

  async function discoverStops(site, radius, forceRefresh, cachedDiscovery = null) {
    if (cachedDiscovery && Number(cachedDiscovery.radiusMetres) === Number(radius) && cachedDiscovery.stopsResult) return cachedDiscovery;
    const stopsResult = await stopDiscovery.nearbyStops(site, { radius, forceRefresh });
    if (!stopsResult.ok) return { stopsResult, discovered: [], radiusMetres: Number(radius) };
    const discoveredStops = groupStopsForPresentation(stopsResult.data);
    return { stopsResult, discovered: discoveredStops, radiusMetres: Number(radius) };
  }

  async function prepareStops(site, radius, forceRefresh, cachedDiscovery = null, onProgress = () => {}) {
    const discovered = await discoverStops(site, radius, forceRefresh, cachedDiscovery);
    if (!discovered.stopsResult.ok) return { stopsResult: discovered.stopsResult, enriched: [] };
    const discoveredStops = discovered.discovered ?? [];
    if (!discoveredStops.length) return { ...discovered, enriched: [] };
    onProgress({ phase: 'routing-stops', completed: 0, total: discoveredStops.length, detail: discoveredStops.length + ' stops' });
    const [walkingResult, cyclingResult] = await Promise.all([
      accessRouting.matrix(site, discoveredStops, 'walk'),
      accessRouting.matrix(site, discoveredStops, 'cycle')
    ]);
    const enriched = groupStopsForPresentation(discoveredStops.map((stop, index) => ({ ...stop, walking: routingFor(walkingResult, index), cycling: routingFor(cyclingResult, index) })));
    onProgress({ phase: 'routing-stops', completed: enriched.length, total: discoveredStops.length });
    return { ...discovered, enriched, walkingResult, cyclingResult };
  }

  async function nearestTimetable(enrichedStops, options, warnings, onProgress = () => {}) {
    const remaining = [...enrichedStops];
    let lastResult = null;
    while (remaining.length) {
      const selection = selectNearestStopGroup(remaining);
      if (!selection.ok) return { selectedStops: [], services: [], servicesResult: lastResult, nearestGroup: null, warnings };
      onProgress({ phase: 'checking-timetables' });
      const result = await timetableData.servicesForStops(selection.stops, { ...options, onProgress });
      lastResult = result;
      const conclusion = timetableConclusion(result, selection);
      if (conclusion === 'MATCHED') {
        return { selectedStops: selection.stops, services: result.data, servicesResult: result, nearestGroup: Object.freeze({ name: selection.groupName, anchorStopId: selection.anchor.id, anchorWalkingDistanceMetres: selection.anchor.walking.distanceMetres, basis: `${selection.basis} Detailed timetable evidence was requested only for this candidate group.` }), warnings };
      }
      if (conclusion === 'UNRESOLVED') {
        return {
          selectedStops: selection.stops,
          services: result.ok ? (result.data ?? []) : [],
          servicesResult: result,
          nearestGroup: Object.freeze({ name: selection.groupName, anchorStopId: selection.anchor.id, anchorWalkingDistanceMetres: selection.anchor.walking.distanceMetres, conclusion, basis: `${selection.basis} The nearest candidate was retained because timetable evidence was unresolved; a farther group was not substituted.` }),
          warnings: [...new Set([...(warnings ?? []), 'The nearest candidate group was retained because timetable evidence was unavailable or unresolved; ATLAS did not substitute a farther group.'])]
        };
      }
      if (conclusion === 'NO_CURRENT_MATCH') {
        return {
          selectedStops: selection.stops,
          services: result.data ?? [],
          servicesResult: result,
          nearestGroup: Object.freeze({ name: selection.groupName, anchorStopId: selection.anchor.id, anchorWalkingDistanceMetres: selection.anchor.walking.distanceMetres, conclusion, basis: `${selection.basis} The nearest candidate was retained after no current timetable match was established; a farther group was not substituted.` }),
          warnings: [...new Set([...(warnings ?? []), 'The nearest candidate group was retained because no current timetable match was established. This does not establish that no public service operates where source coverage is incomplete.'])]
        };
      }
      const selectedIds = new Set(selection.stops.map(stopKey));
      remaining.splice(0, remaining.length, ...remaining.filter(stop => !selectedIds.has(stopKey(stop))));
    }
    return { selectedStops: [], services: [], servicesResult: lastResult, nearestGroup: null, warnings };
  }

  async function assess(site, { radius = 700, forceRefresh = false, mode = 'full', discovery = null, onProgress = () => {} } = {}) {
    const assessmentMode = mode === 'nearest' ? 'nearest' : 'full';
    const selectedRadiusMetres = Number(radius);
    let actualDiscoveryRadiusMetres = selectedRadiusMetres;
    onProgress({ phase: 'finding-stops' });
    let prepared = await prepareStops(site, radius, forceRefresh, discovery, onProgress);
    if (!prepared.stopsResult.ok) {
      onProgress({ phase: 'unavailable', detail: 'The required stop evidence could not be checked.' });
      return Object.freeze({ ok: false, stage: 'stops', code: prepared.stopsResult.code, message: prepared.stopsResult.message, warnings: prepared.stopsResult.warnings ?? [], stopsResult: prepared.stopsResult, servicesResult: null });
    }
    let enrichedDiscoveredStops = prepared.enriched;
    if (!enrichedDiscoveredStops.length) {
      const stopCoverageComplete = prepared.stopsResult.provenance?.stopCoverageComplete !== false;
      const reviewItems = stopCoverageComplete ? [] : [createReviewItem({ id: 'stop-source-coverage:0', code: 'stop-source-coverage', source: 'NaPTAN', message: 'Stop-source coverage was incomplete; no authoritative zero-stop conclusion was made.' })];
      onProgress({ phase: stopCoverageComplete ? 'complete' : 'partial', detail: stopCoverageComplete ? 'Complete' : partialDetail(reviewItems) });
      return Object.freeze({
        ok: true,
        status: stopCoverageComplete ? 'complete' : 'partial',
        assessmentMode,
        discoveredStopCount: 0,
        scope: { stopCount: 0, routeCount: 0, pairCount: 0 },
        stops: [],
        services: [],
        serviceSummaries: [],
        plannerServiceSummaries: [],
        wording: stopCoverageComplete
          ? 'No authoritative bus stops were found within the selected discovery radius.'
          : 'No bus stops were returned, but required stop-source coverage was incomplete; ATLAS could not make an authoritative zero-stop conclusion.',
        warnings: [...new Set([...(prepared.stopsResult.warnings ?? []), ...(!stopCoverageComplete ? ['Required stop-source coverage was incomplete; zero returned stops do not establish authoritative zero bus stops.'] : [])])],
        reviewItems: Object.freeze(reviewItems),
        provenance: { stops: { ...prepared.stopsResult.provenance, radiusMetres: actualDiscoveryRadiusMetres, selectedRadiusMetres, actualDiscoveryRadiusMetres } }
      });
    }

    const commonWarnings = [
      ...(prepared.stopsResult.warnings ?? []),
      ...(prepared.walkingResult?.warnings ?? []),
      ...(prepared.cyclingResult?.warnings ?? [])
    ];
    let selectedStops = enrichedDiscoveredStops;
    let nearestGroup = null;
    let servicesResult;
    let services = [];
    let assessmentWarnings = commonWarnings;
    if (assessmentMode === 'nearest') {
      let nearest = await nearestTimetable(enrichedDiscoveredStops, { forceRefresh, site }, commonWarnings, onProgress);
      if (!nearest.nearestGroup && Number(radius) < 2000) {
        const expanded = await prepareStops(site, 2000, forceRefresh, null, onProgress);
        if (expanded.stopsResult.ok) {
          prepared = expanded;
          actualDiscoveryRadiusMetres = 2000;
          enrichedDiscoveredStops = expanded.enriched;
          nearest = await nearestTimetable(expanded.enriched, { forceRefresh, site }, [...commonWarnings, `Nearest search expanded from ${selectedRadiusMetres} m to 2,000 m because no stop group with a valid routed walking distance was identified in the initial radius.`], onProgress);
        }
      }
      assessmentWarnings = nearest.warnings;
      selectedStops = nearest.selectedStops.length ? nearest.selectedStops : enrichedDiscoveredStops;
      servicesResult = nearest.servicesResult;
      services = nearest.services;
      nearestGroup = nearest.nearestGroup;
    } else {
      onProgress({ phase: 'checking-timetables' });
      servicesResult = await timetableData.servicesForStops(enrichedDiscoveredStops, { forceRefresh, site, onProgress });
      services = servicesResult.ok ? servicesResult.data : [];
    }
    onProgress({ phase: 'reconciling-evidence' });
    const serviceSummaries = buildServiceSummaries(selectedStops, services);
    const endpointResolution = await resolvePlannerEndpointDecisions(serviceSummaries, referenceData, { forceRefresh });
    const resolvedServiceSummaries = endpointResolution.services;
    onProgress({ phase: 'preparing-assessment' });
    const builtPlannerServiceSummaries = buildPlannerBusServiceSummaries(resolvedServiceSummaries, selectedStops);
    const deliberatelyOmittedOperatorIds = new Set(services
      .filter(service => service?.source?.operatorProvenance?.tier === 'intentionally-omitted')
      .flatMap(service => [service.id, ...(service.sourceRecordIds ?? [])])
      .map(value => String(value ?? '').trim()).filter(Boolean));
    const plannerServiceSummaries = builtPlannerServiceSummaries.map(row => {
      const raw = row.rawServiceSummaries ?? [];
      const rowEvidenceIds = new Set(raw.flatMap(service => [service.id, ...(service.sourceRecordIds ?? [])]).map(value => String(value ?? '').trim()).filter(Boolean));
      const omittedEvidencePresent = [...rowEvidenceIds].some(id => deliberatelyOmittedOperatorIds.has(id));
      const omissionOnly = raw.length > 0
        && omittedEvidencePresent
        && raw.every(service => [...[service.id, ...(service.sourceRecordIds ?? [])].map(value => String(value ?? '').trim())].some(id => deliberatelyOmittedOperatorIds.has(id)) || String(service.operator ?? '').trim());
      return omissionOnly && !String(row.operator ?? '').trim()
        ? Object.freeze({ ...row, operator: 'Operator not supplied in the timetable', operatorAttributionState: 'intentionally-omitted-preview' })
        : row;
    });
    // Source diagnostics remain attached to their evidence records, but
    // planner-facing operator/identity warnings are evaluated after public
    // service reconciliation.  This prevents an unresolved national copy
    // from warning against a row whose named authoritative operator already
    // won the public-service decision.
    const resolvedPrincipalSourceIds = new Set(plannerServiceSummaries
      .filter(row => row?.principalLocationState !== 'unresolved' && (row?.principalLocations?.length ?? 0) > 0)
      .flatMap(row => (row?.rawServiceSummaries ?? []).flatMap(service => [service?.id, ...(service?.sourceRecordIds ?? [])]))
      .map(value => String(value ?? '').trim()).filter(Boolean));
    const resolvedPrincipalRoutes = new Set(plannerServiceSummaries
      .filter(row => row?.principalLocationState !== 'unresolved' && (row?.principalLocations?.length ?? 0) > 0)
      .flatMap(row => [row.routeNumber, ...(row.publicRouteNumbers ?? []), ...(row.routeNumbers ?? [])]
        .map(value => String(value ?? '').trim()).filter(Boolean)));
    const unresolvedPrincipalRoutes = new Set(plannerServiceSummaries
      .filter(row => row?.principalLocationState === 'unresolved' || !(row?.principalLocations?.length ?? 0))
      .flatMap(row => [row.routeNumber, ...(row.publicRouteNumbers ?? []), ...(row.routeNumbers ?? [])]
        .map(value => String(value ?? '').trim()).filter(Boolean)));
    const plannerSourceWarnings = [...new Set([
      ...resolvedServiceSummaries.flatMap(service => [
        ...(service.sourceWarnings ?? []).filter(warning => !/principal locations could not be safely mapped/i.test(String(warning))
          || ![service?.id, ...(service?.sourceRecordIds ?? [])].map(value => String(value ?? '').trim()).filter(Boolean).every(id => resolvedPrincipalSourceIds.has(id))),
        ...(service.endpointResolutionWarnings ?? [])
      ]),
      ...plannerServiceSummaries.flatMap(service => plannerSourceWarning(service))
    ])];
    const sourceWarningIsSafelyResolved = service => {
      const ids = [service?.id, ...(service?.sourceRecordIds ?? [])]
        .map(value => String(value ?? '').trim()).filter(Boolean);
      if (ids.length > 0 && ids.every(id => resolvedPrincipalSourceIds.has(id))) return true;
      const route = String(service?.routeNumber ?? '').trim();
      return Boolean(route && resolvedPrincipalRoutes.has(route) && !unresolvedPrincipalRoutes.has(route));
    };
    const unresolvedPrincipalLocationWarnings = new Set(services
      .filter(service => !sourceWarningIsSafelyResolved(service))
      .flatMap(service => service.sourceWarnings ?? [])
      .map(String).filter(warning => /principal locations could not be safely mapped/i.test(warning)));
    const reconcilePrincipalLocationWarning = warning => !/principal locations could not be safely mapped/i.test(String(warning))
      || unresolvedPrincipalLocationWarnings.has(String(warning));
    const routesByStop = new Map(selectedStops.map(stop => [stopKey(stop), new Set()]));
    for (const service of services) for (const [id, schedule] of Object.entries(service.stopSchedules ?? {})) if (routesByStop.has(id) && service.routeNumber && hasScheduledEvidence(schedule)) routesByStop.get(id).add(String(service.routeNumber));
    selectedStops = selectedStops.map(stop => {
      const timetableEvidence = buildStopTimetableEvidence(stop, services, servicesResult);
      const routes = [...new Set([...(stop.routes ?? []), ...(routesByStop.get(stopKey(stop)) ?? new Set())])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      const routeEvidence = routes.map(route => exactRouteStopEvidence(stop, route, services, servicesResult?.provenance ?? {}));
      return Object.freeze({ ...stop, routes, routeEvidence: Object.freeze(routeEvidence), timetableMatch: (routesByStop.get(stopKey(stop))?.size ?? 0) > 0, timetableEvidence: timetableEvidence.label, timetableEvidenceStatus: timetableEvidence.status, timetableEvidenceSources: timetableEvidence.sources ?? [] });
    });
    const warnings = [...new Set([...(assessmentWarnings ?? commonWarnings), ...(servicesResult?.warnings ?? []), ...collectServiceWarnings(services), ...plannerSourceWarnings, ...(!servicesResult?.ok ? ['Timetable information is unavailable. Stop and routed-access results are still shown.'] : []), ...(!prepared.walkingResult?.ok ? ['Walking routes could not be checked. Please try again.'] : []), ...(!prepared.cyclingResult?.ok ? ['Cycling routes could not be checked. Please try again.'] : [])].filter(reconcilePrincipalLocationWarning))];
    const routingComplete = selectedStops.every(stop => stop.walking.status === 'routed' && stop.cycling.status === 'routed');
    const stopCoverageComplete = prepared.stopsResult.provenance?.stopCoverageComplete !== false;
    const nationalEvidenceComplete = servicesResult?.provenance?.nationalSourceAvailable !== false && !(servicesResult?.provenance?.nationalUnresolvedRoutes?.length);
    const unresolvedIdentityCount = new Set([
      ...(servicesResult?.provenance?.unresolvedRequestIdentities ?? []),
      ...(servicesResult?.provenance?.nationalUnresolvedRequestIdentities ?? [])
    ].map(String)).size;
    const timetablesComplete = Boolean(servicesResult?.ok) && servicesResult?.provenance?.sourceCompleteness !== 'PARTIAL' && !Number(servicesResult?.provenance?.failedShardCount || 0) && nationalEvidenceComplete && Number(servicesResult?.provenance?.unprocessedRequests || 0) === 0 && Math.max(Number(servicesResult?.provenance?.unresolvedRequests || 0), unresolvedIdentityCount) === 0;
    const status = stopCoverageComplete && timetablesComplete && serviceSummaries.length && routingComplete ? 'complete' : 'partial';
    const reviewEvidence = buildReviewItems({ selectedStops, services, serviceSummaries: resolvedServiceSummaries, plannerServiceSummaries, servicesResult, warnings, prepared, stopCoverageComplete, routingComplete });
    const reviewItems = reviewEvidence.filter(item => item.actionability !== 'diagnostic');
    const reviewDiagnostics = reviewEvidence.filter(item => item.actionability === 'diagnostic');
    const selectedIds = new Set(selectedStops.map(stopKey));
    const routes = new Set(enrichedDiscoveredStops.flatMap(stop => stop.routes ?? []));
    onProgress({ phase: status === 'complete' ? 'complete' : 'partial', detail: status === 'complete' ? 'Complete' : partialDetail(reviewItems) });
    const wordingBase = buildControlledBusWording(plannerServiceSummaries, { nearestGroupName: nearestGroup?.name ?? null, nearestConclusion: nearestGroup?.conclusion ?? null });
    return Object.freeze({ ok: true, status, assessmentMode, discoveredStopCount: enrichedDiscoveredStops.length, scope: { stopCount: enrichedDiscoveredStops.length, routeCount: routes.size, pairCount: routePairs(enrichedDiscoveredStops).size }, nearestGroup, stops: Object.freeze(selectedStops), services: Object.freeze(services), serviceSummaries: Object.freeze(resolvedServiceSummaries), plannerServiceSummaries: Object.freeze(plannerServiceSummaries), endpointResolution: Object.freeze(endpointResolution), wording: wordingBase, warnings: Object.freeze(warnings), reviewItems: Object.freeze(reviewItems), reviewDiagnostics: Object.freeze(reviewDiagnostics), provenance: Object.freeze({ stops: { ...prepared.stopsResult.provenance, radiusMetres: actualDiscoveryRadiusMetres, selectedRadiusMetres, actualDiscoveryRadiusMetres }, timetables: servicesResult?.provenance ?? {}, endpoints: endpointResolution.provenance ?? {}, walking: prepared.walkingResult?.provenance ?? {}, cycling: prepared.cyclingResult?.provenance ?? {} }), evidence: Object.freeze((prepared.stopsResult.evidence ?? []).filter(item => assessmentMode === 'full' || selectedIds.has(item?.subject?.id))) });
  }

  async function inspectScope(site, { radius = 700, forceRefresh = false } = {}) {
    const discovered = await discoverStops(site, radius, forceRefresh);
    if (!discovered.stopsResult.ok) return Object.freeze({ ok: false, code: discovered.stopsResult.code, message: discovered.stopsResult.message, warnings: discovered.stopsResult.warnings ?? [] });
    const stops = discovered.discovered ?? [];
    const routes = new Set(stops.flatMap(stop => stop.routes ?? []));
    return Object.freeze({ ok: true, scope: Object.freeze({ stopCount: stops.length, routeCount: routes.size, pairCount: routePairs(stops).size }), warnings: discovered.stopsResult.warnings ?? [], discovery: Object.freeze(discovered) });
  }

  return Object.freeze({ id: 'atlas-bus-assessment-v1', assess, inspectScope });
}
