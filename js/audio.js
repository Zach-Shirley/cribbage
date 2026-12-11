// Small synthesized sounds. No audio files.

let ctx = null;
let muted = false;

export function setMuted(m) { muted = m; }

function tone(freq, start, dur, type = 'sine', gain = 0.08) {
  const t = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function play(fn) {
  if (muted) return;
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    fn();
  } catch { /* sound is optional */ }
}

export const sfx = {
  card: () => play(() => { tone(220, 0, 0.05, 'triangle', 0.06); tone(140, 0.02, 0.06, 'triangle', 0.05); }),
  tick: () => play(() => tone(660, 0, 0.06, 'sine', 0.05)),
  peg: () => play(() => { tone(520, 0, 0.08, 'triangle', 0.07); tone(780, 0.07, 0.12, 'triangle', 0.07); }),
  score: () => play(() => { tone(523, 0, 0.1); tone(659, 0.09, 0.1); tone(784, 0.18, 0.18); }),
  go: () => play(() => tone(300, 0, 0.12, 'sine', 0.05)),
  win: () => play(() => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.25))),
  lose: () => play(() => [392, 330, 262].forEach((f, i) => tone(f, i * 0.16, 0.3, 'sine', 0.06))),
};
