// Cribbage bots. They only ever see a "view": their own cards plus what is
// public on the table. Nothing here reads the opponent's hand, the crib or the deck.

import { valueOf, suitOf, handTotal, pegItems, pegLegal, pegPlay, TARGET } from './engine.js';
import { CRIB_OWN, CRIB_OPP } from './cribTable.js';

export const LEVELS = ['easy', 'medium', 'hard'];

/** Everything player `p` is allowed to know. */
export function viewFor(g, p) {
  const o = 1 - p;
  const oppPlayed = g.phase === 'discard' ? [] : g.keep[o].filter((c) => !g.hands[o].includes(c));
  const myPlayed = g.phase === 'discard' ? [] : g.keep[p].filter((c) => !g.hands[p].includes(c));
  return {
    isDealer: g.dealer === p,
    hand: [...g.hands[p]],
    dealt: [...g.dealt[p]],
    starter: g.starter,
    seq: g.peg ? [...g.peg.seq] : [],
    count: g.peg ? g.peg.count : 0,
    myPlayed,
    oppPlayed,
    oppLeft: g.hands[o].length,
    oppGoOver: g.goOver[o],
    oppGo: g.peg ? g.peg.go === o : false,
    scores: [g.scores[p], g.scores[o]],
  };
}

// ---------------------------------------------------------------------------
// Discarding to the crib
// ---------------------------------------------------------------------------

/** Points in a set of cards with no starter: fifteens, pairs, runs, four-flush. */
function partialTotal(cards) {
  const counts = new Array(13).fill(0);
  const ways = new Array(16).fill(0);
  ways[0] = 1;
  let total = 0;
  for (const c of cards) {
    counts[c % 13]++;
    const v = valueOf(c);
    for (let s = 15; s >= v; s--) ways[s] += ways[s - v];
  }
  total += 2 * ways[15];
  for (let r = 0; r < 13; r++) total += counts[r] * (counts[r] - 1);
  for (let r = 0; r < 13; ) {
    if (!counts[r]) { r++; continue; }
    let len = 0;
    let mult = 1;
    while (r < 13 && counts[r]) { mult *= counts[r]; len++; r++; }
    if (len >= 3) total += len * mult;
  }
  if (cards.length === 4 && cards.every((c) => suitOf(c) === suitOf(cards[0]))) total += 4;
  return total;
}

/** Rule-of-thumb worth of two cards in a crib, for the Medium bot. */
function cribGuess(a, b) {
  let v = 0;
  if (a % 13 === b % 13) v += 2;
  if (valueOf(a) + valueOf(b) === 15) v += 2;
  if (a % 13 === 4) v += 1;
  if (b % 13 === 4) v += 1;
  if (Math.abs((a % 13) - (b % 13)) === 1) v += 0.7;
  return v;
}

function splits(cards) {
  const out = [];
  for (let i = 0; i < cards.length; i++) {
    for (let j = i + 1; j < cards.length; j++) {
      out.push({ away: [cards[i], cards[j]], keep: cards.filter((_, k) => k !== i && k !== j) });
    }
  }
  return out;
}

function pickBest(options, valueFn, rng) {
  let best = [];
  let bestV = -Infinity;
  for (const o of options) {
    const v = valueFn(o);
    if (v > bestV + 1e-9) { bestV = v; best = [o]; } else if (v > bestV - 1e-9) best.push(o);
  }
  return best[Math.floor(rng() * best.length)];
}

function mediumDiscard(view, rng) {
  const sign = view.isDealer ? 1 : -1;
  return pickBest(splits(view.hand), (s) => partialTotal(s.keep) + sign * cribGuess(s.away[0], s.away[1]), rng).away;
}

/**
 * Hard: average the kept hand over every starter it cannot see (46 cards),
 * then add or subtract what those two cards are worth in a crib on average.
 */
function hardDiscard(view, rng, tables) {
  const own = tables ? tables.own : CRIB_OWN;
  const opp = tables ? tables.opp : CRIB_OPP;
  const mine = new Set(view.hand);
  const starters = [];
  for (let c = 0; c < 52; c++) if (!mine.has(c)) starters.push(c);
  return pickBest(splits(view.hand), (s) => {
    let sum = 0;
    for (const st of starters) sum += handTotal(s.keep, st);
    const a = s.away[0] % 13;
    const b = s.away[1] % 13;
    const crib = view.isDealer ? own[a][b] : -opp[a][b];
    return sum / starters.length + crib;
  }, rng).away;
}

export function chooseDiscard(view, level, rng, tables) {
  if (level === 'hard') return hardDiscard(view, rng, tables);
  if (level === 'medium' || rng() < 0.5) return mediumDiscard(view, rng);
  const all = splits(view.hand);
  return all[Math.floor(rng() * all.length)].away;
}

// ---------------------------------------------------------------------------
// Pegging
// ---------------------------------------------------------------------------

function mediumPlay(view, legal, rng) {
  return pickBest(legal, (c) => {
    const v = valueOf(c);
    const count = view.count + v;
    const pts = pegItems([...view.seq, c], count).reduce((n, it) => n + it.points, 0);
    let score = pts * 10 + v * 0.1;
    if (count === 5 || count === 21) score -= 3; // a ten-card answers with 15 or 31
    if (view.count === 0 && v < 5) score += 2; // a low lead cannot be made into 15
    return score;
  }, rng);
}

const WIN = 200;

function searchValue(ps, me, needMe, needOpp, alpha, beta) {
  if (ps.done) return 0;
  const p = ps.turn;
  const legal = pegLegal(ps, p);
  let best = p === me ? -Infinity : Infinity;
  let seenRanks = 0;
  for (const card of legal) {
    const bit = 1 << (card % 13);
    if (seenRanks & bit) continue; // suits do not matter in the pegging
    seenRanks |= bit;
    const next = { hands: [[...ps.hands[0]], [...ps.hands[1]]], seq: [...ps.seq], count: ps.count, turn: p, last: ps.last, go: ps.go, done: false };
    const v = lineValue(next, card, me, needMe, needOpp, alpha, beta);
    if (p === me) {
      if (v > best) best = v;
      if (best > alpha) alpha = best;
    } else {
      if (v < best) best = v;
      if (best < beta) beta = best;
    }
    if (alpha >= beta) break;
  }
  return best;
}

/** Play `card` in `ps` (mutates it) and return the point difference for `me` from there on. */
function lineValue(ps, card, me, needMe, needOpp, alpha = -Infinity, beta = Infinity) {
  let diff = 0;
  for (const e of pegPlay(ps, card)) {
    if (!e.points) continue;
    if (e.player === me) {
      diff += e.points;
      needMe -= e.points;
      if (needMe <= 0) return diff + WIN;
    } else {
      diff -= e.points;
      needOpp -= e.points;
      if (needOpp <= 0) return diff - WIN;
    }
  }
  return diff + searchValue(ps, me, needMe, needOpp, alpha - diff, beta - diff);
}

/**
 * Hard: deal the opponent many possible hands from the cards not yet seen,
 * solve the rest of the pegging exactly for each, and play the card that does
 * best on average.
 */
function hardPlay(view, legal, rng, samples = 40) {
  const ranks = new Set(legal.map((c) => c % 13));
  if (ranks.size === 1) return legal[0];

  const known = new Set([...view.dealt, view.starter, ...view.oppPlayed]);
  let pool = [];
  for (let c = 0; c < 52; c++) if (!known.has(c)) pool.push(c);
  const strict = pool.filter((c) => valueOf(c) > view.oppGoOver);
  if (strict.length >= view.oppLeft) pool = strict;

  const totals = new Map(legal.map((c) => [c, 0]));
  const needMe = TARGET - view.scores[0];
  const needOpp = TARGET - view.scores[1];
  const runs = view.oppLeft === 0 ? 1 : samples;
  for (let s = 0; s < runs; s++) {
    for (let i = 0; i < view.oppLeft; i++) {
      const j = i + Math.floor(rng() * (pool.length - i));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const oppHand = pool.slice(0, view.oppLeft);
    for (const card of legal) {
      const ps = { hands: [[...view.hand], oppHand.slice()], seq: [...view.seq], count: view.count, turn: 0, last: -1, go: view.oppGo ? 1 : -1, done: false };
      totals.set(card, totals.get(card) + lineValue(ps, card, 0, needMe, needOpp));
    }
  }
  let bestV = -Infinity;
  for (const v of totals.values()) if (v > bestV) bestV = v;
  const top = legal.filter((c) => totals.get(c) >= bestV - 1e-9 * runs);
  return top.length === 1 ? top[0] : mediumPlay(view, top, rng);
}

export function choosePlay(view, level, rng) {
  const legal = view.hand.filter((c) => valueOf(c) <= 31 - view.count);
  if (legal.length === 0) throw new Error('no legal card');
  if (legal.length === 1) return legal[0];
  if (level === 'hard') return hardPlay(view, legal, rng);
  if (level === 'medium' || rng() < 0.5) return mediumPlay(view, legal, rng);
  return legal[Math.floor(rng() * legal.length)];
}
