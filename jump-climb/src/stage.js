import { makeRng } from './rng.js';
// stage.js — ステージの内容(障害物の配置)。ここの数字を直すだけで、ステージを変えられる。
//
// 障害物(ブロック)の書き方:
//   side: 'L' = 左の境界線から張り出す / 'R' = 右の境界線から張り出す
//   y   : ブロックの下の面の高さ(地面からのpx。上が +)
//   w   : 横幅(px)   h: 厚さ(px)
//   side を書かずに x(画面の左端からの位置)を書くと、空中に浮いたブロックになる。
//
// 動くブロック(kind: 'move'): 境界線の内側を、左右にゆっくり往復する。
//   y, w, h : 上と同じ   period: 1往復にかかるステップ数(60=1秒)   phase: 動きだしのずらし(0〜period)
//   当たり判定は「下から頭をぶつける」だけ(横から押されたり、乗れたりはしない)。
//   位置は「ステップ数」だけで決まる(乱数も時計も使わない)ので、いつ見ても同じ動きになる。
//
// 当たりのルール(sim.js):
//   上昇中だけ当たる。下から当たると頭をぶつけて落ち始め、横から当たると横の動きが止まる。
//   落下中は通り抜ける(上には乗れない)。落ちるのは時間のロスだけ、という考え方。
//
// 遊べる幅は 300px(境界線の内側)、キャラの幅は 32px。
// 横幅 w は 250 以下にすること(通り抜けられる隙間がなくなるため)。テストでも確認している。
//
// 考え方: 真上に跳び続けるとぶつかる位置にブロックを置き、斜めジャンプでよけさせる。
//   左のブロック(幅150)なら、キャラの中心が x=200 より右にいれば通れる。

export const OBSTACLES = [
  { side: 'L', y: 450,  w: 150, h: 28 },
  { side: 'R', y: 830,  w: 160, h: 28 },
  { side: 'L', y: 1210, w: 170, h: 28 },
  { side: 'R', y: 1590, w: 180, h: 28 },
  { side: 'L', y: 1970, w: 190, h: 28 },
  { side: 'R', y: 2350, w: 190, h: 28 },
  { side: 'L', y: 2730, w: 190, h: 28 },
  { side: 'R', y: 3110, w: 190, h: 28 },
  { side: 'L', y: 3490, w: 190, h: 28 },
  { side: 'R', y: 3870, w: 190, h: 28 },
  // 動くブロック(固定のブロックの、ちょうど中間の高さ)
  { kind: 'move', y: 640,  w: 90, h: 24, period: 270, phase: 0 },
  { kind: 'move', y: 1020, w: 90, h: 24, period: 240, phase: 90 },
  { kind: 'move', y: 1400, w: 90, h: 24, period: 270, phase: 180 },
  { kind: 'move', y: 1780, w: 90, h: 24, period: 240, phase: 30 },
  { kind: 'move', y: 2160, w: 90, h: 24, period: 270, phase: 120 },
  { kind: 'move', y: 2540, w: 90, h: 24, period: 240, phase: 210 },
  { kind: 'move', y: 2920, w: 90, h: 24, period: 270, phase: 60 },
  { kind: 'move', y: 3300, w: 90, h: 24, period: 240, phase: 150 },
  { kind: 'move', y: 3680, w: 90, h: 24, period: 270, phase: 0 },
];

// アイテム(バトルだけ)。キャラが重なると取れて、決まった時間だけ効果が出る。
//   kind: 'high'  = 高く跳べる(自分。ジャンプの初速が上がる)
//         'pass'  = 障害物をすり抜ける(自分)
//         'slow'  = 相手を遅くする(取ると、相手のジャンプが一定時間低くなる)
//         'block' = 相手の頭の上にブロックを出す
//         'bad'   = 罠(取った自分のジャンプが一定時間低くなる)
// 効果の長さ・強さは sim.js の ITEM にある。
// 置き場所は、走るたびにランダム(seed から作る。同じ seed なら同じ配置。自分とライバルは同じ配置を使う)。
export const ITEM_RULES = {
  firstY: 480,                 // 最初のアイテムの高さの目安
  gapMin: 300, gapMax: 460,    // アイテム同士の高さの間隔(px)
  edge: 36,                    // 壁・境界線からの余白(px)
  blockMargin: 28,             // ブロックからの余白(px。めり込み・重なりを避ける)
  // 出やすさ(重み)。大きいほど出やすい。0 だと出ない(pass=すり抜けは、取ったもの勝ちになりやすいので、いったん 0)
  weights: { high: 3, pass: 0, slow: 2, block: 2, bad: 1.5 },
};

export function buildItems(seed, stageHeight, obstacles, lineL, lineR) {
  const R = ITEM_RULES;
  const rnd = makeRng(seed);
  const kinds = Object.keys(R.weights);
  const total = kinds.reduce((t, k) => t + R.weights[k], 0);
  const pickKind = (not) => {
    for (;;) {
      let v = rnd() * total;
      for (const k of kinds) { v -= R.weights[k]; if (v < 0) { if (k !== not) return k; break; } }
    }
  };
  const items = [];
  let y = R.firstY + rnd() * 60;
  let last = null;
  while (y < stageHeight - 120) {
    // ブロックにかぶる高さは、ブロックの上か下へずらす
    for (let guard = 0; guard < 4; guard++) {
      const o = obstacles.find((b) => y > b.y - R.blockMargin && y < b.y + b.h + R.blockMargin);
      if (!o) break;
      y = o.y + o.h + R.blockMargin + 1;
    }
    const x = lineL + R.edge + rnd() * (lineR - lineL - R.edge * 2);
    // 固定ブロックの横の長さにかぶる位置なら、高さをブロックの外へ(上の処理で高さは外れているので、念のため x だけ確認)
    const kind = pickKind(last);
    items.push({ kind, x, y });
    last = kind;
    y += R.gapMin + rnd() * (R.gapMax - R.gapMin);
  }
  return items;
}

// 光る玉(必殺技のもと)。3個取ると必殺技。アイテムの配置とは別の乱数で決める(アイテムの配置を変えないため)。
export const ORB_RULES = {
  firstY: 650,                 // 最初の玉の高さの目安
  gapMin: 380, gapMax: 520,    // 玉同士の高さの間隔(px)。小さいほど玉が多く、必殺技が出やすい
  edge: 40,                    // 境界線からの余白(px)
  blockMargin: 30,             // ブロックからの余白(px)
  itemMargin: 50,              // アイテムからの余白(px。重ならないように)
};
export function buildOrbs(seed, stageHeight, obstacles, items, lineL, lineR) {
  const R = ORB_RULES;
  const rnd = makeRng((seed ^ 0x9e3779b9) >>> 0);
  const orbs = [];
  let y = R.firstY + rnd() * 80;
  while (y < stageHeight - 150) {
    for (let guard = 0; guard < 6; guard++) {
      const o = obstacles.find((b) => y > b.y - R.blockMargin && y < b.y + b.h + R.blockMargin);
      const it = items.find((m) => Math.abs(m.y - y) < R.itemMargin);
      if (o) y = o.y + o.h + R.blockMargin + 1;
      else if (it) y = it.y + R.itemMargin + 1;
      else break;
    }
    orbs.push({ x: lineL + R.edge + rnd() * (lineR - lineL - R.edge * 2), y });
    y += R.gapMin + rnd() * (R.gapMax - R.gapMin);
  }
  return orbs;
}

// ステージの版。ブロックの配置や動きを変えたら 1 つ上げる(古いベストタイム・影の記録と混ざらないようにするため)。
export const STAGE_VERSION = 3;

// 境界線の位置(lineL, lineR)に合わせて、実際の座標(x, y, w, h)に直す。
export function buildObstacles(lineL, lineR) {
  // 低い順に並べて返す(sim やライバルが「次に上にあるブロック」を探すときに、この順を前提にしている)
  return OBSTACLES.slice().sort((a, b) => a.y - b.y).map((o) => {
    if (o.kind === 'move') {
      return { kind: 'move', x: lineL, y: o.y, w: o.w, h: o.h, minX: lineL, maxX: lineR - o.w, period: o.period, phase: o.phase };
    }
    const x = o.side === 'L' ? lineL : o.side === 'R' ? lineR - o.w : o.x;
    return { kind: 'fixed', x, y: o.y, w: o.w, h: o.h };
  });
}

// ブロックの、いまの左端の位置。固定のブロックはそのまま。動くブロックは、ステップ数から決まる(往復=三角波)。
// 四則演算だけ(sim.js の「再現性のルール」を守る)。
export function blockX(o, step) {
  if (o.kind !== 'move') return o.x;
  const t = ((step + o.phase) % o.period) / o.period;   // 0〜1
  const tri = t < 0.5 ? t * 2 : 2 - t * 2;               // 0→1→0
  return o.minX + tri * (o.maxX - o.minX);
}
