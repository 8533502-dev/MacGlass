// macOS 神奇效果（Genie）/ 缩放效果（Scale）—— WebGL2 网格变形
//
// 神奇效果的做法和 macOS 一样：屏幕上先弯出一个固定的漏斗（从窗口顶边到 Dock 里的位置是一条 S 形曲线），
// 然后窗口内容顺着漏斗往下流：下面的行先走、上面的行后走，越走越快，最后缩成 Dock 里的小缩略图（保持窗口比例）。
// 还原就是倒着播。窗口截图做成纹理，按行切成网格，每帧只算每一行左右两个点的位置。
//
// 主进程发来的 payload：
//   { id, direction: 'in'|'out', effect: 'genie'|'scale', imgPath|dataUrl,
//     rect: {left,top,right,bottom}（窗口可见区域，屏幕 DIP，相对本显示器左上角）,
//     target: {x, y, w, h}（Dock 里格子的中心 x、顶边 y、宽高，DIP）, radius（窗口圆角 DIP）, duration? }
// 回给主进程：genieReady(id)（第一帧已经画好，可以真正最小化窗口了）、genieDone(id)（播完，最后一帧保持到 genie-clear）

const canvas = document.getElementById('genie-canvas');
const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: false });

const ROWS = 128;

const VS = `#version 300 es
in vec2 aPos;      // 屏幕 DIP
in vec2 aUv;
uniform vec2 uView; // 视口 DIP 尺寸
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
uniform vec2 uTexSize;  // 截图像素尺寸
uniform float uRadius;  // 圆角，截图像素
uniform float uAlpha;
out vec4 outColor;
float roundedMask(vec2 p, vec2 size, float r) {
  if (r <= 0.0) return 1.0;
  vec2 q = abs(p - size * 0.5) - (size * 0.5 - vec2(r));
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  float aa = max(fwidth(d), 0.75);
  return clamp(0.5 - d / aa, 0.0, 1.0);
}
void main() {
  vec4 c = texture(uTex, vUv);
  float m = roundedMask(vUv * uTexSize, uTexSize, uRadius) * uAlpha;
  outColor = vec4(c.rgb * m, m);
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
const posData = new Float32Array((ROWS + 1) * 2 * 2);
const uvData = new Float32Array((ROWS + 1) * 2 * 2);

function initGl() {
  if (!gl) return false;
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
  };
  posBuf = gl.createBuffer();
  uvBuf = gl.createBuffer();
  // 纹理坐标固定：第 i 行 v = i/ROWS，左 u=0 右 u=1
  for (let i = 0; i <= ROWS; i++) {
    const v = i / ROWS;
    uvData.set([0, v, 1, v], i * 4);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
  gl.bufferData(gl.ARRAY_BUFFER, uvData, gl.STATIC_DRAW);
  tex = gl.createTexture();
  return true;
}

function uploadTexture(img, into) {
  gl.bindTexture(gl.TEXTURE_2D, into || tex);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  gl.generateMipmap(gl.TEXTURE_2D); // 缩成 Dock 小图时不闪烁、不出锯齿
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const ext = gl.getExtension('EXT_texture_filter_anisotropic');
  if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  const size = [img.naturalWidth || img.width, img.naturalHeight || img.height];
  if (!into) texSize = size;
  return size;
}

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(window.innerWidth * dpr);
  const h = Math.round(window.innerHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

function clear() {
  if (!gl) return;
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
}

// ---------------- 曲线 ----------------
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (t) => t * t * (3 - 2 * t);
const smootherstep = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const easeInOutSine = (t) => 0.5 - 0.5 * Math.cos(Math.PI * t);
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// 缩略图在 Dock 格子里的位置：保持窗口比例，放进格子居中
function thumbBox(win, target) {
  const a = win.w / win.h;
  let tw = target.w;
  let th = target.w / a;
  if (th > target.h) {
    th = target.h;
    tw = target.h * a;
  }
  const cy = target.y + target.h / 2;
  return { x: target.x - tw / 2, y: cy - th / 2, w: tw, h: th };
}

// 神奇效果：t=0 是窗口原样，t=1 完全进 Dock
// 目标在窗口上方（菜单栏右上角的图标）：上下镜像后用同一套漏斗，再镜像回来——形状一样，只是朝上吸 / 从上面展开
function genieGeometry(win, thumb, t) {
  if (thumb.y + thumb.h / 2 < win.y) {
    const wf = { x: win.x, y: -(win.y + win.h), w: win.w, h: win.h };
    const tf = { x: thumb.x, y: -(thumb.y + thumb.h), w: thumb.w, h: thumb.h };
    genieGeometryDown(wf, tf, t, (i, l, y, r) => posData.set([l, -y, r, -y], (ROWS - i) * 4));
    return;
  }
  genieGeometryDown(win, thumb, t, (i, l, y, r) => posData.set([l, y, r, y], i * 4));
}

function genieGeometryDown(win, thumb, t, emit) {
  // 弯曲：前 45% 的时间里漏斗慢慢弯出来
  const bend = easeInOutSine(clamp01(t / 0.45));
  const yTop = win.y;
  const yNeck = thumb.y; // 漏斗颈部 = 缩略图顶边
  const span = Math.max(1, yNeck - yTop);
  const lStart = win.x;
  const rStart = win.x + win.w;
  const lEnd = thumb.x;
  const rEnd = thumb.x + thumb.w;

  for (let i = 0; i <= ROWS; i++) {
    const v = i / ROWS;
    // 底边一开始就往下拉，顶边晚 0.3 才动；每一行走 0.7，越走越快（被吸进去的感觉）
    const start = (1 - v) * 0.3;
    const q = clamp01((t - start) / 0.7);
    const p = Math.pow(easeInOutSine(q), 1.25);
    const yFrom = win.y + v * win.h;
    const yTo = thumb.y + v * thumb.h;
    const y = lerp(yFrom, yTo, p);

    // 漏斗固定在屏幕上：形状只跟这一行此刻的 y 有关
    const f = clamp01((y - yTop) / span);
    const s = smootherstep(f) * bend;
    const left = lerp(lStart, lEnd, s);
    const right = lerp(rStart, rEnd, s);
    emit(i, left, y, right);
  }
}

function scaleGeometry(win, thumb, t) {
  const p = easeInOutCubic(t);
  const x = lerp(win.x, thumb.x, p);
  const y = lerp(win.y, thumb.y, p);
  const w = lerp(win.w, thumb.w, p);
  const h = lerp(win.h, thumb.h, p);
  for (let i = 0; i <= ROWS; i++) {
    const yy = y + (i / ROWS) * h;
    posData.set([x, yy, x + w, yy], i * 4);
  }
}

function drawFrame(anim, t, noClear) {
  resizeCanvas();
  gl.viewport(0, 0, canvas.width, canvas.height);
  if (!noClear) {
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
  if (anim.effect === 'scale') scaleGeometry(anim.win, anim.thumb, t);
  else genieGeometry(anim.win, anim.thumb, t);

  gl.useProgram(prog);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, posData, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(loc.aPos);
  gl.vertexAttribPointer(loc.aPos, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
  gl.enableVertexAttribArray(loc.aUv);
  gl.vertexAttribPointer(loc.aUv, 2, gl.FLOAT, false, 0, 0);
  gl.uniform2f(loc.uView, window.innerWidth, window.innerHeight);
  gl.activeTexture(gl.TEXTURE0);
  const tx = anim.tex || tex;
  const ts = anim.texSize || texSize;
  gl.bindTexture(gl.TEXTURE_2D, tx);
  gl.uniform1i(loc.uTex, 0);
  gl.uniform2f(loc.uTexSize, ts[0], ts[1]);
  // 圆角按截图像素算：窗口 DIP 圆角 × (截图宽 / 窗口 DIP 宽)
  gl.uniform1f(loc.uRadius, (anim.radius || 0) * (ts[0] / anim.win.w));
  gl.uniform1f(loc.uAlpha, 1);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, (ROWS + 1) * 2);
}

// ---------------- 播放 ----------------
let raf = 0;
let currentId = 0;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

// 截不到窗口的时候（窗口已经不见了、软件不让截）：用窗口大小的一张浅色卡片 + 应用图标代替，神奇效果照样播，不会「窗口直接没了」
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

async function play(payload) {
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  const id = payload && payload.id;
  currentId = id;
  window.__genieRecvAt = Date.now();
  const done = () => window.macShell.genieDone(id);
  try {
    if (!initGl() || !payload || !payload.rect || !payload.target || (!payload.card && !payload.dataUrl && !payload.imgPath)) throw new Error('bad payload');
    let img;
    if (payload.card) img = await makeCard(payload);
    else {
      // 截图文件读不到（被清掉了）：退回卡片，动画照样播
      try { img = await loadImage(payload.dataUrl || window.macShell.fileUrl(payload.imgPath, Date.now())); }
      catch { img = await makeCard({ ...payload, imgPath: payload.iconPath || '', dataUrl: '' }); }
    }
    if (currentId !== id) return;
    if (img.decode) await img.decode().catch(() => {});
    uploadTexture(img);

    const r = payload.rect;
    const win = { x: r.left, y: r.top, w: Math.max(40, r.right - r.left), h: Math.max(40, r.bottom - r.top) };
    const thumb = thumbBox(win, payload.target);
    // 排查落点用（远程调试时读 window.__genieLast）：这次动画的起点、终点（页面坐标）和页面在屏幕上的位置
    window.__genieLast = { recvAt: window.__genieRecvAt, at: Date.now(), dir: payload.direction, win, thumb, target: payload.target, sx: window.screenX, sy: window.screenY, card: Boolean(payload.card), img: payload.imgPath || "" };
    const effect = payload.effect === 'scale' ? 'scale' : 'genie';
    const anim = { win, thumb, effect, radius: payload.radius || 0 };
    currentAnim = { id, anim, out: payload.direction === 'out' };
    const out = payload.direction === 'out';
    const duration = payload.duration || (effect === 'scale' ? (out ? 300 : 320) : (out ? 470 : 540));

    // 先画第一帧，告诉主进程可以真正最小化 / 还原窗口了（避免窗口先消失、动画后出来的空档）
    drawFrame(anim, out ? 1 : 0);
    // 等这一帧真的上了屏（两次刷新）再让主进程动窗口，不会出现窗口没了、动画还没出来的空框
    requestAnimationFrame(() => requestAnimationFrame(() => { if (window.__genieLast) window.__genieLast.readyAt = Date.now(); if (currentId === id) window.macShell.genieReady(id); }));

    let startTs = 0;
    const step = (now) => {
      if (currentId !== id) return;
      let raw;
      if (payload.sync) {
        // 几块屏一起播：等主进程发的共同起点，用墙上时间算（每块屏的窗口各自刷新，但进度一样）
        const t0 = syncStart.get(id);
        if (!t0) { raf = requestAnimationFrame(step); return; }
        raw = clamp01((Date.now() - t0) / duration);
      } else {
        if (!startTs) startTs = now;
        raw = clamp01((now - startTs) / duration);
      }
      drawFrame(anim, out ? 1 - raw : raw);
      if (raw < 1) {
        raf = requestAnimationFrame(step);
      } else {
        raf = 0;
        if (window.__genieLast) window.__genieLast.doneAt = Date.now();
        done(); // 最后一帧留着，等主进程 genie-clear（Dock 格子已经出现 / 窗口已经还原）再清
      }
    };
    raf = requestAnimationFrame(step);
  } catch {
    clear();
    window.macShell.genieReady(id);
    done();
  }
}

// 飞向 Dock 途中格子挪了位置：换成新终点（已经停在最后一帧的也挪过去）
let currentAnim = null;
if (window.macShell.onGenieRetarget) {
  window.macShell.onGenieRetarget((m) => {
    if (!m || !m.target || !currentAnim || currentAnim.id !== m.id || currentAnim.out || currentId !== m.id) return;
    const a = currentAnim.anim;
    a.thumb = thumbBox(a.win, m.target);
    if (window.__genieLast) window.__genieLast.thumb = a.thumb;
    if (!raf) drawFrame(a, 1);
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
// 显示桌面：好几个窗口一起缩进各自应用的程序坞图标 / 一起飞回来（同一个起点、同一段时长，和 macOS 一样一齐动）
// payload: { id, direction, effect, radius, duration?, sync, items: [{ imgPath, card, rect, target }] }
let multiTex = [];
function freeMultiTex() {
  for (const t of multiTex) { try { gl.deleteTexture(t); } catch { } }
  multiTex = [];
}
async function playMulti(payload) {
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  const id = payload && payload.id;
  currentId = id;
  currentAnim = null;
  const done = () => window.macShell.genieDone(id);
  try {
    if (!initGl() || !payload || !Array.isArray(payload.items) || !payload.items.length) throw new Error('bad payload');
    const effect = payload.effect === 'scale' ? 'scale' : 'genie';
    const out = payload.direction === 'out';
    const imgs = await Promise.all(payload.items.map(async (it) => {
      if (!it || !it.rect || !it.target) return null;
      try {
        if (it.card) return await makeCard(it);
        const img = await loadImage(window.macShell.fileUrl(it.imgPath, Date.now()));
        if (img.decode) await img.decode().catch(() => { });
        return img;
      } catch { try { return await makeCard({ ...it, imgPath: '' }); } catch { return null; } }
    }));
    if (currentId !== id) return;
    freeMultiTex();
    const anims = [];
    payload.items.forEach((it, i) => {
      const img = imgs[i];
      if (!img) return;
      const t = gl.createTexture();
      multiTex.push(t);
      const size = uploadTexture(img, t);
      const r = it.rect;
      const win = { x: r.left, y: r.top, w: Math.max(40, r.right - r.left), h: Math.max(40, r.bottom - r.top) };
      anims.push({ win, thumb: thumbBox(win, it.target), effect, radius: payload.radius || 0, tex: t, texSize: size });
    });
    if (!anims.length) throw new Error('nothing');
    const drawAll = (t) => anims.forEach((a, i) => drawFrame(a, t, i > 0));
    const duration = payload.duration || (effect === 'scale' ? (out ? 300 : 320) : (out ? 470 : 540));
    drawAll(out ? 1 : 0);
    requestAnimationFrame(() => requestAnimationFrame(() => { if (currentId === id) window.macShell.genieReady(id); }));
    let startTs = 0;
    const step = (now) => {
      if (currentId !== id) return;
      let raw;
      if (payload.sync) {
        const t0 = syncStart.get(id);
        if (!t0) { raf = requestAnimationFrame(step); return; }
        raw = clamp01((Date.now() - t0) / duration);
      } else {
        if (!startTs) startTs = now;
        raw = clamp01((now - startTs) / duration);
      }
      drawAll(out ? 1 - raw : raw);
      if (raw < 1) raf = requestAnimationFrame(step);
      else { raf = 0; done(); }
    };
    raf = requestAnimationFrame(step);
  } catch {
    clear();
    window.macShell.genieReady(id);
    done();
  }
}
if (window.macShell.onPlayGenieMulti) window.macShell.onPlayGenieMulti((payload) => playMulti(payload));

window.macShell.onGenieClear(() => {
  freeMultiTex();
  if (window.__genieLast && !window.__genieLast.clearAt) window.__genieLast.clearAt = Date.now();
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  currentId = 0;
  clear();
});

// 预览工具用（tests/genie-preview）：准备好一段动画，然后画任意时刻 t 的一帧
let debugAnim = null;
window.__genieDebug = {
  async prepare(payload) {
    initGl();
    const img = await loadImage(payload.dataUrl || window.macShell.fileUrl(payload.imgPath));
    await img.decode().catch(() => {});
    uploadTexture(img);
    const r = payload.rect;
    const win = { x: r.left, y: r.top, w: r.right - r.left, h: r.bottom - r.top };
    debugAnim = { win, thumb: thumbBox(win, payload.target), effect: payload.effect || 'genie', radius: payload.radius || 0 };
    return debugAnim;
  },
  frame(t) {
    if (debugAnim) drawFrame(debugAnim, t);
  },
};
