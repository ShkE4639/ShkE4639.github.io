// rival.js — ライバル(自動で走る相手)。タップする場所とタイミングを、その場で決める。
// sim は同じものを使うので、ライバルもプレイヤーと同じルールで登る(ずるはしない)。
// 人間らしさは「反応の遅れ」「たまにタイミングを逃す」「障害物の見落とし」で出す。
// 乱数は seed つき(同じ seed なら、同じ動きになる)。sim 本体(sim.js)には乱数を入れない。
//
// 強さを変えたいときは、LEVELS の数字を直す。
//   reaction   落ちはじめから、何ステップ後にタップするか(小さいほど速い。1=ほぼ完璧)
//   spread     そのばらつき(±ステップ)
//   miss       タイミングを逃す確率(逃すと、missExtra〜2倍ぶん遅れる)
//   missExtra  逃したときの遅れ(ステップ)。落ちはじめから約24ステップ(0.4秒)遅れると、地面まで落ちて登れなくなるので、
//              reaction + spread + missExtra×2 が24を超えないようにすると、極端に遅くならない
//   startDelay スタートのタップまでの待ち(ステップ)
//   groundWait 着地してから、次のタップまでの待ち(ステップ)
//   margin     ブロックをよけるときの、余分な余裕(px)。大きいほど大きく避ける
//   blunder    ブロックを見落とす確率(見落とすと、真上に跳んでぶつかる)
//   patience   動くブロックが真上にいるとき、通り過ぎるのを待つ最大ステップ数(待ちきれなくなったら跳ぶ)
//   attackMin  妨害ゲージが満タンになってから、妨害を出すまでの待ち(ステップ)の最小  attackSpread そのばらつき

import { WORLD, STEP } from './config.js';
import { createState, step } from './sim.js';
import { blockX } from './stage.js';
import { isFull } from './interfere.js';

export const LEVELS = [
  { name: '弱い',   reaction: 11, spread: 5, miss: 0.12, missExtra: 6,  startDelay: 40, groundWait: 14, margin: 18, blunder: 0.15, patience: 3, attackMin: 150, attackSpread: 90 },
  { name: '普通',   reaction: 7,  spread: 4, miss: 0.06, missExtra: 6,  startDelay: 25, groundWait: 8,  margin: 8,  blunder: 0.05, patience: 5, attackMin: 100, attackSpread: 60 },
  { name: 'やや強い', reaction: 5, spread: 3, miss: 0.03, missExtra: 5, startDelay: 20, groundWait: 6, margin: 6, blunder: 0.02, patience: 6, attackMin: 60, attackSpread: 40 },
  { name: '強い',   reaction: 3,  spread: 2, miss: 0.01, missExtra: 4,  startDelay: 15, groundWait: 4,  margin: 4,  blunder: 0, patience: 6, attackMin: 30, attackSpread: 30 },
];

// 小さな乱数(mulberry32)。seed が同じなら、同じ並びが出る。
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createBot(levelIndex, seed) {
  const lv = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, levelIndex))];
  return { lv, rnd: makeRng(seed), wait: 0, delay: null, waited: 0, atkWait: null };
}

// 動くブロックが、いま跳んだら頭をぶつける位置に来るなら true。
// 「頭がブロックの下に届くまでの時間」を物理の式で出し、そのときのブロックの位置で判定する(これで、無駄に待たない)。
function movingBlockAhead(bot, s, p) {
  const size = WORLD.playerSize;
  const half = size / 2;
  const m = bot.lv.margin + 8;
  const hmax = (p.v0 * p.v0) / (2 * p.g);             // 真上に跳んだときの高さ
  for (const o of p.obstacles) {
    if (o.kind !== 'move' || o.y + o.h <= s.y) continue;
    const d = o.y - (s.y + size);                      // 頭からブロックの下の面までの距離
    if (d >= hmax) break;                              // ブロックは低い順。これより上には届かない
    if (d < 0) continue;                               // すでに横に並んでいる(当たらない)
    const t = (p.v0 - Math.sqrt(p.v0 * p.v0 - 2 * p.g * d)) / p.g; // 頭が届くまでの秒数
    const ox = blockX(o, s.step + Math.round(t / STEP));
    if (s.x + half + m > ox && s.x - half - m < ox + o.w) return true;
  }
  return false;
}

// 妨害ブロックが頭の上にあって、真上に跳ぶとぶつかるなら、よける向きの x を返す(なければ null)。
//   返す x は「押す場所」: 0 = 左端を押す → 右へ跳ぶ / 画面の右端 = 左へ跳ぶ
function dodgeExtra(bot, s, p) {
  const half = WORLD.playerSize / 2;
  const m = bot.lv.margin + 6;
  for (const e of s.extras) {
    if (s.step >= e.dieAt || e.y + e.h <= s.y) continue;
    if (e.y > s.y + WORLD.playerSize + 170) continue;           // まだ届かない高さ
    const left = e.x - half - m;                                  // これより左なら通れる
    const right = e.x + e.w + half + m;                           // これより右なら通れる
    if (s.x <= left || s.x >= right) continue;                    // もう、よけている
    const canLeft = left >= p.xMin, canRight = right <= p.xMax;
    const goRight = canRight && (!canLeft || right - s.x <= s.x - left);
    return goRight ? 0 : WORLD.width;
  }
  return null;
}

// 押す場所を決める。既定は真下(真上へ跳ぶ)。頭より上のブロックを見て、空いている側へ寄る。
function aim(bot, s, p) {
  const { lv, rnd } = bot;
  const half = WORLD.playerSize / 2;
  const y = p.tapLineY + 60;                       // 足元より下(「下だけ有効」でも通る)
  let x = s.x;
  const dodge = dodgeExtra(bot, s, p);             // 妨害ブロックは、見落とさない
  if (dodge !== null) return { x: dodge, y };
  const o = p.obstacles.find((q) => q.kind !== 'move' && q.y + q.h > s.y);
  if (o && rnd() >= lv.blunder) {
    const fromLeft = o.x <= p.lineL + 1e-9;        // 左の壁から張り出している = 右側が空き
    const m = half + lv.margin;
    if (fromLeft && s.x < o.x + o.w + m) x = 0;    // 右へ(境界線の外側をタップ → 最大の斜め)
    if (!fromLeft && s.x > o.x - m) x = WORLD.width; // 左へ
  }
  return { x, y };
}

// 押すか、動くブロックが通り過ぎるのを待つか。待つのは patience ステップまで。
function tapOrWait(bot, s, p) {
  if (bot.waited < bot.lv.patience && movingBlockAhead(bot, s, p)) {
    bot.waited++;
    return null;
  }
  bot.waited = 0;
  return aim(bot, s, p);
}

// 毎ステップ、sim を進める「前」に呼ぶ。押すタップ({x,y})か null を返す。
export function botTap(bot, s, p) {
  const { lv, rnd } = bot;
  if (s.cleared) return null;
  if (s.phase === 'ready') {
    return ++bot.wait >= lv.startDelay ? tapOrWait(bot, s, p) : null;
  }
  if (s.onGround) {
    bot.delay = null;
    if (++bot.wait >= lv.groundWait) {
      const tap = tapOrWait(bot, s, p);
      if (tap) bot.wait = 0;
      return tap;
    }
    return null;
  }
  bot.wait = 0;
  if (!s.falling) { bot.delay = null; return null; }   // 上昇中は待つ
  if (bot.delay === null) {                            // 落ちはじめ: 何ステップ後に押すか決める
    let d = Math.round(lv.reaction + (rnd() * 2 - 1) * lv.spread);
    if (rnd() < lv.miss) d += lv.missExtra + Math.floor(rnd() * lv.missExtra);
    bot.delay = Math.max(1, d);
  }
  if (s.fallSteps >= bot.delay) {
    const tap = tapOrWait(bot, s, p);
    if (tap) bot.delay = null;                           // 待っているあいだは、押す決心を保つ
    return tap;
  }
  return null;
}

// 妨害を出すか。ゲージが満タンになったら、少し間をおいて出す(間は強さで変わる)。毎ステップ呼ぶ。
export function botWantsAttack(bot, gauge) {
  if (!isFull(gauge)) { bot.atkWait = null; return false; }
  if (bot.atkWait === null) bot.atkWait = bot.lv.attackMin + Math.floor(bot.rnd() * bot.lv.attackSpread);
  if (--bot.atkWait > 0) return false;
  bot.atkWait = null;
  return true;
}

// ライバル本体(sim の状態 + bot)。影(shadow.js)と同じ形で、同じように扱える。
export function createRival(levelIndex, seed) {
  return { s: createState(), bot: createBot(levelIndex, seed), active: false };
}

// 本体が走りはじめたステップから、ライバルも同じ歩調で走りはじめる。
export function stepRival(r, p, running) {
  if (!r.active) {
    if (!running) return;
    r.active = true;
  }
  step(r.s, p, botTap(r.bot, r.s, p));
}

// 勝ち負け。time = プレイヤーのタイム(秒)、other = 相手の sim 状態。
// 相手がまだゴールしていなければ勝ち。ゴールしていれば、タイムの速い方が勝ち(同じなら引き分け=負け扱いにしない)。
export function compareRun(time, other) {
  if (!other.cleared) return { won: true, diff: null };
  const otherTime = (other.finishStep - other.startStep) * STEP;
  const diff = time - otherTime;
  return { won: diff < -1e-9 || Math.abs(diff) <= 1e-9, diff };
}
