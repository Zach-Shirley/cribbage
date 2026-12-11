// Cribbage rules: pure functions, no DOM. Two players, game to 121.
// Cards are integers 0..51: rank = c % 13 (0 = Ace .. 12 = King), suit = floor(c / 13).

export const TARGET = 121;
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const SUITS = ['♠', '♥', '♦', '♣'];
export const JACK = 10;

export const rankOf = (c) => c % 13;
export const suitOf = (c) => (c / 13) | 0;
/** Counting value: Ace 1, face cards 10. */
export const valueOf = (c) => Math.min((c % 13) + 1, 10);
export const cardName = (c) => RANKS[c % 13] + SUITS[(c / 13) | 0];

/** Small seeded generator (mulberry32) so games and tests can be replayed. */
export function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffledDeck(rng) {
  const d = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 51; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

// ---------------------------------------------------------------------------
// Counting a hand (the show)
// ---------------------------------------------------------------------------

/**
 * Total for four cards plus the starter. No breakdown; used by the bots and
 * cross-checked against scoreHand in the tests.
 */
export function handTotal(hand, starter, isCrib = false) {
  const counts = new Array(13).fill(0);
  const ways = new Array(16).fill(0);
  ways[0] = 1;
  let total = 0;
  for (let i = 0; i < 5; i++) {
    const c = i < 4 ? hand[i] : starter;
    counts[c % 13]++;
    const v = valueOf(c);
    for (let s = 15; s >= v; s--) ways[s] += ways[s - v];
  }
  total += 2 * ways[15];
  for (let r = 0; r < 13; r++) total += counts[r] * (counts[r] - 1);
  // Runs: one maximal stretch of 3+ consecutive ranks can exist among 5 cards.
  for (let r = 0; r < 13; ) {
    if (!counts[r]) { r++; continue; }
    let len = 0;
    let mult = 1;
    while (r < 13 && counts[r]) { mult *= counts[r]; len++; r++; }
    if (len >= 3) total += len * mult;
  }
  const s0 = suitOf(hand[0]);
  if (suitOf(hand[1]) === s0 && suitOf(hand[2]) === s0 && suitOf(hand[3]) === s0) {
    if (suitOf(starter) === s0) total += 5;
    else if (!isCrib) total += 4;
  }
  for (let i = 0; i < 4; i++) {
    if (hand[i] % 13 === JACK && suitOf(hand[i]) === suitOf(starter)) total += 1;
  }
  return total;
}

/**
 * Full breakdown of a hand for the step-by-step count.
 * Returns { total, items: [{ kind, cards, points, label }] } in the order
 * players say it aloud: fifteens, pairs, runs, flush, nobs.
 */
export function scoreHand(hand, starter, isCrib = false) {
  const all = [...hand, starter];
  const items = [];

  for (let mask = 1; mask < 32; mask++) {
    let sum = 0;
    const cards = [];
    for (let i = 0; i < 5; i++) {
      if (mask & (1 << i)) { sum += valueOf(all[i]); cards.push(all[i]); }
    }
    if (sum === 15) items.push({ kind: 'fifteen', cards, points: 2, label: 'Fifteen' });
  }
  // Say two-card fifteens first, then bigger ones.
  const fifteens = items.splice(0).sort((a, b) => a.cards.length - b.cards.length);
  items.push(...fifteens);

  const byRank = new Map();
  for (const c of all) {
    if (!byRank.has(c % 13)) byRank.set(c % 13, []);
    byRank.get(c % 13).push(c);
  }
  for (const [, cards] of [...byRank].sort((a, b) => a[0] - b[0])) {
    if (cards.length === 2) items.push({ kind: 'pair', cards, points: 2, label: 'Pair' });
    if (cards.length === 3) items.push({ kind: 'pair', cards, points: 6, label: 'Three of a kind (3 pairs)' });
    if (cards.length === 4) items.push({ kind: 'pair', cards, points: 12, label: 'Four of a kind (6 pairs)' });
  }

  const ranks = [...byRank.keys()].sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; ) {
    let j = i;
    while (j + 1 < ranks.length && ranks[j + 1] === ranks[j] + 1) j++;
    const len = j - i + 1;
    if (len >= 3) {
      // One run for every way of picking one card of each rank.
      let combos = [[]];
      for (let k = i; k <= j; k++) {
        const next = [];
        for (const combo of combos) for (const c of byRank.get(ranks[k])) next.push([...combo, c]);
        combos = next;
      }
      for (const cards of combos) items.push({ kind: 'run', cards, points: len, label: `Run of ${len}` });
    }
    i = j + 1;
  }

  const s0 = suitOf(hand[0]);
  if (hand.every((c) => suitOf(c) === s0)) {
    if (suitOf(starter) === s0) items.push({ kind: 'flush', cards: all, points: 5, label: 'Flush of five' });
    else if (!isCrib) items.push({ kind: 'flush', cards: [...hand], points: 4, label: 'Flush of four' });
  }

  for (const c of hand) {
    if (c % 13 === JACK && suitOf(c) === suitOf(starter)) {
      items.push({ kind: 'nobs', cards: [c], points: 1, label: 'His nobs (Jack matching the starter suit)' });
    }
  }

  return { total: items.reduce((n, it) => n + it.points, 0), items };
}

// ---------------------------------------------------------------------------
// Pegging (the play)
// ---------------------------------------------------------------------------

/**
 * Points for the card just played. `seq` is every card in the current count,
 * oldest first, including the new one; `count` is the running total.
 */
export function pegItems(seq, count) {
  const items = [];
  if (count === 15) items.push({ kind: 'fifteen', points: 2, label: 'Fifteen' });
  if (count === 31) items.push({ kind: 'thirtyone', points: 2, label: 'Thirty-one' });

  const n = seq.length;
  const last = seq[n - 1] % 13;
  let same = 1;
  while (same < n && seq[n - 1 - same] % 13 === last) same++;
  if (same === 2) items.push({ kind: 'pair', points: 2, label: 'Pair' });
  else if (same === 3) items.push({ kind: 'pair', points: 6, label: 'Three of a kind' });
  else if (same === 4) items.push({ kind: 'pair', points: 12, label: 'Four of a kind' });
  else {
    // Longest run formed by the last k cards, in any order.
    for (let k = n; k >= 3; k--) {
      let lo = 13;
      let hi = -1;
      let seen = 0;
      let ok = true;
      for (let i = n - k; i < n; i++) {
        const r = seq[i] % 13;
        if (seen & (1 << r)) { ok = false; break; }
        seen |= 1 << r;
        if (r < lo) lo = r;
        if (r > hi) hi = r;
      }
      if (ok && hi - lo === k - 1) {
        items.push({ kind: 'run', points: k, label: `Run of ${k}` });
        break;
      }
    }
  }
  return items;
}

export const pegCanPlay = (ps, p) => ps.hands[p].some((c) => valueOf(c) <= 31 - ps.count);
export const pegLegal = (ps, p) => ps.hands[p].filter((c) => valueOf(c) <= 31 - ps.count);

/** A player with cards who cannot play says "go", once per count. */
function sayGo(ps, player, events) {
  if (!ps.hands[player].length || ps.go === player) return;
  ps.go = player;
  events.push({ type: 'go', player, count: ps.count });
}

/** Start a new count; the player who did not play the last card leads if they can. */
function resetCount(ps, o, p, events) {
  events.push({ type: 'reset' });
  ps.seq = [];
  ps.count = 0;
  ps.go = -1;
  ps.turn = ps.hands[o].length ? o : p;
}

/**
 * Play one card in a pegging position and settle everything that follows
 * automatically (go, last card, count reset, whose turn). Mutates `ps`:
 *   { hands: [[...], [...]], seq: [], count: 0, turn: 0|1, last: -1, done: false }
 * Returns events: play / go / last / reset. Used by the game and by bot search.
 */
export function pegPlay(ps, card) {
  const p = ps.turn;
  const idx = ps.hands[p].indexOf(card);
  if (idx < 0) throw new Error('card not in hand');
  const v = valueOf(card);
  if (ps.count + v > 31) throw new Error('count would pass 31');
  ps.hands[p].splice(idx, 1);
  ps.seq.push(card);
  ps.count += v;
  ps.last = p;
  const items = pegItems(ps.seq, ps.count);
  const events = [{
    type: 'play', player: p, card, count: ps.count, items,
    points: items.reduce((n, it) => n + it.points, 0),
  }];

  const o = 1 - p;
  const left = ps.hands[0].length + ps.hands[1].length;
  if (ps.count === 31) {
    if (left > 0) resetCount(ps, o, p, events);
  } else if (pegCanPlay(ps, o)) {
    ps.turn = o;
  } else if (pegCanPlay(ps, p)) {
    sayGo(ps, o, events);
    ps.turn = p;
  } else {
    sayGo(ps, o, events);
    events.push({
      type: 'last', player: p, points: 1,
      items: [{ kind: 'go', points: 1, label: left > 0 ? 'Go' : 'Last card' }],
    });
    if (left > 0) resetCount(ps, o, p, events);
  }
  if (left === 0) ps.done = true;
  return events;
}

// ---------------------------------------------------------------------------
// Whole game
// ---------------------------------------------------------------------------

/**
 * Game state. Phases: 'discard' -> 'peg' -> 'show' -> (next deal) ... -> 'over'.
 * Player 0 is the human in the app; the rules treat both players the same.
 */
export function newGame(rng, firstDealer = rng() < 0.5 ? 0 : 1) {
  const g = {
    scores: [0, 0],
    prev: [0, 0], // back pegs
    dealer: firstDealer,
    phase: 'discard',
    winner: -1,
    dealNo: 0,
    dealt: [[], []],
    hands: [[], []],
    keep: [[], []], // the four cards each player kept, for the show
    discards: [[], []],
    crib: [],
    deck: [],
    starter: -1,
    peg: null,
    goOver: [0, 0], // public knowledge: after a go, that player's cards are all worth more than this
    showStep: 0, // 0 = non-dealer's hand, 1 = dealer's hand, 2 = crib
    showApplied: false,
  };
  deal(g, rng);
  return g;
}

export function deal(g, rng) {
  const deck = shuffledDeck(rng);
  const pone = 1 - g.dealer;
  g.dealt = [[], []];
  for (let i = 0; i < 6; i++) {
    g.dealt[pone].push(deck.pop());
    g.dealt[g.dealer].push(deck.pop());
  }
  g.hands = [[...g.dealt[0]], [...g.dealt[1]]];
  g.keep = [[], []];
  g.discards = [[], []];
  g.crib = [];
  g.deck = deck;
  g.starter = -1;
  g.peg = null;
  g.goOver = [0, 0];
  g.showStep = 0;
  g.showApplied = false;
  g.phase = 'discard';
  g.dealNo++;
}

/** Add points; the game ends the moment someone reaches 121. */
export function addScore(g, player, points) {
  if (points <= 0 || g.phase === 'over') return;
  g.prev[player] = g.scores[player];
  g.scores[player] = Math.min(TARGET, g.scores[player] + points);
  if (g.scores[player] >= TARGET) {
    g.phase = 'over';
    g.winner = player;
  }
}

/**
 * Both players lay away two cards, then the starter is cut.
 * Returns events: [{ type: 'starter', card }, optional { type: 'heels', player, points: 2 }].
 */
export function discardBoth(g, picks0, picks1) {
  if (g.phase !== 'discard') throw new Error('not the discard phase');
  const picks = [picks0, picks1];
  for (const p of [0, 1]) {
    if (picks[p].length !== 2 || picks[p][0] === picks[p][1]) throw new Error('lay away exactly two cards');
    for (const c of picks[p]) if (!g.hands[p].includes(c)) throw new Error('card not in hand');
  }
  for (const p of [0, 1]) {
    g.hands[p] = g.hands[p].filter((c) => !picks[p].includes(c));
    g.keep[p] = [...g.hands[p]];
    g.discards[p] = [...picks[p]];
    g.crib.push(...picks[p]);
  }
  // The cut: any card except the very top and bottom few; the deck is already random.
  g.starter = g.deck.pop();
  const events = [{ type: 'starter', card: g.starter }];
  g.peg = { hands: g.hands, seq: [], count: 0, turn: 1 - g.dealer, last: -1, go: -1, done: false };
  g.phase = 'peg';
  if (g.starter % 13 === JACK) {
    addScore(g, g.dealer, 2);
    events.push({ type: 'heels', player: g.dealer, points: 2 });
  }
  return events;
}

/** Play a card in the pegging. Returns the events, with points already added. */
export function playCard(g, player, card) {
  if (g.phase !== 'peg') throw new Error('not the pegging phase');
  if (g.peg.turn !== player) throw new Error('not your turn');
  const events = pegPlay(g.peg, card);
  const out = [];
  for (const e of events) {
    // A "go" tells everyone the player holds nothing small enough to play.
    if (e.type === 'go') g.goOver[e.player] = Math.max(g.goOver[e.player], 31 - e.count);
    out.push(e);
    if (e.points) {
      addScore(g, e.player, e.points);
      if (g.phase === 'over') return out;
    }
  }
  if (g.peg.done) {
    g.phase = 'show';
    g.showStep = 0;
    g.showApplied = false;
  }
  return out;
}

/** Whose cards are being counted at the current show step. */
export function showInfo(g) {
  const pone = 1 - g.dealer;
  const step = g.showStep;
  const player = step === 0 ? pone : g.dealer;
  const cards = step === 2 ? g.crib : g.keep[player];
  const isCrib = step === 2;
  return { player, cards, isCrib, ...scoreHand(cards, g.starter, isCrib) };
}

/** Add the points for the current show step. */
export function applyShow(g) {
  if (g.phase !== 'show' || g.showApplied) return;
  const info = showInfo(g);
  g.showApplied = true;
  addScore(g, info.player, info.total);
}

/** Move on after a counted hand: next hand, the crib, or a new deal. */
export function nextShow(g, rng) {
  if (g.phase !== 'show' || !g.showApplied) return;
  if (g.showStep < 2) {
    g.showStep++;
    g.showApplied = false;
  } else {
    g.dealer = 1 - g.dealer;
    deal(g, rng);
  }
}

/** 'none' | 'skunk' (loser under 91) | 'double' (loser under 61). */
export function skunkLevel(g) {
  if (g.winner < 0) return 'none';
  const loser = g.scores[1 - g.winner];
  return loser < 61 ? 'double' : loser < 91 ? 'skunk' : 'none';
}
