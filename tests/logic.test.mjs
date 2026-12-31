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

test('opens at the first mark ahead, and not on a month that is nearly over', () => {
  const d = day('2027-01-10');
  assert.equal(L.opening([], d), d);
  assert.equal(L.opening([], day('2027-01-26')), day('2027-02-01'));
  assert.equal(L.opening([], day('2027-01-25')), day('2027-01-25'));
  assert.equal(L.opening([mark('2027-01-02T00:00', '2027-01-03T00:00', 'free')], d), d, 'past marks do not count');
  assert.equal(L.opening([mark('2027-03-09T00:00', '2027-03-10T00:00', 'busy'), mark('2027-02-04T10:00', '2027-02-04T11:00', 'free')], d), day('2027-02-04'));
  assert.equal(L.opening([mark('2027-01-02T00:00', '2027-02-03T00:00', 'free')], d), d, 'a mark already under way');
});

test('the best days: most free, then fewest busy, and never only one person', () => {
  const all = (d, ...of) => of.map((x) => mark(`2027-01-${d}T00:00`, `2027-01-${+d + 1}T00:00`, x));
  const marks = [...all('11', 'free'), ...all('12', 'free', 'free', 'busy'), ...all('13', 'free', 'free'),
    ...all('14', 'free', 'maybe'), ...all('15', 'maybe', 'maybe'), ...all('16', 'free', 'free', 'free', 'busy'), ...all('17', 'busy', 'free')];
  const now = at('2027-01-10T12:00');
  assert.deepEqual(L.best(marks, now, 9).map((b) => b.d - day('2027-01-01') + 1), [16, 13, 12, 14]);
  assert.equal(L.best(marks, now).length, 3);
  assert.deepEqual(L.best([], now), []);
  // The part of a day that everyone shares, and not once it has gone.
  const part = [mark('2027-01-20T09:00', '2027-01-20T13:00', 'free'), mark('2027-01-20T11:00', '2027-01-20T15:00', 'free')];
  assert.deepEqual(L.best(part, now).map((b) => [b.s, b.e, b.free]), [[660, 780, 2]]);
  assert.equal(L.best(part, at('2027-01-20T12:59')).length, 1);
  assert.equal(L.best(part, at('2027-01-20T13:00')).length, 0);
});

test('a change shown before it is saved cuts and joins only your own marks', () => {
  const show = (marks) => marks.map((m) => [L.iso(m.s).slice(8), L.iso(m.e).slice(8), m.status, !!m.mine].join(' ')).sort();
  const mine = [mark('2027-01-10T00:00', '2027-01-13T00:00', 'free', true), mark('2027-01-11T00:00', '2027-01-12T00:00', 'busy')];
  const over = [{ s: '2027-01-11T00:00', e: '2027-01-12T00:00' }];
  assert.deepEqual(show(L.apply(mine, over, null)),
    ['10T00:00 11T00:00 free true', '11T00:00 12T00:00 busy false', '12T00:00 13T00:00 free true']);
  const cut = L.apply(mine, over, 'maybe');
  assert.equal(cut.length, 4);
  assert.deepEqual(show(L.apply(cut, over, 'free')), ['10T00:00 13T00:00 free true', '11T00:00 12T00:00 busy false']);
});

test('the time now on the calendar clock', () => {
  assert.equal(L.iso(L.clockNow('America/New_York', new Date('2027-01-05T03:20Z'))), '2027-01-04T22:20');
  assert.equal(L.iso(L.clockNow('Europe/Dublin', new Date('2027-07-05T23:05Z'))), '2027-07-06T00:05');
});
