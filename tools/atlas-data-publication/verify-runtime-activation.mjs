import { atlasRuntimeDataEndpoint } from '../../atlas/config/atlas-runtime-data-endpoint.mjs';
import { loadRuntimeDataSources } from '../../src/atlas/infrastructure/runtime-data-configuration.mjs';

const [, , endpoint = atlasRuntimeDataEndpoint.endpoint, expectedVersion = ''] = process.argv;
const origin = new URL(endpoint).origin;
const loaded = await loadRuntimeDataSources({ endpoint, locationOrigin: origin,
  trustedDataPathPrefixes: atlasRuntimeDataEndpoint.trustedDataPathPrefixes,
  applicationVersion: atlasRuntimeDataEndpoint.applicationVersion });
if (expectedVersion && loaded.pointer.publicationVersion !== expectedVersion)
  throw new Error(`Active runtime data version ${loaded.pointer.publicationVersion} differs from expected ${expectedVersion}.`);
if (loaded.config.datasets.tnds.activeRoots.length !== 5)
  throw new Error('Active runtime publication does not contain exactly five TNDS roots.');
console.log(JSON.stringify({
  result: 'verified',
  publicationVersion: loaded.pointer.publicationVersion,
  busSlot: loaded.config.datasets.bus.slot,
  tndsBank: loaded.config.datasets.tnds.activeBank,
  tndsRootCount: loaded.config.datasets.tnds.activeRoots.length,
  currentness: loaded.config.generatedAt,
  optionalIbus: loaded.status.optionalSources.tflIbus.state
}, null, 2));
