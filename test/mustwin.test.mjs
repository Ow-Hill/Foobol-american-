// Must-win page: the last regular-season weeks, every move priced in playoff odds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../public/js/model.js';
import { pushWeeks, mustWin, checklist, gamePlan, MOVE_MIN } from '../public/js/mustwin.js';
import { render } from '../public/js/views/mustwin.js';
import { league, NOW } from './fixtures/league.mjs';

const pl = (id, n, pos, team, proj, extra = {}) => ({ id, n, pos, team, inj: null, proj: { pts: proj }, next: { pts: proj }, hist: [], own: null, depth: null, exp: 4, ...extra });

// Eight teams, six playoff spots, weeks 10-14 left (same shape as playoffs.test.mjs).
function sixTeams(s) {
  s.league.settings.playoff_teams = 6;
  const zeros = ['0', '0', '0', '0', '0'];
  for (const [id, owner, team] of [[5, 'fifth', 'HHH'], [6, 'sixth', 'GGG'], [7, 'seventh', 'FFF'], [8, 'eighth', 'EEE']]) {
    const pid = `${id}001`;
    s.players[pid] = { ...pl(pid, `QB ${owner}`, 'QB', team, 14), own: id };
    s.teams.push({ id, owner, name: owner, w: 5, l: 4, t: 0, pf: 900, pa: 900, wp: id, players: [pid], starters: [pid, ...zeros], reserve: [], taxi: [] });
  }
  const rec = { 1: [4, 5], 2: [6, 3], 3: [6, 3], 4: [5, 4], 5: [5, 4], 6: [4, 5], 7: [3, 6], 8: [3, 6] };
  for (const t of s.teams) [t.w, t.l] = rec[t.id];
  for (let wk = 1; wk <= 9; wk++) s.matchups[wk] = s.teams.map((t, i) => ({ rid: t.id, mid: Math.floor(i / 2) + 1, pts: 90 + ((t.id * 7 + wk * 13) % 40) }));
  const pairs = [[[1, 2], [3, 4], [5, 6], [7, 8]], [[1, 3], [2, 4], [5, 7], [6, 8]], [[1, 4], [2, 3], [5, 8], [6, 7]], [[1, 5], [2, 6], [3, 7], [4, 8]], [[1, 6], [2, 5], [3, 8], [4, 7]]];
  pairs.forEach((week, i) => {
    s.matchups[10 + i] = week.flatMap(([a, b], j) => [{ rid: a, mid: j + 1, pts: 0 }, { rid: b, mid: j + 1, pts: 0 }]);
  });
}

test('push weeks: this week and next, each with its opponent', () => {
  const M = buildModel(league(sixTeams), 1, NOW);
  const w = pushWeeks(M);
  assert.deepEqual(w.map((x) => x.wk), [10, 11]);
  assert.deepEqual(w.map((x) => x.opp.id), [2, 3]);
});

test('push weeks stop at the end of the regular season', () => {
  const M = buildModel(league((s) => { sixTeams(s); s.meta.week = 14; }), 1, NOW);
  assert.deepEqual(pushWeeks(M).map((x) => x.wk), [14]);
});

test('must-win: stakes per game, pickups priced in playoff odds, best first', () => {
  const M = buildModel(league((s) => {
    sixTeams(s);
    // a clear upgrade at WR for me
    s.players['5005'] = pl('5005', 'Vic Victor', 'WR', 'DDD', 19, { ppg: 19 });
  }), 1, NOW);
  const mw = mustWin(M, { n: 1500 });
  assert.equal(mw.weeks.length, 2);
  for (const w of mw.weeks) {
    assert.ok(w.ifWin >= w.ifLose, 'winning never hurts');
    assert.ok(w.p > 0 && w.p < 1);
    assert.ok(w.leverage >= 0);
  }
  assert.ok(mw.winAll >= mw.odds && mw.odds >= mw.loseAll);
  assert.ok(mw.pickups.length > 0);
  assert.equal(mw.pickups[0].id, '5005');
  for (let i = 0; i < mw.pickups.length; i++) {
    const p = mw.pickups[i];
    assert.equal(M.P(p.id).own ?? null, null, 'only free agents');
    assert.ok(p.dOdds >= MOVE_MIN);
    if (i) assert.ok(mw.pickups[i - 1].dOdds >= p.dOdds);
  }
  assert.ok(mw.pickups[0].byWeek.find((b) => b.wk === 10).gain > 4);
});

test('must-win: a free agent your opponent would start shows up as a block for that week', () => {
  const M = buildModel(league((s) => {
    sixTeams(s);
    // a tight end far better than the rival's 6-point starter
    s.players['5004'] = pl('5004', 'Uli Uniform', 'TE', 'BBB', 16, { ppg: 16 });
  }), 1, NOW);
  const mw = mustWin(M, { n: 1500 });
  const b = mw.blocks.find((x) => x.id === '5004' && x.wk === 10);
  assert.ok(b, 'blocked from the Week 10 opponent');
  assert.equal(b.opp.id, 2);
  assert.ok(b.gain >= 1 && b.dOdds >= MOVE_MIN);
});

test('players just dropped are on waivers, not free agents', () => {
  const M = buildModel(league((s) => {
    sixTeams(s);
    s.players['5005'] = pl('5005', 'Vic Victor', 'WR', 'DDD', 19, { ppg: 19 });
    s.transactions = [{ type: 'free_agent', created: NOW - 3600000, rids: [3], adds: {}, drops: { 5005: 3 }, picks: [] }];
  }), 1, NOW);
  const mw = mustWin(M, { n: 800 });
  const p = mw.pickups.find((x) => x.id === '5005');
  assert.ok(p.waivers);
  assert.ok(p.until > NOW);
  const todo = checklist(M, mw);
  assert.ok(todo.some((c) => /Claim Vic Victor \(on waivers until/.test(c.text)));
});

test('checklist: questionable starter, Thursday game, lineup swap, sorted by deadline', () => {
  const M = buildModel(league((s) => {
    sixTeams(s);
    s.meta.week = 11;
    s.schedule[11].games[0].date = '2026-11-27T01:15:00Z'; // Thursday night, week 11 here
    s.schedule[11].games[1].date = '2026-11-29T18:00:00Z';
    s.schedule[11].games[2].date = '2026-11-29T21:25:00Z';
    s.players['1005'].inj = 'Questionable';
    // bench WR who should start over the flex
    s.players['1006'].proj = { pts: 18 };
  }), 1, NOW);
  const mw = mustWin(M, { n: 800 });
  const todo = checklist(M, mw);
  assert.ok(todo.some((c) => /Start Fy Fox over/.test(c.text)), 'swap listed');
  assert.ok(todo.some((c) => /Ed Echo is questionable/.test(c.text)), 'Q starter listed');
  assert.ok(todo.some((c) => /play before Sunday|plays before Sunday/.test(c.text)), 'Thursday game flagged');
  const by = todo.map((c) => c.by ?? M.now);
  for (let i = 1; i < by.length; i++) assert.ok(by[i] >= by[i - 1], 'sorted by deadline');
  const gp = gamePlan(M);
  const kicks = gp.rows.map((r) => r.kick ?? Infinity);
  for (let i = 1; i < kicks.length; i++) assert.ok(kicks[i] >= kicks[i - 1], 'starters by kickoff');
});

test('page renders in the push and goes quiet in the playoffs', () => {
  const M = buildModel(league(sixTeams), 1, NOW);
  const html = render(M);
  assert.match(html, /Must-win/);
  assert.match(html, /What each game is worth/);
  const M2 = buildModel(league((s) => { sixTeams(s); s.meta.week = 15; s.matchups[15] = [{ rid: 1, mid: 1, pts: 0 }, { rid: 3, mid: 1, pts: 0 }]; }), 1, NOW);
  assert.match(render(M2), /regular season is over/);
});

test('week over: flagged once every game of the snapshot week is final or long started', () => {
  assert.equal(buildModel(league(sixTeams), 1, NOW).weekOver, false, 'before kickoff');
  const later = Date.parse('2026-11-30T12:00:00Z'); // Monday morning after the last week-10 game
  assert.equal(buildModel(league(sixTeams), 1, later).weekOver, true, 'saved Week 10 data read after Week 10');
  const mid = Date.parse('2026-11-29T20:00:00Z'); // Sunday afternoon, night game still to come
  assert.equal(buildModel(league(sixTeams), 1, mid).weekOver, false);
  const done = league((s) => { sixTeams(s); for (const g of s.schedule[10].games) g.completed = true; });
  assert.equal(buildModel(done, 1, NOW).weekOver, true, 'ESPN marks every game final');
});
