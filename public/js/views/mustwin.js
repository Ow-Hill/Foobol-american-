// Must-win: the plan for the last regular-season weeks when a playoff spot is on the line.
// One page with the to-do list, both games, the pickups and blocks worth making, and this week's
// game-day order. Every move is priced in playoff odds, so moves for different weeks compare.
import { esc, n1, pct, signed, fmtKick, fmtDayTime } from '../util.js';
import { card, table, bar, statusChip } from '../ui.js';
import { mustWin, checklist } from '../mustwin.js';
import { WIN } from '../fitted.js';
import { challengeBtn } from './challengebox.js';

function compute(M) {
  if (M._mw !== undefined) return M._mw;
  const mw = mustWin(M);
  if (mw) mw.checklist = checklist(M, mw);
  return (M._mw = mw);
}

const nameCell = (M, id) => `<b>${esc(M.P(id).n)}</b> <span class="tm">${esc(M.P(id).pos)} ${esc(M.P(id).team || '')}</span> ${statusChip(M.P(id))}`;
const ptsOdds = (x) => `${signed(x * 100)}`;

function slotTable(M, w) {
  const mine = w.wk === M.W ? M.lineup(M.me).opt.slots : M.V.weekPlan(M.me, w.wk).slots;
  const theirs = w.wk === M.W ? M.lineup(w.opp).opt.slots : M.V.weekPlan(w.opp, w.wk).slots;
  const rows = mine.map((s, i) => {
    const t = theirs[i] || {};
    const d = (s.v || 0) - (t.v || 0);
    return [
      `<span class="muted">${esc(s.slot)}</span>`,
      s.pid ? `${esc(M.P(s.pid).n)} <span class="num muted">${n1(s.v)}</span>` : '<span class="neg-num">empty</span>',
      t.pid ? `${esc(M.P(t.pid).n)} <span class="num muted">${n1(t.v)}</span>` : '<span class="dim">empty</span>',
      `<span class="num ${d >= 0 ? 'pos-num' : 'neg-num'}">${signed(d)}</span>`,
    ];
  });
  return table(['', 'You', esc(w.opp.owner), 'Edge'], rows);
}

export function render(M) {
  const mw = compute(M);
  const start = M.L.settings.playoff_week_start || 15;
  if (M.W >= start) {
    return `<div class="page-h"><div><h1>Must-win</h1><p>The regular season is over. Your playoff game is on the Live and Lineup pages, and your opponent's scouting report is on Playoff path.</p></div></div>`;
  }
  if (!mw) return `<div class="page-h"><div><h1>Must-win</h1><p>No regular-season games left for you.</p></div></div>`;
  const me = M.me;

  const kpis = `<div class="kpis" style="margin-bottom:14px">
    <div class="kpi"><small>Playoff odds now</small><b>${pct(mw.odds)}</b><span>${me.w}-${me.l}</span></div>
    ${mw.weeks.map((w) => `<div class="kpi"><small>Week ${w.wk} vs ${esc(w.opp.owner)}</small><b>${pct(w.p)}</b><span>${n1(w.mine)} – ${n1(w.theirs)} projected · ${bar(w.p, w.p < 0.4 ? 'red' : w.p < 0.55 ? 'amber' : '')}</span></div>`).join('')}
    <div class="kpi"><small>Win ${mw.weeks.length > 1 ? 'both' : 'it'}</small><b>${pct(mw.winAll)}</b><span>lose ${mw.weeks.length > 1 ? 'both' : 'it'}: ${pct(mw.loseAll)}</span></div>
  </div>`;

  const todo = mw.checklist.length
    ? `<ol class="mw-todo" style="margin:0;padding-left:20px">${mw.checklist.map((c) => `<li style="margin:6px 0"><span class="chip ${c.sev === 'critical' ? 'chip-red' : c.sev === 'warn' ? 'chip-amber' : ''}">${c.by && c.by > M.now ? `by ${esc(fmtDayTime(c.by))}` : 'now'}</span> ${esc(c.text)} <a href="#/${c.tab}" class="dim" style="font-size:12px">${esc(c.tab)} ›</a>${c.ch ? challengeBtn(...c.ch.split('|'), 'Challenge') : ''}</li>`).join('')}</ol>`
    : '<p class="empty">Nothing to do: your best lineup is set and no free agent moves your odds.</p>';

  const stakes = table(
    ['Week', 'Opponent', 'Win chance', 'If you win', 'If you lose', 'Swing'],
    mw.weeks.map((w) => [
      `<span class="num">${w.wk}</span>`,
      `<b>${esc(w.opp.owner)}</b>`,
      `<span class="num"><b>${pct(w.p)}</b></span>`,
      `<span class="num">${pct(w.ifWin)}</span>`,
      `<span class="num">${pct(w.ifLose)}</span>`,
      `<span class="num pos-num"><b>${signed(w.leverage * 100)}</b></span>`,
    ]),
  ) + `<p class="note">Swing is how many points of playoff odds this one game is worth. Each extra projected point in it is worth about ${mw.weeks.map((w) => `${((M.winProb(me.id, w.opp.id, [w.mine + 1, w.theirs]) - w.p) * w.leverage * 100).toFixed(2)} (Wk ${w.wk})`).join(' and ')} points of odds.</p>`;

  const pickRows = mw.pickups.map((p) => [
    nameCell(M, p.id),
    ...mw.weeks.map((w) => {
      const b = p.byWeek.find((x) => x.wk === w.wk);
      return b && Math.abs(b.gain) >= 0.05 ? `<span class="num ${b.gain > 0 ? 'pos-num' : 'neg-num'}">${signed(b.gain)}</span>` : '<span class="dim">–</span>';
    }),
    `<span class="num"><b>${ptsOdds(p.dOdds)}</b></span>`,
    p.drop.pid ? `Drop ${esc(M.P(p.drop.pid).n)}` : `<span class="dim">${esc(p.drop.text)}</span>`,
    p.waivers ? `<span class="chip chip-amber">waivers until ${esc(fmtDayTime(p.until))}</span>` : '<span class="chip chip-fa">free agent</span>',
  ]);
  const pickCard = card('Pickups for the push', pickRows.length
    ? table(['Player', ...mw.weeks.map((w) => `Wk ${w.wk} pts`), 'Playoff odds', 'Drop', 'Status'], pickRows)
    : '<p class="empty">No free agent moves your playoff odds by 0.3 points or more.</p>', { cls: 'flush', sub: 'Points each adds to your best lineup (after the drop), turned into playoff odds' });

  const blockRows = mw.blocks.map((b) => [
    nameCell(M, b.id),
    `Wk ${b.wk} · <b>${esc(b.opp.owner)}</b>`,
    `<span class="num">+${n1(b.gain)}</span>`,
    `<span class="num"><b>${ptsOdds(b.dOdds)}</b></span>`,
    b.helpsMe > 0 ? `<span class="pos-num">also helps you (${ptsOdds(b.helpsMe)})</span>` : '<span class="dim">pure block</span>',
  ]);
  const blockCard = card('Keep away from your opponent', blockRows.length
    ? table(['Player', 'Would help', 'Their gain', 'Your odds kept', ''], blockRows) + `<p class="note">A block costs a roster spot and, on waivers, your priority. Worth it when it also helps you, or when your drop is a player you would never start.</p>`
    : '<p class="empty">No free agent would help this week’s or next week’s opponent enough to matter.</p>', { cls: 'flush', sub: 'Free agents that would start for the team you play' });

  const gp = mw.game;
  const gameRows = gp.rows.map((r) => {
    const p = M.P(r.pid);
    let what = '<span class="dim">set</span>';
    if (r.locked) what = '<span class="chip">locked</span>';
    else if (r.q?.swapNow && r.q.fb) what = `<span class="neg-num">plays after ${esc(M.P(r.q.fb).n)}: decide before ${esc(fmtKick(M.P(r.q.fb).game.date))}</span>`;
    else if (r.q) what = `<span class="chip chip-amber">Q</span> ${pct(r.q.chance)} to play; check inactives${r.q.fb ? `, fallback ${esc(M.P(r.q.fb).n)}` : ''}`;
    else if (r.inNow) what = '<span class="pos-num">move into your lineup</span>';
    return [`<span class="muted">${esc(r.slot)}</span>`, nameCell(M, r.pid), p.game ? esc(fmtKick(p.game.date)) : '<span class="dim">–</span>', `<span class="num">${n1(r.proj)}</span>`, what];
  });
  const gameCard = card(`Week ${M.W} game-day order`, table(['', 'Starter', 'Kickoff', 'Proj', 'Before it locks'], gameRows), { cls: 'flush', sub: 'Your best lineup, by kickoff' });

  const matchCards = mw.weeks.map((w) => card(`Week ${w.wk}: you vs ${esc(w.opp.owner)}`, slotTable(M, w), { cls: 'flush', sub: w.wk === M.W ? 'This week’s projections, both best lineups' : 'From season scoring per game, byes and injuries out' })).join('');

  return `<div class="page-h"><div><h1>Must-win</h1><p>${esc(me.name.trim())}: ${pct(mw.odds)} to make the playoffs. Win ${mw.weeks.length > 1 ? 'both' : 'it'} and it's ${pct(mw.winAll)}. Here is everything that moves those odds, in the order to do it.</p></div></div>
  ${kpis}
  <div class="stack">
    ${card('Do this', todo, { sub: 'Ordered by deadline' })}
    ${card('What each game is worth', stakes, { cls: 'flush', sub: 'Your playoff odds with each result pinned' })}
    ${gameCard}
    ${pickCard}
    ${blockCard}
    <div class="grid g2">${matchCards}</div>
  </div>
  <details class="how"><summary>How this is calculated</summary><ul>
    <li>Win chance: projected best lineups for both teams, with the fitted ${WIN.lineupSd}-point spread between projected and actual score gaps (backtest E7). This week uses this week's projections; next week uses each player's points per game, with byes and injuries removed.</li>
    <li>Odds if you win or lose: ${mw.n.toLocaleString()} simulated seasons with that game pinned (the same simulation as Playoff path).</li>
    <li>A move's value: the points it adds to each week's lineup (after the suggested drop), times how much a point changes that week's win chance, times what that game is worth to your playoff odds. A block is priced the same way from your opponent's side, assuming they would start him.</li>
    <li>No roster moves by other teams are assumed. Free agents are the ${'top'} candidates by points over the two weeks; injured (Out/IR) players are skipped.</li>
  </ul></details>`;
}
