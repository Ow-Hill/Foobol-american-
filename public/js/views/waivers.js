import { esc, n1, signed, fmtDay, fmtDayTime, ago } from '../util.js';
import { leagueFormat, playoffSpan } from '../format.js';
import { card, table, playerName, secondOpinionBtn, statusChip } from '../ui.js';
import { waiverIntel, VERDICT_LABEL, waiverSystem, faabBid } from '../waiverintel.js';
import { BENCHMARKS, SOURCES, fmtMetric } from '../advstats.js';
import { windTxt, wxTxt } from './lineup.js';
import { challengeBtn } from './challengebox.js';

const tierName = { 1: 'Smash', 2: 'Conditional', 3: 'Free agency', 4: 'Free agency' };
const tierHelp = {
  1: 'Starts for you and adds 3+ points this week over your current starter — spend priority.',
  2: 'Adds 1–3 points this week — claim only if Tier 1 is empty.',
  3: 'Little help this week but a useful add — pick him up in free agency once waivers clear.',
  4: 'Handcuffs, injured stashes, bye fillers and K/DEF streams — add Wednesday after waivers clear.',
};

const KIND_LABEL = { opportunity: 'Opening', injury: 'Injury', practice: 'Practice', role: 'Role', trade: 'Trade', camp: 'Camp', suspension: 'Suspension', usage: 'Usage', volume: 'Volume', efficiency: 'Efficiency', lineup: 'Lineup', market: 'Market', sample: 'Sample', speculative: 'Rumour', dynasty: 'Dynasty' };
const VERDICT_CLS = { claim: 'chip-tier1', 'claim-if-need': 'chip-tier2', watch: 'chip-amber', stash: 'chip-tier2', 'free-agency': 'chip-tier4', pass: 'chip-tier3', avoid: 'chip-red' };

function signalLines(r) {
  const line = (x, neg) => `<li class="sig ${neg ? 'sig-neg' : x.sign > 0 ? 'sig-pos' : ''}"><span class="sig-k">${KIND_LABEL[x.kind] || x.kind}</span> ${esc(x.text)}</li>`;
  return `<ul class="sigs">${r.reasons.map((x) => line(x, false)).join('')}${r.risks.map((x) => line(x, true)).join('')}</ul>`;
}

// every advanced metric we have for him, last 3 games; ≈ marks an estimate
function advLine(r) {
  const m = r.adv?.m;
  if (!m) return '';
  const order = ['snap', 'dropbacks', 'passAtt', 'rushAtt', 'attSh', 'rec', 'tgt', 'tgtSh', 'routes', 'tprr', 'yprr', 'air', 'wopr', 'rz', 'rzTouch', 'rzTgt', 'rtg', 'rushPts', 'xp'];
  const bits = order.filter((k) => m[k]).map((k) => `<span class="adv"><small>${esc(m[k].label)}</small>${fmtMetric(m[k])}</span>`);
  return bits.length ? `<div class="advs">${bits.join('')}</div>` : '';
}

function sourcesCard() {
  const rows = [];
  for (const pos of ['QB', 'RB', 'WR', 'TE']) {
    for (const [k, v] of Object.entries(SOURCES[pos])) {
      const cls = /^missing/.test(v) ? 'chip-red' : /^estimate/.test(v) ? 'chip-amber' : 'chip-fa';
      const tag = /^missing/.test(v) ? 'not available' : /^estimate/.test(v) ? 'estimate ≈' : /^computed/.test(v) ? 'computed' : 'Sleeper feed';
      rows.push([`<b>${pos}</b>`, esc(k), `<span class="chip ${cls}">${tag}</span>`, `<span class="muted">${esc(v.replace(/^(feed|computed|estimate|missing)( — | )?/, ''))}</span>`]);
    }
  }
  const bench = ['QB', 'RB', 'WR', 'TE'].flatMap((pos) => BENCHMARKS[pos].map((b) => `<b>${esc(b.n)}</b> (${pos}): ${Object.entries(b).filter(([k]) => !['n', 'team', 'gp'].includes(k)).map(([k, v]) => `${k} ${v < 1 && k !== 'ppg' ? Math.round(v * 100) + '%' : v}`).join(', ')}`));
  return card('Stats behind the scanner', table(['Pos', 'Metric', 'Source', 'How'], rows) + `<p class="note">Benchmarks, per game, ${esc(BENCHMARKS.asOf)}: ${bench.join(' · ')}. A candidate's volume is scored as a share of the benchmark's number, capped at 100%.</p>`, { cls: 'flush', sub: 'Which of the advanced stats the data can supply, and which are estimates' });
}

function scanRow(M, r) {
  const p = r.p;
  return `<div class="tier-row">
    <div><span class="chip ${VERDICT_CLS[r.verdict]}">${esc(VERDICT_LABEL[r.verdict])}</span><div class="score" title="Scanner score, 0–100: gain 30 (this week's lineup gain or rest-of-season value gain, the larger), news 25, usage 20, trend 15, Sleeper adds 10; health scales it. Not the player value.">${r.score}</div><div class="dim" style="font-size:11px">scanner</div></div>
    <div>
      <div>${playerName(M, r.id)} ${r.verdict !== 'avoid' ? challengeBtn('add', r.id, '', 'Challenge') : ''} <span class="chip chip-tier${r.tier}">T${r.tier}</span> <span class="chip conf-${r.confidence}" title="How many of stats, news, market and lineup gain agree">${r.confidence} confidence</span></div>
      ${signalLines(r)}
      ${advLine(r)}
      <div class="why"><span class="dim">${esc(r.trigger)}</span></div>
      ${r.drop ? `<div class="drop">${r.drop.none ? '✓ ' : '↳ '}${esc(r.drop.text)}${r.drop.pid ? challengeBtn('drop', r.drop.pid, '', 'Drop someone else?') : ''}</div>` : ''}
      ${r.faab && r.faab.bid > 0 ? `<div class="drop" title="${esc(r.faab.why)}">💲 Suggested bid <b>$${r.faab.bid}</b> <span class="dim">${esc(r.faab.why)}</span></div>` : ''}
    </div>
    <div class="stats">${M.mode === 'dynasty' ? 'dyn' : 'value'} <b>${n1(r.value)}</b><br /><b>${n1(p.proj)}</b> proj<br />${p.avail === 'bye' ? 'BYE' : p.game ? `${p.game.home ? 'vs' : '@'} ${esc(p.game.opp)}` : '–'}<br />next: ${p.projNext != null ? n1(p.projNext) : '–'}</div>
  </div>`;
}

function candRow(M, c, w, I) {
  const p = c.p;
  const r = I?.byId.get(c.id);
  const tier = r ? r.tier : c.tier;
  const bid = I?.sys?.kind === 'faab' ? faabBid(M, r || { tier, verdict: 'free-agency', takeover: false, dynUp: 0 }, I.sys) : null;
  const nextTxt = p.avail === 'bye' ? 'bye' : M.isBye(p.team, M.W + 1) ? 'bye' : p.projNext != null ? n1(p.projNext) : '–';
  const g = p.game;
  const opp = p.avail === 'bye' ? 'BYE' : g ? `${g.home ? 'vs' : '@'} ${g.opp}` : '–';
  const clear = c.rec && M.now - c.rec.at < (M.L.settings.waiver_clear_days || 2) * 86400000 ? `<span class="chip chip-amber" title="Dropped ${esc(ago(c.rec.at, M.now))} by ${esc(M.ownerName(c.rec.by))}">in 2-day clear window</span>` : '';
  const why = [];
  if (c.of) why.push(`Handcuff for <b>${esc(M.P(c.of).n)}</b> — next man up on the depth chart`);
  if (c.why?.length) why.push(c.why.join(' · '));
  const usage = [];
  if (p.snpNow != null) usage.push(`${p.snpNow}% snaps${p.snpTrend != null && Math.abs(p.snpTrend) >= 5 ? ` (${p.snpTrend > 0 ? '▲' : '▼'}${Math.abs(Math.round(p.snpTrend))})` : ''}`);
  if (p.ppg3 != null) usage.push(`${n1(p.ppg3)} ppg last 3`);
  if (p.trend?.add) usage.push(`#${p.trend.add.rank} add on Sleeper today`);
  const revisit = c.group === 'cuff' ? 'Revisit if the starter\u2019s injury news changes.' : c.group === 'lottery' ? 'Revisit after the next practice report.' : 'Revisit after two more games of usage data.';
  return `<div class="tier-row">
    <div><span class="chip chip-tier${tier}">T${tier} · ${tierName[tier]}</span></div>
    <div>
      <div>${playerName(M, c.id)} ${clear} ${challengeBtn('add', c.id, '', 'What about someone else?')}</div>
      ${why.length ? `<div class="why">${why.join(' — ')}</div>` : ''}
      <div class="why">${usage.join(' · ')}</div>
      ${r && (r.tier !== c.tier || r.news.length || r.vacancy) ? `<div class="why">Scanner: <b>${esc(VERDICT_LABEL[r.verdict])}</b>${r.tier !== c.tier ? ` (moved from T${c.tier})` : ''}${(r.vacancy || r.risks[0] || r.reasons[0]) ? ' — ' + esc(r.vacancy ? r.reasons[0].text : (r.risks[0] || r.reasons[0]).text) : ''}</div>` : ''}
      <div class="why">Fills: ${c.impact >= 0.5 ? `your lineup this week (${signed(c.impact)} pts)` : c.impactNext >= 0.5 ? `Week ${M.W + 1} (${signed(c.impactNext)} pts)` : 'depth — no lineup spot right now'}. <span class="dim">${revisit}</span></div>
      <div class="drop">${c.drop.none ? '✓ ' : '↳ '}${esc(c.drop.text)}${c.value != null ? ` <span class="dim" title="${esc(M.V.label)} (Values page), after the drop">· value ${signed(c.net)} net</span>` : ''}${c.tier === 3 && c.impact >= 1 && c.net < 0 ? ` <span class="chip chip-amber" title="Helps this week but is worth less than the player he replaces${M.mode === 'dynasty' ? ' as a dynasty asset' : ' for the rest of the season'}">not worth priority</span>` : ''}${c.drop.pid ? challengeBtn('drop', c.drop.pid, '', 'Drop someone else?') : ''}</div>
    </div>
    <div class="stats"><b>${n1(p.proj)}</b> proj<br />${esc(opp)}<br />next: ${nextTxt}${c.value != null ? `<br />${M.mode === 'dynasty' ? 'dyn' : 'value'} <b>${n1(c.value)}</b>` : ''}${bid && bid.bid > 0 ? `<br /><b title="${esc(bid.why)}">bid $${bid.bid}</b>` : ''}</div>
  </div>`;
}

function group(M, title, sub, list, w, empty, I) {
  return card(title, list.length ? list.map((c) => candRow(M, c, w, I)).join('') : `<p class="empty">${empty}</p>`, { cls: 'flush', sub });
}

function streamTable(M, list, pos) {
  return table(
    ['Team', 'This week', 'Opponent (their team total)', 'Next week', 'Lineup gain'],
    list.map((c) => {
      const p = c.p;
      const g = p.game;
      const imp = g?.oppImp != null ? `${g.home ? 'vs' : '@'} ${esc(g.opp)} (${g.oppImp.toFixed(1)})` : g ? `${g.home ? 'vs' : '@'} ${esc(g.opp)}` : '–';
      const good = pos === 'DEF' && g?.oppImp != null && g.oppImp < 20.5;
      const nx = M.isBye(p.team, M.W + 1) ? 'bye' : p.projNext != null ? n1(p.projNext) : '–';
      return [`<b>${esc(p.n)}</b> <span class="tm">${esc(p.team)}</span>`, `<span class="num">${n1(p.proj)}</span>`, `<span ${good ? 'style="color:var(--green)"' : ''}>${imp}${good ? ' ✓ soft' : ''}</span>${windTxt(p)}${wxTxt(p)}`, `<span class="num">${nx}</span>`, `<span class="num ${c.impactNext > 1 ? 'pos-num' : ''}">${c.impact >= 0.5 ? 'wk ' + M.W + ' ' + signed(c.impact) : ''}${c.impactNext >= 0.5 ? (c.impact >= 0.5 ? ' · ' : '') + 'wk ' + (M.W + 1) + ' ' + signed(c.impactNext) : ''}${c.impact < 0.5 && c.impactNext < 0.5 ? '–' : ''}</span>`];
    }),
  );
}

export function render(M, ctx) {
  const w = M.waiverPlan();
  const l = M.lineup(M.me);
  const claimNeeds = w.needs.filter((n) => n.claim);
  const I = waiverIntel(M, w);
  // Only the backtested Tier 1 (projected lineup gain) spends priority. A starter takeover the
  // projection hasn't caught up with gained 4.6 points over three weeks in E22, so it is named
  // as a free-agency add instead of a priority claim.
  const takeoverR = I.board.find((r) => r.takeover && r.verdict !== 'avoid' && !w.tier1.some((c) => c.id === r.id));
  const spend = w.tier1[0] || null;
  const spendR = spend ? I.byId.get(spend.id) : null;
  const why1 = spendR ? spendR.reasons[0]?.text || '' : '';
  const sys = I.sys || waiverSystem(M);
  const stashes = M.mode === 'dynasty' ? I.board.filter((r) => r.verdict === 'stash').slice(0, 3) : [];
  const stashTxt = stashes.length ? ` Dynasty stashes worth a roster spot: ${stashes.map((r) => esc(r.p.n)).join(', ')}.` : '';
  const faabAdvice = () => {
    const top = I.board.filter((r) => r.faab?.bid > 0 && ['claim', 'claim-if-need', 'stash'].includes(r.verdict)).slice(0, 3);
    return top.length
      ? `<div class="callout good"><b>Bid on ${esc(top[0].p.n)}: about $${top[0].faab.bid}</b>${esc(top[0].reasons[0]?.text || '')}${top.length > 1 ? ` Then ${top.slice(1).map((r) => `${esc(r.p.n)} ($${r.faab.bid})`).join(', ')}.` : ''} You have <strong>$${sys.left}</strong> of $${sys.budget} left. Bids are a starting point (a share of what is left by tier, higher as the season runs out): raise them for players your rivals need.${stashTxt}</div>`
      : `<div class="callout"><b>No bid worth making</b>Nothing on the board clears a claim this week. You have <strong>$${sys.left}</strong> of $${sys.budget} left; free agents after waivers clear cost nothing.${stashTxt}</div>`;
  };
  const advice = sys.kind === 'faab' ? faabAdvice() : spend
    ? `<div class="callout good"><b>Spend priority on ${esc(spend.p.n)}</b>${why1 ? esc(why1) + '. ' : ''}${w.tier1.length > 1 ? `Best of ${w.tier1.length} Tier 1 adds (${w.tier1.slice(1).map((c) => esc(c.p.n)).join(', ')} next).` : 'He is the only Tier 1 here.'} A successful claim moves you from #${w.wp} to last, so don't spend it on anything lower.</div>`
    : `<div class="callout"><b>Hold your waiver priority (#${w.wp ?? '–'})</b>Nothing in the pool clears the Tier 1 bar (3+ lineup points this week) and no starter job has opened. A successful claim sends you to the back of the line, so keep it for a real need.${claimNeeds.length ? ` The one real need is below — and it can wait for free agency.` : ''}${takeoverR ? ` ${esc(takeoverR.p.n)} may inherit a starter's job (${esc(takeoverR.vacancy?.n || 'starter')} ${esc(takeoverR.vacancy?.how || 'out')}); in the backtest these adds gained about 5 points over three weeks, so pick him up in free agency rather than spend priority.` : ''}${stashTxt}</div>`;

  const needRows = w.needs.map((n) => [`<span class="chip">${n.pri}</span>`, `<b>${esc(n.label)}</b>`, `<span class="muted">${esc(n.detail)}</span>`, n.claim ? '<span class="chip chip-amber">Needs a claim</span>' : '<span class="chip chip-fa">Covered</span>']);
  const look = `<div class="grid g3">${w.look
    .map((r) => {
      const base = w.look[0].total;
      return `<div class="kpi"><small>Week ${r.wk}${r.wk === M.W ? ' (now)' : ''}</small><b>${n1(r.total)}</b><span>${r.hit.length ? 'Byes: ' + r.hit.map((id) => esc(M.P(id).n)).join(', ') : 'No starter on bye'}${r.empty.length ? `<br /><b style="color:var(--red)">Empty: ${r.empty.join(', ')}</b>` : r.hit.length ? '<br />Bench covers every slot' : ''}</span></div>`;
    })
    .join('')}</div><p class="source">Best legal lineup projection each week, using Sleeper/RotoWire numbers where posted.</p>`;

  const drops = w.rivalDrops.length
    ? table(['Player', 'Dropped by', 'When', 'Status'], w.rivalDrops.map((c) => [playerName(M, c.id), esc(M.ownerName(c.rec.by)), esc(ago(c.rec.at, M.now)), c.inClear ? `<span class="chip chip-amber">in clear window until ${esc(fmtDayTime(c.clearsAt))}</span>` : '<span class="chip chip-fa">Free to claim</span>']))
    : `<p class="empty">No notable drops by rivals this week.</p>`;

  const prompt = `Use the ff-command-center skill. Run ff-waiver-plan for roster ${M.me.id}, Week ${M.W}. My site flags: ${claimNeeds.map((n) => n.label).join('; ') || 'no urgent claim need'}. Shortlist candidates (${[...w.groups.risers, ...w.groups.lottery, ...w.groups.cuffs].slice(0, 5).map((c) => c.p.n).join(', ')}) and check them against Down Field, Scout-Squad and StatsDeck boards. Output as proven risers / handcuff stashes / lottery tickets.`;

  return `
    <div class="page-h"><div><h1>Waivers</h1><p>${sys.kind === 'faab' ? `FAAB: $${sys.left} of $${sys.budget} left — each candidate carries a suggested bid.` : sys.kind === 'reverse' ? 'Reverse-standings priority — order resets with the standings, so a claim costs less than under rolling waivers.' : 'Rolling priority, no bidding — a won claim sends you to last, so priority is the currency.'} Needs first, then tiered candidates with a named drop for each. <span class="chip">${M.mode === 'dynasty' ? 'Dynasty mode: values count the next three seasons, young risers can be stashes' : 'Redraft mode: values count the rest of this season'}</span></p></div><div class="btn-row">${secondOpinionBtn(prompt)}</div></div>
    ${w.locked ? `<div class="callout bad" style="margin-bottom:14px"><b>Claims are locked</b>An IR player no longer has an IR-eligible tag. Move him off IR before claiming anyone — see Injuries.</div>` : ''}
    <div class="grid g2" style="margin-bottom:14px">
      ${advice}
      <div class="callout"><b>Roster ${me_count(M)}/${w.open.max} · ${w.open.ir} IR slot${w.open.ir === 1 ? '' : 's'} open</b>${w.open.spots > 0 ? `You have ${w.open.spots} open roster spot${w.open.spots > 1 ? 's' : ''}, so your next add needs no drop.` : 'Roster is full — every add needs a drop (named below).'} Waivers process next <strong>${esc(fmtDay(M.nextWaiverRun()))}</strong>; dropped players clear after ${M.L.settings.waiver_clear_days} days.</div>
    </div>
    <div class="stack">
      ${card('Needs, in priority order', w.needs.length ? table(['#', 'Need', 'Detail', ''], needRows) : `<div class="allclear"><span class="dot dot-green"></span> No need — holding is a real option.</div>`, { cls: 'flush', sub: 'Empty slot → starter out → bye → thin spot → insurance' })}
      ${card('Scanner board', I.board.length ? I.board.map((r) => scanRow(M, r)).join('') : '<p class="empty">No free agent clears the bar on stats or news this week.</p>', { cls: 'flush', sub: `${M.mode === 'dynasty' ? 'Dynasty mode adds up to 10 points for young players with a growing role. ' : ''}Every free agent ranked on lineup gain, usage and trend, and typed news (injury, practice, role, trade, camp), including openings created by injured or traded teammates. ${I.scanned} scanned, ${I.withNews} with news.${I.flags.degraded ? ' <b>News feed partly stale</b> — treat news reasons with care.' : ''}${I.flags.disabled ? ' <b>News search is off</b> — ranking uses stats only.' : ''}` })}
      ${card('Bye look-ahead', look)}
      ${group(M, 'Proven risers', 'The best-projected free agents this week, plus rising scoring, snap share, trending adds or a lineup upgrade. Ranked by projection: in the 2025-26 replay this order gained about 9 lineup points over three weeks per claim', w.groups.risers, w, 'No unrostered player clears the bar this week.', I)}
      ${group(M, 'Handcuff stashes', 'The next man up behind your starting backs', w.groups.cuffs, w, 'No unrostered handcuffs for your backs.', I)}
      ${group(M, 'Lottery tickets', M.mode === 'dynasty' ? 'Trending, young with a growing role (dynasty value), or a talented player stashable on IR' : 'Trending, or a talented player stashable on IR (youth alone is not a reason in redraft)', w.groups.lottery, w, 'Nothing interesting beyond the lists above.', I)}
      <div class="grid g2">
        ${card('Defense streams', streamTable(M, w.streams.DEF, 'DEF'), { cls: 'flush', sub: `Opponent team total under ~20.5 is a soft spot${leagueFormat(M).def.text ? ` (this league pays ${leagueFormat(M).def.text})` : ''}` })}
        ${card('Kicker streams', streamTable(M, w.streams.K, 'K'), { cls: 'flush', sub: leagueFormat(M).k.text ? `This league pays ${leagueFormat(M).k.text}${leagueFormat(M).k.longBonus ? ': long-range kickers in domes or calm weather earn more' : ''}` : 'Kickers by matchup and weather' })}
      </div>
      ${sourcesCard()}
      ${card('Recent drops by rivals', drops, { cls: 'flush', sub: 'Last 7 days — worth a no-cost claim if still unclaimed' })}
      ${card('How the tiers work', Object.keys(tierName).map((k) => `<p style="margin-bottom:6px"><span class="chip chip-tier${k}">T${k} · ${tierName[k]}</span> <span class="muted">${tierHelp[k]}</span></p>`).join('') + `<p class="note">Tier is set from how much the player would raise your best legal lineup this week; a Tier 2 add worth less for the rest of the season than the player he replaces drops to Tier 3 (not worth priority). Value is the same ${M.mode === 'dynasty' ? 'dynasty' : 'rest-of-season'} number as the Values page. Within a tier, candidates are ranked by this week's projection, which beat the old signal-based order in a replay of this league's 2025-26 seasons (about 9 lineup points per claim over three weeks vs 2). On synthetic 2022-25 leagues, tier 1 claims gained 25.6 points, tier 2 15.0 and tier 3 8.9. Injured stashes are free-agency adds, not claims. Always check the news before a claim is final.</p>`)}
    </div>`;
}
const me_count = (M) => M.me.players.length;
