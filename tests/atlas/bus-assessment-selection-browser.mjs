// Run against an isolated retained-data preview. The caller supplies its URL and clock.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mockAccessRouting, mockMapTiles } from './browser-test-helpers.mjs';

const [url, clock = '2026-12-16T14:38:00Z'] = process.argv.slice(2);
if (!url || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname))
  throw new Error('Pass the isolated local review URL and optional assessment clock.');
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.clock.install({ time: new Date(clock) });
  await mockMapTiles(page);
  await mockAccessRouting(page);
  await page.route('https://nominatim.openstreetmap.org/**', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify([{ lat: '51.852700', lon: '-0.454343',
      display_name: 'Pipers Lane, Aley Green, Caddington, England', address: { amenity: 'Pipers Lane', town: 'Caddington' } }])
  }));
  await page.route('https://api.tfl.gov.uk/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const modules = page.locator('button[data-view="modules"]');
  if (await modules.isVisible()) await modules.click();
  await page.locator('.quick-start a[href="#bus"]').click();
  await page.locator('#address').fill('Pipers Lane, Aley Green, Caddington');
  await page.locator('#addressForm button[type="submit"]').click();
  await page.locator('#candidateList button').filter({ hasText: 'Use this result' }).click();
  await page.locator('#confirmAssessmentPoint').click();
  await page.locator('#radius').fill('700');
  await page.locator('[data-workflow-step="3"]').click();
  await page.locator('[data-workflow-step="4"]').click();
  await page.locator('#findStops').click();
  await page.waitForFunction(() => ['complete', 'partial', 'unavailable'].includes(document.querySelector('#taskStatus')?.dataset.phase)
    || [...document.querySelectorAll('#assessmentScope button')].some(button => button.textContent.includes('Continue full assessment')), null, { timeout: 180000 });
  const more = page.locator('#assessmentScope button').filter({ hasText: 'Continue full assessment' });
  if (await more.count()) await more.click();
  await page.waitForFunction(() => ['complete', 'partial', 'unavailable'].includes(document.querySelector('#taskStatus')?.dataset.phase), null, { timeout: 180000 });
  const service = page.locator('#serviceRows tr[data-service-id]').filter({ has: page.locator('td[data-label="Route"]').filter({ hasText: /^230$/ }) }).first();
  const serviceId = await service.getAttribute('data-service-id');
  const before = await service.locator('td[data-label="Served at"]').innerText();
  const ref = before.match(/\[(\d+)\]/)?.[1];
  assert.ok(ref && (before.match(/\[\d+\]/g) || []).length > 1, 'A multi-stop service is required.');
  const stop = page.locator('#evidenceRows tr[data-stop-id]').filter({ has: page.locator('td[data-label="Map reference"]').filter({ hasText: new RegExp(`^${ref}$`) }) });
  const stopId = await stop.getAttribute('data-stop-id');
  const stopName = (await stop.locator('td[data-label="Stop name"] strong').innerText()).trim();
  const stableToggle = async (input, id) => {
    await input.scrollIntoViewIfNeeded(); await input.focus();
    const top = await page.evaluate(() => window.scrollY);
    await input.press('Space');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const state = await page.evaluate(() => ({ top: window.scrollY, id: document.activeElement?.closest('tr')?.dataset.stopId || document.activeElement?.closest('tr')?.dataset.serviceId }));
    assert.equal(state.id, id, 'Keyboard focus remains on the selected record.');
    assert.ok(Math.abs(state.top - top) <= 3, `Viewport moved from ${top} to ${state.top}`);
  };
  await stableToggle(stop.locator('input[type=checkbox]'), stopId);
  const after = await service.locator('td[data-label="Served at"]').innerText();
  assert.ok(!after.includes(stopName));
  assert.notEqual(before, after);
  assert.equal(await page.locator('.bus-stop-marker').count(), await page.locator('#evidenceRows tr[data-stop-id]').count());
  const stopsPanel = page.locator('.excluded-choices').filter({ hasText: 'Stops excluded' });
  assert.equal(await stopsPanel.evaluate(e => e.open), true, 'Excluded stops open by default');
  await stopsPanel.locator('summary').click();
  assert.equal(await stopsPanel.evaluate(e => e.open), false, 'Stops can be collapsed manually');
  await stableToggle(service.locator('input[type=checkbox]'), serviceId);
  assert.equal(await page.locator(`#serviceRows tr[data-service-id="${serviceId}"]`).count(), 0);
  assert.equal(await page.locator('.excluded-choices').filter({ has: page.locator(`tr[data-stop-id="${stopId}"]`) }).count(), 1, 'Repeated rendering must not leave stale excluded stops.');
  const servicesPanel = page.locator('.excluded-choices').filter({ hasText: 'Services excluded' });
  assert.equal(await servicesPanel.evaluate(e => e.open), true, 'Excluded services open by default');
  assert.equal(await stopsPanel.evaluate(e => e.open), false, 'Manual collapse survives rerendering');
  await servicesPanel.locator('summary').click();
  assert.equal(await servicesPanel.evaluate(e => e.open), false, 'Services can be collapsed manually');
  await servicesPanel.locator('summary').click();
  await stableToggle(page.locator(`.excluded-choices tr[data-service-id="${serviceId}"] input`), serviceId);
  await stopsPanel.locator('summary').click();
  await stableToggle(page.locator(`.excluded-choices tr[data-stop-id="${stopId}"] input`), stopId);
  assert.equal(await page.locator(`#evidenceRows tr[data-stop-id="${stopId}"]`).count(), 1);
  console.log('PASS selection updates map and served-at evidence and permits reselection.');
} finally {
  await browser.close();
}
