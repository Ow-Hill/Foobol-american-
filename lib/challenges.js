// Your challenges to the site's advice, and who turned out to be right.
//
// When you question a call on the site ("what about X instead?") you can say which way you went:
// with your pick ("mine") or with the site's ("site"). Each choice is stored here with your reason
// and scored once the games are played, the same way lib/calls.js scores the site's own calls:
//   start  one week: did your player outscore the site's?
//   add    this week and next: did your add outscore the site's add?
//   drop   this week and next: did the player the site wanted to drop outscore the one you
//          dropped instead? (then keeping him, your way, was right)
// The Track record page shows the tally, so over a season you can see whether your overrides or
// the site's advice did better, and on which kind of call.
const fs = require('fs');
const path = require('path');

const DEFAULT_FILE = path.join(__dirname, '..', 'data', 'challenges.json');
const KINDS = new Set(['start', 'add', 'drop']);
const CHOICES = new Set(['mine', 'site']);
const MAX = 500;

function read(file) {
  try {
    const db = JSON.parse(fs.readFileSync(file, 'utf8'));
    return db && Array.isArray(db.items) ? db : { items: [] };
  } catch {
    return { items: [] };
  }
}
function write(file, db) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(db));
  fs.renameSync(file + '.tmp', file);
}

const pid = (v) => (typeof v === 'string' && /^[A-Za-z0-9_]{1,12}$/.test(v) ? v : null);

// Validate one entry from the page. Returns the clean entry or an error string.
function clean(body, leagueId, now) {
  if (!body || typeof body !== 'object') return 'Expected a JSON object';
  const kind = String(body.kind || '');
  const choice = String(body.choice || '');
  const site = pid(body.site);
  const alt = pid(body.alt);
  const week = Number(body.week);
  if (!KINDS.has(kind)) return 'kind must be start, add or drop';
  if (!CHOICES.has(choice)) return 'choice must be mine or site';
  if (!site || !alt || site === alt) return 'site and alt must be two player ids';
  if (!Number.isInteger(week) || week < 0 || week > 25) return 'week must be a week number';
  const num = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 10) / 10 : null);
  return {
    league: String(leagueId || ''),
    week,
    kind,
    site,
    alt,
    choice,
    reason: String(body.reason || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 280),
    verdict: ['site', 'alt', 'toss'].includes(body.verdict) ? body.verdict : null,
    siteNum: num(body.siteNum),
    altNum: num(body.altNum),
    unit: body.unit === 'value' ? 'value' : 'pts',
    at: now,
  };
}

// Store a choice. One entry per league, week, kind and pair: changing your mind replaces it.
function recordChallenge(body, leagueId, opts = {}) {
  const file = opts.file || DEFAULT_FILE;
  const now = opts.now ?? Date.now();
  const e = clean(body, leagueId, now);
  if (typeof e === 'string') return { error: e };
  const db = read(file);
  const same = (x) => x.league === e.league && x.week === e.week && x.kind === e.kind && x.site === e.site && x.alt === e.alt;
  db.items = [...db.items.filter((x) => !same(x)), e].slice(-MAX);
  if (!opts.dryRun) write(file, db);
  return { entry: e };
}

// Remove a choice (an undo on the page).
function removeChallenge(body, leagueId, opts = {}) {
  const file = opts.file || DEFAULT_FILE;
  const db = read(file);
  const n = db.items.length;
  db.items = db.items.filter((x) => !(x.league === String(leagueId || '') && x.week === Number(body?.week) && x.kind === body?.kind && x.site === body?.site && x.alt === body?.alt));
  if (db.items.length !== n && !opts.dryRun) write(file, db);
  return { removed: n - db.items.length };
}

// Score every stored choice for this league against the snapshot's game logs.
function scoreChallenges(snap, leagueId, opts = {}) {
  const file = opts.file || DEFAULT_FILE;
  const W = snap.meta.week;
  const items = read(file).items.filter((x) => x.league === String(leagueId || ''));
  const pts = (id, week) => (snap.players[id]?.hist || []).find((h) => h.w === week)?.pts ?? null;
  const rows = [];
  const tally = { mine: { n: 0, right: 0, wrong: 0, even: 0, pts: 0 }, site: { n: 0, right: 0, wrong: 0, even: 0, pts: 0 } };
  const byKind = {};
  for (const c of items) {
    const two = c.kind !== 'start';
    const done = two ? c.week + 1 < W : c.week < W;
    if (!done) {
      rows.push({ ...c, result: 'open' });
      continue;
    }
    if (!snap.players[c.site] || !snap.players[c.alt]) continue;
    const sum = (id) => (two ? (pts(id, c.week) ?? 0) + (pts(id, c.week + 1) ?? 0) : pts(id, c.week));
    const s = sum(c.site);
    const a = sum(c.alt);
    if (s == null && a == null) continue;
    // positive when your alternative was the better call
    const edge = c.kind === 'drop' ? (s ?? 0) - (a ?? 0) : (a ?? 0) - (s ?? 0);
    const youRight = edge > 0 ? 'you' : edge < 0 ? 'site' : 'even';
    // a "mine" choice is right when you were; a "site" choice (you asked, then went with the site) when the site was
    const result = youRight === 'even' ? 'even' : (c.choice === 'mine') === (youRight === 'you') ? 'right' : 'wrong';
    const g = tally[c.choice];
    g.n++;
    g[result]++;
    // points your choice gained (or cost) against the other option
    g.pts += c.choice === 'mine' ? edge : -edge;
    const k = (byKind[c.kind] ||= { n: 0, you: 0, site: 0, even: 0 });
    k.n++;
    k[youRight]++;
    rows.push({ ...c, sitePts: s ?? 0, altPts: a ?? 0, edge: Math.round(edge * 10) / 10, better: youRight, result });
  }
  for (const g of Object.values(tally)) g.pts = Math.round(g.pts * 10) / 10;
  rows.sort((x, y) => y.week - x.week || y.at - x.at);
  return { rows: rows.slice(0, 60), tally, byKind, open: rows.filter((r) => r.result === 'open').length, total: items.length };
}

module.exports = { recordChallenge, removeChallenge, scoreChallenges, clean };
