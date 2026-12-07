const { execFile, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');
const { shell } = require('electron');
const { buildCatalog } = require('./app-catalog');

const BRIDGE_PATH = path.join(__dirname, 'win32-bridge.exe');
const SMTC_SCRIPT = path.join(__dirname, 'smtc-reader.ps1');
let watchdogProc = null;
let quickLookProc = null;
let taskbarHidden = false;

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.ico', '.avif']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.mkv', '.m4v']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac']);
const TEXT_EXTS = new Set([
  '.txt', '.md', '.markdown', '.json', '.js', '.ts', '.tsx', '.jsx', '.py', '.cs', '.c', '.cpp', '.h',
  '.html', '.css', '.scss', '.xml', '.yml', '.yaml', '.toml', '.ini', '.env', '.log', '.sh', '.ps1', '.bat', '.csv', '.sql', '.rs', '.go', '.java',
]);

// 每种命令新开了多少次进程（体检看空闲时有没有东西在不停地开进程：一小时上千次会让杀毒多的电脑隔几秒卡一下）
const bridgeSpawnCount = new Map();
function bridgeSpawnStats() { return Object.fromEntries(bridgeSpawnCount); }
function runBridge(args, timeoutMs = 4000) {
  const cmd = String((args && args[0]) || '');
  bridgeSpawnCount.set(cmd, (bridgeSpawnCount.get(cmd) || 0) + 1);
  return new Promise((resolve) => {
    if (!fs.existsSync(BRIDGE_PATH)) {
      return resolve({ error: 'win32-bridge.exe not found' });
    }
    execFile(BRIDGE_PATH, args, { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
      if (err) {
        return resolve({ error: err.message });
      }
      try {
        resolve(JSON.parse((stdout || '').trim() || '{}'));
      } catch {
        resolve({ raw: stdout });
      }
    });
  });
}

// 常驻 bridge（bridge serve）：系统信息每 0.5 秒、窗口列表每秒都要查，常驻一个进程按行收发，不用每次启动新进程。
// 出错/超时就杀掉重开；启动不了（老版本 exe）就退回每次 execFile。
// MacGlass 自己的后台进程（钩子、常驻服务）也用高优先级：系统忙的时候鼠标钩子、菜单栏、Dock 照样跟手
let highPrio = true;
function setHighPriority(on) { highPrio = Boolean(on); }
function boost(p) {
  try { if (p && p.pid) os.setPriority(p.pid, highPrio ? os.constants.priority.PRIORITY_HIGH : os.constants.priority.PRIORITY_NORMAL); } catch { }
  return p;
}

function createBridgeServer(name, { background = false } = {}) {
  let proc = null;
  let buf = '';
  let current = null; // { resolve, timer }
  const queue = [];
  let broken = 0;
  let brokenAt = 0;
  const fail = () => { broken++; brokenAt = Date.now(); };

  // 每个进程的事件只管它自己：以前超时重开后，旧进程晚到的 exit 会把新进程的引用清掉（新进程成了没人管的孤儿、
  // 正在等的请求被判失败），旧进程晚到的输出也会混进新进程的回复里（请求拿到别人的答案）
  function start() {
    if (proc || !fs.existsSync(BRIDGE_PATH)) return;
    let p;
    try {
      p = spawn(BRIDGE_PATH, ['serve'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      // 后台活（桌面图标整理、灵动岛数据）不用高优先级，不和前台的软件、游戏抢 CPU；跟手的那些照旧
      if (!background) boost(p);
    } catch {
      return;
    }
    proc = p;
    buf = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (chunk) => {
      if (proc !== p) return;
      buf += chunk;
      let idx;
      while (proc === p && (idx = buf.indexOf('\u0001END')) >= 0) {
        const text = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 4).replace(/^\r?\n/, '');
        finish(text);
      }
    });
    p.on('error', () => { if (proc === p) { reset(); if (current) finish(null); } });
    p.on('exit', () => { if (proc !== p) return; proc = null; buf = ''; if (current) { fail(); finish(null); } });
    p.stdin.on('error', () => { });
  }

  function reset() {
    const p = proc;
    proc = null;
    buf = '';
    if (p) { try { p.kill(); } catch { } }
    fail();
  }

  function finish(text) {
    const job = current;
    current = null;
    if (!job) return;
    clearTimeout(job.timer);
    let val = null;
    if (text) {
      try { val = JSON.parse(text); broken = 0; } catch { val = null; }
    }
    job.resolve(val);
    pump();
  }

  function pump() {
    if (current || queue.length === 0) return;
    // 常驻模式连着坏了 3 次：先退回每次开进程的老办法，30 秒后再试常驻（以前退回去就再也不回来，每 0.5 秒开一个进程）
    if (broken >= 3 && Date.now() - brokenAt < 30000) {
      const job = queue.shift();
      runBridge(job.args, job.timeoutMs).then((v) => { job.resolve(v); pump(); });
      return;
    }
    if (broken >= 3) broken = 2; // 再试一次常驻，再坏就又退回 30 秒
    start();
    if (!proc) { broken = 3; brokenAt = Date.now(); pump(); return; }
    const job = queue.shift();
    current = job;
    job.timer = setTimeout(() => {
      // 卡住了：重开进程，这一次返回 error
      reset();
      finish(null);
    }, job.timeoutMs);
    try {
      proc.stdin.write(JSON.stringify(job.args) + '\n');
    } catch {
      reset();
      finish(null);
    }
  }

  return {
    request(args, timeoutMs = 4000) {
      return new Promise((resolve) => {
        queue.push({ args, timeoutMs, resolve: (v) => resolve(v == null ? { error: `${name} bridge failed` } : v) });
        pump();
      });
    },
    stop() { if (proc) { try { proc.stdin.end(); } catch { } } },
  };
}
const sysInfoServer = createBridgeServer('system-info');
const windowsServer = createBridgeServer('windows');
// 跟着菜单栏挪窗口的动画单独一个常驻进程：不和系统信息查询排队，碰顶时窗口和菜单栏同时动
const motionServer = createBridgeServer('motion');
// 点 Dock / 标题栏要马上见效的窗口操作（最小化、还原、最大化、关闭、截窗口）也走常驻进程：
// 以前每次新开一个 win32-bridge.exe，别人电脑上杀毒软件一扫，每下多等几百毫秒，看起来就是「点了没反应 / 神奇效果卡一下」（1.0.5）
const actionServer = createBridgeServer('actions');
// 调度中心：取窗口位置和批量截图各一个常驻进程（以前每按一次 F3 都现开一个进程，光启动就要 0.2~0.4 秒）
const mcRectServer = createBridgeServer('mc-rects');
const mcCaptureServer = createBridgeServer('mc-capture');
// 点一下就要有反应的命令（音量、亮度、媒体键、平铺、切桌面、强制退出…）也走常驻进程；唤醒应用和露出桌面会等一会儿，各用一个，不挡别的
const quickServer = createBridgeServer('quick');
// 桌面图标排列、小组件压到底层、确认任务栏藏着这类后台活：单独一个进程。以前和音量、亮度、控制中心截背景共用 quick，
// 资源管理器慢的时候（桌面图标那几个命令要跨进程问它），调音量、开控制中心都跟着等
const deskServer = createBridgeServer('desk', { background: true });
const wakeServer = createBridgeServer('wake');
const revealServer = createBridgeServer('reveal');
// 灵动岛中枢：系统性能 / 蓝牙电量 / 剪贴板序号（CPU、网速要靠前后两次的差值，必须是同一个常驻进程）
const hubServer = createBridgeServer('hub', { background: true });
// 大写锁定 / 输入法中英文切换（快速查看那个常驻进程的键盘钩子报上来）
let winMoveHandler = null;
function setWinMoveHandler(fn) { winMoveHandler = typeof fn === 'function' ? fn : null; }
let keyStateHandler = null;
function setKeyStateHandler(fn) { keyStateHandler = typeof fn === 'function' ? fn : null; }
async function viaServer(server, args, timeoutMs = 4000) {
  const r = await server.request(args, timeoutMs).catch(() => null);
  if (r && !r.error) return r;
  return runBridge(args, timeoutMs); // 常驻进程不行就退回老办法
}
// 调度中心的实时缩略图宿主（截不到画面的窗口用系统的 DWM 缩略图显示）：常驻，标准输入发 show/hide/snap
let liveProc = null;
let liveBuf = '';
let liveHandler = null;
function startLiveThumbHost(onEvent) {
  if (onEvent) liveHandler = onEvent;
  if (liveProc || !fs.existsSync(BRIDGE_PATH)) return;
  try {
    liveProc = boost(spawn(BRIDGE_PATH, ['live-thumb-host', String(process.pid)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }));
  } catch { liveProc = null; return; }
  liveBuf = '';
  liveProc.stdout.setEncoding('utf8');
  liveProc.stdout.on('data', (chunk) => {
    liveBuf += chunk;
    let i;
    while ((i = liveBuf.indexOf('\n')) >= 0) {
      const line = liveBuf.slice(0, i).trim();
      liveBuf = liveBuf.slice(i + 1);
      if (!line) continue;
      try { const m = JSON.parse(line); if (liveHandler) liveHandler(m); } catch { }
    }
  });
  const p = liveProc;
  p.on('exit', () => { if (liveProc === p) liveProc = null; });
  p.on('error', () => { if (liveProc === p) liveProc = null; });
  p.stdin.on('error', () => { });
}
function liveThumbSend(line) {
  startLiveThumbHost();
  if (!liveProc) return false;
  try { liveProc.stdin.write(line + '\n'); return true; } catch { return false; }
}
function stopLiveThumbHost() {
  if (liveProc) { try { liveProc.stdin.end(); } catch { } }
  liveProc = null;
}
// 启动后先把常驻进程开好，第一次按 F3、点按钮也不用等
function warmBridgeServers() {
  mcRectServer.request(['window-rects'], 3000).catch(() => { });
  mcCaptureServer.request(['capture-many', '1280'], 3000).catch(() => { });
  actionServer.request(['window-normal-rect', '0'], 3000).catch(() => { });
  quickServer.request(['volume-get'], 4000).catch(() => { });
  wakeServer.request(['window-normal-rect', '0'], 3000).catch(() => { });
  revealServer.request(['window-normal-rect', '0'], 3000).catch(() => { });
}
async function bridgeAction(args, timeoutMs = 3000) {
  const r = await actionServer.request(args, timeoutMs);
  if (r && r.error) return runBridge(args, timeoutMs); // 常驻进程不行就退回老办法
  return r;
}
function shiftWindow(hwnd, dy, ms = 280) {
  return motionServer.request(['window-shift', String(hwnd), String(Math.round(dy)), String(ms)], 2000);
}

// 先让守护进程自己收尾（注销顶部 appbar、恢复任务栏和自动隐藏设置），1.5 秒还没退再强杀
async function stopWatchdog() {
  const p = watchdogProc;
  watchdogProc = null;
  if (!p) return;
  await runBridge(['watchdog-stop'], 3000).catch(() => null);
  // 等它自己收尾退出（关掉守卫、按原样恢复任务栏），1.5 秒还没退才强杀
  await new Promise((res) => {
    if (p.exitCode !== null) return res();
    const t = setTimeout(res, 1500);
    p.once('exit', () => { clearTimeout(t); res(); });
  });
  try { if (p.exitCode === null) p.kill(); } catch { }
}

// 界面是否还在响应（main.js 设置：程序坞窗口卡住时返回 false，心跳就停）
let watchdogHealthy = () => true;
function setWatchdogHealth(fn) { if (typeof fn === 'function') watchdogHealthy = fn; }

// origAutoHide：任务栏原来是不是「自动隐藏」（1/0，-1 不知道），守护进程退出时按它恢复
function startWatchdog(topBarPhysicalPx = 30, origAutoHide = -1) {
  if (watchdogProc || !fs.existsSync(BRIDGE_PATH)) return;
  try {
    const wp = spawn(BRIDGE_PATH, ['watchdog', String(process.pid), String(Math.round(topBarPhysicalPx)), String(origAutoHide)], {
      detached: true,
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
    });
    watchdogProc = wp;
    boost(wp);
    // 心跳：每秒一行。主进程卡住（定时器不走）或界面卡住（watchdogHealthy 返回 false）超过 8 秒，守护进程先把任务栏还回来
    const beat = setInterval(() => {
      if (watchdogProc !== wp || !wp.stdin || wp.stdin.destroyed) { clearInterval(beat); return; }
      let ok = true;
      try { ok = watchdogHealthy() !== false; } catch { }
      if (ok) { try { wp.stdin.write('.\n'); } catch { } }
    }, 1000);
    try { wp.stdin.on('error', () => { }); } catch { }
    wp.on('error', () => { clearInterval(beat); if (watchdogProc === wp) watchdogProc = null; });
    wp.on('exit', () => { clearInterval(beat); if (watchdogProc === wp) watchdogProc = null; });
    wp.unref();
    try { wp.stdin.unref && wp.stdin.unref(); } catch { }
  } catch {
    watchdogProc = null;
  }
}

async function setWorkArea(topMargin, bottomMargin) {
  return runBridge(['workarea', String(topMargin), String(bottomMargin)]);
}

// 指定显示器（物理像素坐标里的一个点）的工作区：顶部、底部各留多少物理像素
async function setWorkAreaAt(x, y, topPx, bottomPx) {
  return runBridge(['workarea-at', String(Math.round(x)), String(Math.round(y)), String(Math.max(0, Math.round(topPx))), String(Math.max(0, Math.round(bottomPx)))]);
}

// 应用栏（程序坞常驻时的底部、副屏菜单栏常驻时的顶部）：每条一个 bridge 进程（edgebar），MacGlass 退出或被杀它自己注销。
// bars：[{ edge: 'top'|'bottom', x, y, px }]（x/y 是那块屏上一点的物理像素坐标）。和上次一样就什么都不做
let edgeBarSig = '';
let edgeBarProcs = [];
let edgeBarQueue = Promise.resolve();
function setEdgeBars(bars) {
  const run = async () => {
    const list = (bars || []).filter((b) => b && b.px > 0).map((b) => ({ edge: b.edge === 'top' ? 'top' : 'bottom', x: Math.round(b.x), y: Math.round(b.y), px: Math.round(b.px) }));
    const sig = JSON.stringify(list);
    if (sig === edgeBarSig) return { ok: true, same: true };
    // 先把旧的全部注销（等它们还回工作区），再登记新的
    if (edgeBarSig && edgeBarSig !== '[]') await runBridge(['edgebar-stop'], 4000).catch(() => null);
    for (const p of edgeBarProcs) setTimeout(() => { try { p.kill(); } catch { } }, 2000);
    edgeBarProcs = [];
    edgeBarSig = sig;
    if (!fs.existsSync(BRIDGE_PATH)) return { ok: false };
    for (const b of list) {
      try {
        const p = boost(spawn(BRIDGE_PATH, ['edgebar', String(process.pid), b.edge, String(b.x), String(b.y), String(b.px)], { detached: true, stdio: 'ignore', windowsHide: true }));
        p.on('error', () => { });
        p.unref();
        edgeBarProcs.push(p);
      } catch { }
    }
    return { ok: true, count: list.length };
  };
  edgeBarQueue = edgeBarQueue.then(run, run);
  return edgeBarQueue;
}

let taskbarQueue = Promise.resolve();

function setTaskbarVisible(visible, scaleFactor = 1, bottomReserveLogicalPx = 0) {
  taskbarHidden = !visible;
  const run = () => applyTaskbarVisible(visible, scaleFactor, bottomReserveLogicalPx);
  taskbarQueue = taskbarQueue.then(run, run);
  return taskbarQueue;
}

// 原生任务栏占的位置（逻辑像素）。启动时由 main.js 按真实工作区填进来；默认底部 48（Win11）
let nativeInsets = { top: 0, bottom: 48 };
function setNativeInsets(insets) {
  if (!insets) return;
  const top = Math.max(0, Math.min(200, Math.round(Number(insets.top) || 0)));
  const bottom = Math.max(0, Math.min(200, Math.round(Number(insets.bottom) || 0)));
  if (top || bottom) nativeInsets = { top, bottom };
}

let autoHideOrig = -1;       // 这次运行里第一次打开自动隐藏前，任务栏原来的状态
let storedAutoHideOrig = -1; // 上次运行记下的（上次被强杀没来得及恢复时，以它为准）
function setStoredAutoHideOrig(v) { storedAutoHideOrig = typeof v === 'number' ? v : -1; }
function getTaskbarAutoHideOrig() { return autoHideOrig; }

// 菜单栏这一条要不要让出来：
//   false（默认，和 macOS 全屏一样）：最大化的窗口铺满整个屏幕，菜单栏自动隐藏，鼠标碰到最上沿才滑下来
//   true：菜单栏一直占着最上面一条，最大化的窗口停在它下面
let reserveTop = false;
let watchdogTop = -1;
function setReserveTop(v) { reserveTop = Boolean(v); }

async function applyTaskbarVisible(visible, scaleFactor = 1, bottomReserveLogicalPx = 0) {
  const sf = Number(scaleFactor) > 0 ? Number(scaleFactor) : 1;
  const topPx = reserveTop ? Math.round(24 * sf) : 0; // 菜单栏 24pt（和 main.js 的 MENUBAR_H 一致）
  if (!visible) {
    if (watchdogProc && watchdogTop !== topPx) await stopWatchdog(); // 换了模式：守护进程按新的方式重开
    watchdogTop = topPx;
    // 1. 任务栏设成「自动隐藏」：资源管理器就不再给它留底部那一条（以前全屏/最大化底下总空一条）
    // 2. 再把任务栏窗口藏起来
    // 3. 守护进程把菜单栏这一条登记成顶部 appbar：最大化窗口停在菜单栏下面，系统也不会再把工作区改回去
    const r = await runBridge(['taskbar-autohide', 'on']);
    if (autoHideOrig < 0) autoHideOrig = storedAutoHideOrig >= 0 ? storedAutoHideOrig : (r && typeof r.prev === 'number' ? r.prev : -1);
    await runBridge(['taskbar', 'hide']);
    startWatchdog(topPx, autoHideOrig);
    // 程序坞设成「不自动隐藏」时，最大化窗口要停在程序坞上面：底部再留出程序坞的高度（默认自动隐藏，不走这里）
    if (bottomReserveLogicalPx > 0) setTimeout(() => { setWorkArea(topPx, Math.round(bottomReserveLogicalPx * sf)).catch(() => {}); }, 1500);
  } else {
    await stopWatchdog();
    // 撤掉的「自动隐藏栏」登记还回去（守护进程被强制结束时它自己来不及还）
    if (autoHideOrig === 0) await runBridge(['taskbar-autohide', 'off']);
    else await runBridge(['taskbar-autohide', 'restore-edges']);
    await runBridge(['taskbar', 'show']);
    if (autoHideOrig !== 1) await setWorkArea(Math.round(nativeInsets.top * sf), Math.round(nativeInsets.bottom * sf));
  }
  return { ok: true, hidden: taskbarHidden };
}

// 每 3.5 秒确认一次任务栏还藏着：走常驻的 bridge（以前每次新开一个进程，一小时上千次，杀毒软件多的电脑上隔几秒卡一下）
async function enforceTaskbarHidden() {
  if (taskbarHidden) {
    await viaServer(deskServer, ['taskbar', 'hide'], 3000);
  }
}

function cleanupTempCaches(maxAgeMs = 6 * 3600 * 1000) {
  const now = Date.now();
  // 1.0.7 及以前可能存下了黑图或截到别的窗口的图（按窗口句柄命名，窗口没关就一直被拿来用）：升级后清一次
  try {
    const dir = path.join(os.tmpdir(), 'mac-glass-thumbs');
    const mark = path.join(dir, '.clean-v2');
    if (fs.existsSync(dir) && !fs.existsSync(mark)) {
      for (const e of fs.readdirSync(dir)) { try { fs.unlinkSync(path.join(dir, e)); } catch { } }
      fs.writeFileSync(mark, '1');
    }
  } catch { }
  for (const name of ['mac-glass-thumbs', 'mac-glass-icons']) {
    const dir = path.join(os.tmpdir(), name);
    let entries = [];
    try { entries = fs.readdirSync(dir); } catch { continue; }
    // 图标缓存可以留久一点，缩略图 6 小时没更新就是已经关掉的窗口
    const limit = name === 'mac-glass-icons' ? 7 * 24 * 3600 * 1000 : maxAgeMs;
    for (const e of entries) {
      const full = path.join(dir, e);
      try {
        if (now - fs.statSync(full).mtimeMs > limit) fs.unlinkSync(full);
      } catch { }
    }
  }
}

// 神奇效果期间关掉 Windows 自带的最小化动画。bridge 进程守着：标准输入关闭或 MacGlass 退出/崩溃时恢复原设置
function startAnimGuard(restoreTo = -1, onOrig = null) {
  if (!fs.existsSync(BRIDGE_PATH)) return null;
  try {
    const proc = boost(spawn(BRIDGE_PATH, ['anim-guard', String(process.pid), String(restoreTo)], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    }));
    proc.on('error', () => { });
    proc.stdout.setEncoding('utf8');
    proc.stdout.once('data', (line) => {
      try {
        const msg = JSON.parse(String(line).trim().split(/\r?\n/)[0]);
        if (onOrig && typeof msg.orig === 'number') onOrig(msg.orig);
      } catch { }
    });
    if (proc.stdin) proc.stdin.on('error', () => { });
    return proc;
  } catch {
    return null;
  }
}

// 神奇效果播放期间临时关掉系统的最小化/还原动画（不然两个动画叠在一起）
function pauseAnimGuard(proc) {
  if (!proc) return;
  try { proc.stdin.write('pause\n'); } catch { }
}
function resumeAnimGuard(proc) {
  if (!proc) return;
  try { proc.stdin.write('resume\n'); } catch { }
}

function stopAnimGuard(proc) {
  if (!proc) return;
  try { proc.stdin.end('restore\n'); } catch { }
}

function isTaskbarHidden() {
  return taskbarHidden;
}

// 快速查看开着时，跟着资源管理器 / 桌面上的选中换预览
let quickLookSelectHandler = null;
function setQuickLookFollow(on, currentPath = '', onSelect = null) {
  quickLookSelectHandler = on ? onSelect : null;
  try { if (quickLookProc && quickLookProc.stdin && quickLookProc.stdin.writable) quickLookProc.stdin.write(on ? `follow 1 ${String(currentPath).replace(/[\r\n]/g, '')}\n` : 'follow 0\n'); } catch { }
}
function startQuickLookDaemon(onTrigger, onMinimizeStart, onForeground) {
  stopQuickLookDaemon();
  if (!fs.existsSync(BRIDGE_PATH)) return;
  try {
    quickLookProc = boost(spawn(BRIDGE_PATH, ['quicklook-daemon', String(process.pid)], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    }));
    quickLookProc.stdin.on('error', () => { });
    let buffer = '';
    quickLookProc.stdout.setEncoding('utf8');
    quickLookProc.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed);
          if (msg && msg.event === 'quicklook' && msg.path && onTrigger) {
            onTrigger(msg.path, msg.origin || null);
          } else if (msg && msg.event === 'ql-select' && msg.path && quickLookSelectHandler) {
            quickLookSelectHandler(msg.path, msg.origin || null);
          } else if (msg && msg.event === 'minimize-start' && msg.hwnd && onMinimizeStart) {
            onMinimizeStart(String(msg.hwnd));
          } else if (msg && msg.event === 'foreground' && onForeground) {
            onForeground(String(msg.hwnd || ''), Boolean(msg.overlay), Boolean(msg.fs));
          } else if (msg && msg.event === 'win-move' && winMoveHandler) {
            try { winMoveHandler(msg); } catch { }
          } else if (msg && (msg.event === 'caps' || msg.event === 'ime') && keyStateHandler) {
            try { keyStateHandler(msg); } catch { }
          }
        } catch {
          // ignore
        }
      }
    });
    // 只清自己：快速关开一次，旧进程晚到的 exit 会把新进程的引用清掉，下次再开就多出一个（两个钩子、事件发两遍）
    const me = quickLookProc;
    quickLookProc.on('error', () => {
      if (quickLookProc === me) quickLookProc = null;
    });
    quickLookProc.on('exit', () => {
      if (quickLookProc !== me) return;
      quickLookProc = null;
    });
  } catch {
    quickLookProc = null;
  }
}

// 桌面鼠标：单击桌面空白处 / 右键桌面空白处（右键会被拦下来，改弹我们的 Mac 样式菜单），带异常退出指数退避自愈看门狗
let desktopMouseProc = null;
let desktopMouseDesired = null;
let desktopMouseRestartTimer = null;
let desktopMouseCrashTimes = [];

function scheduleDesktopMouseHeal() {
  if (!desktopMouseDesired || desktopMouseRestartTimer) return;
  const now = Date.now();
  desktopMouseCrashTimes = desktopMouseCrashTimes.filter((t) => now - t < 60000);
  if (desktopMouseCrashTimes.length >= 5) return; // 1 分钟内连续异常超过 5 次暂停自动拉起，避免死循环
  desktopMouseCrashTimes.push(now);
  const delay = Math.min(8000, 1000 * Math.pow(2, desktopMouseCrashTimes.length - 1));
  desktopMouseRestartTimer = setTimeout(() => {
    desktopMouseRestartTimer = null;
    if (desktopMouseDesired && !desktopMouseProc) {
      const { onEvent, opts } = desktopMouseDesired;
      startDesktopMouse(onEvent, opts, true);
    }
  }, delay);
}

// opts.barDip：菜单栏高度（逻辑像素）。给了就由这个进程管「窗口不能跑到菜单栏下面」
function startDesktopMouse(onEvent, opts = {}, isHeal = false) {
  stopDesktopMouse();
  if (!isHeal) desktopMouseCrashTimes = [];
  desktopMouseDesired = { onEvent, opts };
  if (!fs.existsSync(BRIDGE_PATH)) return;
  try {
    const args = ['desktop-mouse', String(process.pid)];
    if (opts.noMin) args.push('nomin');
    if (opts.barDip > 0) args.push(`bar=${Math.round(opts.barDip)}`);
    const proc = boost(spawn(BRIDGE_PATH, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }));
    desktopMouseProc = proc;
    if (desktopMouseTapOn) { try { proc.stdin.write('tap 1\n'); } catch { } }
    try { proc.stdin.write(dockResistLine + '\n' + dockBlurLine + '\n'); } catch { }
    let buf = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      buf += chunk;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        try {
          const msg = JSON.parse(line.trim());
          if (msg && msg.event && onEvent) onEvent(msg);
        } catch { }
      }
    });
    const onUnexpectedEnd = () => {
      if (desktopMouseProc !== proc) return;
      desktopMouseProc = null;
      if (desktopMouseDesired) scheduleDesktopMouseHeal();
    };
    proc.on('error', onUnexpectedEnd);
    proc.on('exit', onUnexpectedEnd);
  } catch {
    desktopMouseProc = null;
    if (desktopMouseDesired) scheduleDesktopMouseHeal();
  }
}
function isDesktopMouseRunning() { return Boolean(desktopMouseProc); }
// 菜单栏的菜单开着时让桌面鼠标进程报告每一次按下（点菜单外面收起菜单）
let desktopMouseTapOn = false;
function desktopMouseTap(on) {
  on = Boolean(on);
  if (on === desktopMouseTapOn) return;
  desktopMouseTapOn = on;
  if (desktopMouseProc) { try { desktopMouseProc.stdin.write(on ? 'tap 1\n' : 'tap 0\n'); } catch { } }
}
// 程序坞玻璃底板的屏幕位置（物理像素）：底下垫实时模糊、拖窗口碰到它的上沿先顿住。null = 程序坞收起来了
let dockResistLine = 'dock 0';
let dockBlurLine = 'blur 0';
function setDockSlab(r) {
  dockResistLine = r ? `dock ${r.l} ${r.t} ${r.r} ${r.b} ${Math.round(r.push || 40)}` : 'dock 0';
  // 程序坞底下的实时模糊已关掉（2026-12-07）：系统模糊只能是 8 像素小圆角，和程序坞约 20 像素的圆角对不齐，
  // 不是角上露一块就是里面多一圈（用户两次截图），做不到 1:1 就不要
  dockBlurLine = 'blur 0';
  if (desktopMouseProc) { try { desktopMouseProc.stdin.write(dockResistLine + '\n' + dockBlurLine + '\n'); } catch { } }
}
// 体检用：让模拟出来的鼠标拖动也吃程序坞阻力（平时只认真人的鼠标）
function dockResistTest(on) {
  if (desktopMouseProc) { try { desktopMouseProc.stdin.write(on ? 'resist-injected 1\n' : 'resist-injected 0\n'); } catch { } }
}
function dropMinCover() {
  if (desktopMouseProc) { try { desktopMouseProc.stdin.write('cover-drop\n'); } catch { } }
}
async function recoverTaskbar() {
  return runBridge(['taskbar-recover'], 4000);
}
async function applyMacCursors(curDir, backupPath) {
  return runBridge(['cursors-apply', String(curDir || ''), String(backupPath || '')], 4000);
}
async function restoreMacCursors(backupPath) {
  return runBridge(['cursors-restore', String(backupPath || '')], 4000);
}
function stopDesktopMouse() {
  desktopMouseDesired = null;
  if (desktopMouseRestartTimer) {
    clearTimeout(desktopMouseRestartTimer);
    desktopMouseRestartTimer = null;
  }
  if (desktopMouseProc) {
    const p = desktopMouseProc;
    desktopMouseProc = null;
    try { p.stdin.end(); } catch { }
    try { p.kill(); } catch { }
  }
}
function desktopNativeMenu(x, y) {
  return runBridge(['desktop-native-menu', String(Math.round(x)), String(Math.round(y))]);
}

function stopQuickLookDaemon() {
  if (quickLookProc) {
    try { quickLookProc.kill(); } catch { }
    quickLookProc = null;
  }
}

function buildQuickLookPayload(filePath) {
  try {
    const stat = fs.statSync(filePath);
    const name = path.basename(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const isDir = stat.isDirectory();

    let kind = 'other';
    let textContent = '';
    let dirEntries = [];

    if (isDir) {
      kind = 'folder';
      try {
        dirEntries = fs.readdirSync(filePath).slice(0, 40).map((entry) => {
          const full = path.join(filePath, entry);
          let entryIsDir = false;
          try { entryIsDir = fs.statSync(full).isDirectory(); } catch { }
          return { name: entry, isDir: entryIsDir };
        });
      } catch { }
    } else if (IMAGE_EXTS.has(ext)) {
      kind = 'image';
    } else if (VIDEO_EXTS.has(ext)) {
      kind = 'video';
    } else if (AUDIO_EXTS.has(ext)) {
      kind = 'audio';
    } else if (ext === '.pdf') {
      kind = 'pdf';
    } else if (TEXT_EXTS.has(ext) || stat.size < 64 * 1024) {
      try {
        const buf = Buffer.alloc(Math.min(stat.size, 128 * 1024));
        const fd = fs.openSync(filePath, 'r');
        const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
        fs.closeSync(fd);
        const slice = buf.slice(0, bytesRead);
        // Check if binary (contains NUL bytes)
        if (!slice.includes(0)) {
          kind = 'text';
          textContent = slice.toString('utf8');
        }
      } catch { }
    }

    return {
      ok: true,
      path: filePath,
      fileUrl: pathToFileURL(filePath).href,
      name,
      ext,
      kind,
      size: stat.size,
      mtime: stat.mtimeMs,
      textContent,
      dirEntries,
    };
  } catch (e) {
    return { ok: false, error: e.message, path: filePath };
  }
}

async function listWindows() {
  const res = await windowsServer.request(['windows', String(process.pid)], 6000);
  return Array.isArray(res) ? res : [];
}

async function listTrayApps() {
  const res = await runBridge(['tray-apps', String(process.pid)]);
  return Array.isArray(res) ? res : [];
}

// 非公共安装目录（用于同目录多进程软件归并匹配，如 wegame.exe / tgp_daemon.exe、douyin / douyin_tray）
function safeAppDir(p) {
  const s = String(p || '').replace(/\//g, '\\').toLowerCase();
  const i = s.lastIndexOf('\\');
  if (i <= 0) return '';
  const d = s.slice(0, i + 1);
  if (d.split('\\').filter(Boolean).length < 3) return '';
  if (/^[a-z]:\\windows\\/.test(d)) return '';
  if (/^[a-z]:\\program files( \(x86\))?\\(common files\\|windowsapps\\)?$/.test(d)) return '';
  return d;
}

// 这个应用在 MacGlass 托盘里的图标（按进程号 → 精确路径 → 进程名 → 同安装目录 → 显示名）
function trayIconFor(pid, exePath, name = '') {
  const icons = trayHostIcons || [];
  const exe = String(exePath || '').toLowerCase();
  const proc = exe ? exe.split(/[\\/]/).pop().replace(/\.exe$/, '') : '';
  const dir = safeAppDir(exe);
  const nm = String(name || '').trim().toLowerCase();
  return icons.find((i) => pid && Number(i.pid) === Number(pid))
    || (exe && icons.find((i) => String(i.exePath || '').toLowerCase() === exe))
    || (proc && icons.find((i) => String(i.processName || '').toLowerCase() === proc))
    || (dir && icons.find((i) => { const d = safeAppDir(i.exePath); return d && (d === dir || d.startsWith(dir) || dir.startsWith(d)); }))
    || (nm && icons.find((i) => String(i.appName || i.tip || '').trim().toLowerCase() === nm))
    || null;
}
// 像用户自己左键/双击托盘图标那样让软件把窗口拿出来（wake=true 跳过 700ms 菜单换皮会话，纯唤醒不抢前台）
function wakeViaTray(ic, button = 'left') {
  const r = trayHostLastRects && trayHostLastRects[ic.id];
  const x = r ? Math.round((r[0] + r[2]) / 2) : 0;
  const y = r ? Math.round(r[3]) : 0;
  trayClick(ic.id, button, x, y, r ? Math.round(r[0]) : x, true);
  return { ok: true, how: `tray-${button}` };
}

async function wakeApp(pid, name, exePath, hwnd = 0) {
  const icRaw = trayHostReady ? trayIconFor(pid, exePath, name) : null;
  // 若该图标是 MacGlass 启动前通过 NIM_MODIFY 捡来的且缺少 Callback，则无法向它发托盘消息，直接跳过托盘阶段走 UIA / 重激活
  const ic = icRaw && icRaw.hasCallback !== false ? icRaw : null;
  const effPid = pid || (icRaw && icRaw.pid) || 0;
  const effExe = exePath || (icRaw && icRaw.exePath) || '';
  const baseArgs = ['wake-app', String(effPid), String(name || (icRaw && icRaw.appName) || ''), String(effExe), String(hwnd || 0)];
  const res = await viaServer(wakeServer, baseArgs.concat(ic ? ['tray-first'] : []), 8000);
  if (ic && res && res.how === 'need-tray') {
    const checkVisible = async () => {
      const c = await viaServer(wakeServer, ['has-visible-window', String(effPid), String(effExe)], 2000).catch(() => null);
      return Boolean(c && c.visible);
    };
    // 0) 点击前先确认是否已有可见主窗（避免把开关型软件刚点开又点关）
    if (await checkVisible()) return { ok: true, how: 'already-visible' };
    // 1) 先试纯净左键单击托盘图标（微信 / Clash / 飞书等单击即开）
    wakeViaTray(ic, 'left');
    await new Promise((r) => setTimeout(r, 280));
    if (await checkVisible()) return { ok: true, how: 'tray-left' };
    // 2) 单击没出窗口（WeGame / GameViewer / QQ / Steam / 虎牙 / 雷神 / 网易云等双击托盘打开的软件）：补发标准双击序列
    wakeViaTray(ic, 'double');
    await new Promise((r) => setTimeout(r, 450));
    if (await checkVisible()) return { ok: true, how: 'tray-double' };
    // 3) 仍未出窗口：回退完整唤醒（热键 / UIA / 重启激活单实例）
    return viaServer(wakeServer, baseArgs, 8000);
  }
  return res;
}

async function extractIcon(filePath) {
  if (!filePath) return { iconPath: '', iconDataUrl: '' };
  const res = await runBridge(['extract-icon', String(filePath)]);
  return res && !res.error ? res : { iconPath: '', iconDataUrl: '' };
}

// 像 macOS 一样真的退出：请它关闭；缩到托盘 / 后台的再结束它的所有进程；还有「是否保存」这类窗口就停下交给用户
async function quitAppFull(pid, force) {
  return runBridge(['quit-app-full', String(pid || 0), String(process.pid)].concat(force ? ['force'] : []), 9000);
}

async function killPid(pid) {
  return viaServer(quickServer, ['kill-pid', String(pid)]);
}

// 动态壁纸截图：bridge 自己截、自己压 JPEG（不占 Electron 主进程）
async function wallSnap(rect, maxW, outPath) {
  return runBridge(['wall-snap', String(rect.l), String(rect.t), String(rect.r - rect.l), String(rect.b - rect.t), String(maxW || 1600), String(outPath)], 8000);
}

// 壁纸缩略图 + 明暗：在 bridge 进程里解码（主进程解码 4K 壁纸要卡几百毫秒）
async function wallThumb(src, outPath, width, screenW, screenH) {
  return runBridge(['wall-thumb', String(src), String(outPath), String(width || 720), String(Math.round(screenW) || 16), String(Math.round(screenH) || 9)], 8000);
}

async function desktopWinLayout(rect) {
  return runBridge(['desktop-win-layout', String(rect || '-')]);
}

async function arrangeDesktop(mode = 'mac') {
  const valid = ['mac', 'mac-grouped', 'win'].includes(mode) ? mode : 'mac';
  return runBridge(['arrange-desktop', valid]);
}

async function getSystemInfo() {
  const res = await sysInfoServer.request(['system-info', String(process.pid)], 4000);
  return res && !res.error
    ? res
    : { batteryPercent: 100, isCharging: true, hasBattery: false, memoryLoad: 0, recycleCount: 0, foregroundApp: '访达', foregroundTitle: '', foregroundHwnd: '', isFullscreen: false, fgMaximized: false };
}

async function focusWindow(hwnd) {
  const r = await bridgeAction(['focus', String(hwnd)]);
  // 软件自己藏起来的窗口（微信缩到托盘）：不能硬显示，改成正常唤醒（点它的托盘图标）
  if (r && r.hidden) return wakeApp(r.pid, r.name, r.exePath, 0);
  return r;
}

async function minimizeWindow(hwnd) {
  return bridgeAction(['minimize', String(hwnd)]);
}

async function toggleMaximizeWindow(hwnd) {
  return bridgeAction(['maximize-toggle', String(hwnd)]);
}

async function triggerScreenshot() {
  return runBridge(['screenshot']);
}

async function getAboutInfo() {
  return runBridge(['about-info']);
}

async function closeWindow(hwnd) {
  return bridgeAction(['close', String(hwnd)]);
}

async function stripOverlayFrame(hwnd, noActivate = true) {
  if (!hwnd) return { ok: false };
  return runBridge(['strip-frame', String(hwnd), noActivate ? 'noactivate' : 'normal']);
}

async function pinTopmostBounds(hwnd, x, y, w, h) {
  if (!hwnd) return { ok: false };
  return runBridge(['pin-bounds', String(hwnd), String(Math.round(x)), String(Math.round(y)), String(Math.round(w)), String(Math.round(h))]);
}

async function sendMediaKey(action) {
  return viaServer(quickServer, ['media', String(action)]);
}

async function getVolume() {
  const res = await viaServer(quickServer, ['volume-get']);
  return res && typeof res.volume === 'number' ? res : { ok: false, volume: 50, muted: false };
}

async function setVolume(pct) {
  return viaServer(quickServer, ['volume-set', String(Math.max(0, Math.min(100, Math.round(pct))))]);
}

async function toggleMute() {
  return viaServer(quickServer, ['volume-mute-toggle']);
}

async function getBrightness() {
  const res = await viaServer(quickServer, ['brightness-get']);
  return res && typeof res.brightness === 'number' ? res : { ok: false, supported: false, brightness: 80 };
}

async function setBrightness(pct) {
  return viaServer(quickServer, ['brightness-set', String(Math.max(5, Math.min(100, Math.round(pct))))]);
}

// 正在播放：常驻一个 PowerShell（smtc-reader.ps1 -Loop），每次要数据写一行、读回一行 JSON。
// 以前每 4 秒新开一个 PowerShell，每次 1 秒多 CPU，电脑会周期性地卡一下；现在每次 2ms
let smtcProc = null;
let smtcBuf = '';
let smtcWaiters = [];
function stopSmtcReader() {
  const p = smtcProc;
  smtcProc = null;
  smtcBuf = '';
  smtcWaiters.splice(0).forEach((w) => w({ hasSession: false }));
  if (p) { try { p.stdin.end(); } catch { } try { p.kill(); } catch { } }
}
function ensureSmtcReader() {
  if (smtcProc) return smtcProc;
  if (!fs.existsSync(SMTC_SCRIPT)) return null;
  try {
    const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SMTC_SCRIPT, '-Loop'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    smtcProc = p;
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (chunk) => {
      smtcBuf += chunk;
      let i;
      while ((i = smtcBuf.indexOf('\n')) >= 0) {
        const line = smtcBuf.slice(0, i).trim();
        smtcBuf = smtcBuf.slice(i + 1);
        const w = smtcWaiters.shift();
        if (!w) continue;
        try { w(JSON.parse(line.replace(/^\uFEFF/, '') || '{"hasSession":false}')); } catch { w({ hasSession: false }); }
      }
    });
    const gone = () => { if (smtcProc === p) stopSmtcReader(); };
    p.on('error', gone);
    p.on('exit', gone);
    return p;
  } catch {
    smtcProc = null;
    return null;
  }
}
function getNowPlaying() {
  return new Promise((resolve) => {
    const p = ensureSmtcReader();
    if (!p) return resolve({ hasSession: false });
    let done = false;
    const finish = (v) => { if (!done) { done = true; clearTimeout(t); resolve(v); } };
    // 第一次要加载 WinRT（约 1 秒）；之后卡住超过 4 秒就重开
    const t = setTimeout(() => {
      const idx = smtcWaiters.indexOf(finish);
      if (idx >= 0) smtcWaiters.splice(idx, 1);
      stopSmtcReader();
      finish({ hasSession: false });
    }, 4000);
    smtcWaiters.push(finish);
    try { p.stdin.write('q\n'); } catch { finish({ hasSession: false }); }
  });
}

// 聚焦搜索用的本地文件列表（桌面、下载、文档 + 往下一层）。异步读：「文档」在 OneDrive / 网络盘上、杀毒软件很重的电脑上，
// 以前同步读一遍能把主进程卡住零点几秒到几秒，每分钟一次
async function scanLocalFiles() {
  const fsp = fs.promises;
  const home = os.homedir();
  const roots = [
    { dir: path.join(home, 'Desktop'), label: '桌面' },
    { dir: path.join(home, 'Downloads'), label: '下载' },
    { dir: path.join(home, 'Documents'), label: '文档' },
  ];
  const results = [];
  for (const r of roots) {
    let entries;
    try { entries = await fsp.readdir(r.dir, { withFileTypes: true }); } catch { continue; }
    for (const en of entries) {
      if (en.name.startsWith('.') || en.name === 'desktop.ini') continue;
      const full = path.join(r.dir, en.name);
      let mtime = 0;
      try { mtime = (await fsp.stat(full)).mtimeMs; } catch { }
      results.push({ name: en.name, path: full, folder: r.label, isDir: en.isDirectory(), mtime });
      // 1-level nested scan for quick lookup
      if (en.isDirectory() && results.length < 400) {
        try {
          const sub = (await fsp.readdir(full, { withFileTypes: true })).slice(0, 25);
          for (const s of sub) {
            if (s.name.startsWith('.') || s.name === 'desktop.ini') continue;
            const sFull = path.join(full, s.name);
            results.push({ name: s.name, path: sFull, folder: `${r.label}/${en.name}`, isDir: s.isDirectory(), mtime });
          }
        } catch { }
      }
      if (results.length >= 420) break;
    }
  }
  results.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
  return results.slice(0, 350);
}

async function lockScreen() {
  return viaServer(quickServer, ['lock']);
}

async function showDesktop() {
  return viaServer(quickServer, ['show-desktop']);
}

// macOS「点按墙纸以显示桌面」：on 把窗口推到屏幕两边，off 滑回原位（原位置 bridge 记在临时文件里）
async function revealDesktop(mode) {
  return viaServer(revealServer, ['reveal-desktop', mode === 'on' ? 'on' : 'off']);
}
function revealDesktopOffSync() {
  if (!fs.existsSync(BRIDGE_PATH)) return;
  try { require('child_process').spawnSync(BRIDGE_PATH, ['reveal-desktop', 'off'], { timeout: 3000, windowsHide: true, stdio: 'ignore' }); } catch { }
}

async function missionControl() {
  return runBridge(['mission-control']);
}

async function switchSpace(dir) {
  return viaServer(quickServer, [dir === 'left' ? 'space-left' : 'space-right']);
}

// 开始菜单快捷方式 + 商店应用，整理成干净的清单（见 app-catalog.js）；新 bridge 不可用时退回老接口
async function listInstalledApps(extra = []) {
  const res = await runBridge(['apps2'], 20000);
  if (Array.isArray(res) && res.length) return buildCatalog(res.concat(Array.isArray(extra) ? extra : []));
  const old = await runBridge(['apps'], 8000);
  return Array.isArray(old) ? buildCatalog(old.map((a) => ({ ...a, source: 'startmenu' }))) : [];
}

async function getWallpaperInfo() {
  const res = await sysInfoServer.request(['wallpaper'], 3000);
  return res && (res.path || res.solid) ? res : null;
}

// 桌面图标按 macOS 排（右上角、菜单栏正下方开始，从右往左一列列排）。lastCount=-1 强制重排
// avoid：桌面小组件占的位置（物理像素 "l,t,r,b;l,t,r,b"），图标排的时候跳过
// pin：最近在桌面右键的位置（物理像素 {x, y}），新出现的图标放它附近；没有就放右上角往下第一个空位
async function desktopMacLayout(topPx, bottomPx, lastCount = -1, sortBy = '', avoid = '', pin = null, posFile = '') {
  const args = ['desktop-mac-layout', String(Math.round(topPx)), String(Math.round(bottomPx)), String(lastCount),
    String(sortBy || '-'), String(avoid || '-'), pin ? `${Math.round(pin.x)},${Math.round(pin.y)}` : '-', posFile || '-'];
  // 常驻进程里跑（每次新开进程要 0.1 秒多，新图标会先在左上角闪一下）
  return viaServer(deskServer, args, 10000);
}
// 桌面右键「粘贴」：check=true 只看剪贴板里有没有文件
async function desktopPaste(check = false) {
  return runBridge(check ? ['desktop-paste', 'check'] : ['desktop-paste'], check ? 4000 : 600000);
}

// 保留 Windows 图标布局时：桌面图标的排列区域（每块屏一块，物理像素屏幕坐标）+ 小组件位置
async function desktopWinFix(rects, avoid) {
  return deskServer.request(['desktop-win-fix', rects, avoid || '-'], 4000);
}
// 菜单栏那一条实际显示的桌面有多亮（物理像素屏幕坐标）：{ luma, frac }，被窗口挡住太多时没有 luma
async function barLuma(x, y, w, h) {
  return sysInfoServer.request(['bar-luma', String(Math.round(x)), String(Math.round(y)), String(Math.round(w)), String(Math.round(h)), String(process.pid)], 3000);
}
// Mac 式排列：只把桌面图标的排列区域顶边设到菜单栏下面（不挪图标）
async function desktopWorkAreasSet(rects) {
  return deskServer.request(['desktop-workareas-set', rects, '-'], 4000);
}
async function desktopClearTop(px) {
  return deskServer.request(['desktop-clear-top', String(Math.round(px))], 4000);
}

// Mac 键位（Alt 当 ⌘）：bridge 的 keys 守护进程装键盘钩子；挂了自动重启（最多 5 次）
let macKeysProc = null;
let macKeysWanted = false;
let macKeysRestarts = 0;
function startMacKeys(onEvent) {
  macKeysWanted = true;
  if (macKeysProc || !fs.existsSync(BRIDGE_PATH)) return;
  try {
    const proc = boost(spawn(BRIDGE_PATH, ['keys', String(process.pid)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }));
    macKeysProc = proc;
    let buf = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.event === 'key' && onEvent) onEvent(msg.action);
          else if (msg.event === 'selfheal' && onEvent) onEvent(`selfheal:${msg.what}`);
        } catch { }
      }
    });
    proc.on('error', () => { });
    if (proc.stdin) proc.stdin.on('error', () => { });
    const startedAt = Date.now();
    proc.on('exit', () => {
      if (macKeysProc === proc) macKeysProc = null;
      // 正常跑过 1 分钟才退的：不算连着崩，重新计数（以前整次运行累计 5 次就再也不重启，Mac 键位、⌘Tab、Win 键全没了）
      if (Date.now() - startedAt > 60000) macKeysRestarts = 0;
      if (macKeysWanted && macKeysRestarts < 5) {
        macKeysRestarts++;
        setTimeout(() => { if (macKeysWanted) startMacKeys(onEvent); }, 2000);
      }
    });
  } catch { macKeysProc = null; }
}
// 给常驻键盘钩子回话（比如 sw-ack：切换器收到了，不用交给 Windows）
function macKeysSend(line) {
  try { if (macKeysProc && macKeysProc.stdin && macKeysProc.stdin.writable) macKeysProc.stdin.write(`${line}\n`); } catch { }
}
function stopMacKeys() {
  macKeysWanted = false;
  const p = macKeysProc;
  macKeysProc = null;
  if (p) { try { p.stdin.end(); } catch { } try { p.kill(); } catch { } }
}

// 睡眠 / 重新启动 / 关机 / 退出登录
async function systemPower(action) {
  if (action === 'sleep') return runBridge(['sleep'], 8000);
  const flag = { restart: '/r', shutdown: '/s', logout: '/l' }[action];
  if (!flag) return { ok: false };
  const args = flag === '/l' ? ['/l'] : [flag, '/t', '0'];
  spawn('shutdown.exe', args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  return { ok: true };
}

async function openRecycleBin() {
  await shell.openExternal('shell:RecycleBinFolder');
  return { ok: true };
}

async function emptyRecycleBin() {
  return runBridge(['recycle-empty']);
}

async function launchTarget(target) {
  if (!target) return { ok: false };
  try {
    if (target === 'explorer') {
      // 程序坞「计算机」：打开「此电脑」（以前不带参数，打开的是「主文件夹 / 快速访问」）
      spawn('explorer.exe', ['shell:MyComputerFolder'], { detached: true, stdio: 'ignore' }).unref();
      return { ok: true };
    }
    // 商店应用：shell:AppsFolder\<AUMID>
    if (/^shell:/i.test(target)) {
      spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' }).unref();
      return { ok: true };
    }
    if (target === 'ms-settings:') {
      await shell.openExternal('ms-settings:');
      return { ok: true };
    }
    if (target.startsWith('http://') || target.startsWith('https://') || target.startsWith('ms-')) {
      await shell.openExternal(target);
      return { ok: true };
    }
    // 文件路径：先看还在不在（软件卸载了 / 挪走了 / 移动硬盘没插）。不在就告诉调用方，别假装打开了
    if (/^([a-z]:[\\/]|\\\\)/i.test(target)) {
      let exists = false;
      try { exists = require('fs').existsSync(target); } catch { exists = true; }
      if (!exists) return { ok: false, missing: true };
    }
    const err = await shell.openPath(target);
    if (err) {
      spawn(target, [], { detached: true, stdio: 'ignore', shell: true }).unref();
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// dir：堆栈的文件夹（默认系统的「下载」，用户在 Windows 设置里挪过位置也跟着走）；sort：added 添加日期 / modified 修改日期 / name 名称 / kind 种类
function listDownloadsStack(dir, sort) {
  const dlDir = dir || path.join(os.homedir(), 'Downloads');
  if (!fs.existsSync(dlDir)) return { dir: dlDir, items: [] };
  try {
    const items = fs.readdirSync(dlDir, { withFileTypes: true })
      .filter((en) => !en.name.startsWith('.') && en.name !== 'desktop.ini')
      .map((en) => {
        const full = path.join(dlDir, en.name);
        let mtime = 0;
        let btime = 0;
        let size = 0;
        try {
          const st = fs.statSync(full);
          mtime = st.mtimeMs;
          btime = st.birthtimeMs || st.ctimeMs; // 放进这个文件夹的时间（Windows 上复制 / 下载进来就是创建时间）
          size = st.size;
        } catch { }
        return { name: en.name, path: full, isDir: en.isDirectory(), mtime, btime, size };
      });
    const coll = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
    const extOf = (n) => (path.extname(n) || '').toLowerCase();
    const cmp = {
      added: (a, b) => b.btime - a.btime,
      modified: (a, b) => b.mtime - a.mtime,
      name: (a, b) => coll.compare(a.name, b.name),
      kind: (a, b) => (a.isDir === b.isDir ? 0 : a.isDir ? -1 : 1) || coll.compare(extOf(a.name), extOf(b.name)) || coll.compare(a.name, b.name),
    }[sort] || ((a, b) => b.btime - a.btime);
    items.sort(cmp);
    items.splice(14);
    return { dir: dlDir, items };
  } catch {
    return { dir: dlDir, items: [] };
  }
}

async function tileWindow(hwnd, mode) {
  return viaServer(quickServer, ['tile-window', String(hwnd), String(mode || 'fill')]);
}

// 让资源管理器刷新桌面和图标缓存（和按 F5 一样，另外通知「关联 / 图标变了」）
async function desktopRefresh() {
  return runBridge(['desktop-refresh'], 4000).catch(() => null);
}

// 给一直最小化着、没有截图的窗口补一张画面（屏幕外不激活地还原一下再最小化，见 win32-bridge-minsnap.cs）
async function snapMinimized(hwnd) {
  return runBridge(['snap-min', String(hwnd)], 15000) // bridge 自己 9 秒内收尾（见 win32-bridge-minsnap.cs）.catch(() => null);
}

async function hubPerf() { return hubServer.request(['hub-perf'], 4000).catch(() => null); }
async function hubBt(fresh) { return hubServer.request(['hub-bt', fresh ? 'fresh' : ''], 6000).catch(() => null); }
async function hubClipSeq() { return hubServer.request(['hub-clipseq'], 1500).catch(() => null); }
async function hubPrivacy() { return hubServer.request(['hub-privacy'], 2000).catch(() => null); }

async function captureWindow(hwnd) {
  const res = await bridgeAction(['capture-window', String(hwnd)], 4000);
  return res && res.ok ? res : null;
}

// 最小化的窗口还原后会在哪（物理像素）：没有截图时神奇效果从这里开始
async function windowNormalRect(hwnd) {
  const res = await bridgeAction(['window-normal-rect', String(hwnd)], 2000);
  return res && res.ok ? res.rect : null;
}

function stopBridgeServers() {
  sysInfoServer.stop();
  windowsServer.stop();
  motionServer.stop();
  actionServer.stop();
  mcRectServer.stop();
  mcCaptureServer.stop();
  quickServer.stop();
  deskServer.stop();
  wakeServer.stop();
  hubServer.stop();
  revealServer.stop();
  stopLiveThumbHost();
}

// 调度中心：一次截好多个窗口（一个进程、并行截），返回 [{hwnd, ok, path, rect}]（rect 是物理像素的可见区域）
async function captureMany(hwnds, maxW = 1280) {
  const ids = (hwnds || []).map((h) => String(h)).filter((h) => /^\d+$/.test(h) && h !== '0');
  if (!ids.length) return [];
  const args = ['capture-many', String(Math.round(maxW) || 1280), ...ids];
  let res = await mcCaptureServer.request(args, 6000).catch(() => null);
  if (!Array.isArray(res)) res = await runBridge(args, 6000);
  return Array.isArray(res) ? res : [];
}

// 调度中心：只取窗口的可见区域（不截图，很快），先把界面摆出来
async function windowRects(hwnds) {
  const ids = (hwnds || []).map((h) => String(h)).filter((h) => /^\d+$/.test(h) && h !== '0');
  if (!ids.length) return [];
  let res = await mcRectServer.request(['window-rects', ...ids], 1500).catch(() => null);
  if (!Array.isArray(res)) res = await runBridge(['window-rects', ...ids], 2500);
  return Array.isArray(res) ? res : [];
}

module.exports = {
  hubPerf,
  hubBt,
  hubClipSeq,
  hubPrivacy,
  bridgeSpawnStats,
  setReserveTop,
  stopSmtcReader,
  startDesktopMouse,
  isDesktopMouseRunning,
  snapMinimized,
  desktopRefresh,
  stopDesktopMouse,
  desktopNativeMenu,
  setStoredAutoHideOrig,
  getTaskbarAutoHideOrig,
  runBridge,
  setWatchdogHealth,
  setWinMoveHandler,
  startMacKeys,
  stopMacKeys,
  macKeysSend,
  stopBridgeServers,
  warmBridgeServers,
  setHighPriority,
  startLiveThumbHost,
  liveThumbSend,
  stopLiveThumbHost,
  getWallpaperInfo,
  desktopClearTop,
  desktopWinFix,
  desktopWorkAreasSet,
  barLuma,
  desktopMacLayout,
  desktopPaste,
  systemPower,
  setTaskbarVisible,
  enforceTaskbarHidden,
  cleanupTempCaches,
  setNativeInsets,
  startAnimGuard,
  stopAnimGuard,
  pauseAnimGuard,
  resumeAnimGuard,
  isTaskbarHidden,
  setWorkArea,
  setWorkAreaAt,
  setEdgeBars,
  startQuickLookDaemon,
  setQuickLookFollow,
  stopQuickLookDaemon,
  buildQuickLookPayload,
  listWindows,
  listTrayApps,
  wakeApp,
  extractIcon,
  killPid,
  quitAppFull,
  desktopMouseTap,
  dropMinCover,
  setDockSlab,
  dockResistTest,
  recoverTaskbar,
  applyMacCursors,
  restoreMacCursors,
  BRIDGE_PATH,
  arrangeDesktop,
  getSystemInfo,
  focusWindow,
  desktopWinLayout,
  wallSnap,
  wallThumb,
  minimizeWindow,
  setKeyStateHandler,
  toggleMaximizeWindow,
  tileWindow,
  captureWindow,
  windowNormalRect,
  triggerScreenshot,
  getAboutInfo,
  closeWindow,
  stripOverlayFrame,
  pinTopmostBounds,
  sendMediaKey,
  getVolume,
  setVolume,
  toggleMute,
  getBrightness,
  setBrightness,
  getNowPlaying,
  scanLocalFiles,
  listDownloadsStack,
  lockScreen,
  showDesktop,
  revealDesktop,
  shiftWindow,
  revealDesktopOffSync,
  missionControl,
  switchSpace,
  listInstalledApps,
  openRecycleBin,
  emptyRecycleBin,
  launchTarget,
  captureMany,
  windowRects,
};

// 性能加速底层 Win32 调用（电源计划 / EcoQoS 效率模式 / 温和内存整理）
async function perfStatus() {
  return viaServer(deskServer, ['perf-status'], 4000);
}
async function perfPowerSet(mode, savedGuid = '') {
  const args = ['perf-power-set', String(mode || '')];
  if (savedGuid) args.push(String(savedGuid));
  return runBridge(args, 5000);
}
async function perfEco(on, pids = []) {
  const csv = (pids || []).map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 4).join(',');
  if (!csv) return { ok: true, applied: 0 };
  return runBridge(['perf-eco', on ? 'on' : 'off', csv], 5000);
}
async function perfTrimMem(excludePid = 0) {
  return runBridge(['perf-trim-mem', String(excludePid || 0)], 8000);
}
module.exports.perfStatus = perfStatus;
module.exports.perfPowerSet = perfPowerSet;
module.exports.perfEco = perfEco;
module.exports.perfTrimMem = perfTrimMem;

// 桌面小组件窗口压回最底层（在所有应用窗口后面，桌面之上）。hwnd 是十进制字符串
async function zBottom(hwnd, onlyIfNeeded) {
  if (!hwnd || hwnd === '0') return { ok: false };
  return viaServer(deskServer, onlyIfNeeded ? ['z-bottom', String(hwnd), 'check'] : ['z-bottom', String(hwnd)], 3000);
}
module.exports.zBottom = zBottom;

// ───────────── 菜单栏的真托盘图标：win32-bridge.exe tray-host（见 win32-bridge-tray.cs） ─────────────
// 常驻进程自己当 Shell_TrayWnd 收应用的 Shell_NotifyIcon，再原样转给资源管理器；点菜单栏图标时把点击转给应用
let trayHostProc = null;
let trayHostReady = false;
let trayHostWanted = false;
let trayHostRestarts = 0;
let trayHostOnIcons = null;
let trayHostIcons = [];
let trayHostLastBounds = null;
let trayHostLastRects = null;
let trayHostOnEvent = null;
let trayHostMenuSkin = false;

function trayHostSend(obj) {
  if (!trayHostProc || !trayHostProc.stdin || trayHostProc.stdin.destroyed) return false;
  try {
    trayHostProc.stdin.write(JSON.stringify(obj) + '\n');
    return true;
  } catch {
    return false;
  }
}

function spawnTrayHost() {
  if (!trayHostWanted || trayHostProc || !fs.existsSync(BRIDGE_PATH)) return;
  let proc;
  try {
    proc = boost(spawn(BRIDGE_PATH, ['tray-host', String(process.pid)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, detached: false }));
  } catch {
    return;
  }
  trayHostProc = proc;
  const startedAt = Date.now();
  let buffer = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) {
      const t = line.trim();
      if (!t) continue;
      let msg = null;
      try { msg = JSON.parse(t); } catch { continue; }
      if (!msg) continue;
      if (msg.event === 'ready') {
        trayHostReady = true;
        if (trayHostLastBounds) trayHostSend({ cmd: 'bounds', ...trayHostLastBounds });
        if (trayHostLastRects) trayHostSend({ cmd: 'rects', rects: trayHostLastRects });
        if (trayHostMenuSkin) trayHostSend({ cmd: 'menu-skin', on: true });
      } else if (msg.event === 'icons' && Array.isArray(msg.icons)) {
        trayHostReady = true;
        trayHostIcons = msg.icons;
        if (trayHostOnIcons) {
          try { trayHostOnIcons(trayHostIcons); } catch { }
        }
      } else if (msg.event && trayHostOnEvent) {
        // 点击之后的菜单/弹窗事件：menu / menu-hilite / menu-pop / popup / menu-none / menu-closed / hover
        try { trayHostOnEvent(msg); } catch { }
      }
    }
  });
  proc.on('error', () => { });
  if (proc.stdin) proc.stdin.on('error', () => { });
  proc.on('exit', () => {
    if (trayHostProc === proc) trayHostProc = null;
    trayHostReady = false;
    if (!trayHostWanted) return;
    // 崩了就重开，退避；连续很快崩 5 次就放弃（退回老的进程猜测法）
    if (Date.now() - startedAt > 60000) trayHostRestarts = 0;
    trayHostRestarts += 1;
    if (trayHostRestarts > 5) {
      trayHostWanted = false;
      trayHostIcons = [];
      if (trayHostOnIcons) {
        try { trayHostOnIcons(null); } catch { }
      }
      return;
    }
    setTimeout(spawnTrayHost, Math.min(15000, 1000 * 2 ** (trayHostRestarts - 1)));
  });
}

// onIcons(icons)：图标有变化时调用；icons 为 null 表示托盘宿主不可用了（改用 listTrayApps）
function startTrayHost(onIcons) {
  trayHostOnIcons = onIcons || null;
  trayHostWanted = true;
  trayHostRestarts = 0;
  spawnTrayHost();
}

// 退出时先停它，等进程真的退了再去显示任务栏（否则 FindWindow 找到的是它的窗口）
function stopTrayHost() {
  trayHostWanted = false;
  trayHostReady = false;
  const proc = trayHostProc;
  trayHostProc = null;
  if (!proc) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => resolve();
    proc.once('exit', done);
    try { proc.stdin.end(); } catch { }
    setTimeout(() => {
      try { proc.kill(); } catch { }
    }, 600);
    setTimeout(done, 1500);
  });
}

function trayHostActive() {
  return Boolean(trayHostProc && trayHostReady);
}

function getTrayIcons() {
  return trayHostIcons.slice();
}

// x, y：图标底边中点的屏幕物理像素；ax：图标左边（菜单左对齐用）；wake=true 时为 Dock/程序唤醒，跳过菜单换皮会话
function trayClick(id, button, x, y, ax, wake = false) {
  const px = Math.round(Number(x) || 0);
  return trayHostSend({ cmd: 'click', id: String(id), button: String(button || 'left'), x: px, y: Math.round(Number(y) || 0), ax: ax == null ? px : Math.round(Number(ax) || 0), wake: Boolean(wake) });
}

function setTrayHostEventHandler(fn) {
  trayHostOnEvent = fn || null;
}

// 关掉应用的托盘菜单（菜单栏那边点了别处 / 换到别的图标）
function trayMenuCancel() {
  return trayHostSend({ cmd: 'menu-cancel' });
}

// 「退出」：给托盘应用的窗口发 WM_CLOSE（不强制结束）
function trayNativeNext() {
  return trayHostSend({ cmd: 'native-next' });
}
module.exports.trayNativeNext = trayNativeNext;
// 截屏幕上一块（物理像素），缩小 div 倍存成 JPEG：面板背景模糊用
async function screenRect(rect, div, outPath) {
  const r = await viaServer(quickServer, ['screen-rect', String(Math.round(rect.x)), String(Math.round(rect.y)), String(Math.round(rect.width)), String(Math.round(rect.height)), String(div || 4), outPath], 1500).catch(() => null);
  return r && r.ok ? r.path : '';
}
module.exports.screenRect = screenRect;
function trayPrune() {
  return trayHostSend({ cmd: 'prune' });
}
module.exports.trayPrune = trayPrune;

function trayRebroadcast() {
  return trayHostSend({ cmd: 'rebroadcast' });
}
module.exports.trayRebroadcast = trayRebroadcast;

function trayQuitApp(id) {
  return trayHostSend({ cmd: 'quit-app', id: String(id) });
}

// 菜单栏里每个图标的屏幕物理像素矩形 { id: [l, t, r, b] }，回答应用的 Shell_NotifyIconGetRect
function trayRects(rects) {
  trayHostLastRects = rects || {};
  return trayHostSend({ cmd: 'rects', rects: trayHostLastRects });
}

// 我们那个隐藏 Shell_TrayWnd 的位置（物理像素），用菜单栏那一条，让按任务栏位置摆弹窗的程序摆到顶部
function trayBounds(l, t, r, b) {
  trayHostLastBounds = { l: Math.round(l), t: Math.round(t), r: Math.round(r), b: Math.round(b) };
  return trayHostSend({ cmd: 'bounds', ...trayHostLastBounds });
}

module.exports.startTrayHost = startTrayHost;
module.exports.stopTrayHost = stopTrayHost;
module.exports.trayHostActive = trayHostActive;
module.exports.getTrayIcons = getTrayIcons;
module.exports.trayClick = trayClick;
module.exports.trayRects = trayRects;
module.exports.trayBounds = trayBounds;
module.exports.setTrayHostEventHandler = setTrayHostEventHandler;
module.exports.trayMenuCancel = trayMenuCancel;
module.exports.trayQuitApp = trayQuitApp;

// 菜单栏能画托盘菜单了（新菜单栏加载完成）才打开换皮；tray-host 重启后自动再发
function trayMenuSkin(on) {
  trayHostMenuSkin = Boolean(on);
  return trayHostSend({ cmd: 'menu-skin', on: trayHostMenuSkin });
}
module.exports.trayMenuSkin = trayMenuSkin;

// 菜单栏画出来的托盘菜单（和子菜单）在屏幕上的位置（物理像素 [[l,t,r,b], ...]）：在里面的点击由 tray-host 吞掉并转成选择
function trayMenuRects(rects) {
  return trayHostSend({ cmd: 'menu-rects', rects: Array.isArray(rects) ? rects : [] });
}
// 选中托盘菜单里的一项：path = [第一层序号, 子菜单序号, ...]（序号含分隔线，和 menu 事件里 items 的顺序一致）
function trayMenuSelect(path) {
  return trayHostSend({ cmd: 'menu-select', path: (path || []).map((n) => Math.round(Number(n) || 0)) });
}
// UI Automation 读到的子菜单要先展开才知道里面有什么
function trayMenuExpand(path) {
  return trayHostSend({ cmd: 'menu-expand', path: (path || []).map((n) => Math.round(Number(n) || 0)) });
}
module.exports.trayMenuRects = trayMenuRects;
module.exports.trayMenuSelect = trayMenuSelect;
module.exports.trayMenuExpand = trayMenuExpand;

// 任务栏「滑下去 / 滑上来」用的截图（见 win32-bridge-tbslide.cs）：shot = 任务栏现在的样子，bg = 任务栏位置上露出来的桌面
async function taskbarSnap(mode = 'shot') {
  const dir = path.join(os.tmpdir(), 'mac-glass-tbslide');
  const r = await runBridge(['taskbar-snap', dir, mode === 'bg' ? 'bg' : 'shot'], 3000);
  return Array.isArray(r) ? r.filter((x) => x && x.ok && x.path) : [];
}
module.exports.taskbarSnap = taskbarSnap;

// 退出时任务栏滑上来：这段时间里任务栏一冒出来就把盖板提回最上面（见 win32-bridge-tbslide.cs 的 topmost-guard）
function startTopmostGuard(hwnds, ms = 3000) {
  const list = (hwnds || []).filter(Boolean).map(String);
  if (!list.length || !fs.existsSync(BRIDGE_PATH)) return null;
  try {
    const p = spawn(BRIDGE_PATH, ['topmost-guard', String(ms), ...list], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    boost(p);
    p.on('error', () => { });
    p.ready = new Promise((res) => {
      const t = setTimeout(res, 600);
      p.stdout.once('data', () => { clearTimeout(t); res(); });
      p.once('exit', () => { clearTimeout(t); res(); });
    });
    return p;
  } catch { return null; }
}
module.exports.startTopmostGuard = startTopmostGuard;

// 程序坞「再开一个」：关掉正在运行的那份的「单实例标记」互斥体再启动一次（见 win32-bridge-multiopen.cs）
async function multiOpen(exe, pids = []) {
  return runBridge(['multi-open', String(exe), ...pids.map((p) => String(Number(p) || 0)).filter((p) => p !== '0')], 15000);
}
module.exports.multiOpen = multiOpen;

// macOS「隐藏」/「全部显示」（见 win32-bridge-hide.cs）
async function hideWindows(hwnds) { return runBridge(['hide-windows', ...hwnds.map(String)], 5000); }
async function unhideWindows(hwnds) { return runBridge(['unhide-windows', ...hwnds.map(String)], 5000); }
module.exports.hideWindows = hideWindows;
// 控制中心详情页：声音输出设备、Wi-Fi、蓝牙（只放行这几个命令）
const CC_SYS_CMDS = new Set(['audio-devices', 'audio-set-default', 'wifi-list', 'wifi-connect', 'wifi-join', 'wifi-disconnect', 'wifi-radio', 'bt-list']);
async function ccSys(cmd, args) {
  if (!CC_SYS_CMDS.has(cmd)) return { error: 'not allowed' };
  const a = Array.isArray(args) ? args.map((x) => String(x)) : [];
  // Wi-Fi 密码走标准输入，不放在命令行上（同一用户的别的程序能读到别的进程的命令行）
  if (cmd === 'wifi-join' && a.length > 1 && a[1]) {
    if (!fs.existsSync(BRIDGE_PATH)) return { error: 'win32-bridge.exe not found' };
    return new Promise((resolve) => {
      const child = execFile(BRIDGE_PATH, [cmd, a[0], '--pwd-stdin'], { timeout: 15000, windowsHide: true }, (err, stdout) => {
        if (err) return resolve({ error: err.message });
        try { resolve(JSON.parse((stdout || '').trim() || '{}')); } catch { resolve({ raw: stdout }); }
      });
      try { child.stdin.end(a[1] + '\n', 'utf8'); } catch { }
    });
  }
  return runBridge([cmd, ...a], cmd === 'wifi-join' ? 15000 : cmd === 'wifi-list' && a[0] === 'scan' ? 6000 : 4000);
}
module.exports.ccSys = ccSys;
module.exports.unhideWindows = unhideWindows;
