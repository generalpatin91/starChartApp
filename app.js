'use strict';
/* Behavior Tally - logic + UI. All data stays on this device (localStorage). */

// ---------------------------------------------------------------- rules (match the Excel tracker)
const FREE = 2;      // demerits per day before a star penalty starts
const PENALTY = 1;   // stars lost per extra demerit
const STORAGE_KEY = 'behaviorTally.v1';
const DEFAULT_NAMES = ['Child 1', 'Child 2', 'Child 3', 'Child 4', 'Child 5', 'Child 6'];
const COLORS = ['#3A7BD5', '#2E8B57', '#8B5A2B', '#7B2D8B', '#C0392B', '#D68910'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TYPE_LABEL = { s: 'Star', y: 'Yellow', r: 'Red', b: 'Stars spent', w: 'Chores & schoolwork star' };
const KINDS = ['s', 'y', 'r', 'b', 'w'];
const DEFAULT_PW = 3;       // Perfect Week bonus (stars) - editable in settings
const DEFAULT_RATE = 0.5;   // dollars per star - editable in settings
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ---------------------------------------------------------------- pure helpers (also used by tests)
const pad = n => String(n).padStart(2, '0');
function dayKey(ms) {
  const d = new Date(ms);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
function parseKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
function addDays(k, n) { const d = parseKey(k); d.setDate(d.getDate() + n); return dayKey(d.getTime()); }
function mondayOf(k) { const d = parseKey(k); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dayKey(d.getTime()); }
function prettyDay(k) { const d = parseKey(k); return DOW[d.getDay()] + ' ' + MONTHS[d.getMonth()] + ' ' + d.getDate(); }
function shortDate(k) { const d = parseKey(k); return MONTHS[d.getMonth()] + ' ' + d.getDate(); }
function timeLabel(ms) {
  const d = new Date(ms); let h = d.getHours(); const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12; return h + ':' + pad(d.getMinutes()) + ' ' + ap;
}

const zero = () => ({ s: 0, y: 0, r: 0, b: 0, w: 0 });
function buildIndex(log) {
  const idx = {};
  for (const e of log) {
    const k = dayKey(e.t);
    if (!idx[e.c]) idx[e.c] = {};
    if (!idx[e.c][k]) idx[e.c][k] = zero();
    idx[e.c][k][e.k]++;
  }
  return idx;
}
const getDay = (idx, c, k) => (idx[c] && idx[c][k]) || zero();
const gross = c => c.y + 2 * c.r;                          // Yellow + 2 x Red
const net = c => Math.max(0, gross(c) - c.b);               // after star buyback
const penalty = c => Math.max(0, net(c) - FREE) * PENALTY;  // stars lost for extra demerits

// Clean-day star: worked out, not stored. A day earns it when it is over (before today), on or after the
// cycle start, and had no yellows or reds. Add a forgotten yellow to a past day and the star disappears.
function startKey(state) {
  if (state.start) return state.start;
  if (!state.log.length) return null;
  return dayKey(Math.min(...state.log.map(e => e.t)));
}
function cleanStar(idx, child, key, start, today) {
  return key < today && (!start || key >= start) && gross(getDay(idx, child, key)) === 0;
}
// Stars a child earned that day: taps + chores/schoolwork star + clean-day star (before penalties/buyback)
const starsEarned = (x, clean) => x.s + x.w + (clean ? 1 : 0);

// ---- monthly totals ---------------------------------------------------------------------------------
const pwOf = s => (Number.isFinite(s.pw) && s.pw >= 0) ? s.pw : DEFAULT_PW;
const rateOf = s => (Number.isFinite(s.rate) && s.rate >= 0) ? s.rate : DEFAULT_RATE;
function monthDays(ym) {
  const [y, m] = ym.split('-').map(Number), n = new Date(y, m, 0).getDate(), out = [];
  for (let i = 1; i <= n; i++) out.push(ym + '-' + pad(i));
  return out;
}
function addMonths(ym, n) {
  const [y, m] = ym.split('-').map(Number), d = new Date(y, m - 1 + n, 1);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1);
}
// Net stars per child for a calendar month ('YYYY-MM'):
//   earned (taps + chores + clean-day) + perfect-week bonus - penalties - stars spent on buyback.
// A Perfect Week is Mon-Sun, finished (its Sunday is before today), entirely on/after the start date, with
// no yellows or reds on any day. It counts in the month its Sunday falls in.
function monthSummary(state, ym, today) {
  today = today || dayKey(Date.now());
  const idx = buildIndex(state.log), start = startKey(state), pw = pwOf(state), rate = rateOf(state);
  const days = monthDays(ym);
  return state.names.map((name, c) => {
    const t = { name, taps: 0, chores: 0, clean: 0, penalty: 0, spent: 0, perfect: 0 };
    for (const d of days) {
      const x = getDay(idx, c, d);
      t.taps += x.s; t.chores += x.w; t.penalty += penalty(x); t.spent += x.b;
      if (cleanStar(idx, c, d, start, today)) t.clean++;
      if (parseKey(d).getDay() === 0 && start && d < today) {
        let ok = true;
        for (let i = 0; i < 7 && ok; i++) {
          const wd = addDays(d, -i);
          if (wd < start || gross(getDay(idx, c, wd)) > 0) ok = false;
        }
        if (ok) t.perfect++;
      }
    }
    t.earned = t.taps + t.chores + t.clean;
    t.bonus = t.perfect * pw;
    t.net = t.earned + t.bonus - t.penalty - t.spent;
    t.cash = Math.max(0, t.net) * rate;        // a month never pays out below $0
    return t;
  });
}
function monthCsv(state, ym, today) {
  const rows = [['Month', 'Child', 'Tapped stars', 'Chores stars', 'Clean-day stars', 'Earned', 'Perfect weeks',
    'Perfect-week bonus', 'Penalty', 'Stars spent', 'Net stars', 'Payout ($)']];
  monthSummary(state, ym, today).forEach(t => rows.push([ym, t.name, t.taps, t.chores, t.clean, t.earned, t.perfect,
    t.bonus, -t.penalty, -t.spent, t.net, t.cash.toFixed(2)]));
  return toCsv(rows);
}

// Tablet fun-apps: lost after 2+ net demerits two days in a row, until the next clean day.
function tabletLost(idx, child, key) {
  const days = Object.keys(idx[child] || {}).sort();
  if (!days.length || key < days[0]) return false;
  let lost = false, prevNet = 0, d = days[0];
  while (d <= key) {
    const c = getDay(idx, child, d), n = net(c);
    if (n >= 2 && prevNet >= 2) lost = true;
    else if (gross(c) === 0) lost = false;
    prevNet = n; d = addDays(d, 1);
  }
  return lost;
}

// What the rules say about this child on this day. Returns [[level, text], ...]
function hintsFor(idx, child, key) {
  const c = getDay(idx, child, key), n = net(c), out = [];
  let lock = false, noLottery = false;
  for (let d = mondayOf(key); d <= key; d = addDays(d, 1)) {
    const g = gross(getDay(idx, child, d));
    if (g >= 4) lock = true;
    if (g >= 5) noLottery = true;
  }
  if (lock) out.push(['bad', 'No reading rest of week']);
  else if (n >= 2) out.push(['warn', 'No reading tonight']);
  if (noLottery) out.push(['bad', 'No movie lottery']);
  if (tabletLost(idx, child, key)) out.push(['warn', 'No tablet fun-apps']);
  const p = penalty(c);
  if (p > 0) out.push(['bad', '−' + p + ' ★ penalty']);
  return out;
}

function csvEscape(v) { v = String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function toCsv(rows) { return rows.map(r => r.map(csvEscape).join(',')).join('\r\n') + '\r\n'; }

// First 8 columns are unchanged for the Excel tracker (Stars = taps + chores star). The clean-day star is
// listed separately in the last column because the Excel tracker adds that one itself on "Done" days.
function dailyCsv(state, fromKey, toKey, today) {
  today = today || dayKey(Date.now());
  const idx = buildIndex(state.log), start = startKey(state);
  const rows = [['Date', 'Day', 'Child', 'Stars', 'Yellow', 'Red', 'Stars spent', 'Net demerits',
    'Chores star (already in Stars)', 'Clean-day star (NOT in Stars)']];
  for (let d = fromKey; d <= toKey; d = addDays(d, 1)) {
    for (let c = 0; c < state.names.length; c++) {
      const x = getDay(idx, c, d);
      rows.push([d, DOW[parseKey(d).getDay()], state.names[c], x.s + x.w, x.y, x.r, x.b, net(x),
        x.w, cleanStar(idx, c, d, start, today) ? 1 : 0]);
    }
  }
  return toCsv(rows);
}
function logCsv(state) {
  const rows = [['Date', 'Time', 'Child', 'Entry']];
  [...state.log].sort((a, b) => a.t - b.t).forEach(e => {
    rows.push([dayKey(e.t), timeLabel(e.t), state.names[e.c], TYPE_LABEL[e.k]]);
  });
  return toCsv(rows);
}

function validState(s) {
  return s && Array.isArray(s.names) && s.names.length === 6 && Array.isArray(s.log) &&
    s.log.every(e => e && Number.isFinite(e.t) && e.c >= 0 && e.c < 6 && KINDS.includes(e.k)) &&
    (s.start === undefined || s.start === null || /^\d{4}-\d{2}-\d{2}$/.test(s.start)) &&
    [s.pw, s.rate].every(v => v === undefined || v === null || (Number.isFinite(v) && v >= 0));
}

if (typeof module !== 'undefined') {
  module.exports = { dayKey, addDays, mondayOf, buildIndex, getDay, gross, net, penalty, tabletLost,
    hintsFor, dailyCsv, logCsv, validState, startKey, cleanStar, starsEarned, monthSummary, monthCsv,
    addMonths, pwOf, rateOf, FREE, PENALTY };
}

// ================================================================ UI (browser only)
if (typeof document !== 'undefined') {
  const $ = id => document.getElementById(id);
  const todayKey = () => dayKey(Date.now());

  let state = load();
  let viewKey = todayKey();
  let weekKey = mondayOf(viewKey);
  let monthKey = viewKey.slice(0, 7);
  let sheetChild = null;
  let tab = 'today';
  let installEvt = null;

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (validState(s)) return s;
    } catch (e) { /* fall through */ }
    return { names: DEFAULT_NAMES.slice(), named: false, log: [] };
  }
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch (e) { toast('Could not save - storage is full or blocked'); }
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function buzz(ms) { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) { /* ignore */ } }

  let toastTimer;
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1600);
  }

  // ---------------------------------------------------------------- logging
  function addEntry(child, kind) {
    let t = Date.now();
    if (viewKey !== todayKey()) {                       // back-filling a past day: use that day, current clock time
      const d = parseKey(viewKey), n = new Date();
      d.setHours(n.getHours(), n.getMinutes(), n.getSeconds(), 0); t = d.getTime();
    }
    state.log.push({ id: t + '-' + Math.random().toString(36).slice(2, 7), t, c: child, k: kind });
    save(); buzz(kind === 'r' ? 40 : 20);
    renderAll();
  }
  function dayEntries(child) {
    return state.log.filter(e => e.c === child && dayKey(e.t) === viewKey).sort((a, b) => a.t - b.t);
  }
  function removeEntry(id) {
    state.log = state.log.filter(e => e.id !== id); save(); renderAll();
  }
  function undoLast(child) {
    const es = dayEntries(child);
    if (!es.length) { toast('Nothing to undo'); return; }
    removeEntry(es[es.length - 1].id); toast('Undid last entry');
  }

  // ---------------------------------------------------------------- rendering
  function renderDateBar() {
    const isToday = viewKey === todayKey();
    $('dateLabel').textContent = (isToday ? 'Today · ' : '') + prettyDay(viewKey);
    $('nextDay').disabled = viewKey >= todayKey();
    $('banner').hidden = isToday;
    $('banner').innerHTML = isToday ? '' :
      'Viewing a past day – taps are logged to ' + esc(prettyDay(viewKey)) +
      ' <button id="goToday" class="linkbtn">Back to today</button>';
    if (!isToday) $('goToday').onclick = () => { viewKey = todayKey(); renderAll(); };
  }

  // Clean-day note for a child/day: earned (past day) or still possible (today). Returns [level, text] or null.
  function cleanNote(idx, c, key) {
    const today = todayKey();
    if (cleanStar(idx, c, key, startKey(state), today)) return ['ok', 'Clean day +1 ★'];
    if (key === today && gross(getDay(idx, c, key)) === 0) return ['ok', 'Clean so far – ★ at midnight'];
    return null;
  }

  function renderTiles() {
    const idx = buildIndex(state.log), start = startKey(state), today = todayKey();
    $('tiles').innerHTML = state.names.map((name, c) => {
      const x = getDay(idx, c, viewKey), g = gross(x), n = net(x);
      const hs = hintsFor(idx, c, viewKey), cn = cleanNote(idx, c, viewKey);
      const level = g >= 5 || hs.some(h => h[0] === 'bad') ? 'bad' : n >= 2 ? 'warn' : '';
      const all = hs.concat(cn ? [cn] : []);
      const hintHtml = all.length
        ? all.map(h => '<div class="hint ' + h[0] + '">' + esc(h[1]) + '</div>').join('')
        : '<div class="hint ok">No consequences</div>';
      const stars = starsEarned(x, cleanStar(idx, c, viewKey, start, today));
      return '<button class="tile ' + level + '" data-c="' + c + '" style="--accent:' + COLORS[c] + '">' +
        '<div class="tname">' + esc(name) + '</div>' +
        '<div class="chips"><span class="chip s">★ ' + stars + '</span><span class="chip y">Y ' + x.y +
        '</span><span class="chip r">R ' + x.r + '</span></div>' +
        '<div class="dem">Demerits: <b>' + n + '</b>' + (x.b ? ' <small>(' + g + ' − ' + x.b + ' spent)</small>' : '') + '</div>' +
        '<div class="chore ' + (x.w ? 'done' : '') + '">' + (x.w ? '✓ Chores &amp; school' : '○ Chores &amp; school') + '</div>' +
        hintHtml + '</button>';
    }).join('');
    document.querySelectorAll('.tile').forEach(b => b.onclick = () => openSheet(+b.dataset.c));
  }

  function renderSheet() {
    if (sheetChild === null) return;
    const c = sheetChild, idx = buildIndex(state.log), x = getDay(idx, c, viewKey);
    $('sheetTitle').textContent = state.names[c];
    $('sheetDay').textContent = (viewKey === todayKey() ? 'Today' : prettyDay(viewKey));
    $('cntS').textContent = x.s; $('cntY').textContent = x.y; $('cntR').textContent = x.r;
    $('cntB').textContent = x.b;
    $('btnW').classList.toggle('on', x.w > 0);
    $('wMark').textContent = x.w > 0 ? '✓' : '○';
    const cn = cleanNote(idx, c, viewKey);
    const hs = hintsFor(idx, c, viewKey).concat(cn ? [cn] : []);
    $('sheetStatus').innerHTML = '<b>Demerits: ' + net(x) + '</b>' +
      (hs.length ? ' – ' + hs.map(h => '<span class="hint ' + h[0] + '">' + esc(h[1]) + '</span>').join(' · ') : '');
    const es = dayEntries(c);
    $('entries').innerHTML = es.length ? es.map(e =>
      '<li><span class="dot ' + e.k + '"></span><span>' + TYPE_LABEL[e.k] + '</span><span class="tm">' +
      timeLabel(e.t) + '</span><button class="del" data-id="' + e.id + '" aria-label="Delete entry">×</button></li>'
    ).join('') : '<li class="empty">No entries yet</li>';
    document.querySelectorAll('.del').forEach(b => b.onclick = () => removeEntry(b.dataset.id));
  }
  function openSheet(c) { sheetChild = c; $('sheet').hidden = false; document.body.classList.add('noscroll'); renderSheet(); }
  function closeSheet() { sheetChild = null; $('sheet').hidden = true; document.body.classList.remove('noscroll'); }

  function renderWeek() {
    const idx = buildIndex(state.log);
    const days = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(weekKey, i));
    $('weekLabel').textContent = shortDate(days[0]) + ' – ' + shortDate(days[6]);
    $('nextWeek').disabled = addDays(weekKey, 7) > todayKey();
    let h = '<table class="wk"><thead><tr><th style="width:27%"></th>' + days.map((d, i) =>
      '<th><button class="daybtn" data-d="' + d + '">' + DOW[parseKey(d).getDay()] + '<small>' + parseKey(d).getDate() + '</small></button></th>').join('') +
      '</tr></thead><tbody>';
    const tot = [], start = startKey(state), today = todayKey();
    state.names.forEach((name, c) => {
      const t = Object.assign(zero(), { cl: 0 });
      h += '<tr><th class="nm" style="--accent:' + COLORS[c] + '">' + esc(name) + '</th>';
      days.forEach(d => {
        const x = getDay(idx, c, d), cl = cleanStar(idx, c, d, start, today);
        const st = starsEarned(x, cl);
        t.s += st; t.y += x.y; t.r += x.r; t.b += x.b; t.w += x.w; if (cl) t.cl++;
        const any = st || x.y || x.r || x.b;
        h += '<td class="' + (net(x) >= 2 ? 'warnc' : '') + '">' + (any
          ? '<span class="ms">★' + st + '</span><span class="my">Y' + x.y + '</span><span class="mr">R' + x.r + '</span>'
          : '<span class="none">–</span>') + '</td>';
      });
      h += '</tr>'; tot.push(t);
    });
    $('weekTable').innerHTML = h + '</tbody></table>';
    document.querySelectorAll('.daybtn').forEach(b => b.onclick = () => { viewKey = b.dataset.d; setTab('today'); });
    $('weekTotals').innerHTML = state.names.map((name, c) => {
      const t = tot[c];
      return '<div class="trow" style="--accent:' + COLORS[c] + '"><b>' + esc(name) + '</b><span>★ ' + t.s +
        ' <small>(' + t.cl + ' clean' + (t.w ? ', ' + t.w + ' chores' : '') + ')</small>' +
        ' · Y ' + t.y + ' · R ' + t.r + (t.b ? ' · spent ' + t.b : '') + '</span></div>';
    }).join('');
  }

  const money = x => '$' + x.toFixed(2);
  function renderMonth() {
    const cur = todayKey().slice(0, 7), [y, m] = monthKey.split('-').map(Number);
    $('monthLabel').textContent = MONTH_FULL[m - 1] + ' ' + y;
    $('nextMonth').disabled = monthKey >= cur;
    $('monthNote').textContent = monthKey === cur ? 'This month is still in progress: clean-day stars and perfect weeks are added as days finish.' : '';
    const rows = monthSummary(state, monthKey), pw = pwOf(state);
    let net = 0, cash = 0;
    $('monthCards').innerHTML = rows.map((t, c) => {
      net += t.net; cash += t.cash;
      return '<div class="mcard" style="--accent:' + COLORS[c] + '">' +
        '<div class="mtop"><b>' + esc(t.name) + '</b><span class="mnet' + (t.net < 0 ? ' neg' : '') + '">' + t.net + ' ★ <small>= ' + money(t.cash) + '</small></span></div>' +
        '<div class="mgrid">' +
        '<span>Earned</span><span><b>' + t.earned + '</b> <small>(' + t.clean + ' clean · ' + t.chores + ' chores · ' + t.taps + ' taps)</small></span>' +
        '<span>Perfect weeks</span><span><b>+' + t.bonus + '</b> <small>(' + t.perfect + ' × ' + pw + ')</small></span>' +
        '<span>Penalties</span><span><b>' + (t.penalty ? '−' + t.penalty : '0') + '</b></span>' +
        '<span>Spent on buyback</span><span><b>' + (t.spent ? '−' + t.spent : '0') + '</b></span>' +
        '</div></div>';
    }).join('') +
      '<div class="mcard mtotal"><div class="mtop"><b>All children</b><span class="mnet">' + net + ' ★ <small>= ' + money(cash) + '</small></span></div></div>';
  }

  function renderMore() {
    $('pwInput').value = pwOf(state);
    $('rateInput').value = rateOf(state).toFixed(2);
    $('nameInputs').innerHTML = state.names.map((n, i) =>
      '<label>Child ' + (i + 1) + '<input type="text" data-i="' + i + '" value="' + esc(n) + '" maxlength="20" autocomplete="off"></label>').join('');
    $('installBtn').hidden = !installEvt;
    $('startDate').value = state.start || '';
    const eff = startKey(state);
    $('startNote').textContent = eff
      ? 'Currently counting clean-day stars from ' + prettyDay(eff) + (state.start ? '.' : ' (your first logged day).')
      : 'Counting starts from the first day you log something.';
  }

  function renderAll() {
    renderDateBar(); renderTiles(); renderSheet();
    if (tab === 'week') renderWeek();
    if (tab === 'month') renderMonth();
  }

  function setTab(t) {
    tab = t;
    ['today', 'week', 'month', 'more'].forEach(v => {
      $('view-' + v).hidden = v !== t;
      $('tab-' + v).classList.toggle('on', v === t);
    });
    $('datebar').hidden = t !== 'today';
    if (t === 'week') { weekKey = mondayOf(viewKey); renderWeek(); }
    if (t === 'month') { monthKey = todayKey().slice(0, 7); renderMonth(); }
    if (t === 'more') renderMore();
    if (t === 'today') renderAll();
    window.scrollTo(0, 0);
  }

  // ---------------------------------------------------------------- downloads / backup
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function allRange() {
    if (!state.log.length) return [todayKey(), todayKey()];
    const ks = state.log.map(e => dayKey(e.t)).sort();
    return [ks[0], ks[ks.length - 1]];
  }

  // ---------------------------------------------------------------- wiring
  function init() {
    $('prevDay').onclick = () => { viewKey = addDays(viewKey, -1); renderAll(); };
    $('nextDay').onclick = () => { if (viewKey < todayKey()) { viewKey = addDays(viewKey, 1); renderAll(); } };
    $('dateLabel').onclick = () => { viewKey = todayKey(); renderAll(); };
    ['today', 'week', 'month', 'more'].forEach(v => $('tab-' + v).onclick = () => setTab(v));

    $('btnS').onclick = () => { addEntry(sheetChild, 's'); toast(state.names[sheetChild] + '  +1 ★'); };
    $('btnY').onclick = () => { addEntry(sheetChild, 'y'); toast(state.names[sheetChild] + '  +1 Yellow'); };
    $('btnR').onclick = () => { addEntry(sheetChild, 'r'); toast(state.names[sheetChild] + '  +1 Red'); };
    $('btnB').onclick = () => {
      if (!confirm('Record 1 star spent to buy back a demerit for ' + state.names[sheetChild] + '?')) return;
      addEntry(sheetChild, 'b'); toast('1 ★ spent');
    };
    $('btnW').onclick = () => {          // chores & schoolwork star: once per child per day, tap again to remove
      const c = sheetChild, ex = state.log.find(e => e.c === c && e.k === 'w' && dayKey(e.t) === viewKey);
      if (ex) { removeEntry(ex.id); toast(state.names[c] + '  chores star removed'); }
      else { addEntry(c, 'w'); toast(state.names[c] + '  +1 ★ chores & school'); }
    };
    $('btnUndo').onclick = () => undoLast(sheetChild);
    $('startDate').onchange = ev => {
      state.start = ev.target.value || null; save(); renderMore(); renderAll(); toast('Start date saved');
    };
    $('btnDone').onclick = closeSheet;
    $('backdrop').onclick = closeSheet;

    $('prevMonth').onclick = () => { monthKey = addMonths(monthKey, -1); renderMonth(); };
    $('nextMonth').onclick = () => { if (monthKey < todayKey().slice(0, 7)) { monthKey = addMonths(monthKey, 1); renderMonth(); } };
    $('exportMonth').onclick = () => download('tally-month-' + monthKey + '.csv', monthCsv(state, monthKey), 'text/csv');
    $('pwInput').onchange = ev => {
      const v = parseInt(ev.target.value, 10);
      if (Number.isFinite(v) && v >= 0 && v <= 99) { state.pw = v; save(); toast('Perfect Week bonus: ' + v + ' ★'); }
      else toast('Enter a whole number from 0 to 99');
      renderMore(); renderAll();
    };
    $('rateInput').onchange = ev => {
      const v = parseFloat(ev.target.value);
      if (Number.isFinite(v) && v >= 0 && v <= 100) { state.rate = Math.round(v * 100) / 100; save(); toast('Value per star: ' + money(state.rate)); }
      else toast('Enter an amount from 0 to 100');
      renderMore(); renderAll();
    };
    $('prevWeek').onclick = () => { weekKey = addDays(weekKey, -7); renderWeek(); };
    $('nextWeek').onclick = () => { if (addDays(weekKey, 7) <= todayKey()) { weekKey = addDays(weekKey, 7); renderWeek(); } };

    $('saveNames').onclick = () => {
      document.querySelectorAll('#nameInputs input').forEach(i => {
        state.names[+i.dataset.i] = i.value.trim() || DEFAULT_NAMES[+i.dataset.i];
      });
      state.named = true; save(); toast('Names saved'); renderAll();
    };
    $('exportWeek').onclick = () => {
      download('tally-week-' + weekKey + '.csv', dailyCsv(state, weekKey, addDays(weekKey, 6)), 'text/csv');
    };
    $('exportAll').onclick = () => {
      const [a, b] = allRange();
      download('tally-daily-summary.csv', dailyCsv(state, a, b), 'text/csv');
    };
    $('exportLog').onclick = () => download('tally-full-log.csv', logCsv(state), 'text/csv');
    $('backup').onclick = () => download('tally-backup-' + todayKey() + '.json', JSON.stringify(state), 'application/json');
    $('restore').onchange = ev => {
      const f = ev.target.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        try {
          const s = JSON.parse(rd.result);
          if (!validState(s)) throw new Error('bad');
          if (!confirm('Replace everything in the app with this backup (' + s.log.length + ' entries)?')) return;
          state = { names: s.names, named: true, log: s.log, start: s.start || null,
            pw: s.pw === undefined ? null : s.pw, rate: s.rate === undefined ? null : s.rate }; save(); renderAll(); renderMore(); toast('Backup restored');
        } catch (e) { alert('That file is not a valid backup.'); }
      };
      rd.readAsText(f); ev.target.value = '';
    };
    $('wipe').onclick = () => {
      if (confirm('Delete ALL entries? This cannot be undone. (Names are kept.)') &&
          confirm('Really delete everything? Tip: tap Backup first.')) {
        state.log = []; state.start = null; save(); renderAll(); renderMore(); toast('All entries deleted');
      }
    };
    $('installBtn').onclick = async () => {
      if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; renderMore();
    };
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (tab === 'more') renderMore(); });

    // first run: ask for names
    if (!state.named) { $('welcome').hidden = false; renderWelcome(); }
    $('welcomeSave').onclick = () => {
      document.querySelectorAll('#welcomeInputs input').forEach(i => {
        state.names[+i.dataset.i] = i.value.trim() || DEFAULT_NAMES[+i.dataset.i];
      });
      state.named = true; save(); $('welcome').hidden = true; renderAll();
    };

    // keep "today" correct if the app stays open past midnight
    let lastToday = todayKey();
    const rollover = () => {
      const t = todayKey();
      if (t !== lastToday) { if (viewKey === lastToday) viewKey = t; lastToday = t; renderAll(); }
    };
    setInterval(rollover, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) rollover(); });

    try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { /* ignore */ }
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
    renderAll();
  }
  function renderWelcome() {
    $('welcomeInputs').innerHTML = state.names.map((n, i) =>
      '<label>Child ' + (i + 1) + '<input type="text" data-i="' + i + '" placeholder="Name" maxlength="20" autocomplete="off"></label>').join('');
  }
  init();
}
