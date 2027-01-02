// main.js — 各パーツをつなぐ司令塔。固定タイムステップのループもここ。
//
//   input.js    タップを貯める
//   sim.js      ゲームの計算(1ステップ=1/60秒)
//   recorder.js 入力ログを記録
//   render.js   描画
//   panel.js    調整パネル
//   demo.js     タイトル・説明画面の自動プレイ
//   assist.js   練習モードの補助表示の判定
//
// 流れ: 毎フレーム「経過時間ぶんだけ」sim を1/60秒ずつ進める → 描画。
//       画面が120Hzでも30fpsでも、sim が進む量は同じ(結果がぶれない)。

import { STEP, WORLD, PARAM_DEFS, defaultValues, sanitizeValues, gameplayKey, isBattle, OPPONENTS } from './config.js';
import { STAGE_VERSION } from './stage.js';
import { deriveParams, createState, step, elapsedSeconds, sendItem, sendSkill, clashing, knock, CLASH } from './sim.js';
import { createInput } from './input.js';
import { createRecorder, recordTap } from './recorder.js';
import { createRenderer, BUTTONS, cardRect } from './render.js';
import { createDemo, demoStep } from './demo.js';
import { LESSONS } from './lessons.js';
import { createAssist, updateAssist } from './assist.js';
import { createShadow, stepShadow } from './shadow.js';
import { createRival, stepRival, compareRun } from './rival.js';
import { createAudio } from './audio.js';
import { createWatcher, collectEvents } from './sfxevents.js';
import { createPanel } from './panel.js';
import { CHARACTERS, SKILL_NAME, resolveRival } from './characters.js';
import { loadJSON, saveJSON, removeByPrefix } from './storage.js';

const KEY_PARAMS = 'jc.params.v1';
const KEY_LASTLOG = 'jc.lastlog.v1';
const KEY_BEST = 'jc.best.v2:';        // ベストタイム(設定ごと。gameplayKey で分ける)
const KEY_BESTRUN = 'jc.bestrun.v1:';  // ベストのときの入力ログ(影に使う)
const KEY_PRACTICED = 'jc.practiced.v1'; // 練習を一度やったか(タイトルで目立たせるボタンを変える)
const PRACTICE_HEIGHT = 1500;            // 練習のステージの高さ(本番より短い)
const RETRY_DELAY_MS = 700; // クリア直後の連打でリトライしてしまわないための待ち

const canvas = document.getElementById('game');
const renderer = createRenderer(canvas);
// 画面の状態:
//   'title'    タイトル(後ろでデモが動く)
//   'tutorial' 説明画面(1つずつ。後ろでその場面のデモが動く)
//   'practice' 練習(補助表示つき。ベストは記録しない)
//   'play'     本番(補助表示なし)
let mode = 'title';
let tutStep = 0;
let lesson = 'basic';   // いま見ている説明('basic' | 'timeattack' | 'battle')
const isPlaying = () => mode === 'practice' || mode === 'play';
const input = createInput(canvas, renderer.toLogical, (tap) => { if (isPlaying()) renderer.addMarker(tap); });

const audio = createAudio();
const sfx = createWatcher();
let values = sanitizeValues(loadJSON(KEY_PARAMS, defaultValues()));
audio.setVolume(values.soundVolume);
let p, state, rec, assist;
let clash = null;      // ぶつかった演出 { x, y, t0 }
let lastClash = -999;  // 最後にぶつかったステップ
let notice = null; // 画面に出す一言 { text, until }
let seenItem = { me: 0, rival: 0 }; // 取ったアイテムの数(増えたら、相手に渡す・知らせる)
let seenOrb = { me: 0, rival: 0 };    // 取った玉の数
let seenHit = { me: 0, rival: 0 };
let seenSkill = { me: 0, rival: 0 };  // 出した必殺技の数
let other = null; // 同時に走る相手 { kind: 'shadow' | 'rival', run }(本番だけ。なしなら null)
// ベスト・影の保存先の目印(ゲームの結果に関係する設定 + ステージの版)
const recordKey = () => gameplayKey(values) + ':s' + STAGE_VERSION;
let practiced = loadJSON(KEY_PRACTICED, false) === true;
let result = null;
let lost = false;   // ライバルが先にゴールして、終わった
let finishedAt = 0;
let paused = false;

// いま使っているキャラ(番号)。相手が「？」のときは、走るたびに自分以外から決める(sim とは関係のない、見た目と必殺技だけの話)
let chars = { me: 0, rival: 1 };
function pickChars() {
  chars = { me: values.myChar, rival: resolveRival(values.rivalChar, values.myChar, Math.random) };
}

function newRun() {
  pickChars();
  const practice = mode === 'practice';
  // 障害物があるのはバトルだけ(タイムアタック・練習は障害物なし)
  p = deriveParams({
    ...values,
    useObstacles: mode !== 'play' ? 0 : isBattle(values) ? 1 : values.stage === 1 ? 2 : 0,
    itemSeed: (Date.now() * 2654435761) >>> 0,                      // アイテムの配置(走るたびに変わる)
    stageHeight: practice ? Math.min(values.stageHeight, PRACTICE_HEIGHT) : values.stageHeight,
  });
  assist = practice ? createAssist({ ring: true, land: true, wall: true }) : null; // 補助表示は練習だけ
  state = createState();
  other = loadOther();
  if (other && other.kind === 'rival') { other.run.s.taken = state.taken; other.run.s.orbTaken = state.orbTaken; } // アイテムと玉は自分と相手で共有(先に取ったほうのもの)
  rec = createRecorder(values);
  result = null;
  lost = false;
  notice = null;
  clash = null;
  lastClash = -999;
  seenItem = { me: 0, rival: 0 };
  seenOrb = { me: 0, rival: 0 };
  seenSkill = { me: 0, rival: 0 };
  seenHit = { me: 0, rival: 0 };
  input.clear();
  renderer.snapCamera(0);
}

// 同時に走る相手を作る(本番だけ)。values.opponent: 0=なし 1=影 2〜5=ライバル(弱い・普通・やや強い・強い)
function loadOther() {
  if (mode !== 'play' || values.opponent === 0) return null;
  if (values.opponent === 1) {
    // ベストのときの入力ログから影を作る(使えるログがあるときだけ)
    const saved = loadJSON(KEY_BESTRUN + recordKey(), null);
    const sh = saved ? createShadow(p, saved.rec) : null;
    // 流し直した結果が、保存したときと違う(sim が変わった・壊れた)なら、使わない
    return sh && sh.steps === saved.steps ? { kind: 'shadow', run: sh } : null;
  }
  // ライバル: 毎回ちがう seed(同じ強さでも、毎回少しずつ動きが変わる)
  return { kind: 'rival', run: createRival(values.opponent - 2, (Date.now() & 0x7fffffff) >>> 0) };
}

function onCleared() {
  const time = elapsedSeconds(state);
  const practice = mode === 'practice';
  const unranked = !practice && isBattle(values);       // バトルは勝ち負けだけ(ベストは記録しない)
  const bestKey = KEY_BEST + recordKey();               // 設定ごと・ステージの版ごとにベストを分ける(見た目だけの項目は関係ない)
  const prev = practice || unranked ? null : loadJSON(bestKey, null);
  const isBest = !practice && !unranked && (prev === null || time < prev);
  if (isBest) {
    saveJSON(bestKey, time);
    // ベストのときの入力ログも保存する。流し直して同じステップ数になることを確かめてから(確かめられないものは影に使わない)
    const steps = state.finishStep - state.startStep;
    const check = createShadow(p, rec);
    if (check && check.steps === steps) saveJSON(KEY_BESTRUN + recordKey(), { rec, steps });
    else console.warn('入力ログの再生がベストと一致しないため、影には保存しません');
  }
  if (!practice && !unranked) saveJSON(KEY_LASTLOG, rec); // 練習・妨害を受けた回は、ベストもログも記録しない
  finishedAt = performance.now();
  result = {
    time,
    best: isBest ? time : prev,
    isBest,
    practice,
    unranked,
    // 相手との勝ち負け(相手がいたときだけ)
    versus: other && other.run.active ? { label: other.kind === 'shadow' ? '影' : 'ライバル', ...compareRun(time, other.run.s) } : null,
    jumps: state.jumps,
    avgLateMs: state.latenessCount ? Math.round((state.latenessSum / state.latenessCount) * 1000) : 0,
    canRetry: false,
  };
}

// 自分とライバルがぶつかったら、お互いをはじく
function clashCheck() {
  const r = other.run.s;
  if (state.phase !== 'running' || r.cleared || state.cleared) return;
  if (state.onGround || r.onGround) return;            // 地面・ブロックの上にいるときは当たらない(スタート時は重なっているため)
  if (state.step - lastClash < CLASH.cooldown || !clashing(state, r)) return;
  lastClash = state.step;
  const dir = state.x >= r.x ? 1 : -1;               // 自分が右なら自分は右へ・相手は左へ
  const meUpper = state.y >= r.y;
  knock(state, p, dir, meUpper && Math.abs(state.y - r.y) > 4);
  knock(r, p, -dir, !meUpper && Math.abs(state.y - r.y) > 4);
  clash = { x: (state.x + r.x) / 2, y: (state.y + r.y) / 2 + WORLD.playerSize / 2, t0: performance.now() };
  audio.play({ name: 'bump' });
}

// アイテムの知らせ。取った人・取ったもの → 相手に渡す(slow・block)+ 画面に一言
const ITEM_TEXT = {
  high:  ['高く跳べる!', '高く跳べる'],
  pass:  ['すり抜け!', 'すり抜け'],
  slow:  ['相手のジャンプを低くした!', 'あなたのジャンプが低くなった!'],
  block: ['相手の頭の上にブロック!', 'あなたの頭の上にブロック!'],
  bad:   ['罠! ジャンプが低くなる', '罠を取った(ジャンプが低くなる)'],
};
function relayItems() {
  const pairs = [['me', state, other.run.s, 0], ['rival', other.run.s, state, 1]];
  for (const [who, from, to, idx] of pairs) {
    const ev = from.itemEvent;
    if (!ev || ev.n === seenItem[who]) continue;
    seenItem[who] = ev.n;
    sendItem(ev.kind, to, p);
    const t = ITEM_TEXT[ev.kind][idx];
    notice = { text: who === 'me' ? t : `ライバル: ${t}`, until: performance.now() + 2200, bad: who === 'rival' && (ev.kind === 'slow' || ev.kind === 'block') };
    if (notice.bad) audio.play({ name: 'hit' });
  }
}

// 光る玉と必殺技の知らせ。玉を取った → 音 / 必殺技が出た → 相手に渡す + 画面に一言
//   必殺技は、キャラごとに決まっている(characters.js の CHARACTERS)
const skillOf = (who) => CHARACTERS[who === 'me' ? chars.me : chars.rival].skill;   // そのキャラの必殺技
function relayOrbs() {
  const pairs = [['me', state, other.run.s], ['rival', other.run.s, state]];
  for (const [who, from, to] of pairs) {
    const o = from.orbEvent;
    if (o && o.n !== seenOrb[who]) { seenOrb[who] = o.n; if (who === 'me') audio.play({ name: 'item' }); }
    const hit = from.hitEvent;                                 // from が手裏剣に当たった
    if (hit && hit.n !== seenHit[who]) {
      seenHit[who] = hit.n;
      notice = { text: who === 'me' ? '手裏剣に当たった!' : 'ライバルに手裏剣が命中!', until: performance.now() + 1500, bad: who === 'me' };
      audio.play({ name: 'hit' });
    }
    const ev = from.skillEvent;
    if (!ev || ev.n === seenSkill[who]) continue;
    seenSkill[who] = ev.n;
    const kind = skillOf(who);
    sendSkill(kind, to, ev);
    const sec = (ev.steps / 60).toFixed(1);
    notice = { text: who === 'me' ? `必殺技「${SKILL_NAME[kind]}」! (${sec}秒)` : `ライバルの必殺技「${SKILL_NAME[kind]}」! (${sec}秒)`, until: performance.now() + 2600, bad: who === 'rival' };
    audio.play({ name: who === 'me' ? 'crumble' : 'hit' });
  }
}

// sim を1ステップ進める
function advance() {
  const tap = input.take();
  if (state.cleared || lost) {
    if (tap && performance.now() - finishedAt > RETRY_DELAY_MS) newRun();
    return;
  }
  if (tap) recordTap(rec, state.step, tap); // 「いまのステップ番号」で記録
  if (other && other.kind === 'rival') { state.gap = other.run.s.y - state.y; other.run.s.gap = -state.gap; } // 相手との差(玉・必殺技の調整に使う)
  step(state, p, tap);
  if (assist) updateAssist(assist, state, p);
  if (other) (other.kind === 'shadow' ? stepShadow : stepRival)(other.run, p, state.phase === 'running'); // 相手も同じ歩調で進める
  if (other && other.kind === 'rival') { clashCheck(); relayItems(); relayOrbs(); }
  for (const ev of collectEvents(sfx, state)) audio.play(ev);   // 効果音(練習と本番のみ。advance が呼ばれるのはそのときだけ)
  if (state.cleared) onCleared();
  else if (other && other.kind === 'rival' && other.run.s.cleared) onLost();   // ライバルが先にゴールしたら、その時点で終わり
}

// ライバルが先にゴールした(負け)
function onLost() {
  lost = true;
  finishedAt = performance.now();
  result = {
    lost: true,
    time: elapsedSeconds(state),
    remain: Math.max(0, Math.round(p.stageHeight - state.y)),
    jumps: state.jumps,
    versus: null,
    canRetry: false,
  };
}

// ---- タイトル・説明画面のデモ(demo.js。本物の sim を決まったタップで動かす。見た目だけ) ----
let demo = null;

function newDemo() {
  const kind = mode === 'tutorial' ? LESSONS[lesson].pages[tutStep].kind : 'side'; // タイトルでは、斜めのデモ
  demo = createDemo(values, kind);
  renderer.snapCamera(demo.s.y);
}

function advanceDemo() {
  const tap = demoStep(demo);
  if (tap) renderer.addMarker(tap);
  if (demo.done) newDemo();
}

// ---- 画面の切り替え ----
function resetTiming() { last = performance.now(); acc = 0; }

function startGame() {            // 本番
  mode = 'play';
  newRun();
  resetTiming();
}

function startMenu() {            // 練習メニュー(見たい説明を選ぶ)
  mode = 'menu';
  input.clear();
  newDemo();
  resetTiming();
}

function startTutorial(key) {     // 説明画面(選んだ説明の、最初の1枚目から)
  mode = 'tutorial';
  lesson = key;
  tutStep = 0;
  input.clear();
  newDemo();
  resetTiming();
}

function nextTutorial() {
  tutStep++;
  if (tutStep >= LESSONS[lesson].pages.length) { if (lesson === 'basic') startPractice(); else startMenu(); return; }
  input.clear();
  newDemo();
}

function startPractice() {        // 練習(自由に遊べる。補助表示つき)
  mode = 'practice';
  practiced = true;
  saveJSON(KEY_PRACTICED, true);
  newRun();
  resetTiming();
}

function showTitle() {
  mode = 'title';
  input.clear();
  newDemo();
  resetTiming();
}

// 固定タイムステップのループ
let acc = 0;
let last = performance.now();
const MAX_STEPS_PER_FRAME = 5; // 重い端末でも暴走しないための上限
function frame(now) {
  const frameDt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const inDemo = !isPlaying();
  if (!paused) {
    acc += frameDt;
    let n = 0;
    while (acc >= STEP && n < MAX_STEPS_PER_FRAME) { if (inDemo) advanceDemo(); else advance(); acc -= STEP; n++; }
    if (n === MAX_STEPS_PER_FRAME) acc = 0;
  }
  if (result) result.canRetry = performance.now() - finishedAt > RETRY_DELAY_MS;
  renderer.draw({
    state: inDemo ? demo.s : state, p: inDemo ? demo.p : p, alpha: acc / STEP, frameDt, result: inDemo ? null : result,
    overlay: mode === 'title' ? { type: 'title', practiced, opponent: values.opponent, stage: values.stage, me: values.myChar, rival: values.rivalChar }
      : mode === 'select' ? { type: 'select', me: values.myChar, rival: values.rivalChar }
      : mode === 'menu' ? { type: 'menu', practiced }
      : mode === 'tutorial' ? { type: 'tutorial', lesson, step: tutStep } : null,
    assist: inDemo ? demo.assist : assist,
    stageHint: inDemo ? null : isBattle(values) ? 'all' : values.stage === 1 ? 'fixed' : null,
    clash: (inDemo ? demo.clash : clash) && performance.now() - (inDemo ? demo.clash : clash).t0 < 450 ? (inDemo ? demo.clash : clash) : null,
    notice: !inDemo && notice && performance.now() < notice.until ? notice : null,
    minimap: !inDemo && mode === 'play' && values.opponent >= 1,   // 相手がいるときだけ
    // 相手がいる説明では、自分と相手の真ん中あたりを映す(相手が下の説明の裏に隠れないように)
    chars: chars,
    camFocus: inDemo && demo.other ? demo.s.y - Math.max(-90, Math.min(90, (demo.s.y - demo.other.s.y) / 2)) : null,
    other: inDemo ? demo.other : (other && other.run.active ? { s: other.run.s, kind: other.kind } : null),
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
    if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); if (practiced) startGame(); else startMenu(); }
    return;
  }
  if (mode === 'tutorial') {
    if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); nextTutorial(); }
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

const panel = createPanel({
  defs: PARAM_DEFS,
  values,
  onClose: {
    opened() { paused = true; },
    closed(v) {
      values = sanitizeValues(v);
      audio.setVolume(values.soundVolume);
      saveJSON(KEY_PARAMS, values);
      newRun();
      newDemo();
      paused = false;
      last = performance.now();
    },
  },
  onParam(key, v) {                // 音量スライダーを動かしたら、その場で音を1つ鳴らして確かめられる
    if (key !== 'soundVolume') return;
    audio.unlock();
    audio.setVolume(v);
    audio.play({ name: 'jump', tilt: 0, lateness: 0 });
  },
  onTitle() { showTitle(); },
  onClearBest() {                 // 全ての設定のベストタイムと、影に使う入力ログを消す(調整値などは消さない)
    removeByPrefix('jc.best');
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

// ボタンのタップ判定(タイトル・説明画面・練習クリア後)
canvas.addEventListener('pointerdown', (e) => {
  audio.unlock(); // 最初の画面タップ以降、音が出せるようになる(ブラウザの決まり)
  if (paused) return;
  const pt = renderer.toLogical(e);
  const hitRaw = (b) => pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h;
  const hit = (b) => { const r = hitRaw(b); if (r) audio.play({ name: 'ui' }); return r; }; // ボタンを押したら、カチッ
  if (mode === 'title') {
    if (hit(BUTTONS.practice)) startMenu();
    else if (hit(BUTTONS.start)) startGame();
    else if (values.opponent <= 1 && hit(BUTTONS.stage)) {   // タイムアタックのステージを切り替える(障害物なし ⇄ 赤ブロックあり)
      values.stage = values.stage ? 0 : 1;
      panel.setValue('stage', values.stage);
      saveJSON(KEY_PARAMS, values);
    }
    else if (hit(BUTTONS.chara)) { mode = 'select'; }
    else if (hit(BUTTONS.opponent)) {            // 相手を順に切り替える(なし→影→ライバル弱→普通→強→なし)
      const next = (values.opponent + 1) % OPPONENTS.length;
      values.opponent = next;
      panel.setValue('opponent', next);          // 調整パネルの表示も合わせる
      saveJSON(KEY_PARAMS, values);
    }
  } else if (mode === 'select') {
    for (let row = 0; row < 2; row++) {
      const n = row === 0 ? CHARACTERS.length : CHARACTERS.length + 1;     // 相手の段には「？」もある
      for (let i = 0; i < n; i++) {
        if (!hit(cardRect(row, i))) continue;
        const key = row === 0 ? 'myChar' : 'rivalChar';
        values[key] = i; panel.setValue(key, i); saveJSON(KEY_PARAMS, values);
      }
    }
    if (hit(BUTTONS.selectDone)) { pickChars(); mode = 'title'; }
  } else if (mode === 'menu') {
    if (hit(BUTTONS.menuBasic)) startTutorial('basic');
    else if (hit(BUTTONS.menuTA)) startTutorial('timeattack');
    else if (hit(BUTTONS.menuBattle)) startTutorial('battle');
    else if (hit(BUTTONS.menuFree)) startPractice();
    else if (hit(BUTTONS.menuBack)) showTitle();
  } else if (mode === 'tutorial') {
    if (hit(BUTTONS.next)) nextTutorial();
    else if (hit(BUTTONS.skip)) { if (lesson === 'basic') startPractice(); else startMenu(); }
  } else if (mode === 'practice' && result && result.canRetry) {
    if (hit(BUTTONS.toStart)) startGame();
    else if (hit(BUTTONS.toMenu)) startMenu();
  }
});

newRun();
newDemo();
requestAnimationFrame(frame);
