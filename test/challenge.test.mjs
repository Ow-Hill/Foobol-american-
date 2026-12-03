// Challenge the site's advice: "what about player X instead?" and the log of who was right.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildModel } from '../public/js/model.js';
import { challenge, suggestions, weeksAhead } from '../public/js/challenge.js';
import { league, NOW } from './fixtures/league.mjs';

const require = createRequire(import.meta.url);
const { recordChallenge, removeChallenge, scoreChallenges } = require('../lib/challenges.js');

test('start: the site keeps a clearly better starter and prices going your way', () => {
  const M = buildModel(league(), 1, NOW);
  // Cy Cook (RB, 15) starts; Di Dash (RB, 9) is the alternative
  const c = challenge(M, 'start', '1003', '1004');
  assert.equal(c.verdict, 'site');
  assert.equal(c.band, 'clear');
  assert.equal(c.metric.site, 15);
  assert.equal(c.metric.alt, 9);
  assert.equal(c.cost.pts, 6);
  assert.ok(c.rows.some((r) => r.label === 'Projection this week' && r.edge === 'site'));
  assert.ok(c.flips.some((f) => /about 6\.0 more projected points/.test(f)), c.flips.join(' | '));
  if (c.cost.winSite != null) assert.ok(c.cost.winSite > c.cost.winAlt);
  assert.match(c.prompt, /ff-command-center/);
});

test('start: a close call is a toss-up, and the numbers can side with you', () => {
  const M = buildModel(league((s) => { s.players['1004'].proj.pts = 14.5; }), 1, NOW);
  assert.equal(challenge(M, 'start', '1003', '1004').verdict, 'toss');
  const M2 = buildModel(league((s) => { s.players['1004'].proj.pts = 25; }), 1, NOW);
  const c = challenge(M2, 'start', '1003', '1004');
  assert.equal(c.verdict, 'alt');
  assert.match(c.headline, /You have a point/);
});

test('start: a free agent alternative is flagged as not on your roster', () => {
  const M = buildModel(league(), 1, NOW);
  const c = challenge(M, 'start', '1006', '5001');
  assert.ok(c.flips.some((f) => /not on your roster/.test(f)));
});

test('add and drop: judged on lineup points over the weeks that count', () => {
  const M = buildModel(league(), 1, NOW);
  assert.deepEqual(weeksAhead(M).slice(0, 2), [10, 11]);
  const a = challenge(M, 'add', '5001', '5003');
  assert.ok(['site', 'toss', 'alt'].includes(a.verdict));
  assert.equal(a.metric.unit, 'pts');
  assert.ok(a.metric.site >= a.metric.alt, 'Romeo (12) should add more than Tango (5)');
  const d = challenge(M, 'drop', '1006', '1003');
  // dropping a starting RB costs far more than dropping a bench WR
  assert.equal(d.verdict, 'site');
  assert.ok(d.metric.alt > d.metric.site);
});

test('no comparison for the same player or an unknown one', () => {
  const M = buildModel(league(), 1, NOW);
  assert.equal(challenge(M, 'start', '1003', '1003'), null);
  assert.equal(challenge(M, 'start', '1003', 'nope'), null);
  assert.equal(challenge(M, 'trade', '1003', '1004'), null);
});

test('suggestions: bench players for a start, spare players for a drop, free agents for an add', () => {
  const M = buildModel(league(), 1, NOW);
  const s = suggestions(M, 'start', '1003');
  assert.ok(s.length && s.every((id) => id !== '1003' && (M.P(id).own === 1 || M.P(id).own == null)));
  assert.equal(M.P(s[0]).own, 1); // your own players first, free agents only to fill out a short list
  const f = suggestions(M, 'add', '5001');
  assert.ok(f.length && f.every((id) => M.P(id).own == null));
  const d = suggestions(M, 'drop', '1006');
  assert.ok(d.every((id) => M.P(id).own === 1));
});

test('log: one entry per pair, validated, scored after the games, undo works', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ch-')), 'challenges.json');
  const opts = { file, now: 1 };
  assert.ok(recordChallenge({ kind: 'trade', site: '1', alt: '2', choice: 'mine', week: 10 }, 'L', opts).error);
  assert.ok(recordChallenge({ kind: 'start', site: '1', alt: '1', choice: 'mine', week: 10 }, 'L', opts).error);
  assert.ok(recordChallenge({ kind: 'start', site: '1', alt: '2', choice: 'maybe', week: 10 }, 'L', opts).error);
  recordChallenge({ kind: 'start', site: 'A', alt: 'B', choice: 'site', week: 9, reason: 'hunch' }, 'L', opts);
  recordChallenge({ kind: 'start', site: 'A', alt: 'B', choice: 'mine', week: 9, reason: 'matchup\nis soft' }, 'L', opts); // replaces
  recordChallenge({ kind: 'drop', site: 'A', alt: 'B', choice: 'mine', week: 8 }, 'L', opts);
  recordChallenge({ kind: 'add', site: 'A', alt: 'B', choice: 'mine', week: 10 }, 'L', opts);
  recordChallenge({ kind: 'start', site: 'A', alt: 'B', choice: 'mine', week: 9 }, 'OTHER', opts);
  const snap = {
    meta: { week: 10 },
    players: {
      A: { hist: [{ w: 8, pts: 20 }, { w: 9, pts: 5 }] },
      B: { hist: [{ w: 8, pts: 6 }, { w: 9, pts: 12 }] },
    },
  };
  const r = scoreChallenges(snap, 'L', { file });
  assert.equal(r.total, 3);
  assert.equal(r.open, 1); // the week-10 add waits for weeks 10 and 11
  const start = r.rows.find((x) => x.kind === 'start');
  assert.equal(start.reason, 'matchup is soft');
  assert.equal(start.choice, 'mine');
  assert.equal(start.result, 'right'); // B 12 beat A 5
  const drop = r.rows.find((x) => x.kind === 'drop');
  // site wanted to drop A (25 over two weeks), you dropped B (18) instead: keeping A was right
  assert.equal(drop.result, 'right');
  assert.equal(r.tally.mine.right, 2);
  assert.equal(r.tally.mine.pts, 7 + 7);
  removeChallenge({ kind: 'start', site: 'A', alt: 'B', week: 9 }, 'L', { file });
  assert.equal(scoreChallenges(snap, 'L', { file }).total, 2);
});
