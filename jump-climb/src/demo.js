// demo.js — タイトル画面と説明画面で見せる「自動プレイ」。
// 本物の sim を、決まったタップで動かすだけ(描画・時刻には触らない)。
// createDemo() で作り、毎ステップ demoStep() を呼ぶ。返り値は、そのステップで押したタップ({x,y} か null)。
// d.done が true になったら、最初から作り直す。

import { WORLD } from './config.js';
import { deriveParams, createState, step } from './sim.js';
import { createAssist, updateAssist } from './assist.js';

export const TAP_Y = 285;     // デモのタップの高さ(キャラの足元の画面位置 約224 より下)
const START_WAIT = 40;        // 最初のタップまでの待ち(ステップ)
const TAP_AT_FALL = 4;        // 落ちはじめてから何ステップ目にタップするか
const SIDE_DX = [-70, 0, 70, 0]; // 「斜め」のデモ: 各ジャンプのタップ位置(キャラからのずれ)

// 説明画面の内容。kind がデモの種類(下の demoStep の case と対応)。
export const TUTORIAL = [
  { kind: 'tap', title: '① タップでジャンプ',
    lines: ['キャラの「下」をタップすると、', '真上へ跳びます。'] },
  { kind: 'chain', title: '② 落ちはじめたら、もう一度',
    lines: ['頂点を過ぎて落ちはじめたら、', 'もう一度タップ。空中でまた跳べます。', 'これをくり返して、上へ登ります。'] },
  { kind: 'side', title: '③ 左右にも跳べる',
    lines: ['左下をタップ → 右上へ', '右下をタップ → 左上へ', '押された側と、反対へ跳びます。'] },
  { kind: 'wall', title: '④ 壁ぎわのコツ',
    lines: ['壁ぎわで動けなくなったら、', '黄色い線の「外側」をタップ。', '壁から離れられます。'] },
  { kind: 'goal', title: '⑤ ゴールをめざそう',
    lines: ['一番上のラインまで登るとクリア。', 'タイムを縮めましょう。', 'つぎは、練習です。'] },
];

// kind ごとの補助表示(デモの中でも、練習と同じ表示を見せる)
const DEMO_ASSIST = {
  tap: {}, side: {}, goal: {},
  chain: { ring: true },
  wall: { wall: true },
};

export function createDemo(values, kind) {
  const p = deriveParams({
    ...values,
    useObstacles: 0,
    onlyBelowTap: 1,
    stageHeight: kind === 'goal' ? 900 : 4000, // ゴールのデモだけ短いステージ。他は、設定に関係なく十分高くする(途中でクリアしないように)
  });
  return {
    kind, p, s: createState(), assist: createAssist(DEMO_ASSIST[kind] || {}),
    k: 0, wait: 0, hold: 0, stage: 'walk', done: false,
  };
}

const below = (x) => ({ x: Math.min(WORLD.width, Math.max(0, x)), y: TAP_Y });

export function demoStep(d) {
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
