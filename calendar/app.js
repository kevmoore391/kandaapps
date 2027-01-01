import * as L from './logic.js';

// The trainer project's public key: it only lets a page call the functions in
// supabase/migrations/kanda_0003_shared_calendar.sql.
const API = globalThis.KANDA_API ?? 'https://bxytbaxafbqfkgnmofgi.supabase.co/rest/v1/rpc/';
const API_KEY = 'sb_publishable_Uwtn9uyPntG4FuA16iLX5w_3QmJSk_7';
const POLL = 20000;
const GLYPH = { free: '\u2713', maybe: '?', busy: '\u00d7' };

const PAGE = document.title;
const touch = () => matchMedia('(pointer: coarse)').matches;
const $ = (id) => document.getElementById(id);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (tag === 'button') e.type = 'button';
  return e;
}

// ---- This browser's key in each calendar, which says which marks are its own ----

const KEY = /^[0-9a-f]{48}$/;
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(24)),
  (b) => b.toString(16).padStart(2, '0')).join('');
let key = null;
let remembers = true;
function stored(name) {
  try {
    const kept = localStorage.getItem(name);
    return KEY.test(kept) ? kept : null;
  } catch {
    return null;
  }
}
// Kept under a hash, so the calendars themselves aren't listed in the browser's storage.
async function slotFor(secret) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)));
  return 'shared-calendar-key:' + Array.from(hash.slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
}
async function remember(secret, value) {
  key = value;
  const slot = await slotFor(secret);
  try {
    localStorage.setItem(slot, value);
    remembers = localStorage.getItem(slot) === value;
  } catch {
    remembers = false;
  }
}
const has = (state) => state.maker || state.marks.some((m) => m.mine);

/** Opens a calendar as whoever this browser is there, or as someone new. */
async function enter(secret) {
  const kept = stored(await slotFor(secret));
  // Until January 2027 a browser had one key for every calendar.
  const old = kept ? null : stored('shared-calendar-key');
  let mine = kept ?? old ?? newKey();
  let state = await call('open', { p_token: secret, p_key: mine });
  if (state && old && !has(state)) {
    mine = newKey();
    state = await call('open', { p_token: secret, p_key: mine });
  }
  return { mine, state };
}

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
let cal = null;       // what is shown: { zone, name, revision, maker, marks: [{ s, e, status, mine }] }
let saved = null;     // the same, as the server last sent it
let queue = [];       // changes shown but not saved yet, oldest first: { name, body, show, done, sel }
let view = 'month';
let day = 0;          // the day in view
let today = 0;
let sel = null;       // { d0, d1, from, to }
let focused = null;   // the cell the keyboard is on: { d, h }
let scrollTop = null; // null until a day or week view has opened at the morning
let stale = false;    // something arrived during a drag, so draw again after it
let load = 0;         // goes up when the page moves to another calendar

function take(state) {
  saved = {
    ...state,
    marks: state.marks.map((m) => ({ ...m, s: L.parse(m.s), e: L.parse(m.e) })),
  };
  overlay();
}
const overlay = () => { cal = { ...saved, marks: queue.reduce((marks, job) => job.show(marks), saved.marks) }; };
function leave() {
  cal = saved = token = null;
  queue = [];
  document.title = PAGE;
  delete document.body.dataset.saving;
  select(null);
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
  leave();
  if (!hash) return screen('intro');
  try {
    const link = /^(private\.)?([A-Za-z0-9_-]{24})(?:\.([0-9a-f]{48}))?$/.exec(hash);
    let secret = link?.[2];
    if (hash === 'new') {
      message('Making your calendar', '');
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Dublin';
      const maker = newKey();
      secret = await call('create', { p_zone: zone, p_key: maker });
      await remember(secret, maker);
      if (mine !== load) return;
      // Replaces #new, so going back or reloading doesn't make another.
      history.replaceState(null, '', '#' + secret);
    } else {
      if (!link || !link[1] !== !link[3]) return gone();
      // Off the address bar at once, where it could be copied and sent as the ordinary link.
      if (link[3]) history.replaceState(null, '', '#' + secret);
      message('Opening the calendar', '');
    }
    const { mine: me, state } = await enter(secret);
    if (mine !== load) return;
    if (!state) return gone();
    await remember(secret, me);
    if (mine !== load) return;
    token = secret;
    take(state);
    today = L.today(cal.zone);
    day = L.opening(cal.marks, today);
    screen('calendar');
    render();
    if (link?.[3]) become(link[3]);
  } catch (e) {
    if (mine !== load) return;
    if (e.message === 'too_many_calendars') {
      message('Too many calendars are being made', 'Try again in an hour.', { retry: true });
    } else {
      message("The calendar couldn't be reached", 'Check your connection, then try again.', { retry: true });
    }
  }
}

/** Carries on as the person in a private link, if whoever opened it says that is them. */
async function become(theirs) {
  if (theirs === key) return toast('Your marks are already in this browser');
  const mine = load, secret = token, here = has(cal);
  if (!await ask('Is this your private link?',
    'It lets this browser change the marks made with it. If somebody sent it to you, choose No: you can still see the calendar and add your own marks.'
    + (here ? ' You already have marks here, or made this calendar here. Choosing Yes puts both together, and where they differ, the marks from this browser stay.' : ''),
    "Yes, it's mine", 'No')) return;
  if (mine !== load) return;
  try {
    const state = await call(here ? 'join' : 'open', { p_token: secret, p_key: theirs, ...(here && { p_other: key }) });
    if (mine !== load) return;
    if (!state) { leave(); return gone(); }
    await remember(secret, theirs);
    if (mine !== load) return;
    take(state);
    day = L.opening(cal.marks, today);
    render();
    toast(has(cal) ? 'Your marks are in this browser now' : 'There are no marks with that link yet');
  } catch {
    if (mine === load) toast("That didn't work. Check your connection and open your private link again.");
  }
}

// Picks up what others have marked while the page is open.
async function refresh() {
  if (!cal || queue.length || drag || document.hidden) return;
  const mine = load;
  try {
    const state = await call('open', { p_token: token, p_revision: cal.revision });
    if (mine !== load || queue.length || drag) return;
    if (!state) { leave(); return gone(); }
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
  // A server without names yet sends none, and then there is nothing to offer.
  $('name-row').hidden = !cal.name && !(cal.maker && 'name' in cal);
  $('name').textContent = cal.name ?? '';
  $('name').hidden = !cal.name;
  $('rename').hidden = !cal.maker;
  $('rename').textContent = cal.name ? 'Rename' : 'Name this calendar';
  document.title = cal.name ? `${cal.name} \u2014 Shared calendar` : PAGE;
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', b.dataset.view === view);
  $('back').setAttribute('aria-label', 'Previous ' + view);
  $('next').setAttribute('aria-label', 'Next ' + view);
  // A finger scrolls the page, so it stretches a selection by its corner instead: the bar says so.
  $('hint').textContent = (view === 'month' ? 'Choose a day to mark.' : 'Choose a time, or a date for the whole day.')
    + (touch() ? '' : ' Drag to cover more.');
  let same = true;
  try { same = Intl.DateTimeFormat().resolvedOptions().timeZone === cal.zone; } catch { /* Say the zone anyway. */ }
  const place = cal.zone.split('/').pop().replaceAll('_', ' ');
  $('zone').textContent = `Anyone with the link can see this calendar and add to it. Times are in the ${place} time zone${same ? '' : ', which may not be yours'}.`;
  $('forgetful').hidden = remembers;
  $('yours').hidden = !has(cal);
  $('clear-mine').disabled = !cal.marks.some((m) => m.mine);
  $('clear-mine').hidden = $('clear-mine').disabled;
  $('delete').hidden = !cal.maker;

  const top = L.best(cal.marks, L.clockNow(cal.zone));
  $('best').hidden = !top.length;
  $('best-key').hidden = !top.length;
  $('best-list').replaceChildren(...top.map(bestCard));

  const grid = $('grid');
  const hadFocus = grid.contains(document.activeElement);
  const old = grid.querySelector('.scroll');
  if (old) scrollTop = old.scrollTop;
  const days = L.daysIn(view, day);
  if (!focused || !days.includes(focused.d) || focused.d < today) {
    const d = days.includes(day) && day >= today ? day : days.find((x) => x >= today);
    focused = d == null ? null : { d, h: focused?.h ?? 9 };
  }
  grid.replaceChildren(view === 'month' ? month(days, new Set(top.map((t) => t.d))) : hours(days));
  const scroll = grid.querySelector('.scroll');
  if (scroll) scroll.scrollTop = scrollTop ?? 8 * 44;
  if (hadFocus) cellAt(focused)?.focus({ preventScroll: true });
  drawSelection();
}

const star = () => document.querySelector('#best-key svg').cloneNode(true);
function part(cls, p, extra) {
  const e = el('span', `${cls} ${p.status}${p.mine ? ' mine' : ''}`);
  e.append(el('span', 'g', GLYPH[p.status] + (p.count > 1 ? p.count : '')), el('span', 'w', L.label(p) + (extra ?? '')));
  return e;
}

// A day most people can make. Choosing it opens that day at that time.
function bestCard(t) {
  const b = el('button', 'card');
  const counts = el('span', 'counts');
  for (const p of t.parts) {
    const c = el('span', p.status);
    c.append(el('i', '', GLYPH[p.status]), `${p.count} ${p.status}`);
    counts.append(c);
  }
  const when = L.times(t.s, t.e);
  b.append(el('strong', '', L.longDate(t.d)), el('span', 'at', when[0].toUpperCase() + when.slice(1)), counts);
  b.onclick = () => {
    select(null);
    view = 'day';
    day = t.d;
    focused = { d: t.d, h: Math.floor(t.s / 60) };
    render();
    const box = $('grid').querySelector('.scroll');
    box.scrollTop = t.e - t.s === L.DAY ? 8 * 44 : (t.s / 60 - 1) * 44;
    $('calendar').scrollIntoView();
    cellAt(focused)?.focus({ preventScroll: true });
  };
  return b;
}

function month(days, good) {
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
    if (good.has(d)) { b.classList.add('best'); b.append(star()); }
    const show = list.length > 3 ? 2 : 3;
    for (const g of list.slice(0, show)) {
      b.append(part('chip', g, g.s === 0 && g.e === L.DAY ? '' : ` ${L.clock(g.s)}\u2013${L.clock(g.e)}`));
    }
    if (list.length > show) {
      const e = el('span', 'more', `+${list.length - show}`);
      e.append(el('span', 'w', ' more'));
      b.append(e);
    }
    b.setAttribute('aria-label', [L.longDate(d) + (d === today ? ', today' : '') + (good.has(d) ? ', one of the best days' : ''),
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
  $('stretch').hidden = !touch() || sel.d0 !== sel.d1;
  for (const b of document.querySelectorAll('[data-status]')) {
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
  if (e.button) return;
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
  if (stale) render(); else drawSelection();
  stale = false;
  reveal();
  // The click that follows would start a new selection.
  skipClick = true;
  setTimeout(() => { skipClick = false; });
};
addEventListener('pointerup', drop);
addEventListener('pointercancel', drop);

$('grid').addEventListener('click', (e) => {
  if (skipClick || e.target.closest('.grip')) return;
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

// Shows a change at once and saves it behind, one at a time, so nobody waits for
// the server between one day and the next.
function change(name, body, show, done) {
  queue.push({ name, body, show, done, sel });
  sel = null;
  overlay();
  render();
  cellAt(focused)?.focus({ preventScroll: true });
  if (queue.length === 1) save();
}
async function save() {
  const mine = load;
  document.body.dataset.saving = '';
  while (queue.length) {
    const job = queue[0];
    let state, failed;
    try {
      state = await call(job.name, { p_token: token, ...job.body });
    } catch (e) {
      failed = e;
    }
    if (mine !== load) return;
    if (!failed && !state) { leave(); return gone(); }
    queue.shift();
    if (failed) {
      // Take it off the page again, and choose the same days ready for another try.
      overlay();
      if (!sel && !drag && job.sel) {
        sel = job.sel;
        if (!L.daysIn(view, day).includes(sel.d0)) day = sel.d0;
      }
      toast({
        calendar_full: 'This calendar has as many marks as it can hold',
        bad_range: 'Marks can be up to three years ahead',
      }[failed.message] ?? "That wasn't saved. Check your connection and try again.");
    } else {
      take(state);
      if (!queue.length) toast(job.done);
    }
    if (drag) stale = true; else render();
  }
  delete document.body.dataset.saving;
}
for (const b of document.querySelectorAll('[data-status]')) {
  b.onclick = () => {
    const status = b.dataset.status || null;
    const list = L.ranges(sel);
    change('mark', { p_ranges: list, p_status: status }, (marks) => L.apply(marks, list, status),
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
function ask(title, text, yes, no = 'Cancel') {
  const box = $('ask');
  box.querySelector('h2').textContent = title;
  box.querySelector('p').textContent = text;
  box.querySelector('[value=yes]').textContent = yes;
  box.querySelector('[value=""]').textContent = no;
  box.returnValue = '';
  box.showModal();
  return new Promise((ok) => { box.onclose = () => ok(box.returnValue === 'yes'); });
}
const move = (by) => { select(null); day = L.step(view, day, by); render(); };
$('back').onclick = () => move(-1);
$('next').onclick = () => move(1);
addEventListener('beforeunload', (e) => { if (queue.length) e.preventDefault(); });
$('today').onclick = () => { select(null); today = day = L.today(cal.zone); render(); };
for (const b of document.querySelectorAll('[data-view]')) {
  b.onclick = () => { if (sel) day = sel.d0; view = b.dataset.view; select(null); render(); };
}
// A phone's own share sheet has Copy in it, beside the apps people send links with.
const shares = touch() && !!navigator.share;
if (shares) $('copy').textContent = 'Share link';
$('copy').onclick = () => send(cal.name ?? 'Shared calendar', location.href, 'Link copied', 'Copy the link from the address bar');
async function send(title, url, done, failed) {
  if (shares) {
    // Closing the share sheet isn't a failure.
    try { return await navigator.share({ title, url }); } catch (e) { if (e.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast(done);
  } catch {
    toast(failed);
  }
}
$('private').onclick = async () => {
  const link = `${location.href.split('#')[0]}#private.${token}.${key}`;
  const yes = $('ask').querySelector('[value=yes]');
  // In the tap itself: Safari may refuse to share or copy any later.
  yes.onclick = () => send('My private calendar link', link, 'Private link copied. Keep it to yourself.', "The link couldn't be copied");
  await ask('Your private link', 'Open it on your other phone or computer to change your marks there. Keep it somewhere only you can see, such as your notes, in case this browser forgets. Anyone who has it can change your marks'
    + (cal.maker ? ', and rename or delete this calendar.' : '.'), shares ? 'Share it with yourself' : 'Copy private link');
  yes.onclick = null;
};
$('rename').onclick = () => {
  $('new-name').value = cal.name ?? '';
  $('naming').returnValue = '';
  $('naming').showModal();
  $('new-name').select();
};
$('naming-cancel').onclick = () => $('naming').close('');
$('naming').onclose = async () => {
  const name = $('new-name').value.trim();
  if ($('naming').returnValue !== 'yes' || !cal || name === (cal.name ?? '')) return;
  const mine = load;
  try {
    const state = await call('rename', { p_token: token, p_name: name });
    if (mine !== load) return;
    if (!state) { leave(); return gone(); }
    // A mark saved meanwhile may already have brought something newer.
    if (state.revision > saved.revision) take(state);
    if (drag) stale = true; else render();
    toast(name ? 'Name saved' : 'Name removed');
  } catch {
    if (mine === load) toast("The name wasn't saved. Check your connection and try again.");
  }
};
$('clear-mine').onclick = async () => {
  if (await ask('Remove all your marks?', "Every mark you made in this calendar from this browser goes. Other people's stay.", 'Remove')) {
    change('clear_mine', {}, (marks) => marks.filter((m) => !m.mine), 'Your marks are removed');
  }
};
$('delete').onclick = async () => {
  if (!await ask('Delete this calendar?', "It goes for everyone who has the link, with all their marks. This can't be undone.", 'Delete')) return;
  try {
    if (!await call('delete', { p_token: token })) throw new Error();
    load++;
    leave();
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
