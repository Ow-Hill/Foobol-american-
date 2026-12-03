// Challenge the site's advice: "what about player X instead?"
//
// For any call the site makes (start this player, add this free agent, drop this player), put
// your own alternative next to it and get the same numbers the site used, side by side, a
// verdict on the same rules the site uses, what it costs to go your way, and what would have to
// change for your pick to become the site's pick. Pure and deterministic: no model calls, so the
// page, the tests and the record of who was right all agree.
//
// Kinds:
//   start  site = the player the site starts, alt = the one you would start instead (this week)
//   add    site = the free agent the site would add, alt = the one you would add instead
//   drop   site = the player the site would drop, alt = the one you would drop instead
import { BANDS, gapGroup, gapWinRate, IMPLIED_GAP_MIN } from './fitted.js';

export const KINDS = {
  start: { verb: 'Start', alt: 'start instead', window: 'this week' },
  add: { verb: 'Add', alt: 'add instead', window: 'this week, next week and the fantasy playoffs' },
  drop: { verb: 'Drop', alt: 'drop instead', window: 'this week, next week and the fantasy playoffs' },
};
// Below these gaps the two options are too close to call; the site's pick stands but going your
// way costs next to nothing. Points over the weeks that count (add, drop); value on 0-100.
export const CLOSE = { pts: 2, value: 3 };

const r1 = (v) => Math.round(v * 10) / 10;
const n1 = (v) => (Number.isFinite(v) ? v.toFixed(1) : '–');
const pct = (v) => (Number.isFinite(v) ? Math.round(v * 100) + '%' : '–');
const last = (n) => String(n || '').split(' ').slice(-1)[0];
const SKILL = ['RB', 'WR', 'TE'];
const compatible = (a, b) => a === b || (SKILL.includes(a) && SKILL.includes(b));

// Weeks a pickup or a drop is judged on: this week, next week, and each fantasy-playoff week after.
export function weeksAhead(M) {
  const po = (M.snap.meta.playoffWeeks || []).filter((wk) => wk > M.W + 1);
  return [M.W, M.W + 1, ...po];
}

// Points a player adds to my best lineup in a week if I add him / loses if I drop him.
function removeLoss(M, pid, wk) {
  const l = M.lineup(M.me);
  const opts = { v: (id) => M.val(id, wk), can: (id) => (wk === M.W ? M.canStartNow(id) && !M.P(id).locked : M.P(id).effSev < 4 && !M.isBye(M.P(id).team, wk)) };
  if (!l.active.includes(pid)) return 0;
  return M.solve(l.active, opts).total - M.solve(l.active.filter((id) => id !== pid), opts).total;
}

const recent = (p, k = 3) => {
  const h = (p.hist || []).filter((x) => x.pts != null).slice(-k);
  return h.length ? h.reduce((s, x) => s + x.pts, 0) / h.length : null;
};
const health = (p) => (p.avail === 'bye' ? 'On bye' : p.eff ? `${p.eff}${Number.isFinite(p.playChance) && p.playChance < 1 ? ` · plays ${pct(p.playChance)}` : ''}` : 'No tag');
const kickoff = (M, p) => (p.game?.date ? new Intl.DateTimeFormat('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: M.snap.meta.tz || 'America/New_York' }).format(new Date(p.game.date)) : '–');
const owner = (M, p) => (p.own == null ? 'Free agent' : p.own === M.me.id ? 'Your roster' : M.ownerName(p.own));

function row(label, s, a, { edge = null, note = '' } = {}) {
  return { label, site: s, alt: a, edge, note };
}
// edge for "higher is better" numbers, with a minimum difference that counts
const higher = (s, a, min = 0.5) => (s == null || a == null || Math.abs(s - a) < min ? null : s > a ? 'site' : 'alt');

// ---------- start / sit ----------
function startCase(M, site, alt) {
  const S = M.P(site);
  const A = M.P(alt);
  const vs = M.val(site);
  const va = M.val(alt);
  const ss = M.startSit(site, alt);
  const agrees = ss.pick === site;
  const verdict = ss.band === 'toss' ? 'toss' : agrees ? 'site' : 'alt';
  const myTotal = M.myOpt;
  const oppTotal = M.oppOpt;
  // my best lineup with the site's pick in it vs the same lineup with mine in his place
  const inOpt = M.lineup(M.me).opt.slots.some((s) => s.pid === site);
  const withSite = inOpt ? myTotal : myTotal - va + vs;
  const withAlt = withSite - vs + va;
  const win = oppTotal != null && M.opp ? { site: M.winProb(M.me.id, M.opp.id, [withSite, oppTotal]), alt: M.winProb(M.me.id, M.opp.id, [withAlt, oppTotal]) } : null;

  const rows = [
    row('Projection this week', n1(vs), n1(va), { edge: higher(vs, va), note: 'Scored in your league\'s rules. The site\'s main input.' }),
    row('Sleeper · experts', S.projExperts != null ? `${n1(S.projSleeper)} · ${n1(S.projExperts)}` : '–', A.projExperts != null ? `${n1(A.projSleeper)} · ${n1(A.projExperts)}` : '–', { note: 'Where both exist the projection is their average (QB, WR, K).' }),
    row('Usual range', S.floor != null ? `${n1(S.floor)}–${n1(S.ceil)}` : '–', A.floor != null ? `${n1(A.floor)}–${n1(A.ceil)}` : '–', { note: 'Picking by floor or ceiling did no better than the projection in the backtest.' }),
    row('Health', health(S), health(A), { edge: S.effSev !== A.effSev ? (S.effSev < A.effSev ? 'site' : 'alt') : null, note: 'First tiebreak.' }),
    row('Team implied total', S.game?.imp != null ? n1(S.game.imp) : '–', A.game?.imp != null ? n1(A.game.imp) : '–', { edge: higher(S.game?.imp, A.game?.imp, IMPLIED_GAP_MIN), note: `Counts only when ${IMPLIED_GAP_MIN}+ apart.` }),
    row('Kickoff', kickoff(M, S), kickoff(M, A), { note: 'A later game keeps late-swap room.' }),
    row('Last 3 games', n1(recent(S)), n1(recent(A)), { note: 'Information only: recent form is mostly in the projection already.' }),
    row('Snap share', S.snpNow != null ? `${S.snpNow}%${S.snpTrend != null && Math.abs(S.snpTrend) >= 5 ? ` (${S.snpTrend > 0 ? '+' : ''}${Math.round(S.snpTrend)})` : ''}` : '–', A.snpNow != null ? `${A.snpNow}%${A.snpTrend != null && Math.abs(A.snpTrend) >= 5 ? ` (${A.snpTrend > 0 ? '+' : ''}${Math.round(A.snpTrend)})` : ''}` : '–'),
    row(M.V?.label || 'Rest-of-season value', n1(M.valueOf(site)), n1(M.valueOf(alt)), { note: 'Last tiebreak.' }),
    row('Where he is', owner(M, S), owner(M, A)),
  ];

  const grp = gapGroup(S.pos, A.pos);
  const flips = [];
  const why = ss.why;
  if (A.own !== M.me.id) flips.push(`${A.n} is not on your roster (${owner(M, A).toLowerCase()}): you would have to ${A.own == null ? 'add him first' : 'trade for him'}.`);
  if (!compatible(S.pos, A.pos)) flips.push(`They play different slots (${S.pos} and ${A.pos}): one cannot simply replace the other.`);
  if (verdict === 'site') {
    const need = vs - va;
    flips.push(`Your pick needs about ${n1(need)} more projected points to catch ${last(S.n)}, for example a teammate ruled out or a bigger role in the news. Within ${n1(BANDS[grp].lean)} points it becomes a toss-up and the tiebreaks decide.`);
  } else if (verdict === 'toss') {
    flips.push(`Inside ${n1(BANDS[grp].lean)} points it is a toss-up: an edge this size has won about ${ss.rate}% of the time, so either choice is defensible. ${ss.tb?.reasons?.[0] ? `The site went with ${last(M.P(ss.pick).n)} on "${ss.tb.reasons[0].step.toLowerCase()}".` : ''}`);
  } else {
    flips.push(`The numbers side with you: ${last(A.n)} is the better start under the site's own rules. The site's earlier call likely used older data; refresh to update it.`);
  }
  if (S.avail === 'q') flips.push(`If ${S.n} is ruled out or goes Doubtful, start ${A.n}. Check inactives about 90 minutes before his kickoff.`);
  if (A.avail === 'q') flips.push(`${A.n} is questionable: going your way also carries the risk he sits.`);
  if (S.game?.date && A.game?.date && S.game.date > A.game.date) flips.push(`${last(A.n)} plays first (${kickoff(M, A)}). Start him and that slot locks then; start ${last(S.n)} and you can still change it until ${kickoff(M, S)}, if news comes in.`);

  const costPts = r1(vs - va);
  return {
    verdict,
    band: ss.band,
    rate: ss.rate,
    siteWhy: why,
    metric: { label: 'Projected points this week', site: r1(vs), alt: r1(va), unit: 'pts' },
    cost: { pts: costPts, winSite: win?.site ?? null, winAlt: win?.alt ?? null, text: costPts > 0 ? `Going your way costs ${n1(costPts)} projected points${win ? `: win chance ${pct(win.site)} → ${pct(win.alt)}` : ''}.` : costPts < 0 ? `Your pick projects ${n1(-costPts)} more${win ? `: win chance ${pct(win.site)} → ${pct(win.alt)}` : ''}.` : 'Same projection either way.' },
    rows,
    flips,
  };
}

// ---------- add / drop: points over the weeks that count ----------
function weekRows(M, site, alt, fn) {
  const weeks = weeksAhead(M);
  const s = weeks.map((wk) => fn(site, wk));
  const a = weeks.map((wk) => fn(alt, wk));
  return { weeks, s, a, sTot: s.reduce((x, y) => x + y, 0), aTot: a.reduce((x, y) => x + y, 0) };
}
const wkLabel = (M, wk) => (wk === M.W ? `Week ${wk} (this week)` : (M.snap.meta.playoffWeeks || []).includes(wk) ? `Week ${wk} (playoffs)` : `Week ${wk}`);

function addCase(M, site, alt) {
  const S = M.P(site);
  const A = M.P(alt);
  const g = weekRows(M, site, alt, (id, wk) => Math.max(0, M.addImpact(id, wk) || 0));
  const vs = M.valueOf(site);
  const va = M.valueOf(alt);
  const dyn = M.mode === 'dynasty';
  const ptsDiff = g.sTot - g.aTot;
  const valDiff = vs - va;
  // redraft: points over the weeks that count decide it; dynasty: value decides it
  // redraft: when neither adds real lineup points in those weeks, value settles it
  const byValue = dyn || Math.abs(ptsDiff) < CLOSE.pts;
  const main = byValue ? valDiff : ptsDiff;
  const close = byValue ? Math.abs(valDiff) < CLOSE.value : false;
  const verdict = close ? 'toss' : main > 0 ? 'site' : 'alt';
  const dropS = M.dropFor({ id: site });
  const dropA = M.dropFor({ id: alt });
  const rows = [
    ...g.weeks.map((wk, i) => row(`Adds to your lineup, ${wkLabel(M, wk)}`, n1(g.s[i]), n1(g.a[i]), { edge: higher(g.s[i], g.a[i]) })),
    row('Total over those weeks', n1(g.sTot), n1(g.aTot), { edge: higher(g.sTot, g.aTot), note: dyn ? 'Shown for reference: dynasty mode weighs value first.' : byValue ? 'Too close to decide it, so value does.' : 'What the verdict is based on.' }),
    row(M.V?.label || 'Rest-of-season value', n1(vs), n1(va), { edge: higher(vs, va, 1), note: byValue ? 'What the verdict is based on.' : 'Tiebreak.' }),
    row('Projection this week', n1(M.val(site)), n1(M.val(alt)), { edge: higher(M.val(site), M.val(alt)) }),
    row('Health', health(S), health(A), { edge: S.effSev !== A.effSev ? (S.effSev < A.effSev ? 'site' : 'alt') : null }),
    row('Last 3 games', n1(recent(S)), n1(recent(A))),
    row('Snap share', S.snpNow != null ? `${S.snpNow}%` : '–', A.snpNow != null ? `${A.snpNow}%` : '–', { edge: higher(S.snpNow, A.snpNow, 10) }),
    row('Trending adds', S.trend?.add ? `#${S.trend.add.rank}` : '–', A.trend?.add ? `#${A.trend.add.rank}` : '–'),
    row('You would drop', dropS.pid ? M.P(dropS.pid).n : dropS.text, dropA.pid ? M.P(dropA.pid).n : dropA.text),
    row('Where he is', owner(M, S), owner(M, A)),
  ];
  const flips = [];
  if (A.own != null) flips.push(`${A.n} is ${A.own === M.me.id ? 'already yours' : `on ${M.ownerName(A.own)}'s roster`}, so he cannot be claimed.`);
  if (verdict === 'site') flips.push(byValue ? `Your pick wins on value only if he gains ${n1(valDiff)}+ points of ${M.V?.label?.toLowerCase() || 'value'} (a bigger role, a teammate's injury).` : `Your pick wins if he adds ${n1(ptsDiff)}+ more points over those weeks, for example a starter ahead of him going down or a bye-week hole he fills.`);
  if (verdict === 'toss') flips.push(`Within ${CLOSE.value} points of value and ${CLOSE.pts} lineup points, too close to call: add the one you believe in.`);
  if (verdict === 'alt') flips.push('The numbers side with you on this measure. The site ranks waiver adds by tier first (need, role, trend), so it can list a lower-scoring add first; your pick is fine.');
  if (A.avail === 'out' || A.avail === 'q') flips.push(`${A.n} is listed ${A.eff}: his weeks above already count that.`);
  if (!dyn && g.weeks.length > 2 && g.s.slice(2).every((x) => x === 0) && g.a.slice(2).every((x) => x === 0)) flips.push('No playoff-week projections yet, so those weeks count 0 for both.');
  return {
    verdict,
    band: close ? 'toss' : Math.abs(main) >= (byValue ? CLOSE.value * 3 : CLOSE.pts * 3) ? 'clear' : 'lean',
    siteWhy: [],
    metric: byValue ? { label: M.V?.label || 'Value', site: r1(vs), alt: r1(va), unit: 'value' } : { label: 'Points added, this week through the playoffs', site: r1(g.sTot), alt: r1(g.aTot), unit: 'pts' },
    cost: { pts: r1(ptsDiff), text: `${Math.abs(ptsDiff) < 0.05 ? `Neither changes your lineup much over the next ${g.weeks.length} weeks` : ptsDiff > 0 ? `Going your way costs about ${n1(ptsDiff)} lineup points over ${g.weeks.length} weeks` : `Your pick adds about ${n1(-ptsDiff)} more lineup points over ${g.weeks.length} weeks`}${byValue ? `; ${(M.V?.label || 'value').toLowerCase()} decides it: ${n1(vs)} vs ${n1(va)}` : ''}.` },
    rows,
    flips,
  };
}

function dropCase(M, site, alt) {
  const S = M.P(site);
  const A = M.P(alt);
  // cost of dropping each: the lineup points you lose over the weeks that count
  const g = weekRows(M, site, alt, (id, wk) => Math.max(0, removeLoss(M, id, wk)));
  const vs = M.valueOf(site);
  const va = M.valueOf(alt);
  const dyn = M.mode === 'dynasty';
  // the site is right when dropping its pick loses less than dropping yours
  const ptsDiff = g.aTot - g.sTot;
  const valDiff = va - vs;
  const byValue = dyn || Math.abs(ptsDiff) < CLOSE.pts;
  const main = byValue ? valDiff : ptsDiff;
  const close = byValue ? Math.abs(valDiff) < CLOSE.value : false;
  const verdict = close ? 'toss' : main > 0 ? 'site' : 'alt';
  const rows = [
    ...g.weeks.map((wk, i) => row(`Lineup points lost, ${wkLabel(M, wk)}`, n1(g.s[i]), n1(g.a[i]), { edge: higher(g.a[i], g.s[i]) })),
    row('Total lost', n1(g.sTot), n1(g.aTot), { edge: higher(g.aTot, g.sTot), note: byValue ? 'Too close to decide it, so value does. Lower is the better drop.' : 'What the verdict is based on. Lower is the better drop.' }),
    row(M.V?.label || 'Rest-of-season value', n1(vs), n1(va), { edge: higher(va, vs, 1), note: byValue ? 'What the verdict is based on. Lower is the better drop.' : 'Lower is the better drop.' }),
    row('Projection this week', n1(M.val(site)), n1(M.val(alt))),
    row('Health', health(S), health(A)),
    row('Last 3 games', n1(recent(S)), n1(recent(A))),
    row('Position', S.pos, A.pos),
  ];
  const flips = [];
  if (A.own !== M.me.id) flips.push(`${A.n} is not on your roster.`);
  if (verdict === 'site') flips.push(`Dropping ${last(A.n)} costs more: ${byValue ? `${n1(va)} value vs ${n1(vs)}` : `${n1(g.aTot)} lineup points over ${g.weeks.length} weeks vs ${n1(g.sTot)}`}. That changes if ${last(S.n)} wins a bigger role or ${last(A.n)} gets hurt.`);
  if (verdict === 'toss') flips.push('Both are about equally spare. Keep the one with the bigger upside if an injury ahead of him opens a role.');
  if (verdict === 'alt') flips.push(`The numbers side with you: ${last(A.n)} is the cheaper drop on this measure. The site also protects anyone who starts in a playoff week and your last K or DEF, which can make it pick someone else.`);
  return {
    verdict,
    band: close ? 'toss' : Math.abs(main) >= (byValue ? CLOSE.value * 3 : CLOSE.pts * 3) ? 'clear' : 'lean',
    siteWhy: [],
    metric: byValue ? { label: `${M.V?.label || 'Value'} you give up`, site: r1(vs), alt: r1(va), unit: 'value' } : { label: 'Lineup points you give up, this week through the playoffs', site: r1(g.sTot), alt: r1(g.aTot), unit: 'pts' },
    cost: { pts: r1(ptsDiff), text: `${Math.abs(ptsDiff) < 0.05 ? 'Same lineup cost either way' : ptsDiff > 0 ? `Going your way costs about ${n1(ptsDiff)} lineup points over ${g.weeks.length} weeks` : `Your drop costs ${n1(-ptsDiff)} fewer lineup points over ${g.weeks.length} weeks`}${byValue ? `; ${(M.V?.label || 'value').toLowerCase()} decides it: ${n1(vs)} for the site's drop vs ${n1(va)} for yours` : ''}.` },
    rows,
    flips,
  };
}

// The comparison. Returns null when either player is unknown or they are the same player.
export function challenge(M, kind, site, alt) {
  if (!KINDS[kind] || !site || !alt || site === alt) return null;
  if (!M.snap.players[site] || !M.snap.players[alt]) return null;
  const c = kind === 'start' ? startCase(M, site, alt) : kind === 'add' ? addCase(M, site, alt) : dropCase(M, site, alt);
  const S = M.P(site);
  const A = M.P(alt);
  const verb = KINDS[kind].verb.toLowerCase();
  const headline = c.verdict === 'site'
    ? `The site still says ${verb} ${S.n}`
    : c.verdict === 'alt'
      ? `You have a point: ${verb} ${A.n}`
      : `Too close to call: ${verb} either one`;
  return { kind, site, alt, week: M.W, headline, ...c, prompt: askPrompt(M, kind, S, A, c) };
}

// A prompt for the deeper questions the numbers cannot answer (role news, coach quotes, a
// matchup you know something about), for the ff-command-center skill and its connectors.
function askPrompt(M, kind, S, A, c) {
  const verb = KINDS[kind].verb.toLowerCase();
  return `Use the ff-command-center skill for roster ${M.me.id}, Week ${M.W}. My site says ${verb} ${S.n} (${S.pos}, ${S.team || 'FA'}); I want to ${verb} ${A.n} (${A.pos}, ${A.team || 'FA'}) instead. Site numbers: ${c.metric.label} ${c.metric.site} vs ${c.metric.alt}; verdict "${c.verdict === 'site' ? 'site' : c.verdict === 'alt' ? 'mine' : 'toss-up'}". ${c.cost.text} Check the latest injury, role and depth-chart news for both, get Down Field, StatsDeck and Scout-Squad numbers side by side, and tell me plainly whether my pick is better and what would change the answer.`;
}

// Alternatives worth offering for a call, best first: the players you could realistically pick
// instead of the site's. Free text can name anyone else.
export function suggestions(M, kind, site, limit = 6) {
  const S = M.P(site);
  const l = M.lineup(M.me);
  const ok = (id) => id && id !== site && M.snap.players[id] && !M.P(id).missing;
  if (kind === 'start') {
    const mine = l.active.filter((id) => ok(id) && compatible(S.pos, M.P(id).pos) && !l.opt.slots.some((s) => s.pid === id)).sort((a, b) => M.val(b) - M.val(a));
    // too few of your own: add the best free agents at his position
    const fas = mine.length >= 3 ? [] : Object.values(M.snap.players).filter((p) => p.own == null && p.team && p.pos === S.pos && ok(p.id)).map((p) => p.id).sort((a, b) => M.val(b) - M.val(a));
    return [...mine, ...fas].slice(0, limit);
  }
  if (kind === 'drop') {
    const keep = new Set(l.opt.slots.map((s) => s.pid));
    return l.active.filter((id) => ok(id) && !keep.has(id)).sort((a, b) => M.valueOf(a) - M.valueOf(b) || M.val(a) - M.val(b)).slice(0, limit);
  }
  const fas = Object.values(M.snap.players).filter((p) => p.own == null && p.team && ok(p.id) && ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'].includes(p.pos));
  const score = (p) => (M.P(p.id).proj || 0) + (p.pos === S.pos ? 3 : 0);
  return fas.sort((a, b) => score(b) - score(a)).slice(0, limit).map((p) => p.id);
}
