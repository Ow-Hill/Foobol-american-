import { buildModel } from './model.js';
import { buildHist } from './history.js';
import { esc, fmtKick, fmtDayTime, countdown, ago, setTz, copyText } from './util.js';
import * as briefing from './views/briefing.js';
import * as lineup from './views/lineup.js';
import * as injuries from './views/injuries.js';
import * as waivers from './views/waivers.js';
import * as trades from './views/trades.js';
import * as season from './views/season.js';
import * as news from './views/news.js';
import * as values from './views/values.js';
import * as finder from './views/finder.js';
import * as offseason from './views/offseason.js';
import * as path from './views/path.js';
import * as mustwin from './views/mustwin.js';
import * as report from './views/report.js';
import * as historian from './views/historian.js';
import * as recap from './views/recap.js';
import * as rate from './views/rate.js';
import * as rivalry from './views/rivalry.js';
import * as story from './views/story.js';
import * as turning from './views/turning.js';
import * as managers from './views/managers.js';
import * as draft from './views/draft.js';
import * as track from './views/track.js';
import * as liveView from './views/live.js';
import { openChallenge } from './views/challengebox.js';

const ROUTES = [
  { section: 'This week' },
  { id: 'briefing', label: 'Briefing', ico: '◉', mod: briefing },
  { id: 'mustwin', label: 'Must-win', ico: '‼', mod: mustwin },
  { id: 'lineup', label: 'Lineup', ico: '▤', mod: lineup },
  { id: 'live', label: 'Live', ico: '◎', mod: liveView },
  { id: 'injuries', label: 'Injuries', ico: '✚', mod: injuries },
  { id: 'waivers', label: 'Waivers', ico: '⇄', mod: waivers },
  { id: 'news', label: 'News', ico: '≣', mod: news },
  { section: 'Make moves' },
  { id: 'trades', label: 'Trade lab', ico: '⇋', mod: trades },
  { id: 'finder', label: 'Trade finder', ico: '⌕', mod: finder },
  { id: 'offseason', label: 'Offseason trades', ico: '⇆', mod: offseason },
  { id: 'values', label: 'Values & start/sit', ico: '⚖', mod: values },
  { section: 'Season' },
  { id: 'season', label: 'Season', ico: '◔', mod: season },
  { id: 'path', label: 'Playoff path', ico: '⛳', mod: path },
  { id: 'rate', label: 'Rate my team', ico: '★', mod: rate },
  { id: 'turning', label: 'Turning points', ico: '↯', mod: turning },
  { id: 'draft', label: 'Draft plan', ico: '✦', mod: draft },
  { id: 'track', label: 'Track record', ico: '✓', mod: track },
  { section: 'League' },
  { id: 'report', label: 'Weekly report', ico: '✎', mod: report },
  { id: 'recap', label: 'Video recaps', ico: '▶', mod: recap },
  { id: 'historian', label: 'League historian', ico: '⌛', mod: historian },
  { id: 'rivalry', label: 'Rivalry reports', ico: '⚔', mod: rivalry },
  { id: 'story', label: 'League story', ico: '❡', mod: story },
  { id: 'managers', label: 'Manager profiles', ico: '☺', mod: managers },
];
const PAGES = ROUTES.filter((r) => r.id);

// Group routes by section for collapsible nav
const GROUPS = [];
let currentGroup = null;
for (const r of ROUTES) {
  if (r.section) {
    currentGroup = { section: r.section, items: [] };
    GROUPS.push(currentGroup);
  } else if (currentGroup) {
    currentGroup.items.push(r);
  }
}

// Nav collapse state from localStorage
function loadNavState() {
  try {
    return JSON.parse(localStorage.getItem('nav.open') || '{}');
  } catch { return {}; }
}
function saveNavState(open) {
  try { localStorage.setItem('nav.open', JSON.stringify(open)); } catch {}
}

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
const state = { leagues: null, leagueId: new URLSearchParams(location.search).get('league') || store.get('league') || null, mode: null, hist: null, HM: null, histAt: 0, snap: null, M: null, rosterId: null, route: 'briefing', ui: {}, loading: false, lastFetch: 0, navBuilt: false, navOpen: loadNavState() };
const $ = (s) => document.querySelector(s);
const viewEl = $('#view');

function routeFromHash() {
  const id = location.hash.replace('#/', '').replace('#', '');
  return PAGES.some((r) => r.id === id) ? id : 'briefing';
}

async function load(fresh = false) {
  if (state.loading) return;
  state.loading = true;
  $('#refresh').disabled = true;
  try {
    loadLeagues();
    const q = new URLSearchParams();
    if (state.leagueId) q.set('league', state.leagueId);
    if (fresh) q.set('fresh', '1');
    const want = state.leagueId;
    const qs = q.toString();
    const res = await fetch('/api/snapshot' + (qs ? '?' + qs : ''));
    if (res.status === 404 && state.leagueId) {
      // a league that left the list: fall back to the home league
      state.leagueId = null;
      store.set('league', '');
      state.loading = false;
      return load(fresh);
    }
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    const snap = await res.json();
    if (want !== state.leagueId) return; // switched league while this was loading
    state.snap = snap;
    state.mode = modeFor(snap);
    state.lastFetch = Date.now();
    setTz(state.snap.meta.tz);
    if (state.rosterId == null || !state.snap.teams.some((t) => t.id === state.rosterId)) state.rosterId = state.snap.meta.defaultRosterId;
    rebuild();
    loadHistory();
  } catch (err) {
    if (!state.snap) viewEl.innerHTML = `<div class="err callout bad"><b>Couldn't load league data</b><p class="muted">${esc(err.message)}</p><p style="margin-top:10px"><button class="btn" data-act="retry">Try again</button></p></div>`;
    else $('#fresh').textContent = 'refresh failed';
  } finally {
    state.loading = false;
    $('#refresh').disabled = false;
  }
}

async function loadHistory() {
  if (state.hist && Date.now() - state.histAt < 120000) return;
  try {
    const want = state.leagueId;
    const res = await fetch('/api/history' + (want ? '?league=' + encodeURIComponent(want) : ''));
    if (!res.ok) throw new Error(res.statusText);
    const hist = await res.json();
    if (want !== state.leagueId || !state.snap) return;
    state.hist = hist;
    state.histAt = Date.now();
    state.HM = buildHist(state.hist, state.snap);
    rebuild();
  } catch (err) {
    console.warn('History unavailable:', err.message);
  }
}

// ---------- leagues and valuation mode ----------
// Redraft: a player is worth what he scores the rest of this season. Dynasty: this season plus the
// next three, through the age curve. Default from the league's Sleeper type (dynasty -> dynasty,
// redraft and keeper -> redraft); the header toggle overrides it per league, remembered here.
function modeFor(snap) {
  const saved = store.get('mode.' + snap.meta.leagueId);
  if (saved === 'redraft' || saved === 'dynasty') return saved;
  return Number(snap.league.settings?.type) === 2 ? 'dynasty' : 'redraft';
}
let leaguesAt = 0;
async function loadLeagues() {
  if (state.leagues && Date.now() - leaguesAt < 10 * 60 * 1000) return;
  leaguesAt = Date.now();
  try {
    const r = await fetch('/api/leagues');
    if (!r.ok) return;
    const j = await r.json();
    state.leagues = j.leagues || [];
    state.homeLeague = j.home;
    if (state.snap) renderChrome();
  } catch {}
}
function switchLeague(id) {
  state.leagueId = id === state.homeLeague ? null : id;
  store.set('league', state.leagueId || '');
  Object.assign(state, { snap: null, M: null, hist: null, HM: null, histAt: 0, rosterId: null, ui: {}, navBuilt: false });
  viewEl.innerHTML = '<div class="loading"><div class="spinner"></div><p>Loading that league from Sleeper…</p></div>';
  load();
}

function rebuild() {
  state.M = buildModel(state.snap, state.rosterId, Date.now(), state.hist, { mode: state.mode });
  renderChrome();
  renderView();
}

function groupSlug(section) {
  return section.toLowerCase().replace(/[^a-z]+/g, '-');
}

function buildNavOnce() {
  if (state.navBuilt) return;
  const nav = $('#nav');
  nav.setAttribute('aria-label', 'Main');

  // Default: the two working groups open, season/league collapsed
  const defaultOpen = { 'this-week': true, 'make-moves': true };
  for (const g of GROUPS) {
    const slug = groupSlug(g.section);
    if (state.navOpen[slug] === undefined) state.navOpen[slug] = defaultOpen[slug] ?? false;
  }

  nav.innerHTML = `<div class="drawer-head"><b>${esc(state.snap.league.name)}</b><span>${state.snap.meta.season} season</span><span class="dh-as"></span><div class="dh-switch"></div></div>` + GROUPS.map((g) => {
    const slug = groupSlug(g.section);
    const open = state.navOpen[slug];
    const groupId = `nav-group-${slug}`;
    return `
      <button class="nav-group" aria-expanded="${open}" aria-controls="${groupId}" data-group="${slug}">
        <span class="nav-group-label">${g.section}</span>
        <span class="nav-group-meta"><span class="nav-group-count">${g.items.length}</span><span class="nav-group-badge" data-group-badge="${slug}"></span><span class="chev">›</span></span>
      </button>
      <div class="nav-items ${open ? '' : 'collapsed'}" id="${groupId}" data-group-items="${slug}">
        ${g.items.map((r) => `<a href="#/${r.id}" data-route="${r.id}" title="${r.label}"><span class="ico">${r.ico}</span><span class="lbl">${r.label}</span><span class="badge" data-badge="${r.id}"></span></a>`).join('')}
      </div>`;
  }).join('') + `<div class="foot">Advice only.</div>`;

  // Group toggle handler (once: the nav is rebuilt when the league changes)
  if (!nav.dataset.wired) nav.addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-group');
    if (!btn) return;
    const slug = btn.dataset.group;
    const items = nav.querySelector(`[data-group-items="${slug}"]`);
    const open = btn.getAttribute('aria-expanded') === 'true';
    btn.setAttribute('aria-expanded', !open);
    items.classList.toggle('collapsed', open);
    state.navOpen[slug] = !open;
    saveNavState(state.navOpen);
  });

  nav.dataset.wired = '1';
  state.navBuilt = true;
}

function updateNavBadges() {
  const { M } = state;
  const probs = M.problems();
  const crit = probs.filter((p) => p.sev === 'critical').length;
  const warn = probs.filter((p) => p.sev === 'warn').length;
  const injBad = M.injuryRows().filter((r) => r.action.bad).length;
  const hardSwaps = M.swaps().filter((s) => s.band === 'hard').length;

  const badges = { briefing: crit || warn, lineup: hardSwaps, injuries: injBad };
  const amberIds = new Set(crit ? [] : ['briefing']);
  const badgeMeaning = { briefing: 'problems need attention', lineup: 'hard lineup swaps', injuries: 'players need an injury check' };

  // Update individual link badges + fold the count into the accessible name
  document.querySelectorAll('#nav .badge[data-badge]').forEach((el) => {
    const id = el.dataset.badge;
    const n = badges[id] || 0;
    el.textContent = n || '';
    el.classList.toggle('amber', amberIds.has(id) && n);
    el.classList.toggle('show', !!n);
    const link = el.closest('a');
    const lbl = link.querySelector('.lbl')?.textContent || '';
    link.setAttribute('aria-label', n ? `${lbl}, ${n} ${badgeMeaning[id] || 'alerts'}` : lbl);
  });

  // Update group rolled-up badges (sum of badges in that group)
  for (const g of GROUPS) {
    const slug = groupSlug(g.section);
    const groupBadgeEl = document.querySelector(`[data-group-badge="${slug}"]`);
    if (!groupBadgeEl) continue;
    const total = g.items.reduce((sum, r) => sum + (badges[r.id] || 0), 0);
    const hasAmber = g.items.some((r) => amberIds.has(r.id) && badges[r.id]);
    groupBadgeEl.textContent = total || '';
    groupBadgeEl.classList.toggle('show', total > 0);
    groupBadgeEl.classList.toggle('amber', hasAmber && !crit);
  }
}

function renderChrome() {
  const { snap, M } = state;
  $('#leagueName').textContent = snap.league.name + ' · ' + snap.meta.season;
  const ls = $('#leagueSelect');
  const list = (state.leagues || []).slice();
  if (!list.some((l) => l.id === snap.meta.leagueId)) list.unshift({ id: snap.meta.leagueId, name: snap.league.name });
  ls.innerHTML = list.map((l) => `<option value="${esc(l.id)}" ${l.id === snap.meta.leagueId ? 'selected' : ''}>${esc(l.name || 'League ' + l.id)}${l.type ? ' · ' + esc(l.type) : ''}</option>`).join('');
  ls.closest('label').hidden = list.length < 2;
  const ms = $('#modeSelect');
  ms.value = state.mode;
  ms.title = state.mode === 'dynasty'
    ? 'Dynasty: values count this season plus the next three (age curve), trades and drops protect young players, the draft guide uses dynasty ADP'
    : 'Redraft: values count the rest of this season only; age does not matter';
  document.body.dataset.mode = state.mode;
  const sel = $('#teamSelect');
  sel.innerHTML = snap.teams.map((t) => `<option value="${t.id}" ${t.id === state.rosterId ? 'selected' : ''}>${esc(t.owner)}${t.isMe ? ' (you)' : ''}</option>`).join('');
  buildNavOnce();
  updateNavBadges();
  // phones hide the header selects: the same three live at the top of the menu drawer
  const sw = document.querySelector('#nav .dh-switch');
  if (sw) {
    const opt = (el) => el.innerHTML;
    sw.innerHTML = `${list.length > 1 ? `<label>League <select data-sw="league">${opt(ls)}</select></label>` : ''}<label>Team <select data-sw="team">${opt($('#teamSelect'))}</select></label><label>Mode <select data-sw="mode">${opt(ms)}</select></label>`;
    sw.querySelector('[data-sw="league"]')?.querySelectorAll('option').forEach((o) => (o.selected = o.value === snap.meta.leagueId));
    sw.querySelector('[data-sw="team"]').value = String(state.rosterId);
    sw.querySelector('[data-sw="mode"]').value = state.mode;
  }
  const dhAs = document.querySelector('#nav .drawer-head .dh-as');
  if (dhAs) dhAs.textContent = 'Viewing as · ' + M.ownerName(M.me.id) + ' · ' + state.mode;
  $('#sleeperLink').href = 'https://sleeper.com/leagues/' + snap.meta.leagueId;
  const crit = M.problems().filter((p) => p.sev === 'critical').length;
  document.title = (crit ? `(${crit}) ` : '') + 'Roster Monitor · ' + snap.league.name;
  tick();
}

function updateNavActive() {
  let activeGroup = null;
  document.querySelectorAll('#nav a').forEach((a) => {
    const isActive = a.dataset.route === state.route;
    a.classList.toggle('active', isActive);
    a.setAttribute('aria-current', isActive ? 'page' : '');
    if (isActive) {
      const items = a.closest('.nav-items');
      if (items) activeGroup = items.dataset.groupItems;
    }
  });
  // The group containing the current page is always open
  if (activeGroup && state.navBuilt) {
    const btn = document.querySelector(`.nav-group[data-group="${activeGroup}"]`);
    const items = document.querySelector(`.nav-items[data-group-items="${activeGroup}"]`);
    if (btn && items && btn.getAttribute('aria-expanded') === 'false') {
      btn.setAttribute('aria-expanded', 'true');
      items.classList.remove('collapsed');
      state.navOpen[activeGroup] = true;
      saveNavState(state.navOpen);
    }
  }
}

function renderView() {
  const { M } = state;
  const route = PAGES.find((r) => r.id === state.route);
  const scroll = window.scrollY;
  const ctx = { state, ui: state.ui, rerender: renderView, go, HM: state.HM };
  const meta = state.snap.meta;
  const stale = meta.staleSince
    ? `<div class="callout warn" role="status" style="margin-bottom:14px"><b>Showing saved data from ${esc(ago(meta.staleSince, Date.now()))}</b>Live league data could not be loaded (${esc(meta.staleReason || 'source unavailable')}). Statuses, lineups and news may have changed since — refresh before acting.</div>`
    : '';
  const over = M.weekOver
    ? `<div class="callout bad" role="status" style="margin-bottom:14px"><b>This data is for Week ${M.W}, and every Week ${M.W} game is over</b>${meta.staleSince ? `It is saved data: Week ${M.W + 1} lineups, pickups and odds are not loaded yet. Refresh on a computer that can reach Sleeper before acting.` : `Sleeper still lists Week ${M.W} as the current week. Lineup and pickup advice moves to Week ${M.W + 1} as soon as Sleeper does; refresh then.`}</div>`
    : '';
  viewEl.innerHTML = stale + over + route.mod.render(M, ctx);
  route.mod.mount?.(viewEl, M, ctx);
  updateNavActive();
  document.querySelector('#nav a.active')?.scrollIntoView({ block: 'nearest' });
  window.scrollTo(0, scroll);
}

// Save a choice made in the Challenge dialog; returns the re-scored record.
async function postChallenge(body) {
  const q = state.leagueId ? '?league=' + encodeURIComponent(state.leagueId) : '';
  const res = await fetch('/api/challenges' + q, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || res.statusText);
  if (state.snap) state.snap.challengeRecord = j.record;
  return j.record;
}

function go(id) {
  if (location.hash !== '#/' + id) location.hash = '#/' + id;
  else onRoute();
}

function onRoute() {
  const next = routeFromHash();
  const changed = next !== state.route;
  state.route = next;
  if (state.M) {
    renderView();
    if (changed) window.scrollTo(0, 0);
  }
}

// ---------- clocks ----------
function tick() {
  const { M, snap } = state;
  if (!M) return;
  const now = Date.now();
  const clocks = [];
  const mine = M.lineup(M.me).active
    .map((id) => M.P(id))
    .filter((p) => p.game && p.game.state === 'pre' && new Date(p.game.date).getTime() > now)
    .sort((a, b) => new Date(a.game.date) - new Date(b.game.date));
  if (mine.length) {
    const g = mine[0].game;
    const ms = new Date(g.date).getTime() - now;
    const same = mine.filter((p) => p.game.date === g.date).length;
    clocks.push({ label: `Next lineup lock · ${mine[0].team} ${g.home ? 'vs' : '@'} ${g.opp}`, value: countdown(ms), sub: fmtKick(g.date), cls: ms < 3 * 3600000 ? 'urgent' : ms < 24 * 3600000 ? 'soon' : '', tip: `${same} of your players` });
  }
  const wv = M.nextWaiverRun();
  clocks.push({ label: 'Waivers process', value: countdown(wv - now), sub: M.waiverDayName(), cls: '' });
  if (M.deadlineAt && !M.deadlinePassed) {
    const ms = M.acceptBy - now;
    clocks.push({ label: `Trade deadline (Wk ${M.deadlineWeek}) · accept by`, value: countdown(ms), sub: fmtDayTime(M.acceptBy), cls: ms < 24 * 3600000 ? 'urgent' : ms < 4 * 86400000 ? 'soon' : '' });
  }
  $('#clocks').innerHTML = clocks.map((c) => `<div class="clock ${c.cls}" title="${esc(c.tip || '')}"><small>${esc(c.label)}</small><b>${esc(c.value)} <span class="dim" style="font-weight:500;font-family:var(--sans);font-size:12px">${esc(c.sub)}</span></b></div>`).join('');
  $('#fresh').textContent = state.lastFetch ? 'synced ' + ago(snap.meta.builtAt, now) : '';
}

// ---------- events ----------
document.addEventListener('click', (e) => {
  const go_ = e.target.closest('[data-go]');
  if (go_) {
    e.preventDefault();
    go(go_.dataset.go);
    return;
  }
  const cp = e.target.closest('[data-copy]');
  if (cp) return copyText(cp.dataset.copy, cp);
  const sh = e.target.closest('[data-share]');
  if (sh) {
    if (navigator.share) return navigator.share({ title: sh.dataset.shareTitle || 'League update', text: sh.dataset.share }).catch(() => {});
    return copyText(sh.dataset.share, sh);
  }
  if (e.target.closest('[data-print]')) return window.print();
  const ch = e.target.closest('[data-challenge]');
  if (ch && state.M) {
    e.preventDefault();
    return openChallenge(state.M, ch.dataset.challenge, { post: postChallenge, onRecord: () => state.route === 'track' && renderView() });
  }
  if (e.target.closest('[data-act="retry"]')) return load();
});
$('#refresh').addEventListener('click', () => load(true));
$('#teamSelect').addEventListener('change', (e) => {
  state.rosterId = Number(e.target.value);
  state.ui = {};
  rebuild();
});
$('#leagueSelect').addEventListener('change', (e) => switchLeague(e.target.value));
document.addEventListener('change', (e) => {
  const sw = e.target.closest?.('[data-sw]');
  if (!sw) return;
  const target = { league: '#leagueSelect', team: '#teamSelect', mode: '#modeSelect' }[sw.dataset.sw];
  const el = $(target);
  el.value = sw.value;
  el.dispatchEvent(new Event('change'));
});
$('#modeSelect').addEventListener('change', (e) => {
  state.mode = e.target.value === 'dynasty' ? 'dynasty' : 'redraft';
  if (state.snap) store.set('mode.' + state.snap.meta.leagueId, state.mode);
  state.ui = {};
  rebuild();
});
window.addEventListener('hashchange', onRoute);

// ---------- mobile drawer ----------
const mqDesktop = window.matchMedia('(min-width: 980px)');
function setDrawer(open, { noFocus = false } = {}) {
  const nav = $('#nav');
  const bd = $('#navBackdrop');
  const btn = $('#menuBtn');
  nav.classList.toggle('open', open);
  bd.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
  btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  document.body.classList.toggle('drawer-open', open);
  if (!noFocus) {
    if (open) nav.querySelector('a')?.focus();
    else btn.focus();
  }
}
const drawerOpen = () => $('#nav').classList.contains('open');
$('#menuBtn').addEventListener('click', () => setDrawer(!drawerOpen()));
$('#navBackdrop').addEventListener('click', () => setDrawer(false, { noFocus: false }));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && drawerOpen()) setDrawer(false);
});
// close the drawer when a nav link is chosen; keep focus from landing in the hidden panel
$('#nav').addEventListener('click', (e) => {
  if (e.target.closest('a') && drawerOpen()) {
    setDrawer(false, { noFocus: true });
    $('#view').focus({ preventScroll: true });
  }
});
mqDesktop.addEventListener('change', () => {
  if (mqDesktop.matches && drawerOpen()) setDrawer(false, { noFocus: true });
});

state.route = routeFromHash();
load();
setInterval(tick, 1000);
// every 2 minutes; every minute on the Live page while games are on
const refreshEvery = () => (state.route === 'live' && (state.snap?.schedule?.[state.snap.meta.week]?.games || []).some((g) => g.state === 'in') ? 60000 : 120000);
setInterval(() => {
  if (document.visibilityState === 'visible' && Date.now() - state.lastFetch > refreshEvery()) load();
}, 15000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - state.lastFetch > 120000) load();
});
