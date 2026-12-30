import { test } from 'node:test';
import assert from 'node:assert/strict';
import { s, person, phone, shot, create, visit, save, nextMonth, cell, slot, wide, dragOver, still } from './browser.mjs';

test('make a calendar, share it, and see each other without names', async () => {
  const ann = await person(), bob = await phone();
  const url = await create(ann);
  assert.match(url, /\/calendar\/#[\w-]{24}$/);
  await ann.getByRole('button', { name: 'Copy link' }).click();
  await ann.getByText('Link copied').waitFor();
  assert.equal(await ann.evaluate(() => navigator.clipboard.readText()), url);

  await nextMonth(ann);
  await cell(ann, 12).click();
  await save(ann, 'Busy');
  assert.match(await cell(ann, 12).getAttribute('aria-label'), /busy \(you\) all day/);

  await visit(bob, url);
  await nextMonth(bob);
  assert.match(await cell(bob, 12).getAttribute('aria-label'), /\. busy all day$/);
  await cell(bob, 12).tap();
  await save(bob, 'Busy');
  assert.match(await cell(bob, 12).getAttribute('aria-label'), /2 busy including you/);
  // Ann's page catches up by itself when she comes back to it.
  await ann.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await cell(ann, 12).getByText('2 busy').waitFor();
  assert.deepEqual([...ann.errors, ...bob.errors], []);
});

test('New calendar opens another tab with its own link, and reloading makes no more', async () => {
  const ann = await person();
  const url = await create(ann);
  const [tab] = await Promise.all([
    ann.waitForEvent('popup'),
    ann.locator('.actions').getByRole('link', { name: 'New calendar' }).click()]);
  await tab.locator('#grid .cell').first().waitFor();
  assert.notEqual(tab.url(), url);
  assert.equal(ann.url(), url);
  await tab.reload();
  await tab.locator('#grid .cell').first().waitFor();
  assert.equal(s.sql('select count(*) from shared_calendar.calendars'), '2');
});

test('drag across days in the month, then clear one of them', async () => {
  const ann = await person();
  await create(ann);
  await nextMonth(ann);
  await dragOver(ann, cell(ann, 10), cell(ann, 14));
  await save(ann, 'Free');
  assert.equal(await ann.locator('.cell .chip.free').count(), 5);
  await cell(ann, 12).click();
  await save(ann, 'Clear mine');
  assert.equal(await ann.locator('.cell .chip.free').count(), 4);
  await cell(ann, 12).click();
  assert.ok(await ann.locator('.mark .none').isHidden());
});

test('drag a block of times over several days in the week', async () => {
  const ann = await person();
  await create(ann);
  await ann.getByRole('button', { name: 'Week', exact: true }).click();
  await ann.getByRole('button', { name: 'Next week' }).click();
  await dragOver(ann, slot(ann, 0, 9), slot(ann, 2, 11));
  assert.match(await ann.locator('#picked').textContent(), /09:00 to 12:00 each day/);
  await save(ann, 'Maybe');
  assert.equal(await ann.locator('.lane.maybe').count(), 3);
  assert.equal(s.sql(`select count(*) from shared_calendar.marks where ends_at - starts_at = '3 hours'`), '3');
  // A date at the top is the whole day.
  await ann.locator('.dayhead').nth(4).click();
  assert.match(await ann.locator('#picked').textContent(), /all day$/);
  assert.equal(await ann.locator('.sel').count(), 1);
});

test('set exact times in the bar', async () => {
  const ann = await person();
  await create(ann);
  await nextMonth(ann);
  await cell(ann, 6).click();
  await ann.getByLabel('All day').uncheck();
  await ann.getByLabel('From').selectOption('18:30');
  assert.equal(await ann.locator('#to').inputValue(), String(19.5 * 60));
  await ann.locator('#to').selectOption('24:00');
  await save(ann, 'Busy');
  assert.match(await cell(ann, 6).textContent(), /Busy 18:30–24:00/);
});

test('on a phone, a tap picks an hour and the handle stretches it', async () => {
  const bob = await phone();
  await create(bob);
  await bob.getByRole('button', { name: 'Week', exact: true }).tap();
  await bob.getByRole('button', { name: 'Next week' }).tap();
  await slot(bob, 1, 9).tap();
  assert.match(await bob.locator('#picked').textContent(), /09:00 to 10:00$/);
  await still(bob);
  const g = await bob.locator('.grip').boundingBox(), to = await slot(bob, 3, 11).boundingBox();
  const cdp = await bob.context().newCDPSession(bob);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', g.x + 35, g.y + 35);
  await touch('touchMove', g.x + 50, g.y + 60);
  await touch('touchMove', to.x + to.width / 2, to.y + to.height / 2);
  await touch('touchEnd');
  assert.match(await bob.locator('#picked').textContent(), /09:00 to 12:00 each day$/);
  await shot(bob, 'phone-week-picking');
  await save(bob, 'Free');
  assert.equal(await bob.locator('.lane.free').count(), 3);
  assert.ok(await wide(bob) <= 0);
});
