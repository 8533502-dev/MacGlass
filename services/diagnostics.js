// 诊断上报：把这台电脑上的真实情况（应用清单和每个图标的取法结果、Dock/菜单栏/截图遮罩的事件记录、显示器和工作区）
// 传到开发者自己的服务器，开发时对症修。不传文件内容、不传窗口截图。
// 只有放了 services/diag-key.json（不进 git、不进公开安装包，只在开发者自己的更新渠道里）的安装才会上传；
// 公开发布的版本没有这个文件，什么都不传，诊断记录只留在本机 diag-live.log。
const os = require('os');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

// { "host": "...", "base": "/.../", "user": "...", "pass": "..." }
const UPLOAD = (() => {
  try {
    const k = JSON.parse(fs.readFileSync(path.join(__dirname, 'diag-key.json'), 'utf8'));
    return k && k.host && k.base && k.user && k.pass ? k : null;
  } catch { return null; }
})();
const MAX_EVENTS = 3000;
const events = [];
const counters = {};

// 同时写一份到本机 userData/diag-live.log（远程调试时直接读；超过 2MB 换新文件）
let liveFile = '';
let livePending = [];
let liveTimer = null;
function setLiveFile(p) { liveFile = p; }
function flushLive() {
  liveTimer = null;
  if (!liveFile || !livePending.length) return;
  const text = livePending.join('');
  livePending = [];
  fs.stat(liveFile, (err, st) => {
    const go = () => fs.appendFile(liveFile, text, () => { });
    if (!err && st.size > 2 * 1024 * 1024) fs.rename(liveFile, liveFile + '.1', go);
    else go();
  });
}
function log(type, data) {
  const ev = [Date.now(), type, data === undefined ? null : data];
  events.push(ev);
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  if (liveFile) {
    let line;
    try { line = `${new Date(ev[0]).toISOString()} ${type} ${JSON.stringify(ev[2])}\n`; } catch { line = `${new Date(ev[0]).toISOString()} ${type}\n`; }
    livePending.push(line);
    if (!liveTimer) liveTimer = setTimeout(flushLive, 500);
  }
}
function count(key) {
  counters[key] = (counters[key] || 0) + 1;
}

function machineId() {
  let u = '';
  try { u = os.userInfo().username; } catch { }
  return crypto.createHash('sha1').update(os.hostname() + '|' + u).digest('hex').slice(0, 10);
}

function put(name, body) {
  if (!UPLOAD) return Promise.resolve(0);
  return new Promise((resolve) => {
    const buf = Buffer.from(body);
    const req = http.request({
      host: UPLOAD.host, port: 80, method: 'PUT', path: encodeURI(UPLOAD.base + machineId() + '/' + name),
      headers: { 'Content-Type': 'application/json', 'Content-Length': buf.length, Authorization: 'Basic ' + Buffer.from(UPLOAD.user + ':' + UPLOAD.pass).toString('base64') },
      timeout: 20000,
    }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', () => resolve(0));
    req.on('timeout', () => { req.destroy(); resolve(0); });
    req.end(buf);
  });
}

// ctx：main 传进来的取数函数 { version, screen, settings(), apps(), windows(), sysInfo(), trayIcons(), runBridge }
async function buildReport(ctx, opts = {}) {
  const icons = opts.icons !== false;
  const r = {
    at: new Date().toISOString(), version: ctx.version, os: os.release(), arch: os.arch(),
    displays: [], settings: {}, counters: { ...counters }, events: events.slice(-MAX_EVENTS),
  };
  try {
    r.displays = ctx.screen.getAllDisplays().map((d) => ({ id: d.id, bounds: d.bounds, workArea: d.workArea, scale: d.scaleFactor, primary: d.id === ctx.screen.getPrimaryDisplay().id }));
  } catch { }
  try {
    const s = ctx.settings() || {};
    for (const k of Object.keys(s)) if (typeof s[k] !== 'object' || Array.isArray(s[k])) r.settings[k] = s[k];
  } catch { }
  try { r.sysInfo = ctx.sysInfo(); if (r.sysInfo) { delete r.sysInfo.fgSnap; } } catch { }
  try {
    r.windows = (ctx.windows() || []).map((w) => ({ p: w.processName, c: w.className, min: w.isMinimized, fg: w.isForeground, t: String(w.title || '').slice(0, 50), thumb: Boolean(w.thumbPath) }));
  } catch { }
  try {
    r.tray = (ctx.trayIcons() || []).map((t) => ({ p: t.processName, tip: String(t.tip || '').slice(0, 40), v: t.version, hidden: t.hidden }));
  } catch { }
  let apps = [];
  try { apps = ctx.apps() || []; } catch { }
  r.apps = apps.map((a) => ({ n: a.name, k: a.kind, c: a.category, p: a.path, t: a.target, f: a.folder, s: a.source }));
  if (opts.screens && ctx.captureStrips) {
    try { r.screens = await ctx.captureStrips(); } catch (e) { r.screens = String(e && e.message); }
  }
  if (icons && apps.length) {
    try {
      const list = apps.filter((a) => a.kind !== 'hidden' && a.path).map((a) => a.path).slice(0, 220);
      const tmp = path.join(os.tmpdir(), 'macglass-icon-debug.txt');
      fs.writeFileSync(tmp, list.join('\n'), 'utf8');
      r.iconDebug = await ctx.runBridge(['icon-debug', tmp], 90000);
    } catch (e) { r.iconDebug = String(e && e.message); }
  }
  return r;
}

let lastSentEvents = 0;
async function send(ctx, opts = {}) {
  if (!UPLOAD) return { ok: false, code: 0, disabled: true };
  const r = await buildReport(ctx, opts);
  const name = new Date().toISOString().replace(/[:.]/g, '-') + (opts.icons === false ? '-events' : '-full') + '.json';
  const code = await put(name, JSON.stringify(r));
  if (code >= 200 && code < 300) lastSentEvents = events.length ? events[events.length - 1][0] : Date.now();
  log('diag-upload', { name, code });
  return { ok: code >= 200 && code < 300, code, name };
}

// 启动 90 秒后传一份完整的；之后每 20 分钟有新事件就传一份事件记录
function start(ctx) {
  if (!UPLOAD) return;
  setTimeout(() => send(ctx, { icons: true }), 90 * 1000).unref();
  setInterval(() => {
    const last = events.length ? events[events.length - 1][0] : 0;
    if (last > lastSentEvents) send(ctx, { icons: false });
  }, 20 * 60 * 1000).unref();
}

// 公开版没有上传账号：存成一个文件放到桌面，用户发给开发者（内容和上传的一样，不含文件内容和屏幕中间的截图）
async function exportTo(ctx, filePath, opts = {}) {
  const r = await buildReport(ctx, opts);
  r.machine = machineId();
  try {
    if (liveFile && fs.existsSync(liveFile)) r.liveLog = fs.readFileSync(liveFile, 'utf8').slice(-600000);
  } catch { }
  fs.writeFileSync(filePath, JSON.stringify(r));
  log('diag-export', { size: fs.statSync(filePath).size });
  return { ok: true, path: filePath };
}

function enabled() { return Boolean(UPLOAD); }

// ── 用户反馈（设置 / 苹果菜单「反馈问题…」）：和诊断信息走同一个上传通道，放在 <机器>/feedback-<时间>/ 下 ──
// 一个文件边读边传（视频也不整个读进内存），onProgress(已传字节)
// range：{ start, end }（含 end）只传这一段——服务器一次最多收 8 MB 左右，大文件分段传
function putFile(name, filePath, onProgress, range) {
  if (!UPLOAD) return Promise.resolve(0);
  return new Promise((resolve) => {
    let size = 0;
    try { size = fs.statSync(filePath).size; } catch { resolve(0); return; }
    if (range) size = range.end - range.start + 1;
    const req = http.request({
      host: UPLOAD.host, port: 80, method: 'PUT', path: encodeURI(UPLOAD.base + machineId() + '/' + name),
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': size, Authorization: 'Basic ' + Buffer.from(UPLOAD.user + ':' + UPLOAD.pass).toString('base64') },
      timeout: 120000,
    }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', () => resolve(0));
    req.on('timeout', () => { req.destroy(); resolve(0); });
    const rs = range ? fs.createReadStream(filePath, { start: range.start, end: range.end }) : fs.createReadStream(filePath);
    let sent = 0;
    rs.on('data', (chunk) => { sent += chunk.length; if (onProgress) onProgress(sent); });
    rs.on('error', () => { req.destroy(); resolve(0); });
    rs.pipe(req);
  });
}
function putText(name, text) { return put(name, text); }
const report = (ctx, opts) => buildReport(ctx, opts);

module.exports = { log, count, send, exportTo, start, machineId, setLiveFile, enabled, putFile, putText, report };
