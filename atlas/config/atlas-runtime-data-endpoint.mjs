// Trusted by the shipped ATLAS application. The mutable activation pointer
// cannot expand this origin or publication path allow-list.
export const atlasRuntimeDataEndpoint = Object.freeze({
  endpoint: 'https://joerfreeman02.github.io/atlas-bus-data/active.json',
  trustedDataPathPrefixes: Object.freeze([
    '/atlas-bus-data/',
    '/atlas-tnds-a1/', '/atlas-tnds-a2/', '/atlas-tnds-a3/', '/atlas-tnds-a4/', '/atlas-tnds-a5/',
    '/atlas-tnds-b1/', '/atlas-tnds-b2/', '/atlas-tnds-b3/', '/atlas-tnds-b4/', '/atlas-tnds-b5/'
  ]),
  applicationVersion: '2.0.0-beta.2'
});
