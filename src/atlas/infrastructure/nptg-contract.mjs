const SHA256 = /^[a-f0-9]{64}$/i;

export function normalizeNptgSourceHash(source, label = 'NPTG source') {
  const sha256 = source?.sha256;
  const sourceHash = source?.sourceHash;
  if (sha256 !== undefined && (typeof sha256 !== 'string' || !SHA256.test(sha256))) throw new Error(`${label} sha256 is invalid.`);
  if (sourceHash !== undefined && (typeof sourceHash !== 'string' || !SHA256.test(sourceHash))) throw new Error(`${label} sourceHash is invalid.`);
  if (sha256 === undefined && sourceHash === undefined) throw new Error(`${label} has no authoritative SHA-256 identity.`);
  if (sha256 !== undefined && sourceHash !== undefined && sha256.toLowerCase() !== sourceHash.toLowerCase()) throw new Error(`${label} sha256 and sourceHash conflict.`);
  return String(sourceHash ?? sha256).toLowerCase();
}
export function validateNptgLocalityShardPaths(localityShards, { requireNonEmpty = true } = {}) {
  if (!localityShards || typeof localityShards !== 'object' || Array.isArray(localityShards)
      || (requireNonEmpty && Object.keys(localityShards).length === 0)) throw new Error('NPTG locality shard map is missing or empty.');
  const keys = Object.keys(localityShards).sort();
  for (const key of keys) {
    const relative = localityShards[key];
    const parts = typeof relative === 'string' ? relative.split('/') : [];
    if (!key || typeof relative !== 'string' || !relative.startsWith('localities/') || parts.some(part => !part || part === '.' || part === '..' || part.startsWith('.')) || relative.includes('\\')) throw new Error(`NPTG candidate contains an unsafe locality-shard path: ${relative}`);
  }
  return keys;
}

export function validateNptgShardMap({ localityShards, shards, requireNonEmpty = true }) {
  const keys = validateNptgLocalityShardPaths(localityShards, { requireNonEmpty });
  if (!shards || typeof shards !== 'object' || Array.isArray(shards)) throw new Error('NPTG locality shard descriptors are missing.');
  if (JSON.stringify(keys) !== JSON.stringify(Object.keys(shards).sort())) throw new Error('NPTG locality shard descriptors do not match the shard map.');
  for (const key of keys) {
    const relative = localityShards[key];
    const descriptor = shards[key];
    if (!descriptor || descriptor.path !== relative || !Number.isSafeInteger(descriptor.bytes) || descriptor.bytes < 1 || !SHA256.test(String(descriptor.sha256 ?? ''))) throw new Error(`NPTG locality shard descriptor is invalid: ${key}`);
  }
  return keys;
}
