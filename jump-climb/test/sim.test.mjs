// sim.js の検証。実行: node test/sim.test.mjs
// 確認すること: ジャンプの高さ / クリア時間の目安 / 先行入力 / 有効時間 / 斜めジャンプ / 壁 / 再生が完全に一致するか

import assert from 'node:assert/strict';
import { STEP, WORLD, PARAM_DEFS, OPPONENTS, defaultValues, sanitizeValues, gameplayKey, DISPLAY_KEYS } from '../src/config.js';
import { deriveParams, tiltFromDx, createState, step, runLog, elapsedSeconds, addInterference, INTERFERE, ITEM, isActive, sendItem, clashing, knock, CLASH, ORB, skillPower, skillActive, sendSkill, windNow, WIND, SHURIKEN } from '../src/sim.js';
import { OBSTACLES, buildObstacles, blockX } from '../src/stage.js';
import { createAssist, updateAssist, ASSIST, MSG_LAND } from '../src/assist.js';
import { createDemo, demoStep, TUTORIAL } from '../src/demo.js';
import { createShadow, stepShadow } from '../src/shadow.js';
import { createWatcher, collectEvents } from '../src/sfxevents.js';
import { getSkin, poseOf, tiltOf, gazeOf, CUSTOM, CHARACTERS, RANDOM_CHOICE, charName, resolveRival, drawPortrait } from '../src/characters.js';
import { createRival, stepRival, compareRun, createBot, botTap, LEVELS } from '../src/rival.js';

const TAP = { x: 180, y: 400 }; // キャラの真下(キャラの初期位置は x=180)

// 自動プレイヤー。lateSteps: 頂点から何ステップ遅れて押すか(0なら上昇中に先行入力)
function play(values, lateSteps) {
  const p = deriveParams(values);
  const s = createState();
  const taps = [];
  while (!s.cleared && s.step < 60 * 300) {
    let tap = null;
    if (s.phase === 'ready' || s.onGround) tap = { ...TAP };
    else if (lateSteps === 0) {
      if (!s.falling && s.vy > 0 && s.vy <= p.g * STEP * 2) tap = { ...TAP };
    } else if (s.falling && s.fallSteps + 1 === lateSteps) tap = { ...TAP };
    if (tap) taps.push({ s: s.step, ...tap });
    step(s, p, tap);
  }
  return { p, s, taps };
}

const near = (actual, expected, tol, label) => {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} (期待 ${expected}±${tol})`);
  console.log(`OK  ${label}: ${actual.toFixed(2)}`);
};

// 1回ジャンプして頂点まで進めた状態を返す。tapX: ジャンプのときのタップ位置
function jumpToApex(values, tapX) {
  const p = deriveParams(values);
  const s = createState();
  step(s, p, { x: tapX, y: 400 });
  let peak = 0;
  while (!s.falling) { step(s, p, null); if (s.y > peak) peak = s.y; }
  return { p, s, peak };
}

// 物理の基本テストは障害物なしで行う(障害物は下の専用テストで確認する)
const values = { ...defaultValues(), useObstacles: 0 };

// 1. 1回のジャンプの頂点が「ジャンプの高さ」(160px)になっている
{
  const p = deriveParams(values);
  const s = createState();
  step(s, p, TAP);
  while (!s.falling) step(s, p, null);
  near(s.y, values.jumpHeight, 1, '頂点の高さ(px)');
  near(s.step - s.startStep, values.apexTime / STEP, 1, '頂点までのステップ数');
  assert.equal(s.x, 180);
  console.log('OK  真下タップではxが動かない');
}

// 2. 理想的な連打(先行入力)なら約10秒、0.1秒遅れ続けると約13秒
{
  const perfect = play(values, 0);
  near(elapsedSeconds(perfect.s), 10, 0.6, '完璧に登るタイム(秒)');
  near(perfect.s.lastLateness, 0, 1e-9, '先行入力のタップ遅れ(秒)');
  const late = play(values, 6);
  near(elapsedSeconds(late.s), 13.3, 1.0, '0.1秒遅れ続けたタイム(秒)');
}

// 3. 再生しても完全に一致する(再現性の確認)
{
  const { p, s, taps } = play(values, 3);
  const replay = runLog(p, taps);
  assert.equal(replay.finishStep, s.finishStep);
  assert.equal(replay.y, s.y);
  assert.equal(replay.jumps, s.jumps);
  console.log(`OK  再生が一致: ${taps.length}タップ, ${elapsedSeconds(replay).toFixed(3)}秒`);
}

// 4. 落下中の有効時間: 0.1秒を過ぎたタップは無視される
{
  const v = { ...values, fallWindowSec: 0.1 };
  const p = deriveParams(v);
  const s = createState();
  step(s, p, TAP);
  while (!s.falling) step(s, p, null);
  for (let i = 0; i < 10; i++) step(s, p, null); // 0.17秒経過(窓は6ステップ)
  const jumps = s.jumps;
  step(s, p, TAP);
  assert.equal(s.jumps, jumps);
  console.log('OK  有効時間を過ぎたタップは無視');
}

// 5. 先行入力: 頂点の3ステップ前の押下が、猶予5以内なら頂点で有効
{
  const p = deriveParams(values);
  const s = createState();
  step(s, p, TAP);
  while (s.vy > p.g * STEP * 3) step(s, p, null);
  step(s, p, TAP);
  while (!s.falling) step(s, p, null);
  assert.equal(s.jumps, 2);
  console.log('OK  先行入力が頂点で実行された');
}

// 6. 斜めの強さ(tilt)の計算: 不感帯30・最大110
{
  const p = deriveParams(values);
  assert.equal(tiltFromDx(0, p, 180), 0);
  assert.equal(tiltFromDx(30, p, 180), 0);
  assert.equal(tiltFromDx(-30, p, 180), 0);
  assert.equal(tiltFromDx(70, p, 180), 0.5);
  assert.equal(tiltFromDx(-70, p, 180), -0.5);
  assert.equal(tiltFromDx(110, p, 180), 1);
  assert.equal(tiltFromDx(300, p, 180), 1);
  console.log('OK  斜めの強さ: 不感帯内=0 / 中間=0.5 / 最大=1(左右対称)');
}

// 7. 不感帯の中(ずれ20px)は真下と同じ大ジャンプ
{
  const { s, peak } = jumpToApex(values, 180 + 20);
  near(peak, values.jumpHeight, 1, '不感帯内のジャンプの高さ(px)');
  assert.equal(s.x, 180);
  assert.equal(s.lastTilt, 0);
  console.log('OK  不感帯内ではxが動かない');
}

// 8. 最大の斜め(右下110pxをタップ→左上へ): 高さ=初速×0.8 → 約0.64倍、タップと反対の左へ進む
{
  const { p, s, peak } = jumpToApex(values, 180 + 110);
  const v0s = p.v0 * (1 - values.sideJumpLoss);
  near(peak, (v0s * v0s) / (2 * p.g), 1, '最大の斜めの高さ(px)');
  near(180 - s.x, p.sideSpeed * (v0s / p.g), 6, '最大の斜めで頂点までに進む横の距離(px)');
  assert.equal(s.lastTilt, 1);
  assert.ok(s.vx < 0 && s.x < 180);
  console.log('OK  右下をタップ: 低く、左上へ進む');
  const left = jumpToApex(values, 180 - 110);
  near(left.s.x - 180, 180 - s.x, 1e-6, '左右対称(横の距離)');
  assert.ok(left.s.vx > 0 && left.s.x > 180);
  console.log('OK  左下をタップ: 右上へ進む');
}

// 9. 壁: 画面の外へ出ない。ぶつかると横速度が止まる(左下をタップし続けて右へ進む)
{
  const p = deriveParams(values);
  const s = createState();
  step(s, p, { x: 0, y: 400 }); // 左下を最大にタップ→右上へ。これを連続で出す
  for (let i = 0; i < 60 * 30 && !s.cleared; i++) {
    let tap = null;
    if (s.onGround || (s.falling && s.fallSteps === 1)) tap = { x: Math.max(0, s.x - 150), y: 400 };
    step(s, p, tap);
    assert.ok(s.x <= p.xMax + 1e-9 && s.x >= p.xMin - 1e-9, `壁を越えた: ${s.x}`);
  }
  near(s.x, p.xMax, 1e-6, '右の壁(境界線)で止まったx');
  console.log('OK  壁を越えない');
}

// 10. 着地したら横速度は0になる
{
  const p = deriveParams(values);
  const s = createState();
  step(s, p, { x: 180 + 110, y: 400 });
  while (!s.onGround || s.step < 3) step(s, p, null);
  assert.equal(s.vx, 0);
  console.log('OK  着地で横速度が0に戻る');
}

// 11. 斜めを混ぜても、再生が完全に一致する(x座標も一致)
{
  const p = deriveParams(values);
  const s = createState();
  const taps = [];
  const offsets = [0, 50, -90, 20, 120, -60, 0, 80];
  let k = 0;
  while (!s.cleared && s.step < 60 * 300) {
    let tap = null;
    if (s.phase === 'ready' || s.onGround || (s.falling && s.fallSteps === 2)) {
      const x = Math.min(360, Math.max(0, Math.round((s.x + offsets[k++ % offsets.length]) * 10) / 10));
      tap = { x, y: 400 };
      taps.push({ s: s.step, ...tap });
    }
    step(s, p, tap);
  }
  const replay = runLog(p, taps);
  assert.equal(replay.x, s.x);
  assert.equal(replay.y, s.y);
  assert.equal(replay.finishStep, s.finishStep);
  assert.equal(replay.jumps, s.jumps);
  console.log(`OK  斜めを含む再生が一致: ${taps.length}タップ, 最終x=${s.x.toFixed(2)}`);
}

// 12. 設定値の範囲チェック: 古い保存データ(新しい項目なし)でも初期値で補われる
{
  const old = { jumpHeight: 200, apexTime: 0.4 }; // 斜めジャンプ追加前の保存データを想定
  const v = sanitizeValues(old);
  assert.equal(v.jumpHeight, 200);
  assert.equal(v.deadZone, 30);
  assert.equal(v.showZones, 1);
  const crazy = sanitizeValues({ deadZone: 9999, fallGravityMult: -5 });
  assert.equal(crazy.deadZone, 80);
  assert.equal(crazy.fallGravityMult, 0.6);
  // 最大斜め位置は、不感帯より必ず広くなる
  const pp = deriveParams({ ...values, deadZone: 80, maxZone: 60 });
  assert.ok(pp.maxZone >= pp.deadZone + 10);
  console.log('OK  古い保存データ・範囲外の値でも安全');
}

// 13. 「落下の重さ」を0.6にしても動く(ふわっと落下)
{
  const slow = play({ ...values, fallGravityMult: 0.6 }, 3);
  assert.ok(slow.s.cleared);
  console.log(`OK  落下の重さ0.6でもクリア可能: ${elapsedSeconds(slow.s).toFixed(2)}秒`);
}

// 14. 境界線: 線より外側のタップは、キャラの位置に関係なく常に最大の斜め。壁際からも離れられる
{
  const p = deriveParams(values);
  assert.equal(p.lineL, 30);
  assert.equal(p.lineR, 330);
  assert.equal(p.xMin, 30 + WORLD.playerSize / 2); // キャラの端が線に触れる位置まで
  assert.equal(p.xMax, 330 - WORLD.playerSize / 2);
  // 右の境界線(x=330)の外側(x=335)をタップ → 最大(キャラがx=250でも。線の内側ならdx=85で約0.69)
  assert.equal(tiltFromDx(335 - 250, p, 250), 1);
  assert.ok(tiltFromDx(325 - 250, p, 250) < 1); // 線の内側は、強さが連続的に変わる
  // 左も同様
  assert.equal(tiltFromDx(25 - 110, p, 110), -1);
  assert.ok(tiltFromDx(35 - 110, p, 110) > -1);
  // 実際に、右の壁際から、線の外側(x=340)をタップして、左へ離れられる
  const s = createState();
  s.x = p.xMax; s.prevX = s.x;
  step(s, p, { x: 340, y: 400 });
  while (!s.falling) step(s, p, null);
  assert.ok(s.x < p.xMax - 30, `壁から離れられない: ${s.x}`);
  assert.equal(s.lastTilt, 1);
  // 左の壁際も同様
  const u = createState();
  u.x = p.xMin; u.prevX = u.x;
  step(u, p, { x: 20, y: 400 });
  while (!u.falling) step(u, p, null);
  assert.ok(u.x > p.xMin + 30, `壁から離れられない: ${u.x}`);
  console.log(`OK  境界線の外側をタップすれば、壁際からも離れられる(右壁→x=${s.x.toFixed(0)}, 左壁→x=${u.x.toFixed(0)})`);
}

// 15. 境界線の位置は変えられる。0なら画面の端ぴったり
{
  const p0 = deriveParams({ ...values, wallInset: 0 });
  assert.equal(p0.lineL, 0);
  assert.equal(p0.lineR, 360);
  assert.equal(p0.xMin, WORLD.playerSize / 2);
  assert.ok(tiltFromDx(335 - 250, p0, 250) < 1); // 画面の中には「外側」がないので、通常の判定
  const p50 = deriveParams({ ...values, wallInset: 50 });
  assert.equal(p50.lineR, 310);
  assert.equal(tiltFromDx(315 - 250, p50, 250), 1); // 線(x=310)の外側は最大
  assert.ok(tiltFromDx(305 - 250, p50, 250) < 1);  // 線の内側は連続的
  console.log('OK  境界線の位置を変えられる');
}

// 16. 障害物(下から): 上昇中にブロックの下の面へ頭をぶつけて、上昇が止まり、落ち始める
{
  const p = deriveParams(values);
  p.obstacles = [{ x: 100, y: 100, w: 160, h: 24 }]; // キャラ(x=180)の真上に張り出したブロック
  const s = createState();
  step(s, p, TAP);
  while (!s.falling) step(s, p, null);
  assert.equal(s.y, 100 - WORLD.playerSize); // 頭がブロックの下の面に当たった高さ
  assert.equal(s.vy, 0);
  while (!s.onGround) step(s, p, null);
  assert.equal(s.y, 0);
  console.log('OK  障害物(下から): 頭をぶつけて落ち始める');
}

// 17. 障害物(落下中): 通り抜けて、地面まで落ちる(上には乗れない)
{
  const p = deriveParams(values);
  p.obstacles = [{ x: 150, y: 100, w: 60, h: 24 }];
  const s = createState();
  s.phase = 'running'; s.onGround = false; s.falling = true;
  s.y = 300; s.prevY = 300; s.vy = -1;
  for (let i = 0; i < 600 && !s.onGround; i++) step(s, p, null);
  assert.ok(s.onGround);
  assert.equal(s.y, 0);
  console.log('OK  障害物(落下中): 通り抜ける');
}

// 18. 障害物(横から): 上昇中に横から当たると、ブロックの手前で止まる
{
  const p = deriveParams(values);
  p.obstacles = [{ x: 200, y: 20, w: 100, h: 100 }];
  const s = createState();
  step(s, p, { x: 60, y: 400 }); // キャラ(x=180)の左下をタップ → 右上へ
  while (!s.falling) step(s, p, null);
  assert.equal(s.x, 200 - WORLD.playerSize / 2); // ブロックの左の面に、キャラの右端が触れる位置
  assert.equal(s.vx, 0);
  console.log('OK  障害物(横から): 手前で止まる');
}

// 19. ステージの配置が正しい(隙間がある・高さが順番・OFFなら無し)
{
  const p = deriveParams({ ...values, useObstacles: 1 });
  assert.ok(p.obstacles.length >= 8);
  for (const o of p.obstacles) {
    assert.ok(o.x >= p.lineL - 1e-9 && o.x + o.w <= p.lineR + 1e-9, `境界線の外にはみ出し: ${JSON.stringify(o)}`);
    assert.ok(p.lineR - p.lineL - o.w >= WORLD.playerSize + 16, `通れる隙間がない: ${JSON.stringify(o)}`);
  }
  const ys = OBSTACLES.map((o) => o.y).sort((a, b) => a - b);
  for (let i = 1; i < ys.length; i++) assert.ok(ys[i] > ys[i - 1] + 150, '間隔が狭い');
  for (let i = 1; i < p.obstacles.length; i++) assert.ok(p.obstacles[i].y >= p.obstacles[i - 1].y, 'sim に渡すブロックは低い順');
  assert.equal(deriveParams({ ...values, useObstacles: 0 }).obstacles.length, 0);
  // 境界線の位置を変えても、ブロックは境界線に合わせて動く
  const wide = buildObstacles(10, 350);
  const fixed = wide.filter((o) => o.kind === 'fixed');
  assert.equal(fixed[0].x, 10);
  assert.equal(fixed[1].x + fixed[1].w, 350);
  for (const m of wide.filter((o) => o.kind === 'move')) assert.ok(m.minX === 10 && m.maxX + m.w === 350);
  console.log(`OK  ステージの配置: ${p.obstacles.length}個、隙間・順番とも問題なし`);
}

// 20. 解けるか: 簡単なボットが、障害物をよけてゴールまで登れる(ログの再生も一致する)
{
  const p = deriveParams({ ...values, useObstacles: 1 });
  const half = WORLD.playerSize / 2;
  const s = createState();
  const taps = [];
  while (!s.cleared && s.step < 60 * 180) {
    let tap = null;
    const canTap = s.phase === 'ready' || s.onGround || (s.falling && s.fallSteps === 1);
    if (canTap) {
      // 頭より上にある一番近いブロックを探し、空いている側へ寄る
      const o = p.obstacles.find((q) => q.y + q.h > s.y);
      let x = s.x; // 既定: 真下をタップ(真上へ跳ぶ)
      if (o) {
        const fromLeft = o.x <= p.lineL + 1e-9; // 左の壁から張り出している=右側が空き
        if (fromLeft && s.x < o.x + o.w + half + 4) x = 0;   // 右へ(境界線の外側をタップ)
        if (!fromLeft && s.x > o.x - half - 4) x = 360;      // 左へ
      }
      tap = { x, y: 400 };
      taps.push({ s: s.step, ...tap });
    }
    step(s, p, tap);
  }
  assert.ok(s.cleared, `ボットがクリアできない(高さ ${s.y.toFixed(0)})`);
  const replay = runLog(p, taps);
  assert.equal(replay.finishStep, s.finishStep);
  assert.equal(replay.x, s.x);
  console.log(`OK  ボットがゴールまで登れる: ${elapsedSeconds(s).toFixed(1)}秒, ${s.jumps}回のジャンプ(障害物なしの完璧は約10秒)`);
}

// 21. ジャンプの瞬間の情報(演出用): タップの位置と、斜めの強さが残る。先行入力でも、そのタップの位置になる
{
  const p = deriveParams(values);
  const s = createState();
  step(s, p, { x: 140, y: 420 }); // キャラ(x=180)の左下をタップ
  assert.equal(s.jumpEvent.n, 1);
  assert.equal(s.jumpEvent.tapX, 140);
  assert.equal(s.jumpEvent.tapY, 420);
  assert.equal(s.jumpEvent.x, 180);
  assert.ok(s.jumpEvent.tilt < 0);
  // 上昇中のタップ(先行入力)は、頂点で実行されるが、タップした位置が使われる
  while (s.vy > p.g * STEP * 3) step(s, p, null);
  step(s, p, { x: 300, y: 555 });
  while (!s.falling) step(s, p, null);
  assert.equal(s.jumpEvent.n, 2);
  assert.equal(s.jumpEvent.tapX, 300);
  assert.equal(s.jumpEvent.tapY, 555);
  console.log('OK  ジャンプの情報(演出用)が、先行入力でも正しく残る');
}

// 22. 「下だけタップ有効」: 足元より上のタップは無視(スタートにもならない)。OFFならどこでも有効
{
  const p = deriveParams(values);
  const lineY = WORLD.height * WORLD.playerScreenYRatio;
  const s = createState();
  step(s, p, { x: 180, y: lineY - 50 }); // キャラより上
  assert.equal(s.phase, 'ready');
  assert.equal(s.jumps, 0);
  assert.equal(s.rejects, 1);
  assert.deepEqual(s.rejectEvent, { n: 1, x: 180, y: lineY - 50 });
  step(s, p, { x: 180, y: lineY + 50 }); // 下
  assert.equal(s.jumps, 1);
  // 上昇中の「上すぎるタップ」は、先行入力にも貯めない
  step(s, p, { x: 180, y: lineY - 10 });
  assert.equal(s.pending, null);
  assert.equal(s.rejects, 2);
  // OFFなら、上でも跳ぶ
  const off = deriveParams({ ...values, onlyBelowTap: 0 });
  const s2 = createState();
  step(s2, off, { x: 180, y: lineY - 50 });
  assert.equal(s2.jumps, 1);
  assert.equal(s2.rejects, 0);
  // 再生しても結果が同じ(無視したタップもログに入る)
  const taps = [{ s: 1, x: 180, y: lineY - 50 }, { s: 2, x: 180, y: lineY + 50 }];
  const r = runLog(p, taps, 300);
  assert.equal(r.jumps, 1);
  assert.equal(r.rejects, 1);
  console.log('OK  下だけタップ有効: 上のタップは無視され、先行入力にもならない。OFFなら跳ぶ');
}

// 23. デモ台本: どの種類も、最後まで進んで done になる(無限に続かない)。見せたい動きが実際に起きる
{
  const run = (kind, onStep) => {
    const d = createDemo(values, kind);
    let n = 0;
    while (!d.done && n < 60 * 60) { demoStep(d); onStep && onStep(d); n++; }
    assert.ok(d.done, `${kind}: デモが終わらない`);
    return d;
  };
  const tap = run('tap');
  assert.equal(tap.s.jumps, 1);
  assert.ok(tap.s.onGround);
  const chain = (() => { let ring = false; const d = run('chain', (x) => { if (x.assist.ring) ring = true; }); d.ring = ring; return d; })();
  assert.ok(chain.s.jumps >= 7 && chain.ring, '連打のデモで、輪が出る');
  let sawLeft = false; let sawRight = false;
  const side = run('side', (d) => { if (d.s.vx > 0) sawRight = true; if (d.s.vx < 0) sawLeft = true; });
  assert.ok(sawLeft && sawRight, '斜めのデモで、左右両方に跳ぶ');
  let wallHint = null; let hitWall = false;
  const wall = run('wall', (d) => { if (d.s.x >= d.p.xMax - 0.5) hitWall = true; if (d.assist.wall) wallHint = d.assist.wall; });
  assert.ok(hitWall, '壁のデモで、右の壁まで行く');
  assert.equal(wallHint, 'R', '壁のデモで、壁の案内が出る');
  assert.ok(wall.s.x < wall.p.xMax - 5, '壁のデモの最後は、壁から離れている');
  const goal = run('goal');
  assert.ok(goal.s.cleared, 'ゴールのデモは、ゴールまで行く');
  assert.equal(TUTORIAL.length, 5);
  for (const t of TUTORIAL) assert.ok(['tap', 'chain', 'side', 'wall', 'goal'].includes(t.kind));
  console.log('OK  デモ台本: 5種とも最後まで進み、輪・壁の案内が出る');
}

// 24. 補助表示の判定(練習モード): 着地2回で案内 / 空中ジャンプで解除 / 壁ぎわ1秒で案内 / 輪は落ちはじめだけ
{
  const p = deriveParams({ ...values, useObstacles: 0 });
  const lineY = WORLD.height * WORLD.playerScreenYRatio;
  const below = (x) => ({ x, y: lineY + 60 });
  // 地面から1回だけ跳んで、空中ジャンプせずに着地する×2
  const s = createState();
  const a = createAssist({ ring: true, land: true, wall: true });
  const tick = (tap) => { step(s, p, tap); updateAssist(a, s, p); };
  tick(below(180));
  let ringSeen = false;
  for (let i = 0; i < 300 && !(s.onGround && a.misses >= 1); i++) { tick(null); if (a.ring) ringSeen = true; }
  assert.ok(ringSeen, '落ちはじめに輪が出る');
  assert.equal(a.misses, 1);
  assert.equal(a.msg, null, '1回目の着地では、まだ案内しない');
  tick(below(180));
  for (let i = 0; i < 300 && !(s.onGround && a.misses >= 2); i++) tick(null);
  assert.equal(a.misses, 2);
  assert.equal(a.msg, MSG_LAND, '2回続けたら案内する');
  // 空中ジャンプできたら、数えなおし
  tick(below(180));
  while (!s.falling) tick(null);
  tick(below(180));
  assert.equal(a.misses, 0, '空中ジャンプで解除');
  assert.equal(a.msg, null);
  // 輪は、最初の ringJumps 回のあとは出ない
  const s2 = createState();
  const a2 = createAssist({ ring: true });
  s2.jumps = ASSIST.ringJumps; s2.falling = true; s2.onGround = false; s2.fallSteps = 2;
  updateAssist(a2, s2, p);
  assert.equal(a2.ring, false);
  // 壁ぎわ: wallSteps 未満では出ず、以上で出る。壁から離れたら消える
  const s3 = createState();
  const a3 = createAssist({ wall: true });
  s3.phase = 'running'; s3.x = p.xMax;
  for (let i = 0; i < ASSIST.wallSteps - 1; i++) updateAssist(a3, s3, p);
  assert.equal(a3.wall, null);
  updateAssist(a3, s3, p);
  assert.equal(a3.wall, 'R');
  s3.x = 180;
  updateAssist(a3, s3, p);
  assert.equal(a3.wall, null);
  assert.equal(a3.stuck, 0);
  // 補助をオフにしたら、何も出ない(本番)
  const a4 = createAssist({});
  s3.x = p.xMax; s3.falling = true; s3.onGround = false; s3.fallSteps = 1;
  for (let i = 0; i < 200; i++) updateAssist(a4, s3, p);
  assert.ok(!a4.ring && !a4.wall && a4.msg === null);
  console.log('OK  補助表示の判定: 着地2回/壁1秒/輪、解除、オフ');
}

// 25. 影: ベストの入力ログを流し直すと、ベストと同じ動き。本体と同じ歩調で走る(開始が遅くても、無視されたタップがあっても)
{
  const p = deriveParams({ ...values, useObstacles: 0 });
  const lineY = WORLD.height * WORLD.playerScreenYRatio;
  // ボットがプレイしてログを作る。ready のうちに「上すぎて無視されるタップ」を1つ混ぜ、スタートも少し遅らせる
  const play = (startDelay) => {
    const s = createState();
    const taps = [];
    while (!s.cleared && s.step < 60 * 120) {
      let tap = null;
      if (s.step === 3) tap = { x: 180, y: lineY - 40 };                      // 無視されるタップ
      else if (s.phase === 'ready') { if (s.step === startDelay) tap = { x: 180, y: 400 }; }
      else if (s.onGround || (s.falling && s.fallSteps === 2)) tap = { x: 180, y: 400 };
      if (tap) taps.push({ s: s.step, ...tap });
      step(s, p, tap);
    }
    return { s, taps };
  };
  const best = play(10);
  assert.ok(best.s.cleared);
  const steps = best.s.finishStep - best.s.startStep;
  const rec = { taps: best.taps };
  const sh = createShadow(p, rec);
  assert.ok(sh, '影が作れる');
  assert.equal(sh.steps, steps, '影のステップ数 = ベストのステップ数');
  // 本体を別のタイミング(スタートが40ステップ遅い)で始めても、影は同じ歩調で、同じ高さを通る
  const main = createState();
  const mainTaps = best.taps.filter((t) => t.s >= best.s.startStep - 1).map((t) => ({ ...t, s: t.s - (best.s.startStep - 1) + 40 }));
  let k = 0; let compared = 0;
  while (!main.cleared && main.step < 60 * 120) {
    let tap = null;
    if (k < mainTaps.length && mainTaps[k].s === main.step) tap = mainTaps[k++];
    step(main, p, tap);
    stepShadow(sh, p, main.phase === 'running');
    if (main.phase === 'running' || main.cleared) {
      assert.equal(sh.s.y, main.y, `ステップ${main.step}で、影と本体の高さが違う`);
      assert.equal(sh.s.x, main.x);
      compared++;
    }
  }
  assert.ok(main.cleared && sh.s.cleared, '同じステップでゴールする');
  assert.equal(compared, steps + 1); // スタートのステップ自身も含む
  // 壊れたログ・ゴールしないログは使わない
  assert.equal(createShadow(p, null), null);
  assert.equal(createShadow(p, { taps: [] }), null);
  assert.equal(createShadow(p, { taps: [{ s: 0, x: 180, y: 400 }] }), null);
  // ベスト・影の保存先を分ける目印: 見た目だけの項目を変えても同じ。ゲームに関係する項目を変えたら別
  const k0 = gameplayKey(values);
  for (const key of DISPLAY_KEYS) assert.equal(gameplayKey({ ...values, [key]: values[key] ? 0 : 1 }), k0, key);
  assert.notEqual(gameplayKey({ ...values, jumpHeight: values.jumpHeight + 10 }), k0);
  assert.notEqual(gameplayKey({ ...values, onlyBelowTap: values.onlyBelowTap ? 0 : 1 }), k0);
  console.log(`OK  影: ${steps}ステップのログを流し直すと同じ動き。本体と同じ歩調。壊れたログは使わない`);
}

// 26. 効果音の出来事: ジャンプ・着地・頭ぶつけ・無視されたタップ・ゴールが、状態の変化から正しく拾える
{
  const count = (evs, name) => evs.filter((e) => e.name === name).length;
  const lineY = WORLD.height * WORLD.playerScreenYRatio;
  const all = [];
  const run = (s, p, taps, steps) => {
    const w = createWatcher();
    collectEvents(w, s);                     // 最初の呼び出しは基準を取るだけ(音は鳴らさない)
    for (let i = 0; i < steps; i++) { step(s, p, taps(s)); all.push(...collectEvents(w, s)); }
  };
  // ジャンプ→着地、無視されたタップ
  const p1 = deriveParams({ ...values, useObstacles: 0 });
  const s1 = createState();
  run(s1, p1, (s) => (s.step === 2 ? { x: 180, y: lineY - 50 } : s.step === 5 ? { x: 180, y: lineY + 60 } : null), 200);
  assert.equal(count(all, 'reject'), 1);
  assert.equal(count(all, 'jump'), 1);
  assert.equal(count(all, 'land'), 1);
  assert.equal(count(all, 'bump'), 0);
  const jump = all.find((e) => e.name === 'jump');
  assert.equal(jump.tilt, 0);
  // 頭ぶつけ: 真上にブロックがある
  const p2 = deriveParams({ ...values, useObstacles: 0 });
  p2.obstacles = [{ x: 100, y: 100, w: 160, h: 20 }];
  const s2 = createState();
  all.length = 0;
  run(s2, p2, (s) => (s.step === 1 ? { x: 180, y: lineY + 60 } : null), 120);
  assert.equal(s2.bumps, 1);
  assert.equal(count(all, 'bump'), 1);
  // ゴール: ちょうど1回
  all.length = 0;
  const p3 = deriveParams({ ...values, useObstacles: 0, stageHeight: 400 });
  const s3 = createState();
  run(s3, p3, (s) => (s.phase === 'ready' || s.onGround || (s.falling && s.fallSteps === 2) ? { x: 180, y: lineY + 60 } : null), 600);
  assert.ok(s3.cleared);
  assert.equal(count(all, 'clear'), 1);
  assert.equal(count(all, 'jump'), s3.jumps);
  // 別の run に切り替わったら、音は鳴らさず基準を取り直す
  const w = createWatcher();
  collectEvents(w, s3);
  assert.deepEqual(collectEvents(w, createState()), []);
  console.log('OK  効果音の出来事: ジャンプ/着地/頭ぶつけ/無視/ゴールを正しく拾う');
}

// 27. ライバル: どの強さも必ずゴールできる。強いほど速い。同じ seed なら同じ動き。本体と同じ歩調で走りはじめる。勝ち負けの判定
{
  const p = deriveParams(values);
  const SEEDS = 12;
  const meanTime = (lvl) => {
    let sum = 0;
    for (let i = 1; i <= SEEDS; i++) {
      const r = createRival(lvl, i * 7919);
      let n = 0;
      while (!r.s.cleared && n < 60 * 180) { stepRival(r, p, true); n++; }
      assert.ok(r.s.cleared, `ライバル(強さ${lvl}, seed${i})が180秒でゴールできない`);
      sum += (r.s.finishStep - r.s.startStep) * STEP;
    }
    return sum / SEEDS;
  };
  const [weak, normal, mid, strong] = [0, 1, 2, 3].map(meanTime);
  assert.ok(weak > normal && normal > mid && mid > strong, `強さの順になっていない: ${weak.toFixed(1)} / ${normal.toFixed(1)} / ${mid.toFixed(1)} / ${strong.toFixed(1)}`);
  assert.ok(strong > 9.5 && weak < 60, '強い=人間の完璧に近い、弱い=極端に遅くない');
  // 同じ seed なら、同じ結果(違う seed なら、ふつう違う)
  const finish = (seed) => { const r = createRival(1, seed); let n = 0; while (!r.s.cleared && n < 60 * 180) { stepRival(r, p, true); n++; } return r.s.finishStep; };
  assert.equal(finish(123), finish(123));
  assert.notEqual(finish(123), finish(456));
  // 本体が走りはじめるまで、ライバルは動かない
  const r = createRival(3, 1);
  for (let i = 0; i < 50; i++) stepRival(r, p, false);
  assert.equal(r.s.step, 0);
  assert.equal(r.active, false);
  stepRival(r, p, true);
  assert.equal(r.active, true);
  assert.equal(r.s.step, 1);
  // 勝ち負け: 相手がゴールしていなければ勝ち。ゴール済みなら、速い方
  const done = createState();
  done.cleared = true; done.startStep = 10; done.finishStep = 10 + 60 * 15; // 15秒
  assert.deepEqual(compareRun(14, done), { won: true, diff: -1 });
  const lose = compareRun(16.5, done);
  assert.equal(lose.won, false);
  assert.ok(Math.abs(lose.diff - 1.5) < 1e-9);
  assert.equal(compareRun(20, createState()).won, true);
  assert.equal(LEVELS.length, 4);
  // 相手の選択肢と調整項目の対応
  const op = PARAM_DEFS.find((d) => d.key === 'opponent');
  assert.equal(op.max - op.min + 1, OPPONENTS.length);
  assert.equal(op.def, 1);
  console.log(`OK  ライバル: 平均 弱い${weak.toFixed(1)}秒 / 普通${normal.toFixed(1)}秒 / やや強い${mid.toFixed(1)}秒 / 強い${strong.toFixed(1)}秒。同じseedで再現。勝ち負け判定`);
}

// 28. 動くブロック: 位置はステップ数だけで決まり、境界線の内側を往復する。下から頭をぶつけるだけ(横は当たらない)
{
  const p = deriveParams({ ...values, useObstacles: 1 });
  const m = p.obstacles.find((o) => o.kind === 'move');
  assert.ok(m, '動くブロックがある');
  let lo = Infinity; let hi = -Infinity;
  for (let i = 0; i < m.period * 2; i++) {
    const x = blockX(m, i);
    lo = Math.min(lo, x); hi = Math.max(hi, x);
    assert.equal(x, blockX(m, i + m.period), '1往復ごとに同じ位置'); // 周期
  }
  assert.ok(Math.abs(lo - m.minX) < 1e-6 && Math.abs(hi - m.maxX) < 1e-6, '端から端まで動く');
  // 真下から跳ぶ: ブロックが真上にいる瞬間に頭をぶつける
  const lineY = WORLD.height * WORLD.playerScreenYRatio;
  const pp = deriveParams({ ...values, useObstacles: 0 });
  pp.obstacles = [{ kind: 'move', x: 0, y: 100, w: 90, h: 24, minX: 100, maxX: 100, period: 60, phase: 0 }]; // 動かない(minX=maxX)
  const s = createState();
  for (let i = 0; i < 90; i++) step(s, pp, i === 1 ? { x: 145, y: lineY + 60 } : null); // x=145 → 100〜190 の下
  assert.equal(s.bumps, 1);
  assert.ok(s.y <= 100 - WORLD.playerSize + 1e-9 || s.onGround);
  // 横からは当たらない(ブロックと同じ高さを、横に通り抜ける)
  const s2 = createState();
  s2.x = 60; s2.y = 100; s2.prevX = 60; s2.prevY = 100; s2.onGround = false; s2.vy = 50; s2.vx = 200; s2.phase = 'running';
  for (let i = 0; i < 20; i++) step(s2, pp, null);
  assert.ok(s2.x > 100, '横には通り抜ける');
  assert.equal(s2.bumps, 0);
  console.log('OK  動くブロック: 周期・範囲・頭ぶつけのみ');
}

// 29. 妨害ブロック: 出た瞬間から消えるまで当たる。同じ入力なら同じ結果
{
  const p = deriveParams({ ...values, useObstacles: 0 });
  const lineY = WORLD.height * WORLD.playerScreenYRatio;
  const jump = { x: 180, y: lineY + 60 };
  // (1) ブロックが出てすぐに跳んでも、頭をぶつける(予告はなく、出た瞬間から当たる)
  const early = createState();
  addInterference(early, p);
  assert.equal(early.interfered, 1);
  const e = early.extras[0];
  assert.equal(e.solidAt - early.step, INTERFERE.warnSteps);
  assert.ok(e.y > early.y + WORLD.playerSize, '頭より上に出る');
  assert.ok(e.x >= p.lineL && e.x + e.w <= p.lineR, '境界線の内側');
  step(early, p, jump);
  for (let i = 0; i < 200; i++) step(early, p, null);
  assert.equal(early.bumps, 1, '出てすぐ跳んでも、頭をぶつける');
  // (2) 出てから(予告が終わってから)跳ぶ → 頭をぶつける
  const late = createState();
  addInterference(late, p);
  for (let i = 0; i < INTERFERE.warnSteps + 2; i++) step(late, p, null);
  step(late, p, jump);
  for (let i = 0; i < 120; i++) step(late, p, null);
  assert.equal(late.bumps, 1, '出てから跳ぶと、頭をぶつける');
  assert.ok(late.maxY < p.v0 * p.v0 / (2 * p.g), '頭をぶつけた分、普通の高さまで届かない');
  // (3) 消える: 予告 + 持続のあとは、extras からなくなり、ぶつからない
  const gone = createState();
  addInterference(gone, p);
  for (let i = 0; i < INTERFERE.warnSteps + INTERFERE.lifeSteps + 2; i++) step(gone, p, null);
  assert.equal(gone.extras.length, 0);
  step(gone, p, jump);
  for (let i = 0; i < 120; i++) step(gone, p, null);
  assert.equal(gone.bumps, 0);
  // (4) 同じ入力なら、同じ結果
  const run = () => { const s = createState(); for (let i = 0; i < 300; i++) { if (i === 10) addInterference(s, p); step(s, p, i === 50 ? jump : null); } return s; };
  const a = run(); const b = run();
  assert.equal(a.y, b.y); assert.equal(a.bumps, b.bumps); assert.equal(a.interfered, b.interfered);
  console.log('OK  妨害ブロック: 出た瞬間から頭ぶつけ・消える・決定的');
}

// 30. ライバルは、動くブロックのあるステージでも、妨害を受け続けても、ゴールできる。妨害は、満タンのあとに1回だけ出す
{
  const p = deriveParams({ ...defaultValues(), useObstacles: 1 });     // 障害物あり(動くブロックを含む)
  assert.ok(p.obstacles.some((o) => o.kind === 'move'));
  for (let lvl = 0; lvl < LEVELS.length; lvl++) {
    for (let i = 1; i <= 5; i++) {
      const r = createRival(lvl, i * 104729);
      let n = 0;
      while (!r.s.cleared && n < 60 * 150) {
        if (n > 0 && n % 200 === 0) addInterference(r.s, p);   // 3秒ちょっとごとに妨害を受ける
        stepRival(r, p, true);
        n++;
      }
      assert.ok(r.s.cleared, `強さ${lvl} seed${i}: 妨害を受けながら150秒でゴールできない`);
      assert.ok(r.s.interfered >= 1);
    }
  }
  console.log('OK  ライバル: 動くブロックあり・妨害を受け続けても全強さでゴール');
}


// 33: キャラの見た目(スキン)と、キャラの選択
{
  assert.equal(CHARACTERS.length, 4); assert.deepEqual(CHARACTERS.map((c) => c.name), ['旅人', '忍者', 'お姫様', 'ロボット']);
  assert.equal(RANDOM_CHOICE, 4); assert.equal(charName(4), '？(ランダム)'); assert.equal(charName(2), 'お姫様');
  assert.equal(CUSTOM.player, null); assert.equal(CUSTOM.rival, null);
  for (let i = 0; i < CHARACTERS.length; i++) {
    const sk = getSkin('player', i);
    assert.equal(typeof sk.draw, 'function');
    // 描画が最後まで動く(キャンバスの代わりに、何を呼ばれても受け流す物を渡す)
    const ctx = new Proxy(function () {}, { get: (_, k) => (k === 'canvas' ? {} : ctx), set: () => true, apply: () => ctx });
    for (const pose of ['stand', 'rise', 'fall', 'land']) sk.draw(ctx, { x: 0, y: 0, pose, tilt: 0.1, outline: i === 1, gaze: { x: 1, y: -1 } });
    drawPortrait(ctx, i, 30, 90, 1.5);
    assert.ok(['wind', 'shuriken'].includes(CHARACTERS[i].skill));
  }
  // 相手が「？」のときは、自分以外から選ぶ。そうでなければ、選んだとおり
  for (let mine = 0; mine < 4; mine++) {
    for (const r of [0, 0.3, 0.6, 0.999]) assert.notEqual(resolveRival(RANDOM_CHOICE, mine, () => r), mine, '自分と同じにならない');
    assert.equal(resolveRival(mine, (mine + 1) % 4, () => 0.5), mine);
  }
  const g = { onGround: true, vy: 0, vx: 0 };
  assert.equal(poseOf(g, 0), 'stand');
  assert.equal(poseOf({ onGround: false, vy: 300, vx: 0 }, 0), 'rise');
  assert.equal(poseOf({ onGround: false, vy: -300, vx: 0 }, 0), 'fall');
  const m = { onGround: false, vy: -100, vx: 0 }; poseOf(m, 0);
  m.onGround = true; assert.equal(poseOf(m, 10), 'land'); assert.equal(poseOf(m, 1000), 'stand');
  const p = deriveParams(defaultValues());
  assert.equal(tiltOf({ onGround: true, vx: 999 }, p), 0);
  assert.ok(Math.abs(tiltOf({ onGround: false, vx: 9999 }, p)) <= 0.55 + 1e-9);
  assert.ok(Math.abs(tiltOf({ onGround: false, vx: p.sideSpeed }, p)) > 0.4, '斜めのときは大きく傾く');
  assert.deepEqual(gazeOf({ onGround: true, vx: 100, vy: 0 }, p), { x: 0, y: 0 }, '地面では正面');
  assert.equal(gazeOf({ onGround: false, vx: 0, vy: 300 }, p).y, -1, '上へ跳ぶときは上を見る');
  assert.ok(gazeOf({ onGround: false, vx: p.sideSpeed, vy: 300 }, p).x === 1 && gazeOf({ onGround: false, vx: -p.sideSpeed, vy: 300 }, p).x === -1, '斜めのときは、その向きを見る');
  for (const key of ['myChar', 'rivalChar']) {
    assert.ok(PARAM_DEFS.find((d) => d.key === key), key + ' が調整項目にある');
    assert.ok(DISPLAY_KEYS.includes(key));
    assert.equal(gameplayKey({ ...defaultValues(), [key]: 0 }), gameplayKey({ ...defaultValues(), [key]: 3 }), 'キャラはベストの鍵に影響しない');
  }
  assert.equal(defaultValues().myChar, 0); assert.equal(defaultValues().rivalChar, 1);
  console.log('OK  キャラ: 4人の見た目が描ける・相手「？」は自分以外・姿の切り替え・傾き・視線・ベストに影響しない');
}

// 34: 「高く跳べる」中は、1回の跳びの横移動が普段と同じくらい(壁に当たりすぎない)
{
  const p = deriveParams({ ...defaultValues(), useObstacles: 0 });
  const dist = (high) => {
    const s = createState(); s.phase = 'play'; s.onGround = true; s.x = 180; s.y = 0;
    if (high) s.effects.high = 99999;
    step(s, p, { x: 180 + 80, y: 285 }); const x0 = s.x;
    for (let i = 0; i < 300 && !s.onGround; i++) step(s, p, null);
    return Math.abs(s.x - x0);
  };
  const a = dist(false), b = dist(true);
  assert.ok(a > 20, '普段は横に動く'); assert.ok(b < a * 1.1 && b > a * 0.8, `高中の横移動が普段に近い(${a.toFixed(0)} vs ${b.toFixed(0)})`);
  console.log('OK  高く跳べる中: 横移動が増えすぎない');
}

// 35: 先行入力の向きは、押した瞬間のキャラとの位置関係で決まる(待っている間に動いても逆にならない)
{
  const p = deriveParams({ ...defaultValues(), useObstacles: 0 });
  const s = createState(); s.phase = 'running'; s.onGround = false; s.falling = false; s.vy = 120; s.x = 180; s.vx = 220; s.y = 300;
  step(s, p, { x: 180 + 60, y: 285 });            // キャラの右(+60)を押す → 左へ跳ぶはず
  assert.ok(s.pending && s.pending.tilt > 0);
  for (let i = 0; i < 10 && !s.jumpEvent; i++) step(s, p, null);
  assert.ok(s.vx <= 0, `右を押したら左へ(vx=${s.vx})`);
  console.log('OK  先行入力: 押した瞬間の位置関係で向きが決まる');
}

// 36: 光る玉と必殺技(玉3個→必殺技。差で長さ・強さが変わる)
{
  const bv = { ...defaultValues(), useObstacles: 1, itemSeed: 2 };
  const p = deriveParams(bv);
  assert.ok(p.orbs.length >= 6, `玉がある(${p.orbs.length})`);
  p.orbs.forEach((o) => { assert.ok(o.x >= p.lineL && o.x <= p.lineR); assert.ok(!p.obstacles.some((b) => o.y > b.y - 20 && o.y < b.y + b.h + 20), '玉はブロックと重ならない'); assert.ok(!p.items.some((m) => Math.abs(m.y - o.y) < 40), '玉はアイテムと重ならない'); });
  assert.equal(deriveParams({ ...bv, useObstacles: 0 }).orbs.length, 0, 'バトル以外に玉はない');
  assert.deepEqual(deriveParams(bv).orbs, p.orbs, '同じ seed なら同じ配置');
  assert.deepEqual(deriveParams({ ...bv }).items, p.items, '玉を足してもアイテムの配置は変わらない');
  // 取る → 3個で必殺技
  const put = (s, i) => { s.x = p.orbs[i].x; s.y = p.orbs[i].y - 16; s.onGround = false; s.falling = true; s.vy = 0; s.phase = 'running'; step(s, p, null); };
  const s = createState();
  put(s, 0); assert.equal(s.orbs, 1); assert.equal(s.skillEvent, null);
  put(s, 1); assert.equal(s.orbs, 2);
  put(s, 2); assert.equal(s.orbs, 0, '3個で0に戻る'); assert.equal(s.skillEvent.n, 1);
  assert.equal(s.skillEvent.steps, ORB.skillSteps, '差0なら基本の長さ'); assert.equal(s.orbTaken.length, 3);
  // 差で長さが変わる(遅れているほど長い・リードしているほど短い。上限・下限あり)
  assert.ok(skillPower(300) > 1 && skillPower(-300) < 1);
  assert.equal(skillPower(99999), ORB.powerMax); assert.equal(skillPower(-99999), ORB.powerMin);
  const s2 = createState(); s2.gap = 400; [0, 1, 2].forEach((i) => put(s2, i));
  assert.equal(s2.skillEvent.steps, Math.round(ORB.skillSteps * 1.3));
  // 相手と共有(先に取ったほうのもの)
  const a = createState(), b = createState(); b.orbTaken = a.orbTaken;
  put(a, 0); put(b, 0); assert.equal(b.orbs, 0, '取られた玉は取れない');
  // 遅れているときは、少し離れていても取れる
  const near = (gap) => { const q = createState(); q.gap = gap; q.phase = 'running'; q.onGround = false; q.falling = true; q.x = p.orbs[0].x + 16 + 30; q.y = p.orbs[0].y - 16; step(q, p, null); return q.orbs; };
  assert.equal(near(0), 0); assert.equal(near(ORB.helpGap), 1);
  // 必殺技を受ける
  const t = createState(); sendSkill('wind', t, s2.skillEvent);
  assert.ok(skillActive(t, 'wind') && !skillActive(t, 'shuriken'));
  t.step += s2.skillEvent.steps; assert.ok(!skillActive(t));
  console.log('OK  光る玉と必殺技: 配置・3個で発動・差で長さが変わる・共有・遅れているとき範囲が広い');
}

// 37: 強風(旅人の必殺技)
{
  const p = deriveParams({ ...defaultValues(), useObstacles: 0 });
  const mk = (n = 1, power = 1) => { const s = createState(); s.phase = 'running'; sendSkill('wind', s, { n, power, steps: 600 }); return s; };
  const s = mk(1);
  assert.equal(windNow(createState()), 0, '受けていなければ風なし');
  assert.equal(windNow(s), WIND.speed, '最初は右(1回目)');
  s.step = 100; assert.equal(windNow(s), WIND.speed);
  s.step = WIND.period + WIND.ramp; assert.equal(windNow(s), -WIND.speed, '次は左');
  s.step = WIND.period + WIND.ramp / 2; assert.ok(Math.abs(windNow(s)) < 1e-9, '入れ替わりの途中は 0');
  s.step = 601; assert.equal(windNow(s), 0, '終わったら 0');
  assert.equal(windNow(mk(2)), -WIND.speed, '2回目は左から');
  assert.ok(Math.abs(windNow(mk(1, 1.3))) > Math.abs(windNow(mk(1, 0.7))), '強いほど風が強い');
  // 空中で風の向きに流される。壁際では風上へ進みにくい
  const air = (windy, tapDx) => {
    const q = windy ? mk(1) : createState(); q.phase = 'running'; q.onGround = true; q.x = 180; q.y = 0; q.step = 0; if (windy) q.skill.start = 0;
    step(q, p, { x: 180 + tapDx, y: 285 }); const x0 = q.x; const vy0 = q.vy;
    for (let i = 0; i < 400 && !q.onGround; i++) step(q, p, null);
    return { dx: q.x - x0, vy0 };
  };
  const a0 = air(false, 60), a1 = air(true, 60);   // 右をタップ=左へ跳ぶ。右風なので、左へ進みにくい
  assert.ok(a0.dx < 0 && a1.dx > a0.dx, `風上へは進みにくい(${a0.dx.toFixed(0)} → ${a1.dx.toFixed(0)})`);
  const b0 = air(false, -60), b1 = air(true, -60);  // 左をタップ=右へ跳ぶ。右風なので、進みすぎる
  assert.ok(b0.dx > 0 && b1.dx > b0.dx, '風下へは進みすぎる');
  assert.ok(a1.vy0 < a0.vy0 && a1.vy0 > a0.vy0 * 0.85, '上昇が少し弱い');
  // 壁際でも風は効く(右の壁に着いていても、左へ跳ぶとその分短くなる)
  const w0 = createState(); w0.phase = 'running'; w0.onGround = true; w0.x = p.xMax; w0.y = 0;
  const w1 = mk(1); w1.onGround = true; w1.x = p.xMax; w1.y = 0; w1.skill.start = 0;
  for (const q of [w0, w1]) { step(q, p, { x: p.xMax + 60, y: 285 }); const x0 = q.x; for (let i = 0; i < 400 && !q.onGround; i++) step(q, p, null); q.moved = x0 - q.x; }
  assert.ok(w1.moved < w0.moved, `壁際でも風が効く(${w0.moved.toFixed(0)} → ${w1.moved.toFixed(0)})`);
  console.log('OK  強風: 向きの入れ替わり・流される・壁際でも効く・上昇が弱い');
}

// 38: 手裏剣(忍者の必殺技)
{
  const p = deriveParams({ ...defaultValues(), useObstacles: 0 });
  const mk = (power = 1) => { const s = createState(); s.phase = 'running'; sendSkill('shuriken', s, { n: 1, power, steps: 300 }); return s; };
  const air = (s, y = 300) => { s.onGround = false; s.falling = false; s.vy = 200; s.y = y; s.x = 180; };
  // 予告のあと、頭の上から降る(予告のあいだは当たらない)
  const s = mk(); air(s); s.vy = 0; s.falling = true;
  step(s, p, null);
  assert.ok(s.shurikens.length >= 1 && s.shurikens.every((h) => h.y === null), '最初は予告');
  // 降った手裏剣は、真下へ落ちる
  const q = createState(); q.phase = 'running'; q.onGround = false; q.falling = true; q.y = 300; q.x = 180; q.vy = 0;
  q.shurikens.push({ x: 300, y: 600, spawn: 0 }); step(q, p, null); assert.ok(q.shurikens[0].y < 600, '落ちる');
  // 当たったら、上昇が止まって落ちる。続けては当たらない
  const h = createState(); h.phase = 'running'; h.onGround = false; h.falling = false; h.y = 300; h.x = 180; h.vy = 500;
  h.shurikens.push({ x: 180, y: 330, spawn: 0 });
  step(h, p, null);
  assert.equal(h.hitCount, 1); assert.ok(h.vy <= -SHURIKEN.fall + 1e-6 || h.falling, '落ちはじめる');
  assert.ok(h.vy < 0, `落ちる(vy=${h.vy.toFixed(0)})`);
  h.shurikens.push({ x: h.x, y: h.y + 16, spawn: 0 }); step(h, p, null);
  assert.equal(h.hitCount, 1, '当たった直後は当たらない');
  // 地面にいるときは当たらない
  const g = createState(); g.phase = 'running'; g.shurikens.push({ x: g.x, y: 20, spawn: 0 }); step(g, p, null);
  assert.equal(g.hitCount, 0, '地面では当たらない');
  // 使った側には降らない(受けた側にだけ降る)
  const owner = createState(); owner.phase = 'running'; for (let i = 0; i < 200; i++) step(owner, p, null);
  assert.equal(owner.shurikens.length, 0);
  // 強いほど数が多い。同じ入力なら同じ配置
  const count = (power) => { const z = mk(power); z.onGround = false; z.falling = true; z.vy = -0.0001; z.y = 5000; z.x = 180; for (let i = 0; i < 300; i++) { z.y = 5000; step(z, p, null); } return z.hitCount + z.shurikens.length; };
  assert.ok(count(1.3) >= count(0.7));
  const a = mk(), b = mk(); [a, b].forEach((z) => step(z, p, null)); assert.deepEqual(a.shurikens, b.shurikens);
  console.log('OK  手裏剣: 予告→降る・当たると落ちる・当たった直後と地面では当たらない・使った側には降らない');
}

// 39: 必殺技の説明デモ(玉→必殺技 / 強風 / 手裏剣)が、最後まで進んで終わる
{
  const { createDemo, demoStep } = await import('../src/demo.js');
  for (const kind of ['orb', 'wind', 'shuriken']) {
    const d = createDemo({ ...defaultValues() }, kind);
    for (let i = 0; i < 1300 && !d.done; i++) demoStep(d);
    assert.ok(d.done, `${kind}: デモが終わる`);
    if (kind === 'orb') assert.ok(d.s.skillCount >= 1 && d.copy.skill, '玉3個で必殺技が出て、相手にかかる');
    if (kind === 'shuriken') assert.ok(d.s.hitCount >= 1, '手裏剣に当たるところが見える');
    if (kind === 'wind') assert.ok(Math.abs(d.s.x - 110) > 5 || d.s.jumps >= 9, '風で流される');
  }
  console.log('OK  必殺技のデモ: 玉・強風・手裏剣が最後まで進む');
}

console.log(`\nすべて合格(調整項目 ${PARAM_DEFS.length} 個)`);

// 31. 動くブロックに乗れる: 落下中に上から着地 → ブロックと一緒に動く → タップで跳んで離れる。固定ブロックは落下中も通り抜ける
{
  const p = deriveParams({ ...values, useObstacles: 1 });
  const mv = p.obstacles.find((o) => o.kind === 'move');
  const top = mv.y + mv.h;
  const s = createState();
  s.phase = 'running'; s.startStep = 0;
  s.onGround = false; s.falling = true;
  s.y = top + 30; s.vy = -50;
  s.x = blockX(mv, 0) + mv.w / 2;
  let n = 0;
  while (!s.onGround && n++ < 200) step(s, p, null);
  assert.ok(s.onGround && s.ride === mv, '動くブロックの上に着地');
  assert.equal(s.y, top);
  const off = s.x - blockX(mv, s.step);
  for (let i = 0; i < 120; i++) {
    step(s, p, null);
    assert.ok(Math.abs(s.x - (blockX(mv, s.step) + off)) < 1e-6, 'ブロックと一緒に横へ運ばれる');
    assert.equal(s.y, top);
  }
  step(s, p, { x: s.x, y: WORLD.height * 0.6 });      // 真下タップ → 跳ぶ
  assert.equal(s.ride, null);
  assert.ok(!s.onGround && s.vy > 0, 'ブロックの上から跳べる');
  // 固定ブロックは、落下中は通り抜ける(乗れない)
  const fx = p.obstacles.find((o) => o.kind === 'fixed');
  const s2 = createState();
  s2.onGround = false; s2.falling = true; s2.vy = -100;
  s2.y = fx.y + fx.h + 40; s2.x = fx.x + fx.w / 2;
  for (let i = 0; i < 60; i++) step(s2, p, null);
  assert.ok(s2.y < fx.y, '固定ブロックは通り抜ける');
  console.log('OK  動くブロックに乗れる(着地・運ばれる・跳べる)。固定ブロックは通り抜け');
}

// 32. アイテム: 取ると効果が出て、時間で切れる。高く跳べる=初速アップ、すり抜け=ブロックに当たらない。取ったものは消える。決定的
{
  const p = deriveParams({ ...values, useObstacles: 1, itemSeed: 2 });
  p.items.push({ kind: 'pass', x: 200, y: 300 });   // すり抜けは通常は出ない(重み0)ので、テスト用に足す
  assert.ok(p.items.length >= 2 && p.items.some((i) => i.kind === 'high') && p.items.some((i) => i.kind === 'pass'));
  assert.equal(deriveParams({ ...values, useObstacles: 0 }).items.length, 0, 'タイムアタックにはアイテムなし');
  const place = (kind) => {
    const i = p.items.findIndex((it) => it.kind === kind);
    const s = createState();
    s.phase = 'running'; s.startStep = 0; s.onGround = false; s.falling = true;
    s.x = p.items[i].x; s.y = p.items[i].y - 16 + 10; s.vy = -10; // 重なる位置
    return { s, i };
  };
  // 高く跳べる
  const h = place('high');
  step(h.s, p, null);
  assert.deepEqual(h.s.taken, [h.i]);
  assert.ok(isActive(h.s, 'high') && !isActive(h.s, 'pass'));
  assert.equal(h.s.itemEvent.kind, 'high');
  step(h.s, p, { x: h.s.x, y: 400 });
  assert.ok(Math.abs(h.s.vy - p.v0 * ITEM.highBoost) < p.g * STEP * 2, '初速が上がる');
  for (let i = 0; i < ITEM.durationSteps + 5; i++) step(h.s, p, null);
  assert.ok(!isActive(h.s, 'high'), '時間で切れる');
  assert.equal(h.s.taken.length, 1, '同じアイテムは2回取れない');
  // すり抜け: 真上のブロックに頭をぶつけない / 動くブロックにも乗らない
  const pa = place('pass');
  step(pa.s, p, null);
  assert.ok(isActive(pa.s, 'pass'));
  const blk = p.obstacles.find((o) => o.kind === 'fixed' && o.y > pa.s.y + 40);
  const s2 = createState(); s2.phase = 'running'; s2.startStep = 0; s2.onGround = false; s2.falling = true;
  s2.effects.pass = 100000; s2.x = blk.x + blk.w / 2; s2.y = blk.y - 60; s2.vy = 1000;
  const b0 = s2.bumps;
  for (let i = 0; i < 40; i++) step(s2, p, null);
  assert.equal(s2.bumps, b0);
  assert.ok(s2.y > blk.y + blk.h, 'すり抜けて上へ');
  // 決定的
  const run = () => { const q = createState(); for (let i = 0; i < 600; i++) step(q, p, i % 20 === 0 ? { x: q.x, y: 400 } : null); return [q.y, q.taken.length]; };
  assert.deepEqual(run(), run());
  console.log('OK  アイテム: 取得・効果(高く跳べる/すり抜け)・時間切れ・1回だけ・タイムアタックには無し');
}

// 33. アイテム: 効果中は次のアイテムを取れない(通り抜けて、アイテムも残る)。相手と取られた印を共有すると、先に取ったほうのものになる
{
  const p = deriveParams({ ...values, useObstacles: 1, itemSeed: 2 });
  const at = (s, it) => { s.x = it.x; s.y = it.y - 16 + 10; s.vy = -10; s.falling = true; s.onGround = false; };
  const s = createState(); s.phase = 'running'; s.startStep = 0;
  at(s, p.items[0]); step(s, p, null);
  assert.deepEqual(s.taken, [0]);
  at(s, p.items[1]); step(s, p, null);
  assert.deepEqual(s.taken, [0], '効果中は取れない(アイテムも残る)');
  s.effects.high = 0; s.effects.pass = 0;       // 効果が切れたら取れる
  at(s, p.items[1]); step(s, p, null);
  assert.deepEqual(s.taken, [0, 1]);
  // 共有: 相手が取ったアイテムは、自分は取れない
  const me = createState(); const rv = createState();
  me.phase = rv.phase = 'running'; me.startStep = rv.startStep = 0;
  rv.taken = me.taken;
  at(rv, p.items[2]); step(rv, p, null);
  at(me, p.items[2]); step(me, p, null);
  assert.deepEqual(me.taken, [2]);
  assert.equal(me.itemCount, 0, '自分は取っていない');
  assert.equal(rv.itemCount, 1);
  console.log('OK  アイテム: 効果中は取れない・相手と共有(先に取ったほうのもの)');
}

// 34. ライバルは、すり抜け中はブロックをよけずに真上へ跳ぶ
{
  const p = deriveParams({ ...values, useObstacles: 1, itemSeed: 2 });
  const fx = p.obstacles.find((o) => o.kind === 'fixed');
  const mk = () => { const s = createState(); s.phase = 'running'; s.startStep = 0; s.onGround = true; s.x = fx.x + fx.w / 2; s.y = fx.y - 80; return s; };
  const tapOf = (s) => { const b = createBot(3, 1); b.wait = 99; let t = null; for (let i = 0; i < 5 && !t; i++) t = botTap(b, s, p); return t; };
  const normal = tapOf(mk());
  assert.ok(Math.abs(normal.x - mk().x) > 1, '通常はブロックをよける');
  const s = mk(); s.effects.pass = 100000;
  assert.equal(tapOf(s).x, s.x, 'すり抜け中は真上');
  console.log('OK  ライバル: すり抜け中はブロックをよけない');
}

// 35. アイテム(相手に効くもの): slow=相手のジャンプが低くなる / block=相手の頭の上にブロック / bad=取った自分が低くなる
{
  const p = deriveParams({ ...values, useObstacles: 1, itemSeed: 2 });
  assert.deepEqual([...new Set(p.items.map((i) => i.kind))].sort(), ['bad', 'block', 'high', 'slow']);   // pass(すり抜け)は、いまは出ない
  const a = createState(), b = createState();
  sendItem('slow', b, p);
  assert.ok(isActive(b, 'low'));
  b.phase = 'running'; b.startStep = 0;
  step(b, p, { x: b.x, y: 400 });
  assert.ok(Math.abs(b.vy - p.v0 * ITEM.lowBoost) < p.g * STEP * 2, '初速が下がる');
  sendItem('block', a, p);
  assert.equal(a.extras.length, 1);
  sendItem('high', a, p); sendItem('bad', a, p);              // 自分に効くものは、相手に渡しても何も起きない
  assert.equal(a.extras.length, 1);
  assert.ok(!isActive(a, 'low'));
  const i = p.items.findIndex((it) => it.kind === 'bad');
  const c = createState(); c.phase = 'running'; c.startStep = 0; c.falling = true; c.onGround = false;
  c.x = p.items[i].x; c.y = p.items[i].y - 6; c.vy = -10;
  step(c, p, null);
  assert.ok(isActive(c, 'low'), '罠は取った本人が低くなる');
  assert.equal(c.itemEvent.kind, 'bad');
  console.log('OK  アイテム: 遅(相手が低く)・妨(相手にブロック)・罠(自分が低く)');
}

// 36. 妨害ブロックは、出た直後に跳んでも通り抜けない(頭をぶつける)
{
  const p = deriveParams({ ...values, useObstacles: 0 });
  for (const wait of [0, 1, 3, 10, 20]) {
    const s = createState(); s.phase = 'running'; s.startStep = 0;
    addInterference(s, p);
    for (let i = 0; i < wait; i++) step(s, p, null);
    const e = s.extras[0];
    let maxHead = 0;
    step(s, p, { x: s.x, y: 400 });
    for (let i = 0; i < 80; i++) { step(s, p, null); maxHead = Math.max(maxHead, s.y + WORLD.playerSize); }
    assert.ok(maxHead <= e.y + 1e-6, `待ち${wait}: ブロックの下で止まる`);
    assert.ok(s.bumps >= 1);
  }
  console.log('OK  妨害ブロック: 出た直後に跳んでも通り抜けない');
}

// 37. アイテムの配置: seed が同じなら同じ・違えば変わる。ブロックと重ならず、壁の内側。全種類が出る
{
  const mk = (seed) => deriveParams({ ...values, useObstacles: 1, itemSeed: seed });
  const sig = (p) => JSON.stringify(p.items);
  assert.equal(sig(mk(5)), sig(mk(5)), '同じseedは同じ配置');
  assert.notEqual(sig(mk(5)), sig(mk(6)), '違うseedは違う配置');
  const kinds = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    const p = mk(seed);
    assert.ok(p.items.length >= 6, 'アイテムが十分ある');
    let prev = null;
    for (const it of p.items) {
      kinds.add(it.kind);
      assert.ok(it.x >= p.lineL && it.x <= p.lineR, '境界線の内側');
      assert.ok(it.y < p.stageHeight, 'ゴールより下');
      assert.ok(it.kind !== prev, '同じ種類が続かない');
      prev = it.kind;
      for (const o of p.obstacles) assert.ok(it.y < o.y - 10 || it.y > o.y + o.h + 10, 'ブロックの高さと重ならない');
    }
    for (let i = 1; i < p.items.length; i++) assert.ok(p.items[i].y - p.items[i - 1].y >= 290, '間隔が近すぎない');
  }
  assert.equal(kinds.size, 4, '重みが0でない4種類が出る(すり抜けは出ない)');
  assert.ok(!kinds.has('pass'));
  assert.equal(deriveParams({ ...values, useObstacles: 0, itemSeed: 5 }).items.length, 0);
  console.log('OK  アイテム配置: seedで決まる・ブロックと重ならない・出る種類・間隔');
}

// 38. ぶつかり: 重なったら判定される。はじくと、横の速さが反対向きになる。上にいるほうは跳ねる。壁の外には出ない
{
  const p = deriveParams({ ...values, useObstacles: 0 });
  const mk = (x, y, air) => { const s = createState(); s.x = x; s.y = y; s.onGround = !air; s.falling = air; s.vy = air ? -50 : 0; return s; };
  assert.ok(clashing(mk(180, 100, true), mk(190, 110, true)));
  assert.ok(!clashing(mk(180, 100, true), mk(240, 100, true)), '離れていれば当たらない');
  assert.ok(!clashing(mk(180, 100, true), mk(180, 160, true)));
  const a = mk(180, 120, true), b = mk(170, 100, true);        // a が右・上
  knock(a, p, 1, true); knock(b, p, -1, false);
  assert.equal(a.vx, CLASH.vx);
  assert.equal(b.vx, -CLASH.vx);
  assert.equal(a.vy, CLASH.hop, '上にいるほうは跳ねる');
  assert.equal(b.vy, -50, '下のほうは変わらない');
  // 地面ではすぐ横へずれる。壁の内側にとどまる
  const g = mk(p.xMax - 3, 0, false);
  knock(g, p, 1, false);
  assert.ok(g.x <= p.xMax && g.x > p.xMax - 3);
  const g2 = mk(180, 0, false);
  knock(g2, p, -1, false);
  assert.equal(g2.x, 180 - CLASH.slide);
  // はじかれた空中のキャラは、そのまま横へ進む
  const c = mk(180, 150, true);
  knock(c, p, 1, false);
  for (let i = 0; i < 10; i++) step(c, p, null);
  assert.ok(c.x > 180 + 20);
  console.log('OK  ぶつかり: 判定・はじく向き・上は跳ねる・壁の内側');
}

// 39. 妨害ブロックは岩: 下からぶつかるたびにヒビが入り、hits 回目で崩れて消える。崩れたあとは通れる
{
  const p = deriveParams({ ...values, useObstacles: 0 });
  const s = createState(); s.phase = 'running'; s.startStep = 0;
  addInterference(s, p);
  const e = s.extras[0];
  assert.equal(e.hp, INTERFERE.hits);
  const jumpAndWait = () => { step(s, p, { x: s.x, y: 400 }); for (let i = 0; i < 90; i++) step(s, p, null); };
  for (let k = 1; k <= INTERFERE.hits; k++) {
    assert.ok(s.extras.length === 1, `${k}回目の前は、まだある`);
    jumpAndWait();
    assert.equal(s.bumps, k, `${k}回ぶつかった`);
  }
  assert.equal(s.extras.length, 0, `${INTERFERE.hits}回ぶつかると崩れて消える`);
  assert.equal(s.crumbleCount, 1);
  assert.equal(s.crumbleEvent.n, 1);
  const before = s.bumps;
  jumpAndWait();
  assert.equal(s.bumps, before, '崩れたあとはぶつからない');
  // 崩れなくても、lifeSteps で消える
  const t = createState(); addInterference(t, p);
  for (let i = 0; i < INTERFERE.lifeSteps + 2; i++) step(t, p, null);
  assert.equal(t.extras.length, 0);
  assert.equal(t.crumbleCount, 0);
  console.log('OK  妨害ブロック(岩): 3回ぶつかると崩れる・崩れたあとは通れる');
}

// 40. 練習モードの説明: 3つのレッスンの全ページのデモが、最後まで動いて終わる。アイテム・岩・乗る・ぶつかりが、説明どおりに起きる
{
  const { LESSONS, LESSON_KEYS } = await import('../src/lessons.js');
  const { createDemo, demoStep } = await import('../src/demo.js');
  assert.deepEqual(LESSON_KEYS, ['basic', 'timeattack', 'battle']);
  assert.equal(LESSONS.basic.pages.length, 5);
  assert.equal(LESSONS.timeattack.pages.length, 3);
  const run = (kind) => {
    const d = createDemo(values, kind);
    let n = 0, rode = false;
    while (!d.done && n < 1500) { demoStep(d); n++; if (d.s.ride) rode = true; }
    return { d, n, rode };
  };
  for (const key of LESSON_KEYS) {
    for (const pg of LESSONS[key].pages) {
      assert.ok(pg.title && pg.lines.length >= 2 && pg.lines.length <= 4, `${key}/${pg.kind}: 説明は2〜4行`);
      for (const line of pg.lines) assert.ok(line.length <= 20, `${key}/${pg.kind}: 1行が長すぎる: ${line}`);
      const { d, n } = run(pg.kind);
      assert.ok(d.done && n < 1100, `${key}/${pg.kind}: デモが終わる(${n}ステップ)`);
    }
  }
  const high = run('high').d;     assert.deepEqual(high.s.taken, [0]);
  const bad = run('bad').d;       assert.deepEqual(bad.s.taken, [0]); assert.ok(bad.s.effects.low > 0);
  const slow = run('slow').d;     assert.deepEqual(slow.s.taken, [0]); assert.ok(slow.copy.effects.low > 0, '相手のジャンプが低くなる');
  assert.ok(slow.copy.y < slow.s.y, '相手が遅れる');
  const rock = run('rock').d;     assert.ok(rock.copy.bumps >= 3, '相手が岩に3回ぶつかる');
  assert.equal(rock.copy.crumbleCount, 1, '岩が崩れるところまで見せる');
  const rule = run('rule').d;     assert.deepEqual(rule.s.taken, [0], '効果中は、2つ目を取らない');
  assert.ok(rule.s.y > rule.p.items[1].y, '2つ目のアイテムの高さを通り過ぎた');
  const fixed = run('fixed').d;   assert.ok(fixed.s.bumps >= 2, '赤いブロックにぶつかる'); assert.ok(fixed.s.x > fixed.p.obstacles[0].x + fixed.p.obstacles[0].w, '横へよけて登る');
  assert.ok(run('ride').rode, '動くブロックに乗る');
  const clash = run('clash').d;   assert.ok(clash.lastClash > 0, '空中でぶつかる'); assert.ok(clash.s.x < clash.copy.x, 'はじかれて、左右に分かれる');
  assert.ok(run('shadow').d.shadow.y > 0, '影が動く');
  assert.ok(run('race').d.rival.s.y > 0, 'ライバルが動く');
  console.log('OK  練習の説明: 全ページのデモが動いて終わる・アイテム/岩/乗る/ぶつかりが説明どおりに起きる');
}

// 41. タイムアタックの「赤ブロック」ステージ: 赤い固定ブロックだけ(橙・アイテムなし)。ステージごとにベストの鍵が別。バトルは全部
{
  const k = (o) => deriveParams({ ...values, ...o });
  const red = k({ useObstacles: 2 });
  assert.ok(red.obstacles.length > 0 && red.obstacles.every((o) => o.kind === 'fixed'), '固定ブロックだけ');
  assert.equal(red.items.length, 0, 'アイテムなし');
  const all = k({ useObstacles: 1, itemSeed: 2 });
  assert.ok(all.obstacles.some((o) => o.kind === 'move') && all.items.length > 0);
  assert.equal(k({ useObstacles: 0 }).obstacles.length, 0);
  assert.notEqual(gameplayKey({ ...values, stage: 0 }), gameplayKey({ ...values, stage: 1 }), 'ステージごとにベストが別');
  // 赤ブロックのステージでも、入力ログから同じ結果を再現できる(影に使うため)
  const taps = [];
  const s1 = createState();
  for (let i = 0; i < 1200 && !s1.cleared; i++) {
    const t = (s1.phase === 'ready' && i === 5) || (s1.falling && s1.fallSteps === 4) ? { x: s1.x - ((i >> 4) % 3 - 1) * 60, y: 285 } : null;
    taps.push(t); step(s1, red, t);
  }
  const s2 = createState();
  taps.forEach((t) => step(s2, red, t));
  assert.equal(s2.y, s1.y); assert.equal(s2.x, s1.x); assert.equal(s2.bumps, s1.bumps);
  assert.ok(s1.bumps > 0, '赤ブロックにぶつかる');
  console.log('OK  赤ブロックのステージ: 固定ブロックだけ・ベストの鍵が別・再現できる');
}
