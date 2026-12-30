// Dates and marks, with nothing about the page.
//
// A moment is a whole number: minutes of clock time since 1970, with no time zone
// in it. Everyone sees the calendar's own clock, so 14:00 is 14:00 for all of them.

export const DAY = 1440;
export const STATUSES = ['free', 'maybe', 'busy'];

export const dayOf = (m) => Math.floor(m / DAY);
export const parse = (iso) => Date.parse(iso.slice(0, 16) + 'Z') / 60000;
export const iso = (m) => new Date(m * 60000).toISOString().slice(0, 16);

const date = (day) => new Date(day * DAY * 60000);
const formats = {};
export function format(day, options) {
  const key = JSON.stringify(options);
  formats[key] ??= new Intl.DateTimeFormat('en-IE', { ...options, timeZone: 'UTC' });
  // Some browsers write "Tuesday, 5 January" and others don't; the site doesn't.
  return formats[key].format(date(day)).replaceAll(',', '');
}
export const longDate = (day) => format(day, { weekday: 'long', day: 'numeric', month: 'long' });
export const shortDate = (day) => format(day, { weekday: 'short', day: 'numeric', month: 'short' });

// 1440 reads as 24:00, the end of the day.
export const clock = (min) =>
  String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
export const times = (from, to) =>
  from === 0 && to === DAY ? 'all day' : clock(from) + ' to ' + clock(to);

/** Today where the calendar is, which may not be the date where the reader is. */
export function today(zone, now = new Date()) {
  let parts;
  const options = { year: 'numeric', month: '2-digit', day: '2-digit' };
  try {
    parts = new Intl.DateTimeFormat('en-CA', { ...options, timeZone: zone }).format(now);
  } catch {
    parts = new Intl.DateTimeFormat('en-CA', options).format(now);
  }
  return dayOf(parse(parts + 'T00:00'));
}

/** The Monday of this day's week. Day 0 was a Thursday. */
export const monday = (day) => day - (((day + 3) % 7) + 7) % 7;

export function monthStart(day, add = 0) {
  const d = date(day);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + add, 1) / 86400000;
}

/** The days a view shows. A month is whole weeks. */
export function daysIn(view, day) {
  let first = day, count = 1;
  if (view === 'week') { first = monday(day); count = 7; }
  if (view === 'month') {
    first = monday(monthStart(day));
    count = monday(monthStart(day, 1) - 1) + 7 - first;
  }
  return Array.from({ length: count }, (_, i) => first + i);
}

/** The day to land on after the next or previous button. */
export function step(view, day, by) {
  if (view === 'day') return day + by;
  if (view === 'week') return day + 7 * by;
  const first = monthStart(day, by);
  return Math.min(first + date(day).getUTCDate() - 1, monthStart(first, 1) - 1);
}

export function title(view, day) {
  if (view === 'day') return format(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (view === 'month') return format(day, { month: 'long', year: 'numeric' });
  const a = monday(day), b = a + 6;
  const month = (d) => format(d, { month: 'short' }), year = (d) => format(d, { year: 'numeric' });
  const dom = (d) => format(d, { day: 'numeric' });
  if (year(a) !== year(b)) return `${dom(a)} ${month(a)} ${year(a)} to ${dom(b)} ${month(b)} ${year(b)}`;
  if (month(a) !== month(b)) return `${dom(a)} ${month(a)} to ${dom(b)} ${month(b)} ${year(b)}`;
  return `${dom(a)} to ${dom(b)} ${month(b)} ${year(b)}`;
}

/** The parts of [marks] that fall on [day], in minutes from its midnight. */
function onDay(marks, day) {
  const start = day * DAY;
  return marks
    .filter((m) => m.s < start + DAY && m.e > start)
    .map((m) => ({ ...m, s: Math.max(m.s - start, 0), e: Math.min(m.e - start, DAY) }));
}

/**
 * A day cut wherever anything changes, with how many people are free, maybe and
 * busy in each piece. One person's marks never overlap, so counting marks at one
 * moment counts people without knowing who they are.
 */
export function segments(marks, day) {
  const here = onDay(marks, day);
  const cuts = [...new Set(here.flatMap((m) => [m.s, m.e]))].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const s = cuts[i], e = cuts[i + 1];
    const over = here.filter((m) => m.s <= s && m.e >= e);
    if (!over.length) continue;
    const parts = STATUSES.map((status) => {
      const of = over.filter((m) => m.status === status);
      return { status, count: of.length, mine: of.some((m) => m.mine) };
    }).filter((p) => p.count);
    const last = out[out.length - 1];
    if (last && last.e === s && JSON.stringify(last.parts) === JSON.stringify(parts)) last.e = e;
    else out.push({ s, e, parts });
  }
  return out;
}

/** A day as a short list for the month: the same mark at the same time is one line. */
export function groups(marks, day) {
  const by = new Map();
  for (const m of onDay(marks, day)) {
    const key = [m.s, m.e, m.status].join();
    const g = by.get(key) ?? { s: m.s, e: m.e, status: m.status, count: 0, mine: false };
    g.count++;
    g.mine ||= m.mine;
    by.set(key, g);
  }
  const whole = (g) => (g.s === 0 && g.e === DAY ? 0 : 1);
  return [...by.values()].sort((a, b) =>
    whole(a) - whole(b) || a.s - b.s || a.e - b.e
    || STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status));
}

export const NAMES = { free: 'Free', maybe: 'Maybe', busy: 'Busy' };
export const label = (p) => (p.count > 1 ? `${p.count} ${p.status}` : NAMES[p.status]);
export const spoken = (p) => label(p).toLowerCase() + (p.mine ? (p.count > 1 ? ' including you' : ' (you)') : '');

/** What to send for a selection: the same times on each day, or one run of whole days. */
export function ranges({ d0, d1, from, to }) {
  if (from === 0 && to === DAY) return [{ s: iso(d0 * DAY), e: iso((d1 + 1) * DAY) }];
  const out = [];
  for (let d = d0; d <= d1; d++) out.push({ s: iso(d * DAY + from), e: iso(d * DAY + to) });
  return out;
}

export function describe({ d0, d1, from, to }) {
  const days = d0 === d1 ? longDate(d0) : shortDate(d0) + ' to ' + shortDate(d1);
  return days + ', ' + times(from, to) + (d0 !== d1 && to - from < DAY ? ' each day' : '');
}

export const hasMine = (marks, { d0, d1, from, to }) => marks.some((m) => {
  if (!m.mine) return false;
  for (let d = d0; d <= d1; d++) if (m.s < d * DAY + to && m.e > d * DAY + from) return true;
  return false;
});
