// render.js — 画面に描くだけ。ゲームの状態は読むだけで、書き換えない。
// カメラの動きや補間は「見た目だけ」の話なので、ここで完結させる(simには影響しない)。

import { WORLD, STEP } from './config.js';
import { elapsedSeconds, isActive, INTERFERE, ORB, skillActive, windNow, WIND, SHURIKEN } from './sim.js';
import { blockX } from './stage.js';
import { LESSONS } from './lessons.js';
import { getSkin, poseOf, tiltOf, gazeOf, drawPortrait, CHARACTERS, RANDOM_CHOICE, SKILL_NAME, charName } from './characters.js';
import { OPPONENTS } from './config.js';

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

// タイトル画面のスタートボタン(論理座標)。main.js がタップ判定に使う。
// ボタンの位置(論理座標)。main.js がタップ判定に使う。
export const BUTTONS = {
  practice: { x: W / 2 - 100, y: 368, w: 200, h: 56 },   // タイトル: 練習
  start:    { x: W / 2 - 100, y: 436, w: 200, h: 56 },   // タイトル: スタート
  next:     { x: W / 2 - 100, y: 520, w: 200, h: 56 },   // 説明画面: 次へ
  skip:     { x: W / 2 - 80,  y: 590, w: 160, h: 30 },   // 説明画面: とばす
  opponent: { x: W / 2 - 100, y: 502, w: 200, h: 34 },   // タイトル: モードの切り替え
  stage:    { x: W / 2 - 100, y: 542, w: 200, h: 30 },   // タイトル: タイムアタックのステージ切り替え
  chara:    { x: W / 2 - 100, y: 580, w: 200, h: 34 },   // タイトル: キャラを選ぶ画面へ
  selectDone: { x: W / 2 - 90, y: 552, w: 180, h: 44 },  // キャラ選択: 決定
  toStart:  { x: W / 2 - 100, y: 456, w: 200, h: 50 },   // 練習クリア後: 本番へ
  toMenu:   { x: W / 2 - 100, y: 516, w: 200, h: 44 },   // 練習クリア後: 練習メニューへ
  menuBasic:  { x: W / 2 - 110, y: 190, w: 220, h: 58 },  // 練習メニュー: 基本の操作
  menuTA:     { x: W / 2 - 110, y: 262, w: 220, h: 58 },  // 練習メニュー: タイムアタック
  menuBattle: { x: W / 2 - 110, y: 334, w: 220, h: 58 },  // 練習メニュー: バトル
  menuFree:   { x: W / 2 - 100, y: 426, w: 200, h: 40 },  // 練習メニュー: 自由に練習
  menuBack:   { x: W / 2 - 80,  y: 490, w: 160, h: 36 },  // 練習メニュー: もどる
};

// キャラ選択のカード(row 0=じぶん 1=あいて、i=左から何番目か)
const CARD = { w: 62, h: 96, gap: 8, x0: 9, y: [92, 256] };
export function cardRect(row, i) {
  return { x: CARD.x0 + i * (CARD.w + CARD.gap), y: CARD.y[row], w: CARD.w, h: CARD.h };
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
  function drawObstacles(p, step) {
    for (const o of p.obstacles) {
      const top = sy(o.y + o.h);
      const bottom = sy(o.y);
      if (bottom < -20 || top > H + 20) continue; // 画面の外は描かない
      const x = blockX(o, step);                  // 動くブロックは、いまの位置
      const move = o.kind === 'move';
      ctx.fillStyle = move ? '#b8803a' : '#b8465e';
      ctx.fillRect(x, top, o.w, bottom - top);
      ctx.fillStyle = move ? '#e8b46a' : '#e8708a';
      ctx.fillRect(x, top, o.w, 3);            // 上の面
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(x, bottom - 3, o.w, 3);     // 下の面(ここに頭をぶつける)
      if (move) text('↔', x + o.w / 2, bottom - 7, 12, 'rgba(0,0,0,0.45)', 'center', true); // 動くしるし
    }
  }

  // アイテム(取っていないものだけ)。ふわふわ上下して光る。
  const ITEM_STYLE = {
    high: { label: '高', color: '#ffd54a', name: '高く跳べる' },
    pass: { label: '抜', color: '#7fe3ff', name: 'すり抜け' },
    slow: { label: '遅', color: '#c58cff', name: '相手のジャンプを低くする' },
    block: { label: '妨', color: '#ff7ab8', name: '相手の頭上にブロック' },
    bad: { label: '罠', color: '#9aa0b0', name: '罠(自分が低くなる)' },
  };
  const EFFECT_NAME = { high: '高く跳べる', pass: 'すり抜け', low: 'ジャンプが低い' };
  function drawItems(p, taken) {
    const t = performance.now() / 1000;
    p.items.forEach((it, i) => {
      if (taken.includes(i)) return;
      const y = sy(it.y) + Math.sin(t * 3 + i) * 3;
      if (y < -30 || y > H + 30) return;
      const st = ITEM_STYLE[it.kind];
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath(); ctx.arc(it.x, y, 22 + Math.sin(t * 4 + i) * 2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = st.color;
      ctx.beginPath(); ctx.arc(it.x, y, 15, 0, Math.PI * 2); ctx.fill();
      text(st.label, it.x, y + 5, 15, '#1b2236', 'center', true);
    });
  }

  // 光る玉(必殺技のもと): 白金色にまたたく玉。アイテム(色つきの丸)と見分けがつくように、星形の光をつける。
  function drawOrbs(p, taken) {
    const t = performance.now() / 1000;
    p.orbs.forEach((o, i) => {
      if (taken.includes(i)) return;
      const y = sy(o.y) + Math.sin(t * 2.5 + i * 1.7) * 4;
      if (y < -30 || y > H + 30) return;
      const g = ctx.createRadialGradient(o.x, y, 2, o.x, y, 26);
      g.addColorStop(0, 'rgba(255,250,210,0.95)'); g.addColorStop(0.35, 'rgba(255,230,120,0.5)'); g.addColorStop(1, 'rgba(255,230,120,0)');
      ctx.fillStyle = g; ctx.fillRect(o.x - 26, y - 26, 52, 52);
      ctx.fillStyle = '#fffbe0';
      ctx.beginPath(); ctx.arc(o.x, y, 8, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = `rgba(255,245,190,${0.5 + 0.4 * Math.sin(t * 6 + i)})`; ctx.lineWidth = 2;
      const L = 14 + Math.sin(t * 6 + i) * 3;                          // 十字にきらめく
      ctx.beginPath(); ctx.moveTo(o.x - L, y); ctx.lineTo(o.x + L, y); ctx.moveTo(o.x, y - L); ctx.lineTo(o.x, y + L); ctx.stroke();
    });
  }

  // 手裏剣: 回りながら降る4枚刃。予告(降りはじめる前)は、画面の上に赤い▼が点滅する(自分に向けられたものだけ)。
  function drawShurikens(list, blink) {
    const t = performance.now() / 1000;
    for (const h of list) {
      if (h.y === null) continue;
      const y = sy(h.y);
      if (y < -20 || y > H + 20) continue;
      ctx.save();
      ctx.translate(h.x, y); ctx.rotate(t * 14 + h.x);
      ctx.fillStyle = '#cfd6e4'; ctx.strokeStyle = '#2a3042'; ctx.lineWidth = 1.5;
      const R = SHURIKEN.r + 4, r = 3.5;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, rr = i % 2 === 0 ? R : r; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#2a3042'; ctx.beginPath(); ctx.arc(0, 0, 2, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }
  function drawShurikenWarn(s) {
    const t = performance.now() / 1000;
    for (const h of s.shurikens) {
      if (h.y !== null) continue;
      const a = 0.5 + 0.5 * Math.sin(t * 20);
      ctx.fillStyle = `rgba(255,90,90,${0.45 + 0.4 * a})`;
      ctx.beginPath(); ctx.moveTo(h.x - 9, 6); ctx.lineTo(h.x + 9, 6); ctx.lineTo(h.x, 22); ctx.closePath(); ctx.fill();
    }
  }

  // 強風の見た目: 風の向きへ流れる白い筋。自分が受けているときは画面全体、相手が受けているときは相手のまわりだけ。
  //   風向きが入れ替わる間は、筋がゆっくり止まって逆へ流れ出す。
  function drawGust(s, x, y, full) {
    const w = windNow(s);
    const k = w / (WIND.speed * (s.skill ? s.skill.power : 1));       // -1〜1(向きと強さ)
    if (Math.abs(k) < 0.05) return;
    const t = performance.now() / 1000;
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineWidth = 2;
    const n = full ? 16 : 6;
    for (let i = 0; i < n; i++) {
      const len = 24 + (i % 3) * 12;
      let px, py;
      if (full) { py = (i * 97 + 31) % H; px = (((i * 131 + t * 220 * k * (0.8 + (i % 4) * 0.15)) % (W + 80)) + (W + 80)) % (W + 80) - 40; }
      else { py = y - 50 + ((i * 17) % 60); px = x - 50 + ((((i * 29 + t * 120 * k) % 100) + 100) % 100); }
      ctx.strokeStyle = `rgba(215,238,255,${(full ? 0.4 : 0.5) * Math.min(1, Math.abs(k) * 1.5)})`;
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - Math.sign(k) * len, py); ctx.stroke();
    }
    ctx.restore();
  }

  // 玉の数(下の左=自分 / 右=ライバル)。●=持っている玉 ○=まだ。必殺技が出ている間は、残り時間の棒を出す。
  function drawOrbGauge(state, other) {
    const one = (s, x, y, label, align) => {
      const dir = align === 'left' ? 1 : -1;
      text(label, x, y, 11, 'rgba(255,255,255,0.7)', align);
      for (let i = 0; i < ORB.need; i++) {
        const cx = x + dir * (8 + i * 16) + (align === 'right' ? 0 : 0);
        ctx.beginPath(); ctx.arc(cx, y + 14, 6, 0, Math.PI * 2);
        if (i < s.orbs) { ctx.fillStyle = '#ffe680'; ctx.fill(); } else { ctx.strokeStyle = 'rgba(255,230,128,0.6)'; ctx.lineWidth = 2; ctx.stroke(); }
      }
      if (skillActive(s)) {                                          // 受けている必殺技の残り
        const left = (s.skill.until - s.step) / 300;
        const w = windNow(s), arrow = w > 1 ? '→' : w < -1 ? '←' : '';
        text((s.skill.kind === 'wind' ? '強風' : '手裏剣') + arrow, align === 'left' ? x + 60 : x - 60, y + 31, 11, '#ff9a9a', align === 'left' ? 'left' : 'right');
        ctx.fillStyle = '#ff9a9a'; ctx.fillRect(align === 'left' ? x : x - 54, y + 26, 54 * Math.min(1, left), 4);
      }
    };
    one(state, 12, H - 72, 'あなた', 'left');
    if (other && other.kind === 'rival') one(other.s, W - 12, H - 72, 'ライバル', 'right');
  }

  // 妨害で出たブロック。予告のあいだ(まだ当たらない)は点線で点滅、出てからは塗りつぶし。
  //   incoming=true: 自分に向けられた妨害(ピンク) / false: 自分が相手に出した妨害(水色)
  function drawExtras(list, step, incoming) {
    const main = incoming ? '#e0409a' : '#34b4d8';
    const light = incoming ? '#ff8ccb' : '#8ee4ff';
    for (const e of list) {
      const top = sy(e.y + e.h);
      const bottom = sy(e.y);
      if (bottom < -20 || top > H + 20) continue;
      // 岩: 灰色の本体 + 上の縁だけ色つき(ピンク=自分に来たもの / 水色=相手に出したもの)。ぶつかるほどヒビが増える
      ctx.fillStyle = '#6f6670';
      ctx.fillRect(e.x, top, e.w, bottom - top);
      ctx.fillStyle = main;
      ctx.fillRect(e.x, top, e.w, 3);
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fillRect(e.x, bottom - 4, e.w, 4);
      ctx.strokeStyle = 'rgba(20,14,24,0.85)';
      ctx.lineWidth = 2;
      const dmg = INTERFERE.hits - e.hp;                   // ぶつかった回数
      ctx.beginPath();
      if (dmg >= 1) { ctx.moveTo(e.x + e.w * 0.30, top); ctx.lineTo(e.x + e.w * 0.38, top + (bottom - top) * 0.55); ctx.lineTo(e.x + e.w * 0.33, bottom); }
      if (dmg >= 2) { ctx.moveTo(e.x + e.w * 0.70, top); ctx.lineTo(e.x + e.w * 0.60, top + (bottom - top) * 0.5); ctx.lineTo(e.x + e.w * 0.68, bottom); ctx.moveTo(e.x + e.w * 0.38, top + (bottom - top) * 0.55); ctx.lineTo(e.x + e.w * 0.52, top + (bottom - top) * 0.7); }
      ctx.stroke();
    }
  }

  // 崩れた岩のかけら(下へ落ちながら消える)
  const debris = [];
  const seenCrumble = new WeakMap();
  function checkCrumble(s) {
    const ev = s.crumbleEvent;
    if (!ev || seenCrumble.get(s) === ev.n) return;
    seenCrumble.set(s, ev.n);
    for (let i = 0; i < 12; i++) {
      debris.push({ t0: performance.now(), x: ev.x + (i + 0.5) * (ev.w / 12), y: ev.y + ev.h / 2, vx: (i - 5.5) * 14, vy: 60 + (i % 3) * 40, size: 5 + (i % 3) * 2 });
    }
  }
  function drawDebris() {
    const now = performance.now();
    for (let i = debris.length - 1; i >= 0; i--) {
      const d = debris[i];
      const t = (now - d.t0) / 1000;
      if (t > 0.7) { debris.splice(i, 1); continue; }
      ctx.globalAlpha = 1 - t / 0.7;
      ctx.fillStyle = '#8b8190';
      ctx.fillRect(d.x + d.vx * t - d.size / 2, sy(d.y - d.vy * t - 500 * t * t) - d.size / 2, d.size, d.size);
    }
    ctx.globalAlpha = 1;
  }

  // 相手(影・ライバル)。半透明で、本物のキャラの後ろに描く。影は青、ライバルはピンク。
  // 画面の外にいるときは、上か下の端に「どちらにどれだけ離れているか」を出す。
  const OTHER_STYLE = {
    shadow: { label: '影',       fill: 'rgba(190,210,255,0.32)', line: 'rgba(190,210,255,0.75)', text: 'rgba(190,210,255,0.9)' },
    rival:  { label: 'ライバル', fill: 'rgba(255,150,190,0.34)', line: 'rgba(255,150,190,0.85)', text: 'rgba(255,170,200,0.95)' },
  };
  let curP = null;   // いま描いているステージの設定(体の傾きに使う)
  let chars = { me: 0, rival: 1 }; // 使うキャラの番号(自分・相手)
  function drawOther(o, alpha) {
    const sh = o.s;
    const st = OTHER_STYLE[o.kind];
    const hx = sh.prevX + (sh.x - sh.prevX) * alpha;
    const hy = sh.prevY + (sh.y - sh.prevY) * alpha;
    const y = sy(hy);
    if (y - SIZE > H) {
      text(`▼ ${st.label} ${Math.round(camY - hy)}px 下`, W / 2, H - 10, 13, st.text, 'center', true);
      return;
    }
    if (y < 0) {
      text(`▲ ${st.label} ${Math.round(hy - camY)}px 上`, W / 2, 24, 13, st.text, 'center', true);
      return;
    }
    // 影 = 自分のキャラが半透明(青い点線の枠つき) / ライバル = 相手のキャラ(白いふち)
    const now = performance.now();
    const isShadow = o.kind === 'shadow';
    ctx.globalAlpha = isShadow ? 0.42 : 0.92;
    getSkin(isShadow ? 'player' : 'rival', isShadow ? chars.me : chars.rival).draw(ctx, {
      x: hx, y, pose: poseOf(sh, now), tilt: tiltOf(sh, curP), gaze: gazeOf(sh, curP), outline: !isShadow,
    });
    ctx.globalAlpha = 1;
    if (isShadow) {
      ctx.strokeStyle = st.line;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(hx - SIZE / 2 + 1, y - SIZE + 1, SIZE - 2, SIZE - 2);
      ctx.setLineDash([]);
    }
    drawEffectLook(sh, hx, y, 1);
  }

  // アイテムの効果中の見た目(自分も相手も同じ): 高く跳べる=黄色い枠 / すり抜け=半透明
  // アイテム効果の見た目(体のまわりのオーラ)。
  //   高く跳べる = 黄色い炎のオーラ(下から上へ炎がゆらぐ) / ジャンプが低い = 赤紫のよどんだオーラ(下へ垂れる)
  // ヒント: 大きさは AURA.r(体からのはみ出し)・炎の数は AURA.flames、色は各 color を直す。
  const AURA = { r: 38, flames: 9, high: '255,205,60', low: '200,70,120' };
  function drawEffectLook(s, x, y, alpha, dimPass = true) {
    if (dimPass && isActive(s, 'pass')) {
      ctx.fillStyle = 'rgba(11,15,30,0.45)';
      ctx.fillRect(x - SIZE / 2, y - SIZE, SIZE, SIZE);
    }
    const t = s.step || 0, cy = y - 30;
    const glow = (rgb, a, r) => {                    // やわらかい光の玉
      const g = ctx.createRadialGradient(x, cy, 4, x, cy, r);
      g.addColorStop(0, `rgba(${rgb},${a})`); g.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = g; ctx.fillRect(x - r, cy - r, r * 2, r * 2);
    };
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = 'lighter';
    if (isActive(s, 'high')) {
      glow(AURA.high, 0.75 + 0.12 * Math.sin(t * 0.3), AURA.r + 6);
      for (let i = 0; i < AURA.flames; i++) {         // 炎: 体のまわりから上へ伸びて消える
        const ph = ((t * 0.045 + i / AURA.flames) % 1);       // 0→1 で下から上へ
        const fx = x + (i - (AURA.flames - 1) / 2) * 5 + Math.sin(t * 0.2 + i * 2) * 3;
        const fy = y - 2 - ph * 76, r = (1 - ph) * 10 + 2;
        ctx.fillStyle = `rgba(255,${Math.round(220 - ph * 110)},60,${(1 - ph) * 0.85})`;
        ctx.beginPath(); ctx.ellipse(fx, fy, r, r * 1.7, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
    if (isActive(s, 'low')) {
      glow(AURA.low, 0.7 + 0.12 * Math.sin(t * 0.25), AURA.r);
      for (let i = 0; i < 5; i++) {                   // よどみ: 上から下へ垂れる
        const ph = ((t * 0.03 + i / 5) % 1);
        const fx = x + (i - 2) * 7 + Math.sin(t * 0.15 + i) * 2;
        const fy = y - 60 + ph * 64;
        ctx.fillStyle = `rgba(${AURA.low},${(1 - ph) * 0.8})`;
        ctx.beginPath(); ctx.ellipse(fx, fy, 3.5, 7.5, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawWorld(state, p, py, px, showZones, other, alpha, clash = null) {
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
    if (isActive(state, 'pass')) ctx.globalAlpha = 0.35;   // すり抜け中は、ブロックをうすく見せる
    drawObstacles(p, state.step);
    ctx.globalAlpha = 1;
    drawItems(p, state.taken);
    drawOrbs(p, state.orbTaken);
    drawShurikens(state.shurikens);
    if (other && other.kind === 'rival') drawShurikens(other.s.shurikens);
    drawExtras(state.extras, state.step, true);                       // 自分に向けられた妨害
    if (other && other.kind === 'rival') drawExtras(other.s.extras, other.s.step, false); // 自分が出した妨害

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

    // 相手(本物のキャラより後ろ)
    if (other) drawOther(other, alpha);

    // ぶつかった演出(白い輪が広がり、火花が飛ぶ)
    if (clash) {
      const k = (performance.now() - clash.t0) / 450;
      const cx = clash.x, cy = sy(clash.y);
      ctx.strokeStyle = `rgba(255,255,255,${1 - k})`; ctx.lineWidth = 4 * (1 - k) + 1;
      ctx.beginPath(); ctx.arc(cx, cy, 14 + k * 46, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = `rgba(255,224,120,${1 - k})`;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.4, d = 10 + k * 40;
        ctx.fillRect(cx + Math.cos(a) * d - 2, cy + Math.sin(a) * d - 2, 4, 4);
      }
    }

    // キャラ(緑=タップ有効 / 橙=無効)
    const valid = state.onGround || (state.falling && state.fallSteps <= p.windowSteps);
    // 足元の光(緑=いまタップ有効 / 橙=無効)
    ctx.fillStyle = valid ? 'rgba(110,231,160,0.6)' : 'rgba(242,166,90,0.55)';
    ctx.beginPath(); ctx.ellipse(px, sy(py) + 1, 22, 6, 0, 0, Math.PI * 2); ctx.fill();
    if (isActive(state, 'pass')) ctx.globalAlpha = 0.55;     // すり抜け中は半透明
    if (state.step < state.hitCool && Math.floor(state.step / 4) % 2 === 0) ctx.globalAlpha = 0.4; // 手裏剣に当たった直後は点滅
    getSkin('player', chars.me).draw(ctx, { x: px, y: sy(py), pose: poseOf(state, performance.now()), tilt: tiltOf(state, p), gaze: gazeOf(state, p) });
    ctx.globalAlpha = 1;
    drawEffectLook(state, px, sy(py), 1, false);                  // 高く跳べる=黄色い枠 / ジャンプが低い=赤い点線の枠

    // 有効時間を絞っているとき: 残り時間のゲージ
    if (Number.isFinite(p.windowSteps) && state.falling) {
      const left = Math.max(0, 1 - state.fallSteps / p.windowSteps);
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.fillRect(px - 20, sy(py) + 4, 40, 4);
      ctx.fillStyle = valid ? COLOR.valid : '#ff7a7a';
      ctx.fillRect(px - 20, sy(py) + 4, 40 * left, 4);
    }
  }

  // タップの衝撃: 指で隠れないよう、指の外側(半径26px〜)に広がる輪を2つと、放射状の短い線を出す。
  //   IMPACT_MS の間に、ぱっと広がって消える。
  const IMPACT_MS = 450;
  const BURST_DIRS = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]);
  function drawMarkers(show) {
    if (!show) { markers.length = 0; return; }
    const now = performance.now();
    for (let i = markers.length - 1; i >= 0; i--) {
      const m = markers[i];
      const age = now - m.t;
      if (age > IMPACT_MS) { markers.splice(i, 1); continue; }
      const p = age / IMPACT_MS;
      const e = 1 - (1 - p) * (1 - p);              // 出だしが速い
      // 外側の輪
      ctx.strokeStyle = `rgba(255,255,255,${0.9 * (1 - p)})`;
      ctx.lineWidth = 4 - 3 * p;
      ctx.beginPath();
      ctx.arc(m.x, m.y, 26 + e * 44, 0, Math.PI * 2);
      ctx.stroke();
      // 内側の輪(少し遅れて出る)
      const p2 = Math.max(0, (age - 70) / (IMPACT_MS - 70));
      if (p2 > 0) {
        const e2 = 1 - (1 - p2) * (1 - p2);
        ctx.strokeStyle = `rgba(255,213,74,${0.8 * (1 - p2)})`;
        ctx.lineWidth = 3 - 2 * p2;
        ctx.beginPath();
        ctx.arc(m.x, m.y, 20 + e2 * 28, 0, Math.PI * 2);
        ctx.stroke();
      }
      // 放射状の線(指より外側から、外へ飛ぶ)
      ctx.lineCap = 'round';
      ctx.strokeStyle = `rgba(255,255,255,${0.9 * (1 - p)})`;
      ctx.lineWidth = 3 - 2 * p;
      ctx.beginPath();
      const r0 = 30 + e * 22;
      const r1 = r0 + 14 * (1 - p);
      for (const [dx, dy] of BURST_DIRS) {
        ctx.moveTo(m.x + dx * r0, m.y + dy * r0);
        ctx.lineTo(m.x + dx * r1, m.y + dy * r1);
      }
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

  // 練習モードの補助表示(出すかどうかは assist.js が決める。ここは描くだけ)
  // 一言は、指で隠れないよう、キャラの上(HUDの下)に出す。キャラの足元は画面の約224px、頭は約192px。
  const MSG_Y = PLAYER_SCREEN_Y - SIZE - 36;
  function drawAssist(a, state, p, showMsg = true) {
    if (!a) return;
    if (a.wall) {                                    // 壁の外側の帯を点滅
      const k = 0.2 + 0.18 * Math.sin(performance.now() / 160);
      ctx.fillStyle = `rgba(255,213,74,${k})`;
      if (a.wall === 'L') ctx.fillRect(0, 0, p.lineL, H);
      else ctx.fillRect(p.lineR, 0, W - p.lineR, H);
    }
    if (a.ring) drawTapHint(state.x, sy(state.y), '今タップ!', true);
    if (a.msg && showMsg) {                          // 一言(説明画面のデモでは、文章が別にあるので出さない)
      ctx.fillStyle = 'rgba(8,10,20,0.78)';
      ctx.beginPath();
      ctx.roundRect(20, MSG_Y - 20, W - 40, 34, 10);
      ctx.fill();
      text(a.msg, W / 2, MSG_Y + 4, 16, '#ffd54a', 'center', true);
    }
  }

  // 妨害ゲージ(自分=水色、相手=ピンク)。満タンのときは黄色く点滅する。v は 0〜1。
  // ミニマップ(右端の縦長のコース図)。下=スタート、上=ゴール。相手が画面の外にいても、どこにいるか分かる。
  //   赤の短い線=固定ブロック / 橙=動くブロック / 黄=自分 / 水色(影)・ピンク(ライバル)=相手 / 白い枠=いまの画面の範囲
  const MM = { x: W - 24, y: 64, w: 14, h: 380 };
  function drawMinimap(state, p, other, py) {
    const yOf = (wy) => MM.y + MM.h - Math.min(1, Math.max(0, wy / p.stageHeight)) * MM.h;
    const xOf = (wx) => MM.x + 2 + Math.min(1, Math.max(0, (wx - p.lineL) / (p.lineR - p.lineL))) * (MM.w - 4);
    ctx.fillStyle = 'rgba(8,10,20,0.55)';
    ctx.fillRect(MM.x, MM.y, MM.w, MM.h);
    for (const o of p.obstacles) {
      ctx.fillStyle = o.kind === 'move' ? '#ff9a3c' : '#ff5a7a';
      ctx.fillRect(MM.x + 1, yOf(o.y), MM.w - 2, 2);
    }
    p.items.forEach((it, i) => {                     // アイテム(取ったら消える)
      if (state.taken.includes(i)) return;
      ctx.fillStyle = ITEM_STYLE[it.kind].color;
      ctx.fillRect(xOf(it.x) - 1, yOf(it.y) - 1, 3, 3);
    });
    ctx.fillStyle = '#ffd54a';                       // ゴールの線
    ctx.fillRect(MM.x - 2, MM.y, MM.w + 4, 2);
    // いまの画面の範囲
    const top = yOf(camY + PLAYER_SCREEN_Y);
    const bottom = yOf(camY - (H - PLAYER_SCREEN_Y));
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 1;
    ctx.strokeRect(MM.x + 0.5, top + 0.5, MM.w - 1, Math.max(2, bottom - top));
    const dot = (wy, wx, color, r) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(xOf(wx), yOf(wy), r, 0, Math.PI * 2);
      ctx.fill();
    };
    if (other) dot(other.s.y, other.s.x, OTHER_STYLE[other.kind].text, 4);
    dot(py, state.x, '#ffd54a', 4);
  }

  function drawHud(state, p, other) {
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
    let ey = 142;                                     // 効果中のアイテム(残り秒数)
    for (const kind of ['high', 'pass', 'low']) {
      if (!isActive(state, kind)) continue;
      const left = (state.effects[kind] - state.step) * STEP;
      text(`${EFFECT_NAME[kind]} ${left.toFixed(1)}秒`, 10, ey, 14, kind === 'low' ? '#ff9a9a' : ITEM_STYLE[kind].color, 'left', true);
      ey += 18;
    }
    if (other) {                                     // 相手との高さの差(+ならリード)
      const diff = Math.round(state.y - other.s.y);
      text(`${OTHER_STYLE[other.kind].label}との差 ${diff >= 0 ? '+' : ''}${diff}px`, 10, 126, 13, diff >= 0 ? '#6fe7a6' : '#ff9a9a');
    }
  }

  // 地面にいるときの案内: キャラの真下で、輪と「↑」が点滅して「ここをタップ」と促す
  // 「ここをタップ」の案内(キャラの下で、輪と↑が点滅する)。地面での案内と、練習の「今タップ!」で共通。
  function drawTapHint(fx, fy, label, labelAbove = false) {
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
    // 文字は、指で隠れないよう、必要ならキャラの上に出す
    if (labelAbove) text(label, fx, fy - SIZE - 10, 16, '#ffd54a', 'center', true);
    else text(label, fx, fy + 138, 16, '#ffd54a', 'center', true);
  }

  function drawReady(state, stageHint) {
    drawTapHint(state.x, sy(0), 'ここをタップ');

    const y = H * 0.62;
    text('キャラの下をタップでスタート', W / 2, y, 20, '#fff', 'center', true);
    text('落下に入ったら、もう一度タップ', W / 2, y + 28, 14, '#fff', 'center');
    text('真下=真上へ / 左下=右上へ / 右下=左上へ', W / 2, y + 50, 13, '#ffd54a', 'center');
    text('緑=いまタップ有効 / 橙=無効', W / 2, y + 72, 13, '#cfd6e6', 'center');
    text('右上の「調整」で数値を変えられます', W / 2, y + 94, 13, '#cfd6e6', 'center');
    if (stageHint) {                                 // 障害物のあるステージの説明
      text('赤いブロック: 上昇中だけ当たる(落下中は通り抜け)', W / 2, y + 116, 12, '#ff9fb2', 'center');
    }
    if (stageHint === 'all') {
      text('橙のブロック: 左右に動く(上に乗れる)', W / 2, y + 134, 12, '#ffcf8a', 'center');
      text('丸いアイテム: 高=高く跳ぶ 遅=相手を低く 妨=岩を出す 罠=自分が低く', W / 2, y + 152, 12, '#ffd54a', 'center');
    }
  }

  // ボタン。primary=true は黄色の塗り(おすすめ)、false は枠だけ。
  function drawButton(b, label, primary) {
    const pulse = primary ? 1 + Math.sin(performance.now() / 300) * 0.03 : 1; // おすすめだけ、ゆっくり脈打つ
    ctx.save();
    ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
    ctx.scale(pulse, pulse);
    ctx.beginPath();
    ctx.roundRect(-b.w / 2, -b.h / 2, b.w, b.h, 14);
    if (primary) {
      ctx.fillStyle = '#ffd54a';
      ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(8,10,20,0.6)';
      ctx.fill();
      ctx.strokeStyle = '#ffd54a';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
    text(label, b.x + b.w / 2, b.y + b.h / 2 + 8, 22, primary ? '#1b1f2e' : '#ffd54a', 'center', true);
  }

  // 小さめの枠ボタン(タイトルの相手切り替え用)
  function drawSmallButton(b, label) {
    ctx.fillStyle = 'rgba(8,10,20,0.6)';
    ctx.beginPath();
    ctx.roundRect(b.x, b.y, b.w, b.h, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    text(label, b.x + b.w / 2, b.y + b.h / 2 + 5, 14, '#fff', 'center');
  }

  // タイトル画面: 後ろで自動プレイのデモが動く。初めて(practiced=false)は「練習」を、2回目以降は「スタート」を目立たせる。
  function drawTitle(practiced, opponent, stage, me, rival) {
    ctx.fillStyle = 'rgba(8,10,20,0.42)';
    ctx.fillRect(0, 0, W, H);
    text('JUMP CLIMB', W / 2, 120, 36, '#fff', 'center', true);
    text('落下中にタップして、空中ジャンプで上へ', W / 2, 152, 14, '#cfd6e6', 'center');
    drawButton(BUTTONS.practice, '練習', !practiced);
    drawButton(BUTTONS.start, 'スタート', practiced);
    drawSmallButton(BUTTONS.opponent, `モード: ${OPPONENTS[opponent].short}  ▶`);
    if (opponent <= 1) drawSmallButton(BUTTONS.stage, `ステージ: ${stage ? '赤ブロックあり' : '障害物なし'}  ▶`);
    drawSmallButton(BUTTONS.chara, `キャラ: ${CHARACTERS[me].name} vs ${rival === RANDOM_CHOICE ? '？' : CHARACTERS[rival].name}  ▶`);
    if (!practiced) text('はじめての方は「練習」から', W / 2, 178, 14, '#ffd54a', 'center', true);
  }

  // キャラ選択: 四角い枠に、顔と上半身が見える。自分(上の段)と相手(下の段。右端の「？」はランダム)を選ぶ。
  function drawSelect(me, rival) {
    ctx.fillStyle = 'rgba(8,10,20,0.78)';
    ctx.fillRect(0, 0, W, H);
    text('キャラをえらぶ', W / 2, 52, 24, '#fff', 'center', true);
    const row = (label, r, sel, withRandom) => {
      text(label, 12, CARD.y[r] - 12, 14, '#ffd54a', 'left', true);
      const n = withRandom ? CHARACTERS.length + 1 : CHARACTERS.length;
      for (let i = 0; i < n; i++) {
        const b = cardRect(r, i), on = i === sel, q = i === RANDOM_CHOICE;
        ctx.save();
        ctx.beginPath(); ctx.roundRect(b.x, b.y, b.w, b.h, 8); ctx.clip();
        const g = ctx.createLinearGradient(0, b.y, 0, b.y + b.h);
        g.addColorStop(0, q ? '#2a3358' : '#34406e'); g.addColorStop(1, '#1c2442');
        ctx.fillStyle = g; ctx.fillRect(b.x, b.y, b.w, b.h);
        if (q) text('?', b.x + b.w / 2, b.y + 62, 42, '#8f9cc8', 'center');
        else drawPortrait(ctx, i, b.x + b.w / 2, b.y + b.h + 2, 1.5);
        ctx.restore();
        ctx.lineWidth = on ? 3 : 1.5; ctx.strokeStyle = on ? '#ffd54a' : '#56658f';
        ctx.beginPath(); ctx.roundRect(b.x, b.y, b.w, b.h, 8); ctx.stroke();
        text(q ? 'ランダム' : CHARACTERS[i].name, b.x + b.w / 2, b.y + b.h + 16, 11, on ? '#ffd54a' : '#cfd6e8', 'center');
      }
    };
    row('じぶん', 0, me, false);
    row('あいて', 1, rival, true);
    const skill = (i) => (i === RANDOM_CHOICE ? '毎回ランダム' : `必殺技「${SKILL_NAME[CHARACTERS[i].skill]}」`);
    text(`じぶん: ${charName(me)}  ${skill(me)}`, W / 2, 440, 13, '#cfd6e8', 'center');
    text(`あいて: ${charName(rival)}  ${skill(rival)}`, W / 2, 462, 13, '#cfd6e8', 'center');
    text('※ 必殺技は、バトルのときだけ使う(お姫様・ロボットは仮)', W / 2, 492, 11, '#8f9cc8', 'center');
    drawButton(BUTTONS.selectDone, '決定', true);
  }

  // 練習メニュー: 見たい説明を選ぶ。後ろでは、基本のデモが動く。
  function drawMenu(practiced) {
    ctx.fillStyle = 'rgba(8,10,20,0.62)';
    ctx.fillRect(0, 0, W, H);
    text('練習モード', W / 2, 96, 28, '#fff', 'center', true);
    text('見たい説明を選んでください', W / 2, 130, 14, '#cfd6e6', 'center');
    drawButton(BUTTONS.menuBasic, '基本の操作', !practiced);
    drawButton(BUTTONS.menuTA, 'タイムアタック', false);
    drawButton(BUTTONS.menuBattle, 'バトル(アイテム)', false);
    drawSmallButton(BUTTONS.menuFree, '説明なしで練習する');
    drawSmallButton(BUTTONS.menuBack, '◀ タイトルへ');
    if (!practiced) text('はじめての方は「基本の操作」から', W / 2, 168, 13, '#ffd54a', 'center', true);
  }

  // 説明画面: 後ろで、その場面のデモが動く。下に説明と「次へ」。
  function drawTutorial(lessonKey, step) {
    const lesson = LESSONS[lessonKey];
    const t = lesson.pages[step];
    const last = step === lesson.pages.length - 1;
    ctx.fillStyle = 'rgba(8,10,20,0.35)';
    ctx.fillRect(0, 0, W, H);
    text(`${lesson.name}  ${step + 1} / ${lesson.pages.length}`, W / 2, 62, 13, '#cfd6e6', 'center');
    text(t.title, W / 2, 98, 22, '#fff', 'center', true);
    ctx.fillStyle = 'rgba(8,10,20,0.72)';
    ctx.fillRect(24, 384, W - 48, 122);
    t.lines.forEach((line, i) => text(line, W / 2, 410 + i * 26, 15, '#fff', 'center', i === 0));
    drawButton(BUTTONS.next, last ? (lessonKey === 'basic' ? '練習する' : 'メニューへ') : '次へ', true);
    text(lessonKey === 'basic' ? 'とばして練習へ' : 'メニューへもどる', W / 2, BUTTONS.skip.y + 20, 14, '#cfd6e6', 'center');
  }

  function drawResult(result) {
    ctx.fillStyle = 'rgba(8,10,20,0.78)';
    ctx.fillRect(0, 0, W, H);
    const x = W / 2;
    if (result.lost) {                               // ライバルが先にゴールした
      text('LOSE...', x, 190, 34, '#ff9a9a', 'center', true);
      text('ライバルが先にゴール!', x, 240, 20, '#fff', 'center', true);
      text(`ゴールまで あと ${result.remain} px`, x, 270, 15, '#cfd6e6', 'center');
      text(`経過 ${result.time.toFixed(2)} 秒 / ジャンプ ${result.jumps} 回`, x, 300, 15, '#fff', 'center');
      if (result.canRetry) text('タップでリトライ', x, 420, 20, '#fff', 'center', true);
      return;
    }
    text(result.practice ? '練習クリア!' : 'CLEAR!', x, 190, 34, '#ffd54a', 'center', true);
    text(`タイム ${result.time.toFixed(2)} 秒`, x, 240, 24, '#fff', 'center', true);
    if (result.practice) text('練習では、ベストは記録されません', x, 270, 14, '#cfd6e6', 'center');
    else if (result.unranked) text('バトルでは、ベストは記録されません', x, 270, 14, '#cfd6e6', 'center');
    else text(result.isBest ? 'ベスト更新!' : `ベスト ${result.best.toFixed(2)} 秒`, x, 270, 15, '#ffd54a', 'center');
    if (result.versus) {                             // 相手との勝ち負け
      const v = result.versus;
      const msg = v.won ? `${v.label}に勝ち!` : `${v.label}に負け(+${v.diff.toFixed(2)}秒)`;
      text(msg, x, 296, 18, v.won ? '#6fe7a6' : '#ff9a9a', 'center', true);
    }
    text(`ジャンプ ${result.jumps} 回`, x, 322, 15, '#fff', 'center');
    text(`平均タップ遅れ ${result.avgLateMs}ms`, x, 344, 15, latenessColor(result.avgLateMs), 'center');
    text('(100ms以内ならリズム良好)', x, 364, 12, '#cfd6e6', 'center');
    if (result.canRetry) text('タップでリトライ', x, 420, 20, '#fff', 'center', true);
    if (result.practice && result.canRetry) {
      drawButton(BUTTONS.toStart, '本番へ', true);
      drawSmallButton(BUTTONS.toMenu, '練習メニューへ');
    }
  }

  // 1フレーム描く。alpha = 「次のステップまでどれだけ進んだか」(0〜1)で、動きを滑らかにする。
  function draw({ state, p, alpha, frameDt, result, showZones, showMarkers, showWind, overlay = null, assist = null, other = null, stageHint = null, minimap = false, notice = null, clash = null, camFocus = null, chars: charsIn = { me: 0, rival: 1 } }) {
    chars = charsIn;
    curP = p;
    const py = state.prevY + (state.y - state.prevY) * alpha;
    const px = state.prevX + (state.x - state.prevX) * alpha;
    camY += ((camFocus ?? py) - camY) * (1 - Math.exp(-frameDt * 12)); // カメラはなめらかに追従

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
    drawWorld(state, p, py, px, showZones, other, alpha, clash);
    checkCrumble(state);
    if (other && other.kind === 'rival') checkCrumble(other.s);
    drawDebris();
    drawGust(state, 0, 0, true);
    drawShurikenWarn(state);
    if (other && other.kind === 'rival') drawGust(other.s, other.s.x, sy(other.s.y) - 20, false);
    drawMarkers(showMarkers || overlay !== null); // タイトル・説明のデモでは、タップの衝撃を必ず見せる
    drawWind();
    drawRejects();
    drawAssist(assist, state, p, overlay === null);
    if (overlay) {
      if (overlay.type === 'title') drawTitle(overlay.practiced, overlay.opponent, overlay.stage, overlay.me, overlay.rival);
      else if (overlay.type === 'select') drawSelect(overlay.me, overlay.rival);
      else if (overlay.type === 'menu') drawMenu(overlay.practiced);
      else drawTutorial(overlay.lesson, overlay.step);
      return;
    }
    drawHud(state, p, other);
    if (minimap) drawMinimap(state, p, other, py);
    if (minimap && p.orbs.length) drawOrbGauge(state, other);
    if (notice) text(notice.text, W / 2, H - 22, 16, notice.bad ? '#ff9a9a' : '#ffd54a', 'center', true);
    if (state.phase === 'ready') drawReady(state, stageHint);
    if (result) drawResult(result);
  }

  return { toLogical, addMarker, snapCamera, draw };
}
