import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../calendar/logic.js';

const day = (s) => L.dayOf(L.parse(s + 'T00:00'));
const at = (s) => L.parse(s);
const mark = (s, e, status, mine = false) => ({ s: at(s), e: at(e), status, mine });

test('weeks start on Monday, also before 1970', () => {
  assert.equal(L.monday(day('2027-01-03')), day('2026-12-28'));
  assert.equal(L.monday(day('2026-12-28')), day('2026-12-28'));
  assert.equal(L.monday(day('1969-12-31')), day('1969-12-29'));
});

test('a month is whole weeks', () => {
  const jan = L.daysIn('month', day('2027-01-15'));
  assert.equal(jan[0], day('2026-12-28'));
  assert.equal(jan.at(-1), day('2027-01-31'));
  assert.equal(L.daysIn('month', day('2027-02-10')).length, 28);
  assert.equal(L.daysIn('month', day('2027-05-10')).length, 42);
});

test('stepping by a month stays inside short months', () => {
  assert.equal(L.step('month', day('2027-01-31'), 1), day('2027-02-28'));
  assert.equal(L.step('month', day('2027-01-15'), -1), day('2026-12-15'));
  assert.equal(L.step('week', day('2027-01-01'), 1), day('2027-01-08'));
});

test('titles', () => {
  assert.equal(L.title('month', day('2027-01-05')), 'January 2027');
  assert.equal(L.title('week', day('2027-01-05')), '4 to 10 Jan 2027');
  assert.equal(L.title('week', day('2026-12-30')), '28 Dec 2026 to 3 Jan 2027');
});

test('today is the date where the calendar is', () => {
  const now = new Date('2027-01-01T03:00:00Z');
  assert.equal(L.today('Europe/Dublin', now), day('2027-01-01'));
  assert.equal(L.today('America/New_York', now), day('2026-12-31'));
  assert.doesNotThrow(() => L.today('Not/AZone', now));
});

test('segments count people at each moment', () => {
  const marks = [
    mark('2027-01-05T09:00', '2027-01-05T17:00', 'free', true),
    mark('2027-01-05T12:00', '2027-01-05T13:00', 'busy'),
    mark('2027-01-05T12:00', '2027-01-05T13:00', 'busy'),
  ];
  const s = L.segments(marks, day('2027-01-05'));
  assert.deepEqual(s.map((x) => [x.s / 60, x.e / 60]), [[9, 12], [12, 13], [13, 17]]);
  assert.deepEqual(s[1].parts, [{ status: 'free', count: 1, mine: true }, { status: 'busy', count: 2, mine: false }]);
});

test('a mark over midnight shows on both days, and not on a third', () => {
  const marks = [mark('2027-01-05T22:00', '2027-01-07T00:00', 'busy')];
  assert.deepEqual(L.groups(marks, day('2027-01-05')).map((g) => [g.s, g.e]), [[1320, 1440]]);
  assert.deepEqual(L.groups(marks, day('2027-01-06')).map((g) => [g.s, g.e]), [[0, 1440]]);
  assert.equal(L.groups(marks, day('2027-01-07')).length, 0);
});

test('the month joins the same mark by several people into one line', () => {
  const a = ['2027-01-05T00:00', '2027-01-06T00:00', 'free'];
  assert.deepEqual(L.groups([mark(...a), mark(...a, true)], day('2027-01-05')),
    [{ s: 0, e: 1440, status: 'free', count: 2, mine: true }]);
});

test('whole days go as one range, and part days as one a day', () => {
  const d = day('2027-01-05');
  assert.deepEqual(L.ranges({ d0: d, d1: d + 2, from: 0, to: 1440 }), [{ s: '2027-01-05T00:00', e: '2027-01-08T00:00' }]);
  assert.deepEqual(L.ranges({ d0: d, d1: d + 1, from: 540, to: 1440 }),
    [{ s: '2027-01-05T09:00', e: '2027-01-06T00:00' }, { s: '2027-01-06T09:00', e: '2027-01-07T00:00' }]);
});

test('describing a selection', () => {
  const d = day('2027-01-05');
  assert.match(L.describe({ d0: d, d1: d, from: 0, to: 1440 }), /^Tuesday,? 5 January, all day$/);
  assert.match(L.describe({ d0: d, d1: d + 1, from: 540, to: 600 }), /09:00 to 10:00 each day$/);
});
