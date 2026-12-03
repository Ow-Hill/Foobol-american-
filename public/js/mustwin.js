// Must-win plan: the last regular-season weeks when you are fighting for a playoff spot.
// Pure functions over the model (M) so they can be tested without a browser.
//
// The idea: a point is worth a different amount each week. A point in a game that decides your
// playoff spot is worth more than one in a game that barely moves it. So every move here is scored
// the same way:
//   points it adds to a week's lineup -> change in that week's win chance (WIN.lineupSd)
//   -> change in your playoff odds (that week's leverage: odds if you win minus odds if you lose).
// Blocking a free agent from your opponent is scored the same way, from their side.

export const PUSH_WEEKS = 2; // this week and next
export const MOVE_MIN = 0.003; // moves worth less than 0.3 points of playoff odds are left out
export const SCAN_MAX = 120; // free agents scanned (by points over the two weeks)

// The weeks left in the regular season, up to PUSH_WEEKS, each with its opponent.
export function pushWeeks(M) {
  const me = M.me.id;
  const lastReg = (M.L.settings.playoff_week_start || 15) - 1;
  const out = [];
  for (let wk = M.W; wk <= lastReg && out.length < PUSH_WEEKS; wk++) {
    const ms = M.snap.matchups[wk] || [];
    const mine = ms.find((m) => m.rid === me);
    const o = mine && mine.mid != null ? ms.find((m) => m.mid === mine.mid && m.rid !== me) : null;
    out.push({ wk, opp: o ? M.teamBy[o.rid] : null });
  }
  return out;
}

// Best legal lineup total for a team in a week. This week uses this week's projections and keeps
// locked starters (as the Lineup page does); later weeks use values.js weekPlan.
function weekTotal(M, t, wk, extra = [], remove = []) {
  if (wk !== M.W) return M.V.weekPlan(t, wk, extra, remove).total;
  const l = M.lineup(t);
  const rm = new Set(remove);
  const ids = l.active.filter((id) => !rm.has(id)).concat(extra);
  const locked = l.starters.map((id) => (id && M.P(id).locked && !rm.has(id) ? id : null));
  return M.solve(ids, { can: (id) => M.canStartNow(id) && !M.P(id).locked, locked }).total;
}

// Free agents and players still in the waiver clear window after a drop.
function claimStatus(M) {
  const clearMs = (M.L.settings.waiver_clear_days ?? 2) * 86400000;
  const last = {};
  for (const t of M.snap.transactions || []) for (const pid in t.drops || {}) if (!last[pid] || t.created > last[pid]) last[pid] = t.created;
  return (pid) => {
    const at = last[pid];
    if (at && M.now - at < clearMs) return { waivers: true, until: at + clearMs };
    return { waivers: false };
  };
}

export function mustWin(M, { n = 5000 } = {}) {
  const me = M.me;
  const weeks = pushWeeks(M).filter((w) => w.opp);
  if (!weeks.length) return null;

  // playoff odds now, and with each week's game pinned to a win or a loss
  const base = M.runSim({ n });
  const odds = base.res[me.id].playoff;
  for (const w of weeks) {
    w.ifWin = M.runSim({ n, force: [{ rid: me.id, wk: w.wk, win: true }] }).res[me.id].playoff;
    w.ifLose = M.runSim({ n, force: [{ rid: me.id, wk: w.wk, win: false }] }).res[me.id].playoff;
    w.leverage = Math.max(0, w.ifWin - w.ifLose);
    w.mine = weekTotal(M, me, w.wk);
    w.theirs = weekTotal(M, w.opp, w.wk);
    w.p = M.winProb(me.id, w.opp.id, [w.mine, w.theirs]);
  }
  const all = weeks.map((w) => ({ rid: me.id, wk: w.wk }));
  const winAll = M.runSim({ n, force: all.map((f) => ({ ...f, win: true })) }).res[me.id].playoff;
  const loseAll = M.runSim({ n, force: all.map((f) => ({ ...f, win: false })) }).res[me.id].playoff;

  // win chance after adding `d` points to my side (or `-d` to theirs)
  const dWin = (w, dMine, dTheirs = 0) => M.winProb(me.id, w.opp.id, [w.mine + dMine, w.theirs + dTheirs]) - w.p;

  const status = claimStatus(M);
  const fas = Object.values(M.snap.players)
    .filter((p) => p.own == null && p.team && M.P(p.id).effSev < 3)
    .map((p) => ({ id: p.id, two: weeks.reduce((a, w) => a + (M.V.weekPts(p.id, w.wk) || 0), 0) }))
    .filter((x) => x.two > 0)
    .sort((a, b) => b.two - a.two)
    .slice(0, SCAN_MAX);

  // ---- pickups: points for me each week, net of the player I'd drop ----
  const pickups = [];
  for (const { id } of fas) {
    const drop = M.dropFor({ id });
    const rm = drop.pid ? [drop.pid] : [];
    let dOdds = 0;
    const byWeek = weeks.map((w) => {
      const gain = weekTotal(M, me, w.wk, [id], rm) - w.mine;
      const dw = dWin(w, gain);
      dOdds += dw * w.leverage;
      return { wk: w.wk, gain, dWin: dw };
    });
    if (dOdds < MOVE_MIN) continue;
    pickups.push({ id, drop, byWeek, dOdds, ...status(id) });
  }
  pickups.sort((a, b) => b.dOdds - a.dOdds);

  // ---- blocks: free agents that would help the team you play that week ----
  const blocks = [];
  for (const w of weeks) {
    for (const { id } of fas) {
      const gain = weekTotal(M, w.opp, w.wk, [id]) - w.theirs;
      if (gain < 1) continue;
      const saved = -dWin(w, 0, gain);
      const dOdds = saved * w.leverage;
      if (dOdds < MOVE_MIN) continue;
      const helpsMe = pickups.find((p) => p.id === id);
      blocks.push({ id, wk: w.wk, opp: w.opp, gain, saved, dOdds, helpsMe: helpsMe ? helpsMe.dOdds : 0, ...status(id) });
    }
  }
  blocks.sort((a, b) => b.dOdds + b.helpsMe - (a.dOdds + a.helpsMe));

  return { weeks, odds, winAll, loseAll, pickups: pickups.slice(0, 8), blocks: blocks.slice(0, 6), game: gamePlan(M), checklist: null, n };
}

// ---- this week's game plan: every starter by kickoff, with what to do before each lock ----
export function gamePlan(M) {
  const l = M.lineup(M.me);
  const rows = [];
  l.opt.slots.forEach((s) => {
    if (!s.pid) return;
    const p = M.P(s.pid);
    const kick = p.game?.date ? Date.parse(p.game.date) : null;
    const row = { pid: s.pid, slot: s.slot, kick, locked: !!p.locked, proj: M.val(s.pid), q: null, inNow: !l.starters.includes(s.pid) };
    if (p.avail === 'q') row.q = M.qCall(s.pid, s.slot);
    rows.push(row);
  });
  rows.sort((a, b) => (a.kick ?? Infinity) - (b.kick ?? Infinity));
  // Starters Sleeper shows that the best lineup benches: the swap to make before either locks.
  return { rows, changes: M.swaps() };
}

// Ordered to-do list with deadlines. `mw` is mustWin()'s result.
export function checklist(M, mw) {
  const items = [];
  const P = M.P;
  const nm = (id) => P(id).n;
  const firstKick = (ids) => {
    const t = ids.map((id) => (P(id).game?.date ? Date.parse(P(id).game.date) : Infinity)).filter((x) => x > M.now);
    return t.length ? Math.min(...t) : null;
  };
  for (const c of mw.game.changes) {
    if (!c.bench) {
      items.push({ by: firstKick([c.start]), tab: 'lineup', text: `Start ${nm(c.start)} at ${c.slot} (slot is empty or ruled out).`, sev: 'critical' });
      continue;
    }
    items.push({ by: firstKick([c.start, c.bench]), tab: 'lineup', text: `Start ${nm(c.start)} over ${nm(c.bench)} (${c.gap >= 0 ? '+' : ''}${c.gap.toFixed(1)} projected).`, sev: c.gap >= 3 ? 'critical' : 'warn', ch: `start|${c.start}|${c.bench}` });
  }
  const best = mw.pickups[0];
  if (best && best.dOdds >= 0.005) {
    const w0 = best.byWeek.find((b) => b.gain > 0.05);
    const dropTxt = best.drop.pid ? `, drop ${nm(best.drop.pid)}` : '';
    items.push({ by: null, tab: 'waivers', text: `${best.waivers ? 'Claim' : 'Add'} ${nm(best.id)}${best.waivers ? ` (on waivers until ${weekday(M, best.until)})` : ''}${dropTxt}: +${(best.dOdds * 100).toFixed(1)} pts of playoff odds${w0 ? ` (+${w0.gain.toFixed(1)} in Week ${w0.wk})` : ''}.`, sev: best.dOdds >= 0.01 ? 'critical' : 'warn', ch: `add|${best.id}|` });
  }
  const blk = mw.blocks.find((b) => b.dOdds >= 0.005 && (!best || b.id !== best.id));
  if (blk) items.push({ by: null, tab: 'mustwin', text: `Consider grabbing ${nm(blk.id)} before ${blk.opp.owner} does: he adds ${blk.gain.toFixed(1)} to their Week ${blk.wk} lineup.`, sev: 'info' });
  for (const r of mw.game.rows) {
    if (!r.q) continue;
    const q = r.q;
    if (q.swapNow && q.fb) items.push({ by: firstKick([q.fb]), tab: 'injuries', text: `${nm(r.pid)} is questionable and ${nm(q.fb)} plays before his inactives are out: start ${nm(q.fb)} unless ${nm(r.pid)} is confirmed active first.`, sev: 'critical' });
    else items.push({ by: q.inactivesAt, tab: 'injuries', text: `${nm(r.pid)} is questionable: check inactives 90 min before kickoff${q.fb ? `, fallback ${nm(q.fb)}` : ''}.`, sev: 'warn' });
  }
  // Thursday, Friday (Christmas) and Saturday games lock before the Sunday slate
  const early = mw.game.rows.filter((r) => r.kick && r.kick > M.now && ['Thu', 'Fri', 'Sat'].includes(weekday(M, r.kick, 'short')));
  if (early.length) items.push({ by: Math.min(...early.map((r) => r.kick)), tab: 'lineup', text: `Lineup check before the first game: ${early.map((r) => nm(r.pid)).join(', ')} ${early.length > 1 ? 'play' : 'plays'} before Sunday.`, sev: 'warn' });
  const next = mw.weeks[1];
  if (next) {
    const look = M.lookahead().find((r) => r.wk === next.wk);
    if (look && (look.hit.length || look.empty.length)) items.push({ by: M.nextWaiverRun(), tab: 'waivers', text: `Week ${next.wk} byes: ${look.hit.map(nm).join(', ') || 'none'}${look.empty.length ? `; empty ${look.empty.join(', ')} unless you add cover` : '; bench covers it'}. Waivers run ${M.waiverDayName()}.`, sev: look.empty.length ? 'warn' : 'info' });
  }
  // no deadline = do it now
  const order = { critical: 0, warn: 1, info: 2 };
  return items.sort((a, b) => (a.by ?? M.now) - (b.by ?? M.now) || order[a.sev] - order[b.sev]);
}

function weekday(M, ms, style = 'long') {
  try {
    return new Intl.DateTimeFormat('en-US', { weekday: style, timeZone: M.snap.meta.tz || 'America/New_York' }).format(new Date(ms));
  } catch {
    return '';
  }
}
