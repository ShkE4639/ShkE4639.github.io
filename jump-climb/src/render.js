// render.js — 画面に描くだけ。ゲームの状態は読むだけで、書き換えない。
// カメラの動きや補間は「見た目だけ」の話なので、ここで完結させる(simには影響しない)。

import { WORLD } from './config.js';
import { elapsedSeconds } from './sim.js';

const W = WORLD.width;
const H = WORLD.height;
const SIZE = WORLD.playerSize;
const PLAYER_SCREEN_Y = H * WORLD.playerScreenYRatio;
const FONT = 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif';

const COLOR = {
  valid: '#6ee7a0',    // 緑 = いまタップすればジャンプできる
  invalid: '#f2a65a',  // 橙 = いまは無効(上昇中。先行入力だけ受け付ける)
};

function latenessColor(ms) {
  if (ms <= 50) return '#6ee7a0';
  if (ms <= 150) return '#ffd54a';
  return '#ff7a7a';
}

// 直前のジャンプの種類を文字にする
function tiltLabel(tilt) {
  const n = Math.abs(tilt);
  if (n === 0) return '真下タップ → 真上へ(大ジャンプ)';
  return `${tilt < 0 ? '左下' : '右下'}タップ → ${tilt < 0 ? '右上' : '左上'}へ ${Math.round(n * 100)}%`;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const markers = [];
  const winds = [];       // ジャンプの風の演出(見た目だけ)
  let lastState = null;   // ゲームがやり直されたかの判定用
  let lastJumpN = 0;      // 演出を出し終えたジャンプの通し番号
  const WIND_MS = 300;
  const rejects = [];     // 「上すぎて無視したタップ」の案内(見た目だけ)
  let lastRejectN = 0;
  const REJECT_MS = 800;
  let camY = 0;

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const s = Math.min(window.innerWidth / W, window.innerHeight / H);
    canvas.style.width = `${W * s}px`;
    canvas.style.height = `${H * s}px`;
    canvas.width = Math.round(W * s * dpr);
    canvas.height = Math.round(H * s * dpr);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  // 画面上のタップ位置 → 論理座標(360x640基準)
  function toLogical(e) {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  }

  function addMarker(tap) {
    markers.push({ x: tap.x, y: tap.y, t: performance.now() });
  }

  function snapCamera(y) { camY = y; }

  const sy = (wy) => PLAYER_SCREEN_Y - (wy - camY); // 世界の高さ → 画面のy

  function text(str, x, y, size, color = '#fff', align = 'left', bold = false) {
    ctx.font = `${bold ? 'bold ' : ''}${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillText(str, x + 1, y + 1);
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
  }

  // 左右の境界線。キャラは線の内側だけ動ける。線の外側(画面の端側)をタップすると最大の斜めジャンプ。
  function drawWalls(p, showArrows) {
    const L = p.lineL;
    const R = p.lineR;
    ctx.fillStyle = 'rgba(255,213,74,0.10)';
    ctx.fillRect(0, 0, L, H);
    ctx.fillRect(R, 0, W - R, H);
    ctx.fillStyle = 'rgba(255,213,74,0.55)';
    ctx.fillRect(L - 1, 0, 2, H);
    ctx.fillRect(R - 1, 0, 2, H);
    if (showArrows && L >= 14) {
      text('↗', L / 2, H - 14, 13, 'rgba(255,213,74,0.95)', 'center'); // 左の外側をタップ→右上へ
      text('↖', R + (W - R) / 2, H - 14, 13, 'rgba(255,213,74,0.95)', 'center');
    }
  }

  // 判定ゾーン: キャラの「下側」に、タップ位置ごとの範囲を縦帯で表示する(境界線の内側だけ)。
  //   中央(緑)=真下をタップ→真上へ大ジャンプ
  //   左右(黄)=左下をタップ→右上へ / 右下をタップ→左上へ。外側ほど濃く、線の位置で最大になり、
  //            そこから境界線までは最大のまま。
  function drawZones(p, px, top) {
    const h = H - top;
    if (h <= 0) return;
    const L = p.lineL;
    const R = p.lineR;
    const cl = (v) => Math.min(R, Math.max(L, v));
    const gx0 = cl(px - p.deadZone);
    const gx1 = cl(px + p.deadZone);
    ctx.fillStyle = 'rgba(110,231,160,0.14)';
    ctx.fillRect(gx0, top, gx1 - gx0, h);
    for (const dir of [-1, 1]) {
      const x0 = cl(px + dir * p.deadZone);
      const x1 = cl(px + dir * p.maxZone);
      if (x0 !== x1) {
        const grad = ctx.createLinearGradient(x0, 0, x1, 0);
        grad.addColorStop(0, 'rgba(255,213,74,0.04)');
        grad.addColorStop(1, 'rgba(255,213,74,0.18)');
        ctx.fillStyle = grad;
        ctx.fillRect(Math.min(x0, x1), top, Math.abs(x1 - x0), h);
      }
      const wall = dir < 0 ? L : R;
      ctx.fillStyle = 'rgba(255,213,74,0.18)'; // 最大の位置から境界線まで(最大のまま)
      ctx.fillRect(Math.min(x1, wall), top, Math.abs(wall - x1), h);
      const lineX = px + dir * p.maxZone;
      if (lineX > L && lineX < R) {
        ctx.fillStyle = 'rgba(255,213,74,0.35)';
        ctx.fillRect(lineX - 1, top, 2, h); // 最大の斜めになる位置の線
      }
    }
    const ly = Math.min(H - 14, top + 26);
    text('↑真上', px, ly, 11, 'rgba(110,231,160,0.95)', 'center');
    const mid = (p.deadZone + p.maxZone) / 2;
    // 境界線の外にはみ出すラベルは出さない
    if (px - mid > L + 16) text('↗右上へ', px - mid, ly, 11, 'rgba(255,213,74,0.95)', 'center');
    if (px + mid < R - 16) text('↖左上へ', px + mid, ly, 11, 'rgba(255,213,74,0.95)', 'center');
  }

  // 障害物(赤いブロック)。上昇中だけ当たり、落下中は通り抜ける。
  function drawObstacles(p) {
    for (const o of p.obstacles) {
      const top = sy(o.y + o.h);
      const bottom = sy(o.y);
      if (bottom < -20 || top > H + 20) continue; // 画面の外は描かない
      ctx.fillStyle = '#b8465e';
      ctx.fillRect(o.x, top, o.w, bottom - top);
      ctx.fillStyle = '#e8708a';
      ctx.fillRect(o.x, top, o.w, 3);          // 上の面
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(o.x, bottom - 3, o.w, 3);   // 下の面(ここに頭をぶつける)
    }
  }

  function drawWorld(state, p, py, px, showZones) {
    ctx.fillStyle = '#1b2236';
    ctx.fillRect(0, 0, W, H);

    // 100pxごとの目盛り線(動いている感じ・速さを見やすくする)
    const topWy = camY + PLAYER_SCREEN_Y;
    const bottomWy = camY - (H - PLAYER_SCREEN_Y);
    ctx.lineWidth = 1;
    for (let h = Math.ceil(bottomWy / 100) * 100; h <= topWy; h += 100) {
      const major = h % 500 === 0;
      ctx.strokeStyle = major ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.10)';
      ctx.beginPath();
      ctx.moveTo(0, sy(h));
      ctx.lineTo(W, sy(h));
      ctx.stroke();
      if (h >= 0 && major) text(`${h}`, W - 6, sy(h) - 4, 11, 'rgba(255,255,255,0.5)', 'right');
    }

    // 境界線と、その外側の「最大の斜め」エリア(壁なので常に表示)
    drawWalls(p, showZones);

    // 障害物
    drawObstacles(p);

    // 判定ゾーン(キャラの後ろに描く)
    if (showZones && state.phase !== 'cleared') drawZones(p, px, sy(py));

    // 地面
    if (sy(0) < H) {
      ctx.fillStyle = '#2b2f3a';
      ctx.fillRect(0, sy(0), W, H - sy(0));
      ctx.fillStyle = '#8b93a7';
      ctx.fillRect(0, sy(0), W, 2);
    }

    // ゴールライン
    const gy = sy(p.stageHeight);
    if (gy > -10 && gy < H + 10) {
      ctx.fillStyle = '#ffd54a';
      ctx.fillRect(0, gy - 2, W, 4);
      text('GOAL', W / 2, gy - 8, 14, '#ffd54a', 'center', true);
    }

    // キャラ(緑=タップ有効 / 橙=無効)
    const valid = state.onGround || (state.falling && state.fallSteps <= p.windowSteps);
    ctx.fillStyle = valid ? COLOR.valid : COLOR.invalid;
    ctx.fillRect(px - SIZE / 2, sy(py) - SIZE, SIZE, SIZE);

    // 有効時間を絞っているとき: 残り時間のゲージ
    if (Number.isFinite(p.windowSteps) && state.falling) {
      const left = Math.max(0, 1 - state.fallSteps / p.windowSteps);
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.fillRect(px - 20, sy(py) + 4, 40, 4);
      ctx.fillStyle = valid ? COLOR.valid : '#ff7a7a';
      ctx.fillRect(px - 20, sy(py) + 4, 40 * left, 4);
    }
  }

  function drawMarkers(show) {
    if (!show) { markers.length = 0; return; }
    const now = performance.now();
    for (let i = markers.length - 1; i >= 0; i--) {
      const age = now - markers[i].t;
      if (age > 400) { markers.splice(i, 1); continue; }
      ctx.strokeStyle = `rgba(255,255,255,${1 - age / 400})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(markers[i].x, markers[i].y, 8 + age * 0.05, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // ジャンプの風: キャラが地面(空気)を蹴って跳んだ、というジャンプの風を足元から出す演出。
  //   タップ位置とは無関係。キャラの足元から下へ噴き出し、斜めのときは跳ぶ向きと反対側へ流れる。
  //   風は出た場所(ステージ上の位置)に残るので、キャラが上へ跳ぶと下に取り残されて見える。
  function spawnWind(ev) {
    winds.push({ t0: performance.now(), wx: ev.x, wy: ev.y, tilt: ev.tilt });
  }

  function drawWind() {
    const now = performance.now();
    ctx.lineCap = 'round';
    for (let i = winds.length - 1; i >= 0; i--) {
      const w = winds[i];
      const age = now - w.t0;
      if (age > WIND_MS + 150) { winds.splice(i, 1); continue; }
      const cx = w.wx;
      const cy = sy(w.wy);                          // キャラの足元の画面位置
      // 足元の砂ぼこり(横に広がる輪)
      const pu = Math.min(1, age / 260);
      if (pu < 1) {
        ctx.strokeStyle = `rgba(230,240,255,${0.45 * (1 - pu)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(cx, cy, 8 + pu * 22, 3 + pu * 7, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      // 風の線(5本。足元の幅いっぱいに並べ、下へ噴き出す。斜めのときは跳ぶ向きと反対へ流れる)
      const lean = w.tilt * 0.7;                    // 横への流れ(跳ぶ向きの逆)
      const norm = Math.hypot(lean, 1);
      const dx = lean / norm;
      const dy = 1 / norm;                          // 下向き(画面のyは下が正)
      for (let k = 0; k < 5; k++) {
        const p = (age - k * 20) / WIND_MS;
        if (p <= 0 || p >= 1) continue;
        const e = 1 - (1 - p) * (1 - p);           // 出だしが速く、終わりがゆるやか
        const ox = cx + (k - 2) * 8;               // キャラの幅の中から出る
        const oy = cy + 2;
        const reach = 55 + (k % 2) * 15;           // 本数ごとに長さを変える
        const head = reach * e;
        const tail = Math.max(0, head - 24);
        ctx.strokeStyle = `rgba(225,240,255,${0.85 * (1 - p)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(ox + dx * tail, oy + dy * tail);
        ctx.lineTo(ox + dx * head, oy + dy * head);
        ctx.stroke();
      }
    }
  }

  // 無視したタップ(足元より上)の案内: 赤い×と「下をタップ」を、その場所に一瞬出す。
  function drawRejects() {
    const now = performance.now();
    for (let i = rejects.length - 1; i >= 0; i--) {
      const r = rejects[i];
      const age = now - r.t0;
      if (age > REJECT_MS) { rejects.splice(i, 1); continue; }
      const a = 1 - age / REJECT_MS;
      ctx.strokeStyle = `rgba(255,110,110,${a})`;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(r.x - 9, r.y - 9); ctx.lineTo(r.x + 9, r.y + 9);
      ctx.moveTo(r.x + 9, r.y - 9); ctx.lineTo(r.x - 9, r.y + 9);
      ctx.stroke();
      ctx.globalAlpha = a;
      text('↓ キャラの下をタップ', Math.min(W - 80, Math.max(80, r.x)), r.y + 32, 14, '#ff9a9a', 'center', true);
      ctx.globalAlpha = 1;
    }
  }

  function drawHud(state, p) {
    text(`${elapsedSeconds(state).toFixed(2)} 秒`, 10, 24, 20, '#fff', 'left', true);
    text(`高さ ${Math.floor(state.y)} / ${p.stageHeight}`, 10, 44, 13);
    text(`ジャンプ ${state.jumps} 回`, 10, 60, 13);
    if (state.lastLateness !== null) {
      const ms = Math.round(state.lastLateness * 1000);
      text(`直前のタップ遅れ ${ms}ms`, 10, 78, 13, latenessColor(ms));
    }
    if (state.lastGain !== null) {
      const ideal = (p.v0 * p.v0) / (2 * p.g);
      text(`1回の上昇 +${Math.round(state.lastGain)}px (満点 ${Math.round(ideal)})`, 10, 94, 13);
    }
    if (state.lastTilt !== null) {
      text(`直前: ${tiltLabel(state.lastTilt)}`, 10, 110, 13, '#cfe8ff');
    }
  }

  // 地面にいるときの案内: キャラの真下で、輪と「↑」が点滅して「ここをタップ」と促す
  function drawReady(state) {
    const fx = state.x;
    const fy = sy(0);
    const pulse = (performance.now() % 1000) / 1000;      // 0〜1を繰り返す
    const bob = Math.abs(pulse * 2 - 1) * 6;              // ↑を上下に少し動かす
    ctx.strokeStyle = `rgba(255,213,74,${1 - pulse})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(fx, fy + 90, 16 + pulse * 22, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#ffd54a';
    ctx.beginPath();
    ctx.arc(fx, fy + 90, 8, 0, Math.PI * 2);
    ctx.fill();
    text('↑', fx, fy + 62 + bob, 26, '#ffd54a', 'center', true);
    text('ここをタップ', fx, fy + 138, 16, '#ffd54a', 'center', true);

    const y = H * 0.62;
    text('キャラの下をタップでスタート', W / 2, y, 20, '#fff', 'center', true);
    text('落下に入ったら、もう一度タップ', W / 2, y + 28, 14, '#fff', 'center');
    text('真下=真上へ / 左下=右上へ / 右下=左上へ', W / 2, y + 50, 13, '#ffd54a', 'center');
    text('緑=いまタップ有効 / 橙=無効', W / 2, y + 72, 13, '#cfd6e6', 'center');
    text('右上の「調整」で数値を変えられます', W / 2, y + 94, 13, '#cfd6e6', 'center');
    text('赤いブロック: 上昇中だけ当たる(落下中は通り抜け)', W / 2, y + 116, 12, '#ff9fb2', 'center');
  }

  function drawResult(result) {
    ctx.fillStyle = 'rgba(8,10,20,0.78)';
    ctx.fillRect(0, 0, W, H);
    const x = W / 2;
    text('CLEAR!', x, 190, 34, '#ffd54a', 'center', true);
    text(`タイム ${result.time.toFixed(2)} 秒`, x, 240, 24, '#fff', 'center', true);
    text(result.isBest ? 'ベスト更新!' : `ベスト ${result.best.toFixed(2)} 秒`, x, 270, 15, '#ffd54a', 'center');
    text(`ジャンプ ${result.jumps} 回`, x, 310, 15, '#fff', 'center');
    text(`平均タップ遅れ ${result.avgLateMs}ms`, x, 334, 15, latenessColor(result.avgLateMs), 'center');
    text('(100ms以内ならリズム良好)', x, 354, 12, '#cfd6e6', 'center');
    if (result.canRetry) text('タップでリトライ', x, 420, 20, '#fff', 'center', true);
  }

  // 1フレーム描く。alpha = 「次のステップまでどれだけ進んだか」(0〜1)で、動きを滑らかにする。
  function draw({ state, p, alpha, frameDt, result, showZones, showMarkers, showWind }) {
    const py = state.prevY + (state.y - state.prevY) * alpha;
    const px = state.prevX + (state.x - state.prevX) * alpha;
    camY += (py - camY) * (1 - Math.exp(-frameDt * 12)); // カメラはなめらかに追従

    // 新しいジャンプがあれば、風の演出を出す(ゲームがやり直されたら、リセットする)
    if (state !== lastState) { lastState = state; lastJumpN = 0; lastRejectN = 0; winds.length = 0; rejects.length = 0; }
    const ev = state.jumpEvent;
    if (ev && ev.n !== lastJumpN) {
      lastJumpN = ev.n;
      if (showWind) spawnWind(ev);
    }
    if (!showWind) winds.length = 0;
    const rj = state.rejectEvent;
    if (rj && rj.n !== lastRejectN) { lastRejectN = rj.n; rejects.push({ t0: performance.now(), x: rj.x, y: rj.y }); }
    drawWorld(state, p, py, px, showZones);
    drawMarkers(showMarkers);
    drawWind();
    drawRejects();
    drawHud(state, p);
    if (state.phase === 'ready') drawReady(state);
    if (result) drawResult(result);
  }

  return { toLogical, addMarker, snapCamera, draw };
}
