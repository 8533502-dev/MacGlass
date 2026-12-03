// 神奇效果逐帧预览：在 Mac 上离屏渲染（不弹窗口、不注册快捷键），把 t=0…1 的帧拼成一张图。
//   IMG=窗口截图.png OUT=输出.png [EFFECT=genie|scale] [RECT=left,top,right,bottom] [TARGET=x,y,w,h] [FRAMES=12]
//   npx electron tests/genie-preview
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const W = 1440;
const H = 900;
const env = process.env;
const num = (s, d) => (s ? s.split(',').map(Number) : d);
const [rl, rt, rr, rb] = num(env.RECT, [180, 120, 940, 640]);
const [tx, ty, tw, th] = num(env.TARGET, [1010, 832, 48, 48]);
const frames = Number(env.FRAMES || 12);

app.disableHardwareAcceleration = app.disableHardwareAcceleration; // 用默认 GPU（离屏也能跑 WebGL2）
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: W, height: H, show: false, transparent: true, frame: false,
    webPreferences: { offscreen: true, preload: path.join(__dirname, 'preload.js'), contextIsolation: true },
  });
  win.webContents.setFrameRate(60);
  // 离屏窗口的 capturePage 在这台 Mac 上会报 UnknownVizError，改用 paint 事件拿每一帧
  let lastPaint = null;
  let paintSeq = 0;
  win.webContents.on('paint', (_e, _dirty, image) => { lastPaint = image; paintSeq++; });
  const nextPaint = async () => {
    const start = paintSeq;
    win.webContents.invalidate();
    for (let k = 0; k < 100 && paintSeq === start; k++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 60));
    return lastPaint;
  };
  win.webContents.on('console-message', (e) => console.log('[page]', e.message));
  const log = (...a) => env.DEBUG && console.log('[preview]', ...a);
  await win.loadFile(path.join(__dirname, '../../renderer/genie.html'));
  // 背景：壁纸 + 一条假的 Dock，方便看动画落点
  await win.webContents.executeJavaScript(`(() => {
    const bg = document.createElement('div');
    bg.style.cssText = 'position:fixed;inset:0;z-index:-1;background:linear-gradient(160deg,#5b6b8c 0%,#c9a27e 55%,#e8c9a8 100%)';
    const dock = document.createElement('div');
    dock.style.cssText = 'position:fixed;left:${W / 2 - 330}px;bottom:10px;width:660px;height:64px;border-radius:22px;background:rgba(255,255,255,0.28);border:1px solid rgba(255,255,255,0.45)';
    const slot = document.createElement('div');
    slot.style.cssText = 'position:fixed;left:${tx - tw / 2}px;top:${ty}px;width:${tw}px;height:${th}px;outline:1px dashed rgba(255,255,255,0.8)';
    bg.appendChild(dock); bg.appendChild(slot);
    document.body.style.background = 'transparent';
    document.body.prepend(bg);
  })()`);
  log('loaded');
  await win.webContents.executeJavaScript(`window.__genieDebug.prepare(${JSON.stringify({
    imgPath: path.resolve(env.IMG),
    rect: { left: rl, top: rt, right: rr, bottom: rb },
    target: { x: tx, y: ty, w: tw, h: th },
    effect: env.EFFECT || 'genie',
    radius: Number(env.RADIUS || 8),
  })})`);
  log('prepared');
  const outDir = env.OUT_DIR || path.dirname(path.resolve(env.OUT));
  const shots = [];
  for (let i = 0; i <= frames; i++) {
    const t = i / frames;
    await win.webContents.executeJavaScript(`window.__genieDebug.frame(${t})`);
    log('frame', i);
    const img = await nextPaint();
    const p = path.join(outDir, `frame-${String(i).padStart(2, '0')}.png`);
    fs.writeFileSync(p, img.toPNG());
    shots.push(p);
  }
  // 拼成一张 4 列的图
  const cols = 4;
  const scale = 0.25;
  const cw = W * scale;
  const ch = H * scale;
  const rows = Math.ceil(shots.length / cols);
  const sheet = new BrowserWindow({ width: cw * cols, height: ch * rows, show: false, webPreferences: { offscreen: true } });
  let sheetImg = null;
  sheet.webContents.on('paint', (_e, _d, image) => { sheetImg = image; });
  await sheet.loadURL('data:text/html,<body style="margin:0;background:#111"></body>');
  await sheet.webContents.executeJavaScript(`(async () => {
    const files = ${JSON.stringify(shots.map((p) => 'data:image/png;base64,' + fs.readFileSync(p).toString('base64')))};
    const c = document.createElement('canvas'); c.width = ${cw * cols}; c.height = ${ch * rows}; document.body.appendChild(c);
    const g = c.getContext('2d'); g.font = '14px sans-serif'; g.fillStyle = '#fff';
    for (let i = 0; i < files.length; i++) {
      const im = new Image(); im.src = files[i]; await im.decode();
      const x = (i % ${cols}) * ${cw}, y = Math.floor(i / ${cols}) * ${ch};
      g.drawImage(im, x, y, ${cw}, ${ch});
      g.fillText('t=' + (i / ${frames}).toFixed(2), x + 6, y + 18);
    }
  })()`);
  sheet.webContents.invalidate();
  await new Promise((r) => setTimeout(r, 600));
  fs.writeFileSync(path.resolve(env.OUT), sheetImg.toPNG());
  console.log('wrote', env.OUT);
  app.quit();
});
