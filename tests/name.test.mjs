import { test } from 'node:test';
import assert from 'node:assert/strict';
import { s, person, phone, shot, create, visit, wide, still } from './browser.mjs';

const field = (p) => p.getByRole('textbox', { name: 'Name' });

test('the maker names a calendar, others see it, and it can be changed or removed', async () => {
  const ann = await person(), bob = await phone();
  const url = await create(ann);
  await visit(bob, url);
  assert.ok(await bob.locator('#name-row').isHidden(), 'nothing to do for anyone else');

  await ann.getByRole('button', { name: 'Name this calendar' }).click();
  await field(ann).fill('Summer <b>trip</b>');
  await field(ann).fill('Summer trip');
  await shot(ann, 'naming');
  await field(ann).fill('Summer <b>trip</b>');
  await ann.keyboard.press('Enter');
  await ann.getByText('Name saved').waitFor();
  assert.equal(await ann.locator('#name').textContent(), 'Summer <b>trip</b>');
  assert.match(await ann.title(), /^Summer <b>trip<.b> . Shared calendar$/);

  await bob.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await bob.locator('#name').getByText('Summer <b>trip</b>').waitFor();
  assert.ok(await bob.locator('#rename').isHidden());

  await ann.getByRole('button', { name: 'Rename' }).click();
  await field(ann).fill('Something else');
  await ann.keyboard.press('Escape');
  assert.equal(s.sql('select name from shared_calendar.calendars'), 'Summer <b>trip</b>');
  s.state.offline = true;
  await ann.getByRole('button', { name: 'Rename' }).click();
  await field(ann).fill('Something else');
  await ann.getByRole('button', { name: 'Save' }).click();
  await ann.getByText("The name wasn't saved").waitFor();
  s.state.offline = false;
  await ann.getByRole('button', { name: 'Rename' }).click();
  await field(ann).fill('');
  await ann.getByRole('button', { name: 'Save' }).click();
  await ann.getByText('Name removed').waitFor();
  assert.ok(await ann.locator('#name').isHidden());
  assert.match(await ann.title(), /^Shared calendar/);
  assert.deepEqual([...ann.errors, ...bob.errors], []);
});

test('the longest name fits a small phone, with the keyboard box open too', async () => {
  const ann = await phone({ viewport: { width: 320, height: 568 } });
  await create(ann);
  await ann.getByRole('button', { name: 'Name this calendar' }).tap();
  await field(ann).fill('W'.repeat(60));
  assert.equal((await field(ann).inputValue()).length, 40);
  assert.ok(await wide(ann) <= 0);
  await shot(ann, 'small-naming');
  await ann.getByRole('button', { name: 'Save' }).tap();
  await ann.getByText('Name saved').waitFor();
  assert.ok(await wide(ann) <= 0);
  await still(ann);
  await shot(ann, 'small-long-name');
});

test('the page works before the database has names', async () => {
  const ann = await person();
  await ann.route('**/rpc/**', async (route) => {
    const res = await route.fetch(), body = await res.json();
    if (body?.marks) delete body.name;
    await route.fulfill({ response: res, json: body });
  });
  await create(ann);
  assert.ok(await ann.locator('#name-row').isHidden());
  assert.deepEqual(ann.errors, []);
});
