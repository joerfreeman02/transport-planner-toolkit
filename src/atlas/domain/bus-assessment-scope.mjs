import { buildServiceSummaries } from './bus-service-assessment.mjs';
import { buildPlannerBusServiceSummaries, plannerServiceSummariesForResult } from './bus-planner-summary.mjs';

const stopId = stop => String(stop?.id || stop?.sourceId || '');
const rowId = row => String(row?.id || `${row?.routeNumber}|${row?.operator}|${row?.origin}|${row?.destination}`);
const routeNumbers = row => (row.publicRouteNumbers ?? row.routeNumbers ?? [row.routeNumber]).map(String);

// Rebuild only affected planner rows from their original assessed source records.
// The source assessment remains intact so every selection can be reversed.
export function scopeBusAssessment(result, selectedStops, selectedServices) {
  if (!result) return null;
  const stops = (result.stops ?? []).filter(stop => selectedStops.has(stopId(stop)));
  const ids = new Set(stops.map(stopId));
  const originalRows = plannerServiceSummariesForResult(result);
  const rows = [];
  for (const row of originalRows) {
    const selectionId = rowId(row);
    const supported = (row.stopIds ?? []).filter(id => ids.has(String(id)));
    if (!selectedServices.has(selectionId) || !supported.length) continue;
    if (supported.length === (row.stopIds ?? []).length) {
      rows.push(row);
      continue;
    }
    const records = (row.rawServiceSummaries ?? []).flatMap(summary => summary.rawServiceSummaries ?? []);
    const uniqueRecords = [...new Map(records.map(record => [String(record.id), record])).values()];
    if (!uniqueRecords.length) continue;
    const summaries = buildServiceSummaries(stops, uniqueRecords);
    const rebuilt = buildPlannerBusServiceSummaries(summaries, stops);
    for (const item of rebuilt) {
      if (item.stopIds?.some(id => ids.has(String(id)))) rows.push({ ...item, id: selectionId });
    }
  }
  const scopedStops = stops.map(stop => {
    const routes = new Set(rows.filter(row => row.stopIds?.some(id => String(id) === stopId(stop))).flatMap(routeNumbers));
    return { ...stop, hadRecordedRoutes: (stop.routes ?? []).length > 0, routes: (stop.routes ?? []).filter(route => routes.has(String(route))) };
  });
  const rawRecords = rows.flatMap(row => (row.rawServiceSummaries ?? []).flatMap(summary => summary.rawServiceSummaries ?? []));
  const uniqueRecords = [...new Map(rawRecords.map(record => [String(record.id), record])).values()];
  const routes = new Set(rows.flatMap(routeNumbers));
  const originalRoutes = new Set(originalRows.flatMap(routeNumbers));
  // A terminal-only source record can require review without a departing row.
  // Retain its evidence at selected stops. Explicitly excluded rows stay excluded.
  const inSelection = item => {
    if (item.stop && !ids.has(String(item.stop))) return false;
    if (!item.route || routes.has(String(item.route))) return true;
    if (originalRoutes.has(String(item.route))) return false;
    return stops.some(stop => (!item.stop || stopId(stop) === String(item.stop))
      && (stop.routes ?? []).map(String).includes(String(item.route)));
  };
  return { ...result, assessmentScope: 'selected', stops: scopedStops, serviceSummaries: buildServiceSummaries(scopedStops, uniqueRecords), plannerServiceSummaries: rows,
    reviewItems: (result.reviewItems ?? []).filter(inSelection), reviewDiagnostics: (result.reviewDiagnostics ?? []).filter(inSelection) };
}
