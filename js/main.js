// Cribbage: screen, flow and saves. Rules live in engine.js, bots in bot.js.

import {
  newGame, discardBoth, playCard, pegItems, showInfo, applyShow, nextShow, skunkLevel,
  valueOf, rankOf, suitOf, cardName, handTotal, RANKS, SUITS, TARGET,
} from './engine.js';
import { viewFor, chooseDiscard, choosePlay, LEVELS } from './bot.js';
import { sfx, setMuted } from './audio.js';

const KEYS = { settings: 'cribbage.settings.v1', game: 'cribbage.game.v1', stats: 'cribbage.stats.v1' };
const LEVEL_NAMES = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const LEVEL_NOTES = {
  easy: 'Plays loosely and misses points.',
  medium: 'Keeps its best four and takes the points it sees.',
  hard: 'Weighs every starter and plans the pegging.',
};
const $ = (id) => document.getElementById(id);
const touch = matchMedia('(pointer: coarse)').matches;

// --- Saved things ----------------------------------------------------------

function load(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v && typeof v === 'object' ? v : fallback;
  } catch { return fallback; }
}
function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}

const settings = { level: 'medium', speed: 'normal', counting: 'auto', tips: true, sound: true };
{
  const s = load(KEYS.settings, {});
  if (LEVELS.includes(s.level)) settings.level = s.level;
  if (s.speed === 'fast' || s.speed === 'normal') settings.speed = s.speed;
  if (['auto', 'tap', 'instant'].includes(s.counting)) settings.counting = s.counting;
  if (typeof s.tips === 'boolean') settings.tips = s.tips;
  if (typeof s.sound === 'boolean') settings.sound = s.sound;
}
const saveSettings = () => store(KEYS.settings, settings);

const stats = {};
{
  const s = load(KEYS.stats, {});
  for (const l of LEVELS) {
    const r = s[l] || {};
    const n = (x) => (Number.isInteger(x) && x >= 0 ? x : 0);
    stats[l] = { won: n(r.won), lost: n(r.lost), skunks: n(r.skunks), skunked: n(r.skunked) };
  }
}

function loadGame() {
  const s = load(KEYS.game, null);
  if (!s) return null;
  try {
    const isCards = (a, n) => Array.isArray(a) && (n === undefined || a.length === n) && a.every((c) => Number.isInteger(c) && c >= 0 && c < 52);
    if (!['discard', 'peg', 'show', 'over'].includes(s.phase)) return null;
    if (![0, 1].includes(s.dealer)) return null;
    if (!Array.isArray(s.scores) || s.scores.length !== 2 || !s.scores.every((x) => Number.isInteger(x) && x >= 0 && x <= TARGET)) return null;
    if (!Array.isArray(s.prev) || s.prev.length !== 2) return null;
    if (!isCards(s.dealt[0], 6) || !isCards(s.dealt[1], 6) || !isCards(s.deck)) return null;
    if (!isCards(s.hands[0]) || !isCards(s.hands[1]) || !isCards(s.keep[0]) || !isCards(s.keep[1]) || !isCards(s.crib)) return null;
    const all = new Set([...s.dealt[0], ...s.dealt[1], ...s.deck]);
    if (s.starter >= 0) all.add(s.starter);
    if (all.size !== 52) return null;
    if (s.phase !== 'discard') {
      if (!s.peg || !isCards(s.peg.seq) || !(s.starter >= 0) || s.crib.length !== 4) return null;
      if (s.keep[0].length !== 4 || s.keep[1].length !== 4) return null;
      s.peg.hands = s.hands; // the pegging position shares the hands
      if (s.phase === 'peg' && !s.hands[s.peg.turn].some((c) => valueOf(c) <= 31 - s.peg.count)) return null;
    } else if (s.hands[0].length !== 6 || s.hands[1].length !== 6) return null;
    if (s.phase === 'over' && ![0, 1].includes(s.winner)) return null;
    return s;
  } catch { return null; }
}

// --- State -----------------------------------------------------------------

let g = loadGame();
let gen = 0; // bumped to cancel whatever is animating
let busy = false;
let paused = false;
let sel = [];
let suggested = -1;
let disp = null; // what the table shows while events play out
let showView = null;
let showResolve = null;
let hint = '';
let dealing = false;
let fresh = ''; // 'starter' or 'play': animate that card on the next draw only
let resultHeard = false; // the win or lose sound plays once a game
let firstDeal = false; // the opening deal of a new game gets fuller explanations

const saveGame = () => {
  if (!g) return;
  if (g.phase === 'over') recordResult();
  store(KEYS.game, g);
};
// Counted the moment the game is decided, so closing the page during the last count can't lose it.
function recordResult() {
  if (g.recorded) return;
  g.recorded = true;
  const s = stats[LEVELS.includes(g.level) ? g.level : settings.level];
  const skunked = skunkLevel(g) !== 'none';
  if (g.winner === 0) { s.won++; if (skunked) s.skunks++; } else { s.lost++; if (skunked) s.skunked++; }
  store(KEYS.stats, stats);
}
const who = (p) => (p === 0 ? 'You' : 'Bot');
const whose = (p) => (p === 0 ? 'your' : "the bot's");

function wait(ms) {
  const scaled = ms * (settings.speed === 'fast' ? 0.45 : 1);
  return new Promise((res) => {
    const done = () => (paused ? setTimeout(done, 120) : res());
    setTimeout(done, scaled);
  });
}

// --- Cards -----------------------------------------------------------------

const isRed = (c) => suitOf(c) === 1 || suitOf(c) === 2;
const SUIT_WORDS = ['spades', 'hearts', 'diamonds', 'clubs'];
const RANK_WORDS = ['Ace', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Jack', 'Queen', 'King'];
const spoken = (c) => `${RANK_WORDS[rankOf(c)]} of ${SUIT_WORDS[suitOf(c)]}`;

function cardHtml(c, cls = '', tag = 'span', extra = '') {
  const r = RANKS[rankOf(c)];
  const s = SUITS[suitOf(c)];
  return `<${tag} class="card ${isRed(c) ? 'red' : 'black'} ${cls}" data-c="${c}" ${extra} aria-label="${spoken(c)}">` +
    `<span class="corner">${r}<i>${s}</i></span><span class="pip">${s}</span></${tag}>`;
}
const backHtml = (cls = '') => `<span class="card back ${cls}"></span>`;
const miniCards = (cards, sep = ' ') => cards.map((c) => `<span class="mini ${isRed(c) ? 'red' : ''}">${cardName(c)}</span>`).join(sep);

// --- Peg board ---------------------------------------------------------------

const HX = (i) => 30 + i * 8.5 + Math.floor(i / 5) * 2.6;

function holePos(player, n) {
  const off = player === 0 ? 0 : 9;
  if (n <= 0) return { x: n === 0 ? 20 : 11, y: 12 + off };
  if (n >= TARGET) return { x: 391, y: 78.5 };
  const leg = Math.floor((n - 1) / 40);
  const i = (n - 1) % 40;
  return { x: leg === 1 ? HX(39 - i) : HX(i), y: 12 + leg * 31 + off };
}

function buildBoard() {
  let holes = '';
  for (const p of [0, 1]) {
    for (let n = -1; n <= 120; n++) {
      const { x, y } = holePos(p, n);
      holes += `<circle class="hole" cx="${x}" cy="${y}" r="1.9"/>`;
    }
  }
  const mark = (x, y, label) =>
    `<line class="mark" x1="${x}" y1="${y - 5}" x2="${x}" y2="${y + 14}"/><text class="marktext" x="${x}" y="${y - 6.5}">${label}</text>`;
  const s1 = (HX(19) + HX(20)) / 2; // between 60 and 61 on the middle leg
  const s2 = (HX(9) + HX(10)) / 2; // between 90 and 91 on the last leg
  const num = (n) => {
    const { x, y } = holePos(0, n);
    return `<text class="num" x="${x}" y="${y + 17}">${n}</text>`;
  };
  $('board').innerHTML = `
    <svg viewBox="0 0 400 96" role="img" aria-label="Cribbage board: 121 holes in three rows">
      <rect class="wood" x="1" y="1" width="398" height="94" rx="9"/>
      <path class="lane" d="M386 16.5 q9 15.5 0 31"/><path class="lane" d="M25 47.5 q-9 15.5 0 31"/>
      ${holes}
      <circle class="hole finish" cx="391" cy="78.5" r="2.6"/>
      <text class="marktext" x="388" y="70">121</text>
      ${mark(s1, 43, 'double skunk')}${mark(s2, 74, 'skunk')}
      ${[10, 20, 30, 40].map(num).join('')}${[50, 60, 70, 80].map(num).join('')}${[90, 100, 110, 120].map(num).join('')}
      <circle class="peg p0" id="peg-0-back" r="3"/><circle class="peg p0" id="peg-0-front" r="3"/>
      <circle class="peg p1" id="peg-1-back" r="3"/><circle class="peg p1" id="peg-1-front" r="3"/>
    </svg>`;
}

function updateBoard(scores, prev) {
  for (const p of [0, 1]) {
    const front = holePos(p, scores[p] === 0 ? 0 : scores[p]);
    const back = holePos(p, scores[p] === 0 ? -1 : prev[p]);
    $(`peg-${p}-front`).style.transform = `translate(${front.x}px, ${front.y}px)`;
    $(`peg-${p}-back`).style.transform = `translate(${back.x}px, ${back.y}px)`;
  }
}

// --- Drawing the table -------------------------------------------------------

function current() {
  if (disp) return disp;
  return {
    seq: g.peg ? g.peg.seq : [],
    count: g.peg ? g.peg.count : 0,
    scores: g.scores,
    prev: g.prev,
    starter: g.starter,
  };
}

function renderChips() {
  if (!g) { $('chips').innerHTML = ''; return; }
  const d = current();
  $('chips').innerHTML =
    `<span class="chip p0">You <b>${d.scores[0]}</b></span><span class="chip p1">Bot <b>${d.scores[1]}</b></span>`;
  updateBoard(d.scores, d.prev);
}

// Points a card would peg if played now (not counting a go or last card).
function pegPoints(c) {
  return pegItems([...g.peg.seq, c], g.peg.count + valueOf(c)).reduce((n, it) => n + it.points, 0);
}

function render() {
  renderChips();
  if (!g) { $('table').innerHTML = ''; return; }
  if (showView) { renderShow(); return; }
  const pegView = g.phase !== 'discard';
  const d = current();
  const dealerTag = (p) => (g.dealer === p ? '<b class="dealer">Dealer</b>' : '');
  const myTurn = g.phase === 'peg' && !busy && g.peg.turn === 0;

  const oppCards = g.hands[1].map(() => backHtml(dealing ? 'dealt' : '')).join('');
  const starterShown = d.starter >= 0;
  const seq = d.seq.map((c, i) => {
    const owner = g.keep[0].includes(c) ? 'p0' : 'p1';
    return cardHtml(c, `played ${owner}${fresh === 'play' && i === d.seq.length - 1 ? ' latest' : ''}`);
  }).join('');
  const cribCount = pegView ? 4 : 0;
  const cribLabel = g.dealer === 0 ? 'Your crib' : "Bot's crib";

  const hand = g.hands[0].slice().sort((a, b) => rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b)).map((c, i) => {
    let cls = dealing ? 'dealt' : '';
    if (sel.includes(c)) cls += ' selected';
    if (c === suggested) cls += ' suggested';
    if (g.phase === 'peg' && valueOf(c) > 31 - g.peg.count) cls += ' blocked';
    let extra = `style="--i:${i}" data-key="${i + 1}"`;
    if (myTurn && valueOf(c) <= 31 - g.peg.count) {
      cls += ' playable';
      const pts = settings.tips ? pegPoints(c) : 0;
      if (pts) { cls += ' scores'; extra += ` data-pts="+${pts}"`; }
    }
    return cardHtml(c, cls, 'button', extra);
  }).join('');

  let action = '';
  if (g.phase === 'discard') {
    action = `<button id="btn-hint" class="ghost">Hint</button>` +
      `<button id="btn-crib" class="primary" ${sel.length === 2 ? '' : 'disabled'}>` +
      `${sel.length === 2 ? `Send to ${whose(g.dealer)} crib` : `Pick ${2 - sel.length} more`}</button>`;
  } else if (g.phase === 'peg') {
    action = `<button id="btn-hint" class="ghost" ${myTurn ? '' : 'disabled'}>Hint</button>`;
  }

  $('table').innerHTML = `
    <section class="seat opp">
      <div class="plate p1">Bot <small>${LEVEL_NAMES[settings.level]}</small> ${dealerTag(1)}</div>
      <div class="cards opp-cards">${oppCards}</div>
    </section>
    <section class="mid">
      <div class="side">
        <div class="pile">${backHtml('deck')}${starterShown ? cardHtml(d.starter, fresh === 'starter' ? 'starter fresh' : 'starter') : ''}</div>
        <div class="lbl">${starterShown ? 'Starter' : 'Deck'}</div>
      </div>
      <div class="play">
        ${pegView
    ? `<div class="count">Count <b>${d.count}</b><span>of 31</span></div><div class="seq">${seq || '<span class="empty">No cards in this count yet</span>'}</div>`
    : `<div class="count idle">${g.dealer === 0 ? 'You deal' : 'Bot deals'}</div><div class="seq"><span class="empty">Each player gives two cards to the crib</span></div>`}
      </div>
      <div class="side">
        <div class="pile crib ${cribCount ? '' : 'none'}">${cribCount ? backHtml('c1') + backHtml('c2') : ''}</div>
        <div class="lbl ${g.dealer === 0 ? 'p0' : 'p1'}">${cribLabel}</div>
      </div>
    </section>
    <div class="hint" id="hint"><span>${hint}</span></div>
    <section class="seat me">
      <div class="cards hand ${g.phase}">${hand}</div>
      <div class="actions">${action}</div>
      <div class="plate p0">You ${dealerTag(0)}</div>
    </section>`;
  dealing = false;
  fresh = '';
}

const SHOW_TITLES = (info) =>
  info.isCrib ? (info.player === 0 ? 'Your crib' : "The bot's crib") : info.player === 0 ? 'Your hand' : "The bot's hand";

function itemText(it) {
  const cards = it.cards.slice().sort((a, b) => rankOf(a) - rankOf(b));
  if (it.kind === 'fifteen') return `Fifteen: ${miniCards(cards, ' + ')}`;
  if (it.kind === 'nobs') return `His nobs: ${miniCards(cards)} matches the starter suit`;
  return `${it.label}: ${miniCards(cards)}`;
}

function renderShow() {
  const v = showView;
  if (!v) { $('table').innerHTML = ''; return; }
  const { info } = v;
  const active = v.active >= 0 ? info.items[v.active] : null;
  const cls = (c) => (active ? (active.cards.includes(c) ? 'lit' : 'dim') : '');
  let running = 0;
  const rows = info.items.slice(0, v.shown).map((it, i) => {
    running += it.points;
    return `<li class="${i === v.active ? 'active' : ''}"><span class="what">${itemText(it)}</span>` +
      `<span class="pts">${it.points}</span><span class="run">${running}</span></li>`;
  }).join('');
  const step = ['First the non-dealer’s hand', 'Then the dealer’s hand', 'Last, the dealer’s crib'][g.showStep] || '';
  let foot;
  if (v.done) {
    const total = info.total === 0
      ? `${who(info.player)} ${info.player === 0 ? 'score' : 'scores'} nothing here`
      : `${who(info.player)} ${info.player === 0 ? 'peg' : 'pegs'} <b>${info.total}</b>`;
    const label = g.phase === 'over' ? 'See result' : g.showStep < 2 ? 'Next hand' : 'Next deal';
    foot = `<div class="total p${info.player}">${total}</div><button id="btn-next" class="primary">${label}</button>`;
  } else {
    foot = `<div class="total pending">Counting… <b>${running}</b> so far</div>` +
      `<button id="btn-next" class="primary">${v.shown < info.items.length ? 'Next' : 'Total'}</button>`;
  }
  $('table').innerHTML = `
    <section class="showpanel p${info.player}">
      <p class="step">Counting ${g.showStep + 1} of 3 · ${step}</p>
      <h2>${SHOW_TITLES(info)}</h2>
      <div class="cards showcards">
        ${info.cards.slice().sort((a, b) => rankOf(a) - rankOf(b)).map((c) => cardHtml(c, cls(c))).join('')}
        <span class="plus">+</span>
        <span class="startwrap">${cardHtml(g.starter, 'starter ' + cls(g.starter))}<small>Starter</small></span>
      </div>
      <ol class="items">
        <li class="head"><span class="what">What scores</span><span class="pts">Points</span><span class="run">Total</span></li>
        ${rows}${v.shown === 0 && !v.done ? '<li class="none">Looking for fifteens, pairs, runs, a flush and his nobs…</li>' : ''}
        ${v.done && info.items.length === 0 ? '<li class="none">No fifteens, pairs, runs, flush or nobs.</li>' : ''}
      </ol>
      <div class="foot">${foot}</div>
    </section>`;
  const row = $('table').querySelector('.items li.active');
  if (row) row.scrollIntoView({ block: 'nearest' });
}

let toastTimer = 0;
function toast(text, player = -1) {
  const el = $('toast');
  el.textContent = text;
  el.className = `show ${player >= 0 ? 'p' + player : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, 1500);
}

function setHint(text) {
  hint = text;
  const el = $('hint');
  if (el) el.innerHTML = `<span>${text}</span>`;
}

// --- Playing out events ------------------------------------------------------

function startDisp() {
  disp = {
    seq: g.peg ? [...g.peg.seq] : [],
    count: g.peg ? g.peg.count : 0,
    scores: [...g.scores],
    prev: [...g.prev],
    starter: g.starter,
  };
}

function award(player, points, text) {
  disp.prev[player] = disp.scores[player];
  disp.scores[player] = Math.min(TARGET, disp.scores[player] + points);
  renderChips();
  toast(`${who(player)}: ${text} for ${points}`, player);
  setHint(`${who(player)} ${player === 0 ? 'peg' : 'pegs'} ${points}: ${text.toLowerCase()}.`);
  sfx.peg();
}

async function runEvents(events, token) {
  for (const e of events) {
    if (token !== gen) return false;
    if (e.type === 'starter') {
      disp.starter = e.card;
      fresh = 'starter';
      render();
      sfx.card();
      setHint(`The starter is the ${spoken(e.card)}. It counts with every hand.`);
      await wait(900);
    } else if (e.type === 'heels') {
      award(e.player, 2, 'His heels (Jack starter)');
      await wait(1300);
    } else if (e.type === 'play') {
      disp.seq.push(e.card);
      disp.count = e.count;
      fresh = 'play';
      render();
      sfx.card();
      if (e.points) {
        await wait(260);
        if (token !== gen) return false;
        award(e.player, e.points, e.items.map((i) => i.label).join(' + '));
        await wait(1050);
      } else {
        setHint(`${who(e.player)} ${e.player === 0 ? 'play' : 'plays'} the ${spoken(e.card)}. Count ${e.count}.`);
        await wait(e.player === 0 ? 250 : 500);
      }
    } else if (e.type === 'go') {
      toast(`${who(e.player)}: “Go”`, e.player);
      setHint(`${who(e.player)} cannot play without passing 31 and ${e.player === 0 ? 'say' : 'says'} “Go”.`);
      sfx.go();
      await wait(950);
    } else if (e.type === 'last') {
      award(e.player, e.points, e.items[0].label);
      await wait(1000);
    } else if (e.type === 'reset') {
      await wait(420);
      if (token !== gen) return false;
      disp.seq = [];
      disp.count = 0;
      render();
    }
  }
  if (token !== gen) return false;
  disp = null;
  return true;
}

// --- Flow ----------------------------------------------------------------------

function step() {
  if (!g) return;
  saveGame();
  suggested = -1;
  if (g.phase === 'over') {
    if (!showView) render();
    gameOver();
    return;
  }
  if (g.phase === 'discard') {
    showView = null;
    hint = g.dealer === 0
      ? 'You deal, so the crib is yours. Pick two cards to put in it.'
      : 'The bot deals, so the crib is the bot’s. Pick two cards to give away.';
    if (settings.tips && firstDeal) {
      hint += ' The crib is an extra hand the dealer counts at the end. Keep four cards that work together: ' +
        'pairs, runs like 6-7-8, and cards that add up to 15. Not sure? Press Hint.';
    }
    render();
  } else if (g.phase === 'peg') {
    showView = null;
    if (g.peg.turn === 1) {
      render();
      botTurn();
    } else {
      hint = g.peg.count === 0
        ? `Your lead. ${touch ? 'Tap' : 'Click'} a card to play it.`
        : `Your turn. Count is ${g.peg.count}; ${touch ? 'tap' : 'click'} a card that keeps it at 31 or less.`;
      if (settings.tips) {
        const scoring = g.hands[0].some((c) => valueOf(c) <= 31 - g.peg.count && pegPoints(c) > 0);
        if (firstDeal && g.peg.seq.length < 2 && g.hands[0].length === 4) {
          hint += ' You take turns adding cards to the count. Making it exactly 15 or 31, matching the last card, or finishing a run pegs points.';
        } else if (scoring) hint += ' A card marked + pegs points right away.';
      }
      render();
    }
  } else if (g.phase === 'show') {
    runShow();
  }
}

async function botTurn() {
  const token = gen;
  busy = true;
  await wait(700);
  if (token !== gen) return;
  const card = choosePlay(viewFor(g, 1), settings.level, Math.random);
  startDisp();
  const events = playCard(g, 1, card);
  saveGame();
  if (!(await runEvents(events, token))) return;
  busy = false;
  step();
}

async function humanPlay(card) {
  if (busy || !g || g.phase !== 'peg' || g.peg.turn !== 0) return;
  if (!g.hands[0].includes(card)) return;
  if (valueOf(card) > 31 - g.peg.count) {
    setHint(`The ${spoken(card)} would take the count past 31. Play a smaller card.`);
    return;
  }
  const token = gen;
  busy = true;
  suggested = -1;
  startDisp();
  const events = playCard(g, 0, card);
  saveGame();
  if (!(await runEvents(events, token))) return;
  busy = false;
  step();
}

async function sendToCrib() {
  if (busy || !g || g.phase !== 'discard' || sel.length !== 2) return;
  const token = gen;
  busy = true;
  const botPick = chooseDiscard(viewFor(g, 1), settings.level, Math.random);
  const mine = sel;
  sel = [];
  suggested = -1;
  const events = discardBoth(g, mine, botPick);
  saveGame();
  // Show the table as it was before the cut, then turn the starter.
  disp = { seq: [], count: 0, scores: [...g.scores], prev: [...g.prev], starter: -1 };
  const heels = events.find((e) => e.type === 'heels');
  if (heels) { // take the two points back out of the picture until they are announced
    disp.scores[heels.player] = g.prev[heels.player];
    disp.prev[heels.player] = g.prev[heels.player];
  }
  hint = 'Cutting the deck for the starter…';
  sfx.card();
  render();
  await wait(650);
  if (!(await runEvents(events, token))) return;
  busy = false;
  step();
}

function waitOrNext(ms) {
  return new Promise((res) => {
    let timer = 0;
    const finish = () => { clearTimeout(timer); showResolve = null; res(); };
    showResolve = finish;
    if (ms !== Infinity) {
      const tick = () => (paused ? (timer = setTimeout(tick, 150)) : finish());
      timer = setTimeout(tick, ms * (settings.speed === 'fast' ? 0.5 : 1));
    }
  });
}

async function runShow() {
  const token = gen;
  const info = showInfo(g);
  showView = { info, shown: g.showApplied ? info.items.length : 0, active: -1, done: g.showApplied };
  $('toast').className = '';
  render();
  if (g.showApplied) return;
  busy = true;
  const pause = () => waitOrNext(settings.counting === 'tap' ? Infinity : 1500);
  await waitOrNext(settings.counting === 'auto' ? 900 : 500);
  for (let i = 0; i < info.items.length && settings.counting !== 'instant'; i++) {
    if (token !== gen) return;
    showView.shown = i + 1;
    showView.active = i;
    render();
    sfx.tick();
    await pause();
  }
  if (token !== gen) return;
  showView.shown = info.items.length;
  showView.active = -1;
  showView.done = true;
  applyShow(g);
  saveGame();
  busy = false;
  render();
  if (info.total > 0) sfx.score();
}

function nextPressed() {
  if (!g || !showView) return;
  if (showResolve) { showResolve(); return; }
  if (g.phase === 'over') { gameOver(); return; }
  if (g.phase === 'show' && g.showApplied && !busy) {
    const wasLast = g.showStep === 2;
    nextShow(g, Math.random);
    showView = null;
    if (wasLast) { dealing = true; firstDeal = false; sfx.card(); }
    step();
  }
}

function startNewGame() {
  gen++;
  busy = false;
  paused = false;
  disp = null;
  showView = null;
  showResolve = null;
  sel = [];
  g = newGame(Math.random);
  g.level = settings.level;
  dealing = true;
  firstDeal = true;
  resultHeard = false;
  closeOverlay();
  sfx.card();
  step();
}

function resumeGame() {
  closeOverlay();
  busy = false;
  step();
}

function gameOver() {
  const won = g.winner === 0;
  const skunk = skunkLevel(g);
  if (!resultHeard) {
    resultHeard = true;
    (won ? sfx.win : sfx.lose)();
  }
  const skunkLine = skunk === 'none' ? ''
    : `<p class="skunk">${skunk === 'double' ? 'Double skunk' : 'Skunk'}: the loser finished under ${skunk === 'double' ? 61 : 91}. ` +
      `That counts as ${skunk === 'double' ? 'four games' : 'two games'} in match play.</p>`;
  openOverlay(`
    <div class="panel over ${won ? 'won' : 'lost'}">
      <h2>${won ? 'You win!' : 'The bot wins'}</h2>
      <p class="final"><span class="chip p0">You <b>${g.scores[0]}</b></span><span class="chip p1">Bot <b>${g.scores[1]}</b></span></p>
      ${skunkLine}
      ${statsHtml()}
      ${levelPicker()}
      <div class="panel-actions"><button class="primary" data-act="new">Play again</button></div>
    </div>`, false);
}

// --- Overlays ------------------------------------------------------------------

let overlayClosable = false;
let overlayBack = ''; // 'title' when Esc or a click outside should return to the title
function openOverlay(html, closable = true, back = '') {
  overlayClosable = closable;
  overlayBack = back;
  paused = true;
  $('overlay').innerHTML = html;
  $('overlay').hidden = false;
  const first = $('overlay').querySelector('.primary');
  if (first && !touch) first.focus();
}
function closeOverlay() {
  $('overlay').hidden = true;
  $('overlay').innerHTML = '';
  paused = false;
}
function dismissOverlay() {
  if (overlayBack === 'title') { showTitle(); return; }
  closeOverlay();
  render();
}

function levelPicker() {
  return `<div class="field"><span class="field-name">Bot level</span><div class="seg" data-set="level">${
    LEVELS.map((l) => `<button class="${settings.level === l ? 'on' : ''}" data-val="${l}">${LEVEL_NAMES[l]}</button>`).join('')
  }</div><p class="note" id="level-note">${LEVEL_NOTES[settings.level]}</p></div>`;
}
function seg(name, key, options) {
  return `<div class="field"><span class="field-name">${name}</span><div class="seg" data-set="${key}">${
    options.map(([val, label]) => `<button class="${String(settings[key]) === String(val) ? 'on' : ''}" data-val="${val}">${label}</button>`).join('')
  }</div></div>`;
}
function statsHtml() {
  const s = stats[settings.level];
  const games = s.won + s.lost;
  if (!games) return `<p class="note stats">No finished games against ${LEVEL_NAMES[settings.level]} yet.</p>`;
  return `<p class="note stats">Against ${LEVEL_NAMES[settings.level]}: won ${s.won}, lost ${s.lost}` +
    `${s.skunks ? `, skunked the bot ${s.skunks}` : ''}${s.skunked ? `, got skunked ${s.skunked}` : ''}.</p>`;
}

function showTitle() {
  const inPlay = g && g.phase !== 'over';
  openOverlay(`
    <div class="panel title">
      <div class="logo" aria-hidden="true">${[0, 1, 2, 3, 4].map((i) => `<i class="${i === 1 ? 'p0' : i === 3 ? 'p1' : ''}"></i>`).join('')}</div>
      <h2>Cribbage</h2>
      <p class="lead">First to 121. Play cards to peg points, then count your hand. Every score is explained as it happens.</p>
      ${levelPicker()}
      <div class="panel-actions">
        ${inPlay
    ? `<button class="primary" data-act="resume">Continue game (${g.scores[0]}–${g.scores[1]})</button><button class="ghost" data-act="confirm-new">New game</button>`
    : '<button class="primary" data-act="new">Play</button>'}
        <button class="ghost" data-act="rules">How to play</button>
      </div>
    </div>`, false);
}

function showMenu() {
  if (!g) { showTitle(); return; }
  openOverlay(`
    <div class="panel menu">
      <h2>Paused</h2>
      ${levelPicker()}
      ${seg('Speed', 'speed', [['normal', 'Normal'], ['fast', 'Fast']])}
      ${seg('Counting hands', 'counting', [['auto', 'Step by step'], ['tap', 'Tap each step'], ['instant', 'All at once']])}
      ${seg('Tips', 'tips', [['true', 'On'], ['false', 'Off']])}
      ${seg('Sound', 'sound', [['true', 'On'], ['false', 'Off']])}
      ${statsHtml()}
      <div class="panel-actions">
        <button class="primary" data-act="close">Resume</button>
        <button class="ghost" data-act="rules">How to play</button>
        <button class="ghost" data-act="confirm-new">New game</button>
      </div>
    </div>`);
}

function showRules(back) {
  openOverlay(`
    <div class="panel rules">
      <h2>How to play</h2>
      <p>Two players race to <b>121</b> points on the peg board. Each deal has three parts.</p>
      <h3>1. The crib</h3>
      <p>You get six cards and put two face down into the <b>crib</b>, an extra hand that belongs to the dealer. The deck is cut for a <b>starter</b> card. If it is a Jack, the dealer pegs 2 (“his heels”).</p>
      <h3>2. The play (pegging)</h3>
      <p>Starting with the non-dealer, take turns playing a card and adding its value to the count. Aces count 1, face cards 10. The count may not pass 31. If you cannot play, you say “Go” and the other player carries on.</p>
      <table>
        <tr><td>Count reaches 15</td><td>2</td></tr>
        <tr><td>Count reaches 31</td><td>2</td></tr>
        <tr><td>Pair (same rank as the card before)</td><td>2</td></tr>
        <tr><td>Three / four of a kind in a row</td><td>6 / 12</td></tr>
        <tr><td>Run of three or more, in any order</td><td>1 a card</td></tr>
        <tr><td>Go, or the last card</td><td>1</td></tr>
      </table>
      <p>After 31 or a Go the count starts again from zero.</p>
      <h3>3. The show</h3>
      <p>Hands are counted with the starter as a fifth card: the non-dealer first, then the dealer, then the dealer’s crib. The order matters near the end, because the first to reach 121 wins at once.</p>
      <table>
        <tr><td>Each set of cards adding to 15</td><td>2</td></tr>
        <tr><td>Each pair</td><td>2</td></tr>
        <tr><td>Each run of three or more</td><td>1 a card</td></tr>
        <tr><td>Flush: four hand cards of one suit</td><td>4</td></tr>
        <tr><td>Flush with the starter too</td><td>5</td></tr>
        <tr><td>His nobs: Jack of the starter’s suit</td><td>1</td></tr>
      </table>
      <p>A crib only scores a flush when all five cards match. The best possible hand is 29: three fives and a Jack, with the starter the fourth five in the Jack’s suit.</p>
      <h3>Skunks</h3>
      <p>Win while the loser is under 91 and it is a <b>skunk</b>; under 61 is a <b>double skunk</b>. The board marks both lines.</p>
      <h3>This app</h3>
      <p>Scores are counted for you, one step at a time. With Tips on, a card that would peg points right now is marked with a + badge. The Hint button shows what the Hard bot would do with your cards. In the pause menu you can turn Tips off, speed the game up, or have hands counted all at once. The bots never see your hand, the crib or the deck.</p>
      <div class="panel-actions"><button class="primary" data-act="${back}">Back</button></div>
    </div>`, true, back);
}

let rulesBack = 'close';

$('overlay').addEventListener('click', (ev) => {
  if (ev.target === $('overlay') && overlayClosable) { dismissOverlay(); return; }
  const segBtn = ev.target.closest('.seg button');
  if (segBtn) {
    const key = segBtn.parentElement.dataset.set;
    let val = segBtn.dataset.val;
    if (key === 'sound' || key === 'tips') val = val === 'true';
    settings[key] = val;
    saveSettings();
    if (key === 'sound') applySound();
    if (key === 'level' && g && g.phase !== 'over') g.level = g.level === val ? g.level : 'mixed';
    for (const b of segBtn.parentElement.children) b.classList.toggle('on', b === segBtn);
    const note = $('level-note');
    if (key === 'level' && note) note.textContent = LEVEL_NOTES[val];
    const st = $('overlay').querySelector('.stats');
    if (key === 'level' && st) st.outerHTML = statsHtml();
    return;
  }
  const act = ev.target.closest('[data-act]')?.dataset.act;
  if (!act) return;
  if (act === 'new') startNewGame();
  else if (act === 'resume') resumeGame();
  else if (act === 'close') { closeOverlay(); render(); }
  else if (act === 'rules') { rulesBack = !g || $('overlay').querySelector('.title') ? 'title' : 'menu'; showRules(rulesBack); }
  else if (act === 'title') showTitle();
  else if (act === 'menu') showMenu();
  else if (act === 'over') gameOver();
  else if (act === 'confirm-new') {
    if (g && g.phase !== 'over') {
      const back = $('overlay').querySelector('.title') ? 'title' : 'menu';
      openOverlay(`<div class="panel"><h2>Start a new game?</h2><p>The game in progress (${g.scores[0]}–${g.scores[1]}) will be dropped.</p>
        <div class="panel-actions"><button class="primary" data-act="new">New game</button><button class="ghost" data-act="${back}">Back</button></div></div>`, true, back);
    } else startNewGame();
  }
});

// --- Table input -----------------------------------------------------------------

function toggleSelect(card) {
  if (busy) return;
  if (sel.includes(card)) sel = sel.filter((c) => c !== card);
  else {
    if (sel.length === 2) sel.shift();
    sel.push(card);
  }
  suggested = -1;
  if (sel.length === 2) {
    const keep = g.hands[0].filter((c) => !sel.includes(c));
    hint = `Keeping ${miniCards(keep.sort((a, b) => rankOf(a) - rankOf(b)))}. Send the other two to ${whose(g.dealer)} crib?`;
  }
  render();
}

function giveHint() {
  if (busy || !g) return;
  if (g.phase === 'discard') {
    sel = chooseDiscard(viewFor(g, 0), 'hard', Math.random);
    const keep = g.hands[0].filter((c) => !sel.includes(c));
    let sum = 0;
    let n = 0;
    for (let c = 0; c < 52; c++) if (!g.hands[0].includes(c)) { sum += handTotal(keep, c); n++; }
    hint = `Hint: keep ${miniCards(keep.sort((a, b) => rankOf(a) - rankOf(b)))}. That hand averages ${(sum / n).toFixed(1)} points over every possible starter` +
      `${g.dealer === 0 ? ', and the two you lay away help your own crib.' : ', and the two you give away do the bot’s crib little good.'}`;
    render();
  } else if (g.phase === 'peg' && g.peg.turn === 0) {
    suggested = choosePlay(viewFor(g, 0), 'hard', Math.random);
    hint = `Hint: play the ${spoken(suggested)}.`;
    render();
  }
}

$('table').addEventListener('click', (ev) => {
  if (!g) return;
  if (ev.target.closest('#btn-next')) { nextPressed(); return; }
  if (ev.target.closest('#btn-crib')) { sendToCrib(); return; }
  if (ev.target.closest('#btn-hint')) { giveHint(); return; }
  const cardEl = ev.target.closest('.hand .card');
  if (!cardEl) return;
  const card = Number(cardEl.dataset.c);
  if (g.phase === 'discard') toggleSelect(card);
  else if (g.phase === 'peg') humanPlay(card);
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    if (!$('overlay').hidden) { if (overlayClosable) dismissOverlay(); } else showMenu();
    return;
  }
  if (!$('overlay').hidden || !g || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (ev.target.closest && ev.target.closest('button') && (ev.key === 'Enter' || ev.key === ' ')) return;
  if (ev.key === 'Enter' || ev.key === ' ') {
    ev.preventDefault();
    if (showView) nextPressed();
    else if (g.phase === 'discard') sendToCrib();
    return;
  }
  if (ev.key === 'h' || ev.key === 'H') { giveHint(); return; }
  const n = Number(ev.key);
  if (n >= 1 && n <= 6) {
    const el = $('table').querySelector(`.hand .card[data-key="${n}"]`);
    if (el) el.click();
  }
});

// --- Header buttons ----------------------------------------------------------------

function applySound() {
  setMuted(!settings.sound);
  $('btn-mute').innerHTML = settings.sound
    ? '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 8h3l4-3.5v11L6 12H3z" fill="currentColor"/><path d="M13 7q2 3 0 6M15.2 5q3.4 5 0 10" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>'
    : '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 8h3l4-3.5v11L6 12H3z" fill="currentColor"/><path d="M13 7.5l5 5M18 7.5l-5 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  $('btn-mute').setAttribute('aria-label', settings.sound ? 'Sound is on. Turn off' : 'Sound is off. Turn on');
  $('btn-mute').setAttribute('aria-pressed', String(!settings.sound));
}
$('btn-mute').addEventListener('click', () => { settings.sound = !settings.sound; saveSettings(); applySound(); });
$('btn-menu').addEventListener('click', () => { if ($('overlay').hidden) showMenu(); });
$('btn-help').addEventListener('click', () => {
  const ov = $('overlay');
  if (!ov.hidden && ov.querySelector('.rules')) return;
  rulesBack = ov.hidden ? 'close' : ov.querySelector('.title') || overlayBack === 'title' ? 'title' : ov.querySelector('.over') ? 'over' : 'menu';
  showRules(rulesBack);
});

// --- Start -------------------------------------------------------------------------

buildBoard();
applySound();
if (g) {
  // Draw the saved table behind the title, without starting any bot turn yet.
  if (g.phase === 'show') {
    const info = showInfo(g);
    showView = { info, shown: g.showApplied ? info.items.length : 0, active: -1, done: g.showApplied };
  }
  busy = true;
  render();
} else {
  updateBoard([0, 0], [0, 0]);
}
showTitle();
