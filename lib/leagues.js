// Multi-league support: which Sleeper leagues the site can show, and the per-league config each
// snapshot is built with.
//
// The home league is config.json's leagueId (alerts, the calls log and background refreshes stay
// on it). Other leagues come from two places:
//   - config.json "leagues": [{ "id": "...", "rosterId": 3, "name": "Work league", "mode": "redraft" }]
//   - every league `username` is in this NFL season on Sleeper (turn off with "discoverLeagues": false)
// Only leagues on this list can be loaded, so the server never builds snapshots for arbitrary ids.
const S = require('./sources');

const HOUR = 3600 * 1000;
const MODES = ['redraft', 'dynasty'];

// Sleeper league type: 0 redraft, 1 keeper, 2 dynasty. A keeper league keeps one or two players,
// so most of its value is this season: it starts in redraft mode (the toggle switches it).
function defaultMode(type) {
  return Number(type) === 2 ? 'dynasty' : 'redraft';
}
const typeName = (type) => (type == null ? null : { 0: 'redraft', 1: 'keeper', 2: 'dynasty' }[Number(type)] || null);

function entry(l, extra = {}) {
  const type = l.settings?.type ?? l.type ?? null;
  return {
    id: String(l.league_id ?? l.id),
    name: l.name || null,
    season: l.season ? String(l.season) : null,
    type: typeName(type),
    mode: MODES.includes(l.mode) ? l.mode : defaultMode(type),
    teams: l.total_rosters ?? l.settings?.num_teams ?? null,
    waivers: l.settings ? (l.settings.waiver_type === 2 ? 'faab' : 'priority') : null,
    ...extra,
  };
}

// Pure merge (tested): home first, then configured leagues, then discovered ones; one row per id.
// Configured fields (rosterId, name, mode) win over what Sleeper says.
function mergeLeagues({ homeId, homeRosterId, configured = [], discovered = [], homeLeague = null }) {
  const out = [];
  const byId = new Map();
  const put = (row) => {
    if (!row.id || row.id === 'undefined') return;
    const cur = byId.get(row.id);
    if (cur) {
      for (const [k, v] of Object.entries(row)) if (cur[k] == null && v != null) cur[k] = v;
      return;
    }
    byId.set(row.id, row);
    out.push(row);
  };
  if (homeId) put({ ...entry(homeLeague || { league_id: homeId }), rosterId: homeRosterId ?? null, home: true });
  for (const c of configured) {
    const id = String(c.id ?? c.leagueId ?? '');
    if (!id) continue;
    const row = entry({ league_id: id, name: c.name, mode: c.mode });
    row.rosterId = c.rosterId ?? null;
    row.configured = true;
    if (!MODES.includes(c.mode)) row.mode = null; // fill from Sleeper below
    put(row);
  }
  for (const l of discovered) put({ ...entry(l), rosterId: null, discovered: true });
  // configured rows that Sleeper also listed: take its name/type/mode where config left them blank
  for (const r of out) {
    const d = discovered.find((l) => String(l.league_id) === r.id) || (r.home ? homeLeague : null);
    if (!d) continue;
    const e = entry(d);
    r.name ||= e.name;
    r.type ||= e.type;
    r.season ||= e.season;
    r.teams ??= e.teams;
    r.waivers ||= e.waivers;
    if (!r.mode) r.mode = e.mode;
  }
  for (const r of out) r.mode ||= 'redraft';
  return out;
}

async function listLeagues(cfg) {
  const homeLeague = cfg.leagueId ? await S.memo('lgmeta:' + cfg.leagueId, 12 * HOUR, () => S.sleeper(`/league/${cfg.leagueId}`)).catch(() => null) : null;
  let discovered = [];
  if (cfg.username && cfg.discoverLeagues !== false) {
    try {
      const user = await S.memo('user:' + cfg.username, 12 * HOUR, () => S.sleeper(`/user/${encodeURIComponent(cfg.username)}`));
      const state = await S.memo('state:nfl', HOUR, () => S.sleeper('/state/nfl'));
      const season = state.league_season || state.season;
      if (user?.user_id && season) discovered = (await S.memo(`userleagues:${user.user_id}:${season}`, 30 * 60 * 1000, () => S.sleeper(`/user/${user.user_id}/leagues/nfl/${season}`))) || [];
    } catch {
      discovered = []; // Sleeper down: the configured leagues still work
    }
  }
  return mergeLeagues({ homeId: cfg.leagueId, homeRosterId: cfg.defaultRosterId, configured: cfg.leagues || [], discovered, homeLeague });
}

// The config a snapshot for league `id` is built with, or null when that league is not on the list.
function configFor(cfg, list, id) {
  if (!id || id === cfg.leagueId) return cfg;
  const row = list.find((l) => l.id === String(id));
  if (!row) return null;
  return { ...cfg, leagueId: row.id, defaultRosterId: row.rosterId ?? null, home: false };
}

module.exports = { listLeagues, mergeLeagues, configFor, defaultMode, MODES };
