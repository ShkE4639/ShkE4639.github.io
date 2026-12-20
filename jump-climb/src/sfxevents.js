// sfxevents.js — 「いま効果音を鳴らすべきこと」を、sim の状態の変化から拾う(音そのものは audio.js)。
// sim は音を知らない。毎ステップ sim を進めたあとに collectEvents() を呼ぶと、
// 前回から変わったぶんの出来事が [{ name, ... }] の形で返る。
//
//   jump    ジャンプした(tilt=斜めの強さ、lateness=タップの遅れ秒)
//   land    着地した
//   bump    ブロックに頭をぶつけた
//   reject  上すぎて無視されたタップ
//   item    アイテムを取った
//   clear   ゴールした

export function createWatcher() {
  return { state: null, jumps: 0, bumps: 0, rejects: 0, items: 0, crumbles: 0, onGround: true, cleared: false };
}

export function collectEvents(w, s) {
  // 別の run に切り替わった(やりなおし等)ときは、基準を取り直すだけ。音は鳴らさない。
  if (w.state !== s) {
    w.state = s;
    w.jumps = s.jumpEvent ? s.jumpEvent.n : 0;
    w.bumps = s.bumps;
    w.rejects = s.rejects;
    w.items = s.itemEvent ? s.itemEvent.n : 0;
    w.crumbles = s.crumbleCount;
    w.onGround = s.onGround;
    w.cleared = s.cleared;
    return [];
  }
  const out = [];
  if (s.jumpEvent && s.jumpEvent.n !== w.jumps) {
    w.jumps = s.jumpEvent.n;
    out.push({ name: 'jump', tilt: s.jumpEvent.tilt, lateness: s.lastLateness });
  }
  if (s.bumps !== w.bumps) { w.bumps = s.bumps; out.push({ name: 'bump' }); }
  if (s.rejects !== w.rejects) { w.rejects = s.rejects; out.push({ name: 'reject' }); }
  if (s.itemEvent && s.itemEvent.n !== w.items) { w.items = s.itemEvent.n; out.push({ name: 'item', kind: s.itemEvent.kind }); }
  if (s.crumbleCount !== w.crumbles) { w.crumbles = s.crumbleCount; out.push({ name: 'crumble' }); }
  if (!w.onGround && s.onGround && s.jumps > 0) out.push({ name: 'land' });
  w.onGround = s.onGround;
  if (s.cleared && !w.cleared) out.push({ name: 'clear' });
  w.cleared = s.cleared;
  return out;
}
