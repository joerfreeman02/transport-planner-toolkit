import { readFile } from 'node:fs/promises';
import { parseTndsTransXChangeServices } from '../../src/atlas/adapters/tnds-transxchange-adapter.mjs';

const [file, archive, preparedAt, ...stopIds] = process.argv.slice(2);
if (!file || !archive || !preparedAt || !stopIds.length) throw new Error('Usage: parse-au3-tnds-source-evidence.mjs <xml> <archive-member> <prepared-at> <stop-id...>');
const xml = await readFile(file, 'utf8');
const wanted = new Set(stopIds.map(String));
const services = parseTndsTransXChangeServices(xml, { region: 'SE', sourceArchive: archive, preparedAt });
const matches = services.filter(service => String(service.routeNumber ?? '').trim() === '230'
  && [...new Set([...(service.routePatternStopIds ?? []), ...Object.keys(service.stopSchedules ?? {})])].some(id => wanted.has(String(id))));
process.stdout.write(`${JSON.stringify({ services: matches })}\n`);
