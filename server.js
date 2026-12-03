const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const cfg = require('./config.json');
const S = require('./lib/sources');
const { buildSnapshot } = require('./lib/snapshot');
const { buildHistory } = require('./lib/history');
const { playerNews: fetchPlayerNews } = require('./lib/playernews');
const { checkAlerts, refreshDue } = require('./lib/alerts');
const { recordCalls } = require('./lib/calls');
const { recordChallenge, removeChallenge, scoreChallenges } = require('./lib/challenges');
const { makeAuth } = require('./lib/auth');
const draftLive = require('./lib/draftlive');
const { listLeagues, mergeLeagues, configFor } = require('./lib/leagues');
const auth = makeAuth();

const PUBLIC = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};

// One store per league: the home league (config.json leagueId) plus any other league on the
// list from lib/leagues.js. Alerts, the calls log and background refreshes stay on the home league.
const DATA = path.join(__dirname, 'data');
const LAST_EVERY = 5 * 60 * 1000;
const stores = new Map();
function store(lc) {
  let st = stores.get(lc.leagueId);
  if (!st) {
    const home = lc.leagueId === cfg.leagueId;
    st = {
      lc, home,
      // Last good snapshot on disk: if Sleeper or ESPN is down at start-up, serve it with a
      // staleness banner instead of a blank site.
      lastFile: path.join(DATA, home ? 'snapshot-last.json' : `snapshot-last-${lc.leagueId}.json`),
      lastSaved: 0, lastForce: 0, snap: null, snapAt: 0, inflight: null, hist: null, histAt: 0, histInflight: null,
    };
    stores.set(lc.leagueId, st);
  }
  return st;
}
function saveLast(st, s) {
  if (Date.now() - st.lastSaved < LAST_EVERY) return;
  st.lastSaved = Date.now();
  fs.promises
    .mkdir(DATA, { recursive: true })
    .then(() => fs.promises.writeFile(st.lastFile + '.tmp', JSON.stringify(s)))
    .then(() => fs.promises.rename(st.lastFile + '.tmp', st.lastFile))
    .catch((e) => console.warn('Could not save last snapshot:', e.message));
}
async function loadLast(st, reason) {
  try {
    const s = JSON.parse(await fs.promises.readFile(st.lastFile, 'utf8'));
    s.meta = { ...s.meta, staleSince: s.meta.builtAt, staleReason: reason };
    return s;
  } catch {
    return null;
  }
}

const newsHits = new Map();
let newsWindow = [];

// The league list is cached for 10 minutes; a league id not on it gets a 404.
let leagueList = null;
let leagueListAt = 0;
async function leagues() {
  if (!leagueList || Date.now() - leagueListAt > 10 * 60 * 1000) {
    leagueList = await listLeagues(cfg).catch(() => leagueList || mergeLeagues({ homeId: cfg.leagueId, homeRosterId: cfg.defaultRosterId, configured: cfg.leagues || [] }));
    leagueListAt = Date.now();
  }
  return leagueList;
}
async function leagueCfg(url) {
  const id = String(url.searchParams.get('league') || '').replace(/\D/g, '');
  if (!id || id === cfg.leagueId) return cfg;
  let lc = configFor(cfg, await leagues(), id);
  if (!lc && leagueList) {
    leagueListAt = 0; // maybe a league joined since the list was cached
    lc = configFor(cfg, await leagues(), id);
  }
  return lc;
}

async function getSnapshot(force, lc = cfg) {
  const st = store(lc);
  if (force && Date.now() - st.lastForce > 15000) {
    st.lastForce = Date.now();
    S.clearCache();
    st.snapAt = 0;
  }
  if (st.snap && Date.now() - st.snapAt < 45000) return st.snap;
  if (st.inflight) return st.inflight;
  st.inflight = buildSnapshot(lc)
    .then(async (s) => {
      // the site's own lineup calls, logged and scored (never allowed to break the build)
      if (st.home) s.callsRecord = await recordCalls(s, cfg.defaultRosterId).catch(() => null);
      // your challenges to the site's advice, scored the same way (Track record page)
      try {
        s.challengeRecord = scoreChallenges(s, lc.leagueId);
      } catch {}
      st.snap = s;
      st.snapAt = Date.now();
      saveLast(st, s);
      // Fire and forget: alerting must never slow or break the page.
      if (st.home) checkAlerts(s, cfg.alerts).then((r) => r.sent && console.log(`Sent ${r.sent} alert(s)`)).catch(() => {});
      return s;
    })
    .catch(async (err) => {
      const reason = /fetch failed|ENOTFOUND|ECONNRE|ETIMEDOUT|abort/i.test(String(err.message || err))
        ? 'Sleeper or ESPN did not answer'
        : String(err.message || err);
      if (st.snap) {
        // Keep serving what we have; mark it stale so the page says so.
        st.snap.meta = { ...st.snap.meta, staleSince: st.snap.meta.staleSince || st.snap.meta.builtAt, staleReason: reason };
        st.snapAt = Date.now(); // retry the live build after the normal 45s
        return st.snap;
      }
      const last = await loadLast(st, reason);
      if (!last) throw err;
      console.warn('Live build failed, serving last saved snapshot:', err.message);
      st.snap = last;
      st.snapAt = Date.now();
      return last;
    })
    .finally(() => (st.inflight = null));
  if (st.snap) return st.snap; // serve stale while rebuilding
  return st.inflight;
}
async function getHistory(lc = cfg) {
  const st = store(lc);
  if (!st.hist || Date.now() - st.histAt > 5 * 60 * 1000) {
    st.histInflight ||= buildHistory(lc).then((h) => ((st.hist = h), (st.histAt = Date.now()), h)).finally(() => (st.histInflight = null));
    if (!st.hist) await st.histInflight;
  }
  return st.hist;
}
const homeStore = () => store(cfg);

// A small JSON request body (the challenge log is the only thing the page writes).
function readJson(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function send(req, res, status, body, type) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const headers = { 'Content-Type': type, 'Cache-Control': 'no-cache' };
  if (/gzip/.test(req.headers['accept-encoding'] || '') && buf.length > 1024) {
    headers['Content-Encoding'] = 'gzip';
    res.writeHead(status, headers);
    res.end(zlib.gzipSync(buf));
  } else {
    res.writeHead(status, headers);
    res.end(buf);
  }
}

const server = http.createServer(async (req, res) => {
  const denied = auth.check(req);
  if (denied) {
    res.writeHead(denied.status, { ...denied.headers, 'Cache-Control': 'no-store' });
    return res.end(denied.body);
  }
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/leagues') {
      return send(req, res, 200, JSON.stringify({ home: cfg.leagueId, leagues: await leagues() }), MIME['.json']);
    }
    if (url.pathname === '/api/snapshot' || url.pathname === '/api/history') {
      const lc = await leagueCfg(url);
      if (!lc) return send(req, res, 404, JSON.stringify({ error: 'That league is not on this site\'s list. Add it to "leagues" in config.json.' }), MIME['.json']);
      const body = url.pathname === '/api/snapshot' ? await getSnapshot(url.searchParams.get('fresh') === '1', lc) : await getHistory(lc);
      return send(req, res, 200, JSON.stringify(body), MIME['.json']);
    }
    if (url.pathname === '/api/challenges') {
      const lc = await leagueCfg(url);
      if (!lc) return send(req, res, 404, JSON.stringify({ error: 'Unknown league' }), MIME['.json']);
      if (req.method === 'POST') {
        const body = await readJson(req).catch(() => null);
        if (!body) return send(req, res, 400, JSON.stringify({ error: 'Expected a small JSON body' }), MIME['.json']);
        const r = body.remove ? removeChallenge(body, lc.leagueId) : recordChallenge(body, lc.leagueId);
        if (r.error) return send(req, res, 400, JSON.stringify(r), MIME['.json']);
      }
      const s = store(lc).snap || (await getSnapshot(false, lc));
      const record = scoreChallenges(s, lc.leagueId);
      if (store(lc).snap) store(lc).snap.challengeRecord = record;
      return send(req, res, 200, JSON.stringify({ record }), MIME['.json']);
    }
    if (url.pathname === '/api/news') {
      const pid = url.searchParams.get('pid');
      const lc = (await leagueCfg(url)) || cfg;
      const s = store(lc).snap || (await getSnapshot(false, lc));
      // Any NFL player can be looked up, not only the snapshot's set: a backup who just got
      // the job is exactly who you search for.
      const p = s?.players?.[pid] || (pid ? (await S.slimPlayers().catch(() => ({})))[pid] : null);
      if (!p) return send(req, res, 404, JSON.stringify({ error: 'Unknown player' }), MIME['.json']);
      const now = Date.now();
      const last = newsHits.get(pid) || 0;
      newsWindow = newsWindow.filter((t) => now - t < 60000);
      if (now - last < 5000 || newsWindow.length >= 30) {
        return send(req, res, 429, JSON.stringify({ error: 'News lookup is rate limited. Try again in a few seconds.' }), MIME['.json']);
      }
      newsHits.set(pid, now);
      newsWindow.push(now);
      const r = await fetchPlayerNews([{ id: pid, n: p.n, pos: p.pos, team: p.team, hot: true }], { force: true });
      const items = (r.items || []).filter((x) => x.pid === pid);
      return send(req, res, 200, JSON.stringify({ pid, items, diag: r.diag, perPlayer: r.perPlayer }), MIME['.json']);
    }
    if (url.pathname === '/api/players') {
      const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
      if (q.length < 3) return send(req, res, 400, JSON.stringify({ error: 'Type at least 3 letters' }), MIME['.json']);
      const slim = await S.slimPlayers();
      const players = Object.values(slim)
        .filter((p) => p.n && p.n.toLowerCase().includes(q))
        .sort((a, b) => (a.team ? 0 : 1) - (b.team ? 0 : 1) || (a.rank ?? 1e9) - (b.rank ?? 1e9))
        .slice(0, 8)
        .map((p) => ({ id: p.id, n: p.n, pos: p.pos, team: p.team }));
      return send(req, res, 200, JSON.stringify({ players }), MIME['.json']);
    }
    if (url.pathname.startsWith('/api/draft/')) {
      const r = await draftLive.handle(url, cfg);
      return send(req, res, r.status, JSON.stringify(r.body), MIME['.json']);
    }
    if (url.pathname === '/api/health') return send(req, res, 200, JSON.stringify({ ok: true, snapshotAgeMs: homeStore().snap ? Date.now() - homeStore().snapAt : null }), MIME['.json']);

    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.join(PUBLIC, path.normalize(rel));
    if (!file.startsWith(PUBLIC)) return send(req, res, 403, 'Forbidden', 'text/plain');
    const data = await fs.promises.readFile(file).catch(() => null);
    if (!data) return send(req, res, 404, 'Not found', 'text/plain');
    send(req, res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
  } catch (err) {
    console.error(err);
    send(req, res, 502, JSON.stringify({ error: String(err.message || err) }), MIME['.json']);
  }
});

const port = process.env.PORT || cfg.port;
server.listen(port, () => {
  console.log(`Roster monitor running at http://localhost:${port}${auth.enabled ? " (password on)" : ""}`);
  getSnapshot().then((s) => console.log(`Warm snapshot ready in ${s.meta.buildMs}ms`)).catch((e) => console.error('Warm-up failed:', e.message));
  // With alerts on, rebuild even when nobody has the site open: every 5 minutes around kickoffs
  // ("lineup locks soon": Saturday and Christmas games, inactive starters) and every 30 minutes
  // otherwise (alerts.everyMin), so injury and depth-chart changes reach your phone overnight.
  if (cfg.alerts && (cfg.alerts.ntfy || cfg.alerts.webhook)) {
    setInterval(() => {
      const h = homeStore();
      if (refreshDue(h.snap, h.snapAt, Date.now(), cfg.alerts.everyMin ?? undefined)) getSnapshot().catch(() => {});
    }, 5 * 60000).unref();
  }
  getHistory().then((h) => console.log(`History ready: ${h.seasons.map((s) => s.season).join(', ')}`)).catch((e) => console.error('History failed:', e.message));
});
