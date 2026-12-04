export async function findRepresentativeRegionSample(manifest, region, probe, { maxCandidates = 32 } = {}) {
  const target = String(region).toUpperCase();
  const descriptors = Object.values(manifest?.serviceShards ?? {}).flat()
    .filter(item => String(item?.path ?? '').toLowerCase().includes(`-${target.toLowerCase()}-`) && Array.isArray(item?.stopIds))
    .sort((a, b) => String(a.path).localeCompare(String(b.path)));
  const seen = new Set();
  const rejected = [];
  for (const descriptor of descriptors) {
    for (const stopId of descriptor.stopIds) {
      const id = String(stopId);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (seen.size > maxCandidates) return { outcome: 'UNRESOLVED', reason: `No representative ${target} service was composed within the ${maxCandidates}-stop diagnostic bound.`, initialStopId: descriptors[0]?.stopIds?.[0] ?? null, rejectedStopIds: rejected };
      const result = await probe(id, descriptor);
      const matchingRows = (result?.data ?? []).filter(service => String(service.source?.region ?? '').toUpperCase() === target);
      if (matchingRows.length) return {
        outcome: 'PASS', region: target, selectedStopId: id, selectedDescriptorPath: descriptor.path,
        initialStopId: descriptors[0]?.stopIds?.[0] ?? null, rejectedStopIds: rejected,
        matchingRows: matchingRows.length,
        compositionEvidence: matchingRows.slice(0, 10).map(service => ({
          id: service.id ?? null, routeNumber: service.routeNumber ?? null, operator: service.operator ?? null,
          origin: service.origin ?? null, destination: service.destination ?? null, direction: service.direction ?? null,
          validFrom: service.validFrom ?? null, validTo: service.validTo ?? null,
          calendarProfileId: service.calendarProfileId ?? null, source: service.source ?? null
        })), result
      };
      rejected.push({ stopId: id, descriptorPath: descriptor.path, unresolvedRequestIdentities: result?.provenance?.unresolvedRequestIdentities ?? [], sourceCompleteness: result?.provenance?.sourceCompleteness ?? null });
    }
  }
  return { outcome: 'UNRESOLVED', reason: descriptors.length ? `No representative ${target} service was composed from ${seen.size} bounded candidate stop IDs.` : `No TNDS descriptor with stop IDs exists for ${target}.`, initialStopId: descriptors[0]?.stopIds?.[0] ?? null, rejectedStopIds: rejected };
}
