import test from 'node:test';
import assert from 'node:assert/strict';
import { leagueFormat, playoffSpan, bracketShape, kText, defText, slotText, pprLabel } from '../public/js/format.js';

// James Cook Lovers' real Sleeper settings (2026 season, checked against the league on 2026-12-03)
const JCL_SC = { rec: 1, bonus_rec_te: 0, pass_td: 4, rush_fd: 0, rec_fd: 0, sack: 1, int: 2, def_td: 6, pts_allow_0: 10, pts_allow_28_34: -1, pts_allow_35p: -4, fgm_0_19: 3, fgm_20_29: 3, fgm_30_39: 3, fgm_40_49: 4, fgm_50_59: 5, fgm_50p: 0, fgm_60p: 6 };
const JCL_RP = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'FLEX', 'K', 'DEF', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN'];
const model = (settings, scoring = JCL_SC, rp = JCL_RP, teams = 10, mode = 'redraft') => ({ L: { settings, scoring, rosterPositions: rp }, teams: Array(teams).fill({}), mode });

test('James Cook Lovers format reads as the real league', () => {
  const F = leagueFormat(model({ type: 1, max_keepers: 1, playoff_teams: 6, playoff_week_start: 15, playoff_round_type: 0, waiver_type: 0, trade_deadline: 11 }));
  assert.equal(F.slots, 'QB, 2 RB, 2 WR, TE, 2 FLEX, K, DEF');
  assert.equal(F.summary, '10 teams · Keeper · PPR');
  assert.equal(F.def.text, '+10 for a shutout, −4 at 35+ allowed');
  assert.equal(F.k.text, '3/4/5/6 for under 40/40+/50+/60+');
  assert.equal(F.keepers, 1);
  assert.deepEqual([F.playoff.rounds, F.playoff.byes], [3, 2]);
  assert.equal(playoffSpan(F), 'Weeks 15–17');
  assert.equal(F.waivers, 'rolling priority');
});

test('other formats: dynasty superflex half PPR, FAAB, two-week final', () => {
  const sc = { rec: 0.5, bonus_rec_te: 0.5, pass_td: 6 };
  const F = leagueFormat(model({ type: 2, playoff_teams: 4, playoff_week_start: 15, playoff_round_type: 1, waiver_type: 2, waiver_budget: 200 }, sc, ['QB', 'RB', 'WR', 'SUPER_FLEX', 'BN'], 12));
  assert.equal(F.keepers, 'all');
  assert.ok(F.superflex);
  assert.equal(F.scoring, 'Half PPR · TE premium +0.5 · 6-pt passing TD · Superflex');
  assert.equal(playoffSpan(F), 'Weeks 15–17');
  assert.equal(F.waivers, 'FAAB ($200)');
  assert.equal(leagueFormat(model({ type: 0, max_keepers: 0 })).keepers, 0);
});

test('bracket shapes', () => {
  assert.deepEqual(bracketShape(6), { teams: 6, rounds: 3, byes: 2 });
  assert.deepEqual(bracketShape(4), { teams: 4, rounds: 2, byes: 0 });
  assert.deepEqual(bracketShape(8), { teams: 8, rounds: 3, byes: 0 });
  assert.deepEqual(bracketShape(7), { teams: 7, rounds: 3, byes: 1 });
});

test('labels', () => {
  assert.equal(pprLabel(0), 'Standard (no PPR)');
  assert.equal(pprLabel(0.5), 'Half PPR');
  assert.equal(slotText(['QB', 'WR', 'WR', 'BN', 'IR']), 'QB, 2 WR');
  assert.equal(kText({}).text, '');
  assert.equal(defText({ pts_allow_0: 5 }).pointsAllowedMatters, false);
});
