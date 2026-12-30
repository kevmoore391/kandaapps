import * as L from './logic.js';

// The trainer project's public key: it only lets a page call the functions in
// supabase/migrations/kanda_0003_shared_calendar.sql.
const API = globalThis.KANDA_API ?? 'https://bxytbaxafbqfkgnmofgi.supabase.co/rest/v1/rpc/';
const API_KEY = 'sb_publishable_Uwtn9uyPntG4FuA16iLX5w_3QmJSk_7';
const POLL = 20000;
const GLYPH = { free: '\u2713', maybe: '?', busy: '\u00d7' };

const $ = (id) => document.getElementById(id);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (tag === 'button') e.type = 'button';
  return e;
}

// ---- This browser's key, which says which marks are its own ----

let remembers = true;
const key = (() => {
  const make = () => Array.from(crypto.getRandomValues(new Uint8Array(24)),
    (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    const kept = localStorage.getItem('shared-calendar-key');
    if (kept && /^[0-9a-f]{48}$/.test(kept)) return kept;
    const made = make();
    localStorage.setItem('shared-calendar-key', made);
    return made;
  } catch {
    remembers = false;
    return make();
  }
})();

async function call(name, body) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 15000);
  try {
    const res = await fetch(API + 'shared_calendar_' + name, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: API_KEY },
      body: JSON.stringify({ p_key: key, ...body }),
      signal: stop.signal,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

// ---- State ----

let token = null;     // the secret in the link
let cal = null;       // { zone, revision, maker, marks: [{ s, e, status, mine }] }
let view = 'month';
let day = 0;          // the day in view
let today = 0;
let sel = null;       // { d0, d1, from, to }
let focused = null;   // the cell the keyboard is on: { d, h }
let scrollTop = null; // null until a day or week view has opened at the morning
let busy = false;     // a change is being saved
let load = 0;         // goes up when the page moves to another calendar

function take(state) {
  cal = {
    ...state,
    marks: state.marks.map((m) => ({ ...m, s: L.parse(m.s), e: L.parse(m.e) })),
  };
}

// ---- Which screen ----

function screen(id) {
  for (const s of ['intro', 'message', 'calendar']) $(s).hidden = s !== id;
}
function message(title, text, { retry = false, another = false } = {}) {
  screen('message');
  $('message').querySelector('h1').textContent = title;
  $('message').querySelector('p').textContent = text;
  $('message').querySelector('p').hidden = !text;
  $('retry').hidden = !retry;
  $('another').hidden = !another;
}
const gone = () => message('There is no calendar at this link',
  'Part of the link may be missing, or the calendar may have been deleted. Ask for the link again, or make a new calendar.',
  { another: true });

async function start() {
  const mine = ++load;
  const hash = location.hash.slice(1);
  cal = null;
  token = null;
  select(null);
  if (!hash) return screen('intro');
  try {
    let secret = hash;
    if (hash === 'new') {
      message('Making your calendar', '');
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Dublin';
      secret = await call('create', { p_zone: zone });
      if (mine !== load) return;
      // Replaces #new, so going back or reloading doesn't make another.
      history.replaceState(null, '', '#' + secret);
    } else {
      if (!/^[A-Za-z0-9_-]{24}$/.test(hash)) return gone();
      message('Opening the calendar', '');
    }
    const state = await call('open', { p_token: secret });
    if (mine !== load) return;
    if (!state) return gone();
    token = secret;
    take(state);
    today = day = L.today(cal.zone);
    screen('calendar');
    render();
  } catch (e) {
    if (mine !== load) return;
    if (e.message === 'too_many_calendars') {
      message('Too many calendars are being made', 'Try again in an hour.', { retry: true });
    } else {
      message("The calendar couldn't be reached", 'Check your connection, then try again.', { retry: true });
    }
  }
}

// Picks up what others have marked while the page is open.
async function refresh() {
  if (!cal || busy || drag || document.hidden) return;
  const mine = load;
  try {
    const state = await call('open', { p_token: token, p_revision: cal.revision });
    if (mine !== load || busy || drag) return;
    if (!state) { select(null); cal = null; return gone(); }
    const now = L.today(cal.zone);
    if (state.marks && state.revision > cal.revision) take(state);
    else if (now === today) return;
    today = now;
    render();
  } catch { /* The next one may get through. */ }
}

// ---- Drawing ----

function render() {
  $('title').textContent = L.title(view, day);
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', b.dataset.view === view);
  $('back').setAttribute('aria-label', 'Previous ' + view);
  $('next').setAttribute('aria-label', 'Next ' + view);
  // A finger scrolls the page, so it stretches a selection by its corner instead.
  const more = matchMedia('(pointer: coarse)').matches ? 'Drag its corner to cover more.' : 'Drag to cover more.';
  $('hint').textContent = view === 'month' ? `Choose a day to mark. ${more}`
    : `Choose a time to mark, or a date for the whole day. ${more}`;
  let same = true;
  try { same = Intl.DateTimeFormat().resolvedOptions().timeZone === cal.zone; } catch { /* Say the zone anyway. */ }
  const place = cal.zone.split('/').pop().replaceAll('_', ' ');
  $('zone').textContent = `Anyone with the link can see this calendar and add to it. Times are ${place} time${same ? '' : ', which may differ from yours'}.`;
  $('forgetful').hidden = remembers;
  $('clear-mine').disabled = !cal.marks.some((m) => m.mine);
  $('clear-mine').hidden = $('clear-mine').disabled;
  $('delete').hidden = !cal.maker;

  const grid = $('grid');
  const hadFocus = grid.contains(document.activeElement);
  const old = grid.querySelector('.scroll');
  if (old) scrollTop = old.scrollTop;
  const days = L.daysIn(view, day);
  if (!focused || !days.includes(focused.d) || focused.d < today) {
    const d = days.includes(day) && day >= today ? day : days.find((x) => x >= today);
    focused = d == null ? null : { d, h: focused?.h ?? 9 };
  }
  grid.replaceChildren(view === 'month' ? month(days) : hours(days));
  const scroll = grid.querySelector('.scroll');
  if (scroll) scroll.scrollTop = scrollTop ?? 8 * 44;
  if (hadFocus) cellAt(focused)?.focus({ preventScroll: true });
  drawSelection();
}

function part(cls, p, extra) {
  const e = el('span', `${cls} ${p.status}${p.mine ? ' mine' : ''}`);
  e.append(el('span', 'g', GLYPH[p.status] + (p.count > 1 ? p.count : '')), el('span', 'w', L.label(p) + (extra ?? '')));
  return e;
}

function month(days) {
  const box = el('div', 'month');
  for (const d of days.slice(0, 7)) box.append(el('div', 'dow', L.format(d, { weekday: 'short' })));
  const first = L.monthStart(day), end = L.monthStart(day, 1);
  for (const d of days) {
    const list = L.groups(cal.marks, d);
    const b = el('button', 'cell');
    b.dataset.d = d;
    b.classList.toggle('other', d < first || d >= end);
    b.classList.toggle('past', d < today);
    b.classList.toggle('now', d === today);
    b.tabIndex = focused?.d === d ? 0 : -1;
    b.append(el('span', 'n', L.format(d, { day: 'numeric' })));
    const show = list.length > 3 ? 2 : 3;
    for (const g of list.slice(0, show)) {
      b.append(part('chip', g, g.s === 0 && g.e === L.DAY ? '' : ` ${L.clock(g.s)}\u2013${L.clock(g.e)}`));
    }
    if (list.length > show) {
      const e = el('span', 'more', `+${list.length - show}`);
      e.append(el('span', 'w', ' more'));
      b.append(e);
    }
    b.setAttribute('aria-label', [L.longDate(d) + (d === today ? ', today' : ''),
      ...list.map((g) => `${L.spoken(g)} ${L.times(g.s, g.e)}`)].join('. '));
    box.append(b);
  }
  return box;
}

function hours(days) {
  const scroll = el('div', 'scroll ' + view);
  const box = el('div', 'hours');
  box.style.setProperty('--days', days.length);
  box.append(el('div', 'corner'));
  for (const d of days) {
    const b = el('button', 'dayhead');
    b.dataset.head = d;
    b.disabled = d < today;
    b.classList.toggle('now', d === today);
    b.append(L.format(d, { weekday: 'short' }), el('b', '', L.format(d, { day: 'numeric' })));
    b.setAttribute('aria-label', L.longDate(d) + ', all day');
    box.append(b);
  }
  const gutter = el('div', 'gutter');
  for (let h = 0; h < 24; h++) gutter.append(el('span', '', L.clock(h * 60)));
  box.append(gutter);
  for (const d of days) {
    const col = el('div', 'col');
    col.dataset.col = d;
    col.classList.toggle('past', d < today);
    const pieces = L.segments(cal.marks, d);
    for (let h = 0; h < 24; h++) {
      const b = el('button', 'slot');
      b.dataset.d = d;
      b.dataset.h = h;
      b.disabled = d < today;
      b.tabIndex = focused?.d === d && focused.h === h ? 0 : -1;
      const here = pieces.filter((p) => p.s < h * 60 + 60 && p.e > h * 60);
      b.setAttribute('aria-label', [`${L.longDate(d)}, ${L.times(h * 60, h * 60 + 60)}`,
        ...here.map((p) => p.parts.map(L.spoken).join(', '))].join('. '));
      col.append(b);
    }
    for (const p of pieces) {
      const e = el('div', p.parts.length > 2 ? 'piece three' : 'piece');
      e.style.top = `calc(${p.s / 60} * var(--hour))`;
      e.style.height = `calc(${(p.e - p.s) / 60} * var(--hour))`;
      for (const x of p.parts) e.append(part('lane', x, view === 'day' && x.mine ? (x.count > 1 ? ', including you' : ', you') : ''));
      col.append(e);
    }
    box.append(col);
  }
  scroll.append(box);
  return scroll;
}

const cellAt = (at) => at && $('grid').querySelector(
  view === 'month' ? `.cell[data-d="${at.d}"]` : `.slot[data-d="${at.d}"][data-h="${at.h}"]`);

function drawSelection() {
  const grid = $('grid');
  // The handle under a finger has to stay in the page, or the drag ends.
  grid.querySelectorAll('.held').forEach((e) => { if (!drag) e.remove(); });
  grid.querySelectorAll('.sel:not(.held),.grip').forEach((e) => {
    if (e === drag?.grip) e.style.visibility = 'hidden';
    else if (e.contains(drag?.grip ?? null)) { e.classList.add('held'); e.style.visibility = 'hidden'; }
    else e.remove();
  });
  const inside = (d) => sel && d >= sel.d0 && d <= sel.d1;
  for (const c of grid.querySelectorAll('.cell')) {
    c.classList.toggle('on', !!inside(+c.dataset.d));
    c.setAttribute('aria-pressed', !!inside(+c.dataset.d));
    if (sel && +c.dataset.d === sel.d1) c.append(el('span', 'grip'));
  }
  for (const c of grid.querySelectorAll('.col')) {
    const d = +c.dataset.col;
    if (!inside(d)) continue;
    const e = el('div', 'sel');
    e.style.top = `calc(${sel.from / 60} * var(--hour))`;
    e.style.height = `calc(${(sel.to - sel.from) / 60} * var(--hour))`;
    if (d === sel.d1) e.append(el('span', 'grip'));
    c.append(e);
  }
  drawPicker();
}

function drawPicker() {
  $('picker').hidden = !sel;
  document.body.classList.toggle('picking', !!sel);
  if (!sel) return;
  $('picked').textContent = L.describe(sel);
  const whole = sel.from === 0 && sel.to === L.DAY;
  $('allday').checked = whole;
  for (const t of document.querySelectorAll('.when .time')) t.hidden = whole;
  $('from').value = sel.from;
  $('to').value = sel.to;
  $('see-day').hidden = view === 'day' || sel.d0 !== sel.d1;
  for (const b of document.querySelectorAll('[data-status]')) {
    b.disabled = busy;
    b.hidden = !b.dataset.status && !L.hasMine(cal.marks, sel);
  }
}

function select(next) {
  sel = next;
  if (cal) drawSelection();
  else { $('picker').hidden = true; document.body.classList.remove('picking'); }
}

// ---- Choosing days and times ----

let drag = null;   // { d, from, to } where it began; from null means whole days
let skipClick = false;

function spot(target) {
  const c = target?.closest?.('.cell,.slot,.dayhead');
  if (!c || c.disabled) return null;
  if (c.dataset.head) return { d: +c.dataset.head, whole: true };
  if (+c.dataset.d < today) return { d: +c.dataset.d, past: true };
  return c.dataset.h == null ? { d: +c.dataset.d, whole: true }
    : { d: +c.dataset.d, h: +c.dataset.h, from: +c.dataset.h * 60, to: +c.dataset.h * 60 + 60 };
}
function reach(a, b) {
  const d0 = Math.min(a.d, b.d), d1 = Math.max(a.d, b.d);
  if (a.whole) return { d0, d1, from: a.from ?? 0, to: a.to ?? L.DAY };
  return b.whole ? null
    : { d0, d1, from: Math.min(a.from, b.from), to: Math.max(a.to, b.to) };
}
function choose(s) {
  if (s.past) return toast('That day has passed');
  focused = { d: s.d, h: s.h ?? focused?.h ?? 9 };
  select(reach(s, s));
  if (!drag) reveal();
}
/** Scrolls what was chosen clear of the bar. */
function reveal() {
  if (!sel || (view !== 'month' && sel.to - sel.from === L.DAY)) return;
  const end = cellAt({ d: sel.d1, h: Math.ceil(sel.to / 60) - 1 });
  const under = end?.getBoundingClientRect().bottom + 16 - $('picker').firstElementChild.getBoundingClientRect().top;
  if (under > 0) scrollBy({ top: under, behavior: 'smooth' });
}

$('grid').addEventListener('pointerdown', (e) => {
  if (e.button || busy) return;
  if (e.target.closest('.grip')) {
    // The end being dragged moves; the other corner stays.
    drag = view === 'month' ? { d: sel.d0, whole: true, from: sel.from, to: sel.to }
      : sel.to - sel.from === L.DAY ? { d: sel.d0, whole: true }
        : { d: sel.d0, from: sel.from, to: Math.min(sel.from + 60, sel.to) };
    drag.grip = e.target.closest('.grip');
    $('grid').setPointerCapture(e.pointerId);
    e.preventDefault();
    return;
  }
  if (e.pointerType !== 'mouse') return;   // A finger scrolls; a tap arrives as a click.
  const s = spot(e.target);
  if (!s || s.past) return;
  drag = s;
  choose(s);
});
addEventListener('pointermove', (e) => {
  if (!drag) return;
  const under = document.elementsFromPoint(e.clientX, e.clientY)
    .find((x) => x.matches('#grid .cell,#grid .slot,#grid .dayhead'));
  let s = spot(under);
  if (!s || s.past) return;
  // Dragging from a date at the top, over the hours, still means whole days.
  const next = reach(drag, drag.whole ? { d: s.d } : s);
  if (next && JSON.stringify(next) !== JSON.stringify(sel)) select(next);
});
const drop = () => {
  if (!drag) return;
  drag = null;
  drawSelection();
  reveal();
  // The click that follows would start a new selection.
  skipClick = true;
  setTimeout(() => { skipClick = false; });
};
addEventListener('pointerup', drop);
addEventListener('pointercancel', drop);

$('grid').addEventListener('click', (e) => {
  if (skipClick || busy || e.target.closest('.grip')) return;
  const s = spot(e.target);
  if (s) choose(s);
});

let anchor = null; // where Shift and the arrows began
$('grid').addEventListener('keydown', (e) => {
  const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!by || !focused || !e.target.matches('.cell,.slot')) return;
  e.preventDefault();
  const from = { ...focused };
  const to = view === 'month' ? { d: from.d + by[0] + 7 * by[1], h: from.h }
    : { d: from.d + by[0], h: from.h + by[1] };
  if (to.d < today || to.h < 0 || to.h > 23) return;
  focused = to;
  if (!L.daysIn(view, day).includes(to.d)) { day = to.d; render(); }
  for (const c of $('grid').querySelectorAll('.cell,.slot')) c.tabIndex = -1;
  const cell = cellAt(to);
  cell.tabIndex = 0;
  cell.focus();
  if (!e.shiftKey) { anchor = null; return; }
  anchor ??= spot(cellAt(from)) ?? spot(cell);
  select(reach(anchor, spot(cell)));
});
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sel && !$('ask').open) { select(null); cellAt(focused)?.focus(); }
});

// ---- The bar ----

for (let m = 0; m <= L.DAY; m += 30) {
  if (m < L.DAY) $('from').append(new Option(L.clock(m), m));
  if (m) $('to').append(new Option(L.clock(m), m));
}
$('from').onchange = () => {
  const from = +$('from').value;
  select({ ...sel, from, to: sel.to > from ? sel.to : Math.min(from + 60, L.DAY) });
};
$('to').onchange = () => {
  const to = +$('to').value;
  select({ ...sel, to, from: sel.from < to ? sel.from : Math.max(to - 60, 0) });
};
$('allday').onchange = () => select({ ...sel, ...($('allday').checked ? { from: 0, to: L.DAY } : { from: 540, to: 1020 }) });
$('close').onclick = () => { select(null); cellAt(focused)?.focus(); };
$('see-day').onclick = () => { day = sel.d0; view = 'day'; select(null); render(); };

async function change(name, body, done) {
  if (busy) return;
  busy = true;
  drawPicker();
  const mine = load;
  let ok = false;
  try {
    const state = await call(name, { p_token: token, ...body });
    if (mine !== load) return;
    if (!state) { busy = false; select(null); cal = null; return gone(); }
    take(state);
    sel = null;
    ok = true;
    toast(done);
  } catch (e) {
    if (mine !== load) return;
    toast({
      calendar_full: 'This calendar has as many marks as it can hold',
      bad_range: 'Marks can be up to three years ahead',
    }[e.message] ?? "That wasn't saved. Check your connection and try again.");
  } finally {
    busy = false;
    if (mine === load && cal) render();
    if (ok) cellAt(focused)?.focus({ preventScroll: true });
  }
}
for (const b of document.querySelectorAll('[data-status]')) {
  b.onclick = () => {
    const status = b.dataset.status || null;
    change('mark', { p_ranges: L.ranges(sel), p_status: status },
      status ? 'Marked as ' + status : 'Your marks are cleared');
  };
}

// ---- Everything else ----

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 4000);
}
function ask(title, text, yes) {
  const box = $('ask');
  box.querySelector('h2').textContent = title;
  box.querySelector('p').textContent = text;
  box.querySelector('[value=yes]').textContent = yes;
  box.returnValue = '';
  box.showModal();
  return new Promise((ok) => { box.onclose = () => ok(box.returnValue === 'yes'); });
}
const move = (by) => { select(null); day = L.step(view, day, by); render(); };
$('back').onclick = () => move(-1);
$('next').onclick = () => move(1);
$('today').onclick = () => { select(null); today = day = L.today(cal.zone); render(); };
for (const b of document.querySelectorAll('[data-view]')) {
  b.onclick = () => { if (sel) day = sel.d0; view = b.dataset.view; select(null); render(); };
}
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    toast('Link copied');
  } catch {
    toast('Copy the link from the address bar');
  }
};
$('clear-mine').onclick = async () => {
  if (await ask('Remove all your marks?', "Every mark you made in this calendar from this browser goes. Other people's stay.", 'Remove')) {
    change('clear_mine', {}, 'Your marks are removed');
  }
};
$('delete').onclick = async () => {
  if (!await ask('Delete this calendar?', "It goes for everyone who has the link, with all their marks. This can't be undone.", 'Delete')) return;
  try {
    if (!await call('delete', { p_token: token })) throw new Error();
    load++;
    cal = null;
    select(null);
    history.replaceState(null, '', location.pathname);
    message('The calendar is deleted', 'Its link no longer works.', { another: true });
  } catch {
    toast("That wasn't deleted. Check your connection and try again.");
  }
};
$('retry').onclick = start;
addEventListener('hashchange', start);
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, POLL);
start();
