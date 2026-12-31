import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve } from './server.mjs';

const ann = 'a'.repeat(48), bob = 'b'.repeat(48);
let s, day;
before(async () => {
  s = await serve();
  day = (n, time = '00:00') => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10) + 'T' + time;
});
after(() => s?.stop());

const ok = async (name, body) => {
  const r = await s.rpc('shared_calendar_' + name, body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};
const fails = async (name, body, message) => {
  const r = await s.rpc('shared_calendar_' + name, body);
  assert.equal(r.status, 400);
  assert.match(r.body.message, message);
};
const make = (key = ann) => ok('create', { p_key: key, p_zone: 'Europe/Dublin' });
const put = (token, key, status, ...ranges) => ok('mark', {
  p_token: token, p_key: key, p_status: status, p_ranges: ranges.map(([a, b]) => ({ s: a, e: b })) });
const list = (state) => state.marks.map((m) => [m.s.slice(0, 16), m.e.slice(0, 16), m.status, m.mine]);

test('each link is different, and only its hash is kept', async () => {
  const a = await make(), b = await make();
  assert.match(a, /^[A-Za-z0-9_-]{24}$/);
  assert.notEqual(a, b);
  assert.ok(!s.sql('select * from shared_calendar.calendars').includes(a));
  assert.equal(await ok('open', { p_token: 'x'.repeat(24), p_key: ann }), null);
});

test('others see a mark, but not whose it is', async () => {
  const t = await make();
  await put(t, ann, 'busy', [day(3), day(4)]);
  const seen = await ok('open', { p_token: t, p_key: bob });
  assert.deepEqual(list(seen), [[day(3), day(4), 'busy', false]]);
  assert.deepEqual(Object.keys(seen.marks[0]).sort(), ['e', 'mine', 's', 'status']);
  assert.equal(seen.maker, false);
  assert.equal((await ok('open', { p_token: t, p_key: ann })).marks[0].mine, true);
});

test('one key is stored differently in each calendar', async () => {
  const a = await make(), b = await make();
  for (const t of [a, b]) await put(t, 'c'.repeat(48), 'free', [day(3), day(4)]);
  assert.equal(s.sql(`select count(distinct person) = count(distinct calendar_id) from shared_calendar.marks`), 't');
});

test('a mark in the middle splits the one under it, and clearing joins nothing', async () => {
  const t = await make();
  await put(t, ann, 'free', [day(3, '09:00'), day(3, '17:00')]);
  assert.deepEqual(list(await put(t, ann, 'busy', [day(3, '12:00'), day(3, '13:00')])), [
    [day(3, '09:00'), day(3, '12:00'), 'free', true],
    [day(3, '12:00'), day(3, '13:00'), 'busy', true],
    [day(3, '13:00'), day(3, '17:00'), 'free', true]]);
  assert.equal(list(await put(t, ann, null, [day(3, '11:00'), day(3, '14:00')])).length, 2);
  // Marking the gap makes it one again.
  assert.deepEqual(list(await put(t, ann, 'free', [day(3, '11:00'), day(3, '14:00')])),
    [[day(3, '09:00'), day(3, '17:00'), 'free', true]]);
});

test('covering part of either end trims it', async () => {
  const t = await make();
  await put(t, ann, 'free', [day(3, '09:00'), day(3, '12:00')], [day(3, '14:00'), day(3, '17:00')]);
  assert.deepEqual(list(await put(t, ann, 'maybe', [day(3, '11:00'), day(3, '15:00')])).map((m) => [m[0].slice(11), m[1].slice(11), m[2]]),
    [['09:00', '11:00', 'free'], ['11:00', '15:00', 'maybe'], ['15:00', '17:00', 'free']]);
});

test('random changes always match a plain half-hour grid', async () => {
  const t = await make();
  const grid = Array(96).fill(null);
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const time = (i) => day(5 + Math.floor(i / 48), `${String(Math.floor((i % 48) / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
  for (let i = 0; i < 120; i++) {
    const a = rnd(95), b = a + 1 + rnd(Math.min(30, 96 - a - 1) || 1), status = ['free', 'maybe', 'busy', null][rnd(4)];
    grid.fill(status, a, b);
    const state = await put(t, ann, status, [time(a), time(b)]);
    const want = [];
    grid.forEach((x, n) => {
      const last = want.at(-1);
      if (x && last && last[1] === time(n) && last[2] === x) last[1] = time(n + 1);
      else if (x) want.push([time(n), time(n + 1), x, true]);
    });
    assert.deepEqual(list(state), want, `after change ${i}`);
  }
});

test("nobody can change or clear someone else's marks", async () => {
  const t = await make();
  await put(t, ann, 'busy', [day(3), day(4)]);
  assert.equal((await put(t, bob, null, [day(2), day(6)])).marks.length, 1);
  assert.equal((await put(t, bob, 'free', [day(3), day(4)])).marks.length, 2);
  assert.deepEqual(list(await ok('clear_mine', { p_token: t, p_key: bob })), [[day(3), day(4), 'busy', false]]);
});

test('only the maker can delete, and it takes every mark', async () => {
  const t = await make();
  await put(t, bob, 'busy', [day(3), day(4)]);
  assert.equal(await ok('delete', { p_token: t, p_key: bob }), false);
  assert.equal(await ok('delete', { p_token: t, p_key: ann }), true);
  assert.equal(await ok('open', { p_token: t, p_key: ann }), null);
  assert.equal(s.sql('select count(*) from shared_calendar.marks m where not exists (select 1 from shared_calendar.calendars c where c.id = m.calendar_id)'), '0');
});

test('an up-to-date page is sent only the revision', async () => {
  const t = await make();
  const { revision } = await put(t, ann, 'busy', [day(3), day(4)]);
  assert.deepEqual(await ok('open', { p_token: t, p_key: ann, p_revision: revision }), { revision });
  assert.equal((await ok('open', { p_token: t, p_key: ann, p_revision: revision - 1 })).marks.length, 1);
});

test('bad input is refused', async () => {
  const t = await make();
  const bad = (ranges, message = /bad_range/) => fails('mark', { p_token: t, p_key: ann, p_status: 'busy', p_ranges: ranges }, message);
  await bad([]);
  await bad({});
  await bad([{ s: day(3), e: day(3) }]);
  await bad([{ s: day(3) }]);
  await bad([{ s: day(3, '09:10'), e: day(4) }]);
  await bad([{ s: day(-5), e: day(1) }]);
  await bad([{ s: day(3), e: day(80) }]);
  await bad([{ s: day(1200), e: day(1201) }]);
  await bad(Array(63).fill({ s: day(3), e: day(4) }));
  await bad([{ s: '-infinity', e: 'infinity' }], /./);
  await fails('mark', { p_token: t, p_key: ann, p_status: 'Kevin', p_ranges: [{ s: day(3), e: day(4) }] }, /bad_status/);
  await fails('open', { p_token: t, p_key: 'short' }, /bad_key/);
  await fails('create', { p_key: ann, p_zone: '<b>' }, /check constraint/);
  assert.equal((await ok('open', { p_token: t, p_key: ann })).marks.length, 0);
});

test('only the maker can name a calendar, and everyone sees it', async () => {
  const t = await make();
  const name = (p_name, p_key = ann) => ok('rename', { p_token: t, p_key, p_name });
  const { revision, name: none } = await ok('open', { p_token: t, p_key: ann });
  assert.equal(none, null);
  const named = await name("  Mam's   60th, \u00e9t\u00e9 ");
  assert.equal(named.name, "Mam's 60th, \u00e9t\u00e9");
  assert.ok(named.revision > revision, 'so open pages pick it up');
  await fails('rename', { p_token: t, p_key: bob, p_name: 'Mine now' }, /not_maker/);
  assert.equal((await ok('open', { p_token: t, p_key: bob })).name, named.name);
  await put(t, bob, 'busy', [day(3), day(4)]);
  assert.equal((await name('x'.repeat(40))).name.length, 40);
  await fails('rename', { p_token: t, p_key: ann, p_name: 'x'.repeat(41) }, /bad_name/);
  await fails('rename', { p_token: t, p_key: ann, p_name: 'a\u0007b' }, /bad_name/);
  const gone = await name('   ');
  assert.deepEqual([gone.name, gone.marks.length], [null, 1]);
  assert.equal(await ok('rename', { p_token: 'x'.repeat(24), p_key: ann, p_name: 'A' }), null);
  assert.equal((await s.rpc('shared_calendar_rename', { p_token: t, p_key: ann, p_name: 'A' }, 'authenticated')).status, 400);
});

test('joining makes two people one, with the marks and the calendar', async () => {
  const t = await make(ann), carl = 'c'.repeat(48);
  await put(t, ann, 'free', [day(3), day(6)]);
  await put(t, bob, 'busy', [day(4), day(5)], [day(6), day(7)]);
  await put(t, bob, 'free', [day(7), day(8)]);
  await put(t, carl, 'maybe', [day(4), day(5)]);
  // A mark from last week moves too, though it could not be made now.
  s.sql(`insert into shared_calendar.marks select id, shared_calendar.person(id, '${ann}'), '2020-01-01', '2020-01-02', 'busy'
    from shared_calendar.calendars where token_hash = sha256('${t}')`);
  const before = (await ok('open', { p_token: t, p_key: bob })).revision;
  const state = await ok('join', { p_token: t, p_key: bob, p_other: ann });
  assert.ok(state.revision > before && state.maker);
  assert.deepEqual(list(state).filter((m) => m[3]), [['2020-01-01T00:00', '2020-01-02T00:00', 'busy', true],
    [day(3), day(6), 'free', true], [day(6), day(7), 'busy', true], [day(7), day(8), 'free', true]]);
  assert.deepEqual(list(state).filter((m) => !m[3]), [[day(4), day(5), 'maybe', false]]);
  const was = await ok('open', { p_token: t, p_key: ann });
  assert.ok(!was.maker && was.marks.every((m) => !m.mine));
  // With itself, or with nobody, nothing changes.
  for (const p_other of [bob, 'd'.repeat(48)]) assert.deepEqual(list(await ok('join', { p_token: t, p_key: bob, p_other })), list(state));
  await fails('join', { p_token: t, p_key: bob, p_other: 'short' }, /bad_key/);
  assert.equal(await ok('join', { p_token: 'x'.repeat(24), p_key: bob, p_other: ann }), null);
  assert.equal((await s.rpc('shared_calendar_join', { p_token: t, p_key: bob, p_other: ann }, 'authenticated')).status, 400);
  assert.equal((await s.rpc('shared_calendar_join', { p_token: t, p_key: bob, p_other: ann }, 'anon')).status, 200);
  assert.throws(() => s.sql("set role anon; select shared_calendar.put(null, null, null, null, null)"), /permission denied/);
});

test('a calendar can fill up, and says so', async () => {
  const t = await make();
  s.sql(`insert into shared_calendar.marks select (select id from shared_calendar.calendars order by created_at desc limit 1),
    sha256(n::text::bytea), '2027-01-01', '2027-01-02', 'busy' from generate_series(1, 2000) n`);
  await fails('mark', { p_token: t, p_key: ann, p_status: 'busy', p_ranges: [{ s: day(3), e: day(4) }] }, /calendar_full/);
});

test('the tables and helpers are out of reach', async () => {
  for (const role of ['anon', 'authenticated']) {
    for (const q of ['select * from shared_calendar.marks', 'select * from shared_calendar.calendars', "select shared_calendar.find('x')"]) {
      assert.throws(() => s.sql(`set role ${role}; ${q}`), /permission denied/);
    }
  }
});

test('unused calendars are cleared: a month if empty, a year if not', async () => {
  const empty = await make(), used = await make(), old = await make();
  for (const t of [used, old]) await put(t, ann, 'busy', [day(3), day(4)]);
  const age = (t, n) => s.sql(`update shared_calendar.calendars set opened_on = current_date - ${n} where token_hash = sha256('${t}')`);
  age(empty, 31); age(used, 200); age(old, 366);
  assert.equal(await ok('open', { p_token: old, p_key: ann }), null);
  await make();
  const left = (t) => s.sql(`select count(*) from shared_calendar.calendars where token_hash = sha256('${t}')`);
  assert.deepEqual([left(empty), left(used), left(old)], ['0', '1', '0']);
  // Opening one starts its year again.
  await ok('open', { p_token: used, p_key: bob });
  assert.equal(s.sql(`select opened_on = current_date from shared_calendar.calendars where token_hash = sha256('${used}')`), 't');
});

test('a flood of new calendars is stopped', async () => {
  s.sql(`insert into shared_calendar.calendars (token_hash, maker, zone) select sha256(n::text::bytea), 'x', 'UTC' from generate_series(1, 300) n`);
  await fails('create', { p_key: ann, p_zone: 'UTC' }, /too_many_calendars/);
});
