// Redraft vs dynasty mode and multi-league support: league list merging, the dynasty value, the
// mode-aware decisions (drops, waivers, scanner), FAAB bids, and the draft guide's mode switch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildModel } from '../public/js/model.js';
import { waiverIntel, waiverSystem, faabBid, scanCandidate } from '../public/js/waiverintel.js';
import { applyMode, buildDraftValues, links, recommend } from '../public/js/draftguide.js';
import { league, NOW } from './fixtures/league.mjs';
import { buildPlayerNews } from '../public/js/playernews.js';
import { board as draftBoard } from './fixtures/draft.mjs';

const require = createRequire(import.meta.url);
const LG = require('../lib/leagues.js');
const DL = require('../lib/draftlive.js');

// ---------------------------------------------------------------- leagues

test('league list: home first, configured leagues keep their roster, discovered ones are deduped', () => {
  const list = LG.mergeLeagues({
    homeId: '100',
    homeRosterId: 4,
    homeLeague: { league_id: '100', name: 'Home', season: '2026', settings: { type: 1, waiver_type: 0 }, total_rosters: 10 },
    configured: [{ id: '200', rosterId: 3, name: 'Work league' }, { id: 300, mode: 'dynasty' }],
    discovered: [
      { league_id: '100', name: 'Home', settings: { type: 1 } },
      { league_id: '200', name: 'Sleeper name', settings: { type: 2, waiver_type: 2 }, total_rosters: 12 },
      { league_id: '400', name: 'Found', settings: { type: 0 } },
    ],
  });
  assert.deepEqual(list.map((l) => l.id), ['100', '200', '300', '400']);
  assert.equal(list[0].home, true);
  assert.equal(list[0].rosterId, 4);
  assert.equal(list[0].type, 'keeper');
  assert.equal(list[0].mode, 'redraft', 'a keeper league starts in redraft mode');
  assert.equal(list[1].name, 'Work league', 'configured name wins');
  assert.equal(list[1].rosterId, 3);
  assert.equal(list[1].type, 'dynasty');
  assert.equal(list[1].mode, 'dynasty', 'mode filled from Sleeper type when config leaves it out');
  assert.equal(list[1].waivers, 'faab');
  assert.equal(list[2].mode, 'dynasty', 'configured mode kept');
  assert.equal(list[3].discovered, true);
});

test('configFor: home league is the config itself; unknown leagues are refused', () => {
  const cfg = { leagueId: '100', defaultRosterId: 4, username: 'me' };
  const list = LG.mergeLeagues({ homeId: '100', homeRosterId: 4, configured: [{ id: '200', rosterId: 3 }] });
  assert.equal(LG.configFor(cfg, list, '100'), cfg);
  assert.equal(LG.configFor(cfg, list, null), cfg);
  const other = LG.configFor(cfg, list, '200');
  assert.equal(other.leagueId, '200');
  assert.equal(other.defaultRosterId, 3);
  assert.equal(other.home, false);
  assert.equal(other.username, 'me');
  assert.equal(LG.configFor(cfg, list, '999'), null);
});

// ---------------------------------------------------------------- values

// Two free-agent receivers who score the same: one a 22-year-old rookie, one 31.
const twins = (s) => {
  s.players['6001'] = { id: '6001', n: 'Young Gun', pos: 'WR', team: 'BBB', inj: null, proj: { pts: 11 }, next: { pts: 11 }, hist: [], own: null, depth: 2, exp: 0, age: 22 };
  s.players['6002'] = { id: '6002', n: 'Old Hand', pos: 'WR', team: 'CCC', inj: null, proj: { pts: 11 }, next: { pts: 11 }, hist: [], own: null, depth: 2, exp: 9, age: 31 };
};

test('redraft mode: age does not matter and every decision reads the rest-of-season value', () => {
  const M = buildModel(league(twins), 1, NOW);
  assert.equal(M.mode, 'redraft');
  assert.equal(M.V.value('6001'), M.V.value('6002'));
  assert.equal(M.valueOf('6001'), M.V.value('6001'));
  assert.equal(M.V.label, 'Rest-of-season value');
});

test('dynasty mode: the young player is worth more, and decisions read the dynasty value', () => {
  const M = buildModel(league(twins), 1, NOW, null, { mode: 'dynasty' });
  assert.equal(M.mode, 'dynasty');
  assert.equal(M.V.value('6001'), M.V.value('6002'), 'this season is still the same');
  assert.ok(M.V.dyn('6001') > M.V.dyn('6002'), `young ${M.V.dyn('6001')} vs old ${M.V.dyn('6002')}`);
  assert.equal(M.valueOf('6001'), M.V.dyn('6001'));
  assert.equal(M.V.future('6001').length, 3);
  assert.ok(M.V.dynRank('6001') < M.V.dynRank('6002'));
  // the trade value follows the mode; the explicit horizons do not
  assert.ok(M.V.tv('6001') > M.V.tv('6002'));
  assert.equal(M.V.tvH('6001', 'now'), M.V.tvH('6002', 'now'));
  const R = buildModel(league(twins), 1, NOW);
  assert.equal(M.V.tvH('6001', 'dynasty'), R.V.tvH('6001', 'dynasty'), 'dynasty horizon is the same in either mode');
});

test('dynasty values stay 0-100 with the best asset at 100', () => {
  const M = buildModel(league(twins), 1, NOW, null, { mode: 'dynasty' });
  const top = Math.max(...M.V.rows.map((r) => r.dyn));
  assert.equal(top, 100);
  for (const r of M.V.rows) assert.ok(r.dyn >= 0 && r.dyn <= 100);
});

test('the dynasty trade market gets a 30% say only in dynasty values', () => {
  const s = league(twins);
  s.players['6002'].mktD = { v: 100, rank: 1 };
  const M = buildModel(s, 1, NOW, null, { mode: 'dynasty' });
  const r = M.V.by['6002'];
  assert.ok(Math.abs(r.dyn - (0.7 * r.dynSite + 30)) < 0.11);
  assert.equal(M.V.market('6002'), 100);
  assert.equal(buildModel(s, 1, NOW).V.market('6002'), null, 'redraft reads the redraft market only');
});

// ---------------------------------------------------------------- waivers

test('lottery tickets: youth is a reason in dynasty only', () => {
  const young = (s) => {
    twins(s);
    s.players['6001'].proj.pts = 3.5;
    s.players['6001'].next.pts = 3.5;
    // five better-projected free agents take the "top projected" riser spots
    for (let i = 0; i < 5; i++) s.players['70' + i] = { id: '70' + i, n: 'Vet ' + i, pos: 'WR', team: 'DDD', inj: null, proj: { pts: 9 + i }, next: { pts: 9 }, hist: [], own: null, exp: 6, age: 28 };
  };
  const R = buildModel(league(young), 1, NOW).waiverPlan();
  const D = buildModel(league(young), 1, NOW, null, { mode: 'dynasty' }).waiverPlan();
  const why = (w) => [...w.groups.lottery, ...w.groups.risers].find((c) => c.id === '6001')?.why || [];
  assert.ok(!why(R).some((x) => /young/.test(x)));
  assert.ok(why(D).some((x) => /young \(year 1\) — dynasty stash/.test(x)), JSON.stringify(why(D)));
});

test('scanner: a young riser gets the dynasty lens and stash bonus in dynasty mode only', () => {
  const s = league(twins);
  s.players['6001'].hist = [4, 5, 6, 8, 9, 11].map((pts, i) => ({ w: i + 4, pts, snp: 40 + i * 6, tgt: 3 + i, rec: 2 + i }));
  const byPid = new Map();
  const R = buildModel(s, 1, NOW);
  const D = buildModel(league((x) => { twins(x); x.players['6001'].hist = s.players['6001'].hist; }), 1, NOW, null, { mode: 'dynasty' });
  const c = (M) => ({ id: '6001', p: M.P('6001'), impact: 0, impactNext: 0 });
  const r = scanCandidate(R, c(R), byPid);
  const d = scanCandidate(D, c(D), byPid);
  assert.equal(r.dynUp, 0);
  assert.ok(d.dynUp > 0, 'dynasty lens on');
  assert.ok(d.score >= r.score);
  assert.ok(d.reasons.some((x) => x.kind === 'dynasty'));
  assert.ok(!r.reasons.some((x) => x.kind === 'dynasty'));
});

test('waiver system: rolling and reverse leagues have no bids; FAAB bids scale with tier and the calendar', () => {
  const M = buildModel(league(), 1, NOW);
  assert.equal(waiverSystem(M).kind, 'rolling');
  assert.equal(faabBid(M, { tier: 1 }), null);

  const faab = (week, used = 40) => buildModel(league((s) => {
    s.meta.week = week;
    s.league.settings.waiver_type = 2;
    s.league.settings.waiver_budget = 100;
    s.teams[0].faabUsed = used;
    s.articles = [];
  }), 1, NOW);
  const F = faab(10);
  const sys = waiverSystem(F);
  assert.deepEqual([sys.kind, sys.budget, sys.left], ['faab', 100, 60]);
  const t1 = faabBid(F, { tier: 1, verdict: 'claim' }, sys);
  const t3 = faabBid(F, { tier: 3, verdict: 'free-agency' }, sys);
  assert.ok(t1.bid > t3.bid, `${t1.bid} > ${t3.bid}`);
  assert.equal(t1.bid, 15, '25% of $60 with 8 weeks left');
  assert.equal(faabBid(F, { tier: 1, verdict: 'avoid' }, sys).bid, 0);
  // Week 16: two weeks left, bids raised x3 (capped at 60% of what is left for tier 1)
  const late = faab(16);
  const t1late = faabBid(late, { tier: 1, verdict: 'claim' });
  assert.equal(t1late.bid, 36);
  assert.match(t1late.why, /2 weeks of season left/);
  // the board carries a bid on every row in a FAAB league
  const I = waiverIntel(F, F.waiverPlan(), buildPlayerNews(F));
  for (const row of I.board) assert.ok(row.faab, row.id);
  assert.equal(I.sys.kind, 'faab');
});

// ---------------------------------------------------------------- draft

test('draft pool keeps redraft and dynasty ADP side by side', () => {
  const players = { a: { n: 'A', pos: 'WR', team: 'AAA' } };
  const projRows = [{ player_id: 'a', stats: { pts_ppr: 200, gp: 17, adp_ppr: 30, adp_dynasty_ppr: 12 } }];
  const pool = DL.buildPool({ draft: { metadata: { scoring_type: 'ppr' } }, league: null, players, projRows });
  assert.equal(pool.a.adp, 30);
  assert.equal(pool.a.adpR, 30);
  assert.equal(pool.a.adpD, 12);
  const dynPool = DL.buildPool({ draft: { metadata: { scoring_type: 'dynasty_ppr' } }, league: null, players, projRows });
  assert.equal(dynPool.a.adp, 12, 'a dynasty draft defaults to dynasty ADP');
});

test('applyMode swaps ADP and the age curve; switching back restores redraft', () => {
  const b = draftBoard();
  b.pool.WR5.adpR = b.pool.WR5.adp;
  b.pool.WR5.adpD = 3;
  b.pool.WR5.age = 22;
  const redraftAdp = b.pool.WR5.adp;
  applyMode(b, 'dynasty');
  assert.equal(b.dynasty, true);
  assert.equal(b.pool.WR5.adp, 3);
  const Vd = buildDraftValues(b);
  assert.ok(Vd.by.WR5.dyn > 1, 'young player gets the dynasty age curve');
  applyMode(b, 'redraft');
  assert.equal(b.dynasty, false);
  assert.equal(b.pool.WR5.adp, redraftAdp);
  const Vr = buildDraftValues(b);
  assert.equal(Vr.by.WR5.dyn, 1);
});

test('dynasty rookies lean half on dynasty ADP when it beats the projection', () => {
  const b = draftBoard();
  const rook = b.pool.WR60;
  rook.exp = 0;
  rook.age = 21;
  rook.adpR = rook.adp;
  rook.adpD = 15; // the market thinks he is a top-15 dynasty asset
  const base = buildDraftValues(applyMode(b, 'redraft')).by.WR60.ppg;
  const V = buildDraftValues(applyMode(b, 'dynasty'));
  assert.ok(V.by.WR60.base.rookieAdp > 0);
  assert.ok(V.by.WR60.ppg > base, `${V.by.WR60.ppg} > ${base}`);
});

test('stack and handcuff notes link a pick to players already on your roster', () => {
  const pool = {
    q: { id: 'q', n: 'Q One', pos: 'QB', team: 'AAA' },
    w: { id: 'w', n: 'W One', pos: 'WR', team: 'AAA' },
    r1: { id: 'r1', n: 'R Start', pos: 'RB', team: 'BBB', depth: 1 },
    r2: { id: 'r2', n: 'R Back', pos: 'RB', team: 'BBB', depth: 2 },
  };
  assert.match(links({ pid: 'w', pos: 'WR', team: 'AAA' }, ['q'], pool)[0].text, /Stacks with your QB Q One/);
  assert.match(links({ pid: 'q', pos: 'QB', team: 'AAA' }, ['w'], pool)[0].text, /Stacks with your WR W One/);
  assert.match(links({ pid: 'r2', pos: 'RB', team: 'BBB', depth: 2 }, ['r1'], pool)[0].text, /Handcuff/);
  assert.equal(links({ pid: 'r1', pos: 'RB', team: 'BBB', depth: 1 }, ['r2'], pool).length, 0, 'the starter is not a cuff of his backup');
  assert.equal(links({ pid: 'w', pos: 'WR', team: 'CCC' }, ['q'], pool).length, 0);
});

test('recommendations carry the stack note once you own the QB', () => {
  const b = draftBoard();
  const V = buildDraftValues(b);
  const qb = V.rows.find((r) => r.pos === 'QB');
  const live = { picks: [{ no: 1, round: 1, slot: 1, rid: 1, pid: qb.pid }], traded: [], status: 'drafting' };
  const rec = recommend(b, V, live, 1, { count: 40 });
  const mate = rec.top.find((c) => (c.r.pos === 'WR' || c.r.pos === 'TE') && c.r.team === qb.team);
  if (mate) assert.ok(mate.why.some((w) => /Stacks with your QB/.test(w)));
});
