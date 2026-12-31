import { test } from 'node:test';
import assert from 'node:assert/strict';
import { s, person, phone, shot, create, visit, save, nextMonth, cell, wide, still } from './browser.mjs';

const privateLink = async (page) => {
  await page.getByRole('button', { name: 'Get my private link' }).click();
  await shot(page, 'private-link');
  await page.getByRole('button', { name: 'Copy private link' }).click();
  await page.getByText('Private link copied').waitFor();
  return page.evaluate(() => navigator.clipboard.readText());
};
const label = (page, n) => cell(page, n).getAttribute('aria-label');
const yes = (page) => page.getByRole('button', { name: "Yes, it's mine" }).click();

test('a private link carries marks and the calendar to another device', async () => {
  const ann = await person(), other = await phone();
  const url = await create(ann);
  await nextMonth(ann);
  await cell(ann, 9).click(); await save(ann, 'Free');
  const link = await privateLink(ann);
  assert.match(link, /#private\.[\w-]{24}\.[0-9a-f]{48}$/);
  const asked = [];
  other.on('request', (r) => asked.push(r.url()));
  await visit(other, link);
  await other.getByText('Is this your private link?').waitFor();
  assert.equal(other.url(), url, 'the address is the ordinary link, safe to send');
  await still(other);
  await shot(other, 'phone-private-ask');
  await yes(other);
  await other.getByText('Your marks are in this browser now').waitFor();
  await nextMonth(other);
  assert.match(await label(other, 9), /free \(you\)/);
  assert.ok(await other.locator('#delete').isVisible());
  await cell(other, 9).tap(); await save(other, 'Busy');
  assert.equal(s.sql('select count(*) from shared_calendar.marks'), '1', 'still one person');
  await visit(other, url);
  assert.ok(await other.locator('#yours').isVisible(), 'and remembered');
  assert.ok(asked.every((u) => !u.includes('private')), 'never in a request address');
  assert.deepEqual([...ann.errors, ...other.errors], []);
});

test('somebody else with a private link can say no, and stays themselves', async () => {
  const ann = await person(), bob = await person();
  await create(ann);
  await nextMonth(ann);
  await cell(ann, 9).click(); await save(ann, 'Free');
  await visit(bob, await privateLink(ann));
  await bob.locator('#ask').getByRole('button', { name: 'No' }).click();
  await nextMonth(bob);
  assert.match(await label(bob, 9), /free all day/);
  assert.ok(await bob.locator('#yours').isHidden());
  await cell(bob, 9).click(); await save(bob, 'Free');
  assert.match(await label(bob, 9), /2 free including you/);
});

test('marks already on the second device are put together with the first', async () => {
  const ann = await person(), other = await person();
  const url = await create(ann);
  await nextMonth(ann);
  for (const n of [9, 10]) { await cell(ann, n).click(); await save(ann, 'Free'); }
  await visit(other, url);
  await nextMonth(other);
  for (const n of [10, 15]) { await cell(other, n).click(); await save(other, 'Busy'); }
  await visit(other, await privateLink(ann));
  await other.getByText('puts both together').waitFor();
  await yes(other);
  await other.getByText('Your marks are in this browser now').waitFor();
  await nextMonth(other);
  assert.match(await label(other, 9), /free \(you\)/);
  assert.match(await label(other, 10), /\. busy \(you\) all day$/, 'this browser wins, and it is one person');
  assert.match(await label(other, 15), /busy \(you\)/);
  // Opening it again has nothing left to do.
  await visit(other, url.replace('#', '#private.') + '.' + await other.evaluate(() => Object.entries(localStorage).find(([k]) => k.includes(':'))[1]));
  await other.getByText('already in this browser').waitFor();
});

test('after the browser forgets, the private link brings the marks back', async () => {
  const ann = await person();
  const url = await create(ann);
  await nextMonth(ann);
  await cell(ann, 9).click(); await save(ann, 'Free');
  const link = await privateLink(ann);
  await ann.evaluate(() => localStorage.clear());
  await ann.goto('about:blank');
  await visit(ann, url);
  assert.ok(await ann.locator('#yours').isHidden(), 'forgotten');
  await ann.goto(link);
  await yes(ann);
  await ann.getByText('Your marks are in this browser now').waitFor();
  assert.ok(await ann.locator('#delete').isVisible());
});

test('a browser with the one key it had before keeps its marks and calendars', async () => {
  const ann = await person(), old = 'e'.repeat(48);
  await ann.goto(s.url + '/calendar/');
  await ann.evaluate((k) => localStorage.setItem('shared-calendar-key', k), old);
  const { body: secret } = await s.rpc('shared_calendar_create', { p_key: old, p_zone: 'Europe/Dublin' });
  const { body: another } = await s.rpc('shared_calendar_create', { p_key: 'f'.repeat(48), p_zone: 'Europe/Dublin' });
  for (const [t, own] of [[secret, true], [another, false]]) {
    await ann.goto('about:blank');
    await visit(ann, s.url + '/calendar/#' + t);
    assert.equal(await ann.locator('#delete').isVisible(), own);
  }
  const keys = await ann.evaluate(() => Object.entries(localStorage).filter(([k]) => k.includes(':')).map((e) => e[1]));
  assert.equal(keys.length, 2);
  assert.equal(keys.filter((k) => k === old).length, 1, 'a new calendar gets a key of its own');
});

test('half a private link opens nothing, and it all fits a small phone', async () => {
  const ann = await phone({ viewport: { width: 320, height: 568 } });
  const url = await create(ann);
  await ann.getByRole('button', { name: 'Get my private link' }).tap();
  await still(ann);
  await shot(ann, 'small-private-link');
  await ann.locator('#ask').getByRole('button', { name: 'Cancel' }).tap();
  await ann.locator('#yours').scrollIntoViewIfNeeded();
  await still(ann);
  await shot(ann, 'small-yours');
  assert.ok(await wide(ann) <= 0);
  for (const bad of [url.replace('#', '#private.'), url + '.' + 'a'.repeat(48), url.replace('#', '#private.') + '.abc']) {
    await ann.goto('about:blank');
    await ann.goto(bad);
    await ann.getByRole('heading', { name: 'There is no calendar at this link' }).waitFor();
  }
});

test('a phone shares the private link, and the next question does not', async () => {
  const bob = await phone();
  await bob.addInitScript(() => { globalThis.sent = []; navigator.share = async (d) => { sent.push(d.url); }; });
  await create(bob);
  await bob.getByRole('button', { name: 'Get my private link' }).tap();
  await bob.getByRole('button', { name: 'Share it with yourself' }).tap();
  await bob.locator('#ask').waitFor({ state: 'hidden' });
  await bob.locator('#delete').tap();
  await bob.locator('#ask').getByRole('button', { name: 'Delete' }).tap();
  await bob.getByRole('heading', { name: 'The calendar is deleted' }).waitFor();
  const sent = await bob.evaluate(() => globalThis.sent);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /#private\./);
});
