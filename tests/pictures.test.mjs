import { test } from 'node:test';
import assert from 'node:assert/strict';
import { s, person, phone, shot, create, visit, save, wide, still } from './browser.mjs';

test('pictures: every view, dark and light, phone, small phone and large text', async () => {
  const ann = await person();
  const url = await create(ann);
  await shot(ann, 'month-empty');
  // Five people's marks, a week from now on.
  s.sql(`insert into shared_calendar.marks
    select c.id, sha256(p::text::bytea), d + a, d + b, st from shared_calendar.calendars c,
    (values (1,0,'0h','24h','free'),(2,0,'0h','24h','free'),(3,0,'0h','24h','busy'),
            (1,1,'9h','17h','busy'),(2,1,'12h','14h','free'),(3,1,'13h','20h','maybe'),(4,1,'13h','14h','busy'),
            (1,2,'18h','22h','free'),(2,2,'18h','22h','free'),(3,2,'19h','21h','free'),(4,2,'8h','9h30m','busy'),
            (1,4,'0h','48h','free'),(2,4,'0h','48h','maybe'),(3,5,'10h30m','11h','busy')) v(p,n,a0,b0,st),
    lateral (select date_trunc('week', now()::timestamp) + interval '14 days' + n * interval '1 day' d, a0::interval a, b0::interval b) x;
    update shared_calendar.calendars set name = 'Weekend away', revision = revision + 1 where true`);
  const look = async (page, name) => {
    await visit(page, url);
    const small = page.viewportSize().width < 721;
    await page.locator('#today').click();
    await page.getByRole('button', { name: 'Week', exact: true }).click();
    for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Next week' }).click();
    await page.locator('.dayhead').nth(4).click();
    await save(page, 'Free');
    await page.locator('#toast:empty').waitFor({ state: 'attached' });
    await shot(page, `${name}-week`);
    if (small) await page.locator('.scroll').scrollIntoViewIfNeeded();
    await page.locator('.dayhead').nth(1).click();
    await page.getByRole('button', { name: 'See this day' }).click();
    await shot(page, `${name}-day`);
    await page.getByRole('button', { name: 'Month', exact: true }).click();
    await shot(page, `${name}-month`);
    await page.locator('#best').scrollIntoViewIfNeeded();
    await still(page);
    await shot(page, `${name}-best`);
    assert.ok(await wide(page) <= 0, name + ' best days are wider than the screen');
    assert.ok(await page.evaluate(() => { const b = document.querySelector('#best .card').getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth; }), name + ' card is cut off');
    await page.locator('.cell:has(.chip)').nth(1).click();
    await still(page);
    await shot(page, `${name}-month-picking`);
    assert.ok(await wide(page) <= 0, name + ' is wider than the screen');
    assert.deepEqual(page.errors, []);
  };
  await look(ann, 'dark');
  await Promise.all([
    person({ colorScheme: 'light' }).then((p) => look(p, 'light')),
    phone().then((p) => look(p, 'phone')),
    phone({ viewport: { width: 320, height: 568 }, colorScheme: 'light' }).then((p) => look(p, 'small')),
    // Zoomed to 150% on a phone, and to 200% on a laptop: fewer, larger pixels.
    phone({ viewport: { width: 260, height: 442 }, deviceScaleFactor: 3 }).then((p) => look(p, 'phone-zoomed')),
    person({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 3 }).then((p) => look(p, 'zoomed')),
  ]);
  // The picture on the home page: calendar/shots/month.jpg.
  const home = await phone({ viewport: { width: 390, height: 844 } });
  await home.addInitScript(() => { navigator.share = async () => {}; });
  await visit(home, url);
  await shot(home, 'home-page-phone');
  const intro = await person(), introPhone = await phone();
  const introLight = await person({ colorScheme: 'light' });
  await introLight.goto(s.url + '/calendar/'); await shot(introLight, 'intro-light');
  await intro.goto(s.url + '/calendar/'); await shot(intro, 'intro');
  await introPhone.goto(s.url + '/calendar/'); await shot(introPhone, 'phone-intro');
  await introPhone.goto(s.url + '/calendar/#abc'); await introPhone.reload(); await shot(introPhone, 'phone-gone');
});

test('the other pages fit a phone, and every link and picture on them is there', async () => {
  const page = await phone();
  for (const path of ['/', '/calendar/support.html', '/calendar/privacy.html', '/calendar/terms.html']) {
    await page.goto(s.url + path);
    assert.ok(await wide(page) <= 0, path);
    const links = await page.evaluate(() => [...document.querySelectorAll('a[href],img')]
      .map((e) => e.href || e.src).filter((u) => u.startsWith(location.origin)));
    for (const url of new Set(links)) {
      assert.ok((await page.request.get(url)).ok(), url);
      const id = url.split('#')[1];
      if (id && url.split('#')[0] === page.url().split('#')[0]) assert.equal(await page.locator('#' + id).count(), 1, url);
    }
    await shot(page, 'phone' + path.replaceAll('/', '-').replace('.html', ''));
  }
  const wideHome = await person();
  await wideHome.goto(s.url + '/');
  await shot(wideHome, 'home');
});
