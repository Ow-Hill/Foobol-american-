// League-adjusted player values.
// points/game (blend of projection + recent form) x games left (byes) x health,
// measured against replacement level for THIS league: its scoring, its lineup slots, its 10 teams.
import { avg, sum } from './util.js';
import { rosHealth, xpGame, VALUE_USAGE_WEIGHT, NEXT4, BUY_SELL_GAP, PICK_POINTS, keepShare, ROS_CONSENSUS, rosPoints, TRADE_CURVE } from './fitted.js';

// How much a playoff week counts next to a regular-season week for a team certain to be in it.
// Three games decide the title; a judgment, not a fitted number.
const PLAYOFF_WEEK_WEIGHT = 1.5;

// Dynasty mode: a player is also worth his next three seasons. Each later season keeps the share
// of value players of his position and age kept in this league's history (keepShare, E15), chained
// year to year, and counts a fifth less for the wait. Young players in their first two seasons
// do not regress in the model (judgment: E15 measured established 9+ point players only), and the
// trade market's dynasty value, where loaded, gets a 30% say (judgment).
export const DYNASTY = { years: 3, discount: 0.8, rookieExp: 1, rookieKeep: 1.0, marketWeight: 0.3 };

export function buildValues(M) {
  const { snap, W, L } = M;
  const mode = M.mode === 'dynasty' ? 'dynasty' : 'redraft';
  // last fantasy week: this league's own bracket (3 rounds for 6 teams, 2 for 4, longer with two-week rounds)
  const finalWeek = Math.max(...(snap.meta.playoffWeeks?.length ? snap.meta.playoffWeeks : [L.settings.playoff_week_start + 2]));
  const regEnd = L.settings.playoff_week_start - 1;
  // Weeks 15-17 only matter to a team that gets there: weight them by that team's playoff chance.
  // (They used to count 0.6 for everyone, contender or not.)
  const weeksCache = {};
  let oddsCache;
  const playoffChance = (rid) => {
    if (oddsCache === undefined) {
      try {
        oddsCache = M.odds();
      } catch {
        oddsCache = null;
      }
    }
    return oddsCache?.[rid]?.playoff ?? 0.4;
  };
  const weeksFor = (rid = M.me.id) => {
    if (weeksCache[rid]) return weeksCache[rid];
    const pw = PLAYOFF_WEEK_WEIGHT * playoffChance(rid);
    const out = [];
    for (let wk = W; wk <= finalWeek; wk++) out.push({ wk, w: wk <= regEnd ? 1 : pw });
    return (weeksCache[rid] = out);
  };
  const weeks = weeksFor(M.me.id);

  const gamesCache = {};
  const games = (team, rid = M.me.id) => {
    if (!team) return 0;
    return (gamesCache[team + '|' + rid] ??= sum(weeksFor(rid).map((x) => (M.isBye(team, x.wk) ? 0 : x.w))));
  };
  // Team games missed in a row up to now (from the last six weeks of results in the snapshot).
  const missedGames = (pid) => {
    const p = M.P(pid);
    const res = snap.results || {};
    const played = new Set((p.hist || []).map((h) => h.w));
    let k = 0;
    for (let wk = W - 1; wk >= 1 && res[wk]; wk--) {
      if (!res[wk][p.team]) continue; // bye
      if (played.has(wk)) break;
      k++;
    }
    return k;
  };
  // Share of the remaining games he is likely to play, times how he scores when back (backtest E11).
  const avail = (pid) => {
    const p = M.P(pid);
    return p.eff ? rosHealth(p.eff, missedGames(pid)) : 1;
  };
  // Points his volume normally produces, per game: targets, air yards on catches, carries and
  // red-zone work, without touchdown and after-the-catch luck (null without that detail).
  const usagePpg = (pid, n = 99) => {
    const p = M.P(pid);
    const h = (p.hist || []).slice(-n);
    if (!h.length || !h.some((x) => x.air !== undefined || x.passAtt !== undefined)) return null;
    const v = h.map((x) => xpGame(p.pos, x)).filter((x) => x != null);
    return v.length ? avg(v) : null;
  };

  // Position peaks from the ff-ml-projections methodology; RBs decline faster after theirs.
  const PEAK = { QB: 30.5, RB: 24.5, WR: 27, TE: 27.5, K: 30, DEF: 99 };
  const ageFactor = (pos, age) => {
    if (!age || pos === 'K' || pos === 'DEF') return 1;
    const d = age - (PEAK[pos] || 27);
    return d > 0 ? Math.max(0.5, 1 - (pos === 'RB' ? 0.07 : 0.04) * d) : Math.min(1.1, 1 + 0.02 * Math.min(3, -d));
  };
  // typical starter ppg by position: prior for players with little history
  const prior = {};
  for (const pos of ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']) {
    const xs = Object.values(snap.players).filter((p) => p.pos === pos && p.own != null && p.proj?.pts > 0).map((p) => p.proj.pts);
    prior[pos] = xs.length ? sum(xs) / xs.length : 8;
  }
  const rawPpg = {};
  function ppgRaw(pid) {
    const p = M.P(pid);
    if (p.missing) return 0;
    const proj = p.proj > 0 && p.effSev < 3 ? p.proj : 0;
    const g = p.gp || 0;
    let hist = null;
    if (g > 0) hist = g >= 4 && p.ppg3 != null ? 0.5 * p.ppg3 + 0.5 * p.ppg : p.ppg;
    let est;
    if (hist != null && proj > 0) {
      // shrink small samples toward the projection (opportunity-adjusted prior), then keep some projection weight
      const w = g / (g + 3);
      est = 0.65 * (w * hist + (1 - w) * proj) + 0.35 * proj;
    } else if (hist != null) {
      est = (g * hist + 3 * (prior[p.pos] || 8)) / (g + 3);
    } else est = proj;
    // Half results, half usage: this beat the results-only blend at every position on 2025 (E11).
    const xp = g >= 3 ? usagePpg(pid) : null;
    if (xp != null && est) est = (1 - VALUE_USAGE_WEIGHT) * est + VALUE_USAGE_WEIGHT * xp;
    return est || 0;
  }
  // hard sanity bound: nobody projects past 110% of the best established player at his position
  const cap = {};
  for (const p of Object.values(snap.players)) {
    const q = M.P(p.id);
    if (!q.missing && (q.gp || 0) >= 4) cap[q.pos] = Math.max(cap[q.pos] || 0, ppgRaw(p.id));
  }
  function ppg(pid) {
    if (rawPpg[pid] != null) return rawPpg[pid];
    const p = M.P(pid);
    let v = ppgRaw(pid);
    if (cap[p.pos]) v = Math.min(v, cap[p.pos] * 1.1);
    // Blend with the experts' rest-of-season rank where that beat the site alone (E19). Healthy
    // players only: an injured player's health is priced separately, and the experts' rank
    // already reflects the injury.
    const w = ROS_CONSENSUS.weight[p.pos];
    const sp = snap.players[pid];
    if (w != null && M.expertsFit !== false && sp?.ros && !p.eff && v > 0) {
      const r = rosPoints(p.pos, sp.ros.ecr);
      if (r != null) v = w * v + (1 - w) * r;
    }
    return (rawPpg[pid] = v);
  }

  // replacement level: fill every team's starting slots league-wide, replacement = best player left
  const POS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
  const nTeams = M.teams.length;
  const slotCount = {};
  let flexSlots = 0;
  for (const s of M.slotNames) {
    if (POS.includes(s)) slotCount[s] = (slotCount[s] || 0) + 1;
    else flexSlots++;
  }
  const byPos = {};
  const all = Object.values(snap.players).filter((p) => !M.P(p.id).missing);
  for (const pos of POS) byPos[pos] = all.filter((p) => p.pos === pos).map((p) => ({ id: p.id, v: ppg(p.id) })).sort((a, b) => b.v - a.v);
  const taken = {};
  for (const pos of POS) taken[pos] = (slotCount[pos] || 0) * nTeams;
  const flexPool = [];
  for (const pos of ['RB', 'WR', 'TE']) byPos[pos].slice(taken[pos]).forEach((x) => flexPool.push({ ...x, pos }));
  flexPool.sort((a, b) => b.v - a.v).slice(0, flexSlots * nTeams).forEach((x) => taken[x.pos]++);
  const rep = {};
  for (const pos of POS) rep[pos] = byPos[pos][taken[pos]]?.v ?? 0;

  const rows = [];
  for (const p of all) {
    const g = games(p.team);
    const a = avail(p.id);
    const pg = ppg(p.id);
    const ros = pg * g * a;
    const vorp = Math.max(0, (pg - (rep[p.pos] || 0)) * g * a);
    rows.push({ pid: p.id, pos: p.pos, ppg: pg, games: g, avail: a, ros, vorp });
  }
  const maxV = Math.max(...rows.map((r) => r.vorp), 1);
  rows.forEach((r) => (r.value = Math.round((r.vorp / maxV) * 1000) / 10));
  rows.sort((a, b) => b.vorp - a.vorp);
  const by = {};
  rows.forEach((r, i) => ((r.rank = i + 1), (by[r.pid] = r)));
  const posCount = {};
  rows.forEach((r) => ((posCount[r.pos] = (posCount[r.pos] || 0) + 1), (r.posRank = posCount[r.pos])));

  // ---- dynasty value: this season plus the next three ----
  const seasonWk = L.settings.playoff_week_start - 1;
  const futureOf = (pid, r) => {
    const p = M.P(pid);
    let keep = 1;
    const out = [];
    for (let y = 1; y <= DYNASTY.years; y++) {
      const age = p.age ? p.age + y - 1 : null;
      const young = (p.exp ?? 9) + y - 1 <= DYNASTY.rookieExp;
      keep *= young ? DYNASTY.rookieKeep : keepShare(p.pos, age);
      out.push(Math.max(0, r.ppg * keep - (rep[r.pos] || 0)) * seasonWk * DYNASTY.discount ** y);
    }
    return out;
  };
  for (const r of rows) {
    r.future = futureOf(r.pid, r);
    r.dynVorp = r.vorp + sum(r.future);
  }
  const maxD = Math.max(...rows.map((r) => r.dynVorp), 1);
  for (const r of rows) {
    const site = (r.dynVorp / maxD) * 100;
    const mk = snap.players[r.pid]?.mktD?.v;
    r.dynSite = Math.round(site * 10) / 10;
    r.dyn = Math.round((mk != null ? (1 - DYNASTY.marketWeight) * site + DYNASTY.marketWeight * mk : site) * 10) / 10;
  }
  const dynRank = {};
  [...rows].sort((a, b) => b.dyn - a.dyn).forEach((r, i) => (dynRank[r.pid] = i + 1));
  // the value every decision uses: rest of season in redraft, dynasty value in dynasty
  const mv = (pid) => (mode === 'dynasty' ? by[pid]?.dyn ?? 0 : by[pid]?.value ?? 0);

  // Buy / hold / sell: is he scoring above or below what his volume supports? (backtest E12)
  function signal(pid) {
    const p = M.P(pid);
    const m = NEXT4[p.pos];
    const last = (p.hist || []).slice(-4);
    if (!m || last.length < 4 || !last.some((x) => x.air !== undefined || x.passAtt !== undefined)) return null;
    const T = avg(last.map((h) => h.pts));
    const X = avg(last.map((h) => xpGame(p.pos, h)));
    if (T < 6 && X < 6) return null;
    const next = m.a + m.t * T + m.x * X;
    const gap = T - X;
    const tag = gap >= BUY_SELL_GAP ? 'Sell' : gap <= -BUY_SELL_GAP ? 'Buy' : 'Hold';
    // X is what his targets, air yards on catches, carries and red-zone work normally produce.
    // What it leaves out is the noisy part: touchdowns and yards after the catch.
    const basis = `his targets, air yards and red-zone work normally produce ${X.toFixed(1)}`;
    const why = tag === 'Sell'
      ? `Scoring ${T.toFixed(1)} a game where ${basis}; the difference is mostly touchdowns and long gains. Players this far above gave back about 4 a game over the next month; expect about ${next.toFixed(1)}.`
      : tag === 'Buy'
        ? `Scoring ${T.toFixed(1)} a game where ${basis}. Players this far below gained 1-4 a game over the next month; expect about ${next.toFixed(1)}.`
        : `Scoring ${T.toFixed(1)} a game, in line with his volume (${X.toFixed(1)}). Expect about ${next.toFixed(1)} over the next month.`;
    return { tag, last4: T, usage: X, next, gap, why };
  }
  // Draft picks and keepers, in the same 0-100 units as player values. A pick is next season's
  // points above replacement from this league's own drafts (E15), discounted a fifth for the wait.
  const PICK_DISCOUNT = 0.8;
  const seasonWeeks = regEnd; // regular-season weeks a pick or keeper helps in next year
  // picks sit on the same scale as the mode's values (dynasty values have a larger top)
  const toValue = (pointsAboveRep) => Math.round((pointsAboveRep / (mode === 'dynasty' ? maxD : maxV)) * 1000) / 10;
  // PICK_POINTS was measured in a 10-team league. With another team count, a round's picks sit at
  // different overall picks: price each round at the 10-team round its middle pick falls in
  // (12 teams: round 1 is picks 1-12, middle 6.5, about round 1.1 of a 10-team draft).
  const pickPoints = (round) => {
    const eq = ((round - 1) * nTeams + (nTeams + 1) / 2 - 5.5) / 10 + 1;
    const at = (r) => (r <= 3 ? PICK_POINTS[r] : 0);
    if (eq <= 1) return Math.min(PICK_POINTS[1] * 1.3, PICK_POINTS[1] + (1 - eq) * (PICK_POINTS[1] - PICK_POINTS[2]));
    if (eq >= 4) return 0;
    const lo = Math.floor(eq);
    return at(lo) + (eq - lo) * (at(lo + 1) - at(lo));
  };
  const pickValue = (round) => toValue(pickPoints(round) * PICK_DISCOUNT);
  // A keeper is worth what he should score above replacement next year (age-adjusted), less the
  // first-round pick he takes the place of.
  function keeperValue(pid) {
    const p = M.P(pid);
    const r = by[pid];
    const first = pickPoints(1);
    if (!r || !first) return null;
    const next = Math.max(0, r.ppg * keepShare(p.pos, p.age) - (rep[p.pos] || 0)) * seasonWeeks;
    return { points: Math.round(next), share: keepShare(p.pos, p.age), net: Math.round(next - first), value: toValue(Math.max(0, next - first) * PICK_DISCOUNT) };
  }

  // Trade value: league-adjusted value on the fitted curve plus a small credit for useful but
  // replaceable starters (TRADE_CURVE, E21).
  const tvOf = (pid, curve = TRADE_CURVE, v = mv(pid)) => {
    return 100 * Math.pow(v / 100, curve.k) + curve.ppgCredit * (by[pid]?.ppg ?? 0);
  };

  // Trade-market value (Dynasty Dealer, real Sleeper trades), 0-100, in the mode's format; null when not loaded.
  const mkt = (pid) => (mode === 'dynasty' ? snap.players[pid]?.mktD ?? snap.players[pid]?.mkt : snap.players[pid]?.mkt)?.v ?? null;
  const V = {
    mode, rows, by, rep, games, finalWeek, weeksFor,
    rosRank: (pid) => snap.players[pid]?.ros?.ecr ?? null,
    market: mkt,
    marketSum: (ids) => (ids.some((id) => mkt(id) != null) ? sum(ids.map((id) => mkt(id) ?? 0)) : null),
    // dynasty value (0-100) whatever the mode, its rank, and the mode's own value
    dyn: (pid) => by[pid]?.dyn ?? 0,
    dynRank: (pid) => dynRank[pid] ?? null,
    future: (pid) => by[pid]?.future ?? [],
    mv,
    label: mode === 'dynasty' ? 'Dynasty value' : 'Rest-of-season value',
    marketSource: () => snap.meta?.market || null,
    rosExperts: (pid) => (snap.players[pid]?.ros ? rosPoints(M.P(pid).pos, snap.players[pid].ros.ecr) : null), missedGames, usagePpg, signal, pickValue, keeperValue, playoffChance,
    ppg: (pid) => by[pid]?.ppg ?? ppg(pid),
    avail,
    value: (pid) => by[pid]?.value ?? 0,
    // trade value: the mode's value on the trade curve plus a small credit for useful-but-replaceable starters
    tv: (pid) => tvOf(pid),
    tvCurve: tvOf,
    vorp: (pid) => by[pid]?.vorp ?? 0,
    ros: (pid) => by[pid]?.ros ?? 0,
    rank: (pid) => by[pid]?.rank ?? null,
    posRank: (pid) => by[pid]?.posRank ?? null,
    typical(t, extra = [], remove = []) {
      const l = M.lineup(t);
      const rm = new Set(remove);
      const ids = l.active.filter((id) => !rm.has(id)).concat(extra);
      return M.solve(ids, { v: (id) => ppg(id) * avail(id), can: (id) => !M.P(id).missing }).total;
    },
    weeks, pickPoints,
    ageFactor: (pid) => ageFactor(M.P(pid).pos, M.P(pid).age),
    // trade value under a horizon: win-now / balanced / future. "Future" weights a player by the
    // share of his value players of his position and age kept the next season (E15); K and DEF
    // fall back to the age curve.
    tvH(pid, h = 'now') {
      if (h === 'dynasty') return tvOf(pid, TRADE_CURVE, by[pid]?.dyn ?? 0);
      const base = tvOf(pid, TRADE_CURVE, by[pid]?.value ?? 0);
      const p = M.P(pid);
      const k = ['QB', 'RB', 'WR', 'TE'].includes(p.pos) ? keepShare(p.pos, p.age) : ageFactor(p.pos, p.age);
      return h === 'future' ? base * k : h === 'balanced' ? base * (1 + k) / 2 : base;
    },
    tsumH: (ids, h = 'now') => sum(ids.map((id) => V.tvH(id, h))),
    // best lineup (slots) from the typical healthy roster, with players added/removed
    lineup(t, extra = [], remove = []) {
      const l = M.lineup(t);
      const rm = new Set(remove);
      const ids = l.active.filter((id) => !rm.has(id)).concat(extra);
      return M.solve(ids, { v: (id) => ppg(id) * avail(id), can: (id) => !M.P(id).missing });
    },
    // Points for one future week. Skill players use points per game x health (the rest-of-season
    // estimate the backtest measured, E11); the backtest found no matchup signal beyond it for them.
    // Kickers and defenses are matchup-driven, so they use Sleeper's projection for that week when
    // there is one. This week is this week's projection.
    weekPts(pid, wk) {
      const p = M.P(pid);
      if (p.missing || M.isBye(p.team, wk)) return 0;
      if (wk === W) return M.val(pid);
      if (p.effSev >= 4 && p.eff === 'IR') return 0;
      const wkProj = wk === W + 1 ? p.projNext : p.ahead?.[wk];
      if ((p.pos === 'K' || p.pos === 'DEF') && wkProj != null) return wkProj * avail(pid);
      return ppg(pid) * avail(pid);
    },
    // best legal lineup for one future week from a team's active roster (plus/minus players)
    weekPlan(t, wk, extra = [], remove = []) {
      const l = M.lineup(t);
      const rm = new Set(remove);
      const ids = l.active.filter((id) => !rm.has(id)).concat(extra);
      return M.solve(ids, { v: (id) => V.weekPts(id, wk), can: (id) => V.weekPts(id, wk) > 0 });
    },
    // points over the rest of the season: best lineup each remaining week, byes removed, playoff weeks discounted
    rosLineup(t, extra = [], remove = []) {
      const l = M.lineup(t);
      const rm = new Set(remove);
      const ids = l.active.filter((id) => !rm.has(id)).concat(extra);
      let tot = 0;
      for (const { wk, w } of weeksFor(t.id)) {
        const ok = ids.filter((id) => !M.isBye(M.P(id).team, wk));
        tot += w * M.solve(ok, { v: (id) => ppg(id) * avail(id), can: (id) => !M.P(id).missing }).total;
      }
      return tot;
    },
    // best lineup each remaining week: this week from this week's projections, later weeks from
    // points per game x health, byes removed. { week: points }
    weekly(t, extra = [], remove = []) {
      const l = M.lineup(t);
      const rm = new Set(remove);
      const ids = l.active.filter((id) => !rm.has(id)).concat(extra);
      const out = {};
      for (const { wk } of weeksFor(t.id)) {
        const ok = ids.filter((id) => !M.isBye(M.P(id).team, wk));
        out[wk] = wk === W
          ? M.solve(ok, { v: (id) => M.val(id), can: (id) => M.canStartNow(id) }).total
          : M.solve(ok, { v: (id) => ppg(id) * avail(id), can: (id) => !M.P(id).missing }).total;
      }
      return out;
    },
    sum: (ids) => sum(ids.map((id) => mv(id))),
    tsum: (ids) => sum(ids.map((id) => tvOf(id))),
  };
  return V;
}
