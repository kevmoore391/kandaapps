// What the browser tests share. Set SHOTS to a folder to keep pictures.
import { before, after, afterEach } from 'node:test';
import { createRequire } from 'node:module';
import { serve } from './server.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const SHOTS = process.env.SHOTS;
export let s;
let browser;
const open = [];
before(async () => { s = await serve(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); s?.stop(); });
afterEach(async () => {
  s.state.offline = false;
  s.state.wait = 0;
  s.sql('delete from shared_calendar.calendars where true');
  for (const c of open.splice(0)) await c.close();
});

const { deviceScaleFactor: _, ...iphone } = devices['iPhone 13'];
export async function person(options = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 1200, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark', timezoneId: 'Europe/Dublin',
    permissions: ['clipboard-read', 'clipboard-write'], ...options });
  await ctx.addInitScript(`globalThis.KANDA_API = '${s.url}/rpc/'`);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  open.push(ctx);
  return page;
}
export const phone = (o) => person({ ...iphone, deviceScaleFactor: 2, colorScheme: 'dark', ...o });
export const shot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
export async function create(page) {
  await page.goto(s.url + '/calendar/');
  await page.locator('#intro').getByRole('link', { name: 'New calendar' }).click();
  await page.locator('#grid .cell').first().waitFor();
  return page.url();
}
export const visit = async (page, url) => { await page.goto(url); await page.locator('#grid .cell').first().waitFor(); };
// The page shows a mark before the server has it.
export const saved = (page) => page.locator('body:not([data-saving])').waitFor();
export const save = async (page, name) => {
  await page.locator('.mark').getByRole('button', { name, exact: true }).click();
  await page.locator('#picker').waitFor({ state: 'hidden' });
  await saved(page);
};
// From today, because a calendar opens at its first mark.
export const nextMonth = async (page) => {
  await page.locator('#today').click();
  await page.getByRole('button', { name: 'Next month' }).click();
};
export const cell = (page, n) => page.locator('.cell:not(.other)').nth(n - 1);
export const slot = (page, col, h) => page.locator('.col').nth(col).locator('.slot').nth(h);
export const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
export async function dragOver(page, a, b) {
  const p = await a.boundingBox(), q = await b.boundingBox();
  await page.mouse.move(p.x + p.width / 2, p.y + p.height / 2);
  await page.mouse.down();
  await page.mouse.move(q.x + q.width / 2, q.y + q.height / 2, { steps: 6 });
  await page.mouse.up();
}
// Until the page has finished scrolling by itself.
export const still = (page) => page.evaluate(async () => {
  for (let last, same = 0; same < 6; last = scrollY) {
    await new Promise(requestAnimationFrame);
    same = scrollY === last ? same + 1 : 0;
  }
});
