// The selected league's format, read from its Sleeper settings, so pages describe THIS league
// (any league on the switcher) instead of assuming James Cook Lovers: team count, starting slots,
// scoring (PPR level, TE premium, passing TDs, first-down bonuses), kicker and defense scoring,
// playoff bracket, keepers and waivers. Pure: tested on fixtures.

// Playoff bracket for a field of `teams`: rounds to a champion, and how many top seeds skip round 1.
// 6 teams: 3 rounds, 2 byes (Sleeper's default); 4: 2 rounds, none; 8: 3 rounds, none.
export function bracketShape(teams) {
  const t = Math.max(2, Number(teams) || 6);
  const rounds = Math.ceil(Math.log2(t));
  return { teams: t, rounds, byes: 2 ** rounds - t };
}

const FLEX_NAME = { FLEX: 'FLEX', WRRB_FLEX: 'RB/WR flex', REC_FLEX: 'WR/TE flex', SUPER_FLEX: 'Superflex', IDP_FLEX: 'IDP flex' };
const NON_STARTER = new Set(['BN', 'IR', 'TAXI']);
const num = (x) => (Number.isInteger(x) ? String(x) : String(Math.round(x * 100) / 100));
const sgn = (x) => (x > 0 ? '+' : x < 0 ? '−' : '') + num(Math.abs(x));

// "QB, 2 RB, 2 WR, TE, 2 FLEX, K, DEF"
export function slotText(rosterPositions = []) {
  const starters = rosterPositions.filter((s) => !NON_STARTER.has(s));
  const order = [];
  const n = {};
  for (const s of starters) {
    if (!n[s]) order.push(s);
    n[s] = (n[s] || 0) + 1;
  }
  return order.map((s) => (n[s] > 1 ? `${n[s]} ` : '') + (FLEX_NAME[s] || s)).join(', ');
}

export function pprLabel(rec) {
  const r = Number(rec) || 0;
  return r >= 1 ? (r > 1 ? `${num(r)} PPR` : 'PPR') : r >= 0.5 ? (r > 0.5 ? `${num(r)} PPR` : 'Half PPR') : r > 0 ? `${num(r)} PPR` : 'Standard (no PPR)';
}

// Points-allowed tiers a defense is paid, e.g. "+10 for a shutout, −4 at 35+ allowed"
export function defText(sc = {}) {
  const parts = [];
  if (sc.pts_allow_0) parts.push(`${sgn(sc.pts_allow_0)} for a shutout`);
  if (sc.pts_allow_35p) parts.push(`${sgn(sc.pts_allow_35p)} at 35+ allowed`);
  else if (sc.pts_allow_28_34) parts.push(`${sgn(sc.pts_allow_28_34)} at 28–34 allowed`);
  const big = ['sack', 'int', 'def_td'].filter((k) => sc[k]).map((k) => `${num(sc[k])} a ${k === 'def_td' ? 'TD' : k === 'int' ? 'pick' : 'sack'}`);
  return { text: parts.join(', '), extras: big.join(', '), pointsAllowedMatters: Math.abs(sc.pts_allow_0 || 0) + Math.abs(sc.pts_allow_35p || 0) >= 8 };
}

// Field-goal distance scoring, e.g. "3/4/5 for 40+/50+/60+"
export function kText(sc = {}) {
  const tiers = [];
  const add = (k, label) => sc[k] != null && sc[k] !== 0 && tiers.push([label, sc[k]]);
  // short kicks usually pay the same as 30–39 yards: then the first tier is "under 40"
  add('fgm_30_39', sc.fgm_20_29 != null && sc.fgm_20_29 === sc.fgm_30_39 ? 'under 40' : '30+');
  add('fgm_40_49', '40+');
  if (sc.fgm_50_59 != null) add('fgm_50_59', '50+');
  else add('fgm_50p', '50+');
  add('fgm_60p', '60+');
  if (!tiers.length) return { text: '', longBonus: false };
  const longBonus = tiers.length >= 2 && tiers[tiers.length - 1][1] > tiers[0][1];
  return { text: `${tiers.map((t) => num(t[1])).join('/')} for ${tiers.map((t) => t[0]).join('/')}`, longBonus };
}

export function leagueFormat(M) {
  const s = M.L.settings || {};
  const sc = M.L.scoring || {};
  const rp = M.L.rosterPositions || [];
  const starters = rp.filter((x) => !NON_STARTER.has(x));
  const qbSlots = starters.filter((x) => x === 'QB').length;
  const superflex = starters.includes('SUPER_FLEX') || qbSlots >= 2;
  const rec = Number(sc.rec) || 0;
  const teP = Number(sc.bonus_rec_te) || 0;
  const passTd = Number(sc.pass_td ?? 4);
  const firstDowns = (Number(sc.rush_fd) || 0) + (Number(sc.rec_fd) || 0) > 0;
  const typeName = { 0: 'Redraft', 1: 'Keeper', 2: 'Dynasty' }[Number(s.type)] || null;
  // max_keepers missing (old snapshot or fixture): assume the keeper setup this site was built for
  const keepers = Number(s.type) === 2 ? 'all' : s.max_keepers == null ? 1 : Number(s.max_keepers) || 0;
  const start = Number(s.playoff_week_start) || 15;
  const B = bracketShape(s.playoff_teams);
  const waivers = Number(s.waiver_type) === 2 ? `FAAB ($${s.waiver_budget || 100})` : Number(s.waiver_type) === 1 ? 'reverse-standings priority' : 'rolling priority';
  const scoringBits = [pprLabel(rec)];
  if (teP) scoringBits.push(`TE premium ${sgn(teP)}`);
  if (passTd !== 4) scoringBits.push(`${num(passTd)}-pt passing TD`);
  if (firstDowns) scoringBits.push('first-down bonuses');
  if (superflex) scoringBits.push(qbSlots >= 2 ? '2QB' : 'Superflex');
  return {
    teams: M.teams.length,
    slots: slotText(rp),
    starters,
    superflex,
    qbSlots,
    rec,
    ppr: pprLabel(rec),
    tePremium: teP,
    passTd,
    firstDowns,
    scoring: scoringBits.join(' · '),
    def: defText(sc),
    k: kText(sc),
    type: typeName,
    keepers,
    // two-week rounds (Sleeper playoff_round_type 1: final only, 2: every round) stretch the calendar
    playoff: (() => {
      const rt = Number(s.playoff_round_type) || 0;
      const span = rt === 2 ? 2 * B.rounds : B.rounds + (rt === 1 ? 1 : 0);
      return { start, end: start + span - 1, weeks: Array.from({ length: span }, (_, i) => start + i), roundType: rt, ...B };
    })(),
    regEnd: start - 1,
    deadlineWeek: Number(s.trade_deadline) || null,
    waivers,
    mode: M.mode === 'dynasty' ? 'dynasty' : 'redraft',
    summary: [`${M.teams.length} teams`, typeName, ...scoringBits].filter(Boolean).join(' · '),
  };
}

// "Weeks 15–17" for this league's playoff weeks
export const playoffSpan = (F) => (F.playoff.weeks.length > 1 ? `Weeks ${F.playoff.start}–${F.playoff.end}` : `Week ${F.playoff.start}`);
