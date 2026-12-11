// Measures the bots against each other. Run: node tools/strength.mjs [games]
import { seededRng } from '../js/engine.js';
import { match } from '../js/sim.js';

const games = Number(process.argv[2] || 400);
for (const [a, b, seed] of [['medium', 'easy', 101], ['hard', 'medium', 102], ['hard', 'easy', 103]]) {
  const t = Date.now();
  const r = match([a, b], games, seededRng(seed));
  const pct = (100 * r.wins[0] / games).toFixed(1);
  const se = (100 * Math.sqrt(0.25 / games)).toFixed(1);
  console.log(`${a} vs ${b}: ${r.wins[0]}-${r.wins[1]} (${pct}% +/- ${se}), average margin ${r.margin.toFixed(1)}, ${((Date.now() - t) / 1000).toFixed(0)}s`);
}
