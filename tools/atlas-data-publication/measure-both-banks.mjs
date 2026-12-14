import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureCandidateDatasets, selectOppositeTndsBank } from './publication.mjs';

export function resolveBalancedBankAssignments(activeConfig, banks) {
  if (!Array.isArray(banks) || banks.length !== 2) throw new Error('Balanced capacity measurement requires exactly two configured TNDS banks.');
  const normalised = banks.map(bank => ({ ...bank, id: String(bank.id), roots: bank.roots ?? [] }));
  const ids = normalised.map(bank => bank.id);
  if (new Set(ids).size !== 2 || !ids.includes('A') || !ids.includes('B')) throw new Error('Balanced capacity measurement requires the configured Bank A and Bank B identities.');
  const rootIds = [];
  for (const bank of normalised) {
    if (bank.allocationMode !== 'service-shard-balanced-v1' || bank.roots.length !== 5) throw new Error(`Bank ${bank.id} must use service-shard-balanced-v1 with exactly five roots.`);
    const bankRootIds = bank.roots.map(root => String(root.id ?? ''));
    if (bankRootIds.some(id => !id) || new Set(bankRootIds).size !== 5) throw new Error(`Bank ${bank.id} must have five unique, non-empty root identities.`);
    for (const root of bank.roots) {
      const id = String(root.id);
      const expectedRepository = `joerfreeman02/atlas-tnds-${id.toLowerCase()}`;
      const expectedSiteUrl = `https://joerfreeman02.github.io/atlas-tnds-${id.toLowerCase()}/`;
      if (root.repository !== expectedRepository || root.siteUrl !== expectedSiteUrl) throw new Error(`Bank ${bank.id} root ${id} is not bound to its verified repository and Pages identity.`);
      if (Array.isArray(root.regions) && root.regions.length) throw new Error(`Balanced bank root ${id} must not assign whole regions.`);
    }
    rootIds.push(...bankRootIds);
  }
  if (new Set(rootIds).size !== 10) throw new Error('Bank A and Bank B must use ten unique root identities.');
  const activeBank = String(activeConfig?.datasets?.tnds?.activeBank ?? '');
  if (!ids.includes(activeBank)) throw new Error('The retained runtime configuration must identify active Bank A or Bank B.');
  const primary = selectOppositeTndsBank(activeBank, normalised);
  const alternate = normalised.find(bank => bank.id !== primary.id);
  return { primary, alternate };
}

export async function measureBothBanks({ candidateSite, activeConfig, banks, measure = measureCandidateDatasets }) {
  const assignments = resolveBalancedBankAssignments(activeConfig, banks);
  const reports = {};
  for (const bank of [assignments.primary, assignments.alternate]) {
    const report = await measure(candidateSite, {
      rootIds: bank.roots.map(root => String(root.id)),
      allocationMode: bank.allocationMode,
    });
    if (report?.tnds?.coverage !== 'complete-national-region-set' || report?.proposedPublication?.bankRootCount !== 5
        || report?.proposedPublication?.allocationMode !== 'service-shard-balanced-v1'
        || report?.proposedPublication?.allRootsFitSafeLimit !== true
        || report?.proposedPublication?.roots?.length !== 5
        || report.proposedPublication.roots.some(root => root.fit !== true)) {
      throw new Error(`Bank ${bank.id} candidate measurement did not prove complete, five-root safe capacity.`);
    }
    report.tnds.candidateBankId = bank.id;
    reports[bank.id] = report;
  }
  if (reports[assignments.primary.id].tnds.sha256 !== reports[assignments.alternate.id].tnds.sha256) {
    throw new Error('The two bank capacity reports were not measured from the same TNDS candidate payload.');
  }
  return { ...assignments, reports };
}

function option(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
}

async function main() {
  const candidateSite = option('--candidate-site');
  const configPath = option('--config');
  const banksPath = option('--banks-file');
  const primaryOutput = option('--primary-output');
  const alternateOutput = option('--alternate-output');
  if (![candidateSite, configPath, banksPath, primaryOutput, alternateOutput].every(Boolean)) {
    throw new Error('Usage: measure-both-banks.mjs --candidate-site <path> --config <json> --banks-file <qualification-banks.json> --primary-output <path> --alternate-output <path>');
  }
  const activeConfig = JSON.parse(await fs.readFile(path.resolve(configPath), 'utf8'));
  const bankConfig = JSON.parse(await fs.readFile(path.resolve(banksPath), 'utf8'));
  if (bankConfig?.schema !== 'atlas-qualification-five-root-bank-config-v1') throw new Error('The five-root capacity configuration has an unsupported schema.');
  const banks = bankConfig.banks;
  const { primary, alternate, reports } = await measureBothBanks({ candidateSite: path.resolve(candidateSite), activeConfig, banks });
  for (const [bank, output] of [[primary, primaryOutput], [alternate, alternateOutput]]) {
    const resolved = path.resolve(output);
    await fs.mkdir(path.dirname(resolved), { recursive: true });
    await fs.writeFile(resolved, `${JSON.stringify(reports[bank.id], null, 2)}\n`);
  }
  console.log(JSON.stringify({ schema: 'atlas-balanced-bank-capacity-evidence-v1', candidateBanks: [primary.id, alternate.id], primaryReport: path.resolve(primaryOutput), alternateReport: path.resolve(alternateOutput), sharedTndsSha256: reports[primary.id].tnds.sha256 }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(`Balanced bank measurement failed: ${error.message}`); process.exitCode = 1; });
}
