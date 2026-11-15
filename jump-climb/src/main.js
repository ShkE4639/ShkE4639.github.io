// main.js — 各パーツをつなぐ司令塔。固定タイムステップのループもここ。
//
//   input.js    タップを貯める
//   sim.js      ゲームの計算(1ステップ=1/60秒)
//   recorder.js 入力ログを記録
//   render.js   描画
//   panel.js    調整パネル
//
// 流れ: 毎フレーム「経過時間ぶんだけ」sim を1/60秒ずつ進める → 描画。
//       画面が120Hzでも30fpsでも、sim が進む量は同じ(結果がぶれない)。

import { STEP, WORLD, PARAM_DEFS, defaultValues, sanitizeValues } from './config.js';
import { deriveParams, createState, step, elapsedSeconds } from './sim.js';
import { createInput } from './input.js';
import { createRecorder, recordTap } from './recorder.js';
import { createRenderer, TITLE_BUTTON } from './render.js';
import { createPanel } from './panel.js';
import { loadJSON, saveJSON } from './storage.js';

const KEY_PARAMS = 'jc.params.v1';
const KEY_LASTLOG = 'jc.lastlog.v1';
const KEY_BEST = 'jc.best.v1:';
const RETRY_DELAY_MS = 700; // クリア直後の連打でリトライしてしまわないための待ち

const canvas = document.getElementById('game');
const renderer = createRenderer(canvas);
// 画面の状態: 'title'(タイトル。後ろでデモが動く) → 'play'
let mode = 'title';
const input = createInput(canvas, renderer.toLogical, (tap) => { if (mode === 'play') renderer.addMarker(tap); });

let values = sanitizeValues(loadJSON(KEY_PARAMS, defaultValues()));
let p, state, rec;
let result = null;
let finishedAt = 0;
let paused = false;

function newRun() {
  p = deriveParams(values);
  state = createState();
  rec = createRecorder(values);
  result = null;
  input.clear();
  renderer.snapCamera(0);
}

function onCleared() {
  const time = elapsedSeconds(state);
  const bestKey = KEY_BEST + JSON.stringify(values); // 設定ごとにベストを分ける
  const prev = loadJSON(bestKey, null);
  const isBest = prev === null || time < prev;
  if (isBest) saveJSON(bestKey, time);
  saveJSON(KEY_LASTLOG, rec);
  finishedAt = performance.now();
  result = {
    time,
    best: isBest ? time : prev,
    isBest,
    jumps: state.jumps,
    avgLateMs: state.latenessCount ? Math.round((state.latenessSum / state.latenessCount) * 1000) : 0,
    canRetry: false,
  };
}

// sim を1ステップ進める
function advance() {
  const tap = input.take();
  if (state.cleared) {
    if (tap && performance.now() - finishedAt > RETRY_DELAY_MS) newRun();
    return;
  }
  if (tap) recordTap(rec, state.step, tap); // 「いまのステップ番号」で記録
  step(state, p, tap);
  if (state.cleared) onCleared();
}

// ---- タイトル画面のデモ(本物の sim を、決まったタップで自動プレイさせる。見た目だけ) ----
// 真下 → 左下(右上へ) → 真下 → 右下(左上へ) ... を繰り返し、何回か跳んだら最初から。
const DEMO_DX = [-70, 0, 70, 0];   // 各ジャンプのタップ位置(キャラからのずれ)
const DEMO_TAP_Y = 285;            // キャラの足元(約224)より下で、説明の板(330〜)より上
const DEMO_JUMPS = 7;
let demo = null;

function newDemo() {
  demo = { p: deriveParams({ ...values, useObstacles: 0, onlyBelowTap: 1 }), s: createState(), k: 0, wait: 0 };
  renderer.snapCamera(0);
}

function demoStep() {
  const { s, p } = demo;
  let tap = null;
  if (s.phase === 'ready') {
    if (++demo.wait === 40) tap = { x: s.x, y: DEMO_TAP_Y };
  } else if (s.falling && s.fallSteps === 4) {
    const x = Math.min(WORLD.width, Math.max(0, s.x + DEMO_DX[demo.k % DEMO_DX.length]));
    tap = { x, y: DEMO_TAP_Y };
    demo.k++;
  }
  if (tap) renderer.addMarker(tap);
  step(s, p, tap);
  if (s.jumps >= DEMO_JUMPS && s.falling && s.fallSteps > 20) newDemo();
}

function startGame() {
  mode = 'play';
  newRun();
  last = performance.now();
  acc = 0;
}

// 固定タイムステップのループ
let acc = 0;
let last = performance.now();
const MAX_STEPS_PER_FRAME = 5; // 重い端末でも暴走しないための上限
function frame(now) {
  const frameDt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const title = mode === 'title';
  if (!paused) {
    acc += frameDt;
    let n = 0;
    while (acc >= STEP && n < MAX_STEPS_PER_FRAME) { if (title) demoStep(); else advance(); acc -= STEP; n++; }
    if (n === MAX_STEPS_PER_FRAME) acc = 0;
  }
  if (result) result.canRetry = performance.now() - finishedAt > RETRY_DELAY_MS;
  renderer.draw({
    state: title ? demo.s : state, p: title ? demo.p : p, alpha: acc / STEP, frameDt, result: title ? null : result, title,
    showZones: values.showZones === 1,
    showMarkers: values.showTapMarker === 1,
    showWind: values.showWind === 1,
  });
  requestAnimationFrame(frame);
}

// PCで試すとき用: スペース=キャラの真下をタップ(真上へ) / ←→(またはA/D)=跳びたい方向(反対側の下をタップしたことになる)
// x は 0.1 単位に丸める(input.js と同じ。ログと再生で値を一致させるため)。
const q = (n) => Math.round(n * 10) / 10;
window.addEventListener('keydown', (e) => {
  if (e.repeat || paused) return;
  if (mode === 'title') {
    if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); startGame(); }
    return;
  }
  let dx = null;
  if (e.code === 'Space') dx = 0;
  else if (e.code === 'ArrowLeft' || e.code === 'KeyA') dx = (p.deadZone + p.maxZone) / 2;
  else if (e.code === 'ArrowRight' || e.code === 'KeyD') dx = -(p.deadZone + p.maxZone) / 2;
  if (dx === null) return;
  e.preventDefault();
  input.push({ x: q(Math.min(WORLD.width, Math.max(0, state.x + dx))), y: q(WORLD.height * 0.6) });
});

createPanel({
  defs: PARAM_DEFS,
  values,
  onClose: {
    opened() { paused = true; },
    closed(v) {
      values = sanitizeValues(v);
      saveJSON(KEY_PARAMS, values);
      newRun();
      newDemo();
      paused = false;
      last = performance.now();
    },
  },
  async onCopyLog() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(loadJSON(KEY_LASTLOG, null)));
      return true;
    } catch {
      return false;
    }
  },
});

// タイトル画面: スタートボタンを押したらゲーム開始
canvas.addEventListener('pointerdown', (e) => {
  if (mode !== 'title' || paused) return;
  const pt = renderer.toLogical(e);
  const b = TITLE_BUTTON;
  if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) startGame();
});

newRun();
newDemo();
requestAnimationFrame(frame);
