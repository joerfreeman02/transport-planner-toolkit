// Format only at the presentation boundary. Routing and ranking retain full precision.
export function formatPlannerDistance(metres) {
  if (metres == null || metres === '') return '';
  const value = Number(metres);
  if (!Number.isFinite(value) || value < 0) return '';
  return `~${(Math.round(value / 5) * 5).toLocaleString('en-GB')} m`;
}
