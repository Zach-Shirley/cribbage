import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreHand, handTotal, pegItems, seededRng, shuffledDeck, RANKS, SUITS } from '../js/engine.js';

/** 'JH' / '10S' / '5D' -> card number. */
const C = (s) => {
  const suit = 'SHDC'.indexOf(s.at(-1));
  const rank = RANKS.indexOf(s.slice(0, -1));
  assert.ok(suit >= 0 && rank >= 0, `bad card ${s}`);
  return suit * 13 + rank;
};
const H = (s) => s.split(' ').map(C);
const count = (hand, starter, crib = false) => {
  const full = scoreHand(H(hand), C(starter), crib);
  assert.equal(handTotal(H(hand), C(starter), crib), full.total, 'fast and detailed counts agree');
  return full;
};
const kinds = (r) => r.items.map((i) => `${i.kind}:${i.points}`).sort().join(' ');

test('sanity: suits and ranks line up', () => {
  assert.equal(SUITS.length, 4);
  assert.equal(C('AS'), 0);
  assert.equal(C('KC'), 51);
});

test('the 29 hand: three fives and the Jack, starter is the fourth five in the Jack suit', () => {
  const r = count('5S 5H 5C JD', '5D');
  assert.equal(r.total, 29);
  assert.equal(r.items.filter((i) => i.kind === 'fifteen').length, 8); // 4 with the Jack, 4 of three fives
  assert.equal(kinds(r).includes('pair:12'), true);
  assert.equal(kinds(r).includes('nobs:1'), true);
});

test('28: four fives in hand and a ten-card', () => {
  assert.equal(count('5S 5H 5C 5D', 'KD').total, 28);
  // The Jack as starter earns no nobs.
  assert.equal(count('5S 5H 5C 5D', 'JD').total, 28);
});

test('zero hands', () => {
  assert.equal(count('2S 4H 6D 8C', '10S').total, 0);
  assert.equal(count('2S 4H 6D 8C', 'QH').total, 0);
});

test('fifteens with two, three, four and five cards', () => {
  assert.equal(count('7S 8H 2D QC', 'KS').total, 2); // 7+8
  assert.equal(count('AS 4H 10D 2C', '6S').total, 2); // A+4+10
  assert.equal(count('AS 2H 4D 8C', 'KS').total, 4); // A+2+4+8 and A+4+10
  assert.equal(count('AS AH 2D 3C', '8S').total, 10); // A+A+2+3+8 (2), pair (2), two runs of three (6)
});

test('pairs, three and four of a kind', () => {
  assert.equal(count('2S 2H 6D 8C', 'KS').total, 2);
  assert.equal(count('2S 2H 2D 8C', 'KS').total, 6);
  assert.equal(count('2S 2H 2D 2C', 'KS').total, 12);
  assert.equal(count('2S 2H 8D 8C', 'KS').total, 4);
});

test('runs: single, double, triple, double-double', () => {
  assert.equal(count('JH QH KD 2C', '7S').total, 3);
  assert.equal(count('AS 2H 3D 9C', 'KS').total, 7); // run, 2+3+K, A+2+3+9
  assert.equal(count('9S 10H JD QC', '2S').total, 4);
  assert.equal(count('9S 10H JD QC', 'KS').total, 5);
  // Double run of three: 2 runs + pair = 8
  assert.equal(count('AS AH 2D 3C', '7S').total, 8);
  // Double run of four: 2 x 4 + pair = 10
  assert.equal(count('AS AH 2D 3C', '4S').total, 10);
  // Triple run: 3 x 3 + 6 = 15
  assert.equal(count('AS AH AD 2C', '3S').total, 15);
  // Double-double run: 4 x 3 + two pairs = 16
  assert.equal(count('AS AH 2D 2C', '3S').total, 16);
  const r = count('AS AH 2D 2C', '3S');
  assert.equal(r.items.filter((i) => i.kind === 'run').length, 4);
});

test('Ace is low only: Q K A is not a run', () => {
  assert.equal(count('QS KH AD 7C', '3S').total, 0);
  assert.equal(count('JH QH KD 2C', '8S').total, 3);
});

test('runs need consecutive ranks, not consecutive values', () => {
  // 10 J Q K are four ranks; 10 Q K with no Jack is nothing.
  assert.equal(count('10S QH KD 2C', '7S').total, 0);
});

test('well-known hands', () => {
  // 7 7 8 8 9: four runs of 3 (12), two pairs (4), four fifteens (8)
  assert.equal(count('7S 7H 8D 8C', '9S').total, 24);
  // 4 4 5 6 6: four runs (12), two pairs (4), four fifteens (8)
  assert.equal(count('4S 4H 5D 6C', '6S').total, 24);
  // 4 5 5 5 6: three runs (9), six for the fives, fifteens: 4+5+6 x3 (6), 5+5+5 (2)
  assert.equal(count('4S 5H 5D 5C', '6S').total, 23);
  // 6 7 8 9 9: two runs of four (8), pair (2), fifteens 6+9 x2, 7+8 (6)
  assert.equal(count('6S 7H 8D 9C', '9S').total, 16);
  // 5 5 10 J Q : run 3, pair 2, fifteens 5+ten-card x6 (12) = 17
  assert.equal(count('5S 5H 10D JC', 'QS').total, 17);
  // 3 3 3 3 9: twelve for the threes, fifteens 3+3+9 x6 (12) = 24
  assert.equal(count('3S 3H 3D 3C', '9S').total, 24);
  // 6 6 9 9 3: pairs 4, 6+9 x4 = 8, 6+6+3 = 2, total 14
  assert.equal(count('6S 6H 9D 9C', '3S').total, 14);
});

test('flush: four in hand, five with the starter, never four in the crib', () => {
  assert.equal(count('2S 4S 6S 8S', '10H').total, 4);
  assert.equal(count('2S 4S 6S 8S', '10S').total, 5);
  assert.equal(count('2S 4S 6S 8S', '10H', true).total, 0);
  assert.equal(count('2S 4S 6S 8S', '10S', true).total, 5);
  // Three in hand plus the starter is not a flush.
  assert.equal(count('2S 4S 6S 8H', '10S').total, 0);
});

test('his nobs: Jack in hand matching the starter suit', () => {
  assert.equal(count('JS 2H 4D 8C', '6S').total, 1);
  assert.equal(count('JH 2H 4D 8C', '6S').total, 0);
  // Counts in the crib too.
  assert.equal(count('JS 2H 4D 8C', '6S', true).total, 1);
});

test('every item points at real cards and the items add up', () => {
  const rng = seededRng(7);
  for (let i = 0; i < 20000; i++) {
    const d = shuffledDeck(rng);
    const hand = d.slice(0, 4);
    const starter = d[4];
    for (const crib of [false, true]) {
      const r = scoreHand(hand, starter, crib);
      assert.equal(r.total, handTotal(hand, starter, crib));
      for (const it of r.items) {
        assert.ok(it.points > 0 && it.cards.length > 0);
        for (const c of it.cards) assert.ok(hand.includes(c) || c === starter);
        if (it.kind === 'fifteen') {
          assert.equal(it.cards.reduce((n, c) => n + Math.min((c % 13) + 1, 10), 0), 15);
        }
      }
    }
  }
});

test('all 12,994,800 hands: the score table matches the published one', () => {
  // Number of (hand, starter) combinations for each score, as published in
  // standard cribbage references. 19, 25, 26 and 27 are impossible.
  const expected = [
    1009008, 99792, 2813796, 505008, 2855676, 697508, 1800268, 751324, 1137236, 361224,
    388740, 51680, 317340, 19656, 90100, 9168, 58248, 11196, 2708, 0,
    8068, 2496, 444, 356, 3680, 0, 0, 0, 76, 4,
  ];
  const got = new Array(30).fill(0);
  const hand = [0, 0, 0, 0];
  for (let a = 0; a < 52; a++) {
    for (let b = a + 1; b < 52; b++) {
      for (let c = b + 1; c < 52; c++) {
        for (let d = c + 1; d < 52; d++) {
          hand[0] = a; hand[1] = b; hand[2] = c; hand[3] = d;
          for (let s = 0; s < 52; s++) {
            if (s === a || s === b || s === c || s === d) continue;
            got[handTotal(hand, s)]++;
          }
        }
      }
    }
  }
  assert.equal(got.reduce((n, x) => n + x, 0), 12994800);
  assert.deepEqual(got, expected);
});

// --- Pegging -------------------------------------------------------------

const peg = (cards) => {
  const seq = H(cards);
  const total = seq.reduce((n, c) => n + Math.min((c % 13) + 1, 10), 0);
  return pegItems(seq, total).map((i) => `${i.kind}:${i.points}`).sort().join(' ');
};

test('pegging: fifteen and thirty-one', () => {
  assert.equal(peg('7S 8H'), 'fifteen:2');
  assert.equal(peg('KS QH JD AC'), 'thirtyone:2');
  assert.equal(peg('KS 4H'), '');
});

test('pegging: pairs build up and are broken by another rank', () => {
  assert.equal(peg('4S 4H'), 'pair:2');
  assert.equal(peg('4S 4H 4D'), 'pair:6');
  assert.equal(peg('4S 4H 4D 4C'), 'pair:12');
  assert.equal(peg('4S 9H 4D'), '');
  // Ten and King both count ten but are not a pair.
  assert.equal(peg('10S KH'), '');
});

test('pegging: runs in any order', () => {
  assert.equal(peg('3S 4H 5D'), 'run:3');
  assert.equal(peg('5S 3H 4D'), 'run:3');
  assert.equal(peg('5S 3H 4D 6C'), 'run:4');
  assert.equal(peg('2S 5H 3D 4C 6S'), 'run:5');
  assert.equal(peg('AS 2H 3D 4C 5S 6H 7D'), 'run:7');
  // A stranger in the middle breaks it: 4 6 K 5 is nothing.
  assert.equal(peg('4S 6H KD 5C'), '');
  // 3 4 4: a pair, not a run. Then 5 makes no run (4 4 5 has a duplicate).
  assert.equal(peg('3S 4H 4D'), 'pair:2');
  assert.equal(peg('3S 4H 4D 5C'), '');
  // Only the tail matters: 9 then 2 3 4 scores the run of three.
  assert.equal(peg('9S 2H 3D 4C'), 'run:3');
});

test('pegging: combined scores', () => {
  assert.equal(peg('4S 5H 6D'), 'fifteen:2 run:3');
  assert.equal(peg('7S AH 7D'), 'fifteen:2');
  assert.equal(peg('5S 5H 5D'), 'fifteen:2 pair:6');
  assert.equal(peg('KS 7H 7D 7C'), 'pair:6 thirtyone:2');
});
