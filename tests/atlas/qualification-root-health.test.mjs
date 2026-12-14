import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateQualificationRootConfig, verifyQualificationRoots } from '../../tools/atlas-data-publication/verify-qualification-roots.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const config = JSON.parse(await fs.readFile(path.join(root, 'tools/atlas-data-publication/qualification-five-root-banks.json'), 'utf8'));
assert.equal(validateQualificationRootConfig(config).length, 2);
const requests = [];
const healthy = await verifyQualificationRoots(config, { fetchImpl: async url => {
  requests.push(String(url));
  return { ok: true, status: 200, json: async () => ({ schema: 'atlas-publication-site-v1' }) };
} });
assert.equal(healthy.state, 'passed');
assert.equal(healthy.rootCount, 10);
assert.equal(requests.length, 20);
assert.throws(() => validateQualificationRootConfig({ ...config, banks: [config.banks[0], { ...config.banks[1], roots: config.banks[1].roots.slice(0, 4) }] }), /five balanced roots/);
assert.throws(() => validateQualificationRootConfig({ ...config, banks: [config.banks[0], { ...config.banks[1], roots: config.banks[1].roots.map((item, index) => index ? item : { ...item, siteUrl: 'https://example.invalid/' }) }] }), /verified repository and Pages URL/);
await assert.rejects(() => verifyQualificationRoots(config, { fetchImpl: async () => ({ ok: false, status: 404 }) }), /returned HTTP 404/);
await assert.rejects(() => verifyQualificationRoots(config, { fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ schema: 'wrong' }) }) }), /schema is invalid/);
console.log('PASS five-root config identity and read-only health validation covers both banks.');
