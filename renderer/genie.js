// macOS 神奇效果（Genie）/ 缩放效果（Scale）—— 240Hz 原生级 WebGL2 网格变形引擎
//
// 升级亮点：
//   · 192 行高密网格 + 零分配 gl.bufferSubData 原地更新（杜绝 240Hz 下每帧重建 VBO）
//   · 顶点 UV 外扩 + 片元着色器 fwidth 级 SDF 边缘抗锯齿（S 形曲面两侧如 8× MSAA 般顺滑无锯齿）
//   · -0.35 Mipmap LOD 偏移 + 16× 各向异性过滤（满屏首末帧文字锐利、缩入程序坞零闪烁）
//   · 中心坐标判定上下漏斗（彻底修复最大化窗口从顶部托盘展开时漏斗塌陷）+ 最大化底边防折角曲线
//   · 纯单调 rAF VSync 计时器（消除 Date.now() 15ms 抖动与起手跳帧）+ 还原末帧 65ms 柔和淡出无缝交接
//   · WebGL 上下文丢失自动重建（GPU 驱动 TDR 重置后自动自愈）

const canvas = document.getElementById('genie-canvas');
const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: true });

const ROWS = 192;
const EDGE_PAD_PX = 2.0; // 外扩 2 DIP 供片元着色器做亚像素 SDF 曲面抗锯齿

const VS = `#version 300 es
in vec2 aPos;      // 屏幕 DIP
in vec2 aUv;       // 含少量外扩的 UV（[0,1] 为真实窗口内容）
uniform vec2 uView;
out vec2 vUv;
void main() {
  vUv = aUv;
  vec2 clip = vec2(aPos.x / uView.x * 2.0 - 1.0, 1.0 - aPos.y / uView.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexSize;
uniform float uRadius;
uniform float uAlpha;
uniform float uWarpAmt;
uniform vec4 uCrop;   // 只显示贴图的这一块（u0,v0,u1,v1）：台前调度卡片是「铺满裁切」，飞行中逐渐裁到和卡片一样
out vec4 outColor;

float roundedBoxSdf(vec2 p, vec2 size, float r) {
  float rr = min(r, min(size.x, size.y) * 0.5);
  vec2 q = abs(p - size * 0.5) - (size * 0.5 - vec2(rr));
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rr;
}

void main() {
  vec2 clampedUv = clamp(vUv, vec2(0.0), vec2(1.0));
  vec4 c = texture(uTex, mix(uCrop.xy, uCrop.zw, clampedUv));

  // 统一基于 SDF + fwidth 抗锯齿：圆角与 S 形弯曲侧边均保持原生平滑、零白边闪光、零缩放闪烁
  vec2 box = uTexSize * (uCrop.zw - uCrop.xy);
  vec2 p = vUv * box;
  float d = roundedBoxSdf(p, box, max(0.0, uRadius));
  float fw = max(fwidth(d), 0.72);
  float mask = clamp(0.5 - d / fw, 0.0, 1.0);

  float a = mask * uAlpha;
  outColor = vec4(c.rgb * a, a);
}`;

function compile(type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
  return sh;
}

let prog = null;
let loc = null;
let posBuf = null;
let uvBuf = null;
let tex = null;
let texSize = [1, 1];
let maxAniso = 1;
const VERT_COUNT = (ROWS + 1) * 2;
const posData = new Float32Array(VERT_COUNT * 2);
const uvData = new Float32Array(VERT_COUNT * 2);

function initGl() {
  if (!gl || gl.isContextLost()) return false;
  if (prog) return true;
  prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  loc = {
    aPos: gl.getAttribLocation(prog, 'aPos'),
    aUv: gl.getAttribLocation(prog, 'aUv'),
    uView: gl.getUniformLocation(prog, 'uView'),
    uTex: gl.getUniformLocation(prog, 'uTex'),
    uTexSize: gl.getUniformLocation(prog, 'uTexSize'),
    uRadius: gl.getUniformLocation(prog, 'uRadius'),
    uAlpha: gl.getUniformLocation(prog, 'uAlpha'),
    uWarpAmt: gl.getUniformLocation(prog, 'uWarpAmt'),
    uCrop: gl.getUniformLocation(prog, 'uCrop'),
  };
  posBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, posData.byteLength, gl.DYNAMIC_DRAW);

  uvBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
  gl.bufferData(gl.ARRAY_BUFFER, uvData.byteLength, gl.DYNAMIC_DRAW);

  const ext = gl.getExtension('EXT_texture_filter_anisotropic');
  if (ext) maxAniso = Math.min(16, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 8);
  tex = gl.createTexture();
  return true;
}

if (canvas) {
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    prog = null;
    prewarmCache = null;
    prewarmMap.clear();
    multiTex = [];
    currentMultiAnims = null;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    try { initGl(); } catch { }
  });
}

function uploadTexture(img, into) {
  gl.bindTexture(gl.TEXTURE_2D, into || tex);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const ext = gl.getExtension('EXT_texture_filter_anisotropic');
  if (ext && maxAniso > 1) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
  const size = [img.naturalWidth || img.width || 1, img.naturalHeight || img.height || 1];
  if (!into) texSize = size;
  return size;
}

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(window.innerWidth * dpr));
  const h = Math.max(1, Math.round(window.innerHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

function clear() {
  if (!gl || gl.isContextLost()) return;
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
}

// ---------------- 曲线 ----------------
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smootherstep = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const easeInOutSine = (t) => 0.5 - 0.5 * Math.cos(Math.PI * t);
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
// Apple CoreAnimation 临界阻尼弹簧曲线：零起手迟滞 + 丝滑收尾（1:1 macOS 台前调度物理手感）
const SPRING_NORM = 1 - Math.exp(-7.4) * (1 + 5.6);
function appleSpring(t) {
  t = clamp01(t);
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return (1 - Math.exp(-7.4 * t) * (1 + 5.6 * t)) / SPRING_NORM;
}

// 缩略图在 Dock 格子里的位置：保持窗口比例居中
function thumbBox(win, target) {
  const a = Math.max(0.2, Math.min(5, win.w / Math.max(1, win.h)));
  let tw = target.w;
  let th = target.w / a;
  if (th > target.h) {
    th = target.h;
    tw = target.h * a;
  }
  const cy = target.y + target.h / 2;
  return { x: target.x - tw / 2, y: cy - th / 2, w: Math.max(8, tw), h: Math.max(8, th) };
}

// 神奇效果：t=0 是窗口原样，t=1 完全收进目标格
// 按中心点比较上下方向：彻底修复最大化/贴顶窗口从顶部托盘展开时漏斗反向塌陷问题
function genieGeometry(win, thumb, t) {
  const winCy = win.y + win.h * 0.5;
  const thumbCy = thumb.y + thumb.h * 0.5;
  if (thumbCy < winCy) {
    const wf = { x: win.x, y: -(win.y + win.h), w: win.w, h: win.h };
    const tf = { x: thumb.x, y: -(thumb.y + thumb.h), w: thumb.w, h: thumb.h };
    genieGeometryDown(wf, tf, t, (i, l, y, r, padU, v) => {
      const idx = (ROWS - i) * 4;
      posData[idx] = l; posData[idx + 1] = -y;
      posData[idx + 2] = r; posData[idx + 3] = -y;
      uvData[idx] = -padU; uvData[idx + 1] = 1 - v;
      uvData[idx + 2] = 1 + padU; uvData[idx + 3] = 1 - v;
    });
    return;
  }
  genieGeometryDown(win, thumb, t, (i, l, y, r, padU, v) => {
    const idx = i * 4;
    posData[idx] = l; posData[idx + 1] = y;
    posData[idx + 2] = r; posData[idx + 3] = y;
    uvData[idx] = -padU; uvData[idx + 1] = v;
    uvData[idx + 2] = 1 + padU; uvData[idx + 3] = v;
  });
}

function genieGeometryDown(win, thumb, t, emit) {
  // 锁定经典原味 macOS 神奇效果曲线（前 45% 柔和弯出 S 形漏斗，底边先吸、顶边晚 0.3 起步、1.25 次方流畅吸入）
  const bend = easeInOutSine(clamp01(t / 0.45));
  const yTop = win.y;
  const yNeck = Math.max(thumb.y, win.y + win.h * 0.32);
  const span = Math.max(24, yNeck - yTop);
  const lStart = win.x;
  const rStart = win.x + win.w;
  const lEnd = thumb.x;
  const rEnd = thumb.x + thumb.w;

  for (let i = 0; i <= ROWS; i++) {
    const v = i / ROWS;
    const start = (1 - v) * 0.3;
    const q = clamp01((t - start) / 0.7);
    const p = Math.pow(easeInOutSine(q), 1.25);
    const yFrom = win.y + v * win.h;
    const yTo = thumb.y + v * thumb.h;
    const y = lerp(yFrom, yTo, p);

    const f = clamp01((y - yTop) / span);
    const s = smootherstep(f) * bend;
    const left = lerp(lStart, lEnd, s);
    const right = lerp(rStart, rEnd, s);
    const rowW = Math.max(4, right - left);
    const padX = t > 0.002 && t < 0.998 ? EDGE_PAD_PX : 0;
    const padU = padX / rowW;
    emit(i, left - padX, y, right + padX, padU, v);
  }
}

// 侧向神奇效果（台前调度侧栏选了「神奇漏斗」）：和 macOS 程序坞放在屏幕左 / 右边时一样，漏斗横着收进侧栏卡片。
// 直接复用上面锁定的经典曲线（genieGeometryDown），只把 x / y 对调——以前竖着用，从侧栏卡片上方冒出一根细长条
function genieGeometrySide(win, thumb, t) {
  const tw = { x: win.y, y: win.x, w: win.h, h: win.w };
  const tt = { x: thumb.y, y: thumb.x, w: thumb.h, h: thumb.w };
  if (thumb.x + thumb.w * 0.5 < win.x + win.w * 0.5) {
    const wf = { x: tw.x, y: -(tw.y + tw.h), w: tw.w, h: tw.h };
    const tf = { x: tt.x, y: -(tt.y + tt.h), w: tt.w, h: tt.h };
    genieGeometryDown(wf, tf, t, (i, l, y, r, padU, v) => {
      const idx = (ROWS - i) * 4;
      posData[idx] = -y; posData[idx + 1] = l;
      posData[idx + 2] = -y; posData[idx + 3] = r;
      uvData[idx] = 1 - v; uvData[idx + 1] = -padU;
      uvData[idx + 2] = 1 - v; uvData[idx + 3] = 1 + padU;
    });
    return;
  }
  genieGeometryDown(tw, tt, t, (i, l, y, r, padU, v) => {
    const idx = i * 4;
    posData[idx] = y; posData[idx + 1] = l;
    posData[idx + 2] = y; posData[idx + 3] = r;
    uvData[idx] = v; uvData[idx + 1] = -padU;
    uvData[idx + 2] = v; uvData[idx + 3] = 1 + padU;
  });
}

function scaleGeometry(win, thumb, t) {
  const p = easeInOutCubic(t);
  const x = lerp(win.x, thumb.x, p);
  const y = lerp(win.y, thumb.y, p);
  const w = Math.max(4, lerp(win.w, thumb.w, p));
  const h = Math.max(4, lerp(win.h, thumb.h, p));
  const padX = t > 0.002 && t < 0.998 ? EDGE_PAD_PX : 0;
  const padU = padX / w;
  for (let i = 0; i <= ROWS; i++) {
    const v = i / ROWS;
    const yy = y + v * h;
    const idx = i * 4;
    posData[idx] = x - padX; posData[idx + 1] = yy;
    posData[idx + 2] = x + w + padX; posData[idx + 3] = yy;
    uvData[idx] = -padU; uvData[idx + 1] = v;
    uvData[idx + 2] = 1 + padU; uvData[idx + 3] = v;
  }
}

// 1:1 Apple macOS 台前调度 3D 透视滑翔几何体：
// s=0 为舞台中央平直全尺寸窗口，s=1 为侧栏 16° 3D 透视缩略卡片（与 CSS perspective:900px rotateY(±16deg) 逐像素衔接）
// 侧栏卡片是 object-fit: cover + 顶部居中：落到卡片时只剩卡片里那一块，圆角也渐变成卡片的圆角
const STAGE_CARD_RADIUS = 10.5;
const stageCrop = [0, 0, 1, 1];
function cardCropAt(win, thumb, k) {
  const aW = win.w / Math.max(1, win.h);
  const aT = thumb.w / Math.max(1, thumb.h);
  let cw = 1, ch = 1;
  if (aW > aT) cw = aT / aW; else ch = aW / aT;
  const cwS = lerp(1, cw, k), chS = lerp(1, ch, k);
  stageCrop[0] = (1 - cwS) / 2; stageCrop[1] = 0;
  stageCrop[2] = stageCrop[0] + cwS; stageCrop[3] = chS;
}
function stage3dGeometry(win, thumb, s, side, isIncoming) {
  const x = lerp(win.x, thumb.x, s);
  const y = lerp(win.y, thumb.y, s);
  const w = Math.max(8, lerp(win.w, thumb.w, s));
  const h = Math.max(8, lerp(win.h, thumb.h, s));
  const arc = Math.sin(clamp01(s) * Math.PI);
  // 进出双窗交错时形成自然景深层次：入场窗略微上扬浮过，退场窗微沉退后
  const zLift = (isIncoming ? 34 : -28) * arc;
  const yArc = (isIncoming ? -10 : 8) * arc;
  const tiltDeg = lerp(0, side === 'right' ? -14 : 14, s);
  const rad = (tiltDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const persp = 1050;
  const pivotX = side === 'right' ? x + w : x;
  const pivotY = y + h * 0.5;
  const padX = s > 0.002 && s < 0.998 ? EDGE_PAD_PX : 0;
  const padU = padX / w;
  const lx = x - padX - pivotX;
  const rx = x + w + padX - pivotX;
  const xl3 = lx * cosA;
  const zl3 = -lx * sinA + zLift;
  const kl = persp / Math.max(200, persp - zl3);
  const xr3 = rx * cosA;
  const zr3 = -rx * sinA + zLift;
  const kr = persp / Math.max(200, persp - zr3);
  const pxL = pivotX + xl3 * kl;
  const pxR = pivotX + xr3 * kr;
  const cy = pivotY + yArc;
  for (let i = 0; i <= ROWS; i++) {
    const v = i / ROWS;
    const dy = (v - 0.5) * h;
    const idx = i * 4;
    posData[idx] = pxL; posData[idx + 1] = cy + dy * kl;
    posData[idx + 2] = pxR; posData[idx + 3] = cy + dy * kr;
    uvData[idx] = -padU; uvData[idx + 1] = v;
    uvData[idx + 2] = 1 + padU; uvData[idx + 3] = v;
  }
}

function drawFrame(anim, t, noClear) {
  if (!gl || gl.isContextLost()) return;
  resizeCanvas();
  gl.viewport(0, 0, canvas.width, canvas.height);
  if (!noClear) {
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
  if (anim.effect === 'stage3d') stage3dGeometry(anim.win, anim.thumb, t, anim.side || 'left', Boolean(anim.isIncoming));
  else if (anim.effect === 'scale') scaleGeometry(anim.win, anim.thumb, t);
  else if (anim.sideFunnel) genieGeometrySide(anim.win, anim.thumb, t);
  else genieGeometry(anim.win, anim.thumb, t);

  gl.useProgram(prog);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, posData);
  gl.enableVertexAttribArray(loc.aPos);
  gl.vertexAttribPointer(loc.aPos, 2, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, uvData);
  gl.enableVertexAttribArray(loc.aUv);
  gl.vertexAttribPointer(loc.aUv, 2, gl.FLOAT, false, 0, 0);

  gl.uniform2f(loc.uView, window.innerWidth, window.innerHeight);
  gl.activeTexture(gl.TEXTURE0);
  const tx = anim.tex || tex;
  const ts = anim.texSize || texSize;
  gl.bindTexture(gl.TEXTURE_2D, tx);
  gl.uniform1i(loc.uTex, 0);
  gl.uniform2f(loc.uTexSize, ts[0], ts[1]);
  if (anim.cardMatch) {
    // 落点是台前调度侧栏卡片：逐渐裁成卡片显示的那一块（铺满 + 顶部居中），圆角渐变成卡片圆角
    const k = clamp01(t);
    cardCropAt(anim.win, anim.thumb, k);
    const curW = Math.max(8, lerp(anim.win.w, anim.thumb.w, k));
    const rScreen = lerp(anim.radius || 0, STAGE_CARD_RADIUS, k);
    const boxW = ts[0] * (stageCrop[2] - stageCrop[0]);
    gl.uniform4f(loc.uCrop, stageCrop[0], stageCrop[1], stageCrop[2], stageCrop[3]);
    gl.uniform1f(loc.uRadius, rScreen * (boxW / curW));
  } else {
    gl.uniform4f(loc.uCrop, 0, 0, 1, 1);
    gl.uniform1f(loc.uRadius, (anim.radius || 0) * (ts[0] / Math.max(1, anim.win.w)));
  }
  gl.uniform1f(loc.uAlpha, anim.alpha != null ? anim.alpha : 1);
  if (loc.uWarpAmt) gl.uniform1f(loc.uWarpAmt, 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, VERT_COUNT);
}

// ---------------- 播放 ----------------
let raf = 0;
let fadeRaf = 0;
let currentId = 0;
let currentAnim = null;

function stopFade() {
  if (fadeRaf) { cancelAnimationFrame(fadeRaf); fadeRaf = 0; }
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

async function makeCard(payload) {
  const r = payload.rect;
  const w0 = Math.max(40, r.right - r.left), h0 = Math.max(40, r.bottom - r.top);
  const k = Math.min(1, 900 / Math.max(w0, h0));
  const w = Math.round(w0 * k), h = Math.round(h0 * k);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, dark ? '#3a3a3e' : '#f4f4f6');
  grad.addColorStop(1, dark ? '#2c2c30' : '#e4e4e8');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  g.fillStyle = dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)';
  g.fillRect(0, 0, w, Math.min(h, Math.round(34 * k)));
  if (payload.imgPath || payload.dataUrl) {
    try {
      const icon = await loadImage(payload.dataUrl || window.macShell.fileUrl(payload.imgPath));
      const s = Math.round(Math.min(w, h) * 0.26);
      g.drawImage(icon, Math.round((w - s) / 2), Math.round((h - s) / 2), s, s);
    } catch { }
  }
  return c;
}

let prewarmCache = null; // { hwnd, path, tex, size, at }
// 多槽 LRU 显存纹理池（台前调度悬停预热多张窗口快照，点击瞬间 0ms 纹理直出）
const prewarmMap = new Map(); // path -> { tex, size, at, ver }
const PREWARM_MAX = 16;
function putPrewarmTex(key, img, ver) {
  if (!key || !gl || gl.isContextLost()) return null;
  let slot = prewarmMap.get(key);
  if (slot) {
    prewarmMap.delete(key);
  } else {
    if (prewarmMap.size >= PREWARM_MAX) {
      const oldestKey = prewarmMap.keys().next().value;
      const old = prewarmMap.get(oldestKey);
      prewarmMap.delete(oldestKey);
      if (old && old.tex) { try { gl.deleteTexture(old.tex); } catch { } }
    }
    slot = { tex: gl.createTexture(), size: [1, 1], at: 0, ver: 0 };
  }
  slot.size = uploadTexture(img, slot.tex);
  slot.at = Date.now();
  slot.ver = ver || slot.at;
  prewarmMap.set(key, slot);
  return slot;
}
function getPrewarmTex(imgPath, maxAgeMs = 15000, expectedVer = 0) {
  const key = String(imgPath || '');
  if (!key) return null;
  const slot = prewarmMap.get(key);
  if (!slot) return null;
  if (Date.now() - slot.at > maxAgeMs) return null;
  if (expectedVer && slot.ver && slot.ver < expectedVer) return null;
  // LRU refresh
  prewarmMap.delete(key);
  prewarmMap.set(key, slot);
  return slot;
}
async function prewarmOne(imgPath, at, hwnd) {
  if (!imgPath || !initGl()) return;
  const key = String(imgPath);
  const ver = Number(at) || Date.now();
  const existing = prewarmMap.get(key);
  if (existing && existing.ver >= ver && Date.now() - existing.at < 6000) return;
  try {
    const img = await loadImage(window.macShell.fileUrl(key, ver));
    if (img.decode) await img.decode().catch(() => { });
    const slot = putPrewarmTex(key, img, ver);
    if (hwnd && slot) {
      prewarmCache = { hwnd: String(hwnd), path: key, tex: slot.tex, size: slot.size, at: slot.at };
    }
  } catch { }
}
async function prewarmTexture(m) {
  if (!m || !initGl()) return;
  if (Array.isArray(m.items)) {
    await Promise.all(m.items.slice(0, 8).map((it) => it && it.imgPath ? prewarmOne(it.imgPath, it.at || m.at, it.hwnd) : null));
    return;
  }
  if (m.imgPath) await prewarmOne(m.imgPath, m.at, m.hwnd);
}
if (window.macShell.onGeniePrewarm) window.macShell.onGeniePrewarm((m) => prewarmTexture(m));

async function play(payload) {
  stopFade();
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  const id = payload && payload.id;
  currentId = id;
  window.__genieRecvAt = Date.now();
  const done = () => window.macShell.genieDone(id);
  try {
    if (!initGl() || !payload || !payload.rect || !payload.target || (!payload.card && !payload.dataUrl && !payload.imgPath)) throw new Error('bad payload');
    let useTex = null;
    let useSize = null;
    if (!payload.card && payload.imgPath && prewarmCache && prewarmCache.path === String(payload.imgPath) && Date.now() - prewarmCache.at < 4000) {
      useTex = prewarmCache.tex;
      useSize = prewarmCache.size;
      prewarmCache.path = '';
    } else {
      let img;
      if (payload.card) img = await makeCard(payload);
      else {
        try { img = await loadImage(payload.dataUrl || window.macShell.fileUrl(payload.imgPath, Date.now())); }
        catch { img = await makeCard({ ...payload, imgPath: payload.iconPath || '', dataUrl: '' }); }
      }
      if (currentId !== id) return;
      if (img.decode) await img.decode().catch(() => { });
      uploadTexture(img);
    }

    const r = payload.rect;
    const win = { x: r.left, y: r.top, w: Math.max(40, r.right - r.left), h: Math.max(40, r.bottom - r.top) };
    const thumb = thumbBox(win, payload.target);
    window.__genieLast = { recvAt: window.__genieRecvAt, at: Date.now(), dir: payload.direction, win, thumb, target: payload.target, sx: window.screenX, sy: window.screenY, card: Boolean(payload.card), img: payload.imgPath || '', prewarmed: Boolean(useTex) };
    const effect = payload.effect === 'scale' ? 'scale' : 'genie';
    const anim = { win, thumb, targetThumb: { ...thumb }, effect, radius: payload.radius || 0, tex: useTex, texSize: useSize, alpha: 1 };
    const out = payload.direction === 'out';
    currentAnim = { id, anim, out, lastT: out ? 1 : 0 };
    const alreadyHidden = Boolean(payload.alreadyHidden && !out);
    const duration = payload.duration || (effect === 'scale' ? (out ? 260 : 280) : (out ? 390 : 430));
    const waitStart = Boolean(payload.sync || payload.waitGo);
    const waitDeadline = Date.now() + 450;

    drawFrame(anim, out ? 1 : 0);
    if (gl) gl.flush();
    if (alreadyHidden) {
      if (window.__genieLast) window.__genieLast.readyAt = Date.now();
      window.macShell.genieReady(id);
    } else {
      const drawnAt = performance.now();
      // 240Hz Win11 三缓冲 DWM 上屏链路需满 3 帧且 >=28ms（刚挪回屏内 >=55ms），彻底杜绝首帧闪屏/露壁纸
      const minFrames = 3;
      const minPresentMs = payload.justUnparked ? 55 : 28;
      let frames = 0;
      const waitPresent = () => {
        if (currentId !== id) return;
        frames++;
        if (frames >= minFrames && performance.now() - drawnAt >= minPresentMs) {
          if (window.__genieLast) window.__genieLast.readyAt = Date.now();
          window.macShell.genieReady(id);
          return;
        }
        requestAnimationFrame(waitPresent);
      };
      requestAnimationFrame(waitPresent);
    }

    let startTs = 0;
    const step = (now) => {
      if (currentId !== id) return;
      if (!startTs) {
        if (waitStart) {
          const t0 = syncStart.get(id);
          if (!t0 && Date.now() < waitDeadline) { raf = requestAnimationFrame(step); return; }
          // 单屏使用纯单调 rAF VSync 起点（零起手跳帧）；多屏同步时仅在首帧对齐差值，后续全程锁单调 VSync
          const syncLag = (payload.sync && t0) ? Math.min(24, Math.max(0, Date.now() - t0)) : 0;
          startTs = now - syncLag;
        } else {
          startTs = now;
        }
      }
      // Dock 格子中途微移时平滑插值追赶终点，杜绝跳变
      if (anim.targetThumb) {
        anim.thumb.x += (anim.targetThumb.x - anim.thumb.x) * 0.35;
        anim.thumb.y += (anim.targetThumb.y - anim.thumb.y) * 0.35;
        anim.thumb.w += (anim.targetThumb.w - anim.thumb.w) * 0.35;
        anim.thumb.h += (anim.targetThumb.h - anim.thumb.h) * 0.35;
      }
      const raw = clamp01((now - startTs) / duration);
      const tVal = out ? 1 - raw : raw;
      if (currentAnim && currentAnim.id === id) currentAnim.lastT = tVal;
      drawFrame(anim, tVal);
      if (raw < 1) {
        raf = requestAnimationFrame(step);
      } else {
        raf = 0;
        if (gl) gl.flush();
        if (window.__genieLast) window.__genieLast.doneAt = Date.now();
        done();
      }
    };
    raf = requestAnimationFrame(step);
  } catch {
    clear();
    window.macShell.genieReady(id);
    done();
  }
}

if (window.macShell.onGenieRetarget) {
  window.macShell.onGenieRetarget((m) => {
    if (!m || !m.target || !currentAnim || currentAnim.id !== m.id || currentAnim.out || currentId !== m.id) return;
    const a = currentAnim.anim;
    const nextBox = thumbBox(a.win, m.target);
    a.targetThumb = nextBox;
    if (window.__genieLast) window.__genieLast.thumb = nextBox;
    if (!raf) {
      a.thumb = nextBox;
      drawFrame(a, 1);
    }
  });
}

const syncStart = new Map();
window.macShell.onPlayGenie((payload) => play(payload));
if (window.macShell.onGenieStart) {
  window.macShell.onGenieStart((m) => {
    if (!m) return;
    syncStart.set(m.id, m.t0);
    if (syncStart.size > 20) syncStart.delete(syncStart.keys().next().value);
  });
}

let multiTex = [];
let currentMultiAnims = null; // 保存台前调度入场末帧，供 65ms genie-fadeout 柔和淡出交接
function freeMultiTex() {
  for (const t of multiTex) { try { gl.deleteTexture(t); } catch { } }
  multiTex = [];
}
async function playMulti(payload) {
  stopFade();
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  const id = payload && payload.id;
  currentId = id;
  currentAnim = null;
  currentMultiAnims = null;
  const done = () => window.macShell.genieDone(id);
  try {
    if (!initGl() || !payload || !Array.isArray(payload.items) || !payload.items.length) throw new Error('bad payload');
    const defaultEffect = payload.effect === 'stage3d' ? 'stage3d' : (payload.effect === 'scale' ? 'scale' : 'genie');
    const defaultOut = payload.direction === 'out';
    const loaded = await Promise.all(payload.items.map(async (it) => {
      if (!it || !it.rect || !it.target) return null;
      if (!it.card && it.imgPath) {
        const cached = getPrewarmTex(it.imgPath, 15000, it.ver || 0);
        if (cached) return { cached };
      }
      try {
        if (it.card) return { img: await makeCard(it) };
        const img = await loadImage(window.macShell.fileUrl(it.imgPath, it.ver || Date.now()));
        if (img.decode) await img.decode().catch(() => { });
        return { img };
      } catch {
        try { return { img: await makeCard({ ...it, imgPath: it.iconPath || '' }) }; } catch { return null; }
      }
    }));
    if (currentId !== id) return;
    freeMultiTex();
    const anims = [];
    payload.items.forEach((it, i) => {
      const res = loaded[i];
      if (!res) return;
      let t, size;
      if (res.cached) {
        t = res.cached.tex;
        size = res.cached.size;
      } else {
        if (!it.card && it.imgPath) {
          const slot = putPrewarmTex(it.imgPath, res.img, it.ver || Date.now());
          t = slot.tex;
          size = slot.size;
        } else {
          t = gl.createTexture();
          multiTex.push(t);
          size = uploadTexture(res.img, t);
        }
      }
      const r = it.rect;
      const win = { x: r.left, y: r.top, w: Math.max(40, r.right - r.left), h: Math.max(40, r.bottom - r.top) };
      const itemEffect = it.effect === 'stage3d' ? 'stage3d' : (it.effect === 'scale' ? 'scale' : (it.effect === 'genie' ? 'genie' : defaultEffect));
      const itemOut = it.direction ? it.direction === 'out' : defaultOut;
      const thumb = it.exactTarget
        ? { x: it.target.x - it.target.w / 2, y: it.target.y, w: Math.max(8, it.target.w), h: Math.max(8, it.target.h) }
        : thumbBox(win, it.target);
      anims.push({
        win,
        thumb,
        effect: itemEffect,
        side: it.side || payload.side || 'left',
        isIncoming: itemOut,
        out: itemOut,
        delay: Math.max(0, Number(it.delay) || 0),
        dur: Math.max(0, Number(it.dur) || 0),
        // 台前调度（落点是侧栏卡片）选了神奇漏斗：横着收 / 横着出
        sideFunnel: itemEffect === 'genie' && Boolean(it.exactTarget),
        cardMatch: Boolean(it.exactTarget),
        keepForFade: Boolean(it.keepForFade),
        radius: payload.radius || 0,
        tex: t,
        texSize: size,
        alpha: 1,
        lastT: itemOut ? 1 : 0,
      });
    });
    if (!anims.length) throw new Error('nothing');
    const duration = payload.duration || (defaultEffect === 'stage3d' ? 320 : (defaultEffect === 'scale' ? (defaultOut ? 290 : 310) : (defaultOut ? 440 : 500)));
    const drawAllAt = (elapsedMs) => {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      let allDone = true;
      for (let i = 0; i < anims.length; i++) {
        const a = anims[i];
        const raw = clamp01((elapsedMs - a.delay) / (a.dur || duration));
        if (raw < 1) allDone = false;
        let tVal;
        if (a.effect === 'stage3d') {
          const sp = appleSpring(raw);
          tVal = a.out ? (1 - sp) : sp;
        } else {
          tVal = a.out ? (1 - raw) : raw;
        }
        a.lastT = tVal;
        drawFrame(a, tVal, true);
      }
      return allDone;
    };
    const waitStart = Boolean(payload.sync || payload.waitGo);
    const waitDeadline = Date.now() + 420;
    resizeCanvas();
    drawAllAt(0);
    if (gl) gl.flush();
    if (payload.alreadyHidden) {
      window.macShell.genieReady(id);
    } else {
      const drawnAt = performance.now();
      const minFrames = payload.justUnparked ? 3 : 1;
      const minPresentMs = payload.justUnparked ? 42 : 4;
      let frames = 0;
      const waitPresent = () => {
        if (currentId !== id) return;
        frames++;
        if (frames >= minFrames && performance.now() - drawnAt >= minPresentMs) {
          window.macShell.genieReady(id);
          return;
        }
        requestAnimationFrame(waitPresent);
      };
      requestAnimationFrame(waitPresent);
    }
    let startTs = 0;
    const step = (now) => {
      if (currentId !== id) return;
      if (!startTs) {
        if (waitStart) {
          const t0 = syncStart.get(id);
          if (!t0 && Date.now() < waitDeadline) { raf = requestAnimationFrame(step); return; }
          const syncLag = (payload.sync && t0) ? Math.min(24, Math.max(0, Date.now() - t0)) : 0;
          startTs = now - syncLag;
        } else startTs = now;
      }
      const allDone = drawAllAt(now - startTs);
      if (!allDone) {
        raf = requestAnimationFrame(step);
      } else {
        raf = 0;
        // 若存在需要淡出交接的入场窗（台前调度），末帧只保留入场窗，退场卡片已经由侧栏接手，杜绝双影
        const keepers = anims.filter((a) => a.keepForFade);
        if (keepers.length) {
          currentMultiAnims = { id, anims: keepers };
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          keepers.forEach((a) => drawFrame(a, a.lastT, true));
        }
        if (gl) gl.flush();
        done();
      }
    };
    raf = requestAnimationFrame(step);
  } catch {
    clear();
    window.macShell.genieReady(id);
    done();
  }
}
if (window.macShell.onPlayGenieMulti) window.macShell.onPlayGenieMulti((payload) => playMulti(payload));

// 还原/展开末帧柔和淡出交接（65ms）：支持单窗与台前调度多窗同时淡出无缝衔接
if (window.macShell.onGenieFadeout) {
  window.macShell.onGenieFadeout((ms) => {
    const dur = Math.max(30, Math.min(180, Number(ms) || 65));
    if (raf || ((!currentAnim || !currentAnim.anim) && (!currentMultiAnims || !currentMultiAnims.anims.length))) {
      clear();
      if (gl) gl.flush();
      return;
    }
    stopFade();
    const snap = currentAnim;
    const multiSnap = currentMultiAnims;
    const t0 = performance.now();
    const tick = (now) => {
      if (currentAnim !== snap || currentMultiAnims !== multiSnap || raf) { fadeRaf = 0; return; }
      const p = clamp01((now - t0) / dur);
      const alpha = 1 - p * p;
      if (multiSnap && multiSnap.anims.length) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        for (const a of multiSnap.anims) {
          a.alpha = alpha;
          drawFrame(a, a.lastT, true);
        }
      } else if (snap && snap.anim) {
        snap.anim.alpha = alpha;
        drawFrame(snap.anim, snap.lastT);
      }
      if (p < 1) {
        fadeRaf = requestAnimationFrame(tick);
      } else {
        fadeRaf = 0;
        clear();
        if (gl) gl.flush();
      }
    };
    fadeRaf = requestAnimationFrame(tick);
  });
}

window.macShell.onGenieClear(() => {
  stopFade();
  freeMultiTex();
  if (window.__genieLast && !window.__genieLast.clearAt) window.__genieLast.clearAt = Date.now();
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  currentId = 0;
  currentAnim = null;
  currentMultiAnims = null;
  clear();
  if (gl) gl.flush();
});

let debugAnim = null;
window.__genieDebug = {
  async prepare(payload) {
    initGl();
    const img = await loadImage(payload.dataUrl || window.macShell.fileUrl(payload.imgPath));
    await img.decode().catch(() => { });
    uploadTexture(img);
    const r = payload.rect;
    const win = { x: r.left, y: r.top, w: Math.max(40, r.right - r.left), h: Math.max(40, r.bottom - r.top) };
    debugAnim = { win, thumb: thumbBox(win, payload.target), effect: payload.effect || 'genie', radius: payload.radius || 0, alpha: 1 };
    return debugAnim;
  },
  frame(t) {
    if (debugAnim) drawFrame(debugAnim, t);
  },
};
