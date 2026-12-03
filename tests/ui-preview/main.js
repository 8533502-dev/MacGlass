// 界面离屏预览：把 renderer 里的某个页面用假数据渲染出来，叠在壁纸上截图。不弹窗口、不注册快捷键、不碰真系统。
//
//   PAGE=dock W=1440 H=220 OUT=/tmp/dock.png ./node_modules/.bin/electron tests/ui-preview
//
// 环境变量：
//   PAGE      renderer 下的页面名（dock / menubar / control-center / spotlight / launchpad / settings / switcher ...）
//   W,H       窗口大小（照 main.js 里这个窗口的尺寸填）
//   OUT       输出 png
//   WALL      壁纸图片（默认 .assets/wall-sonoma.jpg）；壁纸只是垫在后面——Windows 上透明窗口的 backdrop-filter 模糊不到桌面，预览也不模糊
//   WALL_Y    壁纸上对应的位置：top / bottom / center（默认 center）
//   STEPS     JSON 数组，每步 {js:"页面里执行的代码（可 await）", wait:毫秒, shot:"文件名后缀"}；不给就加载完截一张
//   SCALE     输出像素倍数（默认 2，看细节）
//   THEME     dark / light
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const env = process.env;
const W = Number(env.W || 1440);
const H = Number(env.H || 900);
const SCALE = Number(env.SCALE || 2);
const OUT = path.resolve(env.OUT || 'preview.png');
const ASSETS = env.PREVIEW_ASSETS || path.join(__dirname, '.assets');
const WALL = env.WALL || path.join(ASSETS, 'wall-sonoma.jpg');
let STEPS = null;
try { STEPS = env.STEPS ? JSON.parse(env.STEPS) : null; } catch (e) { console.error('STEPS 不是合法 JSON', e.message); process.exit(2); }

app.commandLine.appendSwitch('force-device-scale-factor', String(SCALE));
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: W, height: H, show: false, transparent: true, frame: false, backgroundColor: '#00000000',
    webPreferences: { offscreen: true, preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false },
  });
  win.webContents.setFrameRate(30);
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning' || env.DEBUG) console.log(`[page ${e.level}]`, e.message); });
  win.webContents.on('preload-error', (_e, p, err) => console.log('[preload error]', p, err));
  let last = null;
  let seq = 0;
  win.webContents.on('paint', (_e, _d, image) => { last = image; seq++; });
  const nextPaint = async () => {
    const s = seq;
    win.webContents.invalidate();
    for (let k = 0; k < 100 && seq === s; k++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 80));
    return last;
  };

  await win.loadFile(path.join(__dirname, '../../renderer', `${env.PAGE || 'dock'}.html`));
  await win.webContents.executeJavaScript('window.__preview.emitDefaults()');
  await new Promise((r) => setTimeout(r, Number(env.SETTLE || 900)));

  const wallUrl = fs.existsSync(WALL) ? 'data:image/jpeg;base64,' + fs.readFileSync(WALL).toString('base64') : '';
  const compose = async (img, out) => {
    const sheet = new BrowserWindow({ width: W, height: H, show: false, webPreferences: { offscreen: true } });
    let sImg = null;
    sheet.webContents.on('paint', (_e, _d, image) => { sImg = image; });
    await sheet.loadURL('data:text/html,<body style="margin:0;overflow:hidden"></body>');
    await sheet.webContents.executeJavaScript(`(async () => {
      const c = document.createElement('canvas'); c.width = ${W}; c.height = ${H}; c.style.cssText='width:${W}px;height:${H}px;display:block'; document.body.appendChild(c);
      const g = c.getContext('2d');
      const wall = ${JSON.stringify(wallUrl)};
      if (wall) {
        const w = new Image(); w.src = wall; await w.decode();
        const s = Math.max(${W} / w.width, 1440 / w.width, ${H} / w.height);
        const dw = w.width * s, dh = w.height * s;
        const pos = ${JSON.stringify(env.WALL_Y || 'center')};
        const oy = pos === 'top' ? 0 : pos === 'bottom' ? ${H} - dh : (${H} - dh) / 2;
        g.drawImage(w, (${W} - dw) / 2, oy, dw, dh);
      } else { g.fillStyle = '#556'; g.fillRect(0, 0, ${W}, ${H}); }
      const im = new Image(); im.src = ${JSON.stringify(img.toDataURL())}; await im.decode();
      g.drawImage(im, 0, 0, ${W}, ${H});
    })()`);
    sheet.webContents.invalidate();
    await new Promise((r) => setTimeout(r, 500));
    fs.writeFileSync(out, sImg.toPNG());
    sheet.destroy();
    console.log('wrote', out);
  };

  const steps = STEPS || [{ shot: '' }];
  for (const st of steps) {
    if (st.js) {
      try { await win.webContents.executeJavaScript(`(async () => { ${st.js} })()`); } catch (e) { console.log('[step error]', e.message); }
    }
    await new Promise((r) => setTimeout(r, st.wait == null ? 400 : st.wait));
    if (st.shot != null) {
      const img = await nextPaint();
      const out = st.shot ? OUT.replace(/\.png$/, `-${st.shot}.png`) : OUT;
      await compose(img, out);
    }
  }
  app.quit();
});
