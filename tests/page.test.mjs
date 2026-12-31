import { test } from 'node:test';
import assert from 'node:assert/strict';
import { s, person, create, visit, save, nextMonth, cell } from './browser.mjs';

test('works from the keyboard', async () => {
  const ann = await person();
  await create(ann);
  await nextMonth(ann);
  await cell(ann, 5).focus();
  await ann.keyboard.press('ArrowRight');
  await ann.keyboard.press('Shift+ArrowRight');
  await ann.keyboard.press('Shift+ArrowRight');
  assert.equal(await ann.locator('.cell.on').count(), 3);
  await ann.keyboard.press('Escape');
  assert.equal(await ann.locator('.cell.on').count(), 0);
  await ann.keyboard.press('Enter');
  assert.equal(await ann.locator('.cell.on').count(), 1);
});

test('days that have passed cannot be marked', async () => {
  const ann = await person();
  await create(ann);
  await ann.locator('#today').click();
  await ann.getByRole('button', { name: 'Previous month' }).click();
  await cell(ann, 3).click();
  await ann.getByText('That day has passed').waitFor();
  assert.ok(await ann.locator('#picker').isHidden());
});

test('remove my marks leaves others, and only the maker can delete', async () => {
  const ann = await person(), bob = await person();
  const url = await create(ann);
  await nextMonth(ann);
  await cell(ann, 9).click();
  await save(ann, 'Free');
  await visit(bob, url);
  assert.ok(await bob.locator('#delete').isHidden());
  assert.ok(await bob.locator('#clear-mine').isHidden());
  await nextMonth(bob);
  await cell(bob, 9).click();
  await save(bob, 'Busy');
  await bob.locator('#clear-mine').click();
  await bob.locator('dialog').getByRole('button', { name: 'Remove' }).click();
  await bob.getByText('Your marks are removed').waitFor();
  assert.equal(await bob.locator('.chip').count(), 1);

  await ann.locator('#delete').click();
  await ann.locator('dialog').getByRole('button', { name: 'Cancel' }).click();
  assert.equal(s.sql('select count(*) from shared_calendar.calendars'), '1');
  await ann.locator('#delete').click();
  await ann.locator('dialog').getByRole('button', { name: 'Delete' }).click();
  await ann.getByRole('heading', { name: 'The calendar is deleted' }).waitFor();
  await bob.reload();
  await bob.getByRole('heading', { name: 'There is no calendar at this link' }).waitFor();
});

test('a lost connection says so, keeps the selection, and can be retried', async () => {
  const ann = await person();
  await create(ann);
  await nextMonth(ann);
  await cell(ann, 9).click();
  s.state.offline = true;
  await ann.locator('.mark .busy').click();
  await ann.getByText("That wasn't saved").waitFor();
  assert.equal(await ann.locator('.chip').count(), 0, 'a mark that was not saved is taken off');
  assert.ok(await ann.locator('#picker').isVisible());
  s.state.offline = false;
  await save(ann, 'Busy');
  s.state.offline = true;
  await ann.reload();
  await ann.getByRole('heading', { name: "couldn't be reached" }).waitFor();
  s.state.offline = false;
  await ann.getByRole('button', { name: 'Try again' }).click();
  await ann.locator('#grid .cell').first().waitFor();
});

test('half a link says so, and the link is never put in a request address', async () => {
  const ann = await person();
  await ann.goto(s.url + '/calendar/#abc');
  await ann.getByRole('heading', { name: 'There is no calendar at this link' }).waitFor();
  s.state.calls.length = 0;
  const asked = [];
  ann.on('request', (r) => asked.push(r.url()));
  const secret = (await create(ann)).split('#')[1];
  await ann.reload();
  await ann.locator('#grid .cell').first().waitFor();
  assert.ok(asked.length && asked.every((u) => u.startsWith(s.url)), 'only this site and our server');
  assert.ok(s.state.calls.length && s.state.calls.every((c) => !c.url.includes(secret)));
});

test('someone in another time zone is told whose clock it is', async () => {
  const ann = await person(), zoe = await person({ timezoneId: 'America/New_York' });
  const url = await create(ann);
  await visit(zoe, url);
  assert.match(await zoe.locator('#zone').textContent(), /Times are in the Dublin time zone, which may not be yours/);
  assert.match(await ann.locator('#zone').textContent(), /Times are in the Dublin time zone\.$/);
});
