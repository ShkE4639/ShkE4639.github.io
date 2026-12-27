// demo.js — タイトル画面と説明画面で見せる「自動プレイ」。
// 本物の sim を、決まったタップで動かすだけ(描画・時刻には触らない)。
// createDemo() で作り、毎ステップ demoStep() を呼ぶ。返り値は、そのステップで押したタップ({x,y} か null)。
// d.done が true になったら、最初から作り直す。

import { WORLD } from './config.js';
import { deriveParams, createState, step, sendItem, sendSkill, clashing, knock, CLASH } from './sim.js';
import { blockX } from './stage.js';
import { createRival, stepRival } from './rival.js';
import { LESSONS } from './lessons.js';
import { createAssist, updateAssist } from './assist.js';

export const TAP_Y = 285;     // デモのタップの高さ(キャラの足元の画面位置 約224 より下)
const START_WAIT = 40;        // 最初のタップまでの待ち(ステップ)
const TAP_AT_FALL = 4;        // 落ちはじめてから何ステップ目にタップするか
const SIDE_DX = [-70, 0, 70, 0]; // 「斜め」のデモ: 各ジャンプのタップ位置(キャラからのずれ)

// 説明画面の内容は lessons.js にある。(基本の操作の5枚は、これまでどおり TUTORIAL として取り出せる)
export const TUTORIAL = LESSONS.basic.pages;

// kind ごとの補助表示(デモの中でも、練習と同じ表示を見せる)
const DEMO_ASSIST = {
  tap: {}, side: {}, goal: {},
  chain: { ring: true },
  wall: { wall: true },
};

// ---- バトル・タイムアタックの説明用のデモ(ブロック・アイテム・相手を、デモ専用に置く) ----
const X_ME = 110;      // 自分の最初の横位置
const X_OTHER = 250;   // 相手(コピー・ライバル)の最初の横位置
const SHADOW_DELAY = 50; // 影のデモ: 自分のタップを、何ステップ遅れて繰り返すか
const item = (kind, y, x = X_ME) => ({ kind, x, y });

// kind ごとの、ブロック・アイテム・相手。opponent: 'bot'=ライバル(自動) / 'copy'=自分と同じ動きをする相手 / 'shadow'=自分の動きを遅れて繰り返す
const SPECS = {
  race:   { opponent: 'bot' },
  fixed:  { obstacles: (p) => [{ kind: 'fixed', x: p.lineL, y: 120, w: 170, h: 24 }] },
  ride:   { obstacles: (p) => [{ kind: 'move', x: p.lineL, y: 150, w: 90, h: 24, minX: p.lineL, maxX: p.lineR - 90, period: 360, phase: 0 }] },
  high:   { items: () => [item('high', 110)] },
  bad:    { items: () => [item('bad', 110)] },
  slow:   { items: () => [item('slow', 110)], opponent: 'copy' },
  rock:   { items: () => [item('block', 110)], opponent: 'copy' },
  rule:   { items: () => [item('high', 110), item('high', 330)] },
  clash:  { opponent: 'copy' },
  orb:    { orbs: () => [{ x: X_ME, y: 110 }, { x: X_ME, y: 250 }, { x: X_ME, y: 390 }], opponent: 'copy' },
  wind:   {},
  shuriken: {},
  shadow: { opponent: 'shadow' },
};

export function createDemo(values, kind) {
  const spec = SPECS[kind];
  const p = deriveParams({
    ...values,
    useObstacles: 0,
    onlyBelowTap: 1,
    stageHeight: kind === 'goal' ? 900 : 4000, // ゴールのデモだけ短いステージ。他は、設定に関係なく十分高くする(途中でクリアしないように)
  });
  const d = {
    kind, p, s: createState(), assist: createAssist(DEMO_ASSIST[kind] || {}),
    k: 0, wait: 0, wait2: 0, hold: 0, t: 0, stage: 'walk', done: false,
    other: null, copy: null, rival: null, shadow: null, queue: [], seenItem: 0, clash: null, lastClash: -999,
  };
  if (!spec) return d;
  p.obstacles = spec.obstacles ? spec.obstacles(p) : [];     // この説明のためだけに置くブロック・アイテム
  p.items = spec.items ? spec.items(p) : [];
  p.orbs = spec.orbs ? spec.orbs(p) : [];
  d.special = true;
  if (kind !== 'ride' && kind !== 'clash') d.s.x = X_ME;
  if (spec.opponent === 'bot') {
    d.rival = createRival(1, 11);
    d.rival.s.x = X_OTHER;
    d.other = { s: d.rival.s, kind: 'rival' };
  } else if (spec.opponent === 'copy') {
    d.copy = createState();
    d.copy.x = X_OTHER;
    d.copy.orbTaken = d.s.orbTaken;
    if (kind !== 'clash') d.copy.taken = d.s.taken;           // アイテムは、自分と相手で共有(先に取ったほうのもの)
    d.other = { s: d.copy, kind: 'rival' };
  } else if (spec.opponent === 'shadow') {
    d.shadow = createState();
    d.shadow.x = X_ME;
    d.other = { s: d.shadow, kind: 'shadow' };
  }
  if (kind === 'ride') {                                       // 動くブロックの真上から、落ちてくる
    const o = p.obstacles[0];
    Object.assign(d.s, { phase: 'running', startStep: 0, onGround: false, falling: true, y: 330, prevY: 330, vy: 0 });
    d.s.x = d.s.prevX = blockX(o, 24) + o.w / 2;
  }
  if (kind === 'clash') {                                      // 空中で、左右から近づく
    const set = (st, x, vx) => Object.assign(st, { phase: 'running', startStep: 0, onGround: false, falling: true, x, prevX: x, y: 150, prevY: 150, vy: 0, vx });
    set(d.s, 100, 300);
    set(d.copy, 260, -300);
  }
  return d;
}

const below = (x) => ({ x: Math.min(WORLD.width, Math.max(0, x)), y: TAP_Y });

export function demoStep(d) {
  d.t++;
  if (d.special && (d.kind === 'ride' || d.kind === 'clash') && d.t < 36) return null; // 空中から始まるデモは、見はじめに少し止める
  if (d.special) return specialStep(d);
  return classicStep(d);
}

// タップを、落ちはじめて TAP_AT_FALL ステップ目に、真下へ(st の位置から)
const fallTap = (st) => (st.falling && st.fallSteps === TAP_AT_FALL ? below(st.x) : null);

// 説明用の特別なデモ(ブロック・アイテム・相手があるもの)
function specialStep(d) {
  const { s, p } = d;
  let tap = null;
  if (s.phase === 'ready') {
    if (++d.wait === START_WAIT) tap = below(s.x);
  } else {
    switch (d.kind) {
      case 'fixed': { // 下からぶつかる(2回) → 右へずれて、横から登る
        const blk = p.obstacles[0];
        const side = blk.x + blk.w + 30;                  // ブロックの右端より、右
        // ぶつかったあとは、いったん落ちてから(ぶつかるのが見えるように)次のタップ
        if (s.falling && s.fallSteps === (s.bumps === 0 ? TAP_AT_FALL : 16)) {
          if (s.bumps >= 2 && s.x < side) tap = below(s.x - 70);   // 左下をタップ → 右上へ
          else tap = below(s.x);
        }
        if (s.bumps >= 2 && s.x >= side && s.y > blk.y + blk.h + 40) d.done = true;
        break;
      }
      case 'ride': { // 乗って運ばれる → 少ししてから、タップで跳ぶ
        if (s.onGround && s.ride) {
          if (++d.hold >= 130) { tap = below(s.x); d.stage = 'jumped'; }
        }
        if (d.stage === 'jumped' && s.falling && s.fallSteps > 20) d.done = true;
        break;
      }
      case 'shadow': // 斜めに登る(影が、少し遅れて同じ動きをする)
        if (s.falling && s.fallSteps === TAP_AT_FALL) { tap = below(s.x + SIDE_DX[d.k % SIDE_DX.length]); d.k++; }
        if (d.t > 640) d.done = true;
        break;
      case 'clash': // タップなし。はじかれて、着地したら終わり
        if (s.onGround && d.copy.onGround && ++d.hold > 50) d.done = true;
        break;
      case 'race':
        tap = fallTap(s);
        if (d.t > 640) d.done = true;
        break;
      case 'rock': // 自分は、アイテムを取るまでだけ跳ぶ。相手が岩にぶつかって、崩すところまで見せる
        tap = s.itemCount === 0 ? fallTap(s) : null;
        if (d.copy.crumbleCount >= 1 && ++d.hold > 50) d.done = true;
        break;
      case 'orb': // 玉を3つ取って必殺技 → 相手に強風がかかる。しばらく見せて終わり
        tap = d.copySkill ? (d.hold++ > 150 ? null : fallTap(s)) : fallTap(s);
        if (s.skillEvent && !d.copySkill) { d.copySkill = true; sendSkill('wind', d.copy, s.skillEvent); }
        if (d.copySkill && d.hold > 200) d.done = true;
        break;
      case 'wind': // 自分が強風を受けて、真上へ跳び続ける(横へ流される)
        if (!d.skillSent) { d.skillSent = true; sendSkill('wind', s, { n: 1, power: 1, steps: 2400 }); }
        tap = fallTap(s);
        if (s.jumps >= 9 && ++d.hold > 40) d.done = true;
        break;
      case 'shuriken': // 手裏剣を受けて、真上へ跳び続ける(当たると落ちる)
        if (!d.skillSent) { d.skillSent = true; sendSkill('shuriken', s, { n: 1, power: 1, steps: 2400 }); }
        tap = fallTap(s);
        if (s.hitCount >= 2 && ++d.hold > 70) d.done = true;
        break;
      default: // high / bad / slow / rule: 落ちはじめに、真上へのタップ
        tap = fallTap(s);
        if (s.jumps >= 5 && ++d.hold > 80) d.done = true;       // 5回跳んで、効果を見せたら終わり
    }
  }
  if (d.t > 1200) d.done = true;                              // 念のため(止まってしまっても、やり直す)

  step(s, p, tap);

  if (d.copy) {                                              // 自分と同じタイミングで跳ぶ相手
    let tapR = null;
    if (d.copy.phase === 'ready') tapR = tap ? below(d.copy.x) : null;
    else if (d.kind === 'rock' && d.copy.bumps > 0) {         // 岩にぶつかったら、着地してしばらく待ってから、また跳ぶ(ヒビが増えるのが、ゆっくり見える)
      if (d.copy.onGround) { if (++d.wait2 === 40) tapR = below(d.copy.x); } else d.wait2 = 0;
    }
    else tapR = fallTap(d.copy);
    if (d.kind === 'clash') step(d.copy, p, null);
    else step(d.copy, p, tapR);
  }
  if (d.rival) stepRival(d.rival, p, s.phase === 'running'); // ライバル(自動)
  if (d.shadow) {                                            // 自分のタップを、遅れて繰り返す影
    d.queue.push(tap);
    step(d.shadow, p, d.queue.length > SHADOW_DELAY ? d.queue.shift() : null);
  }

  // アイテムを取ったら、相手に渡す(遅・妨)。main.js と同じ
  if (d.other && s.itemEvent && s.itemEvent.n !== d.seenItem) {
    d.seenItem = s.itemEvent.n;
    sendItem(s.itemEvent.kind, d.other.s, p);
  }
  // 空中でぶつかったら、はじく。main.js と同じ
  if (d.copy && d.kind === 'clash' && !s.onGround && !d.copy.onGround && s.step - d.lastClash > CLASH.cooldown && clashing(s, d.copy)) {
    d.lastClash = s.step;
    const dir = s.x >= d.copy.x ? 1 : -1;
    knock(s, p, dir, false);
    knock(d.copy, p, -dir, false);
    d.clash = { x: (s.x + d.copy.x) / 2, y: (s.y + d.copy.y) / 2 + WORLD.playerSize / 2, t0: performance.now() };
  }
  return tap;
}

function classicStep(d) {
  const { s, p } = d;
  const atFall = s.falling && s.fallSteps === TAP_AT_FALL;
  let tap = null;

  if (s.phase === 'ready') {
    if (++d.wait === START_WAIT) tap = below(s.x); // どの種類も、最初は真下をタップ
  } else {
    switch (d.kind) {
      case 'tap': // 1回だけ跳んで、着地を見せる
        if (s.onGround && ++d.hold >= 80) d.done = true;
        break;

      case 'chain': // 落ちはじめにタップを6回(真上へ)
        if (atFall && d.k < 6) { tap = below(s.x); d.k++; }
        if (d.k >= 6 && s.falling && s.fallSteps > 25) d.done = true;
        break;

      case 'side': // 真下 → 左下 → 真下 → 右下 ... (斜めで、右へ左へ)
        if (atFall && s.jumps < 7) { tap = below(s.x + SIDE_DX[d.k % SIDE_DX.length]); d.k++; }
        if (s.jumps >= 7 && s.falling && s.fallSteps > 20) d.done = true;
        break;

      case 'wall': // 左下を押して右の壁まで行く → 壁で真上を数回(動けない) → 線の外をタップして離れる
        if (atFall) {
          if (d.stage === 'walk') {
            if (s.x >= p.xMax - 0.5) { d.stage = 'stuck'; d.k = 0; }
            else tap = below(s.x - 70);
          }
          if (d.stage === 'stuck') {
            if (d.k < 5) { tap = below(s.x); d.k++; }
            else { d.stage = 'out'; tap = below(p.lineR + 15); } // 右の線の外 → 左へ離れる
          }
        }
        if (d.stage === 'out' && s.falling && s.fallSteps > 25 && s.x < p.xMax - 5) d.done = true;
        break;

      case 'goal': // 落ちはじめにタップを続けて、ゴールまで
        if (atFall) tap = below(s.x);
        if (s.cleared && ++d.hold > 80) d.done = true;
        break;

      default:
        d.done = true;
    }
  }

  step(s, p, tap);
  updateAssist(d.assist, s, p);
  return tap;
}
