// End-to-end test of the CMS admin in a real browser, against the local
// stand-in database. Start both first, in two terminals:
//   npm run cms:local
//   npm run cms:netlify      (publishing: functions + simulated builds)
//   npm run admin:dev        (uses .env.admin.local with VITE_CMS_TEST_AUTH=1)
// then:
//   node supabase/tests/admin.e2e.mjs
// It changes the (throwaway) local database; restart cms:local to reset it.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const BASE = process.env.ADMIN_URL ?? 'http://localhost:5175/admin';
const browser = await chromium.launch();
let passed = 0;
let current = null; // page of the running test, for failure output
const failures = [];
const consoleErrors = [];
const dialogs = [];

async function session(who, { width = 1440, height = 900, mfaAge } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript(([id, age]) => {
    if (id) sessionStorage.setItem('cms-test-identity', id);
    if (age != null) sessionStorage.setItem('cms-test-identity-age', String(age));
  }, [who, mfaAge]);
  const page = await context.newPage();
  current = page;
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) consoleErrors.push(`${who}: ${m.text()}`); });
  page.on('pageerror', (e) => consoleErrors.push(`${who}: ${e.message}`));
  page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  return { page, close: () => context.close() };
}
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) {
    failures.push(name);
    console.log(`  FAIL ${name}\n       ${e.message.split('\n')[0]}`);
    if (current) {
      const body = await current.locator('body').innerText().catch(() => '');
      console.log(`       page: ${current.url()} | ${body.replace(/\s+/g, ' ').slice(0, 240)}`);
    }
  }
}
const go = (page, path) => page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
const text = (page) => page.locator('main').innerText();
const firstArticle = async (page) => {
  await go(page, '/content/article');
  await page.locator('table a').first().click();
  await page.getByRole('heading', { name: 'Search appearance' }).waitFor();
};

console.log('Access');
await test('signed out: the sign-in page, nothing else', async () => {
  const { page, close } = await session(null);
  await go(page, '/');
  await page.waitForURL(/\/sign-in/);
  assert.match(await page.locator('body').innerText(), /Local test sign-in/);
  await close();
});
await test('signed-in non-member: "No access", no data requested', async () => {
  const { page, close } = await session('stranger');
  const calls = [];
  page.on('request', (r) => { if (r.url().includes('/rpc/')) calls.push(r.url().split('/rpc/')[1]); });
  await go(page, '/');
  await page.getByRole('heading', { name: 'No access' }).waitFor();
  assert.ok(calls.length > 0 && calls.every((c) => c === 'get_my_cms_access'), calls.join(','));
  await close();
});
await test('member without MFA: blocked with the two-step message', async () => {
  const { page, close } = await session('editorNoMfa');
  await go(page, '/');
  await page.getByRole('heading', { name: 'No access' }).waitFor();
  assert.match(await page.locator('body').innerText(), /Two-step verification is required/);
  await close();
});

console.log('\nSEO editor');
const ed = await session('editor');
await test('dashboard: counts, unpublished changes, activity; role shown', async () => {
  await go(ed.page, '/');
  await ed.page.getByRole('heading', { name: 'Dashboard' }).waitFor();
  const t = await text(ed.page);
  assert.match(t, /Unpublished changes/);
  assert.match(t, /Articles\s+17/);
  assert.match(await ed.page.locator('.sidebar').innerText(), /SEO editor/);
});
await test('article: edit the SEO title, save, shows as unpublished change', async () => {
  await firstArticle(ed.page);
  const title = ed.page.locator('#seo-title');
  await title.fill('Car Wrap in Dubai Summer Heat | Tested Guide | Wraptors');
  assert.match(await ed.page.locator('.serp__title').innerText(), /Tested Guide/);
  await ed.page.getByRole('button', { name: 'Save', exact: true }).click();
  await ed.page.getByText('Saved. The change goes live when it is published.').waitFor();
  await ed.page.getByText('Unpublished changes').first().waitFor();
});
await test('article: a duplicate SEO title is flagged', async () => {
  const other = await ed.page.evaluate(async () => null);
  void other;
  await go(ed.page, '/content/article');
  const second = ed.page.locator('table a').nth(1);
  await second.click();
  await ed.page.locator('#seo-title').fill('Car Wrap in Dubai Summer Heat | Tested Guide | Wraptors');
  await ed.page.getByText(/Same SEO title as:/).waitFor();
});
await test('location: admin-only fields are locked and the URL cannot be changed', async () => {
  await go(ed.page, '/content/location');
  await ed.page.locator('table a', { hasText: 'JBR' }).first().click();
  await ed.page.getByRole('heading', { name: 'Search appearance' }).waitFor();
  assert.equal(await ed.page.getByLabel('This is the studio location').isDisabled(), true);
  assert.equal(await ed.page.locator('#seo-title').isDisabled(), false);
  assert.match(await text(ed.page), /Only an administrator can change this address/);
  assert.ok(await ed.page.locator('.lock').count() > 0);
});
await test('service FAQs: questions can be edited, not removed', async () => {
  await go(ed.page, '/content/service_faqs');
  await ed.page.locator('table a').first().click();
  await ed.page.getByText('Removing a question needs an administrator.').waitFor();
  assert.equal(await ed.page.getByRole('button', { name: 'Remove' }).count(), 0);
});
await test('redirects: legacy ones are admin-only; a chain is refused; a valid one is added', async () => {
  await go(ed.page, '/redirects');
  await ed.page.getByRole('heading', { name: /Legacy redirects/ }).waitFor();
  assert.ok((await ed.page.getByText('Admin only').count()) >= 15);
  await ed.page.locator('#rd-from').fill('/old-tint-offer/');
  await ed.page.locator('#rd-to').fill('/blog/');
  await ed.page.getByRole('button', { name: 'Save redirect' }).click();
  await ed.page.locator('.notice--error').waitFor();
  await ed.page.locator('#rd-to').fill('/services/tint/');
  await ed.page.getByRole('button', { name: 'Save redirect' }).click();
  await ed.page.getByText(/Redirect \/old-tint-offer\/ → \/services\/tint\/ saved/).waitFor();
});
await test('history: an editor can compare versions but not restore', async () => {
  await firstArticle(ed.page);
  await ed.page.getByRole('button', { name: 'History' }).click();
  await ed.page.getByRole('heading', { name: 'Version history' }).waitFor();
  await ed.page.getByText('Restoring an earlier version needs an administrator.').waitFor();
  assert.match(await ed.page.locator('.diff').innerText(), /seoTitle/);
  await ed.page.keyboard.press('Escape');
});
await test('preview: the real article page renders the unsaved draft', async () => {
  await firstArticle(ed.page);
  await ed.page.locator('#f-title').fill('Draft Heading For Preview');
  await ed.page.getByRole('button', { name: 'Preview' }).click();
  const frame = ed.page.frameLocator('iframe[title="Draft preview"]');
  await frame.getByRole('heading', { level: 1, name: 'Draft Heading For Preview' }).waitFor({ timeout: 30000 });
  await ed.page.keyboard.press('Escape');
});
await test('media: upload an image, set its alt text, then it is suggested in an article', async () => {
  await go(ed.page, '/media');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMAAAA0UAQEf0oMjAAAAAElFTkSuQmCC', 'base64');
  await ed.page.locator('input[type=file]').setInputFiles({ name: 'Porsche Front.png', mimeType: 'image/png', buffer: png });
  await ed.page.getByText(/1 image uploaded/).waitFor();
  const alt = ed.page.getByLabel(/Alt text for cms-/).first();
  await alt.fill('Green Porsche 911 front view');
  await alt.blur();
  await ed.page.getByText('Saved', { exact: true }).waitFor();
  const key = (await ed.page.locator('.media-card code').first().innerText()).trim();
  await firstArticle(ed.page);
  await ed.page.getByRole('button', { name: /Section 1|What Actually Ages First/ }).first().click();
  await ed.page.locator('.list-item.is-open').getByRole('button', { name: /Change|Choose image/ }).first().click();
  await ed.page.getByRole('tab', { name: /Uploads/ }).click();
  await ed.page.getByRole('button', { name: key }).click();
  assert.equal(await ed.page.locator('.list-item.is-open input[id$="-imageAlt"]').inputValue(), 'Green Porsche 911 front view');
});
await test('a file that is not an image is refused', async () => {
  await go(ed.page, '/media');
  await ed.page.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await ed.page.getByText(/Use a JPEG, PNG or WebP image/).waitFor();
});
await test('new article: created as a draft', async () => {
  await go(ed.page, '/content/article/new');
  await ed.page.locator('#f-title').fill('Test Guide To Matte PPF');
  await ed.page.getByRole('button', { name: 'From title' }).click();
  await ed.page.locator('#seo-desc').fill('A test guide to matte paint protection film in Dubai, written to check the new article flow end to end.');
  await ed.page.locator('#f-excerpt').fill('A short test excerpt.');
  await ed.page.locator('#f-intro').fill('A short test introduction.');
  await ed.page.getByRole('button', { name: 'Choose image' }).first().click();
  await ed.page.locator('.image-tile').first().click();
  await ed.page.getByRole('button', { name: /Section 1/ }).click();
  await ed.page.locator('#f-sections-0-heading').fill('First section');
  await ed.page.getByLabel('Paragraphs 1').fill('Some text.');
  await ed.page.getByRole('button', { name: 'Create draft' }).click();
  await ed.page.waitForURL(/\/content\/article\/[0-9a-f-]{36}$/);
  await ed.page.getByText('Draft', { exact: true }).first().waitFor();
});
const openServicePage = async (page, name) => {
  await go(page, '/content/service_page');
  await page.getByRole('link', { name, exact: true }).click();
  await page.getByRole('heading', { name: 'Page sections' }).waitFor();
};
await test('service pages: all 11 listed; the page, its FAQs, "in Dubai" section and SEO open together', async () => {
  await go(ed.page, '/content/service_page');
  assert.equal(await ed.page.locator('table tbody tr').count(), 11);
  await openServicePage(ed.page, 'Window Tint');
  for (const h of ['Hero', 'Page sections', 'FAQs', '"In Dubai" section', 'Search appearance', 'Heading outline']) {
    await ed.page.getByRole('heading', { name: h, exact: true }).waitFor();
  }
  assert.equal(await ed.page.getByRole('button', { name: /^(Hide|Show)$/ }).count(), 0, 'editors cannot hide sections');
});
await test('service page: editor edits the H1, a section heading and alt text, adds and moves a text section, saves a draft', async () => {
  await openServicePage(ed.page, 'Window Tint');
  await ed.page.locator('#f-hero-headline').fill('Control The Cabin. Keep It Cool.');
  await ed.page.locator('.list-item__toggle', { hasText: 'What is ceramic tint' }).click();
  await ed.page.locator('#f-ceramic-tint-heading').fill('What Is Nano-Ceramic Tint?');
  await ed.page.locator('.list-item__toggle', { hasText: 'Photo pair with text' }).click();
  await ed.page.locator('#f-showcase-imageAlts-0').fill('Ceramic tint on a Range Rover, side window');
  await ed.page.locator('#add-type').selectOption('content');
  await ed.page.locator('#add-after').selectOption('0'); // after section 1
  await ed.page.getByRole('button', { name: 'Add section' }).click();
  const added = ed.page.locator('.section-item.is-open');
  await added.locator('input').nth(1).fill('Window Tint Law In Dubai');
  await added.getByRole('textbox', { name: 'Paragraph 1' }).fill('Check the current RTA limits before choosing a shade.');
  await added.getByRole('button', { name: '+ Links' }).click();
  await added.getByPlaceholder('Link text').fill('Ceramic coating');
  await added.getByPlaceholder('/services/ppf/ or https://…').fill('/services/nonexistent/');
  await ed.page.getByText(/links to \/services\/nonexistent\/, which is not a page on the site/).waitFor();
  await ed.page.getByRole('button', { name: 'Save draft' }).click();
  await ed.page.getByText('Nothing was saved.').waitFor();
  await added.getByPlaceholder('/services/ppf/ or https://…').fill('/services/ceramic/');
  await ed.page.getByRole('button', { name: 'Move Text section down' }).click();
  await ed.page.getByText('No problems found.').waitFor();
  const outline = await ed.page.locator('.outline').innerText();
  assert.match(outline, /Window Tint Law In Dubai/);
  await ed.page.getByRole('button', { name: 'Save draft' }).click();
  await ed.page.getByText('Saved as a draft').waitFor();
  const order = await ed.page.locator('.section-item__label').allInnerTexts();
  assert.deepEqual(order.slice(0, 3), ['Statement under the hero', 'Tint comparison', 'Text section']);
  await ed.page.getByText('Unpublished changes').first().waitFor();
});
await test('service page preview: the real page with the draft H1, heading, alt text and added section', async () => {
  await openServicePage(ed.page, 'Window Tint');
  await ed.page.getByRole('button', { name: 'Preview' }).click();
  const frame = ed.page.frameLocator('iframe.preview-frame');
  await frame.getByRole('heading', { name: 'Window Tint Law In Dubai' }).waitFor();
  assert.match(await frame.locator('h1').innerText(), /KEEP IT COOL/i);
  await frame.getByRole('heading', { name: 'What Is Nano-Ceramic Tint?' }).waitFor();
  assert.equal(await frame.getByAltText('Ceramic tint on a Range Rover, side window').count(), 1);
  const h2 = (await frame.locator('h2').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').toUpperCase());
  assert.ok(h2.indexOf('SEE THE DIFFERENCE.') < h2.indexOf('WINDOW TINT LAW IN DUBAI'), 'added section after the comparison');
  await ed.page.keyboard.press('Escape');
});
await test('service page: PPF coverage zones can be edited but not added, removed or reordered', async () => {
  await openServicePage(ed.page, 'Paint Protection Film');
  await ed.page.locator('.list-item__toggle', { hasText: 'Coverage explorer' }).click();
  const body = ed.page.locator('.section-item.is-open');
  await body.getByText(/can be edited but not added, removed or reordered/).waitFor();
  assert.equal(await body.getByRole('button', { name: '+ Add zone' }).count(), 0);
  assert.equal(await body.getByRole('button', { name: 'Remove' }).count(), 0);
  assert.equal(await ed.page.getByRole('button', { name: /^Remove / }).count(), 0, 'built-in sections cannot be removed');
});
await test('publish: pending changes listed, build runs, status reaches "Published and live"', async () => {
  await go(ed.page, '/publish');
  await ed.page.getByRole('heading', { name: /Unpublished changes/ }).waitFor();
  assert.ok(await ed.page.locator('table input[type=checkbox]').count() >= 2);
  assert.equal(await ed.page.getByRole('button', { name: 'Rebuild the site' }).count(), 0, 'editors have no Rebuild');
  // SEO editors confirm every publish (credits warning); Cancel publishes nothing.
  await ed.page.getByRole('button', { name: 'Publish all' }).click();
  const confirmDlg = ed.page.getByRole('dialog', { name: 'Before you publish' });
  await confirmDlg.waitFor();
  const dlgText = await confirmDlg.innerText();
  for (const t of ['This will deploy your changes to the live website and consume approximately 15 Netlify credits.',
    'shared by all 13 of our Netlify websites', 'previewed and reviewed your changes', 'publishing completed batches', 'Are you sure you want to continue?']) {
    assert.ok(dlgText.replace(/\s+/g, ' ').includes(t), `popup is missing: ${t}`);
  }
  await confirmDlg.getByRole('button', { name: 'Cancel' }).click();
  await confirmDlg.waitFor({ state: 'detached' });
  assert.equal(await ed.page.locator('.notice', { hasText: 'Publish requested' }).count(), 0, 'Cancel must not publish');
  await ed.page.getByRole('button', { name: 'Publish all' }).click();
  await confirmDlg.getByRole('button', { name: 'Confirm Publish' }).click();
  await ed.page.locator('.notice', { hasText: 'Publish requested' }).waitFor();
  await ed.page.getByText('Everything saved is live.').waitFor();
  // The page refreshes the build status by itself (local Netlify stand-in).
  await ed.page.getByText('Published and live').first().waitFor({ timeout: 60000 });
  assert.equal(await ed.page.getByRole('button', { name: 'Restore…' }).count(), 0, 'editors cannot restore the site');
});
await test('article URL change by the editor creates the redirect', async () => {
  await firstArticle(ed.page);
  await ed.page.getByRole('button', { name: 'Change URL…' }).click();
  await ed.page.locator('#slug-input').fill('car-wrap-dubai-summer-heat-guide');
  await ed.page.getByRole('button', { name: 'Change URL', exact: true }).click();
  await ed.page.getByText(/A 301 redirect from \/learn\/car-wrap-dubai-summer-heat\//).waitFor();
});
await ed.close();

console.log('\nAdministrator');
const ad = await session('admin', { mfaAge: 1 });
await test('history: restore an earlier version as a draft', async () => {
  await firstArticle(ad.page);
  await ad.page.getByRole('button', { name: 'History' }).click();
  await ad.page.locator('.history__item').last().click();
  await ad.page.getByRole('button', { name: 'Restore as draft' }).click();
  await ad.page.getByText(/restored as the working copy/).waitFor();
});
await test('second factor too old: the action asks for it again, then goes through', async () => {
  await go(ad.page, '/content/article');
  await ad.page.locator('table a', { hasText: 'Test Guide To Matte PPF' }).click();
  await ad.page.getByRole('button', { name: 'Archive' }).waitFor();
  // The second factor was verified 30 minutes ago (deletes need 10 or less).
  await ad.page.evaluate(() => sessionStorage.setItem('cms-test-identity-age', '30'));
  await ad.page.getByRole('button', { name: 'Archive' }).click();
  await ad.page.getByText('Archived. It leaves the website at the next publish.').waitFor();
  const before = dialogs.filter((m) => /second factor again/.test(m)).length;
  await ad.page.getByRole('button', { name: 'Delete' }).click();
  await ad.page.waitForURL(/\/content\/article$/);
  assert.equal(dialogs.filter((m) => /second factor again/.test(m)).length, before + 1, 'asked for the second factor again');
});
await test('failed build: shown as failed with the website unchanged; "Rebuild the site" recovers', async () => {
  await fetch('http://localhost:54998/__sim', { method: 'POST', body: JSON.stringify({ next: 'fail-build' }) });
  await firstArticle(ad.page);
  await ad.page.locator('#seo-desc').fill('A description change that goes through a failed build and then a rebuild, checked end to end.');
  await ad.page.getByRole('button', { name: 'Save', exact: true }).click();
  await ad.page.getByText('Saved. The change goes live when it is published.').waitFor();
  await go(ad.page, '/publish');
  await ad.page.getByRole('button', { name: 'Publish all' }).click();
  await ad.page.getByText('Build failed (website unchanged)').first().waitFor({ timeout: 60000 });
  await ad.page.getByText(/The last build failed, so the website still shows the version before it/).waitFor();
  await ad.page.getByRole('button', { name: 'Rebuild the site' }).click();
  await ad.page.getByText('Published and live').first().waitFor({ timeout: 60000 });
});
await test('publish page: the admin can open a site restore with its comparison', async () => {
  await go(ad.page, '/publish');
  await ad.page.getByRole('button', { name: 'Restore…' }).first().click();
  await ad.page.getByText(/Compared with what is live now/).waitFor();
  await ad.page.keyboard.press('Escape');
});
await test('service page: an administrator can hide a built-in section and show it again', async () => {
  await go(ad.page, '/content/service_page');
  await ad.page.getByRole('link', { name: 'Car Wrapping', exact: true }).click();
  await ad.page.getByRole('heading', { name: 'Page sections' }).waitFor();
  const row = ad.page.locator('.section-item', { hasText: 'G-Wagon photo pair' });
  await row.getByRole('button', { name: 'Hide' }).click();
  await row.getByText('Hidden', { exact: true }).waitFor();
  await ad.page.getByRole('button', { name: 'Save draft' }).click();
  await ad.page.getByText('Saved as a draft').waitFor();
  await ad.page.getByRole('button', { name: 'Preview' }).click();
  const frame = ad.page.frameLocator('iframe.preview-frame');
  await frame.locator('h1').waitFor();
  assert.equal(await frame.getByText('Built Different.').count(), 0, 'hidden section not rendered');
  await ad.page.keyboard.press('Escape');
  await row.getByRole('button', { name: 'Show' }).click();
  await ad.page.getByRole('button', { name: 'Save draft' }).click();
  await ad.page.getByText('Saved as a draft').waitFor();
});
await ad.close();

console.log('\nLayout');
await test('phone width: menu opens as a drawer and closes on navigation', async () => {
  const { page, close } = await session('editor', { width: 390, height: 844 });
  await go(page, '/');
  assert.equal(await page.locator('.sidebar').isVisible(), true);
  const box = await page.locator('.sidebar').boundingBox();
  assert.ok(box.x < 0, 'drawer starts closed');
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.locator('.sidebar').getByRole('link', { name: 'Redirects' }).click();
  await page.getByRole('heading', { level: 1, name: 'Redirects' }).waitFor();
  assert.ok((await page.locator('.sidebar').boundingBox()).x < 0, 'drawer closed again');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(overflow <= 1, `no horizontal scroll (${overflow}px)`);
  await firstArticle(page);
  await page.locator('.list-item__toggle').first().click();
  const editorOverflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(editorOverflow <= 1, `article editor: no horizontal scroll (${editorOverflow}px)`);
  await close();
});

await test('no console errors in any of the flows', async () => {
  assert.deepEqual(consoleErrors.filter((e) => !/the server responded with a status of 4\d\d/.test(e)), []);
});

await browser.close();
console.log(`\n${passed} passed, ${failures.length} failed.`);
if (failures.length) process.exit(1);
