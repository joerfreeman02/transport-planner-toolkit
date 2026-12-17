import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { chromium } from 'playwright';
import { mockAccessRouting, mockMapTiles } from './browser-test-helpers.mjs';

const [url] = process.argv.slice(2);
if (!url || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Pass an isolated local review URL.');
function unzipDocument(bytes) {
  for (let i = 0; i + 46 < bytes.length; i++) {
    if (bytes.readUInt32LE(i) !== 0x02014b50) continue;
    const method = bytes.readUInt16LE(i + 10), size = bytes.readUInt32LE(i + 20), n = bytes.readUInt16LE(i + 28), local = bytes.readUInt32LE(i + 42);
    if (bytes.subarray(i + 46, i + 46 + n).toString() !== 'word/document.xml') continue;
    const offset = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(offset, offset + size);
    return (method === 8 ? inflateRawSync(data) : data).toString('utf8');
  }
  throw new Error('Word document XML missing.');
}
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ acceptDownloads: true });
  await page.clock.install({ time: new Date('2026-12-16T14:38:00Z') });
  await mockAccessRouting(page); await mockMapTiles(page);
  await page.route('https://api.tfl.gov.uk/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(new URL(route.request().url()).pathname === '/StopPoint' ? { stopPoints: [] } : []) }));
  await page.route('https://nominatim.openstreetmap.org/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ lat: '51.6863023', lon: '-0.0356086', display_name: 'Berkley Avenue, Waltham Cross', address: { town: 'Waltham Cross' } }]) }));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const modules = page.locator('button[data-view="modules"]'); if (await modules.isVisible()) await modules.click();
  await page.locator('.quick-start a[href="#bus"]').click();
  await page.locator('#address').fill('Berkley Avenue, Waltham Cross');
  await page.locator('#addressForm button[type="submit"]').click();
  await page.locator('#candidateList button').filter({ hasText: 'Use this result' }).click();
  await page.locator('#confirmAssessmentPoint').click(); await page.locator('#radius').fill('700');
  await page.locator('[data-workflow-step="3"]').click(); await page.locator('[data-workflow-step="4"]').click();
  await page.locator('#findStops').click();
  await page.waitForFunction(() => ['complete','partial','unavailable'].includes(document.querySelector('#taskStatus')?.dataset.phase) || [...document.querySelectorAll('#assessmentScope button')].some(b => b.textContent.includes('Continue full assessment')), null, { timeout: 180000 });
  const more = page.locator('#assessmentScope button').filter({ hasText: 'Continue full assessment' }); if (await more.count()) await more.click();
  await page.waitForFunction(() => ['complete','partial','unavailable'].includes(document.querySelector('#taskStatus')?.dataset.phase), null, { timeout: 180000 });
  await page.locator('#sourceChecksDetails > summary').click();
  const summary = page.locator('.review-topic-summary').filter({ hasText: 'Routes 66 ·' });
  assert.equal(await summary.count(), 1, 'One calendar review topic for this route, stop and source.');
  assert.match(await summary.innerText(), /9 records/);
  await summary.click();
  const topic = summary.locator('..');
  const timing = await topic.locator(':scope > ul > li').allTextContents();
  assert.equal(timing.length, 8, 'All distinct unconfirmed timing statements remain available.');
  await topic.locator('.review-topic-evidence > summary').click();
  assert.equal(await topic.locator('.review-topic-evidence li').count(), 9, 'All original records remain available.');
  await page.locator('#goToExportBottom').click();
  const ack = page.locator('#plannerReviewAcknowledgement'); assert.ok(await ack.isVisible());
  assert.equal(await page.locator('#exportBusWord').isEnabled(), false, 'Word export stays gated before acknowledgement.');
  assert.equal(await page.locator('#exportAssessmentMap').isEnabled(), false, 'A3 export stays gated before acknowledgement.');
  await ack.check();
  const wordWait = page.waitForEvent('download'); await page.locator('#exportBusWord').click();
  const word = await wordWait; const xml = unzipDocument(await readFile(await word.path()));
  assert.ok(xml.includes('Sources &amp; Checks - Review items'));
  for (const line of timing) assert.ok(xml.includes(line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')), `Missing Word timing ${line}`);
  const mapWait = page.waitForEvent('download'); await page.locator('#exportAssessmentMap').click();
  const map = await mapWait; const pdf = await readFile(await map.path());
  assert.equal(pdf.subarray(0, 8).toString(), '%PDF-1.4'); assert.ok(pdf.includes(Buffer.from('/MediaBox [0 0 1190.55 841.89]')));
  console.log('PASS one calendar topic, nine retained records, eight distinct timing statements, acknowledgement, Word and A3.');
} finally { await browser.close(); }
