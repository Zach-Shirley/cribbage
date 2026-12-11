// Bot-versus-bot games for tests and measurements. Not loaded by the app.

import { newGame, discardBoth, playCard, applyShow, nextShow } from './engine.js';
import { viewFor, chooseDiscard, choosePlay } from './bot.js';

/** Play one whole game. Returns the finished game state. `onDeal` sees each crib. */
export function simulateGame(levels, rng, firstDealer, tables, onShow) {
  const g = newGame(rng, firstDealer);
  let guard = 0;
  while (g.phase !== 'over') {
    if (++guard > 5000) throw new Error('game did not finish');
    if (g.phase === 'discard') {
      discardBoth(
        g,
        chooseDiscard(viewFor(g, 0), levels[0], rng, tables),
        chooseDiscard(viewFor(g, 1), levels[1], rng, tables),
      );
    } else if (g.phase === 'peg') {
      const p = g.peg.turn;
      playCard(g, p, choosePlay(viewFor(g, p), levels[p], rng));
    } else if (g.phase === 'show') {
      if (!g.showApplied) {
        if (onShow) onShow(g);
        applyShow(g);
      } else nextShow(g, rng);
    }
  }
  return g;
}

/** Win counts over `games` games, alternating first dealer. */
export function match(levels, games, rng) {
  const wins = [0, 0];
  let margin = 0;
  for (let i = 0; i < games; i++) {
    const g = simulateGame(levels, rng, i % 2);
    wins[g.winner]++;
    margin += g.scores[0] - g.scores[1];
  }
  return { wins, margin: margin / games };
}
