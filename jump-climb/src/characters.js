// characters.js — キャラクターの見た目(自分・相手)。
//
// 見た目は「スキン」で決まります。スキンは、コードで描くもの(下の drawChar。4つのデザイン×男・女・動物耳)と、
// 自分で用意した画像(imageSkin)のどちらでも使えます。当たり判定(32px四方)は、見た目に関係なく変わりません。
//
// ★ 見た目の変え方
//   1. デザインを変える: 下の DESIGN_OF の 'player' / 'rival' を、'explorer'(探検家) 'traveler'(旅人) 'engineer'(エンジニア) 'ninja'(忍者) のどれかにする。
//      男・女・動物耳は、調整パネルの「じぶんの見た目」「相手の見た目」で切り替えられる。
//   2. 自分の絵にする: assets/ に画像を置いて、下の CUSTOM のコメントを外し、ファイル名を書く(README の「キャラの絵を変える」を参照)。
//      画像は、立ち・上昇・落下・着地の4枚(なければ「立ち」の1枚でもよい)。足元が画像の下の中央に来るようにする。

export const DESIGN_OF = { player: 'traveler', rival: 'ninja' };
export const LOOK_NAMES = ['男の子', '女の子', '動物耳'];

// 自分の絵を使うとき: imageSkin({ stand: 'assets/me-stand.png', rise: ..., fall: ..., land: ... }, { height: 60 })
// 使わないスキンは null のまま。(画像の向きは、右向き・正面のどちらでもよい。傾きは、コード側でつける)
export const CUSTOM = {
  player: null,   // 例: imageSkin({ stand: 'assets/me-stand.png' }, { height: 60 }),
  rival: null,    // 例: imageSkin({ stand: 'assets/rival-stand.png' }, { height: 60 }),
};

const SK='#f6d2b0', SKS='#e3b08a', LINE='#2b2230';
const POSES={
  stand:{a:0.25,spread:3,lift:0,sx:1,sy:1,scarf:0.7,eyes:'open',mouth:'smile',label:'立ち'},
  rise: {a:2.75,spread:2,lift:8,sx:0.95,sy:1.05,scarf:0.15,eyes:'open',mouth:'smile',label:'上昇'},
  fall: {a:1.95,spread:8,lift:0,sx:0.95,sy:1.06,scarf:3.0,eyes:'wide',mouth:'o',label:'落下'},
  land: {a:0.9,spread:8,lift:0,sx:1.1,sy:0.84,scarf:0.5,eyes:'happy',mouth:'smile',label:'着地'},
};
function limb(c,x1,y1,x2,y2,w,col){c.strokeStyle=col;c.lineWidth=w;c.lineCap='round';c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.stroke();}
function ell(c,x,y,rx,ry,fill,rot=0){c.fillStyle=fill;c.beginPath();c.ellipse(x,y,rx,ry,rot,0,Math.PI*2);c.fill();}
function poly(c,pts,fill,stroke){c.beginPath();pts.forEach((p,i)=>i?c.lineTo(p[0],p[1]):c.moveTo(p[0],p[1]));c.closePath();c.fillStyle=fill;c.fill();if(stroke){c.strokeStyle=stroke;c.lineWidth=1;c.stroke();}}

const DESIGN={
  1:{name:'① リュックとマフラーの探検家',jacket:'#5f8f4c',pants:'#7a5a3a',boots:'#45322a',acc:'#2fb6b0',hair:['#4a3426','#8a4a2a','#6b4a30'],ear:'cat'},
  2:{name:'② ぼうしとコートの旅人',jacket:'#3f5f82',pants:'#5a6270',boots:'#2f2a30',acc:'#e0802f',hair:['#2b2a3a','#3a2a4a','#4a3a30'],ear:'fox'},
  4:{name:'④ 忍者(つり目・クール)',jacket:'#2e3550',pants:'#262b40',boots:'#1c1f2e',acc:'#c8404a',hair:['#3b4466','#7a3a64','#8d96aa'],ear:'wolf'},
  3:{name:'③ ゴーグルのエンジニア',jacket:'#a3acb8',pants:'#454c5a',boots:'#3a3436',acc:'#e8903a',hair:['#c07a38','#a04a3a','#d09a50'],ear:'rabbit'},
};

function drawChar(c,o){
  const {x,y,k,d,v,pose,tilt=0,gaze}=o, P=POSES[pose], D=DESIGN[d];
  const hair=D.hair[v];
  c.save();c.translate(x,y);c.rotate(tilt);c.scale(k*P.sx,k*P.sy);
  const hipY=-20, shY=-34, hx=0, headY=-48;
  const legEnd=(s)=>[s*(4+P.spread), -1-P.lift];
  // ---- 背面 ----
  if(d===1){ // リュック
    c.fillStyle='#b98a54';c.beginPath();c.roundRect(-13,-37,26,20,4);c.fill();
    c.fillStyle='#9a6f3e';c.fillRect(-13,-37,26,5);
    c.fillStyle='#e8c070';c.fillRect(-5,-30,10,6);
    ell(c,0,-39,12,3.5,'#c9a06a'); // 上に巻いた寝袋
  }
  if(d===4){ // 背中の短い刀
    limb(c,-6,-17,6,-39,4.6,'#3a3040');
    limb(c,6,-39,9.5,-45,4.2,'#d6a83a');
    ell(c,6.2,-39.6,3.6,1.6,'#c0c6d2',0.9);
  }
  // しっぽ・髪(後ろ)
  if(v===2){
    if(D.ear==='cat'){c.strokeStyle=hair;c.lineWidth=4;c.lineCap='round';c.beginPath();c.moveTo(-3,-22);c.bezierCurveTo(-22,-20,-22,-40,-14,-44);c.stroke();}
    if(D.ear==='fox'){c.save();c.translate(-6,-22);c.rotate(0.5);ell(c,-10,0,13,6,'#d9772a');ell(c,-20,0,5,4.5,'#fff3e0');c.restore();}
    if(D.ear==='rabbit'){ell(c,-8,-22,5.5,5.5,'#fff6ee');}
    if(D.ear==='wolf'){c.save();c.translate(-5,-22);c.rotate(0.35);ell(c,-8,0,9,4,hair);ell(c,-15,0,3.6,3,'#e6eaf2');c.restore();}
  }
  if(v===1&&d!==4){ // 女: 後ろ髪(ボブ)
    c.fillStyle=hair;c.beginPath();c.roundRect(-17,headY-8,34,28,10);c.fill();
  }
  // ---- 足 ----
  for(const s of [-1,1]){
    const [fx,fy]=legEnd(s);
    limb(c,s*4,hipY,fx,fy,6.5,D.pants);
    if(d===4) limb(c,s*4+(fx-s*4)*0.5,hipY+(fy-hipY)*0.5,s*4+(fx-s*4)*0.92,hipY+(fy-hipY)*0.92,7.4,'#aab3c8');
    ell(c,fx+s*1.5,fy,5.2,3.2,D.boots);
  }
  // ---- 胴 ----
  if(d===2){ // コート
    poly(c,[[-9,shY],[9,shY],[13,-9],[-13,-9]],D.jacket,'#2b4260');
    poly(c,[[-2,shY],[2,shY],[3,-9],[-3,-9]],D.acc);
    c.fillStyle='#2b4260';c.fillRect(-9,-24,18,2.5);
    poly(c,[[-9,shY],[-3,shY],[0,-30]],'#4d7099'); poly(c,[[9,shY],[3,shY],[0,-30]],'#4d7099');
  } else if(d===4){ // 忍び装束: 合わせ襟 + 帯
    c.fillStyle=D.jacket;c.beginPath();c.roundRect(-9,shY,18,17,4);c.fill();
    c.strokeStyle='#7480a0';c.lineWidth=1.6;c.beginPath();c.moveTo(-6,shY);c.lineTo(3,-21);c.moveTo(6,shY);c.lineTo(-3,-21);c.stroke();
    c.fillStyle=D.acc;c.fillRect(-9,-24,18,4.2);
    poly(c,[[3,-24],[8,-17],[4,-17]],D.acc);
  } else {
    c.fillStyle=D.jacket;c.beginPath();c.roundRect(-9,shY,18,17,4);c.fill();
    if(d===1){c.fillStyle='#4a7a3a';c.fillRect(-9,-21,18,2.5);c.fillStyle='#f3e7c8';c.fillRect(-1,shY+1,2,14);} 
    if(d===3){ // ベスト+工具ベルト
      c.fillStyle=D.acc;c.beginPath();c.roundRect(-9,shY,18,17,4);c.fill();
      c.fillStyle='#8a5a30';c.fillRect(-9,-24,18,3.5);
      c.fillStyle='#d7dde6';c.fillRect(-1,shY+1,2,9);
      c.fillStyle='#6b4a30';c.fillRect(4,-24,5,7);
      limb(c,6.5,-19,6.5,-13,2.4,'#c9ced6');
    }
  }
  // ---- 腕 ----
  for(const s of [-1,1]){
    const a=P.a, L=13, sx=s*8.5, sy=shY+2;
    const ex=sx+s*Math.sin(a)*L, ey=sy+Math.cos(a)*L;
    limb(c,sx,sy,ex,ey,5.6,d===3?'#6e7886':D.jacket);
    if(d===4) limb(c,sx+(ex-sx)*0.5,sy+(ey-sy)*0.5,sx+(ex-sx)*0.9,sy+(ey-sy)*0.9,6.4,'#aab3c8');
    ell(c,ex,ey,3.2,3.2,SK);
  }
  // ---- マフラー(探検家) ----
  if(d===4){ // 長いマフラー(風でなびく)
    ell(c,0,-35,10.5,4.2,D.acc);
    const sa=P.scarf;
    c.save();c.translate(6,-34);c.rotate(-sa);
    poly(c,[[-3,0],[3,0],[4.5,12],[2.5,26],[-0.5,22],[-4,13]],D.acc);
    c.fillStyle='#8f2a34';c.fillRect(-3.4,15,7,2);
    c.restore();
  }
  if(d===1){
    ell(c,0,-35,10.5,4.2,D.acc);
    const sa=P.scarf; // 垂れる向き(下=0, 上=π)
    c.save();c.translate(6,-34);c.rotate(-sa);
    c.fillStyle=D.acc;c.beginPath();c.moveTo(-3,0);c.lineTo(3,0);c.lineTo(4,14);c.lineTo(0,17);c.lineTo(-4,14);c.closePath();c.fill();
    c.fillStyle='#1e8f8a';c.fillRect(-4,9,8,2.2);
    c.restore();
  }
  // ---- 頭 ----
  // 動物耳(後ろに付くもの)
  const earPair=(fn)=>{fn(-1);fn(1);};
  if(v===2&&d!==2){
    if(D.ear==='cat') earPair(s=>{poly(c,[[s*13,headY-8],[s*12,headY-27],[s*3,headY-14]],hair);poly(c,[[s*11.5,headY-12],[s*11,headY-22],[s*6,headY-15]],'#f4a6b0');});
    if(D.ear==='wolf') earPair(s=>{poly(c,[[s*13.5,headY-7],[s*10.5,headY-30],[s*2.5,headY-14]],hair);poly(c,[[s*11.5,headY-11],[s*10,headY-23],[s*6,headY-15]],'#d8dce8');});
    if(D.ear==='rabbit') earPair(s=>{c.save();c.translate(s*7,headY-12);c.rotate(s*0.28);ell(c,0,-14,4.6,15,hair);ell(c,0,-13,2.3,11,'#f4b6c0');c.restore();});
  }
  ell(c,0,headY,15,14.5,SK);
  // 顔
  // 視線: 動く向きへ、顔ぜんたい(目の位置)と黒目を寄せる。gx=-1(左)〜1(右) gy=-1(上)〜1(下)
  const gx=gaze?gaze.x:0, gy=gaze?gaze.y:0, fx=gx*3.2, fy=gy*2.6;
  const ey=headY+1.5+fy;
  if(d!==3&&d!==4){
    if(P.eyes==='happy'){for(const s of [-1,1]){c.strokeStyle=LINE;c.lineWidth=1.8;c.beginPath();c.arc(s*5.8+fx,ey+1,2.8,Math.PI*1.1,Math.PI*1.9);c.stroke();}}
    else {const r=P.eyes==='wide'?3.6:3.0;for(const s of [-1,1]){ell(c,s*5.8+fx+gx*0.7,ey+gy*0.6,2.6,r,LINE);ell(c,s*5.8+fx+gx*0.7-0.7,ey+gy*0.6-1.2,0.9,0.9,'#fff');}}
  }
  if(d===3){ // ゴーグル(目の上)
    c.strokeStyle='#2c3340';c.lineWidth=2.4;c.beginPath();c.moveTo(-15,ey);c.lineTo(15,ey);c.stroke();
    for(const s of [-1,1]){ell(c,s*6.2+fx,ey,6.2,6.2,'#2c3340');ell(c,s*6.2+fx,ey,4.6,4.6,'#8fd8ee');
      if(P.eyes==='happy'){c.strokeStyle=LINE;c.lineWidth=1.6;c.beginPath();c.arc(s*6.2+fx,ey+1,2.4,Math.PI*1.1,Math.PI*1.9);c.stroke();}
      else{ell(c,s*6.2+fx+gx*0.9,ey+gy*0.7,P.eyes==='wide'?2.6:2.1,P.eyes==='wide'?3:2.5,LINE);ell(c,s*6.2+fx+gx*0.9-0.8,ey+gy*0.7-1,0.8,0.8,'#fff');}
      ell(c,s*6.2+fx+1.5,ey-2,1.4,1,'rgba(255,255,255,.7)');}
  }
  if(d===4){ // つり目: 半円の白目を外側が上がるよう傾け、黒目を入れる。口元はマスク
    for(const s of [-1,1]){
      c.save();c.translate(s*6.4+fx,ey-1.2);c.rotate(-s*0.34);
      const w=5.6,h=(P.eyes==='wide'?5.4:4.6);
      if(P.eyes==='happy'){ c.strokeStyle=LINE;c.lineWidth=2;c.lineCap='round';c.beginPath();c.moveTo(-w,0.6);c.quadraticCurveTo(0,-3.4,w,0.6);c.stroke(); }
      else {
        c.beginPath();c.moveTo(-w,0);c.ellipse(0,0,w,h,0,0,Math.PI);c.closePath();
        c.fillStyle='#fff';c.fill();
        c.save();c.clip();ell(c,-s*0.2+gx*1.6,h*0.42+gy*1.0,2.7,3.1,'#1a1626');ell(c,-s*0.2+gx*1.6-0.9,h*0.42+gy*1.0-1.1,0.9,0.9,'#fff');c.restore();
        c.strokeStyle=LINE;c.lineWidth=1.9;c.lineCap='round';c.beginPath();c.moveTo(-w-0.6,0);c.lineTo(w+0.6,0);c.stroke();
      }
      c.restore();
    }
    // マスク(鼻から下)
    c.save();c.beginPath();c.ellipse(0,headY,15,14.5,0,0,Math.PI*2);c.clip();
    c.fillStyle='#2a3048';c.fillRect(-16,headY+4.6,32,14);
    c.strokeStyle='#3d4668';c.lineWidth=1;c.beginPath();c.moveTo(-14,headY+9);c.lineTo(14,headY+9);c.stroke();
    c.restore();
  } else {
  ell(c,-9.5,headY+7,2.6,1.6,'rgba(240,130,130,.35)');ell(c,9.5,headY+7,2.6,1.6,'rgba(240,130,130,.35)');
  if(P.mouth==='o') ell(c,0,headY+8.5,2.2,2.8,'#7a2f3a'); else {c.strokeStyle=LINE;c.lineWidth=1.5;c.beginPath();c.arc(0,headY+6,3,0.15*Math.PI,0.85*Math.PI);c.stroke();}
  }
  // 髪
  c.fillStyle=hair;
  if(d===4){ // 忍者: 額当ての上に髪。男・動物耳はとがった髪、女は高いポニーテール
    c.beginPath();c.moveTo(-15.5,headY-3);c.arc(0,headY-1,15.8,Math.PI,2*Math.PI);c.lineTo(15.5,headY-3);c.closePath();c.fill();
    if(v===0){poly(c,[[-9,headY-14],[-6,headY-25],[-1,headY-15]],hair);poly(c,[[-2,headY-15],[3,headY-26],[7,headY-14]],hair);poly(c,[[5,headY-14],[12,headY-22],[13,headY-10]],hair);}
    else if(v===1){ c.save();c.translate(-3,headY-14);c.rotate(P.scarf*0.85);c.beginPath();c.moveTo(-2.4,0);c.lineTo(2.4,0);c.lineTo(3.4,13);c.lineTo(0,24);c.lineTo(-3.4,13);c.closePath();c.fill();c.restore(); ell(c,-3,headY-14,3,2.4,D.acc);} 
    // 額当て(模様なし)
    c.fillStyle='#262b40';c.fillRect(-15.6,headY-10,31.2,4.6);
    c.fillStyle='#c0c6d2';c.fillRect(-6.5,headY-9.4,13,3.4);c.fillStyle='#8a93a8';c.fillRect(-5.5,headY-8.4,11,1.4);
    c.save();c.translate(-15,headY-7.6);c.rotate(P.scarf*0.8);poly(c,[[-1.6,0],[1.6,0],[2.4,10],[0,13],[-2.4,10]],'#262b40');c.restore();
  } else if(d===2){ // 帽子の下の前髪
    c.beginPath();c.moveTo(-15,headY-5);c.lineTo(-11,headY+1);c.lineTo(-6,headY-5);c.lineTo(0,headY+0.5);c.lineTo(6,headY-5);c.lineTo(11,headY+1);c.lineTo(15,headY-5);c.lineTo(15,headY-10);c.lineTo(-15,headY-10);c.fill();
  } else {
    c.beginPath();c.moveTo(-15.5,headY+1);c.arc(0,headY-1,15.8,Math.PI,2*Math.PI);c.lineTo(15.5,headY+1);
    if(v===1){c.lineTo(16,headY+10);c.lineTo(12,headY+10);}
    c.lineTo(11,headY-4);c.lineTo(6,headY+1);c.lineTo(1,headY-6);c.lineTo(-5,headY+1);c.lineTo(-11,headY-4);
    if(v===1){c.lineTo(-12,headY+10);c.lineTo(-16,headY+10);}
    c.closePath();c.fill();
    if(v===1){ // 女: 横のしっぽ
      c.save();c.translate(13,headY-9);c.rotate(0.5);ell(c,6,6,5,11,hair);c.restore();ell(c,13,headY-9,2.6,2.6,D.acc);
    }
  }
  // 小物
  if(d===1){ // おでこのゴーグル(上げている)
    c.strokeStyle='#3a4a50';c.lineWidth=2.4;c.beginPath();c.moveTo(-15,headY-9);c.lineTo(15,headY-9);c.stroke();
    for(const s of [-1,1]){ell(c,s*6,headY-11,5,5,'#3a4a50');ell(c,s*6,headY-11,3.6,3.6,'#9fe0e8');}
  }
  if(d===2){ // ぼうし
    ell(c,0,headY-9,22,5,'#6b4a30');
    c.fillStyle='#7a5638';c.beginPath();c.roundRect(-12.5,headY-24,25,17,5);c.fill();
    c.fillStyle=D.acc;c.fillRect(-12.5,headY-13,25,4);
    if(v===2){ // 狐耳(ぼうしの横から)
      earPair(s=>{poly(c,[[s*14,headY-14],[s*18,headY-31],[s*6,headY-23]],'#d9772a');poly(c,[[s*14,headY-18],[s*16,headY-27],[s*9,headY-23]],'#fff3e0');});
    }
  }
  if(d===3){ // ヘアバンド
    c.fillStyle=D.acc;c.fillRect(-15.5,headY-8,31,3.4);
    if(v===2){ // うさぎ耳は、バンドの上から
      earPair(s=>{c.save();c.translate(s*7,headY-13);c.rotate(s*0.28);ell(c,0,-14,4.6,15,hair);ell(c,0,-13,2.3,11,'#f4b6c0');c.restore();});
    }
  }
  if(v===2&&d===1){ // 猫耳は髪の上に重ねる
    earPair(s=>{poly(c,[[s*13.5,headY-8],[s*12.5,headY-27],[s*3,headY-14]],hair);poly(c,[[s*11.5,headY-12],[s*11,headY-22],[s*6,headY-15]],'#f4a6b0');});
  }
  c.restore();
}


const DESIGN_NO = { explorer: 1, traveler: 2, engineer: 3, ninja: 4 };

// ---- 自分の画像を使うスキン ----
// urls: { stand, rise?, fall?, land? }  opt: { height(表示の高さ px。足元から頭まで), outline(白いふちを付ける) }
export function imageSkin(urls, opt = {}) {
  const imgs = {};
  for (const [pose, url] of Object.entries(urls)) { const im = new Image(); im.src = url; imgs[pose] = im; }
  return {
    draw(c, { x, y, pose, tilt }) {
      const im = imgs[pose]?.complete && imgs[pose].naturalWidth ? imgs[pose] : imgs.stand;
      if (!im || !im.complete || !im.naturalWidth) return;
      const h = opt.height || 60, w = h * im.naturalWidth / im.naturalHeight;
      c.save(); c.translate(x, y); c.rotate(tilt);
      if (opt.outline) { c.shadowColor = '#fff'; c.shadowBlur = 3; }
      c.drawImage(im, -w / 2, -h, w, h);
      c.restore();
    },
  };
}

// ---- コードで描くスキン ----
const procedural = (design) => ({
  draw(c, { x, y, pose, tilt, look, outline, gaze }) {
    c.save();
    if (outline) { c.shadowColor = 'rgba(255,255,255,0.85)'; c.shadowBlur = 2.5; }
    drawChar(c, { x, y, k: 0.94, d: DESIGN_NO[design], v: look, pose, tilt, gaze });
    c.restore();
  },
});

export function getSkin(who) {
  return CUSTOM[who] || procedural(DESIGN_OF[who]);
}

// ---- 姿の決め方(立ち・上昇・落下・着地) ----
const LAND_MS = 140;
const memory = new WeakMap();
export function poseOf(s, now) {
  let m = memory.get(s);
  if (!m) { m = { wasGround: s.onGround, landUntil: 0 }; memory.set(s, m); }
  if (s.onGround && !m.wasGround) m.landUntil = now + LAND_MS;
  m.wasGround = s.onGround;
  if (s.onGround) return now < m.landUntil ? 'land' : 'stand';
  return s.vy > 0 ? 'rise' : 'fall';
}

// 体の傾き(ラジアン): 横へ動いている向きへ傾ける。TILT_MAX が大きいほど、大きく傾く(0.28で約16度 → 0.55で約31度)
const TILT_MAX = 0.55;
export function tiltOf(s, p) {
  if (s.onGround || !p.sideSpeed) return 0;
  return Math.max(-1, Math.min(1, s.vx / p.sideSpeed)) * TILT_MAX;
}

// 視線(動く向き): 上へ跳ぶときは上、斜めに跳ぶときは斜め、落ちているときは、進む向きのまま少し下。地面では正面。
//   x: -1(左)〜1(右)  y: -1(上)〜1(下)
export function gazeOf(s, p) {
  if (s.onGround) return { x: 0, y: 0 };
  const x = p.sideSpeed ? Math.max(-1, Math.min(1, s.vx / p.sideSpeed)) : 0;
  return { x, y: s.vy > 0 ? -1 : 0.35 };
}
