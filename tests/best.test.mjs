import { test } from 'node:test';
import assert from 'node:assert/strict';
import { s, person, phone, create, visit, save, saved, nextMonth, cell } from './browser.mjs';

test('the link opens where the marks are, and shows and opens the best day', async () => {
  const ann = await person(), bob = await phone();
  const url = await create(ann);
  await nextMonth(ann);
  for (const [n, name] of [[9, 'Free'], [10, 'Free'], [12, 'Free']]) { await cell(ann, n).click(); await save(ann, name); }
  assert.ok(await ann.locator('#best').isHidden(), 'one person is not a match');
  const month = await ann.locator('#title').textContent();

  await visit(bob, url);
  assert.equal(await bob.locator('#title').textContent(), month);
  await cell(bob, 10).tap(); await save(bob, 'Free');
  await cell(bob, 12).tap(); await save(bob, 'Busy');
  const cards = bob.locator('#best .card');
  assert.equal(await cards.count(), 1);
  assert.match(await cards.textContent(), /10 .*All day.*2 free/);
  assert.equal(await bob.locator('.cell.best').count(), 1);
  assert.match(await cell(bob, 10).getAttribute('aria-label'), /one of the best days/);
  await cards.tap();
  assert.match(await bob.locator('#title').textContent(), / 10 /);
  assert.equal(await bob.locator('[data-view=day]').getAttribute('aria-pressed'), 'true');
  assert.deepEqual([...ann.errors, ...bob.errors], []);
});

test('marks show at once, and several can be made while the first is saving', async () => {
  const ann = await person();
  const url = await create(ann);
  await nextMonth(ann);
  s.state.wait = 400;
  for (const n of [8, 9, 10, 15]) { await cell(ann, n).click(); await ann.locator('.mark .free').click(); }
  assert.equal(await ann.locator('.chip.free').count(), 4);
  assert.equal(await ann.locator('body[data-saving]').count(), 1);
  await saved(ann);
  assert.equal(await ann.locator('.chip.free').count(), 4);
  assert.equal(s.sql('select count(*) from shared_calendar.marks'), '2', 'three days in a row are one mark');
  // One that fails goes, and the ones after it still save.
  await cell(ann, 20).click();
  s.state.wait = 0; s.state.offline = true;
  await ann.locator('.mark .busy').click();
  await ann.getByText("That wasn't saved").waitFor();
  s.state.offline = false;
  assert.equal(await ann.locator('.chip.busy').count(), 0);
  await cell(ann, 21).click(); await save(ann, 'Busy');
  await visit(ann, url);
  assert.equal(await ann.locator('.chip.busy').count(), 1);
  assert.deepEqual(ann.errors, []);
});

test('a new calendar at the end of a month opens on the next one', async () => {
  const ann = await person();
  await ann.clock.setFixedTime(new Date('2027-01-30T12:00Z'));
  await create(ann);
  assert.equal(await ann.locator('#title').textContent(), 'February 2027');
  await ann.locator('#today').click();
  assert.equal(await ann.locator('#title').textContent(), 'January 2027');
});

test('a phone shares the link with its own share sheet', async () => {
  const bob = await phone();
  await bob.addInitScript(() => { navigator.share = async (d) => { globalThis.shared = d; }; });
  const url = await create(bob);
  await bob.getByRole('button', { name: 'Share link' }).tap();
  assert.equal(await bob.evaluate(() => globalThis.shared.url), url);
});
