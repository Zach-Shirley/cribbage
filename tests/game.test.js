import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newGame, deal, discardBoth, playCard, pegPlay, applyShow, nextShow, showInfo, skunkLevel,
  addScore, seededRng, valueOf, handTotal, RANKS, TARGET,
} from '../js/engine.js';
import { viewFor, chooseDiscard, choosePlay } from '../js/bot.js';
import { simulateGame, match } from '../js/sim.js';

const C = (s) => 'SHDC'.indexOf(s.at(-1)) * 13 + RANKS.indexOf(s.slice(0, -1));
const H = (s) => (s ? s.split(' ').map(C) : []);

/** Run a scripted pegging: plays alternate automatically per the rules. */
function pegging(hand0, hand1, firstTurn, plays) {
  const ps = { hands: [H(hand0), H(hand1)], seq: [], count: 0, turn: firstTurn, last: -1, done: false };
  const pts = [0, 0];
  const log = [];
  for (const card of H(plays)) {
    for (const e of pegPlay(ps, card)) {
      if (e.points) pts[e.player] += e.points;
      log.push(e.type === 'play' ? `p${e.player}` : e.type === 'go' ? `go${e.player}` : e.type);
    }
  }
  return { ps, pts, log };
}

test('deal: six cards each, non-dealer first, forty left', () => {
  const g = newGame(seededRng(1), 0);
  assert.equal(g.hands[0].length, 6);
  assert.equal(g.hands[1].length, 6);
  assert.equal(g.deck.length, 40);
  assert.equal(new Set([...g.hands[0], ...g.hands[1], ...g.deck]).size, 52);
  assert.equal(g.phase, 'discard');
});

test('discard: crib gets four cards, starter is cut, non-dealer leads', () => {
  const g = newGame(seededRng(2), 1);
  const ev = discardBoth(g, g.hands[0].slice(0, 2), g.hands[1].slice(0, 2));
  assert.equal(g.crib.length, 4);
  assert.equal(g.hands[0].length, 4);
  assert.equal(ev[0].type, 'starter');
  assert.equal(g.phase, 'peg');
  assert.equal(g.peg.turn, 0);
  assert.throws(() => discardBoth(g, [], []));
});

test('discard: must be two of your own cards', () => {
  const g = newGame(seededRng(3), 0);
  assert.throws(() => discardBoth(g, [g.hands[0][0]], g.hands[1].slice(0, 2)));
  assert.throws(() => discardBoth(g, [g.hands[0][0], g.hands[0][0]], g.hands[1].slice(0, 2)));
  assert.throws(() => discardBoth(g, g.hands[1].slice(0, 2), g.hands[1].slice(0, 2)));
});

test('his heels: a Jack starter gives the dealer two, and can win the game', () => {
  let seen = 0;
  for (let seed = 0; seed < 400 && seen < 3; seed++) {
    const g = newGame(seededRng(seed), 0);
    if (g.deck.at(-1) % 13 !== 10) continue;
    seen++;
    const ev = discardBoth(g, g.hands[0].slice(0, 2), g.hands[1].slice(0, 2));
    assert.deepEqual(ev[1], { type: 'heels', player: 0, points: 2 });
    assert.deepEqual(g.scores, [2, 0]);
  }
  assert.ok(seen > 0);
  const g = newGame(seededRng(5), 0);
  g.scores = [119, 100];
  g.deck[g.deck.length - 1] = [10, 23, 36, 49].find((j) => !g.hands[0].includes(j) && !g.hands[1].includes(j));
  discardBoth(g, g.hands[0].slice(0, 2), g.hands[1].slice(0, 2));
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 0);
});

test('pegging: go, then the same player keeps playing, then one for the go', () => {
  // Count 30 after K K Q; p1 cannot play, p0 cannot play either -> p0 (last) gets the go.
  const r = pegging('KS QS 2S 3S', 'KH 9H 8H 7H', 0, 'KS KH QS');
  assert.deepEqual(r.log, ['p0', 'p1', 'p0', 'go1', 'last', 'reset']);
  assert.deepEqual(r.pts, [1, 2]); // p1 paired the King; p0 got the go
  assert.equal(r.ps.count, 0);
  assert.equal(r.ps.turn, 1); // the player who said go leads next
});

test('pegging: after a go the other player continues while able', () => {
  // 10 + 10 + 9 = 29: p1 holds only high cards and says go; p0 plays the Ace then the other Ace.
  const r = pegging('10S 9S AS AD', '10H KH QH JH', 0, '10S 10H 9S');
  assert.deepEqual(r.log, ['p0', 'p1', 'p0', 'go1']);
  assert.equal(r.ps.turn, 0);
  const more = [];
  for (const e of pegPlay(r.ps, C('AS'))) more.push(e.type);
  assert.deepEqual(more, ['play']); // 30, p1 still cannot play, p0 can
  assert.equal(r.ps.turn, 0);
  const ev = pegPlay(r.ps, C('AD'));
  assert.equal(ev[0].count, 31);
  assert.deepEqual(ev[0].items.map((i) => i.kind).sort(), ['pair', 'thirtyone']);
  assert.deepEqual(ev.map((e) => e.type), ['play', 'reset']); // 31 scores two, no extra go point
  assert.equal(r.ps.turn, 1);
});

test('pegging: thirty-one gives two and no go point', () => {
  const r = pegging('10S KS 2S 3S', '4H 7H 8H 9H', 0, '10S 4H KS 7H');
  assert.deepEqual(r.pts, [0, 2]);
  assert.deepEqual(r.log, ['p0', 'p1', 'p0', 'p1', 'reset']);
  assert.equal(r.ps.turn, 0);
});

test('pegging: last card of all scores one, or two for thirty-one', () => {
  const a = pegging('2S', '3H', 0, '2S 3H');
  assert.deepEqual(a.pts, [0, 1]);
  assert.equal(a.ps.done, true);
  assert.equal(a.log.at(-1), 'last');
  const b = pegging('10S KS', '4H 7H', 0, '10S 4H KS 7H');
  assert.deepEqual(b.pts, [0, 2]);
  assert.equal(b.ps.done, true);
  assert.equal(b.log.includes('last'), false);
});

test('pegging: a player with cards left plays them out alone', () => {
  // p1 runs out first; p0 finishes and pegs along the way.
  const r = pegging('4S 5S 6S 7S', '9H', 0, '4S 9H 5S 6S 7S');
  assert.equal(r.ps.done, true);
  // 4, 13, 18, 24, then the 7 makes 31 (two) and a run of 5 6 7 (three).
  assert.deepEqual(r.pts, [5, 0]);
});

test('pegging: cannot pass 31 or play out of turn', () => {
  const g = newGame(seededRng(9), 0);
  discardBoth(g, g.hands[0].slice(0, 2), g.hands[1].slice(0, 2));
  assert.throws(() => playCard(g, 0, g.hands[0][0])); // dealer does not lead
  const ps = { hands: [H('KS QS'), H('KH 5H')], seq: H('10S 10H 9S'), count: 29, turn: 0, last: 1, done: false };
  assert.throws(() => pegPlay(ps, C('KS')));
});

test('the count never passes 31 and every card is played, in many random games', () => {
  const rng = seededRng(11);
  for (let i = 0; i < 300; i++) {
    const g = newGame(rng, i % 2);
    discardBoth(g, g.hands[0].slice(0, 2), g.hands[1].slice(0, 2));
    let plays = 0;
    while (g.phase === 'peg') {
      const p = g.peg.turn;
      const legal = g.hands[p].filter((c) => valueOf(c) <= 31 - g.peg.count);
      assert.ok(legal.length > 0, 'the player to move always has a card to play');
      playCard(g, p, legal[Math.floor(rng() * legal.length)]);
      assert.ok(!g.peg || g.peg.count <= 31);
      plays++;
    }
    if (g.phase === 'show') assert.equal(plays, 8);
  }
});

test('show order: non-dealer, dealer, crib; then the deal passes', () => {
  const g = newGame(seededRng(21), 0);
  discardBoth(g, g.hands[0].slice(0, 2), g.hands[1].slice(0, 2));
  while (g.phase === 'peg') playCard(g, g.peg.turn, g.hands[g.peg.turn].find((c) => valueOf(c) <= 31 - g.peg.count));
  assert.equal(g.phase, 'show');
  const order = [];
  for (let step = 0; step < 3; step++) {
    const info = showInfo(g);
    order.push([info.player, info.isCrib]);
    assert.equal(info.total, handTotal(info.cards, g.starter, info.isCrib));
    const before = g.scores[info.player];
    applyShow(g);
    applyShow(g); // a second call must not score twice
    assert.equal(g.scores[info.player], before + info.total);
    nextShow(g, seededRng(1));
  }
  assert.deepEqual(order, [[1, false], [0, false], [0, true]]);
  assert.equal(g.dealer, 1);
  assert.equal(g.phase, 'discard');
  assert.equal(g.hands[0].length, 6);
});

test('the non-dealer counts first and can win before the dealer shows', () => {
  const g = newGame(seededRng(22), 0);
  discardBoth(g, g.hands[0].slice(0, 2), g.hands[1].slice(0, 2));
  while (g.phase === 'peg') playCard(g, g.peg.turn, g.hands[g.peg.turn].find((c) => valueOf(c) <= 31 - g.peg.count));
  g.scores = [120, 120];
  g.keep[1] = H('5S 5H 5C JD');
  g.starter = C('5D');
  applyShow(g);
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 1);
  assert.equal(g.scores[1], TARGET);
  nextShow(g, seededRng(1)); // nothing more happens
  assert.equal(g.phase, 'over');
});

test('pegging out ends the game at once', () => {
  const g = newGame(seededRng(23), 0);
  discardBoth(g, g.hands[0].slice(0, 2), g.hands[1].slice(0, 2));
  g.scores = [0, 120];
  g.hands[1].splice(0, 4, ...H('7S 2H 3H 4H'));
  g.hands[0].splice(0, 4, ...H('8S 9D 10D KD'));
  g.keep = [[...g.hands[0]], [...g.hands[1]]];
  playCard(g, 1, C('7S'));
  assert.equal(g.phase, 'peg');
  g.scores = [119, 0];
  const ev = playCard(g, 0, C('8S')); // fifteen for two
  assert.equal(ev.at(-1).points, 2);
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 0);
  assert.equal(g.scores[0], 121);
});

test('skunks', () => {
  const g = newGame(seededRng(1), 0);
  assert.equal(skunkLevel(g), 'none');
  g.scores = [120, 90];
  addScore(g, 0, 5);
  assert.equal(g.scores[0], 121);
  assert.equal(skunkLevel(g), 'skunk');
  g.scores[1] = 91;
  assert.equal(skunkLevel(g), 'none');
  g.scores[1] = 60;
  assert.equal(skunkLevel(g), 'double');
  g.scores[1] = 61;
  assert.equal(skunkLevel(g), 'skunk');
});

test('back peg follows the front peg', () => {
  const g = newGame(seededRng(1), 0);
  addScore(g, 0, 4);
  addScore(g, 0, 6);
  assert.deepEqual([g.prev[0], g.scores[0]], [4, 10]);
});

// --- Bots ----------------------------------------------------------------

test('bots finish whole games at every level', () => {
  const rng = seededRng(31);
  for (const levels of [['easy', 'easy'], ['medium', 'easy'], ['hard', 'medium'], ['hard', 'hard']]) {
    for (let i = 0; i < 3; i++) {
      const g = simulateGame(levels, rng, i % 2);
      assert.equal(g.phase, 'over');
      assert.equal(g.scores[g.winner], 121);
      assert.ok(g.scores[1 - g.winner] < 121);
    }
  }
});

test('bots cannot see hidden cards: swapping them changes nothing', () => {
  for (const level of ['easy', 'medium', 'hard']) {
    for (let seed = 1; seed <= 12; seed++) {
      const g = newGame(seededRng(seed), seed % 2);
      // Discard decision: replace the opponent's hand and the deck with other cards.
      const g2 = structuredClone(g);
      const hidden = [...g2.hands[0], ...g2.deck].reverse();
      g2.hands[0] = hidden.slice(0, 6);
      g2.dealt[0] = [...g2.hands[0]];
      g2.deck = hidden.slice(6);
      assert.deepEqual(
        chooseDiscard(viewFor(g, 1), level, seededRng(seed)),
        chooseDiscard(viewFor(g2, 1), level, seededRng(seed)),
      );

      // Pegging decision: give the opponent different unplayed cards of the same number.
      discardBoth(g, g.hands[0].slice(0, 2), g.hands[1].slice(0, 2));
      if (g.phase !== 'peg') continue;
      if (g.peg.turn === 0) playCard(g, 0, g.hands[0][0]);
      if (g.phase !== 'peg' || g.peg.turn !== 1) continue;
      const g3 = structuredClone(g);
      g3.peg.hands = g3.hands;
      const pool = [...g3.deck, ...g3.crib.filter((c) => !g3.discards[1].includes(c))];
      const n = g3.hands[0].length;
      const swapped = pool.slice(0, n);
      g3.keep[0] = g3.keep[0].map((c) => (g3.hands[0].includes(c) ? swapped[g3.hands[0].indexOf(c)] : c));
      g3.hands[0].splice(0, n, ...swapped);
      assert.equal(
        choosePlay(viewFor(g, 1), level, seededRng(seed)),
        choosePlay(viewFor(g3, 1), level, seededRng(seed)),
      );
    }
  }
});

test('the view holds no hidden cards', () => {
  const g = newGame(seededRng(41), 0);
  discardBoth(g, g.hands[0].slice(0, 2), g.hands[1].slice(0, 2));
  playCard(g, 1, g.hands[1][0]);
  const text = JSON.stringify(viewFor(g, 1));
  const view = viewFor(g, 1);
  const visible = new Set([...view.hand, ...view.dealt, view.starter, ...view.seq, ...view.myPlayed, ...view.oppPlayed]);
  for (const c of g.hands[0]) assert.equal(visible.has(c), false);
  for (const c of g.discards[0]) assert.equal(visible.has(c), false);
  assert.equal(text.includes('deck'), false);
  assert.equal(text.includes('crib'), false);
});

test('bots take the obvious points', () => {
  const view = {
    isDealer: false, hand: H('8S 2H KD'), dealt: H('8S 2H KD 3C 4C 9C'), starter: C('AS'),
    seq: H('7H'), count: 7, myPlayed: [], oppPlayed: H('7H'), oppLeft: 3, oppGoOver: 0, scores: [50, 50],
  };
  assert.equal(choosePlay(view, 'medium', seededRng(1)), C('8S'));
  assert.equal(choosePlay(view, 'hard', seededRng(1)), C('8S'));
  // One point from winning: any scoring card must be played.
  const win = { ...view, scores: [119, 119], hand: H('7S 2H'), dealt: H('7S 2H KD 3C 4C 9C') };
  assert.equal(choosePlay(win, 'hard', seededRng(2)), C('7S'));
});

test('strength ladder: each level beats the one below over paired seats', () => {
  // Small samples so the test stays quick; tools/strength.mjs measures properly.
  const a = match(['medium', 'easy'], 200, seededRng(51));
  assert.ok(a.wins[0] > a.wins[1] + 20, `medium vs easy ${a.wins}`);
  const b = match(['hard', 'medium'], 60, seededRng(52));
  assert.ok(b.margin > 0, `hard vs medium ${b.wins} margin ${b.margin}`);
});
