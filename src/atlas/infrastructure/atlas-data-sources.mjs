import { atlasDataSources } from '../../../atlas/config/atlas-data-sources.mjs';

function normaliseRelativePath(relativePath) {
  const value = String(relativePath ?? '').replace(/^\/+/, '');
  if (!value || value.includes('..') || value.includes('\\')) throw new Error(`Invalid ATLAS reference-data path: ${relativePath}`);
  return value;
}

function normaliseBaseUrl(value) {
  const url = new URL(String(value));
  if (!url.href.endsWith('/')) url.pathname += '/';
  return url.href;
}

function datasetConfig(config, key) {
  const dataset = config?.datasets?.[key];
  if (!dataset?.baseUrl) throw new Error(`ATLAS reference-data dataset is not configured: ${key}`);
  return { ...dataset, baseUrl: normaliseBaseUrl(dataset.baseUrl) };
}

export function createAtlasDataSourceResolver(config = atlasDataSources) {
  const keys = ['bus', 'tnds', ...(config?.datasets?.nptg?.baseUrl ? ['nptg'] : []), ...(config?.datasets?.tflIbus?.baseUrl ? ['tflIbus'] : [])];
  const datasets = new Map(keys.map(key => [key, datasetConfig(config, key)]));
  function getDataset(key) {
    const dataset = datasets.get(key);
    if (!dataset) throw new Error(`ATLAS reference-data dataset is not configured: ${key}`);
    return dataset;
  }
  function baseUrl(key) { return getDataset(key).baseUrl; }
  function fileIntegrity(key, relativePath) {
    const path = normaliseRelativePath(relativePath);
    return config?.runtimeFileIntegrity?.[key]?.[path] ?? null;
  }
  function fileUrl(key, relativePath) {
    const dataset = getDataset(key);
    const path = normaliseRelativePath(relativePath);
    const exact = dataset.pathMap?.[path];
    if (exact) return pinPublication(new URL(path, normaliseBaseUrl(exact))).toString();
    const root = [...(dataset.pathRoots ?? [])]
      .filter(item => item?.prefix && item?.baseUrl && path.startsWith(String(item.prefix)))
      .sort((left, right) => String(right.prefix).length - String(left.prefix).length)[0];
    return pinPublication(new URL(path, normaliseBaseUrl(root?.baseUrl ?? dataset.baseUrl))).toString();
  }
  function pinPublication(url) {
    if (config?.runtimePinnedRequests && config.publicationVersion) url.searchParams.set('_atlas_data', String(config.publicationVersion));
    return url;
  }
  return Object.freeze({
    baseUrl,
    fileUrl,
    fileIntegrity,
    manifestUrl: key => fileUrl(key, getDataset(key).manifest || 'manifest.json'),
    publicationManifestUrl: key => fileUrl(key, getDataset(key).publicationManifest || 'publication-manifest.json')
  });
}

export { normaliseRelativePath };
