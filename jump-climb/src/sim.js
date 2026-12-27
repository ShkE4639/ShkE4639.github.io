// sim.js — ゲームの「計算」だけを担当する(描画・DOM・時刻には一切触らない)。
//
// 再現性のためのルール(同じ入力から同じ結果を得るために守る):
//   1. 時間は「ステップ数」だけで進める(performance.now() や Date.now() を使わない)
//   2. 乱数は使わない(必要になったら seed つきのものを使う)
//   3. 四則演算だけ使う(Math.sin など三角関数は端末差が出うるので避ける)
//   4. 入力は step() の引数で受け取る。同じ入力を同じステップに与えれば同じ結果になる
//
// 座標: y は「地面からの高さ」で、上が +。x は画面の横位置(0〜360)で、右が +。
//       描画側で上下を反転する。画面の横幅=世界の横幅なので、タップの x がそのまま使える。

import { STEP, WORLD } from './config.js';
import { buildObstacles, blockX, buildItems, buildOrbs } from './stage.js';

const EPS = 1e-9;

// 調整パネルの値(values)から、シミュレーション用の値を計算する。
// 「高さ H」と「頂点までの時間 T」を決めると、重力と初速は自動で決まる:
//   g = 2H / T²,  v0 = 2H / T
export function deriveParams(values) {
  const H = values.jumpHeight;
  const T = values.apexTime;
  const g = (2 * H) / (T * T);
  const half = WORLD.playerSize / 2;
  // useObstacles: 0=障害物なし / 1=すべて(赤・橙のブロックとアイテム。バトル) / 2=赤い固定ブロックだけ(タイムアタックの「赤ブロック」ステージ)
  const obstacles = values.useObstacles >= 1
    ? buildObstacles(values.wallInset, WORLD.width - values.wallInset)
        .filter((o) => o.y < values.stageHeight && (values.useObstacles === 1 || o.kind === 'fixed'))
    : [];
  const itemsList = values.useObstacles === 1
    ? buildItems(values.itemSeed ?? 1, values.stageHeight, obstacles, values.wallInset, WORLD.width - values.wallInset)
    : [];      // アイテムの配置は itemSeed で決まる(main.js が走るたびに新しい値を渡す)
  return {
    g,
    gFall: g * values.fallGravityMult,
    v0: (2 * H) / T,
    maxFall: 1000,
    bufferSteps: values.bufferSteps,
    windowSteps: values.fallWindowSec > 0 ? Math.round(values.fallWindowSec / STEP) : Infinity,
    stageHeight: values.stageHeight,
    // 斜めジャンプ
    deadZone: values.deadZone,
    maxZone: Math.max(values.maxZone, values.deadZone + 10), // 不感帯より必ず広くする
    sideSpeed: values.sideSpeed,
    sideLoss: values.sideJumpLoss,
    // 左右の境界線(キャラはこの内側だけ動ける。線より外側のタップは最大の斜め)
    lineL: values.wallInset,
    lineR: WORLD.width - values.wallInset,
    // 「下だけタップ有効」: キャラの足元の画面位置(これより上のタップは無視する)。1=有効
    onlyBelow: values.onlyBelowTap === 1,
    tapLineY: WORLD.height * WORLD.playerScreenYRatio,
    // 障害物(ステージの高さより上にあるものは使わない)
    obstacles,
    items: itemsList,      // アイテムの配置は itemSeed で決まる(main.js が走るたびに新しい値を渡す)
    orbs: values.useObstacles === 1                // 光る玉(バトルだけ)
      ? buildOrbs(values.itemSeed ?? 1, values.stageHeight, obstacles, itemsList, values.wallInset, WORLD.width - values.wallInset)
      : [],
    xMin: values.wallInset + half,                 // キャラの端が境界線に触れる位置
    xMax: WORLD.width - values.wallInset - half,
  };
}

// タップ位置とキャラの横位置から、斜めの強さ(-1〜+1)を求める。
// 0=真下(大ジャンプ)、+1=キャラの右下を最大にタップ、-1=左下を最大にタップ。
// 跳ぶ向きはタップと反対側(左下をタップ→右上へ、右下をタップ→左上へ)。
//
// 左右の境界線(画面の端から wallInset の位置)より外側をタップしたときは、
// キャラの位置に関係なく、常に最大の斜めになる(端ぴったりは指で押しづらいので、その代わり)。
// 境界線の内側のタップは、キャラとのずれ(dx)で強さが決まる。
//   dx: タップのx − キャラのx、x: キャラの横位置
export function tiltFromDx(dx, p, x) {
  const tapX = x + dx;
  if (tapX < p.lineL) return -1;
  if (tapX > p.lineR) return 1;
  let n = (Math.abs(dx) - p.deadZone) / (p.maxZone - p.deadZone);
  if (n < 0) n = 0;
  if (n > 1) n = 1;
  if (n === 0) return 0; // -0 にならないようにする
  return dx < 0 ? -n : n;
}

export function createState() {
  return {
    step: 0,
    phase: 'ready',      // 'ready'(最初のタップ待ち) → 'running' → 'cleared'
    startStep: 0,
    finishStep: 0,
    cleared: false,
    x: WORLD.width / 2,
    prevX: WORLD.width / 2, // 描画の補間用(前のステップの x)
    vx: 0,
    y: 0,
    prevY: 0,            // 描画の補間用(前のステップの y)
    vy: 0,
    onGround: true,
    falling: false,      // 頂点を過ぎたか
    fallSteps: 0,        // 頂点を過ぎてから何ステップ経ったか(=タップの遅れ)
    pending: null,       // 上昇中に押された先行入力 { age, x }
    jumps: 0,
    lastLateness: null,  // 直前のタップの遅れ(秒)。地面からのジャンプは null
    latenessSum: 0,
    latenessCount: 0,
    lastJumpY: null,
    lastGain: null,      // 直前のジャンプからの上昇量(px)
    lastTilt: null,      // 直前のジャンプの斜めの強さ(-1〜+1)
    jumpEvent: null,     // 直前のジャンプの情報(演出用)
    crumbleCount: 0,     // 妨害ブロックが崩れた回数
    crumbleEvent: null,  // 直前に崩れたブロック { n, x, y, w, h }(音・演出用)
    extras: [],          // 妨害で出たブロック { x, y, w, h, solidAt, dieAt }(solidAt のステップから当たる。dieAt で消える)
    interfered: 0,       // 妨害を受けた回数(0 でなければ、この run のタイムは普通の記録として扱わない)
    bumps: 0,            // ブロックに頭をぶつけた回数(効果音用)
    rejects: 0,          // 「上すぎて無視したタップ」の回数
    rejectEvent: null,   // 直前に無視したタップ { n, x, y }(演出用)
    taken: [],           // 取られたアイテム(p.items の番号。相手と共有することがある)
    itemCount: 0,        // 自分が取った数
    effects: { high: 0, pass: 0, low: 0 }, // 効果が切れるステップ(いまのステップより大きければ効果中)
    itemEvent: null,     // 直前に取ったアイテム { n, kind }(音・演出用)
    orbTaken: [],        // 取られた光る玉(p.orbs の番号。相手と共有する)
    orbs: 0,             // いま持っている玉の数(ORB.need になると必殺技が出て 0 に戻る)
    orbEvent: null,      // 直前に玉を取ったときの { n }(音・演出用)
    gap: 0,              // 相手との差(相手の高さ − 自分の高さ。正なら自分が遅れている)。main.js が毎ステップ入れる
    skillCount: 0,       // 必殺技を出した回数
    skillEvent: null,    // 直前に出した必殺技 { n, power, steps }(相手へ渡す・演出用)
    shurikens: [],       // 降っている手裏剣 { x, y(予告のあいだは null), spawn }
    hitCool: 0,          // このステップまでは、手裏剣に当たらない
    hitCount: 0,         // 手裏剣に当たった回数
    hitEvent: null,      // 直前に当たったときの { n }(音・演出用)
    skill: null,         // 自分が受けている必殺技 { kind, until, power }(until のステップまで)
    ride: null,          // 乗っている動くブロック(なければ null)。乗っている間は onGround=true として扱う
    maxY: 0,
  };
}

// 自分と相手がぶつかったときのはじき(バトル)。重なったら、お互いを横へはじく。上にいるほうは軽く跳ねる。
//   vx=はじかれる横の速さ(px/秒。空中ならその跳びの間ずっと続く) slide=地面にいるときにすぐ動く距離(px) hop=上にいるほうの跳ねる速さ(px/秒) cooldown=続けて当たらない間隔(ステップ)
export const CLASH = { vx: 190, slide: 14, hop: 260, cooldown: 24 };
export function clashing(a, b) {
  const size = WORLD.playerSize;
  return Math.abs(a.x - b.x) < size && Math.abs(a.y - b.y) < size;
}
// s を、向き dir(+1=右 / -1=左)へはじく。upper=true なら上へも跳ねる。
export function knock(s, p, dir, upper) {
  s.vx = dir * CLASH.vx;
  if (s.onGround) {
    s.x = Math.min(p.xMax, Math.max(p.xMin, s.x + dir * CLASH.slide));
    if (s.ride) s.ride = null;                // 動くブロックの上でも、はじかれたら離れる
  }
  if (upper && !s.onGround && s.vy < CLASH.hop) s.vy = CLASH.hop;
}

// アイテム。highSide=「高く跳べる」中の横速度の倍率(高く跳ぶと空中が長くなり、横に進みすぎて壁に当たるため、下げて釣り合わせる。0.8≒1/1.25で、1回の横移動が普段と同じ) durationSteps=効果の長さ(ステップ。60=1秒) highBoost/lowBoost=ジャンプの初速の倍率(高さは約その2乗) radius=取れる範囲(px)
// 光る玉と必殺技。need=必殺技に必要な玉の数 radius=玉を取れる範囲(px) helpRadius=遅れているときの範囲 helpGap=「遅れている」とみなす差(px)
// skillSteps=必殺技の基本の長さ(ステップ。300=5秒)。長さは差で変わる: power = 1 + 差×perPx を powerMin〜powerMax に収める
//   (差が大きいほど長く・強く、リードしているときは短く・弱く。マリオカートの順位による調整と同じ考え方)
export const ORB = { need: 3, radius: 22, helpRadius: 40, helpGap: 100, skillSteps: 300, perPx: 1 / 1000, powerMin: 0.7, powerMax: 1.3 };
export function skillPower(gap) {
  return Math.max(ORB.powerMin, Math.min(ORB.powerMax, 1 + gap * ORB.perPx));
}
export function skillActive(s, kind) {
  return !!s.skill && s.skill.until > s.step && (!kind || s.skill.kind === kind);
}
// 必殺技を受ける(相手が出した)。kind は 'wind'(強風) か 'shuriken'(手裏剣)。長さ・強さは出した側の power で決まる
export function sendSkill(kind, target, ev) {
  // start=始まりのステップ dir0=風の最初の向き(+1=右 / -1=左。出すたびに交互)
  target.skill = { kind, start: target.step, until: target.step + ev.steps, power: ev.power, dir0: ev.n % 2 ? 1 : -1 };
}

// 強風(旅人の必殺技)。空中にいる間、ずっと横へ流される。壁際でも効く(風上へは進みにくく、風下へは進みすぎる)。
//   speed=風の速さ(px/秒。power 倍される。普通のジャンプの横速度 220 に対し、逆向きだと 約130・同じ向きだと 約310)
//   upMul=ジャンプの初速の倍率(1に近いほど弱い。power で強さが変わる) period=風向きが入れ替わる間隔(ステップ) ramp=入れ替わるのにかける時間(ステップ)
export const WIND = { speed: 90, upMul: 0.9, period: 180, ramp: 30 };
// いまの風(px/秒。正=右へ)。強風を受けていなければ 0
export function windNow(s) {
  if (!skillActive(s, 'wind')) return 0;
  const k = s.skill, t = s.step - k.start;
  const phase = Math.floor(t / WIND.period), frac = t - phase * WIND.period;
  const dirOf = (ph) => (ph % 2 === 0 ? k.dir0 : -k.dir0);
  let dir = dirOf(phase);
  if (phase > 0 && frac < WIND.ramp) dir = dirOf(phase - 1) + (dirOf(phase) - dirOf(phase - 1)) * (frac / WIND.ramp);  // ゆっくり向きが変わる
  return dir * WIND.speed * k.power;
}
// 手裏剣(忍者の必殺技)。受けた側の頭の上から、手裏剣が降ってくる。使った側には当たらない。
//   interval=何ステップごとに降らせるか(power が大きいほど密) warn=降りはじめる前の予告のステップ数(画面の上に印が出る)
//   speed=落ちる速さ(px/秒) spawnUp=降りはじめの高さ(自分の足元からの px) r=手裏剣の大きさ(半径 px)
//   fall=当たったときに下へはじかれる速さ(px/秒。上昇中は止まって落ちる) cool=当たったあと、続けて当たらない時間(ステップ)
//   aimed=1回に降る数のうち、プレイヤーの近くを狙うもの(残りは、ばらばらの場所)
export const SHURIKEN = { interval: 42, warn: 30, speed: 260, spawnUp: 330, r: 10, fall: 260, cool: 60, volley: 2, aimedSpread: 50 };
// 小さな決まった乱数(a, b から 0〜1)。sim は乱数を使わない決まりなので、同じ入力から同じ値が出る式にしている
function hash01(a, b) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}
function stepShurikens(s, p) {
  const k = s.skill;
  const on = skillActive(s, 'shuriken');
  if (on) {
    const t = s.step - k.start - 1;                          // 受けた次のステップが 0
    if (t >= 0 && t % SHURIKEN.interval === 0) {                       // 予告つきで、まとめて降らせる
      const n = Math.floor(t / SHURIKEN.interval);
      const count = Math.max(1, Math.round(SHURIKEN.volley * k.power));
      for (let i = 0; i < count; i++) {
        const r = hash01(k.start + n * 7, i + 1);
        const x = i === 0
          ? s.x + (r * 2 - 1) * SHURIKEN.aimedSpread          // 1つ目: いまの位置のまわり(よけさせる)
          : p.xMin + r * (p.xMax - p.xMin);                    // 残り: ばらばら
        s.shurikens.push({ x: Math.min(p.xMax, Math.max(p.xMin, x)), y: null, spawn: s.step + SHURIKEN.warn });
      }
    }
  }
  const half = WORLD.playerSize / 2;
  for (let i = s.shurikens.length - 1; i >= 0; i--) {
    const h = s.shurikens[i];
    if (h.y === null) {
      if (s.step < h.spawn) continue;
      h.y = s.y + SHURIKEN.spawnUp;                          // 予告が終わったら、頭の上から降りはじめる
    } else {
      h.y -= SHURIKEN.speed * STEP;
    }
    if (h.y < s.y - 260) { s.shurikens.splice(i, 1); continue; }
    if (s.onGround || s.step < s.hitCool) continue;           // 地面にいるとき・当たった直後は、当たらない
    if (Math.abs(h.x - s.x) < half + SHURIKEN.r && Math.abs(h.y - (s.y + half)) < half + SHURIKEN.r) {
      s.shurikens.splice(i, 1);
      s.hitCool = s.step + SHURIKEN.cool;
      s.hitCount++;
      s.hitEvent = { n: s.hitCount };
      if (s.vy > -SHURIKEN.fall) s.vy = -SHURIKEN.fall;      // 上昇は止まって、落ちる
    }
  }
}
export const ITEM = { durationSteps: 480, highBoost: 1.25, highSide: 0.8, lowBoost: 0.8, radius: 18 };
export const isActive = (s, kind) => s.effects[kind] > s.step;

// アイテムを取る判定(キャラの四角と、アイテムの円が重なったら取る)
// 効果が切れるまで、次のアイテムは取れない(通っても、そのまま通り抜ける。アイテムも消えない)。
// s.taken は、自分と相手で同じ配列を共有できる(main.js)。先に取ったほうのものになり、取られたアイテムは両方から消える。
const SELF_EFFECT = { high: 'high', pass: 'pass', bad: 'low' };   // アイテムの種類 → 自分に出る効果

// 取ったアイテムを相手に渡す(slow=相手のジャンプが低くなる / block=相手の頭の上にブロック)。self に効くものは何もしない。
export function sendItem(kind, target, p) {
  if (kind === 'slow') target.effects.low = target.step + ITEM.durationSteps;
  else if (kind === 'block') addInterference(target, p);
}

function pickItems(s, p) {
  if (isActive(s, 'high') || isActive(s, 'pass') || isActive(s, 'low')) return;
  const half = WORLD.playerSize / 2;
  const cy = s.y + half;
  for (let i = 0; i < p.items.length; i++) {
    if (s.taken.includes(i)) continue;
    const it = p.items[i];
    const dx = Math.max(0, Math.abs(it.x - s.x) - half);
    const dy = Math.max(0, Math.abs(it.y - cy) - half);
    if (dx * dx + dy * dy <= ITEM.radius * ITEM.radius) {
      s.taken.push(i);
      const own = SELF_EFFECT[it.kind];          // 自分に効くアイテムは、ここで効果を始める(slow・block は、相手に渡す。main.js)
      if (own) s.effects[own] = s.step + ITEM.durationSteps;
      s.itemCount++;
      s.itemEvent = { n: s.itemCount, kind: it.kind };
      return;                                  // 1つ取ったら、このステップはここまで
    }
  }
}

function pickOrbs(s, p) {
  const half = WORLD.playerSize / 2;
  const cy = s.y + half;
  const r = s.gap >= ORB.helpGap ? ORB.helpRadius : ORB.radius;      // 遅れているときは、少し離れていても取れる
  for (let i = 0; i < p.orbs.length; i++) {
    if (s.orbTaken.includes(i)) continue;
    const o = p.orbs[i];
    const dx = Math.max(0, Math.abs(o.x - s.x) - half);
    const dy = Math.max(0, Math.abs(o.y - cy) - half);
    if (dx * dx + dy * dy <= r * r) {
      s.orbTaken.push(i);
      s.orbs++;
      s.orbEvent = { n: s.orbEvent ? s.orbEvent.n + 1 : 1 };
      if (s.orbs >= ORB.need) {
        s.orbs = 0;
        s.skillCount++;
        const power = skillPower(s.gap);
        s.skillEvent = { n: s.skillCount, power, steps: Math.round(ORB.skillSteps * power) };
      }
      return;
    }
  }
}

function canJump(s, p) {
  return s.onGround || (s.falling && s.fallSteps <= p.windowSteps);
}

// ジャンプする。tapX は「そのタップの横位置」。キャラとのずれで斜めの強さが決まる。
function doJump(s, p, tapX, tapY, tiltIn) {
  if (!s.onGround) {
    s.lastLateness = s.fallSteps * STEP;
    s.latenessSum += s.lastLateness;
    s.latenessCount++;
    if (s.lastJumpY !== null) s.lastGain = s.y - s.lastJumpY;
  }
  const tilt = tiltIn ?? tiltFromDx(tapX - s.x, p, s.x);
  const n = tilt < 0 ? -tilt : tilt;
  s.lastJumpY = s.y;
  s.lastTilt = tilt;
  s.vy = p.v0 * (1 - p.sideLoss * n) * (skillActive(s, 'wind') ? 1 - (1 - WIND.upMul) * s.skill.power : 1) * (isActive(s, 'high') ? ITEM.highBoost : 1) * (isActive(s, 'low') ? ITEM.lowBoost : 1); // 「高く跳べる」で初速アップ、「低い」(相手のアイテム・罠)でダウン       // 斜めほど低くなる
  s.vx = tilt === 0 ? 0 : -tilt * p.sideSpeed * (isActive(s, 'high') ? ITEM.highSide : 1); // タップと反対向きへ。斜めほど横に速い(真下なら 0)
  s.onGround = false;
  s.ride = null;                            // ブロックの上から跳んだら、ブロックを離れる
  s.falling = false;
  s.fallSteps = 0;
  s.pending = null;
  s.jumps++;
  // 見た目用の情報。描画側が、ジャンプの瞬間に風の演出を出すために読む(ゲームの計算には使わない)
  s.jumpEvent = { n: s.jumps, x: s.x, y: s.y, tapX, tapY, tilt };
}

// 障害物との当たり。呼ぶのは「上昇中」だけ(落下中は通り抜ける)。
// 前のステップの位置(prevX, prevY)と、いまの位置を比べて、どこから当たったかを決める。
//   横から: 前は横に離れていて、いま重なった → ブロックの手前で止める(横速度を0に)
//   下から: 前は頭がブロックの下にあって、いま入り込んだ → 頭をぶつけて上昇が止まる(落ち始める)
// 前のステップですでに重なっていた場合(落下中に通り抜けて、中でジャンプした場合など)は、
// どちらにも当たらない。
// 下から頭をぶつける判定(ブロックの左端が ox)。当たったら頭の高さで止まって、落ち始める。
function bumpFromBelow(s, o, ox, prevT) {
  const size = WORLD.playerSize;
  const half = size / 2;
  if (prevT <= o.y + EPS && s.y + size > o.y && s.x + half > ox && s.x - half < ox + o.w) {
    s.y = o.y - size;
    s.vy = 0;
    s.bumps++;
    return true;
  }
  return false;
}

// 動くブロックの上に着地する判定(落下中だけ)。前のステップでブロックの上面より上にいて、いま上面に届いた/めり込んだら着地。
// 乗れるのは動くブロックだけ(固定ブロックと妨害ブロックは、落下中は通り抜ける)。
function landOnMovingBlock(s, p) {
  const half = WORLD.playerSize / 2;
  for (const o of p.obstacles) {
    if (o.kind !== 'move') continue;
    const top = o.y + o.h;
    const ox = blockX(o, s.step);
    if (s.prevY >= top - EPS && s.y <= top && s.x + half > ox && s.x - half < ox + o.w) {
      s.y = top;
      s.vy = 0;
      s.vx = 0;
      s.onGround = true;
      s.ride = o;
      s.falling = false;
      s.fallSteps = 0;
      s.pending = null;
      return true;
    }
  }
  return false;
}

function collideObstacles(s, p) {
  const half = WORLD.playerSize / 2;
  const size = WORLD.playerSize;
  const prevL = s.prevX - half;
  const prevR = s.prevX + half;
  const prevB = s.prevY;
  const prevT = s.prevY + size;
  for (const o of p.obstacles) {
    // 動くブロックは、下から頭をぶつけるだけ(横からは当たらない)
    if (o.kind === 'move') { bumpFromBelow(s, o, blockX(o, s.step), prevT); continue; }
    const oR = o.x + o.w;
    const oT = o.y + o.h;
    // 1. 横
    if (prevT > o.y && prevB < oT) {
      if (prevR <= o.x + EPS && s.x + half > o.x) { s.x = o.x - half; s.vx = 0; }
      else if (prevL >= oR - EPS && s.x - half < oR) { s.x = oR + half; s.vx = 0; }
    }
    // 2. 下から
    bumpFromBelow(s, o, o.x, prevT);
  }
  // 妨害で出たブロック(岩)。出てから dieAt まで当たる。下からぶつかるたびにヒビが入り、hits 回ぶつかると崩れて消える。
  for (const e of s.extras) {
    if (s.step >= e.solidAt && s.step < e.dieAt && bumpFromBelow(s, e, e.x, prevT)) {
      e.hp--;
      if (e.hp <= 0) {
        e.dieAt = s.step;                                  // 崩れる(次のステップで片づく)
        s.crumbleCount++;
        s.crumbleEvent = { n: s.crumbleCount, x: e.x, y: e.y, w: e.w, h: e.h };
      }
    }
  }
}

// 妨害: 相手(s)の頭の上にブロックを出す。出た瞬間から lifeSteps のあいだ当たる。
// ブロックは、相手のすぐ上(頭から gap px 上)に、相手を中心に出る。上昇中にぶつかるので、横へよけると通れる。
// warnSteps=0: 出た瞬間から当たる(予告のあいだに跳ぶと、ブロックを通り抜けてしまうため、予告はなし。画面の一言と音で知らせる)
// hits=下からぶつかって崩れるまでの回数(岩) / lifeSteps=崩れなくても消えるまでの長さ(安全のため。600=10秒)
export const INTERFERE = { w: 120, h: 24, gap: 70, warnSteps: 0, lifeSteps: 600, hits: 3 };

export function addInterference(s, p) {
  const w = INTERFERE.w;
  const x = Math.min(p.lineR - w, Math.max(p.lineL, s.x - w / 2));
  s.extras.push({
    x, y: s.y + WORLD.playerSize + INTERFERE.gap, w, h: INTERFERE.h,
    solidAt: s.step + INTERFERE.warnSteps,
    hp: INTERFERE.hits,
    dieAt: s.step + INTERFERE.warnSteps + INTERFERE.lifeSteps,
  });
  s.interfered++;
}

// 1ステップ(1/60秒)進める。tap は { x, y } か null。(y は「下だけ有効」の判定に使う。画面の論理座標)
export function step(s, p, tap) {
  if (s.cleared) return;
  s.step++;
  s.prevX = s.x;
  s.prevY = s.y;
  if (s.falling) s.fallSteps++;
  if (s.pending) s.pending.age++;
  if (s.extras.length) s.extras = s.extras.filter((e) => s.step < e.dieAt); // 消える時間が来たブロックを片づける

  // 1. 入力(「下だけ有効」のとき、足元より上のタップは無視する。スタートにもならない)
  if (tap && p.onlyBelow && tap.y < p.tapLineY) {
    s.rejects++;
    s.rejectEvent = { n: s.rejects, x: tap.x, y: tap.y };
    tap = null;
  }
  if (tap) {
    if (s.phase === 'ready') {
      s.phase = 'running';
      s.startStep = s.step;
    }
    if (canJump(s, p)) {
      doJump(s, p, tap.x, tap.y);
    } else if (!s.onGround && !s.falling) {
      s.pending = { age: 0, x: tap.x, y: tap.y, tilt: tiltFromDx(tap.x - s.x, p, s.x) }; // 上昇中のタップは先行入力として預かる
    }
  }

  // 1.5 動くブロックに乗っているあいだは、ブロックと一緒に横へ運ばれる
  if (s.ride && s.onGround) {
    s.x += blockX(s.ride, s.step) - blockX(s.ride, s.step - 1);
    if (s.x < p.xMin) s.x = p.xMin;
    if (s.x > p.xMax) s.x = p.xMax;
  }

  // 2. 物理(等加速度運動を厳密に1ステップ進める)
  if (!s.onGround) {
    const rising = s.vy > 0;
    const g = rising ? p.g : p.gFall;
    s.y += s.vy * STEP - 0.5 * g * STEP * STEP;
    s.vy -= g * STEP;
    if (s.vy < -p.maxFall) s.vy = -p.maxFall;

    // 横移動(空中は速度が一定。壁に当たったら横速度だけ止まる)
    s.x += (s.vx + windNow(s)) * STEP;              // 強風中は、風の分だけ流される
    if (s.x < p.xMin) { s.x = p.xMin; s.vx = 0; }
    if (s.x > p.xMax) { s.x = p.xMax; s.vx = 0; }

    // 障害物(上昇中だけ当たる。落下中は通り抜ける)
    if (rising && !isActive(s, 'pass')) collideObstacles(s, p); // 「すり抜け」中は、どのブロックにも当たらない

    // 頂点を過ぎた瞬間
    if (!s.falling && s.vy <= EPS) {
      s.falling = true;
      s.fallSteps = 0;
      if (s.pending && s.pending.age <= p.bufferSteps) doJump(s, p, s.pending.x, s.pending.y, s.pending.tilt); // 先行入力を実行(向きは、押した瞬間のキャラとの位置関係で決める)
      s.pending = null;
    }

    // 動くブロックの上に着地(落下中だけ)
    if (!rising && !isActive(s, 'pass') && landOnMovingBlock(s, p)) { /* 着地した */ }
    // 着地
    else if (s.y <= 0 && s.vy <= 0) {
      s.y = 0;
      s.vy = 0;
      s.vx = 0;
      s.onGround = true;
      s.falling = false;
      s.fallSteps = 0;
      s.pending = null;
    }
  }

  if (p.items.length) pickItems(s, p);
  if (p.orbs.length) pickOrbs(s, p);
  if (s.shurikens.length || skillActive(s, 'shuriken')) stepShurikens(s, p);

  // 3. ゴール判定
  if (s.y > s.maxY) s.maxY = s.y;
  if (s.y >= p.stageHeight) {
    s.cleared = true;
    s.phase = 'cleared';
    s.finishStep = s.step;
  }
}

// 経過時間(秒)。最初のタップから数える。
export function elapsedSeconds(s) {
  if (s.phase === 'ready') return 0;
  return ((s.cleared ? s.finishStep : s.step) - s.startStep) * STEP;
}

// 入力ログからゲームを最初から再生する(検証用)。
// taps は [{ s: ステップ番号, x, y }, ...]。
export function runLog(p, taps, maxSteps = 60 * 600) {
  const s = createState();
  let i = 0;
  while (s.step < maxSteps && !s.cleared) {
    let tap = null;
    if (i < taps.length && taps[i].s === s.step) tap = taps[i++];
    step(s, p, tap);
  }
  return s;
}
