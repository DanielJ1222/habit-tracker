'use strict';

/* =========================================================
   Habits: a small habit tracker that lives on your phone.
   All data is stored in this browser's localStorage only.
   ========================================================= */

const STORE_KEY = 'habits.v1';
const APP_VERSION = '1.0.3';
const FORMED_AT = 14;          // consecutive days that make a habit "formed"
const CATCHUP_DAYS = 7;        // how far back the catch-up screen looks
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // display order: Mon..Sun
const DOW_SHORT = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DOW_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* ---------------- Dates (local, as YYYY-MM-DD keys) ---------------- */

const pad2 = (n) => String(n).padStart(2, '0');
function keyOf(d) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function parseKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
function todayKey() { return keyOf(new Date()); }
function addDays(k, n) { const d = parseKey(k); d.setDate(d.getDate() + n); return keyOf(d); }
function diffDays(a, b) { // b - a, in whole days
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}
function dow(k) { return parseKey(k).getDay(); }
function shortDate(k) { const d = parseKey(k); return `${MONTHS[d.getMonth()]} ${d.getDate()}`; }
function fmtTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  const h12 = ((h + 11) % 12) + 1;
  return `${h12}:${pad2(m)} ${h < 12 ? 'AM' : 'PM'}`;
}
function relDay(k) {
  const t = todayKey();
  if (k === t) return 'Today';
  if (k === addDays(t, -1)) return 'Yesterday';
  return DOW_NAME[dow(k)];
}

/* ---------------- State ---------------- */

function uid() { return Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4); }

function defaultState() {
  return {
    version: 1,
    habits: [],
    log: {},          // { 'YYYY-MM-DD': { habitId: 'yes' | 'no' | 'skip' } }
    ideas: [],        // [{ id, text }]
    goal: null,       // { date, commits: { 'YYYY-MM-DD': true } }
    settings: { theme: 'system', rankN: 3, rankWindow: 30 },
    lastBackup: null,
    firstUse: todayKey(),
  };
}

function normalizeSchedule(s, fallbackFrom) {
  const from = s && s.from ? s.from : fallbackFrom;
  if (s && s.type === 'weekdays' && Array.isArray(s.days) && s.days.length) {
    return { from, type: 'weekdays', days: [...new Set(s.days.map(Number))].filter((d) => d >= 0 && d <= 6).sort() };
  }
  if (s && s.type === 'interval' && Number(s.every) >= 2) {
    return { from, type: 'interval', every: Math.min(365, Math.round(Number(s.every))), anchor: s.anchor || from };
  }
  return { from, type: 'daily' };
}

function normalizeHabit(h, i) {
  const createdAt = h.createdAt || todayKey();
  let schedules = Array.isArray(h.schedules) && h.schedules.length
    ? h.schedules.map((s) => normalizeSchedule(s, createdAt))
    : [normalizeSchedule(h.schedule, createdAt)];
  schedules.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  return {
    id: h.id || uid(),
    name: String(h.name || 'Untitled habit').slice(0, 120),
    note: String(h.note || '').trim().slice(0, 300),
    time: /^\d{2}:\d{2}$/.test(h.time || '') ? h.time : '',
    schedules,
    createdAt,
    inactive: Array.isArray(h.inactive) ? h.inactive.filter((r) => r && r.from) : [],
    order: typeof h.order === 'number' ? h.order : i,
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return defaultState();
    return migrate(JSON.parse(raw));
  } catch (e) {
    console.error('Could not read saved data', e);
    return defaultState();
  }
}

function migrate(s) {
  const d = defaultState();
  const out = Object.assign(d, s);
  out.settings = Object.assign(defaultState().settings, s.settings || {});
  out.habits = (s.habits || []).map(normalizeHabit);
  out.log = s.log && typeof s.log === 'object' ? s.log : {};
  out.ideas = Array.isArray(s.ideas) ? s.ideas : [];
  return out;
}

let state = loadState();

function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch (e) { toast('Could not save. Storage may be full.'); }
}

/* ---------------- Habit logic ---------------- */

function isMastered(h) { return h.inactive.some((r) => !r.to); }
function activeHabits() { return state.habits.filter((h) => !isMastered(h)); }

function isActiveOn(h, k) {
  if (k < h.createdAt) return false;
  return !h.inactive.some((r) => k >= r.from && (!r.to || k <= r.to));
}

function scheduleOn(h, k) {
  let cur = h.schedules[0];
  for (const s of h.schedules) if (s.from <= k) cur = s;
  return cur;
}

function isScheduled(s, k) {
  if (s.type === 'weekdays') return s.days.includes(dow(k));
  if (s.type === 'interval') { const n = diffDays(s.anchor, k); return ((n % s.every) + s.every) % s.every === 0; }
  return true;
}

function describeSchedule(s) {
  if (s.type === 'weekdays') {
    const d = s.days;
    if (d.length === 7) return 'Every day';
    if (d.length === 5 && [1, 2, 3, 4, 5].every((x) => d.includes(x))) return 'Weekdays';
    if (d.length === 2 && d.includes(0) && d.includes(6)) return 'Weekends';
    return WEEK.filter((x) => d.includes(x)).map((x) => DOW_NAME[x].slice(0, 3)).join(', ');
  }
  if (s.type === 'interval') return s.every === 2 ? 'Every other day' : `Every ${s.every} days`;
  return 'Every day';
}

/**
 * Status of a habit on a day:
 *  null      – habit didn't exist / was mastered that day
 *  'off'     – not scheduled that day
 *  'yes' | 'no' | 'skip' – what you logged
 *  'pending' – not logged yet, but still today or yesterday (doesn't count yet)
 *  'none'    – never logged and older than yesterday: counts as a miss
 */
function status(h, k, today = todayKey()) {
  if (!isActiveOn(h, k)) return null;
  if (!isScheduled(scheduleOn(h, k), k)) return 'off';
  const v = state.log[k] && state.log[k][h.id];
  if (v) return v;
  if (k > today) return null;
  return k >= addDays(today, -1) ? 'pending' : 'none';
}

const counts = (s) => s === 'yes' || s === 'no' || s === 'none';

function habitStats(h, from, to) {
  let done = 0, total = 0;
  for (let k = from; k <= to; k = addDays(k, 1)) {
    const s = status(h, k);
    if (counts(s)) { total++; if (s === 'yes') done++; }
  }
  return { done, total, pct: total ? done / total : null };
}

function dayStats(k, habits = state.habits) {
  let done = 0, total = 0;
  for (const h of habits) {
    const s = status(h, k);
    if (counts(s)) { total++; if (s === 'yes') done++; }
  }
  return { done, total, pct: total ? done / total : null };
}

function currentStreak(h) {
  const today = todayKey();
  let n = 0;
  for (let k = today; k >= h.createdAt; k = addDays(k, -1)) {
    const s = status(h, k, today);
    if (s === 'yes') n++;
    else if (s === 'no' || s === 'none') break;
  }
  return n;
}

function bestStreak(h) {
  const today = todayKey();
  let best = 0, run = 0;
  for (let k = h.createdAt; k <= today; k = addDays(k, 1)) {
    const s = status(h, k, today);
    if (s === 'yes') { run++; best = Math.max(best, run); }
    else if (s === 'no' || s === 'none') run = 0;
  }
  return best;
}

function earliestDay() {
  if (!state.habits.length) return todayKey();
  return state.habits.reduce((m, h) => (h.createdAt < m ? h.createdAt : m), todayKey());
}

/** true: every scheduled habit has an answer. false: something is unanswered. 'none': nothing scheduled. */
function dayLogged(k) {
  let any = false;
  for (const h of state.habits) {
    if (!isActiveOn(h, k) || !isScheduled(scheduleOn(h, k), k)) continue;
    any = true;
    if (!(state.log[k] && state.log[k][h.id])) return false;
  }
  return any ? true : 'none';
}

function dayStreak() {
  const today = todayKey(), yest = addDays(today, -1), start = earliestDay();
  let n = 0;
  for (let k = today; k >= start; k = addDays(k, -1)) {
    const r = dayLogged(k);
    if (r === true) n++;
    else if (r === 'none') continue;
    else if (k === today || k === yest) continue; // still time to log these
    else break;
  }
  return n;
}

function catchupDays() {
  const today = todayKey(), start = earliestDay(), out = [];
  for (let i = CATCHUP_DAYS; i >= 1; i--) {
    const k = addDays(today, -i);
    if (k < start) continue;
    if (dayLogged(k) === false) out.push(k);
  }
  return out;
}

function sortHabits(list) {
  return [...list].sort((a, b) => {
    if (a.time && b.time) return a.time < b.time ? -1 : a.time > b.time ? 1 : a.order - b.order;
    if (a.time) return -1;
    if (b.time) return 1;
    return a.order - b.order;
  });
}

function setLog(hid, k, v) {
  if (!state.log[k]) state.log[k] = {};
  if (v) state.log[k][hid] = v; else delete state.log[k][hid];
  if (!Object.keys(state.log[k]).length) delete state.log[k];
  save();
}

/* ---------------- UI state ---------------- */

const ui = { tab: 'today', day: todayKey(), overlay: null };
const $view = document.getElementById('view');
const $overlay = document.getElementById('overlay');
const charts = new Map();

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (p) => (p == null ? '–' : `${Math.round(p * 100)}%`);

const ICON = {
  yes: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  no: '<svg viewBox="0 0 24 24"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
  skip: '<svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg>',
  flame: '<svg class="flame" viewBox="0 0 24 24"><path d="M12.6 2.2c.4 3-1.2 4.7-2.8 6.4C8.2 10.3 6.5 12 6.5 15a5.5 5.5 0 0 0 11 0c0-2.3-1-3.9-2-5.1-.3 1.3-1 2.3-2.1 2.7.6-3.3-.3-7.4-0.8-10.4z"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 9 15"><path d="M1.5 1.5l6 6-6 6"/></svg>',
  plus: '<svg viewBox="0 0 16 16"><path d="M8 2.5v11M2.5 8h11"/></svg>',
  x: '<svg viewBox="0 0 14 14"><path d="M3 3l8 8M11 3l-8 8"/></svg>',
  pencil: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/></svg>',
};

function flame(n) { return ICON.flame.replace('class="flame"', `class="flame${n ? '' : ' dim'}"`); }

/* ---------------- Rendering ---------------- */

function render() {
  hideTip();
  charts.clear();
  document.querySelectorAll('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === ui.tab));
  const fn = { today: viewToday, stats: viewStats, habits: viewHabits, settings: viewSettings }[ui.tab];
  $view.innerHTML = fn();
  mountCharts($view);
}

function habitRow(h, k) {
  const s = status(h, k);
  const streak = currentStreak(h);
  const mark = (v, label) => {
    let cls = `mark m-${v}`;
    if (s === v) cls += ' on';
    if (v === 'no' && s === 'none') cls += ' implicit';
    return `<button class="${cls}" data-act="set" data-h="${h.id}" data-day="${k}" data-v="${v}" aria-label="${label}" aria-pressed="${s === v}">${ICON[v]}</button>`;
  };
  const meta = [];
  if (streak >= FORMED_AT) meta.push(`<span class="badge">Habit formed</span>`);
  meta.push(`<span>${flame(streak)}</span><span>${streak} day${streak === 1 ? '' : 's'}</span>`);
  return `
    <div class="hrow ${s === 'yes' ? 'is-yes' : ''}">
      <button class="h-main" data-act="detail" data-h="${h.id}">
        ${h.time ? `<div class="h-time">${fmtTime(h.time)}</div>` : ''}
        <div class="h-name">${esc(h.name)}</div>
        ${h.note ? `<div class="h-note">${esc(h.note)}</div>` : ''}
        <div class="h-meta">${meta.join('')}</div>
      </button>
      <div class="marks">${mark('yes', 'Done')}${mark('no', 'Missed')}${mark('skip', 'Skip')}</div>
    </div>`;
}

function habitListForDay(k) {
  const due = [], off = [];
  for (const h of sortHabits(state.habits)) {
    const s = status(h, k);
    if (s === null) continue;
    (s === 'off' ? off : due).push(h);
  }
  const timed = due.filter((h) => h.time), anytime = due.filter((h) => !h.time);
  let html = '';
  if (due.some((h) => status(h, k) === 'none')) html += `<p class="note" style="margin:0 6px 10px">Dashed <span style="color:var(--bad)">✕</span> = not logged, counts as missed. Tap to fix.</p>`;
  if (timed.length) html += `<div class="list">${timed.map((h) => habitRow(h, k)).join('')}</div>`;
  if (anytime.length) {
    if (timed.length) html += `<div class="group-label">Anytime</div>`;
    html += `<div class="list">${anytime.map((h) => habitRow(h, k)).join('')}</div>`;
  }
  if (off.length) {
    html += `<details class="offday"><summary>${off.length} not scheduled ${k === todayKey() ? 'today' : 'this day'} ›</summary>
      <div class="list">${off.map((h) => `<div class="offrow"><span>${esc(h.name)}</span><span class="small">${describeSchedule(scheduleOn(h, k))}</span></div>`).join('')}</div></details>`;
  }
  return { html, count: due.length };
}

function viewToday() {
  const today = todayKey();
  if (ui.day > today) ui.day = today;
  const k = ui.day, isToday = k === today;
  const streak = dayStreak();
  const d = parseKey(k);

  if (!state.habits.length) {
    return `
      <header class="top"><div><div class="eyebrow">${DOW_NAME[d.getDay()]}</div><h1>${shortDate(k)}</h1></div></header>
      <div class="card empty">
        <p style="margin:0 0 6px;font-weight:600;color:var(--text)">No habits yet</p>
        <p style="margin:0 0 16px">Add your first habit, or paste a habit list in Settings → Restore.</p>
        <button class="addbtn" data-act="form">${ICON.plus} Add a habit</button>
      </div>`;
  }

  let html = `
    <header class="top">
      <div><div class="eyebrow">${relDay(k)}</div><h1>${shortDate(k)}</h1></div>
      <div class="pill" title="Day streak: days in a row you logged everything">${flame(streak)} ${streak} day streak</div>
    </header>
    <div class="daynav">
      <button class="arrow" data-act="dayPrev" aria-label="Previous day" ${k <= earliestDay() ? 'disabled' : ''}>${ICON.left}</button>
      <div class="center">
        <label class="when">${isToday ? 'Today' : relDay(k) === 'Yesterday' ? 'Yesterday' : shortDate(k)}
          <input type="date" data-change="dayPick" value="${k}" min="${earliestDay()}" max="${today}" aria-label="Pick a day">
        </label>
        ${isToday ? '' : `<button class="linkbtn" data-act="dayToday">Today</button>`}
      </div>
      <button class="arrow" data-act="dayNext" aria-label="Next day" ${isToday ? 'disabled' : ''}>${ICON.right}</button>
    </div>`;

  if (isToday) {
    html += goalCard();
    const missed = catchupDays();
    if (missed.length) {
      html += `<button class="banner" data-act="catchup">
        <div class="b-main"><div class="b-title">${missed.length} day${missed.length > 1 ? 's' : ''} not fully logged</div>
        <div class="b-sub">${missed.length === 1 ? relDay(missed[0]) + ', ' + shortDate(missed[0]) : `${shortDate(missed[0])} – ${shortDate(missed[missed.length - 1])}`}</div></div>
        <span class="b-go">Catch up ›</span></button>`;
    }
    html += backupNudge();
  }

  const ds = dayStats(k);
  const answered = state.habits.filter((h) => { const s = status(h, k); return s && s !== 'off' && s !== 'pending' && s !== 'none'; }).length;
  const list = habitListForDay(k);
  html += `
    <div class="card progress">
      <div class="p-row"><span class="p-big">${ds.done} of ${list.count} done</span><span class="p-pct">${answered}/${list.count} logged</span></div>
      <div class="meter"><i style="width:${list.count ? (ds.done / list.count) * 100 : 0}%"></i></div>
    </div>`;
  html += list.html || `<div class="card empty">Nothing scheduled ${isToday ? 'today' : 'this day'}.</div>`;
  return html;
}

function goalCard() {
  const g = state.goal;
  const today = todayKey();
  if (!g || !g.date) {
    return `<button class="card goal" data-act="goalEdit" style="width:100%;text-align:left">
      <div class="g-main"><div class="g-title" style="color:var(--accent)">Set a goal date</div><div class="g-sub">"I will make it to…"</div></div></button>`;
  }
  const left = diffDays(today, g.date);
  if (left < 0) {
    return `<div class="card goal"><div class="g-main"><div class="g-title">You made it to ${shortDate(g.date)}</div>
      <div class="g-sub">Set your next goal</div></div><button class="commit" data-act="goalEdit">New goal</button></div>`;
  }
  const committed = g.commits && g.commits[today];
  return `<div class="card goal">
    <div class="g-main"><div class="g-title">I will make it to ${shortDate(g.date)}</div>
      <div class="g-sub">${left === 0 ? 'Today is the day' : `${left} day${left === 1 ? '' : 's'} left`}</div></div>
    <button class="commit ${committed ? 'done' : ''}" data-act="commit">${committed ? '✓ Committed' : 'Commit'}</button>
    <button class="g-edit" data-act="goalEdit" aria-label="Edit goal">${ICON.pencil}</button>
  </div>`;
}

function backupNudge() {
  if (!state.habits.length) return '';
  const today = todayKey();
  const since = state.lastBackup ? diffDays(state.lastBackup.slice(0, 10), today) : diffDays(state.firstUse || today, today);
  if (since < 14) return '';
  return `<button class="banner warn" data-act="export">
    <div class="b-main"><div class="b-title">Back up your habits</div>
    <div class="b-sub">${state.lastBackup ? `Last backup ${since} days ago` : 'You haven’t made a backup yet'}</div></div>
    <span class="b-go">Back up ›</span></button>`;
}

/* ---------------- Stats ---------------- */

function windowRange() {
  const today = todayKey();
  const w = state.settings.rankWindow;
  const from = w === 0 ? earliestDay() : addDays(today, -(w - 1));
  return { from: from < earliestDay() ? earliestDay() : from, to: today };
}

function viewStats() {
  if (!state.habits.length) return `<header class="top"><div><h1>Stats</h1></div></header><div class="card empty">Add habits to see your stats.</div>`;
  const { from, to } = windowRange();
  const st = state.settings;
  const habits = activeHabits();
  const rows = habits.map((h) => ({ h, ...habitStats(h, from, to) })).filter((r) => r.total > 0);
  let done = 0, total = 0;
  rows.forEach((r) => { done += r.done; total += r.total; });
  const formed = habits.filter((h) => currentStreak(h) >= FORMED_AT).length;
  const N = st.rankN;
  const best = [...rows].sort((a, b) => b.pct - a.pct || b.total - a.total).slice(0, N);
  const worst = [...rows].sort((a, b) => a.pct - b.pct || b.total - a.total).slice(0, N);
  const winLabel = st.rankWindow === 0 ? 'all time' : `last ${st.rankWindow} days`;

  // Daily completion series: window, ending yesterday (today is still in progress).
  const yest = addDays(to, -1);
  const pts = [];
  for (let k = from; k <= yest; k = addDays(k, 1)) {
    const d = dayStats(k);
    pts.push({ k, v: d.pct, sub: d.total ? `${d.done} of ${d.total}` : 'Nothing logged' });
  }
  const lineId = 'daily';
  charts.set(lineId, { type: 'line', pts });

  // Weekday breakdown
  const wk = weekdayStats(habits, from, to);
  charts.set('weekday', { type: 'bars', pts: wk });
  const scored = wk.filter((p) => p.v != null);
  const weakest = scored.length > 1 ? scored.reduce((a, b) => (b.v < a.v ? b : a)) : null;

  const rankList = (list, label) => list.length
    ? `<div class="list">${list.map((r, i) => `
        <button class="rank" data-act="detail" data-h="${r.h.id}">
          <span class="r-num">${i + 1}</span>
          <div class="r-main"><div class="r-name">${esc(r.h.name)}</div><div class="r-bar"><i style="width:${r.pct * 100}%"></i></div></div>
          <span class="r-pct">${pct(r.pct)}<span class="r-n">${r.done}/${r.total}</span></span>
        </button>`).join('')}</div>`
    : `<div class="card empty small">No ${label} data yet for this period.</div>`;

  return `
    <header class="top"><div><h1>Stats</h1></div></header>
    <div class="controls">
      <div class="seg" role="tablist" aria-label="Time period">
        ${[[7, '7D'], [30, '30D'], [90, '90D'], [0, 'All']].map(([v, l]) => `<button data-act="rankWindow" data-v="${v}" class="${st.rankWindow === v ? 'on' : ''}">${l}</button>`).join('')}
      </div>
      <div class="stepper" aria-label="How many habits in best and worst lists">
        <button data-act="rankN" data-v="-1" aria-label="Fewer" ${N <= 1 ? 'disabled' : ''}>−</button>
        <span>Top ${N}</span>
        <button data-act="rankN" data-v="1" aria-label="More" ${N >= 10 ? 'disabled' : ''}>+</button>
      </div>
    </div>
    <div class="tiles">
      <div class="tile"><div class="t-val">${pct(total ? done / total : null)}</div><div class="t-lbl">Completion, ${winLabel}</div></div>
      <div class="tile"><div class="t-val">${flame(dayStreak())}${dayStreak()}</div><div class="t-lbl">Day streak</div></div>
      <div class="tile"><div class="t-val">${formed}<span class="muted" style="font-size:16px;font-weight:600">/${habits.length}</span></div><div class="t-lbl">Habits formed (${FORMED_AT}+ days)</div></div>
    </div>

    <div class="card chart-card" style="margin-top:10px">
      <div class="c-head"><div class="c-title">Daily completion</div><div class="c-sub">% of logged habits done each day, ${winLabel} (today not included)</div></div>
      <div class="chart" data-chart="${lineId}" style="height:190px"></div>
    </div>

    <div class="section-title">Best ${N} <span class="sub">${winLabel}</span></div>
    ${rankList(best, 'habit')}
    <div class="section-title">Worst ${N} <span class="sub">${winLabel}</span></div>
    ${rankList(worst, 'habit')}

    <div class="card chart-card" style="margin-top:22px">
      <div class="c-head"><div class="c-title">By day of week</div>
      <div class="c-sub">${weakest ? `Weakest: ${DOW_NAME[weakest.d]} (${pct(weakest.v)})` : `Completion by weekday, ${winLabel}`}</div></div>
      <div class="chart" data-chart="weekday" style="height:160px"></div>
    </div>
    <p class="note">Tap a habit to see its trend. Tap or drag on a chart to read exact values.</p>`;
}

function weekdayStats(habits, from, to) {
  const acc = {};
  for (let k = from; k <= to; k = addDays(k, 1)) {
    const d = dow(k);
    acc[d] = acc[d] || { done: 0, total: 0 };
    for (const h of habits) {
      const s = status(h, k);
      if (counts(s)) { acc[d].total++; if (s === 'yes') acc[d].done++; }
    }
  }
  return WEEK.map((d) => {
    const a = acc[d] || { done: 0, total: 0 };
    return { d, label: DOW_NAME[d].slice(0, 3), v: a.total ? a.done / a.total : null, sub: a.total ? `${a.done} of ${a.total}` : 'No data' };
  });
}

/* ---------------- Charts (hand-drawn SVG) ---------------- */

function mountCharts(root) {
  root.querySelectorAll('[data-chart]').forEach((el) => {
    const spec = charts.get(el.dataset.chart);
    if (!spec) return;
    const w = el.clientWidth || 300, h = el.clientHeight || 180;
    if (spec.type === 'line') drawLine(el, spec, w, h);
    else drawBars(el, spec, w, h);
  });
}

function yAxis(w, h, m) {
  let s = '';
  for (const v of [0, 0.5, 1]) {
    const y = m.t + (1 - v) * (h - m.t - m.b);
    s += `<line class="gridline" x1="${m.l}" x2="${w - m.r}" y1="${y}" y2="${y}"/>`;
    s += `<text x="${m.l - 6}" y="${y + 4}" text-anchor="end">${v * 100}%</text>`;
  }
  return s;
}

function drawLine(el, spec, w, h) {
  const pts = spec.pts;
  const valid = pts.filter((p) => p.v != null);
  if (valid.length < 2) { el.innerHTML = `<div class="empty small">Log a couple of days to see a trend here.</div>`; return; }
  const m = { t: 12, r: 34, b: 22, l: 36 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const x = (i) => m.l + (pts.length === 1 ? iw / 2 : (i / (pts.length - 1)) * iw);
  const y = (v) => m.t + (1 - v) * ih;
  // Build path segments, breaking on gaps.
  let d = '', area = '', seg = [];
  const flush = () => {
    if (!seg.length) return;
    d += seg.map((p, j) => `${j ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
    if (seg.length > 1) {
      area += `M${x(seg[0].i).toFixed(1)},${y(0)}` + seg.map((p) => `L${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join('') + `L${x(seg[seg.length - 1].i).toFixed(1)},${y(0)}Z`;
    }
    seg = [];
  };
  pts.forEach((p, i) => { if (p.v == null) flush(); else seg.push({ i, v: p.v }); });
  flush();
  const lastI = pts.map((p) => p.v != null).lastIndexOf(true);
  const ticks = [0, Math.floor((pts.length - 1) / 2), pts.length - 1];
  const xl = ticks.map((i, j) => `<text x="${x(i)}" y="${h - 5}" text-anchor="${j === 0 ? 'start' : j === 2 ? 'end' : 'middle'}">${shortDate(pts[i].k)}</text>`).join('');
  // Lone points (no neighbours) still get a dot so they're visible.
  const lone = pts.map((p, i) => (p.v != null && (pts[i - 1]?.v == null) && (pts[i + 1]?.v == null) && i !== lastI ? `<circle class="dot" cx="${x(i)}" cy="${y(p.v)}" r="3.5"/>` : '')).join('');
  el.innerHTML = `<svg width="${w}" height="${h}" role="img" aria-label="Daily completion line chart">
    ${yAxis(w, h, m)}${xl}
    <path class="wash" d="${area}"/>
    <path class="series" d="${d}"/>
    ${lone}
    <circle class="dot" cx="${x(lastI)}" cy="${y(pts[lastI].v)}" r="4.5"/>
    <text class="endlbl" x="${x(lastI) + 7}" y="${y(pts[lastI].v) + 4}">${pct(pts[lastI].v)}</text>
    <g class="hover" visibility="hidden"><line class="cursor" y1="${m.t}" y2="${m.t + ih}"/><circle class="dot" r="5"/></g>
  </svg>`;
  bindHover(el, pts.length, (i) => x(i), (i) => {
    const p = pts[i];
    const g = el.querySelector('.hover');
    if (i == null) { g.setAttribute('visibility', 'hidden'); return null; }
    g.setAttribute('visibility', 'visible');
    g.querySelector('line').setAttribute('x1', x(i)); g.querySelector('line').setAttribute('x2', x(i));
    const c = g.querySelector('circle');
    if (p.v == null) c.setAttribute('visibility', 'hidden');
    else { c.setAttribute('visibility', 'visible'); c.setAttribute('cx', x(i)); c.setAttribute('cy', y(p.v)); }
    return { html: `${DOW_NAME[dow(p.k)].slice(0, 3)} ${shortDate(p.k)} · <b>${pct(p.v)}</b>${p.sub ? ` <span style="opacity:.75">(${p.sub})</span>` : ''}`, y: p.v == null ? m.t + ih / 2 : y(p.v) };
  });
}

function drawBars(el, spec, w, h) {
  const pts = spec.pts;
  if (!pts.some((p) => p.v != null)) { el.innerHTML = `<div class="empty small">Not enough data yet.</div>`; return; }
  const m = { t: 10, r: 6, b: 22, l: 36 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const band = iw / pts.length, bw = Math.min(24, band * 0.6);
  const cx = (i) => m.l + band * i + band / 2;
  const y = (v) => m.t + (1 - v) * ih;
  const bars = pts.map((p, i) => {
    const lbl = `<text x="${cx(i)}" y="${h - 5}" text-anchor="middle">${p.label}</text>`;
    if (p.v == null || p.v === 0) return lbl;
    const top = y(p.v), x0 = cx(i) - bw / 2, base = y(0), r = Math.min(4, base - top);
    const path = `M${x0},${base}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + bw - r}Q${x0 + bw},${top} ${x0 + bw},${top + r}V${base}Z`;
    return `<path class="bar" data-i="${i}" d="${path}"/>${lbl}`;
  }).join('');
  el.innerHTML = `<svg width="${w}" height="${h}" role="img" aria-label="Completion by day of week">${yAxis(w, h, m)}${bars}</svg>`;
  bindHover(el, pts.length, cx, (i) => {
    el.querySelectorAll('.bar').forEach((b) => b.classList.toggle('dim', i != null && Number(b.dataset.i) !== i));
    if (i == null) return null;
    const p = pts[i];
    return { html: `${DOW_NAME[p.d]} · <b>${pct(p.v)}</b> <span style="opacity:.75">(${p.sub})</span>`, y: p.v == null ? y(0) : y(p.v) };
  });
}

function bindHover(el, n, xOf, show) {
  const svg = el.querySelector('svg');
  const pick = (clientX) => {
    const r = svg.getBoundingClientRect();
    const px = clientX - r.left;
    let best = 0, bd = Infinity;
    for (let i = 0; i < n; i++) { const d = Math.abs(xOf(i) - px); if (d < bd) { bd = d; best = i; } }
    const res = show(best);
    if (res) showTip(res.html, r.left + xOf(best), r.top + res.y);
  };
  const end = () => { show(null); hideTip(); };
  el.addEventListener('pointerdown', (e) => pick(e.clientX));
  el.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons) pick(e.clientX); });
  el.addEventListener('pointerleave', end);
  el.addEventListener('pointercancel', end);
}

const $tip = document.getElementById('tip');
function showTip(html, x, y) {
  $tip.innerHTML = html; $tip.hidden = false;
  const half = $tip.offsetWidth / 2 + 8;
  $tip.style.left = `${Math.max(half, Math.min(window.innerWidth - half, x))}px`;
  $tip.style.top = `${Math.max(48, y)}px`;
}
function hideTip() { $tip.hidden = true; }
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.chart')) { hideTip(); document.querySelectorAll('.bar.dim').forEach((b) => b.classList.remove('dim')); document.querySelectorAll('.chart .hover').forEach((g) => g.setAttribute('visibility', 'hidden')); } }, true);

/* ---------------- Habits tab ---------------- */

function viewHabits() {
  const active = sortHabits(activeHabits());
  const mastered = state.habits.filter(isMastered);
  const row = (h) => `
    <button class="mrow" data-act="form" data-h="${h.id}">
      <div class="m-main"><div class="m-name">${esc(h.name)}</div>
      <div class="m-sub">${describeSchedule(scheduleOn(h, todayKey()))}${h.time ? ' · ' + fmtTime(h.time) : ''}</div>
      ${h.note ? `<div class="h-note">${esc(h.note)}</div>` : ''}</div>
      ${ICON.chev}
    </button>`;
  return `
    <header class="top"><div><h1>Habits</h1></div><button class="addbtn" data-act="form">${ICON.plus} Add</button></header>
    ${active.length ? `<div class="list">${active.map(row).join('')}</div>` : `<div class="card empty">No active habits.</div>`}
    <p class="note">Tap a habit to edit its name, time or schedule. Habits with a time are listed in time order; the rest go under "Anytime".</p>

    <div class="section-title">Mastered <span class="sub">${mastered.length || ''}</span></div>
    ${mastered.length ? `<div class="list">${mastered.map((h) => `
      <div class="mrow">
        <button class="m-main" data-act="detail" data-h="${h.id}" style="text-align:left">
          <div class="m-name">${esc(h.name)}</div>
          <div class="m-sub">Mastered ${shortDate(h.inactive.find((r) => !r.to).from)} · best streak ${bestStreak(h)} days</div>
        </button>
        <button class="chip-btn" data-act="restore" data-h="${h.id}">Bring back</button>
      </div>`).join('')}</div>`
    : `<div class="card pad small muted">When a habit sticks, open it and choose "Move to Mastered". It leaves your daily list and stops counting, but its history is kept.</div>`}

    <div class="section-title">Ideas <span class="sub">habits you might add</span></div>
    <div class="list">
      <form class="idea-add" data-submit="ideaAdd">
        <input type="text" name="idea" placeholder="New idea…" autocomplete="off" enterkeyhint="done">
        <button class="chip-btn" type="submit">Add</button>
      </form>
      ${state.ideas.map((i) => `
        <div class="mrow">
          <div class="m-main"><div class="m-name" style="font-size:15px">${esc(i.text)}</div></div>
          <button class="chip-btn" data-act="ideaPromote" data-id="${i.id}">Make habit</button>
          <button class="x-btn" data-act="ideaDel" data-id="${i.id}" aria-label="Delete idea">${ICON.x}</button>
        </div>`).join('')}
    </div>`;
}

/* ---------------- Settings ---------------- */

function viewSettings() {
  const t = state.settings.theme;
  const g = state.goal;
  const lb = state.lastBackup;
  return `
    <header class="top"><div><h1>Settings</h1></div></header>
    <div class="section-title">Appearance</div>
    <div class="card pad"><div class="seg full">
      ${[['light', 'Light'], ['dark', 'Dark'], ['system', 'Match iPhone']].map(([v, l]) => `<button data-act="theme" data-v="${v}" class="${t === v ? 'on' : ''}">${l}</button>`).join('')}
    </div></div>

    <div class="section-title">Goal</div>
    <div class="list">
      <button class="mrow" data-act="goalEdit">
        <div class="m-main"><div class="m-name">I will make it to…</div>
        <div class="m-sub">${g && g.date ? `${shortDate(g.date)} · ${Math.max(0, diffDays(todayKey(), g.date))} days left` : 'No goal set'}</div></div>
        ${ICON.chev}
      </button>
      ${g ? `<button class="actbtn danger" data-act="goalClear">Remove goal</button>` : ''}
    </div>

    <div class="section-title">Backup</div>
    <div class="list">
      <div class="srow"><div class="s-lbl">Last backup</div><div class="s-sub">${lb ? `${shortDate(lb.slice(0, 10))} (${diffDays(lb.slice(0, 10), todayKey())}d ago)` : 'Never'}</div></div>
      <button class="actbtn" data-act="export">Save backup file…</button>
      <button class="actbtn" data-act="copyBackup">Copy backup as text</button>
      <button class="actbtn" data-act="importOpen">Restore or paste…</button>
    </div>
    <p class="note">Your habits are stored only on this phone, inside this app. Save a backup to Files / iCloud Drive now and then. If you delete the app from your Home Screen, its data goes with it.</p>

    <div class="section-title">Data</div>
    <div class="list"><button class="actbtn danger" data-act="eraseAll">Erase all data</button></div>
    <p class="note">Habits ${APP_VERSION}</p>`;
}

/* ---------------- Overlays ---------------- */

function openOverlay(o) { ui.overlay = o; renderOverlay(); }
function closeOverlay() { ui.overlay = null; $overlay.hidden = true; $overlay.innerHTML = ''; hideTip(); render(); }

function renderOverlay() {
  const o = ui.overlay;
  if (!o) { $overlay.hidden = true; return; }
  const keepScroll = $overlay.querySelector('.sheet')?.scrollTop || 0;
  let html = '';
  if (o.type === 'form') html = sheetForm(o);
  else if (o.type === 'detail') html = sheetDetail(o);
  else if (o.type === 'catchup') html = sheetCatchup(o);
  else if (o.type === 'import') html = sheetImport();
  else if (o.type === 'goal') html = sheetGoal(o);
  const opening = $overlay.hidden;
  $overlay.innerHTML = `<div class="sheet${opening ? ' anim' : ''}" role="dialog" aria-modal="true">${html}</div>`;
  $overlay.hidden = false;
  const sheet = $overlay.querySelector('.sheet');
  if (o.keepScroll) sheet.scrollTop = keepScroll;
  o.keepScroll = false;
  mountCharts($overlay);
  if (o.type === 'form') bindForm();
}

$overlay.addEventListener('click', (e) => {
  if (e.target === $overlay && ui.overlay && (ui.overlay.type === 'detail' || ui.overlay.type === 'catchup')) closeOverlay();
});

/* ---- Habit form ---- */

function sheetForm(o) {
  const h = o.id ? state.habits.find((x) => x.id === o.id) : null;
  const s = h ? scheduleOn(h, todayKey()) : { type: 'daily' };
  const name = h ? h.name : (o.prefill || '');
  const days = s.type === 'weekdays' ? s.days : [1, 2, 3, 4, 5];
  return `
    <div class="sheet-head">
      <button data-act="close">Cancel</button>
      <div class="s-title">${h ? 'Edit habit' : 'New habit'}</div>
      <button class="right" data-act="saveHabit">Save</button>
    </div>
    <form id="hform" autocomplete="off" onsubmit="return false">
      <div class="list">
        <label class="field"><span class="f-lbl">Name</span>
          <input type="text" name="hname" value="${esc(name)}" placeholder="e.g. Read 10 minutes" maxlength="120" enterkeyhint="done"></label>
        <label class="field"><span class="f-lbl">Note (optional)</span>
          <textarea name="hnote" class="note-input" rows="2" maxlength="300" placeholder="e.g. Only if not with people">${esc(h ? h.note : '')}</textarea></label>
      </div>

      <div class="section-title">Time</div>
      <div class="list">
        <div class="field inline"><span>Set a time</span>
          <label class="switch"><input type="checkbox" name="hasTime" ${h && h.time ? 'checked' : ''}><i></i></label></div>
        <div class="field inline" data-show="time" ${h && h.time ? '' : 'hidden'}><span>At</span>
          <input type="time" name="time" value="${h && h.time ? h.time : '08:00'}"></div>
      </div>

      <div class="section-title">Repeat</div>
      <div class="list">
        <div class="field"><div class="seg full" data-seg="type">
          ${[['daily', 'Every day'], ['weekdays', 'Some days'], ['interval', 'Every N days']].map(([v, l]) => `<button type="button" data-v="${v}" class="${s.type === v ? 'on' : ''}">${l}</button>`).join('')}
        </div></div>
        <div class="field" data-show="weekdays" ${s.type === 'weekdays' ? '' : 'hidden'}>
          <div class="days">${WEEK.map((d) => `<button type="button" data-day="${d}" class="${days.includes(d) ? 'on' : ''}" aria-label="${DOW_NAME[d]}">${DOW_SHORT[d]}</button>`).join('')}</div>
        </div>
        <div data-show="interval" ${s.type === 'interval' ? '' : 'hidden'}>
          <div class="field inline"><span>Every</span><span><input type="number" name="every" min="2" max="365" inputmode="numeric" value="${s.type === 'interval' ? s.every : 2}"> days</span></div>
          <div class="field inline"><span>Starting</span><input type="date" name="anchor" value="${s.type === 'interval' ? s.anchor : todayKey()}"></div>
        </div>
      </div>
      <p class="note">On days a habit isn't scheduled, it's left out automatically and doesn't affect your %. Schedule changes apply from today on; your history stays as it was.</p>
    </form>
    ${h ? `<div class="list detail-actions">
      ${isMastered(h) ? `<button class="actbtn" data-act="restore" data-h="${h.id}">Bring back from Mastered</button>` : `<button class="actbtn" data-act="master" data-h="${h.id}">Move to Mastered</button>`}
      <button class="actbtn danger" data-act="deleteHabit" data-h="${h.id}">Delete habit</button></div>` : ''}`;
}

function bindForm() {
  const f = document.getElementById('hform');
  const show = (name, on) => { f.querySelector(`[data-show="${name}"]`).hidden = !on; };
  f.hasTime.addEventListener('change', () => show('time', f.hasTime.checked));
  f.querySelectorAll('[data-seg="type"] button').forEach((b) => b.addEventListener('click', () => {
    f.querySelectorAll('[data-seg="type"] button').forEach((x) => x.classList.toggle('on', x === b));
    show('weekdays', b.dataset.v === 'weekdays');
    show('interval', b.dataset.v === 'interval');
  }));
  f.querySelectorAll('.days button').forEach((b) => b.addEventListener('click', () => b.classList.toggle('on')));
  if (!ui.overlay.id) setTimeout(() => f.hname.focus(), 250);
}

function saveHabit() {
  const f = document.getElementById('hform');
  const name = f.hname.value.trim();
  if (!name) { toast('Give the habit a name'); f.hname.focus(); return; }
  const type = f.querySelector('[data-seg="type"] .on').dataset.v;
  const today = todayKey();
  let sched;
  if (type === 'weekdays') {
    const days = [...f.querySelectorAll('.days button.on')].map((b) => Number(b.dataset.day));
    if (!days.length) { toast('Pick at least one day'); return; }
    sched = normalizeSchedule({ type, days }, today);
  } else if (type === 'interval') {
    const every = Number(f.every.value);
    if (!(every >= 2)) { toast('Use 2 or more days'); return; }
    sched = normalizeSchedule({ type, every, anchor: f.anchor.value || today }, today);
  } else sched = { from: today, type: 'daily' };
  const time = f.hasTime.checked && f.time.value ? f.time.value : '';
  const note = f.hnote.value.trim().slice(0, 300);

  const id = ui.overlay.id;
  if (id) {
    const h = state.habits.find((x) => x.id === id);
    h.name = name; h.time = time; h.note = note;
    const cur = scheduleOn(h, today);
    const same = JSON.stringify({ ...cur, from: 0 }) === JSON.stringify({ ...sched, from: 0 });
    if (!same) {
      const last = h.schedules[h.schedules.length - 1];
      if (last.from >= today || h.createdAt >= today) { h.schedules = h.schedules.filter((s) => s.from < today); }
      h.schedules.push(sched);
      if (h.schedules[0].from > h.createdAt) h.schedules[0].from = h.createdAt;
    }
    toast('Saved');
  } else {
    const order = state.habits.reduce((m, h) => Math.max(m, h.order + 1), 0);
    state.habits.push(normalizeHabit({ name, note, time, schedules: [sched], createdAt: today, order }, order));
    if (ui.overlay.ideaId) state.ideas = state.ideas.filter((i) => i.id !== ui.overlay.ideaId);
    toast('Habit added');
  }
  save();
  closeOverlay();
}

/* ---- Habit detail ---- */

function sheetDetail(o) {
  const h = state.habits.find((x) => x.id === o.id);
  if (!h) return '';
  const today = todayKey();
  const { from, to } = windowRange();
  const hs = habitStats(h, from < h.createdAt ? h.createdAt : from, to);
  const cur = currentStreak(h), best = bestStreak(h);
  const st = state.settings;
  const winLabel = st.rankWindow === 0 ? 'all time' : `last ${st.rankWindow} days`;

  // Trend: rolling 7-day completion, over the stats window (ending yesterday).
  const pts = [];
  const start = from < h.createdAt ? h.createdAt : from;
  for (let k = start; k <= addDays(to, -1); k = addDays(k, 1)) {
    const r = habitStats(h, addDays(k, -6) < h.createdAt ? h.createdAt : addDays(k, -6), k);
    pts.push({ k, v: r.pct, sub: r.total ? `${r.done} of ${r.total} in the 7 days to here` : 'No data' });
  }
  charts.set('htrend', { type: 'line', pts });
  charts.set('hweek', { type: 'bars', pts: weekdayStats([h], start, to) });

  // Last 28 days strip
  const strip = [];
  for (let i = 27; i >= 0; i--) {
    const k = addDays(today, -i);
    const s = status(h, k);
    const cls = s === 'yes' ? 'yes' : s === 'no' || s === 'none' ? 'no' : s === 'skip' || s === 'off' ? 'skip' : s === 'pending' ? 'pending' : '';
    strip.push(`<i class="${cls}" title="${shortDate(k)}"></i>`);
  }

  return `
    <div class="sheet-head">
      <button data-act="close">Close</button>
      <div class="s-title">${esc(h.name)}</div>
      <button class="right" data-act="form" data-h="${h.id}">Edit</button>
    </div>
    ${h.note ? `<div class="card pad detail-note">${esc(h.note)}</div>` : ''}
    <p class="muted small" style="margin:0 4px 12px">${describeSchedule(scheduleOn(h, today))}${h.time ? ' · ' + fmtTime(h.time) : ''}${isMastered(h) ? ' · Mastered' : ''}
      ${cur >= FORMED_AT ? ' <span class="badge">Habit formed</span>' : ` · ${FORMED_AT - cur} more day${FORMED_AT - cur === 1 ? '' : 's'} to form`}</p>
    <div class="tiles">
      <div class="tile"><div class="t-val">${flame(cur)}${cur}</div><div class="t-lbl">Current streak</div></div>
      <div class="tile"><div class="t-val">${best}</div><div class="t-lbl">Best streak</div></div>
      <div class="tile"><div class="t-val">${pct(hs.pct)}</div><div class="t-lbl">${winLabel} (${hs.done}/${hs.total})</div></div>
    </div>
    <div class="card chart-card" style="margin-top:10px">
      <div class="c-head"><div class="c-title">Trend</div><div class="c-sub">Rolling 7-day completion, ${winLabel}</div></div>
      <div class="chart" data-chart="htrend" style="height:170px"></div>
    </div>
    <div class="card pad" style="margin-top:10px">
      <div class="c-title" style="font-weight:600;font-size:15px;margin-bottom:10px">Last 4 weeks</div>
      <div class="strip">${strip.join('')}</div>
      <div class="legend"><span><i style="background:var(--good)"></i>Done</span><span><i style="background:var(--bad)"></i>Missed</span><span><i style="background:var(--skip);opacity:.45"></i>Skipped / off</span><span><i style="box-shadow:inset 0 0 0 1px var(--line)"></i>Not yet</span></div>
    </div>
    <div class="card chart-card" style="margin-top:10px">
      <div class="c-head"><div class="c-title">By day of week</div><div class="c-sub">${winLabel}</div></div>
      <div class="chart" data-chart="hweek" style="height:150px"></div>
    </div>
    <div class="list detail-actions">
      ${isMastered(h) ? `<button class="actbtn" data-act="restore" data-h="${h.id}">Bring back from Mastered</button>` : `<button class="actbtn" data-act="master" data-h="${h.id}">Move to Mastered</button>`}
      <button class="actbtn danger" data-act="deleteHabit" data-h="${h.id}">Delete habit</button>
    </div>`;
}

/* ---- Catch-up ---- */

function sheetCatchup(o) {
  const k = o.days[o.i];
  const last = o.i === o.days.length - 1;
  const list = habitListForDay(k);
  return `
    <div class="sheet-head">
      <button data-act="close">Close</button>
      <div class="s-title">Catch up</div>
      <span style="min-width:64px"></span>
    </div>
    <div class="dots">${o.days.map((_, i) => `<i class="${i === o.i ? 'on' : ''}"></i>`).join('')}</div>
    <div class="top" style="margin-top:0"><div><div class="eyebrow">${relDay(k)}</div><h1>${shortDate(k)}</h1></div>
      <button class="chip-btn" data-act="skipDay" data-day="${k}">Skip whole day</button></div>
    ${list.html}
    <div class="catch-nav">
      <button data-act="catchPrev" ${o.i === 0 ? 'disabled' : ''}>‹ Back</button>
      <button class="primary" data-act="${last ? 'close' : 'catchNext'}">${last ? 'Done' : 'Next day ›'}</button>
    </div>`;
}

/* ---- Goal ---- */

function sheetGoal(o) {
  const today = todayKey();
  const left = diffDays(today, o.date);
  const d = parseKey(o.date);
  return `
    <div class="sheet-head"><button data-act="close">Cancel</button><div class="s-title">Goal</div><button class="right" data-act="goalSave">Save</button></div>
    <div class="card goal-pick">
      <div class="eyebrow">I will make it to</div>
      <div class="gp-row">
        <button class="gp-btn" data-act="goalStep" data-v="-1" aria-label="One day earlier" ${left <= 1 ? 'disabled' : ''}>−</button>
        <div class="gp-date"><div class="gp-main">${DOW_NAME[d.getDay()].slice(0, 3)}, ${shortDate(o.date)}</div>
          <div class="gp-sub">${left} day${left === 1 ? '' : 's'} from today</div></div>
        <button class="gp-btn" data-act="goalStep" data-v="1" aria-label="One day later">+</button>
      </div>
      <div class="gp-chips">${[[7, '1 week'], [14, '2 weeks'], [30, '30 days'], [60, '60 days']].map(([n, l]) => `<button class="chip-btn${left === n ? ' on' : ''}" data-act="goalPreset" data-v="${n}">${l}</button>`).join('')}</div>
    </div>
    <p class="note">Each morning, tap "Commit" on the Today screen to recommit to your goal.</p>
    ${state.goal ? `<div class="list" style="margin-top:14px"><button class="actbtn danger" data-act="goalClear">Remove goal</button></div>` : ''}`;
}

/* ---- Import ---- */

function sheetImport() {
  return `
    <div class="sheet-head"><button data-act="close">Cancel</button><div class="s-title">Restore</div><button class="right" data-act="importPaste">Import</button></div>
    <div class="list">
      <label class="field"><span class="f-lbl">Paste a backup or a habit list</span>
        <textarea id="importText" placeholder='{"app":"habit-tracker", …}' autocapitalize="off" autocorrect="off" spellcheck="false"></textarea></label>
    </div>
    <p class="note">A full backup replaces everything in the app. A habit list only adds those habits.</p>
    <div class="list" style="margin-top:14px">
      <label class="actbtn" style="cursor:pointer">Choose backup file…<input type="file" accept="application/json,.json,text/plain" data-change="importFile" hidden></label>
    </div>`;
}

function importText(text) {
  let obj;
  try { obj = JSON.parse(text.trim()); } catch (e) { toast('That doesn’t look like a backup or habit list'); return false; }
  if (obj && obj.data && Array.isArray(obj.data.habits)) {
    if (!confirm('Replace everything in the app with this backup?')) return false;
    const keepTheme = state.settings.theme;
    state = migrate(obj.data);
    if (!obj.data.settings) state.settings.theme = keepTheme;
    save(); applyTheme();
    toast(`Restored ${state.habits.length} habits`);
    return true;
  }
  const list = Array.isArray(obj) ? obj : obj && Array.isArray(obj.habits) ? obj.habits : null;
  if (!list || !list.length) { toast('No habits found in that text'); return false; }
  const today = todayKey();
  let order = state.habits.reduce((m, h) => Math.max(m, h.order + 1), 0);
  let added = 0;
  for (const raw of list) {
    const item = typeof raw === 'string' ? { name: raw } : raw;
    if (!item || !item.name) continue;
    if (state.habits.some((h) => h.name.toLowerCase() === String(item.name).toLowerCase())) continue;
    state.habits.push(normalizeHabit({ name: item.name, note: item.note, time: item.time, schedule: item.schedule, createdAt: today, order }, order));
    order++; added++;
  }
  save();
  toast(added ? `Added ${added} habit${added === 1 ? '' : 's'}` : 'Those habits are already here');
  return true;
}

/* ---------------- Backup ---------------- */

function backupJSON() { return JSON.stringify({ app: 'habit-tracker', version: 1, exportedAt: new Date().toISOString(), data: state }); }
function markBackup() { state.lastBackup = new Date().toISOString(); save(); render(); }

async function exportBackup() {
  const name = `habits-backup-${todayKey()}.json`;
  const file = new File([backupJSON()], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Habits backup' }); markBackup(); toast('Backup saved'); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  markBackup(); toast('Backup downloaded');
}

async function copyBackup() {
  try { await navigator.clipboard.writeText(backupJSON()); markBackup(); toast('Backup copied. Paste it somewhere safe, like Notes'); }
  catch (e) { toast('Couldn’t copy on this device'); }
}

/* ---------------- Theme ---------------- */

const mq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  let t = state.settings.theme;
  if (t === 'system') t = mq.matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]').setAttribute('content', t === 'dark' ? '#000000' : '#f2f2f7');
}
mq.addEventListener('change', () => { applyTheme(); render(); });

/* ---------------- Toast ---------------- */

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

/* ---------------- Actions ---------------- */

function refresh() { if (ui.overlay) { ui.overlay.keepScroll = true; renderOverlay(); } render(); }

const actions = {
  tab(el) { ui.tab = el.dataset.tab; if (ui.tab === 'today') ui.day = todayKey(); render(); window.scrollTo(0, 0); },
  set(el) {
    const { h, day, v } = el.dataset;
    const cur = state.log[day] && state.log[day][h];
    setLog(h, day, cur === v ? null : v);
    refresh();
  },
  dayPrev() { ui.day = addDays(ui.day, -1); render(); },
  dayNext() { ui.day = addDays(ui.day, 1); render(); },
  dayToday() { ui.day = todayKey(); render(); },
  detail(el) { openOverlay({ type: 'detail', id: el.dataset.h }); },
  form(el) { openOverlay({ type: 'form', id: el.dataset.h || null }); },
  close() { closeOverlay(); },
  saveHabit() { saveHabit(); },
  master(el) {
    const h = state.habits.find((x) => x.id === el.dataset.h);
    if (!confirm(`Move "${h.name}" to Mastered? It leaves your daily list and stops counting. Its history is kept, and you can bring it back anytime.`)) return;
    h.inactive.push({ from: todayKey(), to: null });
    save(); toast('Moved to Mastered'); closeOverlay();
  },
  restore(el) {
    const h = state.habits.find((x) => x.id === el.dataset.h);
    const r = h.inactive.find((x) => !x.to);
    if (r) {
      if (r.from >= todayKey()) h.inactive = h.inactive.filter((x) => x !== r);
      else r.to = addDays(todayKey(), -1);
    }
    save(); toast('Back on your daily list'); closeOverlay();
  },
  deleteHabit(el) {
    const h = state.habits.find((x) => x.id === el.dataset.h);
    if (!confirm(`Delete "${h.name}" and all of its history? This can't be undone.\n\nTip: "Move to Mastered" keeps the history.`)) return;
    state.habits = state.habits.filter((x) => x.id !== h.id);
    for (const k of Object.keys(state.log)) { delete state.log[k][h.id]; if (!Object.keys(state.log[k]).length) delete state.log[k]; }
    save(); toast('Habit deleted'); closeOverlay();
  },
  commit() {
    const g = state.goal; const k = todayKey();
    g.commits = g.commits || {};
    if (g.commits[k]) delete g.commits[k]; else g.commits[k] = true;
    save(); render();
  },
  goalEdit() {
    const g = state.goal, t = todayKey();
    openOverlay({ type: 'goal', date: g && g.date && g.date > t ? g.date : addDays(t, 14) });
  },
  goalStep(el) {
    const o = ui.overlay, min = addDays(todayKey(), 1);
    o.date = addDays(o.date, Number(el.dataset.v));
    if (o.date < min) o.date = min;
    renderOverlay();
  },
  goalPreset(el) { ui.overlay.date = addDays(todayKey(), Number(el.dataset.v)); renderOverlay(); },
  goalSave() {
    const v = ui.overlay.date;
    state.goal = { date: v, commits: (state.goal && state.goal.commits) || {} };
    save(); toast(`Goal set: ${shortDate(v)}`); closeOverlay();
  },
  goalClear() { if (!confirm('Remove your goal?')) return; state.goal = null; save(); if (ui.overlay) closeOverlay(); else render(); },
  catchup() { const days = catchupDays(); if (days.length) openOverlay({ type: 'catchup', days, i: 0 }); },
  catchNext() { ui.overlay.i++; renderOverlay(); $overlay.querySelector('.sheet').scrollTop = 0; },
  catchPrev() { ui.overlay.i--; renderOverlay(); $overlay.querySelector('.sheet').scrollTop = 0; },
  skipDay(el) {
    const k = el.dataset.day;
    for (const h of state.habits) { const s = status(h, k); if (s === 'pending' || s === 'none') setLog(h.id, k, 'skip'); }
    refresh();
  },
  rankWindow(el) { state.settings.rankWindow = Number(el.dataset.v); save(); render(); },
  rankN(el) { state.settings.rankN = Math.max(1, Math.min(10, state.settings.rankN + Number(el.dataset.v))); save(); render(); },
  ideaDel(el) { state.ideas = state.ideas.filter((i) => i.id !== el.dataset.id); save(); render(); },
  ideaPromote(el) { const i = state.ideas.find((x) => x.id === el.dataset.id); openOverlay({ type: 'form', id: null, prefill: i.text, ideaId: i.id }); },
  theme(el) { state.settings.theme = el.dataset.v; save(); applyTheme(); render(); },
  export() { exportBackup(); },
  copyBackup() { copyBackup(); },
  importOpen() { openOverlay({ type: 'import' }); },
  importPaste() { const t = document.getElementById('importText').value; if (t.trim() && importText(t)) closeOverlay(); },
  eraseAll() {
    if (!confirm('Erase all habits and history from this phone?')) return;
    if (!confirm('Are you sure? Make a backup first if you might want it back.')) return;
    const theme = state.settings.theme;
    state = defaultState(); state.settings.theme = theme; save(); toast('All data erased'); render();
  },
};

const changes = {
  dayPick(el) { if (el.value) { ui.day = el.value > todayKey() ? todayKey() : el.value < earliestDay() ? earliestDay() : el.value; render(); } },
  importFile(el) {
    const f = el.files && el.files[0];
    if (!f) return;
    f.text().then((t) => { if (importText(t)) closeOverlay(); });
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.act];
  if (fn) { e.preventDefault(); fn(el, e); }
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (el && changes[el.dataset.change]) changes[el.dataset.change](el);
});
document.addEventListener('submit', (e) => {
  const f = e.target.closest('[data-submit="ideaAdd"]');
  if (!f) return;
  e.preventDefault();
  const text = f.idea.value.trim();
  if (!text) return;
  state.ideas.push({ id: uid(), text: text.slice(0, 200) });
  save(); render();
});

/* ---------------- Boot ---------------- */

let lastDay = todayKey();
function onWake() {
  // Opened again on a new day: jump to today.
  const t = todayKey();
  if (t !== lastDay) { lastDay = t; ui.day = t; }
  if (!ui.overlay) render();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) onWake(); });
let resizeTimer;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { render(); if (ui.overlay) { ui.overlay.keepScroll = true; renderOverlay(); } }, 150); });

applyTheme();
render();

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  // When a new version takes over, reload once so it shows immediately.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded || ui.overlay) return;
    reloaded = true; location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch((e) => console.warn('SW registration failed', e));
}
