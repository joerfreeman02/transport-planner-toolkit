import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIG_SCHEMA = 'atlas-qualification-five-root-bank-config-v1';
const HEALTH_MARKER_PATH = 'atlas-publication-site.json';

function expectedIdentity(root) {
  const id = String(root?.id ?? '');
  if (!/^[AB][1-5]$/.test(id)) throw new Error(`Unsupported qualification root identity ${id || '<missing>'}.`);
  const slug = `atlas-tnds-${id.toLowerCase()}`;
  return { id, repository: `joerfreeman02/${slug}`, siteUrl: `https://joerfreeman02.github.io/${slug}/` };
}

export function validateQualificationRootConfig(config) {
  if (config?.schema !== CONFIG_SCHEMA || !Array.isArray(config.banks) || config.banks.length !== 2) {
    throw new Error(`Qualification root config must use ${CONFIG_SCHEMA} and define two banks.`);
  }
  const banks = new Map();
  const seenRoots = new Set();
  for (const bank of config.banks) {
    const id = String(bank?.id ?? '');
    if (!['A', 'B'].includes(id) || banks.has(id) || bank.allocationMode !== 'service-shard-balanced-v1' || !Array.isArray(bank.roots) || bank.roots.length !== 5) {
      throw new Error(`Bank ${id || '<missing>'} must be unique and contain five balanced roots.`);
    }
    const roots = bank.roots.map(root => {
      const expected = expectedIdentity(root);
      if (expected.id[0] !== id || root.repository !== expected.repository || root.siteUrl !== expected.siteUrl) {
        throw new Error(`Bank ${id} root ${expected.id} does not match its verified repository and Pages URL.`);
      }
      if (seenRoots.has(expected.id)) throw new Error(`Duplicate publication root ${expected.id}.`);
      seenRoots.add(expected.id);
      return expected;
    });
    banks.set(id, { id, allocationMode: bank.allocationMode, roots });
  }
  if (banks.size !== 2 || seenRoots.size !== 10) throw new Error('Qualification config must bind all ten unique A1–A5 and B1–B5 roots.');
  return [...banks.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export async function verifyQualificationRoots(config, { fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const banks = validateQualificationRootConfig(config);
  const roots = banks.flatMap(bank => bank.roots);
  const results = await Promise.all(roots.map(async root => {
    for (const relative of [HEALTH_MARKER_PATH, '.nojekyll']) {
      const url = new URL(relative, root.siteUrl);
      let response;
      try {
        response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      } catch (error) {
        throw new Error(`${root.id} ${relative} request failed: ${error.message}`);
      }
      if (!response.ok) throw new Error(`${root.id} ${relative} returned HTTP ${response.status}.`);
      if (relative === HEALTH_MARKER_PATH) {
        let marker;
        try { marker = await response.json(); } catch { throw new Error(`${root.id} health marker is not valid JSON.`); }
        if (marker?.schema !== 'atlas-publication-site-v1') throw new Error(`${root.id} health marker schema is invalid.`);
      }
    }
    return { ...root, state: 'healthy', healthMarker: new URL(HEALTH_MARKER_PATH, root.siteUrl).href };
  }));
  return { schema: 'atlas-qualification-root-health-v1', state: 'passed', bankCount: banks.length, rootCount: roots.length, roots: results };
}

async function main() {
  const index = process.argv.indexOf('--banks-file');
  if (index < 0 || !process.argv[index + 1]) throw new Error('Usage: verify-qualification-roots.mjs --banks-file <qualification-banks.json>');
  const config = JSON.parse(await fs.readFile(path.resolve(process.argv[index + 1]), 'utf8'));
  const result = await verifyQualificationRoots(config);
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(`Qualification root verification failed: ${error.message}`); process.exitCode = 1; });
}
