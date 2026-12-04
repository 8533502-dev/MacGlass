const { app, BrowserWindow, ipcMain, screen, globalShortcut, Tray, Menu, nativeImage, nativeTheme, clipboard, shell, desktopCapturer } = require('electron');

// 鼠标穿透只在真的变了时才设：菜单栏、Dock 等页面每 0.4 秒会重发一次当前状态（防主程序在背后改了不知道），
// 每设一次 Windows 都会重新判断一次指针形状——鼠标停在按钮、Dock 边上时箭头和小手来回闪。所有地方都走这里，状态一直是准的
{
  const ignoreState = new WeakMap();
  const orig = BrowserWindow.prototype.setIgnoreMouseEvents;
  BrowserWindow.prototype.setIgnoreMouseEvents = function setIgnoreMouseEventsOnce(ignore, opts) {
    const key = `${ignore ? 1 : 0}${opts && opts.forward ? 'f' : ''}`;
    if (ignoreState.get(this) === key) return undefined;
    ignoreState.set(this, key);
    return orig.call(this, ignore, opts);
  };
}

// 菜单栏高度（DIP）：和 macOS 无刘海屏的菜单栏一样 24pt；renderer/menubar.html 的 --bar-h 同步改
const MENUBAR_H = 24;
const APP_STARTED_AT = Date.now();
const path = require('path');
const fs = require('fs');
const http = require('http');
const win32 = require('./services/win32-service');
const clip = require('./services/clip'); // 剪贴板（兼容 Electron 45 的异步接口）
const diag = require('./services/diagnostics');
const { LocalStore } = require('./services/store');
const lyricsService = require('./services/lyrics-service');
const updater = require('./services/updater-service');
const { createGenieController } = require('./services/genie-controller');

// 数据目录固定为 %APPDATA%\mac-glass-shell：源码运行和安装版共用同一份待办、设置
app.setPath('userData', path.join(app.getPath('appData'), 'mac-glass-shell'));

// Enable native GPU rasterization & zero-copy compositing for silky 60Hz-240Hz animations
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
// 程序坞、菜单栏这些透明浮层被启动台这类全屏窗口盖住时，Chromium 会算成「完全被挡住」而暂停绘制和动画；
// 盖着的窗口关掉后又没及时恢复，程序坞就停在悬停放大的样子（点一下桌面才动）。外壳的窗口要一直活着，关掉这项检测
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

// Prevent duplicate Dock / MenuBar instances if user launches twice
let gotLock = app.requestSingleInstanceLock();
// 更新后重启：旧进程可能还没完全退出，等它放开单实例锁（最多 15 秒），别一启动就因为「已经开着」退掉
if (!gotLock && process.argv.includes('--mg-after-update')) {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const until = Date.now() + 15000;
  while (!gotLock && Date.now() < until) {
    Atomics.wait(pause, 0, 0, 300);
    gotLock = app.requestSingleInstanceLock();
  }
}
if (!gotLock) {
  app.quit();
  process.exit(0);
}

const windows = {
  top: null,
  dock: null,
  controlCenter: null,
  spotlight: null,
  launchpad: null,
  quickLook: null,
  stageManager: null,
  trafficLights: null,
  widgets: null,
};

let store = null;
let tray = null;
let httpServer = null;
let cachedInstalledApps = [];
let cachedLocalFiles = [];
let lastNowPlaying = { hasSession: false };
let currentLyrics = { title: '', lines: [], startedAt: 0 };
let lastClipboardText = '';
let clipPollBusy = false;
let islandFeeds = null; // 灵动岛的系统事件（services/island-feeds.js）
let hubSvc = null; // 灵动岛中枢的数据（services/hub-service.js）
let mailSvc = null; // 灵动岛「邮件」（services/mail-service.js）
let aiSvc = null; // 灵动岛「AI 额度」（services/ai-quota-service.js）
let assistSvc = null; // 灵动岛 AI：每日简报、休息时解乏（services/ai-assist-service.js，用户自己的 MiniMax Key）
let calSvc = null; // 灵动岛日程的日历订阅（services/cal-sync-service.js）
let lastQuickLookPath = '';
let isFullscreenHidden = false;
let cursorWasInDock = false;
let dockIgnoring = true; // Dock 现在是不是鼠标穿透（页面通过 set-ignore-mouse 告诉主进程）
let dockPtrLast = '';

// Dock 穿透时靠 Electron 转发鼠标移动来知道「鼠标进来了」，但启动台这类全屏窗口盖过一次之后转发经常断掉：
// 鼠标停在 Dock 上，Dock 却一直穿透，点下去点到了桌面（触发显示桌面，窗口全被推开）。
// 所以主进程自己每 50ms 看一眼鼠标，在 Dock 窗口范围里动了就直接把位置告诉 Dock
// Dock 在哪块屏（null = 主屏）。macOS：鼠标在哪块屏的底边往下推一下，Dock 就挪到那块屏
let dockDisplayId = null;
function dockDisplay() {
  return screen.getAllDisplays().find((d) => d.id === dockDisplayId) || screen.getPrimaryDisplay();
}
function dockBoundsOn(d) {
  const { x, y, width, height } = d.bounds;
  return { x, y: y + height - 320, width, height: 320 };
}
let dockEdgeSince = 0;
let dockEdgeDisp = null;
let dockHopBusy = false;
let dockFgHereSent = null;
let dockBusyFlag = false; // Dock 正在拖图标 / 开着菜单或弹层（renderer/dock.js 报来的）
ipcMain.on('dock-busy', (_e, busy) => { dockBusyFlag = Boolean(busy); });
function watchDockEdge() {
  const d = windows.dock;
  if (!d || d.isDestroyed() || isQuitting || overlayActive) return;
  const cur = dockDisplay();
  // 最大化窗口在别的屏上时，这块屏的 Dock 不用藏
  const here = fgDisplayId == null || fgDisplayId === cur.id;
  if (here !== dockFgHereSent && !d.webContents.isLoading()) { dockFgHereSent = here; d.webContents.send('dock-fg-here', here); }
  if (dockHopBusy || dockBusyFlag || screen.getAllDisplays().length < 2) { dockEdgeSince = 0; return; }
  const lp = windows.launchpad;
  if (lp && !lp.isDestroyed() && lp.isVisible()) { dockEdgeSince = 0; return; }
  const cp = screen.getCursorScreenPoint();
  const disp = screen.getDisplayNearestPoint(cp);
  const atBottom = cp.y >= disp.bounds.y + disp.bounds.height - 2 && cp.x >= disp.bounds.x && cp.x < disp.bounds.x + disp.bounds.width;
  if (!atBottom || disp.id === cur.id) { dockEdgeSince = 0; dockEdgeDisp = null; return; }
  if (dockEdgeDisp !== disp.id || !dockEdgeSince) { dockEdgeDisp = disp.id; dockEdgeSince = Date.now(); return; }
  // 在底边停一下才换（路过底边不算）
  if (Date.now() - dockEdgeSince < 200) return;
  dockEdgeSince = 0;
  moveDockTo(disp);
}
function moveDockTo(disp) {
  const d = windows.dock;
  if (!d || d.isDestroyed() || dockHopBusy) return;
  dockHopBusy = true;
  diag.log('dock-display', { to: disp.id });
  // 先在原来的屏上滑下去，换到新屏后再滑上来
  d.webContents.send('dock-hop', 'out');
  setTimeout(() => {
    try {
      dockDisplayId = disp.id === screen.getPrimaryDisplay().id ? null : disp.id;
      if (!d.isDestroyed()) setBoundsIfChanged(d, dockBoundsOn(dockDisplay()), 'hop');
      dockPtrLast = '';
    } catch { }
    // 程序坞常驻时，留出来的底部跟着换到新屏
    setTimeout(() => { applyDockWorkAreas().catch(() => { }); }, 400);
    setTimeout(() => {
      dockHopBusy = false;
      if (!d.isDestroyed()) d.webContents.send('dock-hop', 'in');
    }, 50);
  }, 230);
}

function syncDockPointer(force) {
  const d = windows.dock;
  if (!d || d.isDestroyed() || !d.isVisible()) return;
  if (!dockIgnoring && !force) return;
  const lp = windows.launchpad;
  if (lp && !lp.isDestroyed() && lp.isVisible()) return; // 启动台开着时它盖在 Dock 上
  const cp = screen.getCursorScreenPoint();
  const db = d.getBounds();
  if (cp.x < db.x || cp.x >= db.x + db.width || cp.y < db.y || cp.y >= db.y + db.height) { dockPtrLast = ''; return; }
  const key = cp.x + ',' + cp.y;
  if (key === dockPtrLast && !force) return;
  dockPtrLast = key;
  d.webContents.send('dock-pointer-at', { x: cp.x - db.x, y: cp.y - db.y });
}

let isQuitting = false;
let screenshotHideUntil = 0;

function getResolvedTheme() {
  const mode = (store && store.getState().settings && store.getState().settings.themeMode) || 'dark';
  if (mode === 'light') return 'light';
  if (mode === 'auto') return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  return 'dark';
}

// Windows 默认把开机自启的软件推迟约 10 秒才一起启动：取消这个推迟（只改当前用户），一登录 MacGlass 和「登录时打开」的软件就马上开
function noStartupDelay() {
  if (process.platform !== 'win32') return;
  try { require('child_process').execFile('reg', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Serialize', '/v', 'StartupDelayInMSec', '/t', 'REG_DWORD', '/d', '0', '/f'], { windowsHide: true }, () => { }); } catch { }
}

function syncLoginItem() {
  try {
    const enabled = Boolean(store && store.getState().settings && store.getState().settings.autoStart);
    // enabled：同时写「启动应用已允许」，任务管理器里被关掉过的也重新打开
    app.setLoginItemSettings({ openAtLogin: enabled, enabled, path: process.execPath, args: [] });
    if (enabled && process.platform === 'win32') noStartupDelay();
  } catch {
    // ignore in dev mode if restricted
  }
}

// 进程优先级：MacGlass 的主进程、界面、显卡进程都设成「高」（不用「实时」，会抢系统本身导致整机卡死）。
// 新开的界面进程隔一会儿补上；MacGlass 打开的别的软件按 Windows 规则仍是「正常」，不受影响
const prioApplied = new Map();
function applyProcessPriority() {
  if (process.platform !== 'win32') return;
  const on = !store || (store.getState().settings || {}).highPriority !== false;
  const level = on ? require('os').constants.priority.PRIORITY_HIGH : require('os').constants.priority.PRIORITY_NORMAL;
  try { win32.setHighPriority(on); } catch { }
  const pids = [process.pid];
  try { for (const m of app.getAppMetrics()) if (m && m.pid) pids.push(m.pid); } catch { }
  for (const pid of pids) {
    if (prioApplied.get(pid) === level) continue;
    try { require('os').setPriority(pid, level); prioApplied.set(pid, level); } catch { }
  }
}

function getPrimaryScale() {
  try {
    return screen.getPrimaryDisplay().scaleFactor || 1;
  } catch {
    return 1;
  }
}

function getWinHwnd(bw) {
  if (!bw || bw.isDestroyed()) return null;
  try {
    const buf = bw.getNativeWindowHandle();
    if (buf.length >= 8) return buf.readBigInt64LE(0).toString();
    return String(buf.readInt32LE(0));
  } catch {
    return null;
  }
}

// 位置没变就不重设：给透明窗口反复 setBounds 会让它重画一下，看起来就是在抖
function setBoundsIfChanged(win, b, why) {
  if (!win || win.isDestroyed()) return;
  const c = win.getBounds();
  if (c.x === b.x && c.y === b.y && c.width === b.width && c.height === b.height) return;
  win.setBounds(b);
  try { diag.log('move', { w: win === windows.top ? 'top' : win === windows.dock ? 'dock' : 'other', why, from: c, to: b }); } catch { }
}

let pinningLock = false;
async function pinTopAndDockToEdges() {
  if (pinningLock) return;
  pinningLock = true;
  try {
    const display = screen.getPrimaryDisplay();
    const { x, y, width, height } = display.bounds;
    const dockHeight = 320;

    // Use Electron's native DIP-aware setBounds ONLY (never raw Win32 SetWindowPos with SWP_NOSENDCHANGING,
    // which desyncs Chromium's viewport width at 125%/150%/200% Windows DPI scaling!)
    setBoundsIfChanged(windows.top, { x, y, width, height: topHeightOf(windows.top, display) }, 'pin');
    setBoundsIfChanged(windows.dock, dockBoundsOn(dockDisplay()), 'pin');
  } finally {
    setTimeout(() => { pinningLock = false; }, 120);
  }
}

// 桌面图标和 macOS 一样：菜单栏正下方、右上角开始，从上往下排满一列再往左。
// 图标数变了（新建/删除）就重排；压到菜单栏下面也重排；用户自己拖开的位置不管。设置 macDesktopIcons=false 时不管桌面
let desktopIconCount = -1;
let desktopTidyBusy = false;
// 桌面小组件占的位置（小组件窗口里的坐标 = 主屏 DIP），排桌面图标时让开
let widgetRectsDip = [];
let lastAvoidSig = '';
function widgetAvoid() {
  const s = (store && store.getState().settings) || {};
  if (!s.widgetsEnabled || !Array.isArray(widgetRectsDip)) return '';
  const sf = getPrimaryScale();
  const b = screen.getPrimaryDisplay().bounds;
  return widgetRectsDip
    .filter((r) => Array.isArray(r) && r.length === 4)
    .map((r) => [b.x + r[0], b.y + r[1], b.x + r[2], b.y + r[3]].map((v) => Math.round(v * sf)).join(','))
    .join(';');
}

// 每块屏的图标排列区域（物理像素屏幕坐标）：系统工作区，顶边让开这块屏的菜单栏；
// 主屏有小组件时，从小组件所在的一侧切掉一条（四个方向里留下面积最大的那种切法）
function desktopWinAreas(opts = {}) {
  if (process.platform !== 'win32' || typeof screen.dipToScreenRect !== 'function') return {};
  const parts = [];
  const prim = screen.getPrimaryDisplay();
  const avoid = widgetAvoid();
  const wr = avoid && !opts.noWidgets ? avoid.split(';').map((t) => t.split(',').map(Number)).filter((v) => v.length === 4 && v.every(Number.isFinite)) : [];
  for (const d of screen.getAllDisplays()) {
    const b = screen.dipToScreenRect(null, d.bounds);
    const w = screen.dipToScreenRect(null, d.workArea);
    const sf = d.scaleFactor || 1;
    let l = w.x, t = Math.max(w.y, b.y + Math.round(MENUBAR_H * sf)), r = w.x + w.width, btm = w.y + w.height;
    if (d.id === prim.id && wr.length) {
      const inside = wr.filter((q) => q[0] < r && q[2] > l && q[1] < btm && q[3] > t);
      if (inside.length) {
        const bl = Math.min(...inside.map((q) => q[0])), bt = Math.min(...inside.map((q) => q[1]));
        const br = Math.max(...inside.map((q) => q[2])), bb = Math.max(...inside.map((q) => q[3]));
        const gap = Math.round(8 * sf);
        const opts = [
          { area: (bl - gap - l) * (btm - t), set: () => { r = bl - gap; } },
          { area: (r - br - gap) * (btm - t), set: () => { l = br + gap; } },
          { area: (r - l) * (btm - bb - gap), set: () => { t = bb + gap; } },
          { area: (r - l) * (bt - gap - t), set: () => { btm = bt - gap; } },
        ].sort((a, c) => c.area - a.area);
        if (opts[0].area > 0) opts[0].set();
      }
    }
    if (r - l < 100 || btm - t < 100) return {};
    parts.push([l, t, r, btm].map((v) => Math.round(v)).join(','));
  }
  return { rects: parts.join(';'), avoid };
}

let deskClipHasFiles = false; // 剪贴板里有复制 / 剪切的文件：桌面菜单的「粘贴」才能点
let deskPin = null;
let lastDeskLayout = null; // 最近一次桌面整理的结果（排查用）
// 远程排查用：global.__mgDesk.last() 看最近一次摆放结果
global.__mgDesk = { last: () => lastDeskLayout, pin: (x, y) => { deskPin = { x, y, at: Date.now() }; }, tidy: (f) => tidyDesktopIcons(f) }; // 最近一次在桌面空白处右键的位置（物理像素）和时间
// 桌面文件夹一有新文件（粘贴、新建、下载到桌面）马上摆好位置，不等每 4 秒一次的轮询（不然会先在左上角出现一下）
let deskWatchers = [];
let deskWatchTimer = null;
function watchDesktopFolders() {
  for (const w of deskWatchers) { try { w.close(); } catch { } }
  deskWatchers = [];
  const dirs = [app.getPath('desktop'), process.env.PUBLIC ? path.join(process.env.PUBLIC, 'Desktop') : ''].filter(Boolean);
  for (const d of dirs) {
    try {
      const w = fs.watch(d, { persistent: false }, () => {
        clearTimeout(deskWatchTimer);
        deskWatchTimer = setTimeout(() => {
          tidyDesktopIcons(false);
          // 资源管理器要过一会儿（实测最长约 2 秒）才把图标加进去：多看几次，加进来就马上摆好
          for (const ms of [250, 600, 1100, 1800, 2600]) setTimeout(() => tidyDesktopIcons(false), ms);
        }, 90);
      });
      w.on('error', () => { });
      deskWatchers.push(w);
    } catch { }
  }
}

// 和别的软件 / 系统设置冲突时提示用户：写清是什么冲突、去哪改。每种冲突这次运行只提示一次，同时留在通知中心里
const conflictShown = new Set();
function notifyConflict(key, title, body) {
  if (conflictShown.has(key) || !store) return;
  conflictShown.add(key);
  try { diag.log('conflict', { key }); } catch { }
  try {
    const alert = store.pushAlert({ source: 'MacGlass', title, body });
    sendIslandAlert(alert);
    broadcast('state-update', store.getState());
  } catch { }
}

// 会和 MacGlass 打架的软件 / 系统设置：打开后 15 秒查一次，之后每 5 分钟查一次（新开的软件也能发现）
const CONFLICT_APPS = [
  { re: /^(mydockfinder|dockfinder)/i, name: 'MyDockFinder', why: '它也是仿 Mac 的程序坞和菜单栏，两套会叠在一起、抢着隐藏任务栏', fix: '退出 MyDockFinder，或者在它的设置里关掉程序坞和菜单栏' },
  { re: /^(rocketdock|objectdock|nexus|winstep|circledock|xwindowsdock|aquadock|stardock.*dock)/i, name: '其他程序坞软件', why: '屏幕底部会出现两条程序坞', fix: '退出那个程序坞软件，或者关掉它的开机启动' },
  { re: /^(translucenttb|taskbarx|roundedtb|smarttaskbar)/i, name: 'TranslucentTB / TaskbarX', why: '它会改任务栏，隐藏起来的 Windows 任务栏可能突然冒出来', fix: '退出它，或者在它的设置里关掉对任务栏的修改' },
  { re: /^(startallback|startallbackcfg|startisback|explorerpatcher|ep_dwm)/i, name: 'StartAllBack / ExplorerPatcher', why: '它改了资源管理器的任务栏，MacGlass 隐藏任务栏可能失效', fix: '在它的设置里恢复 Windows 默认任务栏，或者卸载' },
  { re: /^(fences|desktopmgr\d*|360desktop\w*|deskgo|desktoporganizer|tencentdesktop)/i, name: '桌面整理软件（Fences、360 桌面助手、腾讯桌面整理…）', why: '它和 MacGlass 抢着排桌面图标，图标会来回跳', fix: '关掉它的桌面整理功能，或者在 MacGlass 设置 → 桌面与程序坞 里关闭「桌面图标按 Mac 排列」' },
  { re: /^(seelen-ui|seelen|glazewm|komorebi|fancywm|workspacer)/i, name: '平铺窗口管理器（Seelen UI、GlazeWM、komorebi…）', why: '它会自动挪窗口，和 MacGlass 的全屏让位、台前调度互相挪来挪去', fix: '退出它，或者关掉它的自动平铺' },
];
async function checkConflicts() {
  if (!store || isQuitting) return;
  try {
    const out = await new Promise((resolve) => require('child_process').execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 8000, maxBuffer: 8 * 1024 * 1024 }, (e, o) => resolve(e ? '' : String(o))));
    const names = new Set(out.split(/\r?\n/).map((l) => (l.match(/^"([^"]+)"/) || [])[1]).filter(Boolean).map((n) => n.replace(/\.exe$/i, '').toLowerCase()));
    for (const c of CONFLICT_APPS) {
      const hit = [...names].find((n) => c.re.test(n));
      if (hit) notifyConflict('app:' + c.name, `${c.name} 和 MacGlass 冲突`, `检测到 ${hit}.exe 正在运行：${c.why}。解决办法：${c.fix}。`);
    }
  } catch { }
  try {
    if (nativeTheme.shouldUseHighContrastColors) notifyConflict('high-contrast', '高对比度模式开着', 'MacGlass 的玻璃效果和配色会显示不正常。可以在 Windows 设置 → 辅助功能 → 对比度主题 里选「无」。');
  } catch { }
}

const deskFight = { hits: [], pauseUntil: 0 };
// 每个桌面图标的位置记在这里（和 macOS 一样，下次打开放回原处）
function deskPosFile() { return path.join(app.getPath('userData'), 'desk-icons.txt'); }
async function tidyDesktopIcons(force) {
  if (desktopTidyBusy || !store) return;
  const s = store.getState().settings || {};
  if (s.macDesktopIcons === false) {
    // 按 Windows 方式排：把桌面图标的排列区域改成「每块屏让开菜单栏，主屏让开小组件」，系统自己排（自动排列、对齐网格都照样用）
    desktopTidyBusy = true;
    try {
      const { rects, avoid } = desktopWinAreas();
      const r = rects ? await win32.desktopWinFix(rects, avoid) : null;
      if (!r || r.error) await win32.desktopClearTop(Math.ceil(36 * getPrimaryScale())).catch(() => { });
      else if (r.changed || r.moved) diag.log('desktop-winfix', r);
    } catch { } finally {
      desktopTidyBusy = false;
    }
    return;
  }
  // 前面几次整排都被别的东西（资源管理器重排、别的桌面软件…）挪回去了：先停 10 分钟，不跟它来回抢（图标会一直跳）
  if (Date.now() < deskFight.pauseUntil && !force) return;
  desktopTidyBusy = true;
  try {
    const sf = getPrimaryScale();
    // 排列区域的顶边设到菜单栏下面：资源管理器自己重排（自动排列、对齐网格、刷新、工作区变了）时也不会把图标排到菜单栏底下
    try {
      const { rects } = desktopWinAreas({ noWidgets: true });
      if (rects) {
        const wa = await win32.desktopWorkAreasSet(rects);
        if (wa && wa.changed) diag.log('desktop-areas', { before: wa.before, after: wa.after, auto: wa.auto });
      }
    } catch { }
    const avoid = widgetAvoid();
    // 小组件挪了 / 加了 / 删了：图标整体重排一次
    const avoidChanged = avoid !== lastAvoidSig;
    lastAvoidSig = avoid;
    // 一分钟内在桌面右键过：新出现的图标（粘贴、新建）放到右键的位置
    const pin = deskPin && Date.now() - deskPin.at < 60000 ? deskPin : null;
    const keep = s.deskSortBy || '';
    const r = await win32.desktopMacLayout(MENUBAR_H * sf, 96 * sf, force || avoidChanged ? -1 : desktopIconCount, keep ? `keep-${keep}` : '', avoid, pin, deskPosFile());
    const prevCount = desktopIconCount;
    if (r && typeof r.count === 'number') desktopIconCount = r.count;
    if (r && (r.moved || r.relayout)) diag.log('desktop-layout', r);
    // 图标数没变、也不是强制整理，却又要整排：说明图标被别人挪了。90 秒里第 3 次就先停手
    if (r && r.relayout && r.moved > 0 && !force && !avoidChanged && prevCount === r.count && !keep) {
      const now = Date.now();
      deskFight.hits = deskFight.hits.filter((t) => now - t < 90000);
      deskFight.hits.push(now);
      if (deskFight.hits.length >= 3) {
        deskFight.hits = [];
        // 这次运行里不再抢（以前停 10 分钟又接着抢，图标隔一阵就跳一次，看着像一直在跳）；在桌面右键「整理」还能手动排
        deskFight.pauseUntil = Infinity;
        diag.log('desktop-fight', { count: r.count, snap: r.snap });
        notifyConflict('desk-fight', '桌面图标被别的程序反复重排',
          '为了不让图标来回跳，MacGlass 先停止排列桌面图标。解决办法：桌面右键 → 查看 → 关掉「自动排列图标」；装了桌面整理软件（360 桌面助手、Fences 等）的，关掉它的整理功能；或者在 MacGlass 设置 → 桌面与程序坞 里关闭「桌面图标按 Mac 排列」。');
      }
    }
    lastDeskLayout = r;
  } catch { } finally {
    desktopTidyBusy = false;
  }
}

async function applyTaskbarAndWorkArea() {
  if (!store) return;
  const s = store.getState().settings || {};
  const sf = getPrimaryScale();
  // When dockAutoHide is OFF, reserve 76 logical px at bottom so maximized windows never overlap Dock!
  // 程序坞常驻时底部留的位置由 applyDockWorkAreas 登记成应用栏（直接设工作区会被资源管理器改回去）
  const bottomReserve = 0;
  win32.setStoredAutoHideOrig(typeof s.taskbarAutoHideOrig === 'number' ? s.taskbarAutoHideOrig : -1);
  win32.setReserveTop(s.maximizeCoversMenubar === false);
  await win32.setTaskbarVisible(!s.hideWindowsTaskbar, sf, bottomReserve);
  // 记下任务栏原来是不是自动隐藏，万一 MacGlass 和守护进程都被强杀，下次启动/退出时也能按原样恢复
  if (s.hideWindowsTaskbar && typeof s.taskbarAutoHideOrig !== 'number' && win32.getTaskbarAutoHideOrig() >= 0) {
    store.updateSettings({ taskbarAutoHideOrig: win32.getTaskbarAutoHideOrig() });
  } else if (!s.hideWindowsTaskbar && typeof s.taskbarAutoHideOrig === 'number') {
    store.updateSettings({ taskbarAutoHideOrig: null }); // 已经按原样恢复了
  }
  // Immediately re-pin top MenuBar to y=0 and Dock to bottom (Windows SPI_SETWORKAREA shifts windows!)
  await pinTopAndDockToEdges();
  setTimeout(() => pinTopAndDockToEdges(), 180);
  // 资源管理器收到工作区变化会重设桌面图标的排列范围，等它弄完再把范围改回菜单栏下面
  setTimeout(() => tidyDesktopIcons(true), 1500);
  // 守护进程（主屏顶部应用栏）起来以后再登记程序坞那条
  setTimeout(() => { applyDockWorkAreas().catch(() => { }); }, 1200);
}

function dockReservesBottom(s) {
  return s.dockAutoHide !== true && s.maximizeCoversMenubar === false;
}
function dockReserveDip(s) {
  return Math.ceil(56 * (s.dockScale || 1) * 1.38) + 2;
}
// 程序坞「不自动隐藏」时，最大化窗口要停在程序坞上面：程序坞在哪块屏，就在哪块屏底部登记一条应用栏；
// 菜单栏设成「一直占着」时，副屏顶部也登记一条（主屏顶部由守护进程登记）。
// 不能直接设工作区：资源管理器会在 0.1 秒内按已登记的应用栏改回去。只在设置变化、程序坞换屏、显示器变化时调用
async function applyDockWorkAreas(restore = false) {
  if (!store) return;
  const s = store.getState().settings || {};
  const on = s.hideWindowsTaskbar && !restore;
  const primary = screen.getPrimaryDisplay();
  const dockId = dockDisplay().id;
  const bars = [];
  if (on) {
    for (const d of screen.getAllDisplays()) {
      const sf = d.scaleFactor || 1;
      const b = d.bounds;
      let p = { x: b.x + Math.round(b.width / 2), y: b.y + Math.round(b.height / 2) };
      if (typeof screen.dipToScreenPoint === 'function') p = screen.dipToScreenPoint(p);
      if (d.id !== primary.id && s.maximizeCoversMenubar === false) bars.push({ edge: 'top', x: p.x, y: p.y, px: Math.round(MENUBAR_H * sf) });
      // 「最大化铺满整个屏幕」开着（默认）：底部不给程序坞留位置，最大化的窗口铺满，程序坞跟着收起、碰底边再出来（同菜单栏）
      if (dockReservesBottom(s) && d.id === dockId) bars.push({ edge: 'bottom', x: p.x, y: p.y, px: Math.round(dockReserveDip(s) * sf) });
    }
  }
  try {
    const r = await win32.setEdgeBars(bars);
    if (r && !r.same) diag.log('edge-bars', bars);
  } catch { }
  setTimeout(() => pinTopAndDockToEdges(), 300);
}

// 资源管理器有时会把任务栏占的那一条（底部 48）又加回工作区：最大化的窗口底下就会露出一条壁纸。
// 轮询时发现工作区和我们设的不一样就重新设
let lastWorkAreaFix = 0;
function checkWorkAreaDrift() {
  // 0.6.13 起工作区靠「顶部 appbar + 任务栏自动隐藏」由系统自己维护，这里只记录，不再用 SPI 去改（会和资源管理器来回抢）
  if (workAreaGaveUp || !store || !store.getState().settings.hideWindowsTaskbar) return;
  if (!checkWorkAreaDrift.logged) {
    checkWorkAreaDrift.logged = true;
    setTimeout(() => { try { diag.log('workarea', screen.getPrimaryDisplay().workArea); } catch { } }, 8000);
  }
  // 自检（1.0.5）：程序坞自动隐藏时，主屏工作区底边应该就是屏幕底边。别的电脑上资源管理器有时没按「任务栏自动隐藏」让出底下那条，
  // 最大化的窗口下面就空着一条（看起来像给程序坞留的）。发现了就重新设一次任务栏，最多两次
  if (Date.now() - (checkWorkAreaDrift.lastGapFix || 0) > 15000 && (checkWorkAreaDrift.gapFixes || 0) < 2) {
    const s = store.getState().settings || {};
    const d = screen.getPrimaryDisplay();
    const gap = (d.bounds.y + d.bounds.height) - (d.workArea.y + d.workArea.height);
    if (!dockReservesBottom(s) && gap > 4 && Date.now() - APP_STARTED_AT > 10000) {
      checkWorkAreaDrift.lastGapFix = Date.now();
      checkWorkAreaDrift.gapFixes = (checkWorkAreaDrift.gapFixes || 0) + 1;
      diag.log('workarea-gap', { gap, wa: d.workArea, n: checkWorkAreaDrift.gapFixes });
      applyTaskbarAndWorkArea().catch(() => { });
    }
  }
  return;
  if (Date.now() - lastWorkAreaFix < 5000) return;
  const s = store.getState().settings || {};
  const d = screen.getPrimaryDisplay();
  const reserve = s.dockAutoHide !== true ? Math.ceil(56 * (s.dockScale || 1) * 1.38) + 2 : 0;
  const wantTop = d.bounds.y + MENUBAR_H;
  const wantBottom = d.bounds.y + d.bounds.height - reserve;
  const wa = d.workArea;
  if (Math.abs(wa.y - wantTop) > 2 || Math.abs(wa.y + wa.height - wantBottom) > 2) {
    // 连着纠正 2 次还被改回去：这台电脑上资源管理器不让改，这次运行就不再抢了
    // （每抢一次，所有最大化窗口、菜单栏和 Dock 都会跟着动一下，看起来就是一直在抖）
    workAreaFixStreak = Date.now() - lastWorkAreaFix < 60000 ? workAreaFixStreak + 1 : 1;
    if (workAreaFixStreak > 2) {
      if (!workAreaGaveUp) diag.log('workarea-giveup', { wa });
      workAreaGaveUp = true;
      return;
    }
    lastWorkAreaFix = Date.now();
    diag.log('workarea-fix', { wa, wantTop, wantBottom, streak: workAreaFixStreak });
    // 只重设工作区，不动 Dock 和菜单栏的位置
    win32.setWorkArea(Math.round(MENUBAR_H * getPrimaryScale()), Math.round(reserve * getPrimaryScale()));
  }
}
let workAreaFixStreak = 0;
let workAreaGaveUp = false;

function repositionAllWindows() {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;

  setBoundsIfChanged(windows.top, { x, y, width, height: topHeightOf(windows.top, display) }, 'display');
  setBoundsIfChanged(windows.dock, dockBoundsOn(dockDisplay()), 'display');
  if (windows.controlCenter && !windows.controlCenter.isDestroyed()) {
    const ccWidth = 368;
    const ccHeight = 560;
    windows.controlCenter.setBounds({ x: x + width - ccWidth - 12, y: y + MENUBAR_H + 6, width: ccWidth, height: ccHeight });
  }
  if (windows.spotlight && !windows.spotlight.isDestroyed()) {
    // 面板四周留了阴影的位置（spotlight.html 的 body padding 36 48 64）：窗口比面板大，往上挪 26 让搜索框还在原来的位置
    const spWidth = 748;
    const spHeight = 566;
    windows.spotlight.setBounds({
      x: Math.round(x + (width - spWidth) / 2),
      y: Math.round(y + Math.max(96, height * 0.16)) - 26,
      width: spWidth,
      height: spHeight,
    });
  }
  if (windows.quickLook && !windows.quickLook.isDestroyed()) {
    const qlWidth = Math.min(920, Math.round(width * 0.72));
    const qlHeight = Math.min(680, Math.round(height * 0.76));
    windows.quickLook.setBounds({
      x: Math.round(x + (width - qlWidth) / 2),
      y: Math.round(y + (height - qlHeight) / 2),
      width: qlWidth,
      height: qlHeight,
    });
  }
}

// 分辨率、缩放、接拔显示器之后再设一次任务栏和工作区（合并成一次，1 秒后）
let taskbarApplyTimer = null;
function scheduleTaskbarApply() {
  clearTimeout(taskbarApplyTimer);
  taskbarApplyTimer = setTimeout(() => { workAreaGaveUp = false; workAreaFixStreak = 0; applyTaskbarAndWorkArea(); }, 1000);
}

function broadcast(channel, payload) {
  Object.values(windows).forEach((win) => {
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  });
}

// 副屏的菜单栏：和 macOS 一样每块屏都有一条（内容一样，前台窗口不在这块屏上时变淡）。key = 'top2:<显示器 id>'
const SECOND_TOP = 'top2:';
function secondaryTops() {
  return Object.keys(windows).filter((k) => k.startsWith(SECOND_TOP)).map((k) => windows[k]).filter((w) => w && !w.isDestroyed());
}
function allTops() {
  return [windows.top, ...secondaryTops()].filter((w) => w && !w.isDestroyed());
}
function isTopWin(w) {
  return Boolean(w) && (w === windows.top || secondaryTops().includes(w));
}
// 菜单栏窗口平时只有 560 高（够下拉菜单、灵动岛用）；通知中心、关于本机打开时要用整块屏的高度：
// 通知中心从上到下完整显示（以前超过 560 的部分被截在一个框里），关于本机能拖到屏幕任何位置
const tallTops = new Set();
// 页面崩溃重载后，主进程里记着的这个页面的状态（整屏高、菜单开着、程序坞弹出层开着）要清掉，见 render-process-gone
let resetRendererState = () => { };
function topHeightOf(w, d) {
  try { return w && !w.isDestroyed() && tallTops.has(w.webContents.id) ? d.bounds.height : 560; } catch { return 560; }
}
// ── 程序坞右键「新建窗口」：认出是哪类应用、用什么参数开新窗口；认不出的不显示这一项 ──
const NEWWIN_CHROMIUM = /^(chrome|msedge|brave|vivaldi|opera|opera_gx|yandex|browser|chromium|thorium|centbrowser|360chrome|360chromex|360se|qqbrowser|sogouexplorer|2345explorer|liebao|supermium|maxthon|catsxp|twinkstar|arc)$/i;
const NEWWIN_FIREFOX = /^(firefox|librewolf|waterfox|floorp|zen|mullvadbrowser|tor)$/i;
const NEWWIN_EDITOR = /^(code|code - insiders|cursor|windsurf|trae|vscodium|kiro|positron)$/i;
const NEWWIN_CONSOLE = /^(cmd|powershell|pwsh)$/i;
const newWinCache = new Map();
function isChromiumDir(exe) {
  try {
    const dir = path.dirname(exe);
    // 系统目录很大，读一遍会卡；里面也没有浏览器
    const win = String(process.env.SystemRoot || 'C:\\Windows').toLowerCase();
    if (dir.toLowerCase().startsWith(win)) return false;
    // 认浏览器内核本身（chrome.dll / msedge.dll），不认 chrome_elf.dll：Spotify、网易云这类 CEF 程序也带它，但不能「新建窗口」
    const core = (d) => fs.existsSync(path.join(d, 'chrome.dll')) || fs.existsSync(path.join(d, 'msedge.dll'));
    if (core(dir)) return true;
    // Chrome / Edge 把内核放在版本号子目录里（Application\131.0.x\chrome.dll）
    return fs.readdirSync(dir, { withFileTypes: true }).some((d) => d.isDirectory() && /^\d+\.\d+/.test(d.name) && core(path.join(dir, d.name)));
  } catch { return false; }
}
function newWindowSpec(target) {
  let t = String(target || '').trim();
  if (!t) return null;
  if (newWinCache.has(t)) return newWinCache.get(t);
  let spec = null;
  try {
    if (t === 'explorer' || /(^|\\)explorer\.exe$/i.test(t)) spec = { exe: 'explorer.exe', args: [] };
    else if (/^(cmd|powershell|pwsh)$/i.test(t)) spec = { exe: `${t}.exe`, args: [], console: true }; // 固定项只写了 cmd / powershell
    else if (/WindowsTerminal/i.test(t) || /(^|\\)wt(\.exe)?$/i.test(t)) {
      const wt = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'wt.exe');
      spec = { exe: fs.existsSync(wt) ? wt : 'wt.exe', args: ['-w', 'new'] };
    } else {
      let exe = t;
      if (/\.lnk$/i.test(exe)) { try { exe = shell.readShortcutLink(exe).target || ''; } catch { exe = ''; } }
      // 快捷方式指向的程序已经不在了（卸载了、挪了位置）：不显示「新建窗口」
      if (exe && path.isAbsolute(exe) && !fs.existsSync(exe)) exe = '';
      if (exe && /\.exe$/i.test(exe)) {
        const base = path.basename(exe, path.extname(exe));
        if (NEWWIN_FIREFOX.test(base)) spec = { exe, args: ['-new-window'], privArgs: ['-private-window'], privLabel: '新建隐私窗口' };
        else if (/^msedge$/i.test(base)) spec = { exe, args: ['--new-window'], privArgs: ['--inprivate'], privLabel: '新建 InPrivate 窗口' };
        else if (NEWWIN_CHROMIUM.test(base) || (path.isAbsolute(exe) && isChromiumDir(exe))) spec = { exe, args: ['--new-window'], privArgs: ['--incognito'], privLabel: '新建无痕窗口' };
        else if (NEWWIN_EDITOR.test(base)) spec = { exe, args: ['--new-window'] };
        else if (/^notepad\+\+$/i.test(base)) spec = { exe, args: ['-multiInst', '-nosession'] };
        else if (NEWWIN_CONSOLE.test(base)) spec = { exe, args: [], console: true };
        else if (/^(windowsterminal|wt)$/i.test(base)) spec = { exe, args: ['-w', 'new'] };
      }
    }
  } catch { spec = null; }
  newWinCache.set(t, spec);
  return spec;
}

// ───────────── 触发角（和 macOS 一样）─────────────
// 每个角各选一个功能（或「—」不用）。只在鼠标真的「顶住」的角触发：两块屏相接的角鼠标会穿过去，不算，
// 以前在主屏左上角往副屏移、去点苹果菜单时总误开调度中心。顶到角上停一下（约 0.1 秒）就触发，离开角再回来才会再次触发。
const HC_DEFAULT = { tl: 'mission', tr: 'notif', bl: 'launchpad', br: 'desktop' };
function hotCornerMap() {
  const s = (store && store.getState().settings) || {};
  if (s.hotCornersEnabled === false) return {};
  return { ...HC_DEFAULT, ...(s.hotCorners && typeof s.hotCorners === 'object' ? s.hotCorners : {}) };
}
const hc = { timer: null, armed: true, at: '', since: 0 };
function hotCornerCorners() {
  const ds = screen.getAllDisplays();
  const inOther = (d, x, y) => ds.some((o) => o.id !== d.id && x >= o.bounds.x && x < o.bounds.x + o.bounds.width && y >= o.bounds.y && y < o.bounds.y + o.bounds.height);
  const out = [];
  const s = (store && store.getState().settings) || {};
  for (const d of ds) {
    const { x, y, width: w, height: h } = d.bounds;
    // Windows 任务栏没被 MacGlass 藏起来时，它占着的那条边上的角是「开始」/「显示桌面」按钮：不当触发角，免得点它们时误触发
    const wa = d.workArea || d.bounds;
    const tb = s.hideWindowsTaskbar ? {} : {
      b: wa.y + wa.height < y + h, l: wa.x > x, r: wa.x + wa.width < x + w,
    };
    const cs = [['tl', x, y, -1, -1], ['tr', x + w - 1, y, 1, -1], ['bl', x, y + h - 1, -1, 1], ['br', x + w - 1, y + h - 1, 1, 1]];
    for (const [k, cx, cy, dx, dy] of cs) {
      // 鼠标还能往外走（旁边有别的屏）：不是真的角
      if (inOther(d, cx + dx, cy) || inOther(d, cx, cy + dy) || inOther(d, cx + dx, cy + dy)) continue;
      if ((dy > 0 && tb.b) || (dx < 0 && tb.l) || (dx > 0 && tb.r)) continue;
      out.push({ k, x: cx, y: cy, did: d.id });
    }
  }
  return out;
}
let hcCornersCache = null;
let hcCornersAt = 0;
function runHotCorner(action, did) {
  diag.log('hot-corner', { action });
  if (action === 'mission') toggleMissionControl('all');
  else if (action === 'app') toggleMissionControl('app');
  else if (action === 'desktop') win32.showDesktop();
  else if (action === 'notif') {
    // 哪块屏的角，就在哪块屏的菜单栏打开通知中心
    const primary = screen.getPrimaryDisplay();
    const w = did != null && did !== primary.id && windows[SECOND_TOP + did] && !windows[SECOND_TOP + did].isDestroyed() ? windows[SECOND_TOP + did] : windows.top;
    if (w && !w.isDestroyed()) w.webContents.send('toggle-notif');
  }
  else if (action === 'launchpad') toggleLaunchpad();
  else if (action === 'lock') { try { require('child_process').spawn('rundll32.exe', ['user32.dll,LockWorkStation'], { detached: true, stdio: 'ignore' }).unref(); } catch { } }
}
function hotCornerTick() {
  const map = hotCornerMap();
  if (!Object.values(map).some(Boolean)) { hc.at = ''; return; }
  // 几秒重算一次：任务栏显示 / 隐藏、换了设置都跟得上（屏幕增减另外会马上清掉）
  if (!hcCornersCache || Date.now() - hcCornersAt > 4000) { hcCornersCache = hotCornerCorners(); hcCornersAt = Date.now(); }
  const p = screen.getCursorScreenPoint();
  const c = hcCornersCache.find((q) => Math.abs(p.x - q.x) <= 1 && Math.abs(p.y - q.y) <= 1);
  if (!c) {
    // 离开角（远一点才算离开，免得在角上抖动反复触发）
    if (hc.at && !hcCornersCache.some((q) => Math.abs(p.x - q.x) <= 6 && Math.abs(p.y - q.y) <= 6)) { hc.at = ''; hc.armed = true; }
    return;
  }
  const key = `${c.k}@${c.x},${c.y}`;
  if (hc.at !== key) { hc.at = key; hc.since = Date.now(); return; }
  if (!hc.armed || Date.now() - hc.since < 90) return;
  hc.armed = false;
  const action = map[c.k];
  if (!action) return;
  if (lastIsTrueFs && action !== 'notif') return; // 全屏游戏、看视频时不误触
  runHotCorner(action, c.did);
}
function startHotCorners() {
  if (hc.timer) return;
  hc.timer = setInterval(hotCornerTick, 30);
  screen.on('display-added', () => { hcCornersCache = null; });
  screen.on('display-removed', () => { hcCornersCache = null; });
  screen.on('display-metrics-changed', () => { hcCornersCache = null; });
}

function senderTop(e) {
  try {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (isTopWin(w)) return w;
  } catch { }
  return windows.top;
}
function displayOfWin(w) {
  try { return screen.getDisplayMatching(w.getBounds()); } catch { return screen.getPrimaryDisplay(); }
}
// 接上 / 拔掉显示器、改分辨率：副屏菜单栏跟着增减、贴回各自屏幕的上沿
function syncSecondaryTops() {
  if (isQuitting || !windows.top) return;
  const prim = screen.getPrimaryDisplay();
  const want = store.getState().settings.menubarAllDisplays === false ? [] : screen.getAllDisplays().filter((d) => d.id !== prim.id);
  const keys = new Set(want.map((d) => SECOND_TOP + d.id));
  for (const k of Object.keys(windows)) {
    if (!k.startsWith(SECOND_TOP) || keys.has(k)) continue;
    const w = windows[k];
    delete windows[k];
    secondBar.delete(k);
    if (w && !w.isDestroyed()) w.destroy();
  }
  // 神奇效果的动画窗口：每块副屏一个（不受菜单栏开关影响）
  const others = screen.getAllDisplays().filter((d) => d.id !== prim.id);
  const gKeys = new Set(others.map((d) => 'genie2:' + d.id));
  for (const k of Object.keys(windows)) {
    if (!k.startsWith('genie2:') || gKeys.has(k)) continue;
    const w = windows[k];
    delete windows[k];
    if (w && !w.isDestroyed()) w.destroy();
  }
  for (const d of others) {
    const k = 'genie2:' + d.id;
    if (!windows[k] || windows[k].isDestroyed()) createGenieWindow(d, k);
  }
  if (genie) genie.park();
  for (const d of want) {
    const k = SECOND_TOP + d.id;
    const w = windows[k];
    if (!w || w.isDestroyed()) createTopWindow(d, k);
    else setBoundsIfChanged(w, { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: topHeightOf(w, d) }, 'display');
  }
}

function createTopWindow(display = screen.getPrimaryDisplay(), key = 'top') {
  const { x, y, width } = display.bounds;
  const secondary = key !== 'top';

  const win = new BrowserWindow({
    x,
    y,
    width,
    height: 560,
    title: '',
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    focusable: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.setMenu(null);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true, { forward: true });
  win.once('ready-to-show', () => {
    win.showInactive();
    if (secondary) syncSecondaryTops(); else pinTopAndDockToEdges();
  });
  win.on('move', () => {
    const b = win.getBounds();
    if (b.y !== y) {
      if (secondary) setTimeout(syncSecondaryTops, 50); else pinTopAndDockToEdges();
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'menubar.html'), secondary ? { query: { secondary: '1' } } : undefined);
  windows[key] = win;
}

function createDockWindow() {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  const dockHeight = 320;

  const win = new BrowserWindow({
    x,
    y: y + height - dockHeight,
    width,
    height: dockHeight,
    title: '',
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    focusable: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.setMenu(null);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true, { forward: true });
  win.once('ready-to-show', () => {
    win.showInactive();
    pinTopAndDockToEdges();
  });
  win.loadFile(path.join(__dirname, 'renderer', 'dock.html'));
  windows.dock = win;
}

function createControlCenterWindow() {
  const display = screen.getPrimaryDisplay();
  const { x, y, width } = display.bounds;
  const ccWidth = 368;
  const ccHeight = 560;

  const win = new BrowserWindow({
    x: x + width - ccWidth - 12,
    y: y + MENUBAR_H + 6,
    width: ccWidth,
    height: ccHeight,
    title: '',
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.on('blur', () => {
    if (!win.isDestroyed() && win.isVisible()) { ccBlurHiddenAt = Date.now(); win.hide(); }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'control-center.html'));
  windows.controlCenter = win;
}

function createSpotlightWindow() {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  const spWidth = 748; // 面板四周留了阴影的位置，见 spotlight.html 的 body padding
  const spHeight = 566;

  const win = new BrowserWindow({
    x: Math.round(x + (width - spWidth) / 2),
    y: Math.round(y + Math.max(96, height * 0.16)) - 26,
    width: spWidth,
    height: spHeight,
    title: '',
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.on('blur', () => {
    if (!win.isDestroyed()) win.hide();
  });
  win.loadFile(path.join(__dirname, 'renderer', 'spotlight.html'));
  windows.spotlight = win;
}

function createQuickLookWindow() {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  const qlWidth = Math.min(920, Math.round(width * 0.72));
  const qlHeight = Math.min(680, Math.round(height * 0.76));

  const win = new BrowserWindow({
    x: Math.round(x + (width - qlWidth) / 2),
    y: Math.round(y + (height - qlHeight) / 2),
    width: qlWidth,
    height: qlHeight,
    frame: false,
    transparent: true,
    resizable: true,
    movable: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'floating');
  win.loadFile(path.join(__dirname, 'renderer', 'quicklook.html'));
  // 藏起来以后停掉视频/音频、清空内容，Esc 还给别的软件
  win.on('hide', () => {
    setQuickLookEsc(false);
    win32.setQuickLookFollow(false);
    if (!win.isDestroyed()) win.webContents.send('quicklook-hidden');
  });
  windows.quickLook = win;
}

// 快速查看和 macOS 一样：从文件图标的位置放大出来，关掉时缩回去；Esc / 空格关闭（窗口没拿到焦点时也能用 Esc）
let quickLookOrigin = null; // 文件图标位置（主屏 DIP，{x,y,width,height}）
let quickLookBusy = false;
function originToDip(origin) {
  if (!Array.isArray(origin) || origin.length < 4) return null;
  try {
    const d = screen.getPrimaryDisplay();
    const r = screen.screenToDipRect(null, { x: origin[0], y: origin[1], width: origin[2] - origin[0], height: origin[3] - origin[1] });
    return { x: r.x - d.bounds.x, y: r.y - d.bounds.y, width: Math.max(16, r.width), height: Math.max(16, r.height) };
  } catch {
    return null;
  }
}
function quickLookWindowRect() {
  const b = windows.quickLook.getBounds();
  const d = screen.getPrimaryDisplay().bounds;
  return { x: b.x - d.x + QL_PAD, y: b.y - d.y + QL_PAD, width: b.width - QL_PAD * 2, height: b.height - QL_PAD * 2 };
}
// 页面四周留了 12px 给阴影：动画只用窗口本体（带上阴影那圈，放大缩小时会看到一个方方的黑色渐变框）
const QL_PAD = 12;
async function snapQuickLook() {
  const [cw, ch] = windows.quickLook.getContentSize();
  const img = await windows.quickLook.webContents.capturePage({ x: QL_PAD, y: QL_PAD, width: cw - QL_PAD * 2, height: ch - QL_PAD * 2 });
  if (!img || img.isEmpty()) return null;
  const file = path.join(app.getPath('temp'), `macglass-ql-${Date.now()}.png`);
  fs.writeFileSync(file, img.toPNG());
  setTimeout(() => { try { fs.unlinkSync(file); } catch { } }, 4000);
  return file;
}
// 全局 Esc 只注册一次，谁需要就登记一下（快速查看、托盘菜单……）；按下时交给最后登记的那个
const escOwners = new Map();
let escRegistered = false;
function setEscOwner(name, fn) {
  escOwners.delete(name);
  if (fn) escOwners.set(name, fn);
  try {
    if (escOwners.size && !escRegistered) {
      escRegistered = globalShortcut.register('Escape', () => {
        const last = [...escOwners.values()].pop();
        if (last) { try { last(); } catch { } }
      });
    } else if (!escOwners.size && escRegistered) {
      escRegistered = false;
      globalShortcut.unregister('Escape');
    }
  } catch { }
}
function setQuickLookEsc(on) {
  setEscOwner('quicklook', on ? () => closeQuickLook() : null);
}

async function closeQuickLook() {
  const w = windows.quickLook;
  if (!w || w.isDestroyed() || !w.isVisible() || quickLookBusy) return;
  quickLookBusy = true;
  setQuickLookEsc(false);
  try {
    const origin = quickLookOrigin;
    const img = origin && genie ? await snapQuickLook().catch(() => null) : null;
    if (img) {
      const anim = await genie.zoom({ imgPath: img, windowRect: quickLookWindowRect(), iconRect: origin, direction: 'close' });
      await anim.ready; // 动画第一帧已经盖在窗口上，再藏窗口
      w.hide();
      await anim.done;
    } else {
      w.webContents.send('quicklook-close-anim');
      await new Promise((r) => setTimeout(r, 150));
      w.hide();
    }
  } finally {
    lastQuickLookPath = '';
    quickLookBusy = false;
  }
}

// 只读文件头拿图片尺寸（PNG/GIF/BMP/WebP/JPEG，JPEG 还看 EXIF 方向），大图也是瞬间；认不出的格式再整张解码
function imageSizeQuick(p) {
  let buf;
  try {
    const fd = fs.openSync(p, 'r');
    try { buf = Buffer.alloc(512 * 1024); buf = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0)); } finally { fs.closeSync(fd); }
  } catch { return null; }
  try {
    if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (buf.length > 10 && buf.toString('ascii', 0, 3) === 'GIF') return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    if (buf.length > 26 && buf.toString('ascii', 0, 2) === 'BM') return { w: buf.readInt32LE(18), h: Math.abs(buf.readInt32LE(22)) };
    if (buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const k = buf.toString('ascii', 12, 16);
      if (k === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (k === 'VP8L') { const b = buf.readUInt32LE(21); return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 }; }
      if (k === 'VP8X') return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
    }
    if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2, orient = 1;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (m === 0xe1 && buf.toString('ascii', i + 4, i + 8) === 'Exif') {
          const t = i + 10; const le = buf.toString('ascii', t, t + 2) === 'II';
          const r16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
          const r32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
          const ifd = t + r32(t + 4); const n = r16(ifd);
          for (let k = 0; k < n; k++) { const e = ifd + 2 + k * 12; if (e + 10 > buf.length) break; if (r16(e) === 0x0112) { orient = r16(e + 8); break; } }
        }
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          const h = buf.readUInt16BE(i + 5), w = buf.readUInt16BE(i + 7);
          return orient >= 5 && orient <= 8 ? { w: h, h: w } : { w, h }; // 竖拍的照片：浏览器会按方向转过来显示
        }
        i += 2 + len;
      }
    }
  } catch { }
  try { const sz = nativeImage.createFromPath(p).getSize(); if (sz.width && sz.height) return { w: sz.width, h: sz.height }; } catch { }
  return null;
}
// 快速查看窗口大小：图片按比例（和 macOS 一样图片铺满，四周没有黑边）；其他文件用默认大小
function quickLookBoundsFor(payload) {
  const d = screen.getPrimaryDisplay();
  const { x, y, width, height } = d.bounds;
  const defW = Math.min(920, Math.round(width * 0.72)), defH = Math.min(680, Math.round(height * 0.76));
  let w = defW, h = defH;
  if (payload && payload.kind === 'image') {
    const sz = imageSizeQuick(payload.path || '');
    if (sz && sz.w > 0 && sz.h > 0) {
      const sf = d.scaleFactor || 1;
      const maxCW = Math.round(width * 0.72) - QL_PAD * 2, maxCH = Math.round(height * 0.76) - QL_PAD * 2 - 42;
      let cw = sz.w / sf, ch = sz.h / sf; // 小图按实际像素显示，不放大
      const k = Math.min(1, maxCW / cw, maxCH / ch);
      cw *= k; ch *= k;
      const minCW = 380, minCH = 200; // 标题栏放得下按钮；太扁的图上下留一点
      w = Math.round(Math.max(minCW, cw)) + QL_PAD * 2;
      h = Math.round(Math.max(minCH, ch)) + QL_PAD * 2 + 42;
    }
  }
  return { x: Math.round(x + (width - w) / 2), y: Math.round(y + (height - h) / 2), width: w, height: h };
}

async function showQuickLook(filePath, toggleIfSame = false, origin = null) {
  const w = windows.quickLook;
  if (!w || w.isDestroyed() || !filePath || quickLookBusy) return;
  if (toggleIfSame && w.isVisible() && lastQuickLookPath === filePath) {
    closeQuickLook();
    return;
  }
  const payload = win32.buildQuickLookPayload(filePath);
  if (!payload.ok) return;
  lastQuickLookPath = filePath;
  const wasVisible = w.isVisible();
  quickLookOrigin = originToDip(origin) || (wasVisible ? quickLookOrigin : null);
  const zoomIn = !wasVisible && quickLookOrigin && genie;
  try { w.setBounds(quickLookBoundsFor({ ...payload, path: filePath })); } catch { }
  w.webContents.send('quicklook-data', { ...payload, silentOpen: Boolean(zoomIn) });
  setQuickLookEsc(true);
  // 开着的时候在资源管理器 / 桌面上点别的文件：预览跟着换（不抢焦点，方向键还能在资源管理器里接着选）
  win32.setQuickLookFollow(true, filePath, (p, o) => {
    if (!windows.quickLook || windows.quickLook.isDestroyed() || !windows.quickLook.isVisible()) return;
    showQuickLook(p, false, o);
  });
  if (wasVisible) return;
  if (!zoomIn) {
    w.show();
    w.focus();
    return;
  }
  quickLookBusy = true;
  try {
    // 先不透明度 0 显示出来让页面画好，截一张，再从图标位置放大到窗口位置，最后把真窗口亮出来
    w.setOpacity(0);
    w.show();
    w.focus();
    await new Promise((r) => setTimeout(r, 90));
    const img = await snapQuickLook().catch(() => null);
    if (img) {
      const anim = await genie.zoom({ imgPath: img, windowRect: quickLookWindowRect(), iconRect: quickLookOrigin, direction: 'open' });
      await anim.done;
    }
  } finally {
    if (!w.isDestroyed()) w.setOpacity(1);
    quickLookBusy = false;
  }
}

// 远程排查：global.__mgQL(path, [l,t,r,b]) 打开快速查看
global.__mgQL = (p, o) => showQuickLook(p, false, o || null);
global.__mgQLClose = () => closeQuickLook();
global.__mgQLPath = () => lastQuickLookPath;

function toggleSpotlight() {
  if (!windows.spotlight || windows.spotlight.isDestroyed()) return;
  if (windows.spotlight.isVisible()) {
    windows.spotlight.hide();
  } else {
    // macOS：在鼠标所在的那块屏上打开（屏幕中间偏上）
    try {
      const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const { x, y, width, height } = d.bounds;
      const sb = windows.spotlight.getBounds();
      windows.spotlight.setBounds({ x: Math.round(x + (width - sb.width) / 2), y: Math.round(y + Math.max(96, height * 0.16)) - 26, width: sb.width, height: sb.height });
    } catch { }
    windows.spotlight.show();
    windows.spotlight.focus();
    windows.spotlight.webContents.send('spotlight-focus');
  }
}

function createLaunchpadWindow() {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  // 和 macOS 一样铺满整个屏幕
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    title: '',
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.on('blur', () => {
    if (!win.isDestroyed()) win.hide();
  });
  win.loadFile(path.join(__dirname, 'renderer', 'launchpad.html'));
  windows.launchpad = win;
  // 启动台不管怎么关（点空白、Esc、打开了应用、失焦）都让 Dock 复原
  win.on('hide', () => {
    if (windows.dock && !windows.dock.isDestroyed()) windows.dock.webContents.send('dock-pointer-out');
    // 鼠标还停在 Dock 上：马上让 Dock 重新接住它（不然要等鼠标动了才行）
    setTimeout(() => syncDockPointer(true), 30);
  });
}

function createStageManagerWindow() {
  const display = screen.getPrimaryDisplay();
  const { x, y, height } = display.bounds;

  const win = new BrowserWindow({
    x: x + 4,
    y: y + 48,
    width: 214,
    height: Math.max(400, height - 160),
    title: '',
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    focusable: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'floating');
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(__dirname, 'renderer', 'stage-manager.html'));
  windows.stageManager = win;
}

function createTrafficLightsWindow() {
  const win = new BrowserWindow({
    x: -500,
    y: -500,
    width: 92,
    height: 32,
    title: '',
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    focusable: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'floating');
  win.loadFile(path.join(__dirname, 'renderer', 'traffic-lights.html'));
  windows.trafficLights = win;
}

// ── 桌面小组件（macOS 27 桌面小组件）：铺满主屏的透明窗口，只有小组件和编辑面板接鼠标；
//    平时压在所有应用窗口后面（bridge z-bottom），点「编辑小组件…」时临时浮到最前面并显示小组件库 ──
let widgetsEditing = false;
let widgetsDesktopState = { desktop: true, cpu: null };
let widgetsZTimer = null;
let widgetsCpuPrev = null;
let widgetsCpuTick = 0;
let widgetsFramed = false;

// 铺满整块主屏的层（小组件、启动台、调度中心）：Windows 建窗口时任务栏还在，会把它们压成「屏幕高度减任务栏」，
// 底下空出一条（编辑小组件时底下那条没变暗、启动台底下露一截）。定时对一下，和屏幕不一样就拉回去
function fitFullWindows() {
  const b = screen.getPrimaryDisplay().bounds;
  for (const k of ['widgets', 'launchpad', 'missionControl']) {
    const w = windows[k];
    if (!w || w.isDestroyed()) continue;
    const c = w.getBounds();
    if (c.x !== b.x || c.y !== b.y || c.width !== b.width || c.height !== b.height) {
      w.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
      diag.log('full-refit', { k, from: [c.x, c.y, c.width, c.height], to: [b.width, b.height] });
    }
  }
}

function widgetsWin() {
  const w = windows.widgets;
  return w && !w.isDestroyed() ? w : null;
}

// 把小组件窗口压回桌面层（稍等一下，等 Windows 把点到的窗口提到前面以后再压）
function widgetsToBottom(delay = 40) {
  clearTimeout(widgetsZTimer);
  widgetsZTimer = setTimeout(() => {
    const w = widgetsWin();
    if (!w || widgetsEditing || !w.isVisible()) return;
    const hwnd = getWinHwnd(w);
    if (hwnd && typeof win32.zBottom === 'function') win32.zBottom(hwnd);
  }, delay);
}

function setWidgetsEditing(on) {
  const w = widgetsWin();
  widgetsEditing = Boolean(on);
  if (!w) return;
  if (widgetsEditing) {
    fitFullWindows();
    if (!w.isVisible()) w.showInactive();
    w.setAlwaysOnTop(true, 'floating');
    w.setIgnoreMouseEvents(false);
    w.focus();
    // 菜单栏留在最上面（macOS 编辑小组件时菜单栏还在）
    if (windows.top && !windows.top.isDestroyed()) windows.top.moveTop();
  } else {
    w.setAlwaysOnTop(false);
    w.setIgnoreMouseEvents(true, { forward: true });
    widgetsToBottom(10);
  }
}

// 从设置 / 托盘 / 主进程任何地方打开「编辑小组件」
function openWidgetsEditor() {
  if (!store) return;
  if (!store.getState().settings.widgetsEnabled) {
    store.updateSettings({ widgetsEnabled: true });
    syncOptionalOverlays();
    broadcast('state-update', store.getState());
  }
  const w = widgetsWin();
  if (!w) return;
  if (windows.settings && !windows.settings.isDestroyed() && windows.settings.isVisible()) windows.settings.hide();
  setWidgetsEditing(true);
  w.webContents.send('widgets-edit');
}

// CPU 占用（Node 自己算，system-info 里没有）
function sampleCpuPercent() {
  const cpus = require('os').cpus() || [];
  let idle = 0;
  let total = 0;
  cpus.forEach((c) => {
    const t = c.times || {};
    idle += t.idle || 0;
    total += (t.user || 0) + (t.nice || 0) + (t.sys || 0) + (t.irq || 0) + (t.idle || 0);
  });
  const prev = widgetsCpuPrev;
  widgetsCpuPrev = { idle, total };
  if (!prev || total <= prev.total) return null;
  return Math.max(0, Math.min(100, Math.round((1 - (idle - prev.idle) / (total - prev.total)) * 100)));
}

// 每轮系统轮询调用：桌面是不是在前台（决定小组件彩色还是单色）、Win+D 之后重新显示、CPU
function syncWidgetsDesktop(sysInfo) {
  const w = widgetsWin();
  if (!w || !store) return;
  const s = store.getState().settings || {};
  if (!s.widgetsEnabled) return;
  if (!w.isVisible() || w.isMinimized()) {
    // Win+D「显示桌面」会把它一起藏掉：重新显示，再压回底层
    w.showInactive();
    widgetsToBottom(60);
  }
  let desktop = widgetsDesktopState.desktop;
  if (sysInfo) {
    const hwnd = String(sysInfo.foregroundHwnd || '');
    const proc = String(sysInfo.foregroundProcess || '').toLowerCase();
    const title = String(sysInfo.foregroundTitle || '');
    if (!hwnd) {
      // 前台是 MacGlass 自己的窗口：小组件窗口算桌面，设置窗口算应用，其余（菜单栏、程序坞）维持原样
      const fw = BrowserWindow.getFocusedWindow();
      if (fw && fw === w) desktop = true;
      else if (fw && windows.settings && fw === windows.settings) desktop = false;
      // 应用窗口全都最小化了（或一个都没有）：和 macOS 一样算回到桌面，小组件恢复彩色
      else if (Array.isArray(mcWindowCache) && mcWindowCache.every((x) => x && x.isMinimized)) desktop = true;
    } else {
      desktop = proc === 'explorer' && (title === '' || title === 'Program Manager');
      // 「全部最小化」后 Windows 会把前台留在一个已经最小化的窗口上：这时也算回到桌面
      if (!desktop && (windowMinimized.get(hwnd) === true || (Array.isArray(mcWindowCache) && mcWindowCache.length && mcWindowCache.every((x) => x && x.isMinimized)))) desktop = true;
    }
  }
  if (widgetsEditing) desktop = true;
  widgetsCpuTick++;
  let cpu = widgetsDesktopState.cpu;
  if (widgetsCpuTick % 4 === 1) {
    const v = sampleCpuPercent();
    if (v != null) cpu = v;
  }
  if (desktop !== widgetsDesktopState.desktop || cpu !== widgetsDesktopState.cpu) {
    widgetsDesktopState = { desktop, cpu };
    w.webContents.send('widgets-desktop', widgetsDesktopState);
  }
}

function createWidgetsWindow() {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;

  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    title: '',
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: false,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(__dirname, 'renderer', 'widgets.html'));
  windows.widgets = win;

  // 点了小组件（窗口被激活）以后，立刻压回所有应用窗口后面
  win.on('focus', () => { if (!widgetsEditing) widgetsToBottom(40); });
  win.on('blur', () => {
    if (widgetsEditing) return;
    widgetsToBottom(20);
  });
  win.on('show', () => {
    // 去掉 Alt+Tab 里的这一项（工具窗口样式），只做一次
    if (!widgetsFramed) {
      const hwnd = getWinHwnd(win);
      if (hwnd) { widgetsFramed = true; win32.stripOverlayFrame(hwnd, false); }
    }
    if (!widgetsEditing) widgetsToBottom(60);
  });
  // 分辨率 / 缩放变了：继续铺满主屏
  const refit = () => {
    if (win.isDestroyed()) return;
    const b = screen.getPrimaryDisplay().bounds;
    win.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
  };
  screen.on('display-metrics-changed', (_e, _d, changed) => {
    if (Array.isArray(changed) && changed.length && changed.every((c) => c === 'workArea')) return;
    refit();
  });
  screen.on('display-added', refit);
  screen.on('display-removed', refit);
}

let trafficLightsExpanded = false;
let lastSysInfoCache = null;
const liveWindowMeta = new Map(); // hwnd -> { path, rect }：前台窗口最近的清晰快照（标题栏原生最小化时用）
// 进程名 -> { hwnd, path, rect }：每个应用最近一次在前台时的窗口快照。窗口收进托盘后也留着（liveWindowMeta 会被清掉），
// 从菜单栏右上角点它的图标时，窗口用神奇效果从图标里展开
const trayWinMeta = new Map();
// 存到磁盘：重启 MacGlass 后第一次点图标也有快照可用（窗口句柄还在、截图文件还在才会用上）
let trayWinMetaLoaded = false;
let trayWinMetaSaveTimer = null;
function trayWinMetaFile() { return path.join(app.getPath('userData'), 'tray-win-meta.json'); }
function loadTrayWinMeta() {
  if (trayWinMetaLoaded) return;
  trayWinMetaLoaded = true;
  try {
    const o = JSON.parse(fs.readFileSync(trayWinMetaFile(), 'utf8')) || {};
    for (const [k, v] of Object.entries(o)) if (v && v.hwnd && v.path && v.rect && !trayWinMeta.has(k)) trayWinMeta.set(k, v);
  } catch { }
}
function saveTrayWinMetaSoon() {
  if (trayWinMetaSaveTimer) return;
  trayWinMetaSaveTimer = setTimeout(() => {
    trayWinMetaSaveTimer = null;
    try {
      const f = trayWinMetaFile();
      fs.writeFileSync(f + '.tmp', JSON.stringify(Object.fromEntries(trayWinMeta)));
      fs.renameSync(f + '.tmp', f);
    } catch { }
  }, 5000);
}
// 矩形（DIP）有像样的一块落在某块屏上
function onSomeDisplay(r) {
  if (!r) return false;
  const w = r.right - r.left, h = r.bottom - r.top;
  if (w < 160 || h < 120) return false;
  return screen.getAllDisplays().some((d) => {
    const b = d.bounds;
    const ix = Math.min(r.right, b.x + b.width) - Math.max(r.left, b.x);
    const iy = Math.min(r.bottom, b.y + b.height) - Math.max(r.top, b.y);
    return ix > 120 && iy > 90;
  });
}
function procKey(name) { return String(name || '').toLowerCase().replace(/\.exe$/, ''); }
// 进程名 -> true/false：左键点它的托盘图标会不会把它的窗口带到前台（第一次点时看一眼记下来）。
// 左键只弹小面板、什么都不开的应用（Realtek）不能播展开动画，不然动画放完什么都没出来
let trayLeftLearned = null;
function trayLeftFile() { return path.join(app.getPath('userData'), 'tray-left-learned.json'); }
function trayLeft() {
  if (!trayLeftLearned) {
    try { trayLeftLearned = JSON.parse(fs.readFileSync(trayLeftFile(), 'utf8')) || {}; } catch { trayLeftLearned = {}; }
  }
  return trayLeftLearned;
}
function learnTrayLeft(proc) {
  const check = (final) => {
    const si = lastSysInfoCache || {};
    const r = si.fgRect || {};
    // 点托盘图标时，应用托盘背后的隐藏小窗口会短暂拿到前台：要真正打开了一个像样的窗口才算
    const real = (r.right - r.left) >= 200 && (r.bottom - r.top) >= 150;
    // 记过「不会」的以后每次点还会再看：哪次真打开了窗口就改成「会」（第一次可能是冷启动太慢）；「会」不再改回去
    if (procKey(si.foregroundProcess) === proc && real) { trayLeft()[proc] = true; } else if (final && trayLeft()[proc] === undefined) { trayLeft()[proc] = false; } else return;
    try { fs.writeFileSync(trayLeftFile(), JSON.stringify(trayLeftLearned)); } catch { }
  };
  setTimeout(() => { if (trayLeft()[proc] !== true) check(false); }, 900);
  setTimeout(() => { if (trayLeft()[proc] !== true) check(true); }, 2000);
}
const windowMinimized = new Map(); // hwnd -> 最近一次列表里是否最小化
// 程序坞给没有截图的最小化窗口补画面：每个窗口只试一次；补的那一下（屏幕外还原 ~0.3 秒）窗口列表照样当它是最小化的
const minSnapTried = new Set();
const minSnapping = new Set();
let minSnapQueue = Promise.resolve();
function requestMinSnap(hwnd) {
  const key = String(hwnd || '');
  if (!key || minSnapTried.has(key) || process.platform !== 'win32') return;
  minSnapTried.add(key);
  minSnapQueue = minSnapQueue.then(async () => {
    if (windowMinimized.get(key) !== true) return; // 已经被用户还原了
    minSnapping.add(key);
    let r = null;
    try { r = await win32.snapMinimized(key); } finally { setTimeout(() => minSnapping.delete(key), 400); }
    diag.log('min-snap', { ok: Boolean(r && r.ok), reason: r && r.reason });
    if (r && r.ok && r.path && windows.dock && !windows.dock.isDestroyed()) windows.dock.webContents.send('min-snap-done', { hwnd: key, path: r.path });
  }).catch(() => { });
}
let genie = null; // 神奇效果调度（services/genie-controller.js）

function createGenieWindow(display = screen.getPrimaryDisplay(), key = 'genie') {
  const { x, y, width, height } = display.bounds;

  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    titleBarStyle: 'hidden',
    transparent: true,
    roundedCorners: false,
    thickFrame: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver', 4);
  win.setIgnoreMouseEvents(true);
  win.loadFile(path.join(__dirname, 'renderer', 'genie.html'));
  windows[key] = win;
  // 一开始就显示出来、停在屏幕外，播动画时只挪位置（见 genie-controller 的 park）
  win.webContents.once('did-finish-load', () => { if (genie) genie.park(); });
}

function createSwitcherWindow() {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  // 四周留阴影的位置（switcher.html body padding 4 26 36）：HUD 还在原来的地方
  const swW = Math.min(width - 80, 1600) + 52;
  const swH = 240 + 40;

  const win = new BrowserWindow({
    x: x + Math.round((width - swW) / 2),
    y: y + Math.round((height - 240) / 2) - 4,
    width: swW,
    height: swH,
    frame: false,
    titleBarStyle: 'hidden',
    transparent: true,
    roundedCorners: false,
    thickFrame: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver', 3);
  win.on('blur', () => win.hide());
  win.loadFile(path.join(__dirname, 'renderer', 'switcher.html'));
  windows.switcher = win;
}

async function toggleSwitcher() {
  if (!windows.switcher || windows.switcher.isDestroyed()) return;
  if (windows.switcher.isVisible()) {
    windows.switcher.webContents.send('switcher-open', { stepOnly: true });
    return;
  }
  const wins = await win32.listWindows();
  const map = new Map();
  (wins || []).forEach((w) => {
    const key = (w.processName || '').toLowerCase();
    if (!key) return;
    if (!map.has(key) || w.isForeground) map.set(key, w);
  });
  const apps = Array.from(map.values()).sort((a, b) => (b.isForeground ? 1 : 0) - (a.isForeground ? 1 : 0));
  windows.switcher.show();
  windows.switcher.focus();
  windows.switcher.webContents.send('switcher-open', { apps });
}

function createForceQuitWindow() {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  const fqW = 390;
  const fqH = 420;

  const win = new BrowserWindow({
    x: x + Math.round((width - fqW) / 2),
    y: y + Math.round((height - fqH) / 2) - 40,
    width: fqW,
    height: fqH,
    frame: false,
    titleBarStyle: 'hidden',
    transparent: true,
    roundedCorners: false,
    thickFrame: false,
    resizable: false,
    movable: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver', 3);
  win.loadFile(path.join(__dirname, 'renderer', 'force-quit.html'));
  windows.forceQuit = win;
}

function toggleForceQuit() {
  if (!windows.forceQuit || windows.forceQuit.isDestroyed()) return;
  if (windows.forceQuit.isVisible()) {
    windows.forceQuit.hide();
  } else {
    windows.forceQuit.show();
    windows.forceQuit.focus();
    windows.forceQuit.webContents.send('force-quit-open');
  }
}

// 固定大小的窗口（设置、反馈）放进这块屏：小屏 / 高缩放（1366×768 的 125% 只有 614 高）时
// 标题栏不能钻到菜单栏底下、底部不压程序坞；放不下就把高度收小（页面内容自己滚动）。
// padTop / padBottom：页面四周给阴影留的透明边（窗口比看得见的内容大这么多）
function fitWindowRect(d, W, H, padTop, padBottom, lift = 16) {
  const wa = d.workArea || d.bounds;
  const minY = d.bounds.y + 26 - padTop; // 内容上沿在菜单栏下面
  const maxBottom = wa.y + wa.height + padBottom; // 内容下沿不压程序坞（阴影可以）
  const h = Math.max(320, Math.min(H, maxBottom - minY));
  let y = d.bounds.y + Math.round((d.bounds.height - h) / 2) - lift;
  y = Math.max(minY, Math.min(y, maxBottom - h));
  const w = Math.min(W, d.bounds.width);
  const x = d.bounds.x + Math.round((d.bounds.width - w) / 2);
  return { x, y, width: w, height: h };
}

function createSettingsWindow() {
  const display = screen.getPrimaryDisplay();
  // 内容 736×496，四周留阴影的地方：左右 28、上 18、下 38（renderer/settings.html 的 body padding）
  const stW = 736 + 56;
  const stH = 496 + 56;

  const fit = fitWindowRect(display, stW, stH, 18, 38);
  const win = new BrowserWindow({
    ...fit,
    title: '',
    frame: false,
    titleBarStyle: 'hidden',
    transparent: true,
    roundedCorners: false,
    thickFrame: false,
    resizable: false,
    movable: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'floating');
  win.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  windows.settings = win;
}

// ---------- 用户反馈（设置「退出和问题反馈」、苹果菜单「反馈问题…」）：文字 + 图片 / 视频 + 可选诊断信息 ----------
// 有上传账号（阿宁自己的版本）：传到服务器 <机器>/feedback-<时间>/；公开版：在桌面放一个反馈文件夹，让用户发给开发者
const FB_IMG = /\.(png|jpe?g|gif|webp|bmp|heic)$/i;
const FB_VID = /\.(mp4|mov|m4v|webm|mkv|avi|wmv)$/i;
const FB_LIMIT = { files: 9, img: 20 * 1024 * 1024, vid: 400 * 1024 * 1024, total: 600 * 1024 * 1024 };
const FB_PART = Math.floor(7.5 * 1024 * 1024); // 服务器一次最多收 8 MB 左右：大文件按 7.5 MB 一段分开传
function fbFileInfo(p) {
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return null;
    const kind = FB_IMG.test(p) ? 'image' : FB_VID.test(p) ? 'video' : '';
    if (!kind) return { path: p, name: path.basename(p), size: st.size, kind: '', error: '只能附图片或视频' };
    const max = kind === 'image' ? FB_LIMIT.img : FB_LIMIT.vid;
    return { path: p, name: path.basename(p), size: st.size, kind, error: st.size > max ? `太大了（${kind === 'image' ? '图片' : '视频'}最大 ${Math.round(max / 1048576)} MB）` : '' };
  } catch { return null; }
}
function openFeedback() {
  if (windows.feedback && !windows.feedback.isDestroyed()) { windows.feedback.show(); windows.feedback.focus(); return; }
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const W = 536 + 56, H = 596 + 56; // 内容 536×596 + 阴影留边（feedback.html 的 body padding）
  const win = new BrowserWindow({
    ...fitWindowRect(d, W, H, 18, 38, 20),
    title: '反馈', frame: false, titleBarStyle: 'hidden', transparent: true, roundedCorners: false, thickFrame: false, resizable: false,
    skipTaskbar: false, alwaysOnTop: true, show: false, hasShadow: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.setAlwaysOnTop(true, 'floating');
  win.loadFile(path.join(__dirname, 'renderer', 'feedback.html'));
  win.once('ready-to-show', () => { win.show(); win.focus(); });
  windows.feedback = win;
}
async function sendFeedback(sender, data) {
  const files = (Array.isArray(data && data.files) ? data.files : []).map(fbFileInfo).filter((f) => f && !f.error).slice(0, FB_LIMIT.files);
  const total = files.reduce((a, f) => a + f.size, 0);
  if (total > FB_LIMIT.total) return { ok: false, error: `附件加起来太大了（最多 ${Math.round(FB_LIMIT.total / 1048576)} MB）` };
  const d = new Date(); const z = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
  const meta = {
    at: d.toISOString(), version: app.getVersion(), os: require('os').release(), machine: diag.machineId(),
    type: String((data && data.type) || 'problem'), text: String((data && data.text) || '').slice(0, 20000), contact: String((data && data.contact) || '').slice(0, 200),
    files: files.map((f, i) => ({ name: `${i + 1}-${f.name}`, size: f.size, kind: f.kind, parts: Math.max(1, Math.ceil(f.size / FB_PART)) })),
  };
  let report = null;
  if (data && data.diag) { try { report = await diag.report({ ...diagCtx(), captureStrips }, { icons: false, screens: false }); } catch { } }
  const progress = (done) => { try { if (!sender.isDestroyed()) sender.send('feedback-progress', { done, total: total || 1 }); } catch { } };
  if (diag.enabled()) {
    const dir = `feedback-${stamp}`;
    let code = await diag.putText(`${dir}/feedback.json`, JSON.stringify(meta, null, 2));
    if (!(code >= 200 && code < 300)) return { ok: false, error: `发不出去（服务器返回 ${code || '无响应'}），检查一下网络` };
    if (report) await diag.putText(`${dir}/diagnostics.json`, JSON.stringify(report));
    // 有分段的：附一份怎么合回去的说明
    if (meta.files.some((f) => f.parts > 1)) {
      const lines = ['大文件分成了几段（服务器一次最多收 8 MB 左右），按顺序拼起来就是原文件：', ''];
      for (const f of meta.files.filter((x) => x.parts > 1)) {
        const parts = Array.from({ length: f.parts }, (_, j) => `"${f.name}.part${String(j + 1).padStart(3, '0')}"`);
        lines.push(`Mac：cat ${parts.join(' ')} > "${f.name}"`, `Windows：copy /b ${parts.join('+')} "${f.name}"`, '');
      }
      await diag.putText(`${dir}/合并大文件.txt`, lines.join('\n'));
    }
    let base = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const nm = `${dir}/${i + 1}-${f.name}`;
      const parts = Math.max(1, Math.ceil(f.size / FB_PART));
      for (let j = 0; j < parts; j++) {
        const range = parts > 1 ? { start: j * FB_PART, end: Math.min(f.size, (j + 1) * FB_PART) - 1 } : null;
        const off = base + (range ? range.start : 0);
        // 一段没传上去就再试两次（网络抖一下不至于整个重来）
        for (let t = 0; t < 3; t++) {
          code = await diag.putFile(parts > 1 ? `${nm}.part${String(j + 1).padStart(3, '0')}` : nm, f.path, (n) => progress(off + n), range);
          if (code >= 200 && code < 300) break;
        }
        if (!(code >= 200 && code < 300)) return { ok: false, error: `「${f.name}」没传上去（${code === 413 ? '文件太大' : code || '网络断了'}），再试一次` };
      }
      base += f.size;
      progress(base);
    }
    diag.log('feedback-sent', { files: files.length, mb: Math.round(total / 1048576) });
    return { ok: true, how: 'uploaded' };
  }
  // 公开版：放到桌面
  const out = path.join(app.getPath('desktop'), `MacGlass反馈-${stamp}`);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'feedback.json'), JSON.stringify(meta, null, 2));
  if (report) fs.writeFileSync(path.join(out, 'diagnostics.json'), JSON.stringify(report));
  let base = 0;
  for (let i = 0; i < files.length; i++) { fs.copyFileSync(files[i].path, path.join(out, `${i + 1}-${files[i].name}`)); base += files[i].size; progress(base); }
  try { shell.showItemInFolder(path.join(out, 'feedback.json')); } catch { }
  return { ok: true, how: 'saved', path: out };
}

function openSettings(pane = 'update') {
  if (isQuitting) return;
  // 设置窗口没了（页面崩溃收不回来、被意外关掉）：重新建一个，加载完再打开（以前直接什么都不做，设置再也打不开）
  if (!windows.settings || windows.settings.isDestroyed()) {
    createSettingsWindow();
    const w = windows.settings;
    if (w && !w.isDestroyed()) w.webContents.once('did-finish-load', () => { if (!w.isDestroyed()) openSettings(pane); });
    return;
  }
  windows.settings.show();
  windows.settings.focus();
  windows.settings.webContents.send('settings-open', pane);
}

function toggleLaunchpad() {
  if (!windows.launchpad || windows.launchpad.isDestroyed()) return;
  if (lpWarming) { lpWarmPending = true; return; } // 开机预热这一下还没收完：收完马上打开
  if (windows.dock && !windows.dock.isDestroyed()) windows.dock.webContents.send('dock-pointer-out'); setTimeout(() => syncDockPointer(true), 30);
  if (windows.launchpad.isVisible()) {
    // 和点空白处一样：页面里放完 macOS 的缩小淡出再收起；页面没反应（卡住了）就直接收
    const lp = windows.launchpad;
    lp.webContents.send('launchpad-close');
    clearTimeout(toggleLaunchpad.fallback);
    toggleLaunchpad.fallback = setTimeout(() => { if (!lp.isDestroyed() && lp.isVisible()) lp.hide(); }, 700);
  } else {
    clearTimeout(toggleLaunchpad.fallback);
    // 显示器分辨率可能变过：每次打开都铺满主屏
    const b = screen.getPrimaryDisplay().bounds;
    windows.launchpad.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
    windows.launchpad.show();
    windows.launchpad.focus();
    windows.launchpad.webContents.send('launchpad-focus');
    refreshInstalledApps(60 * 1000); // 打开启动台时清单旧了就在后台重读：刚装的软件马上能看到、能搜到
  }
}

// ---------- 调度中心（Mission Control）：所有窗口不重叠地平铺开，点哪个就去哪个（renderer/mission-control.*） ----------
// F3 / Ctrl+Alt+Up / 菜单栏「调度中心」/ 左上角热角都走 toggleMissionControl；mode 'app' 只看前台应用的窗口（App Exposé）
let mcWindowCache = []; // refreshWindowList 最近一次的窗口列表（Dock 用的那份），打开时不用再等一轮枚举
let mcSeq = 0;
let mcBusy = false;
let mcHideTimer = null;
let mcReadyWaiter = null;

function createMissionControlWindow() {
  const { x, y, width, height } = screen.getPrimaryDisplay().bounds;
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    title: '',
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.on('blur', () => {
    if (!win.isDestroyed() && win.isVisible()) win.hide();
  });
  win.on('hide', () => {
    mcLiveHide();
    clearTimeout(mcHideTimer);
    if (windows.dock && !windows.dock.isDestroyed()) windows.dock.webContents.send('dock-pointer-out'); setTimeout(() => syncDockPointer(true), 30);
  });
  win.loadFile(path.join(__dirname, 'renderer', 'mission-control.html'));
  windows.missionControl = win;
}

// 物理像素的屏幕矩形 -> 相对主屏左上角的 DIP（混合 DPI 多屏时用系统换算）
function mcToDip(r) {
  if (!r) return null;
  const b = screen.getPrimaryDisplay().bounds;
  let d = null;
  try {
    if (process.platform === 'win32' && typeof screen.screenToDipRect === 'function') {
      const q = screen.screenToDipRect(null, { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top });
      d = { left: q.x, top: q.y, right: q.x + q.width, bottom: q.y + q.height };
    }
  } catch { d = null; }
  if (!d) {
    const sf = getPrimaryScale();
    d = { left: r.left / sf, top: r.top / sf, right: r.right / sf, bottom: r.bottom / sf };
  }
  return { left: Math.round(d.left - b.x), top: Math.round(d.top - b.y), right: Math.round(d.right - b.x), bottom: Math.round(d.bottom - b.y) };
}

// 调度中心里截不到画面的窗口：用系统实时缩略图盖在卡片上（见 win32-bridge-livethumb.cs）
const mcLiveSnaps = new Map(); // hwnd -> 从实时画面取下来的图（下次打开先用它）
let mcLiveOn = false;
function onLiveThumbEvent(m) {
  if (!m) return;
  if (m.event === 'live-snap' && m.hwnd && m.path) {
    mcLiveSnaps.set(String(m.hwnd), m.path);
    const win = windows.missionControl;
    if (win && !win.isDestroyed() && win.isVisible()) {
      win.webContents.send('mission-control-show', { type: 'update', seq: mcSeq, stamp: Date.now(), thumbs: [{ hwnd: String(m.hwnd), thumbPath: m.path }] });
    }
  }
  if (m.event === 'live-shown') diag.log('mc-live', { n: m.n });
}
function mcLiveShow(items) {
  if (mcWarming) return; // 开机透明预热时不盖实时缩略图（那几个小窗口不透明，会闪一下）
  const win = windows.missionControl;
  if (!win || win.isDestroyed() || !win.isVisible() || !Array.isArray(items) || !items.length) return;
  if (process.platform !== 'win32' || typeof screen.dipToScreenRect !== 'function') return;
  const b = win.getBounds();
  const sf = (screen.getDisplayMatching(b) || screen.getPrimaryDisplay()).scaleFactor || 1;
  const parts = [];
  for (const it of items) {
    if (!it || !/^\d+$/.test(String(it.hwnd)) || !(it.w > 8) || !(it.h > 8)) continue;
    const r = screen.dipToScreenRect(win, { x: b.x + it.x, y: b.y + it.y, width: it.w, height: it.h });
    parts.push([String(it.hwnd), Math.round(r.x), Math.round(r.y), Math.round(r.x + r.width), Math.round(r.y + r.height), Math.round(8 * sf)].join(','));
  }
  if (!parts.length) return;
  if (win32.liveThumbSend('show ' + parts.join(';'))) {
    mcLiveOn = true;
    // 淡入完以后取一张下来，换到卡片底下（实时画面收起时卡片上就是这张图）
    setTimeout(() => { if (mcLiveOn) win32.liveThumbSend('snap'); }, 300);
  }
}
function mcLiveHide() {
  if (!mcLiveOn) return;
  mcLiveOn = false;
  win32.liveThumbSend('hide');
}

// 开机 12 秒后把调度中心「透明地」打开关上一次：字体、截图解码、样式、GPU 图层都预热好，
// 第一次真打开时动画开头不再卡 80～90 毫秒（实测冷启动第一次会卡，之后都不卡）
let mcWarming = false;
let mcWarmSelf = false; // 预热自己调的那一次
let mcWarmPending = null; // 预热期间用户按了打开：预热收完马上真打开（以前这一下被当成「关」吞掉）
async function warmMissionControl() {
  if (process.platform !== 'win32' || isQuitting) return;
  if (!windows.missionControl || windows.missionControl.isDestroyed()) createMissionControlWindow();
  const win = windows.missionControl;
  if (win.isVisible() || mcBusy) return; // 用户已经在用了：不用预热
  mcWarming = true;
  try {
    try { win.setOpacity(0); win.setIgnoreMouseEvents(true); } catch { }
    mcWarmSelf = true;
    try { await toggleMissionControl('all'); } finally { mcWarmSelf = false; }
    await new Promise((r) => setTimeout(r, 800));
    if (!win.isDestroyed() && win.isVisible() && win.getOpacity() < 0.01) {
      win.webContents.send('mission-control-show', { type: 'close' });
      await new Promise((r) => setTimeout(r, 450));
      if (!win.isDestroyed() && win.getOpacity() < 0.01) hideMissionControl();
    }
  } catch { } finally {
    mcWarming = false;
    try { if (!win.isDestroyed() && !win.isVisible()) { win.setOpacity(1); win.setIgnoreMouseEvents(false); } } catch { }
    diag.log('mc-warm', {});
    if (mcWarmPending) { const m = mcWarmPending; mcWarmPending = null; setTimeout(() => toggleMissionControl(m), 0); }
  }
}

// 启动台也一样：开机后透明地显示一下再收起（窗口第一次合成在这时做掉），第一次打开不再卡一帧
let lpWarming = false;
let lpWarmPending = false;
async function warmLaunchpad() {
  const win = windows.launchpad;
  if (process.platform !== 'win32' || isQuitting || !win || win.isDestroyed() || win.isVisible()) return;
  lpWarming = true;
  try {
    win.setOpacity(0);
    win.setIgnoreMouseEvents(true);
    const b = screen.getPrimaryDisplay().bounds;
    win.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
    win.showInactive();
    // 整套打开、关闭的动画透明地走一遍（图标、模糊背景第一次在 GPU 上画的活在这时做掉）
    win.webContents.send('launchpad-focus');
    await new Promise((r) => setTimeout(r, 800));
    if (!win.isDestroyed() && win.getOpacity() < 0.01) win.webContents.send('launchpad-close');
    await new Promise((r) => setTimeout(r, 700));
  } catch { } finally {
    try { if (!win.isDestroyed() && win.getOpacity() < 0.01) win.hide(); } catch { }
    try { if (!win.isDestroyed()) { win.setOpacity(1); win.setIgnoreMouseEvents(false); } } catch { }
    lpWarming = false;
    if (lpWarmPending) { lpWarmPending = false; setTimeout(toggleLaunchpad, 0); }
  }
}

function hideMissionControl() {
  mcLiveHide();
  const win = windows.missionControl;
  if (win && !win.isDestroyed() && win.isVisible()) win.hide();
}

async function toggleMissionControl(mode) {
  if (mcWarming && !mcWarmSelf) { mcWarmPending = mode || 'all'; return; }
  const appMode = mode === 'app' || Boolean(mode && typeof mode === 'object' && mode.mode === 'app');
  if (!windows.missionControl || windows.missionControl.isDestroyed()) createMissionControlWindow();
  const win = windows.missionControl;
  if (win.isVisible()) {
    // 再按一次：界面先把窗口飞回原位再关；界面没响应也保证关掉
    win.webContents.send('mission-control-show', { type: 'close' });
    clearTimeout(mcHideTimer);
    mcHideTimer = setTimeout(() => hideMissionControl(), 900);
    return;
  }
  if (mcBusy) return;
  mcBusy = true;
  try {
    if (windows.dock && !windows.dock.isDestroyed()) windows.dock.webContents.send('dock-pointer-out'); setTimeout(() => syncDockPointer(true), 30);
    let list = mcWindowCache.length ? mcWindowCache : await win32.listWindows();
    // 和 macOS 一样：最小化的窗口在 Dock 里，不在调度中心
    list = (Array.isArray(list) ? list : []).filter((w) => w && w.hwnd && !w.isMinimized);
    if (appMode) {
      const fgHwnd = String((lastSysInfoCache && lastSysInfoCache.foregroundHwnd) || '');
      const fg = list.find((w) => String(w.hwnd) === fgHwnd) || list.find((w) => w.isForeground) || list[0];
      const appKey = (w) => String(w.exePath || w.processName || '').toLowerCase();
      if (fg) list = list.filter((w) => appKey(w) === appKey(fg));
    }
    list = list.slice(0, 40);
    const hwnds = list.map((w) => String(w.hwnd));
    const seq = ++mcSeq;
    // 截新图和取位置同时开始；位置几十毫秒就回来，先用已有的缩略图把界面摆出来，新截图到了再换上
    const capP = win32.captureMany(hwnds, 1280).catch(() => []);
    const rects = await win32.windowRects(hwnds).catch(() => []);
    const rectMap = new Map();
    (Array.isArray(rects) ? rects : []).forEach((r) => { if (r && r.ok && r.rect) rectMap.set(String(r.hwnd), r.rect); });
    let freshCaps = null;
    if (!rectMap.size && hwnds.length) {
      // 老版本 bridge 没有 window-rects：等截图结果里的位置
      freshCaps = await capP;
      (freshCaps || []).forEach((r) => { if (r && r.ok && r.rect) rectMap.set(String(r.hwnd), r.rect); });
    }
    const stamp = Date.now();
    const items = [];
    list.forEach((w, i) => {
      const key = String(w.hwnd);
      const rect = mcToDip(rectMap.get(key));
      if (!rect || rect.right - rect.left < 40 || rect.bottom - rect.top < 30) return;
      const meta = liveWindowMeta.get(key);
      const fresh = freshCaps && freshCaps.find((c) => c && c.ok && String(c.hwnd) === key);
      items.push({
        hwnd: key,
        title: w.title || '',
        appName: w.appName || w.processName || '',
        iconPath: w.iconPath || '',
        thumbPath: (fresh && fresh.path) || (meta && meta.path) || mcLiveSnaps.get(key) || w.thumbPath || '',
        rect,
        z: i,
        isForeground: Boolean(w.isForeground),
      });
    });
    const b = screen.getPrimaryDisplay().bounds;
    win.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
    const wallKey = (wallpaperState && wallpaperState.key) || '';
    const ready = new Promise((resolve) => {
      mcReadyWaiter = resolve;
      setTimeout(resolve, 150);
    });
    win.webContents.send('mission-control-show', {
      type: 'open',
      seq,
      mode: appMode ? 'app' : 'all',
      stamp,
      windows: items,
      display: { width: b.width, height: b.height },
      wallpaperPath: wallKey ? wallKey.slice(0, wallKey.lastIndexOf('|') > 0 ? wallKey.lastIndexOf('|') : wallKey.length) : '',
    });
    await ready; // 界面把窗口摆在原位以后再显示，避免先闪一下上一次的画面
    mcReadyWaiter = null;
    if (seq !== mcSeq || win.isDestroyed()) return;
    // 截图遮罩那段逻辑会把所有窗口设成穿透鼠标再恢复成穿透，这里要能点
    if (mcWarming) {
      // 开机预热：完全透明、点得穿、不抢焦点地走一遍（见 warmMissionControl）
      try { win.setIgnoreMouseEvents(true); win.setOpacity(0); } catch { }
      win.showInactive();
    } else {
      try { win.setIgnoreMouseEvents(false); win.setOpacity(1); } catch { }
      win.show();
      win.focus();
    }
    if (!freshCaps) {
      capP.then((res) => {
        if (seq !== mcSeq || win.isDestroyed() || !win.isVisible()) return;
        const thumbs = (res || []).filter((r) => r && r.ok && r.path).map((r) => ({ hwnd: String(r.hwnd), thumbPath: r.path, rect: mcToDip(r.rect) }));
        // 没截到的（软件不让截、被挡着）：界面给这些卡片盖系统实时缩略图
        const okSet = new Set(thumbs.map((t) => t.hwnd));
        const failed = hwnds.filter((h) => !okSet.has(h));
        if (thumbs.length || failed.length) win.webContents.send('mission-control-show', { type: 'update', seq, stamp: Date.now(), thumbs, failed });
      });
    }
  } catch {
    // ignore
  } finally {
    mcBusy = false;
  }
}

// ───────────── 台前调度（和 macOS 一样） ─────────────
// 正在用的应用在中间；切到别的应用时，其他应用的窗口缩进左边那一列（按应用叠成一摞，压着应用图标），收起来不进 Dock 右边；
// 点左边的卡片，那个应用的窗口从卡片飞回原位，刚才那个缩回左边。前台窗口压到左边那列时那列让开，鼠标碰到屏幕左边再滑出来。
// 关掉台前调度 / 退出 MacGlass 时，收进去的窗口全部还原
const stage = { on: false, fgKey: '', apps: [], busy: Promise.resolve(), covered: false, peekUntil: 0 };
const STAGE_MAX = 6;
// 远程排查：global.__mgStage()
global.__mgStage = () => ({ on: stage.on, fgKey: stage.fgKey, apps: stage.apps.map((a) => a.key), covered: stage.covered, fg: lastSysInfoCache && { hwnd: lastSysInfoCache.foregroundHwnd, own: lastSysInfoCache.ownForeground, p: lastSysInfoCache.foregroundProcess, rect: lastSysInfoCache.fgRectDip }, inList: Boolean(lastSysInfoCache && (mcWindowCache || []).some((w) => String(w.hwnd) === String(lastSysInfoCache.foregroundHwnd))) });
function stageKeyOf(w) { return String((w && (w.processName || w.exePath || w.hwnd)) || '').toLowerCase(); }
function stageable(w) {
  if (!w || w.isMinimized || !w.hwnd) return false;
  if (/^(explorer)$/i.test(String(w.processName || '')) && !String(w.title || '').trim()) return false;
  return true;
}
// 左边第 i 张卡片的位置（DIP，和 stage-manager.html 的排法一致：卡片 164×106、间隔 26、上下居中）
function stageSlot(i, n) {
  const sm = windows.stageManager;
  if (!sm || sm.isDestroyed()) return null;
  const b = sm.getBounds();
  const H = 106, GAP = 26, inner = b.height - 28;
  const top = b.y + 14 + Math.max(0, (inner - (n * H + (n - 1) * GAP)) / 2) + i * (H + GAP);
  return { x: b.x + 14 + 82, y: Math.round(top), w: 164, h: H };
}
async function stageSnap(w) {
  const m = liveWindowMeta.get(String(w.hwnd));
  if (m && m.path && m.rect && Date.now() - (m.t || 0) < 2500) return { path: m.path, rect: m.rect };
  const cap = await win32.captureWindow(w.hwnd).catch(() => null);
  if (cap && cap.path && cap.rect && genie) return { path: cap.path, rect: genie.toDip(cap.rect) };
  return m && m.path && m.rect ? { path: m.path, rect: m.rect } : null;
}
function pushStage() {
  const sm = windows.stageManager;
  if (!sm || sm.isDestroyed()) return;
  sm.webContents.send('stage-update', {
    covered: Boolean(stage.hidden),
    apps: stage.apps.slice(0, STAGE_MAX).map((a) => ({ key: a.key, name: a.name, iconPath: a.iconPath, thumb: a.snap && a.snap.path, v: a.v, count: a.hwnds.length })),
  });
}
function stageOnForeground(si, justEnabled) {
  if (!stage.on) return;
  let fg = si && !si.ownForeground && si.foregroundHwnd ? (mcWindowCache || []).find((w) => w && String(w.hwnd) === String(si.foregroundHwnd)) : null;
  // 刚打开台前调度时前台是桌面 / MacGlass 自己：和 macOS 一样，最上面那个应用留在中间，其余的收到左边
  if (!fg && justEnabled) fg = (mcWindowCache || []).find(stageable);
  if (!fg) return; // 对话框、菜单、桌面这类：不算换应用
  const k = stageKeyOf(fg);
  if (k === stage.fgKey) return;
  stage.fgKey = k;
  stage.busy = stage.busy.then(() => stageSweep(k)).catch(() => { });
}
async function stageSweep(k) {
  stage.apps = stage.apps.filter((a) => a.key !== k); // 这个应用上台了
  const groups = new Map();
  for (const w of mcWindowCache || []) {
    if (!stageable(w) || stageKeyOf(w) === k) continue;
    const g = groups.get(stageKeyOf(w)) || [];
    g.push(w);
    groups.set(stageKeyOf(w), g);
  }
  for (const [key, wins] of groups) {
    if (stage.fgKey !== k) return; // 又换了应用：交给下一轮
    const first = wins[0];
    const snap = await stageSnap(first);
    stage.apps = stage.apps.filter((a) => a.key !== key);
    stage.apps.unshift({ key, name: first.appName || first.processName || '', iconPath: first.iconPath || '', hwnds: wins.map((w) => String(w.hwnd)), snap, v: Date.now() });
    stage.apps = stage.apps.slice(0, 12);
    for (const w of wins) markClosedToBackground(w.hwnd);
    pushStage();
    const target = stageSlot(0, Math.min(stage.apps.length, STAGE_MAX));
    try { await genie.stageMove(first.hwnd, snap, target, 'in'); } catch { }
    for (const w of wins.slice(1)) { try { await win32.minimizeWindow(w.hwnd); } catch { } }
  }
  pushStage();
  refreshWindowList();
}
async function stageActivate(key) {
  const a = stage.apps.find((x) => x.key === key);
  if (!a) return;
  const n = Math.min(stage.apps.length, STAGE_MAX);
  const target = stageSlot(Math.max(0, stage.apps.indexOf(a)), n);
  const alive = new Set((mcWindowCache || []).map((w) => String(w.hwnd)));
  const hwnds = a.hwnds.filter((h) => alive.has(h));
  if (!hwnds.length) { stage.apps = stage.apps.filter((x) => x !== a); pushStage(); return; }
  for (const h of hwnds.slice(1).reverse()) { try { await win32.focusWindow(h); } catch { } }
  try { await genie.stageMove(hwnds[0], a.snap, target, 'out'); } catch { }
  stage.apps = stage.apps.filter((x) => x !== a);
  pushStage();
}
async function stageRestoreAll() {
  const apps = stage.apps.splice(0);
  stage.fgKey = '';
  pushStage();
  const alive = new Set((mcWindowCache || []).map((w) => String(w.hwnd)));
  for (const a of apps.reverse()) for (const h of a.hwnds) if (alive.has(h)) { try { await win32.focusWindow(h); } catch { } }
  const fg = lastExternalFg && lastExternalFg.f && lastExternalFg.f.foregroundHwnd;
  if (fg) { try { await win32.focusWindow(fg); } catch { } }
  refreshWindowList();
}
// 前台窗口压到左边那列：那列让开（滑到屏幕外）；鼠标碰到屏幕左边缘时滑出来 2 秒
function stageCoverCheck(si) {
  if (!stage.on) return;
  const sm = windows.stageManager;
  if (!sm || sm.isDestroyed()) return;
  const b = sm.getBounds();
  const r = si && si.fgRectDip;
  const covered = Boolean(r && !si.ownForeground && r.left < b.x + b.width - 24 && r.right > b.x && r.bottom > b.y && r.top < b.y + b.height);
  const cp = screen.getCursorScreenPoint();
  const d = screen.getPrimaryDisplay().bounds;
  const peek = cp.x <= d.x + 3 && cp.y > b.y && cp.y < b.y + b.height;
  if (peek) stage.peekUntil = Date.now() + 2000;
  stage.covered = covered;
  const hide = covered && Date.now() > stage.peekUntil; // 页面实际该不该让开（滑出的 2 秒过了就再让开）
  if (hide !== stage.hidden) { stage.hidden = hide; pushStage(); }
}

function syncOptionalOverlays() {
  if (!store) return;
  const s = store.getState().settings || {};
  if (Boolean(s.stageManagerEnabled) !== stage.on) {
    stage.on = Boolean(s.stageManagerEnabled);
    if (stage.on) { stage.fgKey = ''; stageOnForeground(lastSysInfoCache, true); } else stageRestoreAll();
  }
  if (windows.stageManager && !windows.stageManager.isDestroyed()) {
    if (s.stageManagerEnabled) windows.stageManager.showInactive();
    else windows.stageManager.hide();
  }
  if (windows.widgets && !windows.widgets.isDestroyed()) {
    if (s.widgetsEnabled) windows.widgets.showInactive();
    else { if (widgetsEditing) setWidgetsEditing(false); windows.widgets.hide(); }
  }
  if (windows.trafficLights && !windows.trafficLights.isDestroyed() && !s.trafficLightsEnabled) {
    windows.trafficLights.hide();
  }
}

// 再点一次菜单栏图标要关上（和 macOS 一样）：点图标那一下控制中心先失去焦点自己收起，接着这次点击又会把它打开——刚收起的就不再打开
let ccBlurHiddenAt = 0;
function toggleControlCenter(anchorX, fromTop) {
  if (!windows.controlCenter || windows.controlCenter.isDestroyed()) return;
  if (windows.controlCenter.isVisible()) {
    windows.controlCenter.hide();
  } else if (Date.now() - ccBlurHiddenAt < 350) {
    ccBlurHiddenAt = 0;
  } else {
    // 从哪块屏的菜单栏点的，就在哪块屏上打开
    const display = fromTop && fromTop !== windows.top ? displayOfWin(fromTop) : screen.getPrimaryDisplay();
    const { x, y, width } = display.bounds;
    const ccWidth = 368;
    const ccHeight = 560;
    let targetX = x + width - ccWidth - 12;
    if (typeof anchorX === 'number' && anchorX > 0) {
      targetX = Math.max(x + 12, Math.min(x + width - ccWidth - 12, Math.round(x + anchorX - ccWidth / 2)));
    }
    windows.controlCenter.setBounds({ x: targetX, y: y + MENUBAR_H + 4, width: ccWidth, height: ccHeight });
    // 弹出前先截下背后那一块（自己还没出来，截到的就是后面的桌面和窗口），页面里模糊后当背景——和 macOS 一样的毛玻璃。
    // 截图最多等 0.12 秒：截不到也照常弹出，用不透明的底
    const cc = windows.controlCenter;
    const pr = screen.dipToScreenRect(null, cc.getBounds());
    const shot = path.join(app.getPath('temp'), 'mac-glass-thumbs', 'cc-backdrop.jpg');
    const show = (p) => {
      if (cc.isDestroyed()) return;
      cc.webContents.send('cc-backdrop', p ? { path: p, v: Date.now() } : null);
      cc.show();
      cc.focus();
    };
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; show(''); } }, 120);
    win32.screenRect(pr, 3, shot).then((p) => { if (!done) { done = true; clearTimeout(timer); show(p); } else if (p && !cc.isDestroyed()) cc.webContents.send('cc-backdrop', { path: p, v: Date.now() }); });
  }
}

function syncQuickLookDaemon() {
  const enabled = store && store.getState().settings.quickLookEnabled !== false;
  if (enabled) {
    win32.startQuickLookDaemon(
      (filePath, origin) => showQuickLook(filePath, true, origin),
      (hwnd) => {
        if (genie) {
          const info = Array.isArray(mcWindowCache) ? mcWindowCache.find((w) => w && String(w.hwnd) === String(hwnd)) : null;
          const meta = liveWindowMeta.get(String(hwnd));
          // 点的是窗口右上角的 ✕（抖音这类软件的「关闭」其实是最小化、自己留在后台）：按关闭处理——
          // 不播神奇效果、不放进程序坞右边的最小化区，应用照常在后台运行（Dock 小圆点、托盘图标都在，点一下就回来）
          // Dock「隐藏」收起来的：不播动画
          if (closedToBg.has(String(hwnd))) { refreshWindowList(); return; }
          const close = minimizedByCloseButton(hwnd, meta);
          diag.log('min-native', { snap: Boolean(meta && meta.path), age: meta ? Date.now() - (meta.t || 0) : -1, p: info && info.processName, close });
          if (close) {
            markClosedToBackground(hwnd);
            refreshWindowList();
            return;
          }
          genie.onNativeMinimize(hwnd, meta, info);
        }
      },
      (hwnd, overlay) => { noteForegroundForDesktop(hwnd); setScreenshotOverlay(overlay); }
    );
  } else {
    win32.stopQuickLookDaemon();
  }
}

// ───────────── 桌面交互（和 macOS 一样） ─────────────
// · 单击墙纸显示桌面：桌面上有窗口开着时，单击墙纸空白处 → 窗口全部让开（显示桌面）；再单击一次 → 回来
// · 右键桌面空白处 → 访达桌面那样的菜单（新建文件夹 / 更改墙纸 / 整理 / 整理方式 / 显示设置 / 更多选项）
//   按住 Shift 右键、或点在图标上，还是 Windows 原来的菜单
let desktopRevealed = false;
let desktopMenuAt = null; // 物理像素，「更多选项…」在这里重新右键一次
let desktopMenuDip = null;
let desktopMenuOwner = null; // 小组件借用这个菜单窗口时，选中结果发回给它（小组件窗口在最底层，菜单会被别的窗口挡住）

// 显卡不可用（虚拟机、远程桌面、显卡驱动坏了，Chromium 退回软件渲染）：神奇效果 / 缩放效果是 WebGL 画的，
// 软件渲染下要么画不出来、要么一卡一卡，还会拖慢最小化（等 350ms 超时才真的最小化）。这时改用 Windows 自己的最小化动画
global.__mgNoGpu = false;
function checkGpu() {
  let st = {};
  try { st = app.getGPUFeatureStatus() || {}; } catch { }
  const ok = (k) => /^enabled/.test(String(st[k] || ''));
  const noGpu = !(ok('gpu_compositing') && ok('webgl'));
  if (noGpu === global.__mgNoGpu) return;
  global.__mgNoGpu = noGpu;
  diag.log('gpu-status', { noGpu, compositing: st.gpu_compositing, webgl: st.webgl });
  try { syncDesktopMouse(); } catch { }
  try { if (genie && genie.syncSystemAnimation) genie.syncSystemAnimation(); } catch { }
}

function syncDesktopMouse() {
  const s0 = store && store.getState().settings;
  const s = s0 && global.__mgNoGpu ? { ...s0, minimizeEffect: 'none' } : s0;
  // 标题栏「—」的神奇效果也靠这个钩子接管点击
  // 同一个进程还管「普通窗口不能拖进 / 跑到菜单栏下面」。最大化、全屏的窗口不管（菜单栏照样自动收起）
  const barDip = MENUBAR_H;
  const want = s && (s.desktopMacMenu !== false || s.clickWallpaperReveal !== false || s.minimizeEffect !== 'none' || barDip > 0);
  const key = want ? `${s.minimizeEffect !== 'none' ? 'min' : 'nomin'}|${barDip}` : '';
  if (key === syncDesktopMouse.key && win32.isDesktopMouseRunning && win32.isDesktopMouseRunning()) return;
  syncDesktopMouse.key = key;
  if (want) win32.startDesktopMouse(onDesktopMouseEvent, { barDip, noMin: s.minimizeEffect === 'none' });
  else win32.stopDesktopMouse();
}

// ---------- 妙控鼠标 / 触控板左右轻扫：在铺满屏幕的窗口之间整屏滑动切换（和 macOS 在全屏应用之间切换一样） ----------
// 顺序按窗口第一次铺满屏幕的先后排（和 macOS 新的全屏空间加在最右边一样）；到头了往那边拽一下再弹回来
const spaceOrder = new Map();
let spaceSeq = 0;
let spaceBusy = false;
let spaceShownResolve = null;
let spaceDoneResolve = null;
function spaceParkRect(w) {
  const d = screen.getPrimaryDisplay();
  const b = w.getBounds();
  return { x: d.bounds.x, y: d.bounds.y + d.bounds.height + 6000, width: b.width, height: b.height };
}
function createSpaceSlideWindow() {
  const d = screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    x: d.bounds.x, y: d.bounds.y + d.bounds.height + 6000, width: d.bounds.width, height: d.bounds.height,
    frame: false, titleBarStyle: 'hidden', transparent: false, backgroundColor: '#000000', roundedCorners: false, thickFrame: false,
    resizable: false, movable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, show: false, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver', 5);
  win.setIgnoreMouseEvents(true);
  win.loadFile(path.join(__dirname, 'renderer', 'space-slide.html'));
  // 一直「显示」着停在屏幕外：用的时候只挪位置，不用现开窗口
  win.webContents.once('did-finish-load', () => { try { win.showInactive(); } catch { } });
  windows.spaceSlide = win;
  return win;
}
ipcMain.on('space-slide-shown', () => { if (spaceShownResolve) spaceShownResolve(); });
ipcMain.on('space-slide-done', () => { if (spaceDoneResolve) spaceDoneResolve(); });

// 远程排查：global.__mgSpace(dx) 模拟一次轻扫（光标所在的屏）
global.__mgSpace = (dx) => { const p = screen.getCursorScreenPoint(); const q = screen.dipToScreenPoint(p); return spaceSwipe({ dx, x: q.x, y: q.y, ms: 0 }); };
async function spaceSwipe(msg) {
  const s = store.getState().settings || {};
  if (s.swipeSpaces === false || spaceBusy || overlayActive || isQuitting) return;
  const win = windows.spaceSlide;
  if (!win || win.isDestroyed() || win.webContents.isLoading()) return;
  spaceBusy = true;
  try {
    const dipPt = screen.screenToDipPoint({ x: Number(msg.x) || 0, y: Number(msg.y) || 0 });
    const disp = screen.getDisplayNearestPoint(dipPt);
    const pb = screen.dipToScreenRect(null, disp.bounds);
    const all = (mcWindowCache || []).filter((w) => w && w.hwnd && !w.isMinimized);
    const rects = all.length ? await win32.windowRects(all.map((w) => w.hwnd)).catch(() => []) : [];
    const rectMap = new Map();
    (Array.isArray(rects) ? rects : []).forEach((r) => { if (r && r.ok && r.rect) rectMap.set(String(r.hwnd), r.rect); });
    // 这块屏上铺满的窗口：最大化的，或者整块屏那么大（真全屏）
    const full = all.filter((w) => {
      const r = rectMap.get(String(w.hwnd));
      if (!r) return false;
      const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
      if (cx < pb.x || cx >= pb.x + pb.width || cy < pb.y || cy >= pb.y + pb.height) return false;
      return w.isMaximized || (r.right - r.left >= pb.width - 4 && r.bottom - r.top >= pb.height - 4);
    });
    for (const w of full) if (!spaceOrder.has(String(w.hwnd))) spaceOrder.set(String(w.hwnd), ++spaceSeq);
    full.sort((a, b) => spaceOrder.get(String(a.hwnd)) - spaceOrder.get(String(b.hwnd)));
    const fg = String((lastSysInfoCache && lastSysInfoCache.foregroundHwnd) || '');
    const dir = Number(msg.dx) > 0 ? 1 : -1;
    const idx = full.findIndex((w) => String(w.hwnd) === fg);
    diag.log('space-swipe', { dx: msg.dx, ms: msg.ms, n: full.length, idx, dir });
    if (idx < 0) {
      // 现在不在铺满的窗口上（普通桌面）：往右轻扫进第一个铺满的窗口，不播过场
      if (dir > 0 && full[0]) await win32.focusWindow(full[0].hwnd);
      return;
    }
    const target = full[idx + dir] || null;
    const ids = [fg, target && target.hwnd].filter(Boolean);
    const caps = await win32.captureMany(ids, Math.round(pb.width)).catch(() => []);
    const urlOf = (h) => {
      const c = (Array.isArray(caps) ? caps : []).find((x) => x && x.ok && String(x.hwnd) === String(h));
      return c && c.path ? `${require('url').pathToFileURL(c.path).href}?t=${Date.now()}` : '';
    };
    const fromUrl = urlOf(fg);
    if (!fromUrl) { if (target) await win32.focusWindow(target.hwnd); return; }
    const shown = new Promise((r) => { spaceShownResolve = r; setTimeout(r, 500); });
    const done = new Promise((r) => { spaceDoneResolve = r; setTimeout(r, 1300); });
    win.webContents.send('space-slide', { from: fromUrl, to: target ? urlOf(target.hwnd) : '', dir });
    await shown;
    spaceShownResolve = null;
    // 第一帧画好了再挪上来盖住屏幕，然后在下面把目标窗口切到前台
    win.setBounds({ x: disp.bounds.x, y: disp.bounds.y, width: disp.bounds.width, height: disp.bounds.height });
    win.moveTop();
    if (target) win32.focusWindow(target.hwnd).catch(() => { });
    await done;
    spaceDoneResolve = null;
  } catch (e) {
    diag.log('space-swipe-error', String(e && e.message));
  } finally {
    try { if (win && !win.isDestroyed()) win.setBounds(spaceParkRect(win)); } catch { }
    spaceBusy = false;
  }
}

// 程序坞的菜单 / 堆栈 / 窗口列表开着（程序坞窗口只有底下一条，点上面它收不到）
let dockPopupOpenNow = false;
function onDesktopMouseEvent(msg) {
  const s = store && store.getState().settings;
  if (msg && msg.event === 'any-down' && dockPopupOpenNow && windows.dock && !windows.dock.isDestroyed()) {
    const p = physicalToTopClient(msg.x, msg.y, windows.dock);
    if (p) {
      const b = windows.dock.getBounds();
      windows.dock.webContents.send('outside-down', { x: p.x, y: p.y, inside: p.x >= 0 && p.y >= 0 && p.x < b.width && p.y < b.height, b: msg.b });
    }
  }
  if (msg && msg.event === 'any-down') {
    // 菜单栏的菜单开着时点了任意地方：告诉每条菜单栏（点在它自己窗口外面就收起菜单）
    for (const w of allTops()) {
      if (!w || w.isDestroyed()) continue;
      const p = physicalToTopClient(msg.x, msg.y, w);
      if (!p) continue;
      const b = w.getBounds();
      const inside = p.x >= 0 && p.y >= 0 && p.x < b.width && p.y < b.height;
      w.webContents.send('outside-down', { x: p.x, y: p.y, inside, b: msg.b });
    }
    return;
  }
  if (msg && msg.event === 'hswipe') { spaceSwipe(msg); return; }
  if (msg && msg.event === 'min-click') {
    // 窗口标题栏上的「—」：钩子已经把这次点击接过来了，这里一定要把窗口最小化（有神奇效果就带效果）
    const hwnd = String(msg.hwnd || '');
    if (!hwnd) return;
    diag.log('min-click', { hwnd, fx: s && s.minimizeEffect });
    // 钩子在按下「—」那一刻就截好了图（msg.path / msg.rect）：直接用，松手动画马上开始。
    // 没截到再看轮询里 1 秒内的前台快照
    let fresh = null;
    if (msg.path && msg.rect && genie) fresh = { path: msg.path, rect: genie.toDip(msg.rect) };
    if (!fresh) {
      const meta = liveWindowMeta.get(hwnd);
      fresh = meta && meta.path && meta.rect && Date.now() - (meta.t || 0) < 1000 ? meta : null;
    }
    const info = Array.isArray(mcWindowCache) ? mcWindowCache.find((w) => w && String(w.hwnd) === hwnd) : null;
    const run = genie ? genie.minimize(hwnd, fresh, info) : win32.minimizeWindow(hwnd);
    Promise.resolve(run).catch(() => win32.minimizeWindow(hwnd).catch(() => { }));
    return;
  }
  if (msg && msg.event === 'desktop-drop') {
    // 桌面上拖完图标：压到菜单栏下面的马上挪开（以前要等定时检查，最多 4 秒）
    setTimeout(() => tidyDesktopIcons(false), 250);
    return;
  }
  if (msg && msg.event === 'window-hide') {
    // 最小化后又缩回托盘的窗口：Dock 上的最小化格子马上撤掉
    const h = String(msg.hwnd || '');
    if (h && Array.isArray(mcWindowCache) && mcWindowCache.some((w) => w && String(w.hwnd) === h)) refreshWindowList();
    return;
  }
  if (msg && msg.event === 'fg-snap') {
    // 点在窗口右上角按钮那块时钩子补截的一张（自己画按钮的软件点「—」也有最新的图）
    if (genie && msg.hwnd && msg.path && msg.rect) {
      liveWindowMeta.set(String(msg.hwnd), { path: msg.path, rect: genie.toDip(msg.rect), t: Date.now() });
    }
    return;
  }
  if (!s || overlayActive) return;
  if (msg.event === 'desktop-click') {
    if (s.clickWallpaperReveal === false) return;
    if (desktopMenuOpen) return;
    const anyOpen = Array.isArray(mcWindowCache) && mcWindowCache.some((w) => w && !w.isMinimized);
    if (desktopRevealed || anyOpen) {
      desktopRevealed = !desktopRevealed;
      const on = desktopRevealed;
      win32.revealDesktop(on ? 'on' : 'off').then((r) => {
        diag.log('desktop-click', { mode: on ? 'reveal' : 'restore', moved: r && r.moved, frames: r && r.frames, maxGapMs: r && r.maxGapMs, hung: r && r.hung });
        // 一个窗口都没推开（全是最小化的）：状态不算
        if (on && r && r.moved === 0) desktopRevealed = false;
      }).catch(() => { });
    }
  } else if (msg.event === 'desktop-menu') {
    if (s.desktopMacMenu === false) {
      // 设置里关了：把这次右键原样还给资源管理器
      win32.desktopNativeMenu(msg.x, msg.y);
      return;
    }
    openDesktopMenu(msg.x, msg.y);
  }
}

// 前台换成了真正的应用窗口：之前「显示桌面」的状态就不算了
// macOS：点了边上露出的那条窗口、或打开了别的应用，推开的窗口都滑回来
function noteForegroundForDesktop(hwnd) {
  if (!desktopRevealed || !hwnd) return;
  if (Array.isArray(mcWindowCache) && mcWindowCache.some((w) => w && String(w.hwnd) === String(hwnd))) {
    desktopRevealed = false;
    win32.revealDesktop('off').then((r) => diag.log('desktop-click', { mode: 'restore-fg', moved: r && r.moved })).catch(() => { });
  }
}

// 右键菜单要「一按就出来」（1.0.5）：窗口启动时就建好、一直显示着停在屏幕外很远处，打开菜单只是挪个位置。
// 以前每次从隐藏状态 show 一个透明窗口，Windows 上第一帧要等几百毫秒；第一次右键还要先加载页面
let desktopMenuOpen = false;
function parkDesktopMenu(win) {
  if (!win || win.isDestroyed()) return;
  const b = screen.getPrimaryDisplay().bounds;
  win.setBounds({ x: b.x + Math.round(b.width / 2), y: b.y + b.height + 6000, width: 300, height: 300 });
  if (!win.isVisible()) win.showInactive();
}
function createDesktopMenuWindow() {
  const win = new BrowserWindow({
    type: 'toolbar', // 一直显示着也不出现在 Alt+Tab 里
    width: 300,
    height: 300,
    frame: false,
    transparent: true,
    roundedCorners: false,
    thickFrame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(true, 'pop-up-menu');
  win.loadFile(path.join(__dirname, 'renderer', 'context-menu.html'));
  win.on('blur', () => { if (desktopMenuOpen) win.webContents.send('desktop-menu-close'); });
  win.webContents.once('did-finish-load', () => { if (!desktopMenuOpen) parkDesktopMenu(win); });
  windows.desktopMenu = win;
  return win;
}

function desktopMenuItems() {
  const s = store.getState().settings;
  // 照 macOS 访达的桌面右键菜单：新建文件夹 / 更改墙纸 / 编辑小组件 / 排序方式 / 整理 / 整理方式；Windows 自己的菜单收在最后的「更多选项」里
  const keep = s.deskSortBy || '';
  const sorted = ['name', 'kind', 'modified', 'created', 'size'].includes(keep); // 一直按名称…排着：「整理」「整理方式」和 macOS 一样变灰
  const items = [{ id: 'new-folder', label: '新建文件夹' }];
  if (deskClipHasFiles) items.push({ id: 'paste', label: '粘贴项目' });
  items.push(
    { sep: true },
    { id: 'wallpaper', label: '更改墙纸…' },
    { id: 'widgets', label: '编辑小组件…' },
    { sep: true },
    {
      label: '排序方式',
      submenu: [
        { id: 'keep:', label: '无', checked: keep === '' },
        { id: 'keep:grid', label: '对齐网格', checked: keep === 'grid' },
        { sep: true },
        { id: 'keep:name', label: '名称', checked: keep === 'name' },
        { id: 'keep:kind', label: '种类', checked: keep === 'kind' },
        { id: 'keep:modified', label: '修改日期', checked: keep === 'modified' },
        { id: 'keep:created', label: '创建日期', checked: keep === 'created' },
        { id: 'keep:size', label: '大小', checked: keep === 'size' },
      ],
    },
    { id: 'tidy', label: '整理', disabled: sorted },
    {
      label: '整理方式',
      disabled: sorted,
      submenu: [
        { id: 'sort:name', label: '名称' },
        { id: 'sort:kind', label: '种类' },
        { id: 'sort:modified', label: '修改日期' },
        { id: 'sort:created', label: '创建日期' },
        { id: 'sort:size', label: '大小' },
      ],
    },
    { sep: true },
    // macOS 没有「刷新」，但 Windows 用户习惯右键刷新（文件改了图标没变、网盘同步完）：放在「更多选项」上面
    { id: 'refresh', label: '刷新' },
    { id: 'native', label: '更多选项…' },
  );
  return items;
}

function openDesktopMenu(px, py) {
  let win = windows.desktopMenu;
  if (!win || win.isDestroyed()) win = createDesktopMenuWindow();
  desktopMenuOwner = null;
  desktopMenuAt = { x: px, y: py };
  deskPin = { x: px, y: py, at: Date.now() };
  // 剪贴板里有没有文件：资源管理器复制文件时会放 FileNameW / Shell IDList Array 这些格式
  const filesReady = clip.types().then((f) => { deskClipHasFiles = clip.hasFilesTypes(f); }, () => { deskClipHasFiles = false; });
  desktopMenuDip = process.platform === 'win32' ? screen.screenToDipPoint({ x: px, y: py }) : { x: px, y: py };
  // 等一下剪贴板格式（一般几毫秒），最多 150ms，「粘贴」才能按实际情况变灰 / 可点
  const send = async () => {
    await Promise.race([filesReady, new Promise((r) => setTimeout(r, 150))]);
    if (!win.isDestroyed()) win.webContents.send('desktop-menu-open', { theme: getResolvedTheme(), items: desktopMenuItems() });
  };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
  else send();
}

// 小组件右键：用最上层的桌面菜单窗口显示（pt 是小组件页面里的坐标）
ipcMain.on('widgets-menu', (e, pt, items) => {
  const src = BrowserWindow.fromWebContents(e.sender);
  if (!src || !pt || !Array.isArray(items)) return;
  let win = windows.desktopMenu;
  if (!win || win.isDestroyed()) win = createDesktopMenuWindow();
  const b = src.getContentBounds();
  desktopMenuDip = { x: b.x + Number(pt.x || 0), y: b.y + Number(pt.y || 0) };
  desktopMenuAt = null;
  desktopMenuOwner = e.sender;
  const send = () => win.webContents.send('desktop-menu-open', { theme: getResolvedTheme(), items });
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
  else send();
});

ipcMain.handle('desktop-menu-layout', (_, size) => {
  const win = windows.desktopMenu;
  if (!win || win.isDestroyed() || !desktopMenuDip || !size) return null;
  const pad = 44; // 给阴影留够边（阴影模糊 28px + 下移 10px；以前只留 14，阴影被窗口边切成一个方块）
  const p = { x: Math.round(desktopMenuDip.x), y: Math.round(desktopMenuDip.y) };
  const b = screen.getDisplayNearestPoint(p).bounds;
  const mw = Math.ceil(size.mw), mh = Math.ceil(size.mh), sw = Math.ceil(size.sw || 0), sh = Math.ceil(size.sh || 0);
  // 和 macOS 一样：菜单左上角就在鼠标处；右边放不下就开到鼠标左边，下面放不下就往上开
  const menuX = p.x + mw <= b.x + b.width - 4 ? p.x : p.x - mw;
  const menuY = p.y + mh <= b.y + b.height - 4 ? p.y : Math.max(b.y + MENUBAR_H, p.y - mh);
  const subOnRight = menuX + mw + sw <= b.x + b.width - 4;
  const winX = (subOnRight ? menuX : menuX - sw) - pad;
  const winY = menuY - pad;
  const W = mw + sw + pad * 2;
  const H = Math.max(mh, (size.rowY || 0) + sh) + pad * 2;
  desktopMenuOpen = true;
  win.setBounds({ x: winX, y: winY, width: W, height: Math.min(H, b.height) });
  if (!win.isVisible()) win.show();
  win.focus();
  return { menuLeft: menuX - winX, menuTop: pad, subOnRight };
});

ipcMain.on('desktop-menu-choose', async (_, id) => {
  const win = windows.desktopMenu;
  desktopMenuOpen = false;
  if (win && !win.isDestroyed()) parkDesktopMenu(win);
  if (desktopMenuOwner) {
    const owner = desktopMenuOwner;
    desktopMenuOwner = null;
    if (!owner.isDestroyed()) owner.send('widgets-menu-choose', id || null);
    return;
  }
  if (!id) return;
  diag.log('desktop-menu', id);
  try {
    if (id === 'new-folder') {
      const dir = app.getPath('desktop');
      let name = '未命名文件夹';
      for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `未命名文件夹 ${i}`;
      fs.mkdirSync(path.join(dir, name));
      // 和 macOS 一样：新文件夹出现在右键的位置
      setTimeout(() => tidyDesktopIcons(false), 150);
    } else if (id === 'paste') {
      if (deskPin) deskPin.at = Date.now();
      await win32.desktopPaste(false);
      setTimeout(() => tidyDesktopIcons(false), 150);
    } else if (id === 'refresh') {
      await win32.runBridge(['desktop-refresh']);
      setTimeout(() => tidyDesktopIcons(true), 800);
    } else if (id === 'wallpaper') {
      shell.openExternal('ms-settings:personalization-background');
    } else if (id === 'widgets') {
      openWidgetsEditor();
    } else if (id === 'display') {
      shell.openExternal('ms-settings:display');
    } else if (id.startsWith('pos:')) {
      const mode = id.slice(4);
      store.updateSettings({ macDesktopIcons: mode !== 'win' });
      if (mode === 'win') await win32.arrangeDesktop('win');
      else setTimeout(() => tidyDesktopIcons(true), 100);
      broadcast('state-update', store.getState());
    } else if (id.startsWith('keep:')) {
      // 排序方式：一直保持（新建、删除、拖动后都按它排回去）；「无」= 图标放哪就在哪
      store.updateSettings({ deskSortBy: id.slice(5) });
      broadcast('state-update', store.getState());
      setTimeout(() => tidyDesktopIcons(true), 100);
    } else if (id === 'tidy' || id.startsWith('sort:')) {
      // 整理：每个图标吸到最近的格子（相对位置不变）；整理方式：按名称 / 种类…从右上角重新排一次
      if (store.getState().settings.macDesktopIcons === false) await win32.arrangeDesktop('win');
      else {
        const sf = getPrimaryScale();
        const r = await win32.desktopMacLayout(MENUBAR_H * sf, 96 * sf, -1, id === 'tidy' ? 'cleanup' : id.slice(5), widgetAvoid(), null, deskPosFile());
        if (r && typeof r.count === 'number') desktopIconCount = r.count;
      }
    } else if (id === 'native' && desktopMenuAt) {
      setTimeout(() => win32.desktopNativeMenu(desktopMenuAt.x, desktopMenuAt.y), 60);
    }
  } catch (e) {
    diag.log('desktop-menu-error', String(e && e.message));
  }
});

// 软件内更新只换程序文件，exe 自带的旧图标不会变：把桌面、开始菜单里指向 MacGlass 的快捷方式换成新图标
function refreshShortcutIcons() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  const ico = path.join(__dirname, 'renderer', 'assets', 'app-icon.ico');
  if (!fs.existsSync(ico)) return;
  const dirs = [app.getPath('desktop'), path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')];
  // 图标文件本身换了（新版本换了 logo）：路径没变，Windows 会一直用缓存的旧图标——这次把快捷方式都重写一遍，再让资源管理器刷新图标缓存
  let icoStamp = '';
  try { icoStamp = String(Math.round(fs.statSync(ico).mtimeMs)); } catch { }
  const icoChanged = icoStamp && store && store.getState().settings.shortcutIconStamp !== icoStamp;
  let touched = 0;
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.lnk')); } catch { continue; }
    for (const n of names) {
      const f = path.join(dir, n);
      try {
        const l = shell.readShortcutLink(f);
        if (!l || path.resolve(l.target || '').toLowerCase() !== path.resolve(process.execPath).toLowerCase()) continue;
        if (String(l.icon || '').toLowerCase() === ico.toLowerCase() && !icoChanged) continue;
        shell.writeShortcutLink(f, 'update', { icon: ico, iconIndex: 0 });
        touched++;
        diag.log('shortcut-icon', { file: n });
      } catch { }
    }
  }
  if (icoChanged) {
    try { store.updateSettings({ shortcutIconStamp: icoStamp }); } catch { }
    if (touched && win32.desktopRefresh) win32.desktopRefresh().catch(() => { });
  }
}

function createTray() {
  // 应用图标（build/icon.svg 设计稿，renderer/assets/app-icon.png 是 256px 版）
  let img = nativeImage.createFromPath(path.join(__dirname, 'renderer', 'assets', 'app-icon.png'));
  if (img.isEmpty()) img = nativeImage.createEmpty();
  tray = new Tray(img.resize({ width: 16, height: 16 }));
  tray.setToolTip('MacGlass Shell — Windows macOS 液态玻璃桌面');
  updateTrayMenu();
}

function updateTrayMenu() {
  if (!tray) return;
  const hidden = win32.isTaskbarHidden();
  const qlOn = store.getState().settings.quickLookEnabled !== false;
  const menu = Menu.buildFromTemplate([
    { label: 'Spotlight 搜索 (Alt+Space)', click: () => toggleSpotlight() },
    { label: '展开 / 收起灵动岛 (Alt+I)', click: () => windows.top && windows.top.webContents.send('toggle-island') },
    { label: '控制中心', click: () => toggleControlCenter() },
    { type: 'separator' },
    {
      label: hidden ? '恢复 Windows 原生任务栏' : '隐藏 Windows 原生任务栏',
      click: async () => {
        await win32.setTaskbarVisible(hidden);
        store.updateSettings({ hideWindowsTaskbar: !hidden });
        broadcast('state-update', store.getState());
        updateTrayMenu();
      },
    },
    {
      label: qlOn ? '✓ 空格键快速预览 (Quick Look)' : '开启空格键快速预览 (Quick Look)',
      click: () => {
        store.updateSettings({ quickLookEnabled: !qlOn });
        syncQuickLookDaemon();
        broadcast('state-update', store.getState());
        updateTrayMenu();
      },
    },
    { type: 'separator' },
    {
      label: '退出并恢复任务栏',
      click: () => quitCleanly(),
    },
  ]);
  tray.setContextMenu(menu);
}

// Windows 应用通知 → Mac 样式横幅 + 通知中心（逻辑在 services/notifications-service.js）
let winNotifs = null;
global.__mgNotifs = () => winNotifs; // 远程排查用
global.__mgDbg = () => ({ hotCornerCorners, newWindowSpec, fitWindowRect, isChromiumDir, store, win32, windows, screen }); // 远程排查用
function startWinNotifications() {
  try {
    winNotifs = require('./services/notifications-service').create({
      app, ipcMain, shell, win32, diag,
      getSettings: () => (store ? store.getState().settings : {}),
      sendTop: (ch, data) => { if (windows.top && !windows.top.isDestroyed()) windows.top.webContents.send(ch, data); },
      sendAll: (ch, data) => allTops().forEach((w) => w.webContents.send(ch, data)),
      isFullscreen: () => lastIsTrueFs,
      listWindows: () => mcWindowCache,
      installedApps: () => cachedInstalledApps,
      focusWindow: (hwnd) => {
        const key = String(hwnd);
        if (genie) return genie.restore(hwnd, windowMinimized.has(key) ? windowMinimized.get(key) : true);
        return win32.focusWindow(hwnd);
      },
    });
    winNotifs.start();
  } catch (e) {
    winNotifs = null;
    diag.log('win-notif', { error: String((e && e.message) || e).slice(0, 120) });
  }
}

// Local AI Agent Notification Server (compatible with TO-DO-Panel: 127.0.0.1:43821)
function startLocalNotifyServer() {
  httpServer = http.createServer((req, res) => {
    // 浏览器里的网页跨域 POST 一定带 Origin；Codex / Claude Code 的回调、curl、PowerShell 都不带。
    // 带了就拒绝，防止随便一个网页往灵动岛塞假通知
    if (req.headers.origin) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (req.method === 'POST' && req.url && req.url.startsWith('/notify/')) {
      let source = req.url.replace('/notify/', '').split('?')[0];
      try { source = decodeURIComponent(source); } catch { }
      source = source.replace(/[<>"'&\u0000-\u001f]/g, '').slice(0, 32) || 'agent';
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 64 * 1024) req.destroy();
      });
      req.on('end', () => {
        try {
          const data = JSON.parse(body || '{}');
          const alert = store.pushAlert({
            source,
            title: data.title || `${source} 任务已完成`,
            body: data.project || data.message || '',
          });
          if (windows.top && !windows.top.isDestroyed()) {
            sendIslandAlert(alert);
          }
          broadcast('state-update', store.getState());
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, id: alert.id }));
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'invalid json' }));
        }
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  httpServer.on('error', () => {
    // port already in use
  });
  httpServer.listen(43821, '127.0.0.1');
}

function registerIpc() {
  // 桌面小组件：进入 / 退出编辑模式、点过以后压回底层、从设置里打开编辑
  ipcMain.on('widgets-set-mode', (_, mode) => setWidgetsEditing(mode === 'edit'));
  ipcMain.on('widgets-z', () => widgetsToBottom(40));
  ipcMain.on('widgets-rects', (_, rects) => {
    widgetRectsDip = Array.isArray(rects) ? rects : [];
    setTimeout(() => tidyDesktopIcons(false), 200);
  });
  ipcMain.on('widgets-edit-open', () => openWidgetsEditor());
  // 小组件的数据（天气 / 照片 / 最近文件 / 常用应用）和点小组件打开对应的应用，逻辑在 services/widget-feeds.js
  const widgetFeeds = require('./services/widget-feeds').create({
    app, shell, net: require('electron').net, nativeImage, store: { getState: () => store.getState() }, win32,
    focusWindow: (hwnd) => {
      const key = String(hwnd);
      if (genie) return genie.restore(hwnd, windowMinimized.has(key) ? windowMinimized.get(key) : true);
      return win32.focusWindow(hwnd);
    },
    toggleLaunchpad: () => toggleLaunchpad(),
    installedApps: () => cachedInstalledApps,
  });
  ipcMain.handle('widgets-data', (_, kind, arg) => widgetFeeds.data(kind, arg));
  // 灵动岛中枢（services/hub-service.js）
  ipcMain.handle('hub', async (e, op, a, b) => {
    if (!hubSvc) return null;
    switch (op) {
      case 'load': return hubSvc.load();
      case 'save': {
        const r = hubSvc.save(a, b);
        // 设置页和灵动岛都能改专注 / 喝水这些：告诉别的页面，各自跟着变
        for (const w of BrowserWindow.getAllWindows()) {
          if (!w.isDestroyed() && w.webContents !== e.sender) w.webContents.send('hub-data', { key: a, value: b });
        }
        return r;
      }
      case 'weather': return hubSvc.weather(a);
      case 'geocode': return hubSvc.geocode(a);
      case 'locate': return hubSvc.locate();
      case 'ics': return hubSvc.importIcs(BrowserWindow.fromWebContents(e.sender));
      case 'perf': return hubSvc.perf();
      case 'bt': return hubSvc.bt(a);
      case 'clip-list': return hubSvc.clipList();
      case 'clip-copy': return hubSvc.clipCopy(a);
      case 'clip-pin': return hubSvc.clipPin(a, b);
      case 'clip-remove': return hubSvc.clipRemove(a);
      case 'clip-clear': return hubSvc.clipClear();
      case 'mail-list': return mailSvc ? mailSvc.list() : { accounts: [], mails: [] };
      case 'mail-providers': return mailSvc ? mailSvc.providers() : [];
      case 'mail-add': return mailSvc ? mailSvc.add(a || {}) : { ok: false, error: '邮件服务没启动' };
      case 'mail-remove': return mailSvc ? mailSvc.remove(String(a || '')) : false;
      case 'mail-opt': return mailSvc ? mailSvc.setOpt(String(a || ''), b || {}) : false;
      case 'mail-body': return mailSvc ? mailSvc.body(String(a || '')) : null;
      case 'mail-markall': return mailSvc ? mailSvc.markAll() : false;
      case 'mail-refresh': return mailSvc ? mailSvc.refresh() : false;
      case 'ai-list': return aiSvc ? aiSvc.list(Boolean(a)) : [];
      // 灵动岛 AI（MiniMax）：Key 状态 / 保存 / 测试；每日简报（一天一次）；休息时的一句话
      case 'assist-status': return assistSvc ? assistSvc.status() : { hasKey: false };
      case 'assist-key': return assistSvc ? assistSvc.setKey(a) : { hasKey: false };
      case 'assist-test': return assistSvc ? assistSvc.test() : { ok: false, error: '没有启动' };
      case 'assist-brief-due': {
        const s = store.getState().settings || {};
        return Boolean(assistSvc && s.aiBrief !== false && assistSvc.briefDue());
      }
      case 'assist-brief': return assistSvc && (store.getState().settings || {}).aiBrief !== false ? assistSvc.brief(a || {}) : { ok: false, skip: true };
      case 'assist-brief-now': return assistSvc ? assistSvc.brief(a || {}, true) : { ok: false, error: '没有启动' };
      case 'assist-relief-now': return assistSvc ? assistSvc.reliefNow() : { ok: false, error: '没有启动' };
      case 'assist-relief': return assistSvc && (store.getState().settings || {}).aiRelief !== false ? assistSvc.reliefLine() : '';
      case 'ai-kinds': return aiSvc ? aiSvc.kinds() : [];
      case 'ai-add': return aiSvc ? aiSvc.add(a || {}) : { ok: false, error: '没有启动' };
      case 'ai-remove': return aiSvc ? aiSvc.remove(String(a || '')) : false;
      case 'ai-claude-connect': return aiSvc ? aiSvc.connectClaude() : { ok: false };
      case 'ai-claude-disconnect': return aiSvc ? aiSvc.disconnectClaude() : { ok: false };
      case 'cal-state': return calSvc ? calSvc.state() : { sources: [], events: [] };
      case 'cal-presets': return calSvc ? calSvc.presets() : [];
      case 'cal-add': return calSvc ? calSvc.add(a || {}) : { ok: false, error: '没有启动' };
      case 'cal-remove': return calSvc ? calSvc.remove(String(a || '')) : false;
      case 'cal-toggle': return calSvc ? calSvc.toggleCal(String(a || ''), String(b || '')) : false;
      case 'cal-refresh': return calSvc ? calSvc.refresh() : false;
      case 'open-url': {
        // 邮件正文里的链接交给默认浏览器；只放行 http(s)
        const u = String(a || '');
        if (/^https?:\/\//i.test(u)) { shell.openExternal(u); return true; }
        return false;
      }
      case 'file-icon': {
        let p = String(a || '');
        // 快捷方式：取它指向的程序 / 文件的图标（.lnk 本身只有一张白纸）
        if (/\.lnk$/i.test(p)) { try { const t = shell.readShortcutLink(p).target; if (t) p = t; } catch { } }
        try { const img = await app.getFileIcon(p, { size: 'large' }); return img && !img.isEmpty() ? img.toDataURL() : ''; } catch { return ''; }
      }
      default: return null;
    }
  });
  // 从灵动岛把暂存的文件 / 剪贴板图片拖出去
  ipcMain.on('hub-drag', async (e, p) => {
    try {
      const f = String(p || '');
      if (!f || !fs.existsSync(f)) return;
      let ic = null;
      try { ic = await app.getFileIcon(f, { size: 'normal' }); } catch { }
      e.sender.startDrag({ file: f, icon: ic && !ic.isEmpty() ? ic : nativeImage.createEmpty() });
    } catch { }
  });
  ipcMain.handle('widgets-open', (_, kind, arg) => widgetFeeds.open(kind, arg));

  ipcMain.handle('top-tall', (e, on) => {
    const w = senderTop(e);
    if (!w || w.isDestroyed()) return false;
    const id = w.webContents.id;
    if (on) tallTops.add(id); else tallTops.delete(id);
    const d = displayOfWin(w);
    const b = w.getBounds();
    const h = topHeightOf(w, d);
    if (b.height !== h) w.setBounds({ x: b.x, y: b.y, width: b.width, height: h });
    return true;
  });
  ipcMain.on('set-ignore-mouse', (e, name, ignore) => {
    const win = name === 'top' ? senderTop(e) : windows[name];
    if (name === 'dock') dockIgnoring = Boolean(ignore);
    if (name === 'widgets' && widgetsEditing) return;
    if (win && !win.isDestroyed()) {
      win.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
    }
  });

  const topMenusOpen = new Set();
  resetRendererState = (wc) => {
    try {
      const id = wc.id;
      const w = BrowserWindow.fromWebContents(wc);
      if (tallTops.delete(id) && w && !w.isDestroyed()) {
        const b = w.getBounds();
        if (b.height !== 560) w.setBounds({ x: b.x, y: b.y, width: b.width, height: 560 });
      }
      topMenusOpen.delete(id);
      topOverlaysOpen = topMenusOpen.size > 0;
      if (windows.dock && !windows.dock.isDestroyed() && windows.dock.webContents === wc) dockPopupOpenNow = false;
      if (win32.desktopMouseTap) win32.desktopMouseTap(topMenusOpen.size > 0 || dockPopupOpenNow);
    } catch { }
  };
  ipcMain.on('top-menu-open', (e, on) => {
    const id = e.sender.id;
    if (on) topMenusOpen.add(id); else topMenusOpen.delete(id);
    topOverlaysOpen = topMenusOpen.size > 0;
    if (win32.desktopMouseTap) win32.desktopMouseTap(topMenusOpen.size > 0 || dockPopupOpenNow);
  });
  // 程序坞弹出的东西开着时也要知道「点了任意地方」：点程序坞外面（桌面、别的窗口）就收起来，和 macOS 一样
  // 设置里拖「大小」滑块时程序坞跟着变（只是预览，松手才保存）
  // 设置页「管理…」：打开灵动岛并切到对应的页（天气、邮件、日程…）
  ipcMain.on('open-island-tab', (_, tab) => {
    if (windows.top && !windows.top.isDestroyed()) windows.top.webContents.send('open-island-tab', String(tab || ''));
  });
  ipcMain.on('dock-preview', (_, patch) => {
    if (windows.dock && !windows.dock.isDestroyed() && patch && typeof patch === 'object') windows.dock.webContents.send('dock-preview', patch);
  });
  ipcMain.on('dock-popup-open', (_, on) => {
    dockPopupOpenNow = Boolean(on);
    if (win32.desktopMouseTap) win32.desktopMouseTap(topMenusOpen.size > 0 || dockPopupOpenNow);
  });
  ipcMain.on('set-top-focusable', (e, focusable) => {
    const win = senderTop(e);
    if (win && !win.isDestroyed() && focusable) {
      win.focus();
    }
  });

  ipcMain.on('toggle-control-center', (e, anchorX) => toggleControlCenter(anchorX, senderTop(e)));
  ipcMain.on('stage-activate', (_, key) => { stage.busy = stage.busy.then(() => stageActivate(String(key || ''))).catch(() => { }); });
  ipcMain.on('stage-ready', () => pushStage());
  // 点了菜单栏空白处：焦点还给正在用的应用（macOS 点菜单栏不会让当前应用失去焦点）
  ipcMain.on('restore-fg-focus', () => {
    const h = lastExternalFg && lastExternalFg.f && lastExternalFg.f.foregroundHwnd;
    if (h) win32.focusWindow(h).catch(() => { });
  });
  ipcMain.on('toggle-spotlight', () => toggleSpotlight());
  ipcMain.on('toggle-launchpad', () => toggleLaunchpad());
  ipcMain.on('hide-launchpad', () => {
    if (windows.launchpad) windows.launchpad.hide();
    // 点启动台空白处关掉时 Dock 收不到鼠标离开：主动让它复原
    if (windows.dock && !windows.dock.isDestroyed()) windows.dock.webContents.send('dock-pointer-out'); setTimeout(() => syncDockPointer(true), 30);
  });
  ipcMain.on('hide-spotlight', () => windows.spotlight && windows.spotlight.hide());
  ipcMain.on('hide-control-center', () => windows.controlCenter && windows.controlCenter.hide());
  ipcMain.on('close-quicklook', () => closeQuickLook());
  ipcMain.on('quit-app', () => quitCleanly());

  ipcMain.handle('get-state', () => store.getState());
  ipcMain.handle('update-settings', async (_, patch) => {
    const next = store.updateSettings(patch);
    if (typeof patch.hideWindowsTaskbar === 'boolean' || typeof patch.dockAutoHide === 'boolean' || typeof patch.maximizeCoversMenubar === 'boolean' || typeof patch.dockScale === 'number') {
      await applyTaskbarAndWorkArea();
    }
    if (typeof patch.quickLookEnabled === 'boolean') {
      syncQuickLookDaemon();
    }
    if (typeof patch.desktopMacMenu === 'boolean' || typeof patch.clickWallpaperReveal === 'boolean' || typeof patch.maximizeCoversMenubar === 'boolean') {
      syncDesktopMouse();
    }
    if (typeof patch.minimizeEffect === 'string') syncDesktopMouse();
    if (typeof patch.minimizeEffect === 'string' && genie) {
      genie.syncSystemAnimation();
    }
    if (typeof patch.autoStart === 'boolean') {
      syncLoginItem();
    }
    if (typeof patch.highPriority === 'boolean') {
      prioApplied.clear();
      applyProcessPriority();
    }
    if (typeof patch.themeMode === 'string') {
      broadcast('theme-update', getResolvedTheme());
    }
    if (
      typeof patch.stageManagerEnabled === 'boolean' ||
      typeof patch.trafficLightsEnabled === 'boolean' ||
      typeof patch.widgetsEnabled === 'boolean'
    ) {
      syncOptionalOverlays();
    }
    // 桌面小组件布局（desktopWidgets）已经随 store 保存，靠下面的 state-update 同步给小组件窗口
    if (typeof patch.macKeyboard === 'boolean' && typeof syncMacKeyboard === 'function') {
      syncMacKeyboard();
    }
    // 用 Mac 样式显示通知：开 = 关掉 Windows 自己的弹窗，关 = 原样还回去
    if (typeof patch.macStyleNotifications === 'boolean' && winNotifs) {
      winNotifs.syncNativeBanners();
      winNotifs.refresh();
    }
    updateTrayMenu();
    broadcast('state-update', store.getState());
    return next;
  });

  ipcMain.handle('toggle-taskbar', async (_, hide) => {
    store.updateSettings({ hideWindowsTaskbar: Boolean(hide) });
    await applyTaskbarAndWorkArea();
    updateTrayMenu();
    broadcast('state-update', store.getState());
    return { hideWindowsTaskbar: Boolean(hide) };
  });

  ipcMain.handle('pin-app', async (_, appObj) => {
    const nextObj = { ...(appObj || {}) };
    if (!nextObj.iconDataUrl && nextObj.target && nextObj.target !== '__spotlight__') {
      const ico = await win32.extractIcon(nextObj.target);
      if (ico.iconDataUrl) nextObj.iconDataUrl = ico.iconDataUrl;
      if (ico.iconPath && !nextObj.iconPath) nextObj.iconPath = ico.iconPath;
    }
    store.pinApp(nextObj);
    broadcast('state-update', store.getState());
    return store.getState().pinnedApps;
  });
  ipcMain.handle('unpin-app', (_, id) => {
    store.unpinApp(id);
    broadcast('state-update', store.getState());
    return store.getState().pinnedApps;
  });
  ipcMain.handle('reorder-pinned-apps', (_, fromIdx, toIdx) => {
    store.reorderPinnedApps(fromIdx, toIdx);
    broadcast('state-update', store.getState());
    return store.getState().pinnedApps;
  });
  ipcMain.handle('get-resolved-theme', () => getResolvedTheme());
  ipcMain.handle('list-local-files', () => {
    if (!cachedLocalFiles.length) cachedLocalFiles = win32.scanLocalFiles();
    return cachedLocalFiles;
  });
  // Dock 上的「下载」堆栈：默认系统的下载文件夹（app.getPath 跟着 Windows 设置里挪过的位置走），右键可以换成任意文件夹、选排序
  const stackDir = () => {
    const d = (store.getState().settings || {}).dockStackDir;
    if (d && fs.existsSync(d)) return d;
    try { return app.getPath('downloads'); } catch { return path.join(require('os').homedir(), 'Downloads'); }
  };
  ipcMain.handle('list-downloads-stack', () => {
    const s = store.getState().settings || {};
    const r = win32.listDownloadsStack(stackDir(), s.dockStackSort || 'added');
    const custom = Boolean(s.dockStackDir && fs.existsSync(s.dockStackDir));
    return { ...r, custom, sort: s.dockStackSort || 'added', name: custom ? path.basename(r.dir) || r.dir : '下载' };
  });
  ipcMain.handle('choose-stack-dir', async () => {
    const r = await require('electron').dialog.showOpenDialog({ title: '选择要放在程序坞里的文件夹', defaultPath: stackDir(), properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths || !r.filePaths[0]) return null;
    store.updateSettings({ dockStackDir: r.filePaths[0] });
    broadcast('state-update', store.getState());
    return r.filePaths[0];
  });
  ipcMain.handle('set-stack-option', (_, key, val) => {
    if (key === 'sort' && ['added', 'modified', 'name', 'kind'].includes(val)) store.updateSettings({ dockStackSort: val });
    if (key === 'reset') store.updateSettings({ dockStackDir: '' });
    broadcast('state-update', store.getState());
    return true;
  });
  ipcMain.handle('set-tray-visibility', (_, procName, mode) => {
    store.setTrayAppVisibility(procName, mode);
    broadcast('state-update', store.getState());
    return store.getState();
  });
  ipcMain.handle('set-desktop-sticky-note', (_, text) => {
    const val = store.setDesktopStickyNote(text);
    broadcast('state-update', store.getState());
    return val;
  });
  ipcMain.handle('get-current-lyrics', () => currentLyrics);
  ipcMain.handle('get-now-playing', () => lastNowPlaying);
  ipcMain.handle('get-island-activity', () => ({ privacy: islandFeeds && islandFeeds.privacy ? islandFeeds.privacy() : { mic: false, cam: false } }));
  ipcMain.handle('get-volume', () => win32.getVolume());
  ipcMain.handle('set-volume', async (_, pct) => {
    const res = await win32.setVolume(pct);
    if (windows.top && !windows.top.isDestroyed()) {
      windows.top.webContents.send('osd-hud', { kind: 'volume', value: res.volume ?? pct, muted: false });
      sendIslandAlert({
        source: '音量',
        title: `系统音量 ${res.volume ?? pct}%`,
        body: '',
        progress: res.volume ?? pct,
      });
    }
    return res;
  });
  ipcMain.handle('toggle-mute', async () => {
    const res = await win32.toggleMute();
    if (windows.top && !windows.top.isDestroyed()) {
      windows.top.webContents.send('osd-hud', { kind: 'volume', value: res.volume ?? 0, muted: Boolean(res.muted) });
      sendIslandAlert({
        source: '音量',
        title: res.muted ? '已静音 🔇' : `音量 ${res.volume}%`,
        body: '',
        progress: res.muted ? 0 : res.volume,
      });
    }
    return res;
  });
  ipcMain.handle('get-brightness', () => win32.getBrightness());
  ipcMain.handle('set-brightness', async (_, pct) => {
    const res = await win32.setBrightness(pct);
    if (windows.top && !windows.top.isDestroyed()) {
      windows.top.webContents.send('osd-hud', { kind: 'brightness', value: pct, muted: false });
      sendIslandAlert({
        source: '亮度',
        title: `屏幕亮度 ${pct}%`,
        body: '',
        progress: pct,
      });
    }
    return res;
  });

  ipcMain.handle('open-quicklook', (_, filePath) => {
    showQuickLook(filePath, false);
    return { ok: true };
  });

  ipcMain.handle('get-system-info', () => win32.getSystemInfo());
  ipcMain.handle('list-windows', async () => { const l = await win32.listWindows(); try { if (Array.isArray(l)) { tagDockMin(l); fixWindowAppNames(l); } } catch { } return l; });
  ipcMain.handle('list-tray-apps', async () => {
    const list = await (win32.trayHostActive() ? trayIconsToApps(win32.getTrayIcons()) : win32.listTrayApps());
    // 名字和 Dock、菜单栏用同一套规则：开始菜单快捷方式的名字 → 去掉说明的描述 → 进程名（以前列表里是 douyin_tray、「WPS服务程序，提供……」）
    try { for (const t of list || []) if (t) t.name = appDisplayName(t.name, t.processName, t.exePath); } catch { }
    return list;
  });
  // 菜单栏的真托盘图标（tray-host 不可用时返回 null，菜单栏退回老办法）
  ipcMain.handle('get-tray-icons', () => (win32.trayHostActive() ? win32.getTrayIcons() : null));
  // 菜单栏里点了托盘图标：clientX/Y 是菜单栏窗口里的坐标（DIP），换成屏幕物理像素转给应用
  ipcMain.on('tray-click', (e, id, button, clientX, clientY, clientLeft) => {
    const tw = senderTop(e);
    if (tw !== trayTop) { trayTop = tw; pushTrayRects(); }
    const p = topClientToPhysical(clientX, clientY, tw);
    const l = topClientToPhysical(clientLeft == null ? clientX : clientLeft, clientY, tw);
    if (!p) return;
    let sent = false;
    const send = () => { if (sent) return; sent = true; win32.trayClick(id, button, p.x, p.y, l ? l.x : p.x); };
    if (button === 'left' && genie) {
      const icons = win32.trayHostActive() ? win32.getTrayIcons() : null;
      const ic = Array.isArray(icons) ? icons.find((i) => i && i.id === id) : null;
      const proc = ic ? procKey(ic.processName) : '';
      // 点之前它已经在前台了：看不出点击有没有打开窗口，不学
      if (proc && trayLeft()[proc] !== true && procKey((lastSysInfoCache || {}).foregroundProcess) !== proc) learnTrayLeft(proc);
      const plan = proc && trayLeft()[proc] === true ? trayExpandPlan(id, clientX, clientLeft, tw) : null;
      if (plan) {
        // 和 macOS 一样：Dock 里没有它的格子时，窗口从右上角这个图标里拉下来（以前从 Dock 底下的空位凭空出来）
        try {
          const tb = tw && !tw.isDestroyed() ? tw.getBounds() : null;
          if (tb) plan.iconTarget = { x: tb.x + Number(clientX || 0), y: tb.y + 4, w: 22, h: 18 };
        } catch { }
        const open = plan.restoreHwnd ? () => { win32.focusWindow(plan.restoreHwnd); } : send;
        genie.expandFromTray({ ...plan, open }).catch(() => open());
        return;
      }
    }
    send();
  });
  // 托盘应用的菜单开着时键盘焦点还在原来的窗口（应用的菜单要靠它自己的前台才不会关），Esc 到不了菜单栏：
  // 菜单开着的这段时间临时注册全局 Esc，按下就关菜单（和 macOS 一样）。最多 60 秒，页面没了就自动撤
  let menuEscWin = null;
  let menuEscReg = false;
  let menuEscTimer = null;
  const menuEscOff = () => {
    clearTimeout(menuEscTimer);
    menuEscWin = null;
    if (menuEscReg) { menuEscReg = false; setEscOwner('traymenu', null); }
  };
  // 排查多屏状态用（远程调试时在页面里调 macShell.screenState()）
  ipcMain.handle('screen-state', () => ({
    fgDisplayId, dockDisplayId, dockFgHereSent, dockCur: dockDisplay().id, primary: screen.getPrimaryDisplay().id,
    displays: screen.getAllDisplays().map((d) => ({ id: d.id, b: d.bounds, sf: d.scaleFactor })),
    dock: windows.dock && !windows.dock.isDestroyed() ? windows.dock.getBounds() : null,
  }));
  ipcMain.on('menu-esc', (e, on) => {
    if (!on) { menuEscOff(); return; }
    // 谁注册的就回给谁（程序坞的右键菜单也用它；以前一律回给菜单栏，程序坞收不到）
    let from = null;
    try { from = BrowserWindow.fromWebContents(e.sender); } catch { }
    menuEscWin = from || senderTop(e);
    clearTimeout(menuEscTimer);
    menuEscTimer = setTimeout(menuEscOff, 60000);
    menuEscReg = true;
    setEscOwner('traymenu', () => {
      const w = menuEscWin;
      if (w && !w.isDestroyed()) w.webContents.send('menu-esc-pressed');
      menuEscOff();
    });
  });
  ipcMain.on('tray-menu-cancel', () => win32.trayMenuCancel && win32.trayMenuCancel());
  // 菜单栏画的托盘菜单的位置（窗口内 DIP 矩形）→ 物理像素交给 tray-host
  ipcMain.on('tray-menu-rects', (e, list) => {
    const tw = senderTop(e);
    const out = [];
    for (const r of list || []) {
      if (!Array.isArray(r) || r.length < 4) continue;
      const a = topClientToPhysical(r[0], r[1], tw);
      const b = topClientToPhysical(r[2], r[3], tw);
      if (a && b) out.push([a.x, a.y, b.x, b.y]);
    }
    if (win32.trayMenuRects) win32.trayMenuRects(out);
  });
  ipcMain.on('tray-menu-select', (_, path) => win32.trayMenuSelect && win32.trayMenuSelect(path));
  ipcMain.on('tray-menu-expand', (_, path) => win32.trayMenuExpand && win32.trayMenuExpand(path));
  // 菜单栏页面准备好画托盘菜单时打开（页面重新加载会先关再开）
  ipcMain.on('tray-menu-skin', (_, on) => win32.trayMenuSkin && win32.trayMenuSkin(Boolean(on)));
  ipcMain.on('tray-native-next', () => win32.trayNativeNext && win32.trayNativeNext());
  // 退出之后马上清掉它的托盘图标（进程可能晚一点才全部结束，再补一次）
  const pruneTrayAfterQuit = () => {
    if (!win32.trayPrune) return;
    win32.trayPrune();
    setTimeout(() => win32.trayPrune(), 700);
  };
  ipcMain.on('tray-quit-app', (_, id, pid) => {
    if (pid && win32.quitAppFull) win32.quitAppFull(pid).then((r) => { diag.log('quit-app', { from: 'tray', pid, r }); pruneTrayAfterQuit(); }).catch(() => { });
    else if (win32.trayQuitApp) win32.trayQuitApp(id);
  });
  ipcMain.handle('quit-app-full', async (_, pid, force, from) => {
    const r = win32.quitAppFull ? await win32.quitAppFull(pid, Boolean(force)) : null;
    try { diag.log('quit-app', { from: from || 'dock', pid, force: Boolean(force), r }); } catch { }
    pruneTrayAfterQuit();
    return r;
  });
  // 菜单栏里每个托盘图标的位置（DIP，窗口内坐标）{ id: [l, t, r, b] }
  ipcMain.on('tray-rects', (e, rects) => {
    const tw = senderTop(e);
    trayRectsBy.set(tw, rects || {});
    if (tw === (trayTop && !trayTop.isDestroyed() ? trayTop : windows.top)) pushTrayRects();
  });
  ipcMain.handle('wake-app', (_, pid, name, exePath, hwnd) => win32.wakeApp(pid, name, exePath, hwnd));
  ipcMain.handle('kill-pid', (_, pid) => win32.killPid(pid));
  ipcMain.handle('arrange-desktop', async (_, mode) => {
    // macOS 方式 = 以后一直按 macOS 排；Windows 方式 = 不再自动排
    // 'mac' = 改回右上角排法（放回记下的位置）；'cleanup' = 整理（吸到最近的格子）；'sort:…' = 整理方式；'keep:…' = 排序方式
    mode = String(mode || '');
    if (mode.startsWith('keep:')) {
      store.updateSettings({ deskSortBy: mode.slice(5) });
      broadcast('state-update', store.getState());
      setTimeout(() => tidyDesktopIcons(true), 100);
      return { ok: true };
    }
    if (mode === 'mac' && store.getState().settings.macDesktopIcons !== false) mode = 'cleanup';
    store.updateSettings({ macDesktopIcons: mode !== 'win' });
    let res;
    if (mode === 'win') {
      res = await win32.arrangeDesktop(mode);
      // 排列区域让开菜单栏和小组件（见 desktopWinAreas）
      setTimeout(() => tidyDesktopIcons(true), 400);
    }
    else {
      const sf = getPrimaryScale();
      const sortBy = mode.startsWith('sort:') ? mode.slice(5) : mode === 'cleanup' ? 'cleanup' : '';
      const r = await win32.desktopMacLayout(MENUBAR_H * sf, 96 * sf, -1, sortBy, widgetAvoid(), null, deskPosFile());
      if (r && typeof r.count === 'number') desktopIconCount = r.count;
      res = { count: r && r.count };
    }
    // 和访达一样：整理完图标直接就位，不弹提示
    return res;
  });
  ipcMain.handle('peek-native-taskbar', async () => {
    const sf = getPrimaryScale();
    await win32.setTaskbarVisible(true, sf);
    setTimeout(async () => {
      if (!isQuitting && store.getState().settings.hideWindowsTaskbar) {
        await applyTaskbarAndWorkArea();
      }
    }, 6000);
    return { ok: true };
  });
  ipcMain.handle('list-installed-apps', async () => {
    if (!cachedInstalledApps.length) await refreshInstalledApps(0);
    return cachedInstalledApps;
  });
  ipcMain.handle('extract-icon', (_, filePath) => win32.extractIcon(filePath));
  ipcMain.on('request-min-snap', (_, hwnd) => requestMinSnap(hwnd));
  // 启动台右键「卸载…」：找这个应用在「已安装的应用」里登记的卸载程序并运行（卸载程序自己会问要不要卸载）；
  // 商店应用、找不到登记的：打开 Windows 设置的「已安装的应用」。返回 { ok, how: 'uninstaller' | 'settings' }
  ipcMain.handle('uninstall-app', async (_, target, name) => uninstallApp(String(target || ''), String(name || '')));
  ipcMain.handle('login-items', () => loginEnabledExes());
  ipcMain.handle('login-exe', (_, target) => exeForLogin(target));
  ipcMain.handle('set-login-item', (_, target, on, name) => setLoginItem(target, Boolean(on), name));
  // 文件内容缩略图（和 macOS 一样：图片、视频、PDF 显示内容本身，不显示一张写着扩展名的白纸）；取不到返回 ''，页面继续用图标
  const thumbCache = new Map();
  ipcMain.handle('file-thumb', async (_, filePath, size) => {
    const p = String(filePath || '');
    if (!THUMB_EXT.test(p) || !fs.existsSync(p)) return '';
    let st;
    try { st = fs.statSync(p); } catch { return ''; }
    const key = `${p}|${st.mtimeMs}|${size || 128}`;
    if (thumbCache.has(key)) return thumbCache.get(key);
    let url = '';
    try {
      const n = Math.max(32, Math.min(512, Number(size) || 128));
      const img = await nativeImage.createThumbnailFromPath(p, { width: n, height: n });
      if (img && !img.isEmpty()) url = img.toDataURL();
    } catch { }
    thumbCache.set(key, url);
    if (thumbCache.size > 300) thumbCache.delete(thumbCache.keys().next().value);
    return url;
  });

  ipcMain.on('genie-ready', (_, id) => genie && genie.onReady(id));
  ipcMain.on('genie-done', (_, id) => genie && genie.onDone(id));
  ipcMain.on('dock-metrics', (_, m) => genie && genie.onDockMetrics(m));
  ipcMain.on('dock-tile-shown', (_, hwnd) => genie && genie.onDockTileShown(hwnd));

  ipcMain.handle('focus-window', async (_, hwnd) => {
    const key = String(hwnd);
    const info = Array.isArray(mcWindowCache) ? mcWindowCache.find((w) => w && String(w.hwnd) === key) : null;
    // 窗口列表里没有的（软件自己藏到托盘的，比如灵动岛记下的微信窗口）不是最小化：不播从程序坞飞出来的动画
    const minimized = windowMinimized.has(key) ? windowMinimized.get(key) : Boolean(info ? info.isMinimized !== false : false);
    if (genie) return genie.restore(hwnd, minimized, info);
    return win32.focusWindow(hwnd);
  });

  ipcMain.handle('minimize-window', async (_, hwnd) => {
    const info = Array.isArray(mcWindowCache) ? mcWindowCache.find((w) => w && String(w.hwnd) === String(hwnd)) : null;
    if (genie) return genie.minimize(hwnd, null, info);
    return win32.minimizeWindow(hwnd);
  });
  ipcMain.handle('maximize-toggle', (_, hwnd) => win32.toggleMaximizeWindow(hwnd));
  ipcMain.handle('tile-window', (_, hwnd, mode) => win32.tileWindow(hwnd, mode));
  ipcMain.on('tl-set-expanded', (_, exp) => {
    trafficLightsExpanded = Boolean(exp);
    if (windows.trafficLights && !windows.trafficLights.isDestroyed() && windows.trafficLights.isVisible()) {
      const b = windows.trafficLights.getBounds();
      windows.trafficLights.setBounds({ x: b.x, y: b.y, width: trafficLightsExpanded ? 216 : 92, height: trafficLightsExpanded ? 212 : 32 });
    }
  });
  ipcMain.on('toggle-switcher', () => toggleSwitcher());
  ipcMain.on('hide-switcher', () => {
    if (windows.switcher && !windows.switcher.isDestroyed()) windows.switcher.hide();
  });
  ipcMain.on('toggle-force-quit', () => toggleForceQuit());
  ipcMain.on('hide-force-quit', () => {
    if (windows.forceQuit && !windows.forceQuit.isDestroyed()) windows.forceQuit.hide();
  });
  ipcMain.on('toggle-notif', () => {
    if (windows.top && !windows.top.isDestroyed()) windows.top.webContents.send('toggle-notif');
  });
  ipcMain.on('open-settings', (_, pane) => openSettings(pane || 'update'));
  ipcMain.on('open-feedback', () => openFeedback());
  ipcMain.on('close-feedback', () => { if (windows.feedback && !windows.feedback.isDestroyed()) windows.feedback.close(); });
  ipcMain.handle('feedback-files', (_, paths) => (Array.isArray(paths) ? paths : []).map(fbFileInfo).filter(Boolean));
  ipcMain.handle('feedback-pick', async (e) => {
    const r = await require('electron').dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
      title: '添加图片或视频', properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片和视频', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic', 'mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'wmv'] }],
    });
    return r.canceled ? [] : r.filePaths.map(fbFileInfo).filter(Boolean);
  });
  ipcMain.handle('feedback-send', (e, data) => sendFeedback(e.sender, data).catch((err) => ({ ok: false, error: String((err && err.message) || err) })));
  ipcMain.handle('feedback-mode', () => (diag.enabled() ? 'upload' : 'save'));
  ipcMain.on('hide-settings', () => {
    if (windows.settings && !windows.settings.isDestroyed()) windows.settings.hide();
  });
  ipcMain.handle('get-app-version', () => updater.getCurrentVersion());
  ipcMain.handle('check-for-updates', () => updater.checkForUpdates());
  ipcMain.handle('download-and-apply-update', (_, manifest) => runUpdate(manifest));
  ipcMain.handle('trigger-screenshot', async () => {
    if (windows.top && !windows.top.isDestroyed()) {
      isFullscreenHidden = true;
      screenshotHideUntil = Date.now() + 2500;
      windows.top.hide();
    }
    return win32.triggerScreenshot();
  });
  // 关于本机：和 macOS「macOS Tahoe 26.1」一样写「MacGlass 版本名 版本号」（版本名在 package.json 的 codename；bridge 里原来写死了 v2.0）
  ipcMain.handle('get-about-info', async () => {
    const info = (await win32.getAboutInfo().catch(() => null)) || {};
    let codename = '';
    try { codename = require('./package.json').codename || ''; } catch { }
    return { ...info, macGlassVersion: `MacGlass ${codename ? `${codename} ` : ''}${app.getVersion()}`, codename };
  });
  ipcMain.handle('close-window', (_, hwnd) => win32.closeWindow(hwnd));
  ipcMain.handle('send-media-key', async (_, action) => {
    const res = await win32.sendMediaKey(action);
    const hudMap = {
      playpause: { source: '媒体', title: '播放 / 暂停' },
      next: { source: '媒体', title: '下一曲' },
      prev: { source: '媒体', title: '上一曲' },
      volup: { source: '音量', title: '提高音量 🔊' },
      voldown: { source: '音量', title: '降低音量 🔉' },
      mute: { source: '音量', title: '静音切换 🔇' },
    };
    if (hudMap[action] && windows.top && !windows.top.isDestroyed()) {
      sendIslandAlert({ ...hudMap[action], body: 'HUD' });
    }
    return res;
  });
  ipcMain.handle('lock-screen', () => win32.lockScreen());
  ipcMain.handle('show-desktop', () => win32.showDesktop());
  ipcMain.handle('mission-control', (_, mode) => { toggleMissionControl(mode); return { ok: true }; });
  ipcMain.on('toggle-mission-control', (_, mode) => toggleMissionControl(mode));
  ipcMain.on('hide-mission-control', () => hideMissionControl());
  ipcMain.on('mission-control-ready', () => { if (mcReadyWaiter) mcReadyWaiter(); });
  ipcMain.on('mc-live-show', (_, items) => mcLiveShow(items));
  ipcMain.on('mc-live-hide', () => mcLiveHide());
  ipcMain.handle('switch-space', (_, dir) => win32.switchSpace(dir));
  ipcMain.handle('open-recycle-bin', () => win32.openRecycleBin());
  ipcMain.handle('empty-recycle-bin', () => win32.emptyRecycleBin());
  // Dock 右键「隐藏」：窗口收起来但不算最小化（不进程序坞右边、不播神奇效果），点应用图标就还原
  ipcMain.handle('hide-app-windows', async (_, hwnds) => {
    for (const h of Array.isArray(hwnds) ? hwnds : []) {
      markClosedToBackground(h);
      try { await win32.minimizeWindow(h); } catch { }
    }
    refreshWindowList();
    return { ok: true };
  });

  ipcMain.handle('get-wallpaper', () => wallpaperState);
  // 渲染进程的诊断事件（Dock 重画原因等）；设置里「发送诊断信息」
  ipcMain.on('diag-log', (_, type, data) => diag.log(String(type).slice(0, 40), data));
  ipcMain.handle('diag-enabled', () => diag.enabled());
  // 调试用：把程序坞挪到第 n 块屏（按 x 坐标从左到右），返回各屏工作区
  ipcMain.handle('debug-dock-display', async (_e, n) => {
    const all = screen.getAllDisplays().sort((a, b) => a.bounds.x - b.bounds.x);
    if (typeof n === 'number' && all[n] && all[n].id !== dockDisplay().id) moveDockTo(all[n]);
    return { dock: dockDisplay().id, displays: all.map((d) => ({ id: d.id, bounds: d.bounds, workArea: d.workArea, scale: d.scaleFactor })) };
  });
  ipcMain.handle('send-diagnostics', () => diag.send({ ...diagCtx(), captureStrips }, { icons: true, screens: true }));
  ipcMain.handle('export-diagnostics', async () => {
    try {
      const d = new Date(); const z = (n) => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}`;
      const file = path.join(app.getPath('desktop'), `MacGlass诊断-${stamp}.json`);
      const r = await diag.exportTo({ ...diagCtx(), captureStrips }, file, { icons: true, screens: true });
      try { shell.showItemInFolder(file); } catch { }
      return r;
    } catch (e) { return { ok: false, error: e && e.message }; }
  });
  ipcMain.handle('system-power', (_, action) => runSystemPower(action));
  // 程序坞右键「新建窗口」（和 macOS 一样）：按应用自己的方式开一个新窗口，不是把已有的窗口切到前面
  ipcMain.on('new-window-spec', (e, target) => {
    const sp = newWindowSpec(target);
    e.returnValue = sp ? { ok: true, priv: sp.privLabel || '' } : { ok: false };
  });
  ipcMain.handle('new-app-window', (_, target, priv) => {
    const sp = newWindowSpec(target);
    if (!sp) return { ok: false };
    try {
      const args = priv && sp.privArgs ? sp.privArgs : sp.args;
      const { spawn } = require('child_process');
      // 找不到程序时 spawn 不抛异常，而是之后发 error 事件：不接住会弹主进程报错框
      const child = sp.console
        ? spawn('cmd.exe', ['/c', 'start', '""', sp.exe], { detached: true, stdio: 'ignore', windowsHide: true })
        : spawn(sp.exe, args, { detached: true, stdio: 'ignore' });
      child.on('error', (err) => { newWinCache.delete(String(target || '').trim()); diag.log('new-window-fail', { exe: sp.exe, err: String((err && err.message) || err) }); });
      child.unref();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });
  ipcMain.handle('launch-target', async (_, target) => {
    if (target === '__spotlight__') {
      toggleLaunchpad();
      return { ok: true };
    }
    return win32.launchTarget(target);
  });

  ipcMain.handle('update-todo', (_, id, patch) => {
    const list = store.updateTodo(id, patch);
    broadcast('state-update', store.getState());
    return list;
  });
  ipcMain.handle('add-todo', (_, text, category, extra) => {
    const item = store.addTodo(text, category, extra);
    broadcast('state-update', store.getState());
    return item;
  });
  ipcMain.handle('toggle-todo', (_, id) => {
    const list = store.toggleTodo(id);
    broadcast('state-update', store.getState());
    return list;
  });
  ipcMain.handle('delete-todo', (_, id) => {
    const list = store.deleteTodo(id);
    broadcast('state-update', store.getState());
    return list;
  });
  ipcMain.handle('set-quick-note', (_, text) => {
    const note = store.setQuickNote(text);
    broadcast('state-update', store.getState());
    return note;
  });
  ipcMain.handle('add-shelf-files', (_, files) => {
    const list = store.addShelfFiles(files);
    broadcast('state-update', store.getState());
    return list;
  });
  ipcMain.handle('remove-shelf-file', (_, filePath) => {
    const list = store.removeShelfFile(filePath);
    broadcast('state-update', store.getState());
    return list;
  });
  ipcMain.handle('open-path', async (_, filePath) => {
    if (filePath) await shell.openPath(filePath);
    return { ok: true };
  });
  ipcMain.handle('reveal-in-explorer', (_, filePath) => {
    if (filePath) shell.showItemInFolder(filePath);
    return { ok: true };
  });
  ipcMain.handle('copy-text', (_, text) => {
    clip.writeText(String(text || ''));
    return { ok: true };
  });
}

let lastIsMaxOrFs = false;
let lastIsTrueFs = false;
let isTopHoveredInFs = false;
let topOverlaysOpen = false; // 菜单栏上有菜单 / 灵动岛 / 面板开着（全屏时这期间菜单栏不收回）
let topEdgeDwellSince = 0;
let lastFg = null; // { hwnd, rect }：前台窗口（物理像素）
// 前台窗口在哪块屏上（macOS：那块屏的菜单栏是「活跃」的，其他屏的菜单栏变淡；最大化 / 全屏只让那块屏的菜单栏收起）
let fgDisplayId = null;
// 自己的菜单栏 / 灵动岛 / Dock / 启动台拿到前台时（点灵动岛、打开菜单、点 Dock…），底下那个窗口其实还在：
// 沿用它的前台信息。不然系统报「前台不是最大化」，让下来的窗口弹回去、菜单栏透明地盖在标题栏上、Dock 冒出来（1.0.13 修）
// 设置窗口算正常窗口，不沿用
const FG_FIELDS = ['foregroundApp', 'foregroundTitle', 'foregroundProcess', 'foregroundPath', 'foregroundHwnd', 'fgRect', 'fgRectDip', 'fgClass', 'fgMaximized', 'isFullscreen', 'isMaximized'];
let lastExternalFg = null;
// 远程排查：global.__mgFg() 看前台判断
global.__mgFg = () => ({ second: [...secondBar.entries()].map(([k, v]) => [k, v.hidden, v.hover, v.dwell]), barShift, lastFgRect: lastFg && lastFg.rect, trueFs: lastIsTrueFs, ext: lastExternalFg, last: lastSysInfoCache && { p: lastSysInfoCache.foregroundProcess, h: lastSysInfoCache.foregroundHwnd, max: lastSysInfoCache.fgMaximized, own: lastSysInfoCache.ownForeground }, maxOrFs: lastIsMaxOrFs, hidden: isFullscreenHidden, shift: barShift, fgDisp: fgDisplayId, prim: screen.getPrimaryDisplay().id });
// 左上角应用名：程序文件没写描述时 bridge 给的是进程名（douyin_tray），描述太长时是一句话（「WPS服务程序，提供账号登录…」）。
// 和 Dock、托盘用同一套规则：开始菜单快捷方式的名字 → 去掉说明和「服务 / 托盘」后缀的描述 → 进程名
function fixForegroundAppName(si) {
  const proc = String(si.foregroundProcess || '').toLowerCase();
  const app = String(si.foregroundApp || '');
  if (!proc || !app) return;
  const raw = app.toLowerCase() === proc || app.toLowerCase() === `${proc}.exe`;
  let name = app;
  if (raw || app.length > 16 || /[，,（(—–]/.test(app)) {
    const byShortcut = si.foregroundPath ? shortcutNameFor(si.foregroundPath) : '';
    if (byShortcut) name = byShortcut;
    else {
      let t = app.split(/[，,（(—–\n]|\s-\s/)[0].trim();
      t = t.replace(/\s*(服务程序|后台服务|托盘程序|托盘|助手程序|系统托盘|tray( app)?|helper|service|daemon|agent|launcher|systray)$/i, '').trim();
      t = t.replace(/[_\-\s]+(tray|helper|service|daemon|agent)$/i, '').trim();
      if (t) name = t;
    }
  }
  si.foregroundApp = name;
}

function keepExternalForeground(si) {
  if (!si) return;
  try { fixForegroundAppName(si); } catch { }
  // bridge 把自己的窗口报成「访达」、窗口句柄为空（fgSelf 标出来）；设置窗口是正常窗口，不算
  const own = si.fgSelf === true && !(windows.settings && !windows.settings.isDestroyed() && windows.settings.isFocused());
  if (!own) {
    const f = {};
    for (const k of FG_FIELDS) f[k] = si[k];
    lastExternalFg = { at: Date.now(), f };
    return;
  }
  if (!lastExternalFg) return;
  Object.assign(si, lastExternalFg.f, { ownForeground: true });
  delete si.fgSnap; // 别把自己的窗口当成那个窗口的快照
}

let lastFgSolid = false;
function updateFgDisplay(si) {
  if (!si) return;
  const proc = String(si.foregroundProcess || '');
  if (/mac ?glass/i.test(proc)) return; // 自己的窗口（菜单栏、启动台）拿到前台：保持原来的
  const r = si.fgRect;
  const desk = !si.foregroundHwnd || (/^explorer$/i.test(proc) && !si.foregroundTitle) || !r || r.right - r.left < 40;
  try {
    if (desk) {
      fgDisplayId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
    } else {
      // 不在任何一块屏上的窗口（托盘菜单被停在屏幕外时拿到了前台、应用藏起来的消息窗口）不算：
      // 以前按「离哪块屏最近」算，停在 (-32000,-32000) 的菜单被算到左边的副屏，主屏菜单栏右键时整条变淡
      const onScreen = screen.getAllDisplays().some((d) => {
        let b = d.bounds;
        try { if (typeof screen.dipToScreenRect === 'function') b = screen.dipToScreenRect(null, d.bounds); } catch { }
        const L = b.x, T = b.y, R = b.x + b.width, B = b.y + b.height;
        const iw = Math.min(r.right, R) - Math.max(r.left, L), ih = Math.min(r.bottom, B) - Math.max(r.top, T);
        return iw > 20 && ih > 20;
      });
      if (!onScreen) return;
      let p = { x: Math.round((r.left + r.right) / 2), y: Math.round((r.top + r.bottom) / 2) };
      if (typeof screen.screenToDipPoint === 'function') p = screen.screenToDipPoint(p);
      fgDisplayId = screen.getDisplayNearestPoint(p).id;
    }
  } catch { }
  // 菜单栏底下盖着最大化 / 全屏窗口（前台是桌面、浮层时也算）：滑出来要有底色，不能透明地叠在窗口内容上
  lastFgSolid = (!desk && Boolean(si.fgMaximized || si.isFullscreen)) || Boolean(si.barCoverMax || si.barCoverFs);
}
function fgOnPrimary() {
  return fgDisplayId == null || fgDisplayId === screen.getPrimaryDisplay().id;
}

// 灵动岛的提醒发到正在用的那块屏：前台窗口在副屏上时，发给那块屏的菜单栏（右上角横幅，副屏没有灵动岛）；
// 媒体键 HUD、进度条这类一直刷新的只在主屏灵动岛上显示
function sendIslandAlert(alert) {
  let target = windows.top;
  const live = alert && (alert.body === 'HUD' || typeof alert.progress === 'number' || /音量|亮度/.test(alert.source || ''));
  if (!live && !fgOnPrimary()) {
    const w = windows[SECOND_TOP + fgDisplayId];
    if (w && !w.isDestroyed() && !w.webContents.isLoading()) target = w;
  }
  if (target && !target.isDestroyed()) target.webContents.send('island-alert', alert);
}

// 每条菜单栏的状态：active（前台窗口在这块屏上）、solid（那个窗口最大化 / 全屏，菜单栏滑出来时要有底色）；
// 副屏菜单栏的全屏收起和碰顶滑出（主屏的在 syncTopVisibilityInFullscreen）
const secondBar = new Map();
function syncBarStates() {
  if (isQuitting) return;
  const prim = screen.getPrimaryDisplay();
  const send = (w, st, active, solid) => {
    const key = `${active ? 1 : 0}${solid ? 1 : 0}`;
    // 页面还没加载完（监听还没挂上）先不发，不然这一条丢了、之后状态不变就再也不补
    if (st.sent === key || w.webContents.isLoading()) return;
    st.sent = key;
    w.webContents.send('bar-state', { active, solid });
  };
  if (windows.top && !windows.top.isDestroyed()) {
    let st = secondBar.get('top');
    if (!st) { st = { sent: '' }; secondBar.set('top', st); }
    const here = fgDisplayId == null || fgDisplayId === prim.id;
    // 只有一块屏时不用变淡
    send(windows.top, st, here || screen.getAllDisplays().length < 2, here && lastFgSolid);
  }
  if (Date.now() < screenshotHideUntil || overlayActive) return;
  const fsAuto = store.getState().settings.fullscreenAutoHide !== false;
  const pt = screen.getCursorScreenPoint();
  for (const k of Object.keys(windows)) {
    if (!k.startsWith(SECOND_TOP)) continue;
    const w = windows[k];
    if (!w || w.isDestroyed()) continue;
    const d = displayOfWin(w);
    let st = secondBar.get(k);
    if (!st) { st = { hidden: false, dwell: 0, hover: false, sent: '' }; secondBar.set(k, st); }
    const here = fgDisplayId === d.id;
    send(w, st, here, here && lastFgSolid);
    let hide = false;
    if (fsAuto && lastIsMaxOrFs && here) {
      const relX = pt.x - d.bounds.x;
      const relY = pt.y - d.bounds.y;
      const inX = relX >= 0 && relX < d.bounds.width;
      if (inX && relY >= 0 && relY <= 2) {
        if (!st.dwell) st.dwell = Date.now();
        if (Date.now() - st.dwell >= 140) st.hover = true;
      } else {
        st.dwell = 0;
        const keep = MENUBAR_H + (barShift ? 46 : 14);
        if ((relY > keep || !inX) && !topOverlaysOpen) st.hover = false;
      }
      hide = !st.hover;
    } else {
      st.hover = false;
      st.dwell = 0;
    }
    if (hide !== st.hidden) {
      st.hidden = hide;
      w.webContents.send('top-bar-slide', hide);
      if (hide) w.setIgnoreMouseEvents(true, { forward: true });
      // 副屏的菜单栏滑下来：这块屏上最大化的窗口也跟着往下让（以前不让，菜单栏盖住窗口的标题栏和 — □ ×）
      if (fsAuto && lastIsMaxOrFs && here) shiftForegroundForBar(!hide, d);
    }
  }
}
let barShift = null; // { hwnd, dy }：菜单栏滑下来时跟着往下让的最大化窗口（物理像素）

// macOS 全屏碰顶：菜单栏滑下来，窗口的标题栏也跟着下来一格，排在菜单栏下面（关闭按钮、标签页不会被挡住）
function shiftForegroundForBar(down, display) {
  if (down) {
    if (barShift || lastIsTrueFs) return;
    const d = display || screen.getPrimaryDisplay();
    const sf = d.scaleFactor || 1;
    // 铺满这块屏的最大化窗口（每块屏都有自己的菜单栏）；屏幕的物理坐标按整块换算（副屏不能直接乘缩放）
    let px;
    try { const pr = screen.dipToScreenRect(null, d.bounds); px = { x: pr.x, y: pr.y, w: pr.width }; } catch { px = { x: Math.round(d.bounds.x * sf), y: Math.round(d.bounds.y * sf), w: Math.round(d.bounds.width * sf) }; }
    const fills = (r) => r && !(r.left > px.x + 20 || r.right < px.x + px.w - 20 || r.top > px.y + 2 || r.top < px.y - 40);
    // 先看前台窗口；前台是桌面、透明浮层、中间的小窗口时，改挪菜单栏底下实际盖着的那个最大化窗口
    // （和 macOS 全屏一样：菜单栏滑下来，窗口顶上的标签栏 / 工具栏跟着往下让，不被挡住）
    let hwnd = lastFg && lastFg.hwnd && fills(lastFg.rect) ? lastFg.hwnd : '';
    const si = lastSysInfoCache;
    if (!hwnd && si && si.barCoverHwnd && si.barCoverMax && !si.barCoverFs && fills(si.barCoverRect)) hwnd = String(si.barCoverHwnd);
    if (!hwnd) return;
    barShift = { hwnd, dy: Math.round(MENUBAR_H * sf), disp: d.id };
    win32.shiftWindow(barShift.hwnd, barShift.dy, 300).catch(() => { });
  } else if (barShift) {
    const b = barShift;
    barShift = null;
    win32.shiftWindow(b.hwnd, -b.dy, 260).catch(() => { });
  }
}

function syncTopVisibilityInFullscreen() {
  if (!windows.top || windows.top.isDestroyed() || isQuitting) return;
  if (Date.now() < screenshotHideUntil || overlayActive) return;
  const fsAuto = store.getState().settings.fullscreenAutoHide !== false;

  // 全屏和 macOS 一样：菜单栏（连灵动岛）收上去，鼠标碰到屏幕最上沿停一下再滑下来（以前是整个窗口藏掉，碰顶也出不来）
  if (!windows.top.isVisible()) {
    windows.top.showInactive();
    diag.log('top-show');
  }

  // 最大化 / 全屏的窗口在副屏上：主屏菜单栏不用收
  if (!fsAuto || !lastIsMaxOrFs || !fgOnPrimary()) {
    isTopHoveredInFs = false;
    topEdgeDwellSince = 0;
    // 只撤主屏菜单栏让下来的（副屏菜单栏让的窗口由副屏那边管，不然刚让下来就被这里撤回去）
    if (barShift && barShift.disp === screen.getPrimaryDisplay().id) shiftForegroundForBar(false);
    if (isFullscreenHidden) {
      isFullscreenHidden = false;
      windows.top.webContents.send('top-bar-slide', false);
    }
    return;
  }

  const pt = screen.getCursorScreenPoint();
  const bounds = screen.getPrimaryDisplay().bounds;
  const relX = pt.x - bounds.x;
  const relY = pt.y - bounds.y;

  // macOS：整条上沿都能把菜单栏叫出来（窗口的标题栏会跟着让到菜单栏下面，— □ × 不会被挡）
  const inTopSlideZone = relY <= 0 && relY >= -1 && relX >= 0 && relX < bounds.width;

  if (inTopSlideZone) {
    if (!topEdgeDwellSince) topEdgeDwellSince = Date.now();
    // 停稳 0.45 秒才滑下来（和 macOS 全屏一样）：去点浏览器标签页、截图从最上面开始框选时一扫而过，不会被菜单栏挡住
    if (Date.now() - topEdgeDwellSince >= 450) {
      isTopHoveredInFs = true;
    }
  } else {
    topEdgeDwellSince = 0;
    // 鼠标还在菜单栏或让下来的标题栏上就一直显示（macOS 一样），往下离开了才一起收回
    const keepBand = MENUBAR_H + (barShift ? 46 : 14);
    // 以前是「菜单栏窗口有焦点就一直显示」：点一下菜单栏空白处它就拿到焦点，全屏窗口让下来以后再也收不回去（窗口和菜单栏叠在一起）
    if ((relY > keepBand || relX < 0 || relX > bounds.width) && !topOverlaysOpen) {
      isTopHoveredInFs = false;
    }
  }

  const shouldHide = !isTopHoveredInFs;
  if (shouldHide !== isFullscreenHidden) {
    isFullscreenHidden = shouldHide;
    diag.log('top-slide', shouldHide);
    windows.top.webContents.send('top-bar-slide', shouldHide);
    shiftForegroundForBar(!shouldHide);
    if (shouldHide) {
      windows.top.setIgnoreMouseEvents(true, { forward: true });
    }
  }
}

// 1Password、Bitwarden、KeePass 等复制密码时会打上这些标记，Windows 自己的剪贴板历史也会跳过它们
// 返回 Promise（Electron 45 起剪贴板只能异步读）
function isSensitiveClipboard() {
  return clip.isSensitive();
}

// 网络断开 / 连上：每 3 秒看一次（net.isOnline 很便宜），变了才报；连上时顺便读一下 Wi-Fi 名字
function wifiName() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') { resolve(''); return; }
    require('child_process').execFile('netsh', ['wlan', 'show', 'interfaces'], { encoding: 'buffer', windowsHide: true, timeout: 4000 }, (err, out) => {
      if (err || !out) { resolve(''); return; }
      let text = '';
      try { text = new TextDecoder('gbk').decode(out); } catch { text = out.toString(); }
      const m = /^\s*SSID\s*:\s*(.+?)\s*$/m.exec(text);
      resolve(m ? m[1] : '');
    });
  });
}
function startNetWatch(onChange) {
  const { net } = require('electron');
  let last = null;
  let lastSsid = '';
  const tick = async () => {
    let on = true;
    try { on = net.isOnline(); } catch { on = true; }
    if (last === null) { last = on; if (on) lastSsid = await wifiName(); return; }
    if (on === last) return;
    last = on;
    const ssid = on ? await wifiName() : '';
    onChange({ online: on, ssid, prevSsid: lastSsid });
    if (on) lastSsid = ssid;
  };
  setInterval(() => { tick().catch(() => { }); }, 3000);
  tick().catch(() => { });
}

function startBackgroundPollers() {
  let pollTick = 0;
  // Ultra-snappy 100ms cursor check for silky fullscreen MenuBar slide-down/slide-up
  setInterval(() => { syncTopVisibilityInFullscreen(); try { syncBarStates(); } catch { } }, 100);
  setInterval(() => { syncDockPointer(false); try { watchDockEdge(); } catch { } }, 50);

  // Fast 500ms system-info poll so MenuBar hides/restores INSTANTLY when maximizing or restoring any window!
  let sysPollBusy = false;
  setInterval(async () => {
    if (isQuitting || sysPollBusy) return;
    sysPollBusy = true;
    try {
      await pollSystemOnce();
    } catch {
      // 某一轮出错不影响下一轮
    } finally {
      sysPollBusy = false;
    }
  }, 500);

  async function pollSystemOnce() {
    pollTick++;
    if (pollTick % 2 === 0) pinTopAndDockToEdges();
    const sysInfo = await win32.getSystemInfo();
    // 截图遮罩兜底（前台事件漏掉时靠轮询）
    if (sysInfo && typeof sysInfo.isOverlay === 'boolean') setScreenshotOverlay(sysInfo.isOverlay);
    // 遮罩期间什么都不刷新：菜单栏的应用名、Dock 的自动隐藏、全屏判断都保持截图前的样子
    if (overlayActive || (sysInfo && sysInfo.isOverlay)) return;
    keepExternalForeground(sysInfo);
    // 前台窗口的位置（逻辑像素）：程序坞用它判断窗口有没有挡到自己（挡到就让开，和 macOS 自动隐藏一样）
    if (sysInfo && sysInfo.fgRect && sysInfo.foregroundHwnd && genie && !/^(Progman|WorkerW|Shell_TrayWnd|Shell_SecondaryTrayWnd)$/.test(sysInfo.fgClass || '')) {
      try { sysInfo.fgRectDip = genie.toDip(sysInfo.fgRect); } catch { }
    }
    lastSysInfoCache = sysInfo;
    try { stageOnForeground(sysInfo); stageCoverCheck(sysInfo); } catch { } // 要在 fgRectDip 算好之后
    broadcast('system-info', sysInfo);
    try { syncWidgetsDesktop(sysInfo); } catch { }
    // 小组件永远在应用窗口后面：后台启动、没抢到前台的新窗口会被系统排到小组件下面，隔一会儿查一次，有就压回去
    if (pollTick % 3 === 0 && !widgetsEditing) {
      const ww = widgetsWin();
      const wh = ww && ww.isVisible() ? getWinHwnd(ww) : 0;
      if (wh && typeof win32.zBottom === 'function') win32.zBottom(wh, true).catch(() => { });
    }

    // 鼠标离开 Dock 但 Dock 没收到 mouseleave（被启动台等全屏窗口盖住时）：告诉它复原放大和名字标签
    if (windows.dock && !windows.dock.isDestroyed()) {
      const cp = screen.getCursorScreenPoint();
      const db = windows.dock.getBounds();
      // 按整个 Dock 窗口算（放大后的图标会伸到上面去）。只算底下那条会在悬停放大的图标上半截时误判「离开」，
      // Dock 复原→缩回→（有最大化窗口时）自动藏起→又冒出来，来回闪。启动台/调度中心关掉时由它们自己的 hide 事件通知 Dock
      const inDock = cp.x >= db.x && cp.x < db.x + db.width && cp.y >= db.y && cp.y < db.y + db.height;
      if (!inDock && cursorWasInDock) windows.dock.webContents.send('dock-pointer-out');
      cursorWasInDock = inDock;
    }
    // 每 20 秒：壁纸换了没有；桌面图标有没有被菜单栏挡住
    if (pollTick % 10 === 5) refreshWallpaper(); // 5 秒查一次（只读设置，换了才读图）
    if (pollTick % 8 === 5) tidyDesktopIcons(false);
    if (pollTick % 10 === 7) fitFullWindows();
    // 每 3 秒看一眼桌面图标有没有跑到菜单栏底下（被拖上去、被别的软件或「自动排列」排上去）：有就挪下来。
    // 只读位置、没有就不动；被反复排回去会触发 deskFight，停手并提示冲突
    if (pollTick % 6 === 4 && !overlayActive) tidyDesktopIcons(false);
    if (pollTick % 6 === 2 && !overlayActive) measureBarLuma();

    const fsAuto = store.getState().settings.fullscreenAutoHide !== false;
    const fsNow = Boolean(sysInfo && sysInfo.isFullscreen);
    if (fsNow !== lastIsTrueFs) diag.log('fullscreen', { on: fsNow, p: sysInfo && sysInfo.foregroundProcess, max: sysInfo && sysInfo.fgMaximized });
    lastIsTrueFs = fsNow;
    updateFgDisplay(sysInfo);
    if (sysInfo && sysInfo.foregroundHwnd) {
      lastFg = { hwnd: String(sysInfo.foregroundHwnd), rect: sysInfo.fgRect || null };
      // 前台换了别的窗口：之前让下来的窗口回原位
      if (barShift && barShift.hwnd !== lastFg.hwnd && barShift.hwnd !== String(sysInfo.barCoverHwnd || '')) shiftForegroundForBar(false);
    }
    // 最大化的窗口在菜单栏下面（工作区从菜单栏下开始），菜单栏不用让开；只有真全屏才藏
    // 最大化的窗口铺满整屏时（默认），菜单栏和全屏一样自动隐藏
    // 前台是浮层 / 桌面 / 小窗口时，看菜单栏底下实际盖着的窗口（barCoverMax / barCoverFs）：
    // 底下是最大化或全屏的窗口，菜单栏就收起、碰顶边再滑出来（和 macOS 全屏一样），不和窗口的标签栏叠在一起
    lastIsMaxOrFs = Boolean(sysInfo && (sysInfo.isFullscreen || sysInfo.barCoverFs || ((sysInfo.fgMaximized || sysInfo.barCoverMax) && store.getState().settings.maximizeCoversMenubar !== false)));
    syncTopVisibilityInFullscreen();

    // 前台窗口的清晰快照 + 可见区域：用户点窗口自己的「—」时，神奇效果从这里开始
    if (sysInfo && sysInfo.foregroundHwnd && sysInfo.fgRect && sysInfo.fgSnap && genie) {
      const r = sysInfo.fgRect;
      if ((r.right - r.left) > 120 && (r.bottom - r.top) > 100) {
        liveWindowMeta.set(String(sysInfo.foregroundHwnd), { path: sysInfo.fgSnap, rect: genie.toDip(r), t: Date.now() });
        if (sysInfo.foregroundProcess && !/^(explorer|mac ?glass shell)$/i.test(sysInfo.foregroundProcess) && onSomeDisplay(genie.toDip(r))) {
          loadTrayWinMeta();
          const pk = procKey(sysInfo.foregroundProcess);
          const prev = trayWinMeta.get(pk);
          const next = { hwnd: String(sysInfo.foregroundHwnd), path: sysInfo.fgSnap, rect: genie.toDip(r), t: Date.now() };
          trayWinMeta.set(pk, next);
          if (!prev || prev.hwnd !== next.hwnd || prev.path !== next.path) saveTrayWinMetaSoon();
        }
      }
    }

    // Update global macOS Traffic Lights overlay position for active floating window
    const sNow = store.getState().settings || {};
    if (windows.trafficLights && !windows.trafficLights.isDestroyed()) {
      const r = sysInfo && sysInfo.fgRect;
      const validFloating = sNow.trafficLightsEnabled && sysInfo && sysInfo.foregroundHwnd && !sysInfo.isFullscreen && !sysInfo.fgMaximized && r && (r.right - r.left) > 220 && (r.bottom - r.top) > 120;
      if (validFloating) {
        // 按窗口所在的屏换算（副屏缩放和主屏不一样）
        let tl;
        try { tl = screen.screenToDipPoint({ x: r.left, y: r.top }); } catch { const sf = getPrimaryScale(); tl = { x: r.left / sf, y: r.top / sf }; }
        const lx = Math.round(tl.x) + 12 - 16; // 页面左边 / 上边留了阴影的位置
        const ly = Math.round(tl.y) + 8 - 3;
        windows.trafficLights.setBounds({
          x: lx,
          y: ly,
          width: trafficLightsExpanded ? 216 : 92,
          height: trafficLightsExpanded ? 212 : 32,
        });
        if (!windows.trafficLights.isVisible()) windows.trafficLights.showInactive();
      } else if (windows.trafficLights.isVisible()) {
        trafficLightsExpanded = false;
        windows.trafficLights.hide();
      }
    }

    // 全屏时 Dock 窗口不再整个藏掉：由 Dock 自己收到屏幕下面，鼠标碰底边再滑出来（和 macOS 一样）
    if (windows.dock && !windows.dock.isDestroyed() && !windows.dock.isVisible() && !overlayActive) {
      windows.dock.showInactive();
      diag.log('dock-show');
    }

    // 每 1.5 秒刷新一次窗口列表；每 3.5 秒确认一次任务栏还藏着
    if (pollTick % 3 === 1) await refreshWindowList();
    if (pollTick % 7 === 0 && store.getState().settings.hideWindowsTaskbar && !isFullscreenHidden) {
      win32.enforceTaskbarHidden();
    }
    if (pollTick % 4 === 2) checkWorkAreaDrift();
  }

  setInterval(() => {
    if (isQuitting) return;
    if (store.getState().settings.clipboardEnabled && !clipPollBusy) {
      clipPollBusy = true;
      (async () => {
        if (await isSensitiveClipboard()) return;
        const txt = await clip.readText();
        if (txt && txt !== lastClipboardText) {
          lastClipboardText = txt;
          if (store.pushClipboard(txt)) {
            broadcast('state-update', store.getState());
          }
        }
      })().catch(() => { }).finally(() => { clipPollBusy = false; });
    }
    const imported = store.scanTodoInbox();
    if (imported > 0) {
      broadcast('state-update', store.getState());
      if (windows.top && !windows.top.isDestroyed()) {
        sendIslandAlert({
          source: 'inbox',
          title: `已自动导入 ${imported} 条待办`,
          body: '来自 todo-inbox/',
        });
      }
    }
  }, 2000);

  // 灵动岛：下载完成 / 剪贴板图片 / 麦克风摄像头在用（services/island-feeds.js）
  try {
    islandFeeds = require('./services/island-feeds').start({
      app, clip, nativeImage,
      isQuitting: () => isQuitting,
      clipboardAllowed: () => store.getState().settings.clipboardEnabled !== false,
      clipSeq: process.platform === 'win32' ? () => win32.hubClipSeq() : null,
      send: (ch, data) => { if (windows.top && !windows.top.isDestroyed()) windows.top.webContents.send(ch, data); },
    });
  } catch { islandFeeds = null; }
  try {
    hubSvc = require('./services/hub-service').create({
      app, clip, nativeImage, dialog: require('electron').dialog, net: require('electron').net, win32,
      sensitive: () => isSensitiveClipboard(),
      send: (ch, data) => { if (windows.top && !windows.top.isDestroyed()) windows.top.webContents.send(ch, data); },
    });
    global.__mgHub = hubSvc; // 调试用（主进程里可以直接看中枢的状态）
    try {
      mailSvc = require('./services/mail-service').create({
        app, safeStorage: require('electron').safeStorage,
        send: (ch, data) => { if (windows.top && !windows.top.isDestroyed()) windows.top.webContents.send(ch, data); },
      });
    } catch { mailSvc = null; }
    try {
      aiSvc = require('./services/ai-quota-service').create({
        app, safeStorage: require('electron').safeStorage, net: require('electron').net,
        bridgeExe: process.platform === 'win32' ? path.join(__dirname, 'services', 'win32-bridge.exe') : '',
      });
    } catch { aiSvc = null; }
    try {
      assistSvc = require('./services/ai-assist-service').create({
        app, safeStorage: require('electron').safeStorage, net: require('electron').net, powerMonitor: require('electron').powerMonitor,
      });
    } catch { assistSvc = null; }
    try {
      calSvc = require('./services/cal-sync-service').create({ app, safeStorage: require('electron').safeStorage, net: require('electron').net });
      calSvc.start((ch, data) => { if (windows.top && !windows.top.isDestroyed()) windows.top.webContents.send(ch, data); });
    } catch { calSvc = null; }
    setTimeout(() => { try { hubSvc.clipStart(); } catch { } }, 3000);
  } catch { hubSvc = null; }
  // 灵动岛的小提示：大写锁定、输入法中英文、网络断开 / 连上
  const sendTop = (ch, data) => { if (windows.top && !windows.top.isDestroyed()) windows.top.webContents.send(ch, data); };
  if (win32.setKeyStateHandler) win32.setKeyStateHandler((m) => sendTop('hub-key', m));
  startNetWatch((m) => sendTop('hub-net', m));

  refreshInstalledApps(0).then(() => resolveBrowserPin());
  setTimeout(checkConflicts, 15000);
  setTimeout(() => refreshLoginItems(), 20000); // 程序坞菜单「登录时打开」的勾：先在后台读好
  if (process.platform === 'win32') startHotCorners();
  setTimeout(() => warmMissionControl(), 12000); // 调度中心第一次打开不卡
  setTimeout(() => warmLaunchpad(), 15000); // 启动台第一次打开不卡
  setInterval(checkConflicts, 5 * 60 * 1000);

  // Refresh local files index for Spotlight
  cachedLocalFiles = win32.scanLocalFiles();
  setInterval(() => {
    if (!isQuitting) cachedLocalFiles = win32.scanLocalFiles();
  }, 60000);

  // Poll WinRT SMTC Now Playing & background tray apps (WeChat, Clash, etc.) every 2.8s
  let mediaPollBusy = false;
  setInterval(async () => {
    if (isQuitting || mediaPollBusy) return;
    mediaPollBusy = true;
    try {
      await pollMediaOnce();
    } catch {
      // ignore
    } finally {
      mediaPollBusy = false;
    }
  }, 4000);

  // 正在播放的来源是音乐还是视频（照 iPhone 灵动岛：音乐给封面卡片；抖音、B 站、浏览器里的视频这类在前台不显示，
  // 切到后台还在出声时灵动岛只显示一条细声波，点一下回到它；小组件只显示音乐）
  const MUSIC_APP_RE = /(cloudmusic|qqmusic|spotify|kugou|kwmusic|applemusic|foobar2000|musicbee|aimp|itunes|lx-?music|listen1|yesplaymusic|qishui|soda ?music|tidal|deezer|amazonmusic|ytmusic|youtube ?music|ximalaya|lizhi|qingting|cider|winamp|dopamine|musicfree|huahuo|motrix-?music|neteasemusic)/i;
  const VIDEO_APP_RE = /(抖音|哔哩|快手|爱奇艺|腾讯视频|优酷|芒果|西瓜视频|虎牙|斗鱼|迅雷|douyin|aweme|bilibili|iqiyi|qiyi|qqlive|tencentvideo|youku|mgtv|kuaishou|xigua|huya|douyu|potplayer|vlc|mpc-hc|mpc-be|\bmpv\b|kmplayer|baofeng|thunder|xunlei|msedge|chrome|firefox|opera|brave|vivaldi|360se|360chrome|qqbrowser|sogouexplorer|2345explorer|liebao|quark|\barc\b|\bzen\b|movies ?tv|zunevideo|wmplayer|netflix|disney|primevideo)/i;
  function mediaKind(np) {
    const id = String(np.appId || '');
    if (MUSIC_APP_RE.test(id)) return 'music';
    // 浏览器里的 YouTube Music、网页版网易云这类会给专辑名
    if (VIDEO_APP_RE.test(id)) return np.album ? 'music' : 'video';
    // 不认识的软件：有专辑名、或有歌手且不超过 15 分钟 → 当音乐；别的当视频
    if (np.album) return 'music';
    if (np.artist && Number(np.duration) > 0 && Number(np.duration) <= 900) return 'music';
    return 'video';
  }

  async function pollMediaOnce() {
    // 托盘宿主在工作时托盘应用来自真托盘图标（startMenubarTrayHost 里广播），不再按进程猜
    const trayHostOn = win32.trayHostActive();
    const [np, trayApps] = await Promise.all([win32.getNowPlaying(), trayHostOn ? null : win32.listTrayApps()]);
    if (np && np.hasSession) {
      np.kind = mediaKind(np);
      np.srcBase = String(np.appId || '').replace(/^.*[\\/!]/, '').replace(/\.exe$/i, '').replace(/_[a-z0-9]{10,}$/i, '').toLowerCase();
    }
    const prevKey = `${lastNowPlaying.hasSession}|${lastNowPlaying.isPlaying}|${lastNowPlaying.title}|${lastNowPlaying.artist}|${lastNowPlaying.thumbnailPath}|${lastNowPlaying.kind}`;
    const nextKey = `${np.hasSession}|${np.isPlaying}|${np.title}|${np.artist}|${np.thumbnailPath}|${np.kind}`;
    // 灵动岛进度条：按收到时间推算进度，和实际差 3 秒以上（拖动 / 跳转）也要广播
    np.posAt = Date.now();
    const posNow = (x) => (Number(x.position) || 0) + (x.isPlaying && x.posAt ? (Date.now() - x.posAt) / 1000 : 0);
    const seeked = np.duration > 0 && lastNowPlaying.duration > 0 && Math.abs(posNow(np) - posNow(lastNowPlaying)) > 3;
    if (prevKey !== nextKey || seeked) {
      const trackChanged = np.title !== lastNowPlaying.title || np.artist !== lastNowPlaying.artist;
      lastNowPlaying = np;
      broadcast('media-update', np);
      if (trackChanged && np.hasSession && np.title && np.kind !== 'video') { // 视频没有歌词，不去查
        lyricsService.getLyricsForTrack(np.title, np.artist).then((lines) => {
          // 歌词下载慢时，可能已经切到下一首了，别用上一首的歌词覆盖
          if (lastNowPlaying.title !== np.title || lastNowPlaying.artist !== np.artist) return;
          currentLyrics = { title: np.title, artist: np.artist || '', lines, startedAt: Date.now() };
          broadcast('lyrics-update', currentLyrics);
        });
      } else if (!np.hasSession) {
        currentLyrics = { title: '', artist: '', lines: [], startedAt: 0 };
        broadcast('lyrics-update', currentLyrics);
      }
    }
    if (!trayHostOn && trayApps) broadcast('tray-apps-update', trayApps);
  }
}

// 记下 Windows 任务栏原本占的位置，退出 / 显示任务栏时按原样恢复（Win10 是 40，Win11 是 48，也可能在顶部）
function captureNativeTaskbarInsets() {
  try {
    const d = screen.getPrimaryDisplay();
    const top = d.workArea.y - d.bounds.y;
    const bottom = d.bounds.y + d.bounds.height - (d.workArea.y + d.workArea.height);
    const looksNative = (top >= 24 && top <= 120 && bottom === 0) || (bottom >= 24 && bottom <= 120 && top === 0);
    if (looksNative) {
      store.updateSettings({ nativeTaskbarInsets: { top, bottom } });
      win32.setNativeInsets({ top, bottom });
    } else if (store.getState().settings.nativeTaskbarInsets) {
      win32.setNativeInsets(store.getState().settings.nativeTaskbarInsets);
    }
  } catch {
    // ignore
  }
}

// 刷新窗口列表并广播给 Dock / 菜单栏。最小化、还原后会立刻调一次，不用等下一轮
let windowListBusy = false;
let windowListAgain = false;
// 程序坞右边的「最小化窗口」只放 MacGlass 开着时最小化的（和 macOS 一样）。
// 装好 / 启动之前就已经最小化着的旧窗口不往上堆（以前一装上，右边就排满资源管理器、终端、记事本，像是自动打开了一堆窗口）。
// 记到文件里：MacGlass 重启（更新）后，之前最小化进去的还在；电脑重启后清空
const dockMinSeen = new Map(); // hwnd -> 上一次看到时是不是最小化
let dockMinSet = null;
let dockMinSaveTimer = null;
const DOCK_MIN_FILE = () => path.join(app.getPath('userData'), 'dock-minimized.json');
const bootStamp = () => Math.round((Date.now() / 1000 - require('os').uptime()) / 120);
function loadDockMin() {
  dockMinSet = new Set();
  try {
    const j = JSON.parse(fs.readFileSync(DOCK_MIN_FILE(), 'utf8'));
    if (j && j.boot === bootStamp() && Array.isArray(j.hwnds)) j.hwnds.forEach((h) => dockMinSet.add(String(h)));
  } catch { }
}
function saveDockMinSoon() {
  clearTimeout(dockMinSaveTimer);
  dockMinSaveTimer = setTimeout(() => {
    try { fs.writeFileSync(DOCK_MIN_FILE(), JSON.stringify({ boot: bootStamp(), hwnds: [...(dockMinSet || [])] })); } catch { }
  }, 800);
}
function markDockMin(hwnd) {
  if (!dockMinSet) loadDockMin();
  const k = String(hwnd);
  if (!dockMinSet.has(k)) { dockMinSet.add(k); saveDockMinSoon(); }
}
// 用窗口自己的 ✕ 「关」到后台的窗口（系统看来是最小化）：不算最小化，不进程序坞右边
const closedToBg = new Set();
function markClosedToBackground(hwnd) {
  const k = String(hwnd);
  closedToBg.add(k);
  if (dockMinSet && dockMinSet.delete(k)) saveDockMinSoon();
}
// 最小化那一刻鼠标在窗口右上角关闭按钮的位置上（所有软件的关闭按钮都在最右边：右边 56、上边 56 以内，DIP）
function minimizedByCloseButton(hwnd, meta) {
  try {
    const k = String(hwnd);
    let r = null;
    const si = lastSysInfoCache;
    if (si && String(si.foregroundHwnd) === k && si.fgRectDip) r = si.fgRectDip;
    else if (lastExternalFg && lastExternalFg.f && String(lastExternalFg.f.foregroundHwnd) === k && lastExternalFg.f.fgRectDip) r = lastExternalFg.f.fgRectDip;
    else if (meta && meta.rect && Date.now() - (meta.t || 0) < 15000) r = meta.rect;
    if (!r) return false;
    const x = r.x != null ? r.x : r.left, y = r.y != null ? r.y : r.top;
    const w = r.width != null ? r.width : r.right - r.left;
    if (!(w > 120)) return false;
    const c = screen.getCursorScreenPoint();
    return c.x >= x + w - 56 && c.x <= x + w + 2 && c.y >= y - 2 && c.y <= y + 56;
  } catch { return false; }
}

function tagDockMin(winList) {
  if (!dockMinSet) loadDockMin();
  let changed = false;
  const alive = new Set();
  for (const w of winList) {
    if (!w || !w.hwnd) continue;
    const k = String(w.hwnd);
    alive.add(k);
    const was = dockMinSeen.get(k);
    if (w.isMinimized && closedToBg.has(k)) {
      if (dockMinSet.delete(k)) changed = true;
    } else if (w.isMinimized) {
      if (was === false && !dockMinSet.has(k)) { dockMinSet.add(k); changed = true; }
    } else {
      closedToBg.delete(k);
      if (dockMinSet.has(k)) { dockMinSet.delete(k); changed = true; }
    }
    dockMinSeen.set(k, Boolean(w.isMinimized));
    w.dockMin = Boolean(w.isMinimized && dockMinSet.has(k));
  }
  for (const k of [...dockMinSeen.keys()]) if (!alive.has(k)) dockMinSeen.delete(k);
  for (const k of [...closedToBg]) if (!alive.has(k)) closedToBg.delete(k);
  for (const k of [...dockMinSet]) if (!alive.has(k)) { dockMinSet.delete(k); changed = true; }
  if (changed) saveDockMinSoon();
}

// 窗口的应用名：程序文件里的描述就是进程名（douyin、Weixin、Feishu）时，换成开始菜单快捷方式的名字（抖音、微信、飞书）；
// 没有快捷方式就用像名字的窗口标题。对所有软件同一套规则
let shortcutNameCacheSrc = null;
let shortcutIdx = { byPath: new Map(), byBase: new Map(), byDir: new Map() };
const GENERIC_DIR = /^(bin|bin64|x64|x86|app|apps|current|resources|program files( \(x86\))?|programs|windows|system32|syswow64|common files|microsoft|local|roaming|appdata|users|[a-z]:|v?\d+(\.\d+)+|tray|常用软件|软件|应用|tools|software)$/i;
function shortcutIndex() {
  if (shortcutNameCacheSrc === cachedInstalledApps) return shortcutIdx;
  shortcutNameCacheSrc = cachedInstalledApps;
  const byPath = new Map(), baseCount = new Map(), byBase = new Map(), byDir = new Map();
  const put = (m, k, name) => { const prev = m.get(k); if (!prev || name.length < prev.length) m.set(k, name); };
  for (const a of cachedInstalledApps || []) {
    const t = String((a && a.target) || '').toLowerCase();
    if (!/\.exe$/.test(t) || !a.name || a.kind === 'hidden' || a.group === 'other') continue;
    put(byPath, t, a.name);
    const parts = t.split('\\');
    const base = parts[parts.length - 1];
    baseCount.set(base, (baseCount.get(base) || 0) + 1);
    put(byBase, base, a.name);
    const dir = parts[parts.length - 2] || '';
    if (dir && !GENERIC_DIR.test(dir)) put(byDir, dir, a.name);
  }
  for (const [b, n] of baseCount) if (n > 1) byBase.delete(b); // 同名程序文件不止一个（launcher.exe 之类）就不按文件名认
  shortcutIdx = { byPath, byBase, byDir };
  return shortcutIdx;
}
// 开始菜单里这个程序的名字：完整路径 → 程序文件名 → 安装文件夹名（快捷方式和运行的路径可能不一样：盘符映射、软链接、版本子目录）
function shortcutNameFor(exePath) {
  const p = String(exePath || '').toLowerCase();
  if (!p) return '';
  const idx = shortcutIndex();
  if (idx.byPath.has(p)) return idx.byPath.get(p);
  const parts = p.split('\\');
  const base = parts[parts.length - 1];
  if (idx.byBase.has(base)) return idx.byBase.get(base);
  for (let i = parts.length - 2; i >= 1; i--) {
    if (GENERIC_DIR.test(parts[i])) continue;
    if (idx.byDir.has(parts[i])) return idx.byDir.get(parts[i]);
  }
  return '';
}
const THUMB_EXT = /\.(png|jpe?g|gif|webp|bmp|heic|heif|avif|tiff?|ico|psd|svg|mp4|mov|mkv|avi|wmv|webm|m4v|pdf)$/i;
const IMAGE_FILE_EXT = /\.(png|jpe?g|gif|webp|bmp|heic|heif|avif|tiff?|ico|psd|svg)$/i;

// ---------- Dock 默认的「浏览器」：换成系统默认浏览器（Edge / Chrome / Firefox…）自己的图标和名字 ----------
// 以前是一个 Safari 样子的图标，Windows 上没有 Safari，看着像装了个别的浏览器
function regQuery(key, value) {
  return new Promise((resolve) => {
    const args = ['query', key].concat(value ? ['/v', value] : ['/ve']);
    require('child_process').execFile('reg', args, { windowsHide: true, timeout: 4000 }, (err, out) => {
      if (err || !out) return resolve('');
      const line = String(out).split(/\r?\n/).find((l) => /REG_(SZ|EXPAND_SZ)/.test(l));
      resolve(line ? line.replace(/^.*?REG_(?:EXPAND_)?SZ\s+/, '').trim() : '');
    });
  });
}
async function defaultBrowserExe() {
  let prog = await regQuery('HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', 'ProgId');
  if (!prog) prog = await regQuery('HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice', 'ProgId');
  let cmd = prog ? await regQuery(`HKCR\\${prog}\\shell\\open\\command`, '') : '';
  let exe = (cmd.match(/^"([^"]+\.exe)"/i) || cmd.match(/^([^\s]+\.exe)/i) || [])[1] || '';
  if (!exe || !fs.existsSync(exe)) {
    for (const p of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]) {
      const e = p && path.join(p, 'Microsoft', 'Edge', 'Application', 'msedge.exe');
      if (e && fs.existsSync(e)) { exe = e; break; }
    }
  }
  return exe && fs.existsSync(exe) ? exe : '';
}
async function resolveBrowserPin() {
  try {
    const pin = (store.getState().pinnedApps || []).find((a) => a.id === 'browser' && a.icon === 'browser');
    if (!pin) return;
    const exe = await defaultBrowserExe();
    if (!exe) return;
    const base = path.basename(exe, '.exe').toLowerCase();
    const KNOWN = { msedge: 'Microsoft Edge', chrome: 'Google Chrome', firefox: 'Firefox', brave: 'Brave', opera: 'Opera', vivaldi: 'Vivaldi', '360se': '360安全浏览器', '360chrome': '360极速浏览器', qqbrowser: 'QQ浏览器', sogouexplorer: '搜狗浏览器' };
    await refreshInstalledApps(60 * 60 * 1000).catch(() => null);
    const name = shortcutNameFor(exe) || KNOWN[base] || path.basename(exe, '.exe');
    const ico = await win32.extractIcon(exe).catch(() => null);
    store.updatePinnedApp('browser', { name, target: exe, processMatch: base, icon: '', iconPath: (ico && ico.iconPath) || '', iconDataUrl: (ico && !ico.iconPath && ico.iconDataUrl) || '' });
    broadcast('state-update', store.getState());
  } catch { }
}

// ---------- 登录时打开（程序坞右键 选项 ▸ 登录时打开） ----------
// 读写 Windows 真正的开机启动项：注册表 Run、「启动」文件夹；开关记在 StartupApproved（和任务管理器的「启动应用」一样，关掉能再开）
let loginItemsCache = { at: 0, list: [] };
let loginItemsBusy = null;
function runLoginScript(args) {
  const script = path.join(__dirname, 'services', 'login-items.ps1');
  return new Promise((resolve) => require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args],
    { windowsHide: true, timeout: 20000, maxBuffer: 4 * 1024 * 1024 }, (e, o) => {
      let list = null;
      try { list = JSON.parse(String(o || '').trim() || 'null'); } catch { }
      if (list && !Array.isArray(list)) list = [list];
      resolve(Array.isArray(list) ? list : null);
    }));
}
function refreshLoginItems() {
  if (process.platform !== 'win32') return Promise.resolve(loginItemsCache.list);
  if (loginItemsBusy) return loginItemsBusy;
  loginItemsBusy = runLoginScript(['-mode', 'list']).then((list) => {
    if (list) loginItemsCache = { at: Date.now(), list };
    return loginItemsCache.list;
  }).finally(() => { loginItemsBusy = null; });
  return loginItemsBusy;
}
// 页面要的：开着的开机启动程序（exe 路径小写）。先给缓存，旧了后台刷新
function loginEnabledExes() {
  if (Date.now() - loginItemsCache.at > 20000) refreshLoginItems();
  return loginItemsCache.list.filter((x) => x && x.on && x.exe).map((x) => String(x.exe).toLowerCase());
}
function exeForLogin(target) {
  let exe = String(target || '');
  try { if (/\.lnk$/i.test(exe)) { const l = shell.readShortcutLink(exe); if (l && l.target) exe = l.target; } } catch { }
  return /^[a-z]:[\\/].*\.exe$/i.test(exe) ? exe : '';
}
async function setLoginItem(target, on, name) {
  const exe = exeForLogin(target);
  if (!exe) return { ok: false, reason: 'noexe' };
  const safeName = String(name || path.basename(exe, '.exe')).replace(/[\\/:*?"<>|]/g, ' ').trim() || 'App';
  const list = await runLoginScript(['-mode', 'set', '-exe', exe, '-on', on ? '1' : '0', '-name', safeName]);
  if (list) loginItemsCache = { at: Date.now(), list };
  const mine = (list || []).filter((x) => x && String(x.exe || '').toLowerCase() === exe.toLowerCase());
  const nowOn = mine.some((x) => x.on);
  if (nowOn) noStartupDelay(); // 登录时打开的软件：开机不再等 10 秒
  if (nowOn === Boolean(on)) return { ok: true, on: nowOn };
  // 没改成：给所有用户设的开机启动要管理员权限。告诉用户是什么、去哪改
  const where = '任务管理器 →「启动应用」';
  const body = mine.some((x) => x.scope === 'machine')
    ? `「${safeName}」的开机启动是给这台电脑所有用户设的，要管理员权限才能改。请在 ${where} 里${on ? '启用' : '禁用'}它。`
    : `没能${on ? '打开' : '关闭'}「${safeName}」的开机启动。可以在 ${where} 里手动改。`;
  try {
    const alert = store.pushAlert({ source: 'MacGlass', title: '登录时打开没有改成', body });
    sendIslandAlert(alert);
    broadcast('state-update', store.getState());
  } catch { }
  return { ok: false, on: nowOn, reason: 'denied' };
}

// ---------- 卸载应用（启动台右键） ----------
let uninstallRegCache = null;
// 两个名字是不是同一个软件：'eq' 去掉版本号、括号、位数和标点后完全一样；'contain' 一个包含另一个且长度差不多；否则 false。
// 不看「第一个词一样」：NVIDIA App 和 NVIDIA 图形驱动程序、Python 和 Python Launcher 都不是同一个
function sameAppName(a, b) {
  const clean = (t) => String(t || '').toLowerCase()
    .replace(/\(.*?\)|（.*?）|\bv?\d+(\.\d+)+\S*|版本\s*\S+|x64|x86|64[- ]?bit|32[- ]?bit|64 位|32 位/g, ' ')
    .replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
  const x = clean(a);
  const y = clean(b);
  if (x.length < 2 || y.length < 2) return false;
  if (x === y) return 'eq';
  if ((x.includes(y) || y.includes(x)) && Math.min(x.length, y.length) / Math.max(x.length, y.length) >= 0.6) return 'contain';
  return false;
}
// dry：只说会用哪个卸载程序，不运行（测试用，global.__mgUninstall）
async function uninstallApp(target, name, dry = false) {
  const openSettings = () => { if (!dry) shell.openExternal('ms-settings:appsfeatures').catch(() => { }); return { ok: true, how: 'settings' }; };
  if (process.platform !== 'win32' || !target) return openSettings();
  let exe = target;
  try { if (/\.lnk$/i.test(exe)) { const l = shell.readShortcutLink(exe); if (l && l.target) exe = l.target; } } catch { }
  if (/^shell:|^ms-|^steam:|^[a-z]+:\/\//i.test(exe) && !/^[a-z]:[\\/]/i.test(exe)) return openSettings();
  const norm = (p) => String(p || '').replace(/^"|"$/g, '').replace(/,\s*-?\d+$/, '').replace(/^"|"$/g, '').trim().toLowerCase();
  const exeL = norm(exe);
  const exeDir = path.dirname(exeL);
  // 读三处登记（本机 64 位、32 位、当前用户），一次 PowerShell 读完
  const ps = "$ErrorActionPreference='SilentlyContinue'; $all = foreach ($r in 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall') { Get-ChildItem $r | ForEach-Object { $p = Get-ItemProperty $_.PSPath; if ($p.UninstallString -and $p.DisplayName -and -not $p.SystemComponent) { [pscustomobject]@{ n = $p.DisplayName; u = $p.UninstallString; i = $p.DisplayIcon; l = $p.InstallLocation } } } }; @($all) | ConvertTo-Json -Compress";
  let list = uninstallRegCache && Date.now() - uninstallRegCache.at < 60000 ? uninstallRegCache.list : null;
  if (!list) {
    const out = await new Promise((resolve) => require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${ps}`], { windowsHide: true, timeout: 15000, maxBuffer: 16 * 1024 * 1024 }, (e, o) => resolve(e ? '' : String(o))));
    list = [];
    try { list = JSON.parse(out); if (!Array.isArray(list)) list = [list]; } catch { }
    if (list.length) uninstallRegCache = { at: Date.now(), list };
  }
  const nameL = name.trim().toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const it of list) {
    if (!it || !it.u) continue;
    let sc = 0;
    const ico = norm(it.i);
    const loc = norm(it.l).replace(/[\\/]+$/, '');
    // 安全第一：只有登记的图标就是这个程序、或名字对得上，才运行它的卸载程序。
    // 只是目录对上不算——好几个软件可能装在同一个文件夹（实测 CC Switch 和 Clash Verge 都在「常用软件」里），
    // 跑错卸载程序会卸掉别的软件；拿不准时打开 Windows「已安装的应用」让用户自己点
    const same = sameAppName(name, it.n);
    const near = (loc && loc.length > 3 && (exeDir === loc || exeDir.startsWith(loc + '\\'))) || (ico && path.dirname(ico) === exeDir);
    if (ico && ico === exeL) sc = 100;
    else if (same && near) sc = 90;
    else if (same === 'eq') sc = 75; // 名字一样（版本号不算），装在别处也认
    if (sc > bestScore) { bestScore = sc; best = it; }
  }
  if (!best) return openSettings();
  if (dry) return { ok: true, how: 'uninstaller', match: best.n, score: bestScore };
  diag.log('uninstall-app', { name, score: bestScore });
  try {
    const cmd = String(best.u).trim();
    const msi = /msiexec(\.exe)?\s+\/[ix]\s*(\{[0-9a-f-]+\})/i.exec(cmd);
    if (msi) require('child_process').spawn('msiexec.exe', ['/x', msi[2]], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
    else require('child_process').spawn(cmd, { shell: true, detached: true, stdio: 'ignore', windowsHide: false }).unref();
    return { ok: true, how: 'uninstaller' };
  } catch {
    return openSettings();
  }
}

global.__mgUninstall = uninstallApp;

// ---------- 启动台 / 聚焦搜索的应用清单 ----------
// 开始菜单、商店、.url、桌面、Steam、已安装的应用（bridge 收）+ 用过的软件（这里记）。打开启动台时清单旧了就后台重读，读完推给页面
let installedAppsAt = 0;
let installedAppsBusy = null;
function refreshInstalledApps(maxAgeMs) {
  if (installedAppsBusy) return installedAppsBusy;
  if (cachedInstalledApps.length && Date.now() - installedAppsAt < maxAgeMs) return Promise.resolve(cachedInstalledApps);
  installedAppsBusy = win32.listInstalledApps(seenAppsRaw()).then((apps) => {
    if (Array.isArray(apps) && apps.length) {
      // MacGlass 自己：exe 里带的是安装时的旧图标（软件内更新换不了 exe），用程序里现在的图标
      const selfIcon = path.join(__dirname, 'renderer', 'assets', 'app-icon.png');
      const exe = path.resolve(process.execPath).toLowerCase();
      if (fs.existsSync(selfIcon)) {
        for (const a of apps) {
          const t = String(a.target || a.path || '');
          const isSelf = (t && path.resolve(t).toLowerCase() === exe) || /^mac ?glass( shell)?$/i.test(String(a.name || '').trim()) || /[\\/]mac ?glass[^\\/]*\.(exe|bat)$/i.test(t);
          if (isSelf) { a.iconPath = selfIcon; a.iconDataUrl = ''; }
        }
      }
      const changed = JSON.stringify(apps.map((a) => a.id)) !== JSON.stringify(cachedInstalledApps.map((a) => a.id));
      cachedInstalledApps = apps;
      installedAppsAt = Date.now();
      if (changed && windows.launchpad && !windows.launchpad.isDestroyed()) windows.launchpad.webContents.send('installed-apps-update', apps);
    }
    return cachedInstalledApps;
  }).catch(() => cachedInstalledApps).finally(() => { installedAppsBusy = null; });
  return installedAppsBusy;
}
// 用过的软件（解压就能用的绿色软件没有开始菜单快捷方式，也没登记在「已安装的应用」里）：
// 出现过正常窗口的程序记下来，下次启动台里也有、也能搜到。系统目录里的、MacGlass 自己的不记
let seenApps = null;
let seenAppsSaveTimer = null;
const SEEN_FILE = () => path.join(app.getPath('userData'), 'seen-apps.json');
function loadSeenApps() {
  seenApps = new Map();
  try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(SEEN_FILE(), 'utf8')) || {})) seenApps.set(k, v); } catch { }
}
function noteSeenApps(list) {
  if (!seenApps) loadSeenApps();
  let changed = false;
  for (const w of list || []) {
    const exe = String((w && w.exePath) || '');
    if (!/\.exe$/i.test(exe) || /^[a-z]:\\windows\\/i.test(exe) || /\\windowsapps\\/i.test(exe)) continue;
    if (/^(explorer|applicationframehost|mac ?glass shell|electron|win32-bridge|dwm|searchhost|shellexperiencehost)$/i.test(String(w.processName || ''))) continue;
    if (exe.toLowerCase() === process.execPath.toLowerCase()) continue;
    const k = exe.toLowerCase();
    const name = String(w.appName || w.processName || '').trim();
    const prev = seenApps.get(k);
    if (prev && prev.name === name) continue;
    seenApps.set(k, { exe, name, at: Date.now() });
    changed = true;
  }
  if (!changed) return;
  // 最多记 400 个，太久没用的先丢
  if (seenApps.size > 400) [...seenApps.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, seenApps.size - 400).forEach(([k]) => seenApps.delete(k));
  clearTimeout(seenAppsSaveTimer);
  seenAppsSaveTimer = setTimeout(() => { try { fs.writeFileSync(SEEN_FILE(), JSON.stringify(Object.fromEntries(seenApps))); } catch { } }, 3000);
}
function seenAppsRaw() {
  if (!seenApps) loadSeenApps();
  return [...seenApps.values()].filter((v) => v && v.name && fs.existsSync(v.exe)).map((v) => ({ name: v.name, path: v.exe, target: v.exe, args: '', folder: '', source: 'seen' }));
}

// 给人看的应用名（Dock、强制退出、托盘列表…）：名字就是进程名、或者是一长句说明时，换成开始菜单里的名字，没有就去掉说明和后缀
function appDisplayName(name, proc, exePath) {
  const n = String(name || '').trim();
  const p = String(proc || '').trim();
  const raw = !n || n.toLowerCase() === p.toLowerCase() || n.toLowerCase() === `${p.toLowerCase()}.exe`;
  if (!raw && n.length <= 16 && !/[，,（(—–]/.test(n)) return n;
  const byShortcut = exePath ? shortcutNameFor(exePath) : '';
  if (byShortcut) return byShortcut;
  let t = (n || p).split(/[，,（(—–\n]|\s-\s/)[0].trim();
  t = t.replace(/\s*(服务程序|后台服务|托盘程序|托盘|助手程序|系统托盘|tray( app)?|helper|service|daemon|agent|launcher|systray)$/i, '').trim();
  t = t.replace(/[_\-\s]+(tray|helper|service|daemon|agent)$/i, '').trim();
  return t || n || p;
}

function fixWindowAppNames(list) {
  for (const w of list || []) {
    if (!w) continue;
    const proc = String(w.processName || '').toLowerCase();
    const raw = !w.appName || String(w.appName).toLowerCase() === proc || String(w.appName).toLowerCase() === `${proc}.exe`;
    if (!raw) continue;
    const byShortcut = shortcutNameFor(w.exePath);
    // 没有快捷方式：用窗口标题里像名字的那段（「抖音-记录美好生活」→「抖音」）
    // 「文档 - 应用」这种带空格的分隔：应用名在最后；「抖音-记录美好生活」这种不带空格的：名字在前面
    const t0 = String(w.title || '').trim();
    const title = /\s[-–—|]\s/.test(t0) ? t0.split(/\s[-–—|]\s/).pop() : t0.split(/[-–—|·]/)[0];
    const titleLike = title && title.length <= 12 && !/[\\/:*?"<>]|\.\w{2,4}$/.test(title) ? title : '';
    const better = byShortcut || titleLike;
    if (better) w.appName = better;
  }
  return list;
}

async function refreshWindowList() {
  if (windowListBusy) {
    windowListAgain = true;
    return;
  }
  windowListBusy = true;
  try {
    const winList = await win32.listWindows();
    if (Array.isArray(winList)) {
      // 正在补截图的窗口（在屏幕外还原了一下）：照样算最小化，程序坞上的格子不闪
      if (minSnapping.size) winList.forEach((w) => { if (w && minSnapping.has(String(w.hwnd))) w.isMinimized = true; });
      const alive = new Set(winList.map((w) => String(w && w.hwnd)));
      windowMinimized.clear();
      winList.forEach((w) => { if (w && w.hwnd) windowMinimized.set(String(w.hwnd), Boolean(w.isMinimized)); });
      // 已关闭窗口的快照和位置信息不能一直攒着
      for (const k of liveWindowMeta.keys()) if (!alive.has(k)) liveWindowMeta.delete(k);
      if (genie) genie.prune(alive);
      try { tagDockMin(winList); } catch { }
      try { fixWindowAppNames(winList); } catch { }
      try { noteSeenApps(winList); } catch { }
      mcWindowCache = winList;
      broadcast('windows-update', winList);
    }
  } catch {
    // ignore
  } finally {
    windowListBusy = false;
    if (windowListAgain) {
      windowListAgain = false;
      setTimeout(refreshWindowList, 0);
    }
  }
}

// ---------- 软件更新：下载 → 校验 → MacGlass 自己把文件盖上去 → 记下结果 → 重启；下次启动告诉用户装没装上 ----------
const UPDATE_RESULT = () => path.join(app.getPath('userData'), 'update-result.json');
let updateBusy = false;

function sendUpdateProgress(prog) {
  if (windows.settings && !windows.settings.isDestroyed()) windows.settings.webContents.send('update-progress', prog);
}

function updateLog(msg) {
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'update-log.txt'), `${new Date().toISOString()} ${msg}\n`); } catch { }
  try { diag.log('update', msg); } catch { }
}

function withTimeout(promise, ms, what) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what}超时`)), ms))]);
}

async function runUpdate(manifest) {
  if (updateBusy) return { ok: false, error: '正在更新中' };
  updateBusy = true;
  updateLog('start');
  const from = updater.getCurrentVersion();
  try {
    const check = await withTimeout(updater.checkForUpdates(), 30000, '检查更新'); // 以服务器为准，不信任界面传来的清单
    if (!check.ok) throw new Error(check.error);
    if (!check.hasUpdate) return { ok: false, error: `已经是最新版本 v${check.currentVersion}` };
    updateLog(`download ${check.manifest.version}`);
    const dl = await withTimeout(updater.downloadUpdatePackage(check.manifest, '', sendUpdateProgress), 5 * 60 * 1000, '下载');
    sendUpdateProgress({ stage: 'installing', percent: 100 });
    updateLog('downloaded, stopping helpers');
    // 先停掉会占用 win32-bridge.exe 的常驻进程
    win32.stopQuickLookDaemon();
    win32.stopDesktopMouse();
    win32.stopSmtcReader();
    try { await withTimeout(win32.stopTrayHost(), 3000, '停止托盘'); } catch { }
    win32.stopMacKeys();
    if (genie) genie.shutdown();
    await new Promise((r) => setTimeout(r, 400));
    updateLog('installing');
    const res = updater.installUpdate(dl.zipPath, check.manifest.version);
    updateLog(`installed ${res.mode} ${res.version}`);
    fs.writeFileSync(UPDATE_RESULT(), JSON.stringify({ from, to: res.version, notes: check.manifest.notes || '', at: Date.now() }));
    try { fs.unlinkSync(dl.zipPath); } catch { }
    sendUpdateProgress({ stage: 'restarting', percent: 100, version: res.version });
    if (res.mode === 'elevated') {
      updater.launchElevatedCopy(res.stageDir);
      setTimeout(() => quitCleanly(), 500);
    } else {
      setTimeout(() => quitCleanly({ relaunch: true }), 500);
    }
    return { ok: true, version: res.version };
  } catch (err) {
    updateLog(`failed: ${err && err.message}`);
    // 没装上：把 bridge 常驻进程重新拉起来，继续用旧版本
    if (!isQuitting && store) {
        syncQuickLookDaemon();
        syncDesktopMouse();
      if (genie) genie.syncSystemAnimation();
    }
    return { ok: false, error: err && err.message ? err.message : '更新失败' };
  } finally {
    updateBusy = false;
  }
}

// 启动时：报告上次更新的结果
function reportUpdateResult() {
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(UPDATE_RESULT(), 'utf8')); } catch { return; }
  try { fs.unlinkSync(UPDATE_RESULT()); } catch { }
  if (!rec || !rec.to || Date.now() - (rec.at || 0) > 7 * 24 * 3600 * 1000) return;
  const now = updater.getCurrentVersion();
  const ok = updater.compareSemver(now, rec.to) >= 0;
  setTimeout(() => {
    if (!windows.top || windows.top.isDestroyed()) return;
    sendIslandAlert(ok
      ? { source: '软件更新', title: `已更新到 MacGlass ${now}`, body: rec.notes || '' }
      : { source: '软件更新', title: '更新没有装上', body: `现在还是 ${now}。打开「设置 → 软件更新」再试一次，或者重新安装最新安装包。` });
  }, 2500);
}

// ---------- 截图工具的全屏遮罩（PixPin、Snipaste、微信 Alt+A、Win+Shift+S…） ----------
// 遮罩里冻结的画面本来就带着菜单栏和 Dock，和 macOS 截出来一样。所以 MacGlass 什么都不改（不透明、不滑走，画面一点不动），
// 只是退到遮罩下面（取消置顶，不重绘），鼠标也不拦；遮罩期间不刷新系统信息，免得菜单栏/Dock 因为前台变了而动。
// 遮罩关掉后再回到最上层。
let overlayActive = false;
let overlayOffTimer = null;
const overlayLowered = [];
const overlayMouse = [];
function setScreenshotOverlay(on) {
  if (on) {
    clearTimeout(overlayOffTimer);
    overlayOffTimer = null;
    if (overlayActive) return;
    overlayActive = true;
    diag.log('overlay', 1);
    for (const w of Object.values(windows)) {
      if (!w || w.isDestroyed() || !w.isVisible() || w === windows.settings) continue;
      try {
        if (w.isAlwaysOnTop()) {
          w.setAlwaysOnTop(false);
          overlayLowered.push(w);
        }
        if (w !== windows.genie && !Object.keys(windows).some((k) => k.startsWith('genie2:') && windows[k] === w)) {
          w.setIgnoreMouseEvents(true);
          overlayMouse.push(w);
        }
      } catch { }
    }
    return;
  }
  if (!overlayActive || overlayOffTimer) return;
  overlayOffTimer = setTimeout(() => {
    overlayOffTimer = null;
    overlayActive = false;
    diag.log('overlay', 0);
    // 菜单栏最后恢复，保证它在 Dock 等上面
    const list = overlayLowered.splice(0);
    list.sort((x, y) => (isTopWin(x) ? 1 : 0) - (isTopWin(y) ? 1 : 0));
    for (const w of list) {
      if (w && !w.isDestroyed()) { try { w.setAlwaysOnTop(true, 'screen-saver'); } catch { } }
    }
    // 鼠标：平时就「穿透 + 转发」的透明窗口恢复成那样，其他（启动台、聚焦搜索…）恢复成正常接收
    const forwardWins = new Set([windows.top, windows.dock, windows.stageManager, windows.widgets, windows.trafficLights]);
    for (const w of overlayMouse.splice(0)) {
      if (!w || w.isDestroyed()) continue;
      try {
        if (forwardWins.has(w) || isTopWin(w)) w.setIgnoreMouseEvents(true, { forward: true });
        else w.setIgnoreMouseEvents(false);
      } catch { }
    }
  }, 80);
}

// ---------- 菜单栏白字 / 黑字：看每条菜单栏下面实际显示的桌面（纯色背景、幻灯片、聚焦、动态壁纸、「适应」留边都准） ----------
const barInk = new Map(); // 显示器 id -> { bright, sentTo }
let barLumaBusy = false;
async function measureBarLuma() {
  if (process.platform !== 'win32' || barLumaBusy || typeof screen.dipToScreenRect !== 'function') return;
  barLumaBusy = true;
  try {
    const prim = screen.getPrimaryDisplay();
    for (const d of screen.getAllDisplays()) {
      const win = d.id === prim.id ? windows.top : windows[SECOND_TOP + d.id];
      if (!win || win.isDestroyed()) continue;
      const b = screen.dipToScreenRect(null, d.bounds);
      const h = Math.max(8, Math.round(MENUBAR_H * (d.scaleFactor || 1)));
      const r = await win32.barLuma(b.x, b.y, b.width, h).catch(() => null);
      if (!r || typeof r.luma !== 'number') continue; // 被窗口挡住了 / 截不准：保持上一次
      const st = barInk.get(d.id) || { bright: null, sentTo: 0 };
      // 来回抖的边界留一点余量
      const bright = st.bright == null ? r.luma > 0.6 : st.bright ? r.luma > 0.54 : r.luma > 0.66;
      const wcId = win.webContents.id;
      if (bright !== st.bright || st.sentTo !== wcId) {
        if (st.bright != null && bright !== st.bright) diag.log('bar-ink', { d: d.id, luma: r.luma, frac: r.frac, bright });
        win.webContents.send('bar-luma', bright);
        st.sentTo = wcId;
      }
      st.bright = bright;
      barInk.set(d.id, st);
    }
  } catch { } finally { barLumaBusy = false; }
}

// ---------- 壁纸：启动台用它做模糊背景，菜单栏按它顶部的明暗决定白字还是黑字（和 macOS 一样） ----------
let wallpaperState = null; // { key, dataUrl, topLuma, luma }

// ---------- 动态壁纸（Wallpaper Engine、Lively…）：Windows 设置里的壁纸文件还是以前那张，
// 启动台、小组件库、调度中心的背景要跟着现在真正显示的壁纸走。它们的画面截不下来（DirectX 画的），
// 所以在桌面露出来的时候（前台是桌面、主屏上没有窗口挡着）截一张屏幕：截的那一下 MacGlass 自己的窗口不进截图。
// 换了壁纸（标识变了）就重新截；同一张壁纸 20 分钟有机会就更新一次（有的壁纸跟着时间变）。
const liveWallFile = () => path.join(app.getPath('userData'), 'live-wallpaper.jpg');
const liveWallMetaFile = () => path.join(app.getPath('userData'), 'live-wallpaper.json');
let liveWallId = '';
let liveSnapBusy = false;
let liveSnapLastTry = 0;
function liveWallMeta() {
  try { return JSON.parse(fs.readFileSync(liveWallMetaFile(), 'utf8')); } catch { return null; }
}
async function snapLiveWallpaper() {
  if (liveSnapBusy || !liveWallId || overlayActive) return false;
  const now = Date.now();
  if (now - liveSnapLastTry < 3000) return false;
  liveSnapLastTry = now;
  const si = lastSysInfoCache;
  if (!si || !/^(Progman|WorkerW)$/.test(si.fgClass || '')) return false;
  const d = screen.getPrimaryDisplay();
  const sf = d.scaleFactor || 1;
  const pb = { l: Math.round(d.bounds.x * sf), t: Math.round(d.bounds.y * sf), r: Math.round((d.bounds.x + d.bounds.width) * sf), b: Math.round((d.bounds.y + d.bounds.height) * sf) };
  // 主屏上有没最小化的窗口挡着就不截（挡住一小块也不行，不然背景里会糊着一块窗口）
  const wins = await win32.listWindows().catch(() => null);
  if (!Array.isArray(wins)) return false;
  const open = wins.filter((w) => w && !w.isMinimized && w.hwnd);
  if (open.length) {
    const rects = await win32.windowRects(open.map((w) => w.hwnd)).catch(() => null);
    if (!Array.isArray(rects)) return false;
    const hit = rects.some((r) => {
      const q = (r && r.rect) || r || {};
      const l = Number(q.left), t = Number(q.top), rr = Number(q.right), bb = Number(q.bottom);
      if (![l, t, rr, bb].every(Number.isFinite) || rr - l < 8 || bb - t < 8) return false;
      return l < pb.r && rr > pb.l && t < pb.b && bb > pb.t;
    });
    if (hit) return false;
  }
  liveSnapBusy = true;
  const ours = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible());
  let img = null;
  try {
    ours.forEach((w) => { try { w.setContentProtection(true); } catch { } });
    await new Promise((r) => setTimeout(r, 180));
    const W = Math.min(2560, Math.round(d.bounds.width * sf));
    const H = Math.round(W * d.bounds.height / d.bounds.width);
    const srcs = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: W, height: H } });
    const src = srcs.find((x) => String(x.display_id) === String(d.id)) || srcs[0];
    img = src ? src.thumbnail : null;
  } catch { img = null; } finally {
    ours.forEach((w) => { try { if (!w.isDestroyed()) w.setContentProtection(false); } catch { } });
    liveSnapBusy = false;
  }
  if (!img || img.isEmpty()) return false;
  // 全黑 / 全白（截图被拦了）不用
  const t = img.resize({ width: 32, quality: 'good' }).toBitmap();
  let lo = 255, hi = 0;
  for (let i = 0; i < t.length; i += 4) { const v = (t[i] + t[i + 1] + t[i + 2]) / 3; if (v < lo) lo = v; if (v > hi) hi = v; }
  if (hi - lo < 6) return false;
  try {
    fs.writeFileSync(liveWallFile(), img.toJPEG(90));
    fs.writeFileSync(liveWallMetaFile(), JSON.stringify({ id: liveWallId, at: Date.now() }));
  } catch { return false; }
  diag.log('live-wallpaper-snap', { id: liveWallId.slice(-80) });
  refreshWallpaper(true);
  return true;
}

async function refreshWallpaper(force = false) {
  try {
    let info = await win32.getWallpaperInfo();
    if (!info || !(info.path || info.solid)) return;
    liveWallId = info.live || '';
    if (liveWallId) {
      const m = liveWallMeta();
      const have = m && m.id === liveWallId && fs.existsSync(liveWallFile());
      if (!have || Date.now() - (m.at || 0) > 20 * 60 * 1000) snapLiveWallpaper();
      if (have) info = { path: liveWallFile(), mtime: String(m.at || 0) };
    }
    const key = info.solid ? `solid|${info.solid}` : `${info.path}|${info.mtime}`;
    if (!force && wallpaperState && wallpaperState.key === key) return;
    let img;
    if (info.solid) {
      // 纯色背景：拿颜色本身做一张小图（启动台、菜单的模糊底也用它）
      const [r, g, b] = String(info.solid).split(',').map((n) => Math.max(0, Math.min(255, Number(n) || 0)));
      const px = Buffer.alloc(16 * 9 * 4);
      for (let i = 0; i < px.length; i += 4) { px[i] = b; px[i + 1] = g; px[i + 2] = r; px[i + 3] = 255; }
      img = nativeImage.createFromBitmap(px, { width: 16, height: 9 });
    } else {
      const buf = fs.readFileSync(info.path);
      img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) img = nativeImage.createFromPath(info.path);
    }
    if (img.isEmpty()) return;
    // 换了壁纸：菜单栏下次量到亮度一定重新发（量不到时先用新壁纸算的）
    if (!wallpaperState || wallpaperState.key !== key) for (const st of barInk.values()) st.sentTo = 0;
    const size = img.getSize();
    const small = img.resize({ width: 720, quality: 'good' });
    // 明暗：按屏幕比例从中间裁（壁纸是「填充」方式铺的），顶部 4% 是菜单栏那一条
    const d = screen.getPrimaryDisplay().size;
    const tiny = img.resize({ width: 96, quality: 'good' });
    const ts = tiny.getSize();
    const bmp = tiny.toBitmap();
    const visH = Math.min(ts.height, Math.round(ts.width * d.height / d.width));
    const y0 = Math.max(0, Math.round((ts.height - visH) / 2));
    const lumaOf = (rows) => {
      let sum = 0;
      let n = 0;
      for (let y = rows[0]; y < rows[1]; y++) {
        for (let x = 0; x < ts.width; x++) {
          const i = (y * ts.width + x) * 4;
          sum += (0.2126 * bmp[i + 2] + 0.7152 * bmp[i + 1] + 0.0722 * bmp[i]) / 255;
          n++;
        }
      }
      return n ? sum / n : 0.3;
    };
    const topRows = Math.max(1, Math.round(visH * 0.04));
    wallpaperState = {
      key,
      dataUrl: `data:image/jpeg;base64,${small.toJPEG(82).toString('base64')}`,
      width: size.width,
      height: size.height,
      topLuma: lumaOf([y0, y0 + topRows]),
      luma: lumaOf([y0, y0 + visH]),
    };
    broadcast('wallpaper-update', wallpaperState);
  } catch { }
}

// ---------- Mac 键位（Alt 当 ⌘）：设置里可关 ----------
// MacGlass 自己的 Alt+L（启动台）、Alt+I（灵动岛）会挡住 ⌘L / ⌘I，开着 Mac 键位时让给应用
function onMacKey(action) {
  if (action === 'logout') {
    if (windows.top && !windows.top.isDestroyed()) {
      windows.top.webContents.send('open-power-dialog', 'logout');
      windows.top.focus();
    }
  } else if (action === 'mission-control' || action === 'app-expose') {
    const mode = action === 'app-expose' ? 'app' : 'all';
    if (typeof toggleMissionControl === 'function') toggleMissionControl(mode);
    else win32.missionControl();
  }
}
function syncMacKeyboard() {
  const on = !store || store.getState().settings.macKeyboard !== false;
  if (on) {
    win32.startMacKeys(onMacKey);
    try { globalShortcut.unregister('Alt+L'); } catch { }
    try { globalShortcut.unregister('Alt+I'); } catch { }
  } else {
    win32.stopMacKeys();
    try {
      if (!globalShortcut.isRegistered('Alt+L')) globalShortcut.register('Alt+L', () => toggleLaunchpad());
      if (!globalShortcut.isRegistered('Alt+I')) {
        globalShortcut.register('Alt+I', () => {
          if (windows.top && !windows.top.isDestroyed()) windows.top.webContents.send('toggle-island');
        });
      }
    } catch { }
  }
}

// 手动发送诊断时：连拍几张主屏最上面（菜单栏）和最下面（Dock）那一条，看抖动/错位用。只截这两条，不截中间的内容
async function captureStrips(frames = 8, gapMs = 150) {
  const d = screen.getPrimaryDisplay();
  const sf = d.scaleFactor || 1;
  const W = Math.round(d.bounds.width * sf);
  const H = Math.round(d.bounds.height * sf);
  const topH = Math.round(90 * sf);
  const botH = Math.round(160 * sf);
  const out = [];
  for (let i = 0; i < frames; i++) {
    try {
      const t = Date.now();
      const srcs = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: W, height: H } });
      const src = srcs.find((s) => String(s.display_id) === String(d.id)) || srcs[0];
      if (!src) break;
      const img = src.thumbnail;
      const sz = img.getSize();
      const k = sz.height / H || 1;
      const top = img.crop({ x: 0, y: 0, width: sz.width, height: Math.round(topH * k) }).resize({ width: Math.min(1600, sz.width) });
      const bot = img.crop({ x: 0, y: sz.height - Math.round(botH * k), width: sz.width, height: Math.round(botH * k) }).resize({ width: Math.min(1600, sz.width) });
      out.push({ t, top: top.toJPEG(70).toString('base64'), bottom: bot.toJPEG(70).toString('base64') });
    } catch (e) {
      out.push({ error: String(e && e.message) });
      break;
    }
    await new Promise((r) => setTimeout(r, gapMs));
  }
  return out;
}

// 诊断上报要用的取数函数
function diagCtx() {
  return {
    version: app.getVersion(),
    screen,
    settings: () => (store ? store.getState().settings : {}),
    apps: () => cachedInstalledApps,
    windows: () => (typeof mcWindowCache !== 'undefined' && mcWindowCache.length ? mcWindowCache : []),
    sysInfo: () => (lastSysInfoCache ? { ...lastSysInfoCache } : null),
    trayIcons: () => (win32.getTrayIcons ? win32.getTrayIcons() : []),
    runBridge: win32.runBridge,
  };
}

// 睡眠 / 重启 / 关机 / 退出登录：先把任务栏还原
async function runSystemPower(action) {
  if (!['sleep', 'restart', 'shutdown', 'logout'].includes(action)) return { ok: false };
  if (action !== 'sleep') {
    try { await win32.setTaskbarVisible(true, getPrimaryScale()); } catch { }
  }
  return win32.systemPower(action);
}

// ───────────── 菜单栏的真托盘图标（win32-bridge.exe tray-host） ─────────────
// 菜单栏窗口里的坐标（DIP）→ 屏幕物理像素
// 托盘菜单开在哪条菜单栏上（副屏点的托盘图标，菜单就画在副屏的菜单栏里）；各条菜单栏报来的图标位置
let trayTop = null;
const trayRectsBy = new WeakMap(); // 拔掉显示器后，销毁的菜单栏窗口不会被这里留在内存里
function trayTopWin() {
  return trayTop && !trayTop.isDestroyed() ? trayTop : windows.top;
}
// 告诉 tray-host 图标在哪（菜单开着时点了哪个图标靠它判断）：用正在用托盘的那条菜单栏
function pushTrayRects() {
  const tw = trayTopWin();
  const rects = trayRectsBy.get(tw);
  if (!rects || !win32.trayRects) return;
  const out = {};
  for (const [id, r] of Object.entries(rects)) {
    if (!Array.isArray(r) || r.length < 4) continue;
    const a = topClientToPhysical(r[0], r[1], tw);
    const b = topClientToPhysical(r[2], r[3], tw);
    if (a && b) out[id] = [a.x, a.y, b.x, b.y];
  }
  win32.trayRects(out);
}

function topClientToPhysical(clientX, clientY, win) {
  const top = win || windows.top;
  if (!top || top.isDestroyed()) return null;
  const wb = top.getBounds();
  const dip = { x: Math.round(wb.x + (Number(clientX) || 0)), y: Math.round(wb.y + (Number(clientY) || 0)) };
  try {
    if (typeof screen.dipToScreenPoint === 'function') return screen.dipToScreenPoint(dip);
  } catch { }
  const d = screen.getDisplayNearestPoint(dip);
  const sf = d.scaleFactor || 1;
  return { x: Math.round(d.bounds.x + (dip.x - d.bounds.x) * sf), y: Math.round(d.bounds.y + (dip.y - d.bounds.y) * sf) };
}

// 托盘图标 → 老的「后台应用」格式（Dock 运行点、强制退出列表用），同一进程只留一个
let lastTrayAppsKey = '';
// 左键点菜单栏右上角的应用图标：这个应用有窗口收在托盘 / 最小化着，而且有它的快照 → 用神奇效果从图标展开
function trayExpandPlan(id, clientX, clientLeft, topWin) {
  try {
    const icons = win32.trayHostActive() ? win32.getTrayIcons() : null;
    const ic = Array.isArray(icons) ? icons.find((i) => i && i.id === id) : null;
    if (!ic) return null;
    loadTrayWinMeta();
    const meta = trayWinMeta.get(procKey(ic.processName));
    if (!meta || !meta.path || !meta.rect || !fs.existsSync(meta.path)) return null;
    // 托盘程序藏在屏幕外的小窗口（罗技、UU 在 -25600）被记成了「窗口」：不能拿来播展开动画
    if (!onSomeDisplay(meta.rect)) return null;
    // 窗口现在就开着（没最小化）：应用自己会把它提到前面，不需要展开
    // 句柄可能已经换了主人（应用重启过、存的是上次的）：进程对得上才算
    const live = (mcWindowCache || []).find((w) => w && String(w.hwnd) === meta.hwnd && procKey(w.processName) === procKey(ic.processName));
    if (live && !live.isMinimized) return null;
    // 最小化着的：我们自己还原（应用对「窗口最小化时点托盘图标」的处理五花八门，QQ 音乐会把它藏起来）
    if (live && live.isMinimized) return { imgPath: meta.path, rect: meta.rect, key: meta.hwnd, restoreHwnd: meta.hwnd };
    return { imgPath: meta.path, rect: meta.rect, key: meta.hwnd };
  } catch {
    return null;
  }
}

function trayIconsToApps(icons) {
  const seen = new Set();
  const out = [];
  for (const ic of icons || []) {
    const key = String(ic.processName || '').toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      pid: ic.pid, processName: ic.processName, name: ic.appName || ic.processName, exePath: ic.exePath || '',
      hwnd: ic.hwnd, iconPath: '', iconDataUrl: ic.png || '', isKnown: true,
    });
  }
  return out;
}

function syncTrayHostBounds() {
  try {
    const d = screen.getPrimaryDisplay();
    const a = topClientToPhysical(0, 0) || { x: d.bounds.x, y: d.bounds.y };
    const sf = d.scaleFactor || 1;
    win32.trayBounds(a.x, a.y, a.x + Math.round(d.bounds.width * sf), a.y + Math.round(MENUBAR_H * sf));
  } catch { }
}

// 屏幕物理像素 → 菜单栏窗口里的坐标（DIP）
function physicalToTopClient(x, y, win) {
  const top = win || windows.top;
  if (!top || top.isDestroyed()) return null;
  let dip = null;
  try {
    if (typeof screen.screenToDipPoint === 'function') dip = screen.screenToDipPoint({ x: Math.round(x), y: Math.round(y) });
  } catch { }
  if (!dip) {
    const sf = getPrimaryScale();
    dip = { x: x / sf, y: y / sf };
  }
  const wb = top.getBounds();
  return { x: dip.x - wb.x, y: dip.y - wb.y };
}

// tray-host 的菜单/弹窗事件：把物理像素矩形换成菜单栏窗口坐标再交给菜单栏
function forwardTrayMenuEvent(msg) {
  // 每次托盘菜单会话的结果写进诊断日志（弹窗类名、读法、读到几项、选择方式、失败原因）
  if (msg && msg.event === 'diag') {
    try { diag.log(msg.type || 'tray-session', msg); } catch { }
    return;
  }
  // 窗口闪任务栏按钮（微信 / QQ / 飞书等来新消息）：交给灵动岛的消息提醒
  if (msg && (msg.event === 'flash' || msg.event === 'shellhook')) {
    if (windows.top && !windows.top.isDestroyed()) windows.top.webContents.send('hub-flash', msg);
    return;
  }
  const tw = trayTopWin();
  if (!tw || tw.isDestroyed()) return;
  const conv = (r) => {
    if (!Array.isArray(r) || r.length < 4) return null;
    const a = physicalToTopClient(r[0], r[1], tw);
    const b = physicalToTopClient(r[2], r[3], tw);
    return a && b ? [a.x, a.y, b.x, b.y] : null;
  };
  const out = { ...msg };
  if (msg.rect) out.rect = conv(msg.rect);
  if (Array.isArray(msg.items) && msg.items.some((it) => it && it.rect)) out.items = msg.items.map((it) => ({ ...it, rect: conv(it.rect) }));
  if (typeof msg.x === 'number' && typeof msg.y === 'number') {
    const p = physicalToTopClient(msg.x, msg.y, tw);
    if (p) { out.x = p.x; out.y = p.y; }
  }
  tw.webContents.send('tray-menu-event', out);
}

function startMenubarTrayHost() {
  if (!win32.startTrayHost) return;
  if (win32.setTrayHostEventHandler) win32.setTrayHostEventHandler(forwardTrayMenuEvent);
  win32.startTrayHost((icons) => {
    diag.count('tray-icons-event');
    for (const w of allTops()) w.webContents.send('tray-icons', icons);
    if (icons) {
      const apps = trayIconsToApps(icons);
      const key = apps.map((a) => `${a.pid}:${a.processName}`).join('|');
      if (key !== lastTrayAppsKey) {
        lastTrayAppsKey = key;
        broadcast('tray-apps-update', apps);
      }
    }
  });
  syncTrayHostBounds();
  screen.on('display-metrics-changed', (_e, _d, changed) => {
    if (Array.isArray(changed) && changed.length && changed.every((c) => c === 'workArea')) return;
    syncTrayHostBounds();
  });
}

async function quitCleanly(opts = {}) {
  if (isQuitting) return;
  isQuitting = true;
  if (opts.relaunch) {
    // 更新后重开：先登记重开，再给收尾最多 8 秒，卡在哪一步都强制退出（以前会一直停在「正在更新」）
    const args = process.argv.slice(1).filter((a) => a !== '--mg-after-update');
    app.relaunch({ args: [...args, '--mg-after-update'] });
    setTimeout(() => app.exit(0), 8000);
  }
  // 菜单栏和程序坞先滑出屏幕（和启动时滑进来对称），放完再收尾
  for (const w of [...allTops(), windows.dock]) {
    if (w && !w.isDestroyed()) { try { w.webContents.send('shell-exit'); } catch { } }
  }
  await new Promise((r) => setTimeout(r, 360));
  win32.stopQuickLookDaemon();
  win32.stopDesktopMouse();
  // 台前调度收到左边的窗口先还原，不然退出后它们一直是最小化
  if (stage.apps.length) { try { await withTimeout(stageRestoreAll(), 3000, '还原台前调度'); } catch { } }
  // 推到两边的窗口先还原，不然退出后它们停在屏幕外
  if (desktopRevealed) { desktopRevealed = false; try { await withTimeout(win32.revealDesktop('off'), 3000, '还原窗口'); } catch { } }
  if (barShift) { const b = barShift; barShift = null; try { await withTimeout(win32.shiftWindow(b.hwnd, -b.dy, 0), 1500, '窗口回位'); } catch { } }
  win32.stopSmtcReader();
  win32.stopBridgeServers();
  win32.stopMacKeys();
  if (genie) genie.shutdown();
  // 托盘宿主占着一个 Shell_TrayWnd 窗口，先停掉再恢复任务栏
  try { await withTimeout(win32.stopTrayHost(), 3000, '停止托盘'); } catch { }
  // 关掉的 Windows 通知弹窗原样还回去
  if (winNotifs) { try { await withTimeout(winNotifs.shutdown(), 6000, '恢复通知弹窗'); } catch { } }
  // 程序坞 / 副屏菜单栏登记的应用栏先注销，再恢复任务栏
  try { await withTimeout(applyDockWorkAreas(true), 4000, '注销应用栏'); } catch { }
  try {
    await withTimeout(win32.setTaskbarVisible(true, getPrimaryScale()), 5000, '恢复任务栏');
  } catch {
    // ignore
  }
  if (httpServer) {
    try { httpServer.close(); } catch { }
  }
  if (opts.relaunch) {
    // 有窗口拦着 close 的话 app.quit 会卡住，更新时直接退出
    setTimeout(() => app.exit(0), 1500);
  }
  app.quit();
}

app.on('second-instance', () => {
  toggleSpotlight();
});

// 卡顿记录：主进程被堵住超过 300ms、某个界面没响应 / 崩了，都记下来（diag-live.log 里能直接看到）
function startStallWatch() {
  try { diag.setLiveFile(path.join(app.getPath('userData'), 'diag-live.log')); } catch { }
  let last = Date.now();
  setInterval(() => {
    const now = Date.now();
    const lag = now - last - 100;
    last = now;
    if (lag > 300) diag.log('main-stall', lag);
  }, 100);
  const nameOf = (wc) => { for (const [k, w] of Object.entries(windows)) { try { if (w && !w.isDestroyed() && w.webContents === wc) return k; } catch { } } return '?'; };
  app.on('browser-window-created', (_, w) => {
    w.on('unresponsive', () => diag.log('win-unresponsive', nameOf(w.webContents)));
    w.on('responsive', () => diag.log('win-responsive', nameOf(w.webContents)));
  });
  // 页面进程没了（显卡驱动重置、远程控制软件崩溃、杀毒软件误杀、内存不够……）：自己把那个页面重新加载回来。
  // 以前只记日志，结果程序坞、菜单栏、桌面小组件全没了，要手动重启 MacGlass（2026-12-04 用户遇到过）
  const goneAt = new Map();
  app.on('render-process-gone', (_, wc, d) => {
    diag.log('render-gone', { w: nameOf(wc), reason: d && d.reason });
    if (isQuitting || !wc || wc.isDestroyed()) return;
    const id = wc.id;
    const now = Date.now();
    const hist = (goneAt.get(id) || []).filter((t) => now - t < 60000);
    hist.push(now);
    goneAt.set(id, hist);
    if (hist.length > 4) { diag.log('render-gone-giveup', { w: nameOf(wc) }); return; } // 一分钟里反复崩：别死循环
    setTimeout(() => {
      try {
        if (isQuitting || wc.isDestroyed()) return;
        resetRendererState(wc);
        wc.reload();
        diag.log('render-reload', { w: nameOf(wc) });
      } catch { }
    }, 400 + hist.length * 600);
  });
  app.on('child-process-gone', (_, d) => diag.log('child-gone', { type: d && d.type, reason: d && d.reason }));
}

app.on('child-process-gone', (_, d) => { if (d && d.type === 'GPU') setTimeout(checkGpu, 1500); });

app.whenReady().then(async () => {
  setTimeout(checkGpu, 4000);
  setTimeout(refreshShortcutIcons, 15000);
  startStallWatch();
  store = new LocalStore();
  updater.cleanupOldFiles();
  genie = createGenieController({
    getWindows: () => windows,
    screen,
    win32,
    store,
    getScale: getPrimaryScale,
    refreshWindowList: () => refreshWindowList(),
    onMinimized: (hwnd) => markDockMin(hwnd),
  });
  registerIpc();
  createTopWindow();
  setTimeout(syncSecondaryTops, 1500);
  createDockWindow();
  setTimeout(() => { try { if (!windows.desktopMenu || windows.desktopMenu.isDestroyed()) createDesktopMenuWindow(); } catch { } }, 2500);
  setTimeout(() => {
    try { if (win32.warmBridgeServers) win32.warmBridgeServers(); } catch { }
    try { if (win32.startLiveThumbHost) win32.startLiveThumbHost(onLiveThumbEvent); } catch { }
  }, 3000);
  createControlCenterWindow();
  createSpotlightWindow();
  createLaunchpadWindow();
  createMissionControlWindow();
  createQuickLookWindow();
  createStageManagerWindow();
  createTrafficLightsWindow();
  createWidgetsWindow();
  createSwitcherWindow();
  createForceQuitWindow();
  createGenieWindow();
  createSettingsWindow();
  createTray();
  startLocalNotifyServer();
  startWinNotifications();
  startBackgroundPollers();
  syncQuickLookDaemon();
  syncDesktopMouse();
  // 上次推开窗口后 MacGlass 没正常退出（崩溃、强制结束）：把窗口还回原位
  win32.revealDesktop('off').catch(() => { });
  syncOptionalOverlays();
  genie.syncSystemAnimation();

  // 1:1 macOS global shortcut suite
  globalShortcut.register('Alt+Space', () => toggleSpotlight());
  globalShortcut.register('Alt+L', () => toggleLaunchpad());
  globalShortcut.register('F4', () => toggleLaunchpad());
  globalShortcut.register('F3', () => toggleMissionControl('all'));
  globalShortcut.register('Alt+`', () => toggleSwitcher());
  globalShortcut.register('CommandOrControl+Alt+Escape', () => toggleForceQuit());
  // macOS 的 ⌥⌘⎋ 强制退出、⇧⌘Q 退出登录（Win 当 ⌘ 用）；被系统占用时注册会失败，不影响别的
  try { globalShortcut.register('Super+Alt+Escape', () => toggleForceQuit()); } catch { }
  try {
    globalShortcut.register('Shift+Super+Q', () => {
      if (windows.top && !windows.top.isDestroyed()) {
        windows.top.webContents.send('open-power-dialog', 'logout');
        windows.top.focus();
      }
    });
  } catch { }
  globalShortcut.register('CommandOrControl+Alt+Left', () => {
    if (lastSysInfoCache && lastSysInfoCache.foregroundHwnd) win32.tileWindow(lastSysInfoCache.foregroundHwnd, 'left');
  });
  globalShortcut.register('CommandOrControl+Alt+Right', () => {
    if (lastSysInfoCache && lastSysInfoCache.foregroundHwnd) win32.tileWindow(lastSysInfoCache.foregroundHwnd, 'right');
  });
  globalShortcut.register('CommandOrControl+Alt+Return', () => {
    if (lastSysInfoCache && lastSysInfoCache.foregroundHwnd) win32.tileWindow(lastSysInfoCache.foregroundHwnd, 'center');
  });
  globalShortcut.register('Alt+I', () => {
    if (windows.top && !windows.top.isDestroyed()) {
      windows.top.webContents.send('toggle-island');
    }
  });
  globalShortcut.register('CommandOrControl+Alt+Up', () => toggleMissionControl('all'));
  syncMacKeyboard();
  globalShortcut.register('CommandOrControl+Alt+S', () => {
    const next = !(store.getState().settings && store.getState().settings.stageManagerEnabled);
    store.updateSettings({ stageManagerEnabled: next });
    syncOptionalOverlays();
    broadcast('state-update', store.getState());
  });
  globalShortcut.register('CommandOrControl+Alt+C', () => toggleControlCenter());
  globalShortcut.register('CommandOrControl+Alt+N', () => {
    if (windows.top && !windows.top.isDestroyed()) {
      windows.top.webContents.send('toggle-notif');
    }
  });
  globalShortcut.register('CommandOrControl+Alt+T', async () => {
    const next = !(store.getState().settings && store.getState().settings.hideWindowsTaskbar);
    store.updateSettings({ hideWindowsTaskbar: next });
    await applyTaskbarAndWorkArea();
    updateTrayMenu();
    broadcast('state-update', store.getState());
  });

  captureNativeTaskbarInsets();
  win32.cleanupTempCaches();
  setInterval(() => win32.cleanupTempCaches(), 3 * 3600 * 1000);

  if (store.getState().settings.hideWindowsTaskbar) {
    await applyTaskbarAndWorkArea();
    updateTrayMenu();
  }

  screen.on('display-metrics-changed', (_e, d, changed) => {
    try { diag.log('display-metrics', { id: d.id, changed, wa: d.workArea }); } catch { }
    // 只是工作区变了（资源管理器改回它自己的、或者我们刚设的）：窗口位置不用动，也绝不能再去设工作区——
    // 以前这里会重设工作区 → 资源管理器改回去 → 又触发这里，一秒一次死循环，菜单栏和 Dock 一直抖
    // 但工作区一变，Windows 会把菜单栏往下推、Dock 往上推：只把它俩贴回屏幕边（不碰工作区，不会循环）
    if (Array.isArray(changed) && changed.length && changed.every((c) => c === 'workArea')) {
      pinTopAndDockToEdges();
      setTimeout(() => pinTopAndDockToEdges(), 250);
      return;
    }
    repositionAllWindows();
    scheduleTaskbarApply();
  });
  screen.on('display-added', () => { repositionAllWindows(); scheduleTaskbarApply(); });
  screen.on('display-removed', () => { repositionAllWindows(); scheduleTaskbarApply(); });
  for (const ev of ['display-added', 'display-removed']) screen.on(ev, () => setTimeout(syncSecondaryTops, 300));
  screen.on('display-metrics-changed', (_e, _d, changed) => {
    if (Array.isArray(changed) && changed.length && changed.every((c) => c === 'workArea')) return;
    setTimeout(syncSecondaryTops, 300);
  });
  nativeTheme.on('updated', () => broadcast('theme-update', getResolvedTheme()));
  syncLoginItem();
  applyProcessPriority();
  setInterval(applyProcessPriority, 5000).unref();
  reportUpdateResult();
  setTimeout(() => refreshWallpaper(true), 1500);
  // 只在装好的正式版里自动上报（开发、测试时不传）
  if (app.isPackaged) diag.start(diagCtx());
  setTimeout(() => { if (!isQuitting) startMenubarTrayHost(); }, 2500);
  setTimeout(() => tidyDesktopIcons(true), 4000);
  setTimeout(() => { try { watchDesktopFolders(); } catch { } }, 5000);
  setTimeout(() => { try { if (!windows.spaceSlide || windows.spaceSlide.isDestroyed()) createSpaceSlideWindow(); } catch { } }, 6000);

  // Silent cloud update check 6 seconds after startup (if configured)
  setTimeout(async () => {
    if (isQuitting || !store) return;
    const s = store.getState().settings || {};
    if (s.autoCheckUpdates === false) return;
    const res = await updater.checkForUpdates();
    if (res && res.ok && res.hasUpdate && res.manifest && windows.top && !windows.top.isDestroyed()) {
      sendIslandAlert({
        source: '软件更新',
        title: `有新版本 MacGlass ${res.manifest.version}`,
        body: '打开「系统设置 → 软件更新」，点「立即更新」',
        action: 'open-update',
      });
    }
  }, 6000);
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (islandFeeds) islandFeeds.stop();
  if (hubSvc) { try { hubSvc.flush(); } catch { } }
  win32.stopQuickLookDaemon();
  win32.stopDesktopMouse();
  // 推到两边的窗口先还原，不然退出后它们停在屏幕外（这里不能等异步，用同步调用）
  if (desktopRevealed) { desktopRevealed = false; win32.revealDesktopOffSync(); }
  win32.stopSmtcReader();
});

app.on('window-all-closed', () => {
  quitCleanly();
});
