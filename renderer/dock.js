const dockShell = document.getElementById('dock-shell');
const dockSlab = document.getElementById('dock-slab');
const edgeTrigger = document.getElementById('dock-edge-trigger');
const winPopover = document.getElementById('dock-win-popover');
const dlPopover = document.getElementById('dock-downloads-popover');
const ctxMenu = document.getElementById('dock-ctx-menu');
const ctxSub = document.getElementById('dock-ctx-sub');
const tooltipEl = document.getElementById('dock-tooltip');
const dragGhost = document.getElementById('dock-drag-ghost');
const zonePinned = document.getElementById('zone-pinned');
const zoneRecent = document.getElementById('zone-recent');
const zoneRight = document.getElementById('zone-right');
const divRecent = document.getElementById('div-recent');

let appState = null;
let openWindows = [];
let trayApps = [];
let systemInfo = { recycleCount: 0, fgMaximized: false };
let lastRenderFingerprint = '';
let isHoveringDock = false;
let isHoveringPopover = false;
let isEdgeRevealed = false;
let edgeHideTimer = null;
let popoverHideTimer = null;
let hotCornerTimer = null;
let pendingRender = false;
let ctxOpen = false;
let winPopoverOpen = false;
let dlPopoverOpen = false;
let dlAnchor = null; // 下载堆栈是从哪个图标打开的（再点它 = 收起）
let drag = null; // 正在拖动的固定图标

// ---- 神奇效果配合 ----
// incoming：动画正往 Dock 飞，先让出一个格子（格子宽度从 0 长到正常）；hidden：格子里的缩略图先藏着，动画落地再亮
// leaving：还原时，格子里的缩略图消失、格子收起
const genieIncoming = new Map(); // hwnd -> 开始时间
const minSince = new Map(); // 最小化格子的顺序：hwnd → 第一次看到它最小化的时间
const genieHidden = new Set();
const genieLeaving = new Map(); // hwnd -> 开始时间
const genieRevealPending = new Set();
let genieHoldUntil = 0;
const GENIE_SLOT_MS = 340;
const MIN_TILE_INSET = 0.09; // 最小化格子四周留空（占格子边长的比例，dock.html 的 .dock-min-tile 也是 9%）
const minimizedSince = new Map(); // hwnd -> 第一次看到它最小化的时间（缩略图只在最小化那一刻生成一次）

// ---- 尺寸（照 macOS 27 Dock 实测比例，详见 dock.html 顶部说明） ----
const BASE_TILE = 56; // dockScale = 1 时的格子边长
const MAG_DEFAULT = 1.75; // 放大到格子的几倍
const MAG_RANGE = 3; // 放大影响到左右各几个格子（余弦衰减）
const BOUNCE_MS = 660; // 一次弹跳
const BOUNCE_COUNT = 2;
let T = BASE_TILE;

// 不是程序的固定项：启动台（MacGlass 的浮层）、开始（MacGlass 自己的开始菜单）——不弹跳、没有「新建窗口 / 在资源管理器中显示」
function isVirtualTarget(t) { return t === '__spotlight__' || t === '__startmenu__'; }
const BUILTIN_ICONS = {
  start: `<svg viewBox="0 0 64 64"><defs><linearGradient id="smwBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e6e8ee"/></linearGradient><linearGradient id="smwT" x1="0" y1="0" x2="0.9" y2="1"><stop offset="0" stop-color="#4fc6ff"/><stop offset="1" stop-color="#0a6be0"/></linearGradient><linearGradient id="smwH" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.35"/><stop offset="0.45" stop-color="#fff" stop-opacity="0"/></linearGradient><filter id="smwS" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="1.2" stdDeviation="1.2" flood-color="#0a3a8a" flood-opacity="0.3"/></filter></defs><rect width="64" height="64" rx="14" fill="url(#smwBg)"/><rect x="0.5" y="0.5" width="63" height="63" rx="13.5" fill="none" stroke="rgba(0,0,0,0.07)"/><g filter="url(#smwS)"><rect x="15.2" y="15.2" width="16" height="16" rx="1.6" fill="url(#smwT)" /><rect x="33" y="15.2" width="16" height="16" rx="1.6" fill="url(#smwT)" /><rect x="15.2" y="33" width="16" height="16" rx="1.6" fill="url(#smwT)" /><rect x="33" y="33" width="16" height="16" rx="1.6" fill="url(#smwT)" /></g><rect x="15.2" y="15.2" width="16" height="16" rx="1.6" fill="url(#smwH)" /><rect x="33" y="15.2" width="16" height="16" rx="1.6" fill="url(#smwH)" /><rect x="15.2" y="33" width="16" height="16" rx="1.6" fill="url(#smwH)" /><rect x="33" y="33" width="16" height="16" rx="1.6" fill="url(#smwH)" /></svg>`,
  finder: `<svg viewBox="0 0 64 64"><defs><linearGradient id="pcbg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#66cfff"/><stop offset="1" stop-color="#1767ea"/></linearGradient><linearGradient id="pcbz" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e3eefb"/></linearGradient><linearGradient id="pcl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#47b2ff"/><stop offset="1" stop-color="#1c74ee"/></linearGradient><linearGradient id="pcr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4faff"/><stop offset="1" stop-color="#d6ebff"/></linearGradient><linearGradient id="pcst" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e9f2fd"/><stop offset="1" stop-color="#c3d6ee"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#pcbg)"/><path d="M27.6 45h8.8l1.4 6.2H26.2z" fill="url(#pcst)"/><rect x="20.5" y="50.6" width="23" height="3.4" rx="1.7" fill="#f2f7fe"/><rect x="9" y="12.8" width="46" height="33.4" rx="5" fill="#0a3d99" opacity="0.28" transform="translate(0 1.2)"/><rect x="9" y="12.4" width="46" height="33.4" rx="5" fill="url(#pcbz)"/><clipPath id="pcs"><rect x="12.4" y="15.8" width="39.2" height="26.6" rx="2.6"/></clipPath><g clip-path="url(#pcs)"><rect x="12.4" y="15.8" width="39.2" height="26.6" fill="url(#pcl)"/><path d="M34.6 15.8h17v26.6H34.7c-1.7-4.2-2.2-8.8-1.6-13.2.3-2.3.9-4.6 1.4-6.7.5-2.3.6-4.6.1-6.7z" fill="url(#pcr)"/></g><path d="M24.4 23v3.6M40.6 23v3.6" stroke="#10213f" stroke-width="1.9" stroke-linecap="round"/><path d="M22 33c5.8 3.8 14.2 3.8 20 0" fill="none" stroke="#10213f" stroke-width="1.9" stroke-linecap="round"/></svg>`,
  launchpad: `<svg viewBox="0 0 64 64"><defs><linearGradient id="lpbg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e9eaee"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#lpbg)"/><rect x="0.5" y="0.5" width="63" height="63" rx="13.5" fill="none" stroke="rgba(0,0,0,0.06)"/><rect x="11" y="11" width="42" height="9" rx="4.5" fill="#e2e3e8"/><circle cx="16.2" cy="15.3" r="2" fill="none" stroke="#9a9ca6" stroke-width="1.1"/><path d="M17.7 16.8l1.5 1.5" stroke="#9a9ca6" stroke-width="1.1" stroke-linecap="round"/><rect x="11" y="26" width="12" height="12" rx="3.4" fill="#3b8cf5"/><rect x="26" y="26" width="12" height="12" rx="3.4" fill="#34c759"/><rect x="41" y="26" width="12" height="12" rx="3.4" fill="#ff4f8b"/><rect x="11" y="41" width="12" height="12" rx="3.4" fill="#ff9f0a"/><rect x="26" y="41" width="12" height="12" rx="3.4" fill="#af52de"/><rect x="41" y="41" width="12" height="12" rx="3.4" fill="#a2a4ab"/></svg>`,
  browser: `<svg viewBox="0 0 64 64"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#2563eb"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="#ffffff"/><circle cx="32" cy="32" r="24" fill="url(#bg)"/><polygon points="32,14 38,32 32,50 26,32" fill="#fff" transform="rotate(42 32 32)"/><polygon points="32,14 38,32 26,32" fill="#ef4444" transform="rotate(42 32 32)"/></svg>`,
  terminal: `<svg viewBox="0 0 64 64"><defs><linearGradient id="tbg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2a2d"/><stop offset="1" stop-color="#0c0c0d"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#tbg)"/><rect x="0.5" y="0.5" width="63" height="63" rx="13.5" fill="none" stroke="rgba(255,255,255,0.09)"/><path d="M13 15.5l7 5-7 5" stroke="#f2f2f4" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/><line x1="23" y1="26.5" x2="31" y2="26.5" stroke="#f2f2f4" stroke-width="2.4" stroke-linecap="round"/></svg>`,
  notes: `<svg viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#fefce8"/><rect width="64" height="18" rx="0" fill="#facc15"/><line x1="12" y1="30" x2="52" y2="30" stroke="#cbd5e1" stroke-width="2.5" stroke-linecap="round"/><line x1="12" y1="40" x2="46" y2="40" stroke="#cbd5e1" stroke-width="2.5" stroke-linecap="round"/><line x1="12" y1="50" x2="36" y2="50" stroke="#cbd5e1" stroke-width="2.5" stroke-linecap="round"/></svg>`,
  calc: `<svg viewBox="0 0 64 64"><defs><linearGradient id="cbg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ececf0"/><stop offset="1" stop-color="#c9cad0"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#cbg)"/><rect x="17" y="8.5" width="30" height="48" rx="7" fill="#1f1f22"/><rect x="20.5" y="12.5" width="23" height="9.5" rx="3" fill="#48484c"/><circle cx="24.6" cy="29.0" r="2.7" fill="#a7a7ad"/><circle cx="32" cy="29.0" r="2.7" fill="#a7a7ad"/><circle cx="39.4" cy="29.0" r="2.7" fill="#ff9f0a"/><circle cx="24.6" cy="35.9" r="2.7" fill="#f2f2f4"/><circle cx="32" cy="35.9" r="2.7" fill="#f2f2f4"/><circle cx="39.4" cy="35.9" r="2.7" fill="#ff9f0a"/><circle cx="24.6" cy="42.8" r="2.7" fill="#f2f2f4"/><circle cx="32" cy="42.8" r="2.7" fill="#f2f2f4"/><circle cx="39.4" cy="42.8" r="2.7" fill="#ff9f0a"/><circle cx="24.6" cy="49.7" r="2.7" fill="#f2f2f4"/><circle cx="32" cy="49.7" r="2.7" fill="#f2f2f4"/><circle cx="39.4" cy="49.7" r="2.7" fill="#ff9f0a"/></svg>`,
  settings: settingsSvg(),
  // 废纸篓 / 下载文件夹不是方块图标（.bare），和 macOS 一样直接立在 Dock 上
  trashEmpty: trashSvg(false),
  trashFull: trashSvg(true),
  downloads: `<svg viewBox="0 0 64 64"><defs><linearGradient id="dfb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#63baf7"/><stop offset="1" stop-color="#3b97ea"/></linearGradient><linearGradient id="dff" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9cd8ff"/><stop offset="1" stop-color="#5db3f4"/></linearGradient></defs><path d="M4 15.5a5 5 0 0 1 5-5h14.6a4 4 0 0 1 3 1.35L29.5 15H55a5 5 0 0 1 5 5v5H4z" fill="url(#dfb)"/><rect x="4" y="19.5" width="56" height="38" rx="5" fill="url(#dff)"/><rect x="5" y="19.5" width="54" height="1.1" rx="0.5" fill="rgba(255,255,255,0.6)"/><g fill="none" stroke="#2f86d6" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"><circle cx="32" cy="38.5" r="10.5"/><path d="M32 32.5v11.5M27 39.5l5 5 5-5"/></g><g fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="1" transform="translate(0 1)"><circle cx="32" cy="38.5" r="11.8"/></g></svg>`,
};

function trashSvg(full) {
  const papers = full
    ? '<path d="M18 13l9-5 7 6-4 9-11-2z" fill="#fde68a"/><path d="M29 10l11-3 6 9-8 6-9-4z" fill="#bae6fd"/><path d="M38 13l9 1 1 10-9 2-4-6z" fill="#fecaca"/><path d="M20 22h24l-1 12H21z" fill="#f8fafc" opacity="0.9"/><path d="M24 30l10-3 8 6-6 8-11-3z" fill="#c7d2fe" opacity="0.85"/>'
    : '';
  return `<svg viewBox="0 0 64 64"><defs><linearGradient id="tb${full ? 'f' : 'e'}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="rgba(255,255,255,0.86)"/><stop offset="0.22" stop-color="rgba(232,235,240,0.62)"/><stop offset="0.78" stop-color="rgba(232,235,240,0.62)"/><stop offset="1" stop-color="rgba(255,255,255,0.86)"/></linearGradient><linearGradient id="tr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#c8ccd3"/></linearGradient></defs>${papers}<path d="M13.5 11.5h37l-3.1 46.2a4 4 0 0 1-4 3.8H20.6a4 4 0 0 1-4-3.8z" fill="url(#tb${full ? 'f' : 'e'})" stroke="rgba(255,255,255,0.85)" stroke-width="0.9"/><g stroke="rgba(100,106,118,0.38)" stroke-width="1.6" stroke-linecap="round"><path d="M21.5 17l1.4 38"/><path d="M28 17l0.6 39"/><path d="M36 17l-0.6 39"/><path d="M42.5 17l-1.4 38"/></g><rect x="11" y="6.5" width="42" height="6.5" rx="3.25" fill="url(#tr)" stroke="rgba(0,0,0,0.16)" stroke-width="0.6"/></svg>`;
}

// 系统设置：灰色底 + 银色齿轮（macOS 样式）
function settingsSvg() {
  let teeth = '';
  for (let i = 0; i < 12; i++) teeth += `<rect x="29.2" y="10.5" width="5.6" height="9" rx="1.4" transform="rotate(${i * 30} 32 32)"/>`;
  return `<svg viewBox="0 0 64 64"><defs><linearGradient id="sgb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b9bdc4"/><stop offset="1" stop-color="#7d828b"/></linearGradient><linearGradient id="sgg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f5f7"/><stop offset="1" stop-color="#b8bcc4"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#sgb)"/><circle cx="32" cy="32" r="25.5" fill="#3d4046"/><circle cx="32" cy="32" r="24.5" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="1"/><g fill="url(#sgg)">${teeth}<circle cx="32" cy="32" r="17"/></g><circle cx="32" cy="32" r="11.5" fill="#55595f"/><circle cx="32" cy="32" r="7" fill="url(#sgg)"/><circle cx="32" cy="32" r="3.2" fill="#55595f"/></svg>`;
}

const DL_FOLDER_SVG = '<svg class="dl-ico" viewBox="0 0 64 64"><path d="M4 15.5a5 5 0 0 1 5-5h14.6a4 4 0 0 1 3 1.35L29.5 15H55a5 5 0 0 1 5 5v5H4z" fill="#4aa8f0"/><rect x="4" y="19.5" width="56" height="36" rx="5" fill="#7cc6fb"/></svg>';
const DL_FILE_SVG = '<svg class="dl-ico" viewBox="0 0 64 64"><path d="M14 4h26l14 14v40a3 3 0 0 1-3 3H14a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z" fill="#fbfbfd" stroke="rgba(0,0,0,0.18)" stroke-width="1"/><path d="M40 4v11a3 3 0 0 0 3 3h11" fill="#e5e7eb" stroke="rgba(0,0,0,0.16)" stroke-width="1"/></svg>';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// 设置里拖「大小」滑块时的预览值（松手保存后、或 2 秒没动静就作废）
let dockPreviewPatch = null;
let dockPreviewTimer = null;
const settingsOf = () => {
  const s = (appState && appState.settings) || {};
  return dockPreviewPatch ? { ...s, ...dockPreviewPatch } : s;
};
if (window.macShell.onDockPreview) {
  window.macShell.onDockPreview((patch) => {
    dockPreviewPatch = { ...(dockPreviewPatch || {}), ...patch };
    clearTimeout(dockPreviewTimer);
    dockPreviewTimer = setTimeout(() => { dockPreviewPatch = null; applySizing(); }, 2000);
    applySizing();
  });
}
function settlePreview(st) {
  if (!dockPreviewPatch || !st || !st.settings) return;
  if (Math.abs((Number(st.settings.dockScale) || 1) - (Number(dockPreviewPatch.dockScale) || 0)) < 0.011) { dockPreviewPatch = null; clearTimeout(dockPreviewTimer); }
}

// ============================================================================
// 尺寸
// ============================================================================
function applySizing() {
  const s = settingsOf();
  const scale = clamp(Number(s.dockScale) || 1, 0.5, 1.6);
  // 板子最多占窗口高度的 55%，剩下的给放大和名称标签
  const maxT = Math.floor((window.innerHeight * 0.55) / 1.4);
  const next = clamp(Math.round(BASE_TILE * scale), 28, Math.max(28, maxT));
  if (next !== T || !document.documentElement.style.getPropertyValue('--t')) {
    T = next;
    document.documentElement.style.setProperty('--t', `${T}px`);
    invalidateGeo();
    requestAnimationFrame(reportDockMetrics);
  }
}

function magEnabled() {
  return settingsOf().dockMagnification !== false;
}

function magMax(g) {
  const s = settingsOf();
  const v = s.dockMagnification;
  // 放大程度：设置里的滑块（dockMagAmount）；老版本把倍数直接存在 dockMagnification 里
  const want = Number(s.dockMagAmount) > 1 ? Number(s.dockMagAmount) : typeof v === 'number' && v > 1 ? v : MAG_DEFAULT;
  // 放大后的图标 + 名称标签要放得进 Dock 窗口
  const room = (g ? g.tileBottom : window.innerHeight - T * 0.25) - 46;
  return clamp(want, 1, Math.max(1, room / (T * 0.92)));
}

// ============================================================================
// 排布引擎：macOS 连续放大（鱼眼）+ 拖动排序时的让位
// 只在 requestAnimationFrame 里写 transform；静止时的位置（offsetLeft，不受 transform 影响）缓存起来，
// 鼠标移动时只做数学运算，不读布局。
// ============================================================================
const lay = {
  x: -1e5, y: -1e5,
  inside: false,
  A: 0, target: 0, // 放大程度 0..1（进出 Dock 时平滑过渡）
  raf: 0, lastTs: 0,
  geo: null,
  extra: 0, // 板子因为放大额外变宽了多少
  hovered: null,
  tipText: '', tipW: 0,
  tipMuted: null, // 点过的图标：标签先藏起来（弹跳时不挡着），换到别的图标再出现
};

function invalidateGeo() {
  lay.geo = null;
  scheduleFrame();
}

function measureGeo() {
  const slots = [];
  let tileBottom = 0;
  dockShell.querySelectorAll('.dock-item, .dock-divider').forEach((el) => {
    if (el.offsetParent === null) return; // display:none
    const left = el.offsetLeft;
    const w = el.offsetWidth;
    const item = el.classList.contains('dock-item');
    if (item && !tileBottom) tileBottom = el.offsetTop + el.offsetHeight;
    const scaleEl = item ? el.querySelector(':scope > .dock-lift > .dock-scale') : null;
    slots.push({
      el, left, w, center: left + w / 2, item, scaleEl,
      tx: el.style.transform || '', sx: scaleEl ? scaleEl.style.transform || '' : '',
      s: 1, curL: left, curR: left + w,
    });
  });
  const shellTop = dockShell.offsetTop;
  return {
    shellLeft: dockShell.offsetLeft,
    shellTop,
    shellW: dockShell.offsetWidth,
    shellH: dockShell.offsetHeight,
    tileBottom: shellTop + (tileBottom || dockShell.offsetHeight - T * 0.13),
    slots,
  };
}

function geo() {
  if (!lay.geo) lay.geo = measureGeo();
  return lay.geo;
}

function scheduleFrame() {
  if (!lay.raf) lay.raf = requestAnimationFrame(frame);
}

// 神奇效果的格子正在长/收：静止位置每帧都在变
function geoVolatile() {
  return genieIncoming.size > 0 || genieLeaving.size > 0;
}

function frame(ts) {
  lay.raf = 0;
  const dt = lay.lastTs ? Math.min(64, ts - lay.lastTs) : 16;
  lay.lastTs = ts;
  let moving = false;

  const tau = lay.target > lay.A ? 55 : 100; // 进入快、离开稍慢地缓回去
  lay.A += (lay.target - lay.A) * (1 - Math.exp(-dt / tau));
  if (Math.abs(lay.target - lay.A) < 0.002) lay.A = lay.target;
  else moving = true;

  if (drag && drag.started && stepDrag(dt)) moving = true;
  if (!lay.geo || geoVolatile()) lay.geo = measureGeo();
  applyLayout();

  if (moving || (drag && drag.started) || (geoVolatile() && (lay.A > 0 || drag))) {
    scheduleFrame();
  } else {
    lay.lastTs = 0;
    // 离开 Dock、放大缓回去以后才重建图标（不然缩回去的过程会跳）
    if (lay.A === 0 && pendingRender && !isHoveringDock && !ctxOpen && !drag) {
      pendingRender = false;
      renderDock(true);
    }
  }
}

function applyLayout() {
  const g = lay.geo;
  if (!g) return;
  const A = lay.A;
  const M = A > 0 ? magMax(g) : 1;
  const xr = lay.x - g.shellLeft;
  const dragging = drag && drag.started;
  let cum = 0;
  for (const sl of g.slots) {
    const st = dragging ? drag.state.get(sl.el) : null;
    const pre = st ? st.gap : 0;
    const post = st ? st.post : 0;
    const keep = st ? st.keep : 1;
    let s = 1;
    if (sl.item && A > 0) {
      const t = Math.abs(xr - sl.center) / T;
      if (t < MAG_RANGE) s = 1 + (M - 1) * A * 0.5 * (1 + Math.cos((Math.PI * t) / MAG_RANGE));
    }
    const ext = sl.w * s * keep - sl.w;
    sl.s = s;
    sl.pre = pre;
    sl.shift = cum + pre + ext / 2;
    cum += pre + ext + post;
  }
  const E = Math.abs(cum) < 0.01 ? 0 : cum;
  for (const sl of g.slots) {
    const dx = sl.shift - E / 2;
    const tx = Math.abs(dx) < 0.01 ? '' : `translate3d(${dx.toFixed(2)}px,0,0)`;
    if (tx !== sl.tx) { sl.el.style.transform = tx; sl.tx = tx; }
    if (sl.scaleEl) {
      const sx = Math.abs(sl.s - 1) < 0.0005 ? '' : `scale(${sl.s.toFixed(4)})`;
      if (sx !== sl.sx) { sl.scaleEl.style.transform = sx; sl.sx = sx; }
    }
    const w = sl.w * sl.s;
    sl.curL = sl.left + sl.w / 2 + dx - w / 2;
    sl.curR = sl.curL + w;
  }
  if (E !== lay.extra) {
    const v = E ? `${(-E / 2).toFixed(2)}px` : '';
    dockSlab.style.left = v;
    dockSlab.style.right = v;
    lay.extra = E;
  }
  updateHover();
}

// 鼠标在不在 Dock 的感应区里：板子范围 + 放大后冒出板子的图标范围，一直到屏幕底边
function hitDock(x, y) {
  if (!appState || dockShell.classList.contains('auto-hidden')) return false;
  const g = geo();
  const xr = x - g.shellLeft;
  const half = lay.extra / 2;
  if (xr < -half || xr > g.shellW + half) return false;
  const magTop = g.tileBottom - T * (1 + (magMax(g) - 1) * lay.A) * 0.92;
  return y >= Math.min(g.shellTop, magTop) && y <= window.innerHeight + 1;
}

// ============================================================================
// 名称标签
// ============================================================================
function updateHover() {
  const g = lay.geo;
  let hit = null;
  if (g && lay.inside && !anyPopupOpen() && !(drag && drag.started) && !dockShell.classList.contains('auto-hidden')) {
    const xr = lay.x - g.shellLeft;
    for (const sl of g.slots) {
      if (sl.item && xr >= sl.curL && xr < sl.curR) { hit = sl; break; }
    }
  }
  const el = hit ? hit.el : null;
  if (el !== lay.tipMuted) lay.tipMuted = null;
  const text = el && el !== lay.tipMuted ? el.dataset.tip || '' : '';
  if (el !== lay.hovered || (el && !text && tooltipEl.classList.contains('visible'))) {
    lay.hovered = el;
    if (text && text !== lay.tipText) {
      tooltipEl.textContent = text;
      lay.tipText = text;
      lay.tipW = tooltipEl.offsetWidth; // 只在换图标时量一次
    }
    tooltipEl.classList.toggle('visible', Boolean(text));
  }
  if (hit && text) {
    const cx = g.shellLeft + (hit.curL + hit.curR) / 2;
    // 按图标整块的顶边算、留一段固定间隙（macOS 的名称标签浮在图标上方）。以前按「图标顶上有 10% 透明边」算，
    // Windows 应用图标和缩略图都是铺满整块的，标签就压在图标顶上（还盖住角标）
    const iconTop = g.tileBottom - T * hit.s;
    const bottom = window.innerHeight - iconTop + Math.round(T * 0.14);
    const left = clamp(cx - lay.tipW / 2, 6, window.innerWidth - lay.tipW - 6);
    tooltipEl.style.transform = `translate3d(${left.toFixed(1)}px,${(-bottom).toFixed(1)}px,0)`;
  }
}

function hideTooltip() {
  lay.hovered = null;
  tooltipEl.classList.remove('visible');
}

// ============================================================================
// 自动隐藏 / 鼠标穿透
// ============================================================================
// 多块屏：Dock 换屏时先藏住（hopping）；前台的最大化 / 全屏窗口不在 Dock 这块屏上时不用藏（fgHere）
let hopping = false;
let fgHere = true;
// 前台窗口有没有压到程序坞（按程序坞没藏起来时的位置算：offsetTop 不受收起动画的 transform 影响，不会藏了又出来来回闪）
function fgCoversDock() {
  const r = systemInfo && systemInfo.fgRectDip;
  if (!r || !dockShell) return false;
  let x = 0, y = 0, el = dockShell;
  while (el) { x += el.offsetLeft || 0; y += el.offsetTop || 0; el = el.offsetParent; }
  const L = window.screenX + x, T = window.screenY + y, R = L + dockShell.offsetWidth;
  if (!dockShell.offsetWidth) return false;
  return r.bottom > T + 4 && r.top < T && r.right > L + 4 && r.left < R - 4;
}

// 自动隐藏打开时，鼠标离开程序坞以后等多久收起（设置里选，默认 1 秒）；最少 minMs，免得鼠标擦边时闪
function dockHideDelayMs(minMs) {
  const s = (appState && appState.settings) || {};
  const sec = Number.isFinite(Number(s.dockHideDelay)) ? Number(s.dockHideDelay) : 1;
  return Math.max(minMs, Math.round(sec * 1000));
}

// 前台是真全屏（游戏、无边框全屏、F11）：碰底边也不滑出来（设置「全屏时碰到边缘也显示」打开时照旧）
function fsEdgeLocked() {
  const st = (appState && appState.settings) || {};
  return Boolean(systemInfo && systemInfo.isFullscreen) && fgHere && st.fullscreenAutoHide !== false && st.fullscreenEdgeReveal !== true;
}

function updateAutoHideState() {
  if (hopping) { dockShell.classList.add('auto-hidden'); hideTooltip(); return; }
  // 自动隐藏（默认关）：打开时和 macOS 一样，鼠标不在程序坞上就收起，碰屏幕底边再出来；关着时一直显示，只有全屏时收起
  const autoHideOn = Boolean(appState && appState.settings && appState.settings.dockAutoHide === true);
  // 全屏（设置里「全屏时自动隐藏」默认开）：不管程序坞自动隐藏开没开都收起来，碰底边再出来
  const st = (appState && appState.settings) || {};
  const fsHide = Boolean(systemInfo && (systemInfo.isFullscreen || systemInfo.barCoverFs)) && st.fullscreenAutoHide !== false;
  // 最大化的窗口铺满整个屏幕（设置默认开）：和全屏一样让开，鼠标碰底边再滑出来
  const maxHide = Boolean(systemInfo && (systemInfo.fgMaximized || systemInfo.barCoverMax)) && st.maximizeCoversMenubar !== false; // 底下盖着最大化窗口（前台是浮层 / 小窗时）也让开
  const locked = fsEdgeLocked() && !ctxOpen && !winPopoverOpen && !dlPopoverOpen && !drag;
  const shouldHide = locked || ((autoHideOn || ((fsHide || maxHide) && fgHere)) && Date.now() > genieHoldUntil && !isHoveringDock && !isHoveringPopover && !isEdgeRevealed && !ctxOpen && !winPopoverOpen && !dlPopoverOpen && !drag);
  if (shouldHide !== dockShell.classList.contains('auto-hidden') && typeof sampleSlide === 'function') sampleSlide(shouldHide ? 'dock-down' : 'dock-up');
  dockShell.classList.toggle('auto-hidden', shouldHide);
  if (shouldHide) hideTooltip();
}

// 主程序有时会自己把窗口改回穿透（截图遮罩结束、全屏收起菜单栏…）而网页不知道：同样的状态也每 0.4 秒重发一次，
// 否则网页以为「正在接收点击」不再发，窗口却一直穿透，按钮全都点不了（1.0.4 修）
let lastDockIgnore = true, lastDockIgnoreSent = 0;
function setDockIgnore(ignore) {
  const now = performance.now();
  if (ignore === lastDockIgnore && now - lastDockIgnoreSent < 400) return;
  lastDockIgnore = ignore; lastDockIgnoreSent = now;
  window.macShell.setIgnoreMouse('dock', ignore);
}

function anyPopupOpen() {
  return ctxOpen || winPopoverOpen || dlPopoverOpen;
}

let popupFlagSent = false;
function syncMouseIgnore() {
  setDockIgnore(!isHoveringDock && !isHoveringPopover && !anyPopupOpen() && !drag);
  const open = anyPopupOpen();
  if (open !== popupFlagSent && window.macShell.dockPopupOpen) { popupFlagSent = open; window.macShell.dockPopupOpen(open); }
}
// 点了程序坞窗口外面（桌面、别的应用）：菜单、堆栈、窗口列表都收起来
if (window.macShell.onOutsideDown) {
  window.macShell.onOutsideDown((m) => {
    if (!m || m.inside) return; // 点在程序坞窗口里：页面自己的 mousedown 会处理
    if (ctxOpen) hideContextMenu();
    if (winPopoverOpen) hideWinPopover();
    if (dlPopoverOpen) hideDownloadsStack();
  });
}

function onDockEnter() {
  clearTimeout(edgeHideTimer);
  isHoveringDock = true;
  isEdgeRevealed = true;
  updateAutoHideState();
}

function onDockLeave() {
  isHoveringDock = false;
  hideTooltip();
  edgeHideTimer = setTimeout(() => {
    if (!isHoveringDock && !ctxOpen) {
      isEdgeRevealed = false;
      updateAutoHideState();
    }
  }, dockHideDelayMs(300));
  scheduleFrame(); // 放大缓回去；缓完再补上推迟的重建
}

// 点了会盖住 Dock 的东西（启动台 / 聚焦）以后，短时间内不再因为鼠标还停在原地而重新放大
let pointerSuppressUntil = 0;

let lastPointerAt = 0;
function trackPointer(x, y) {
  if (x !== lay.realX || y !== lay.realY) lastPointerAt = performance.now();
  lay.realX = x;
  lay.realY = y;
  if (ctxOpen && lay.freeze) return; // 菜单开着：程序坞定住（见 showContextMenu）
  lay.x = x;
  lay.y = y;
  const inside = Boolean(drag && drag.started) || (Date.now() >= pointerSuppressUntil && hitDock(x, y));
  if (inside !== lay.inside) {
    lay.inside = inside;
    if (inside) onDockEnter();
    else onDockLeave();
  }
  lay.target = inside && magEnabled() && !ctxOpen && !(drag && drag.started) ? 1 : 0;
  if (inside || lay.A > 0 || lay.hovered) scheduleFrame();

  // 鼠标穿透：只在 Dock / 弹出菜单 / 触发角 / 底边感应条上接收鼠标；菜单开着时整窗接收（点空白处关菜单，和 macOS 一样）
  let overUI = inside || Boolean(drag) || anyPopupOpen();
  if (!overUI) {
    const W = window.innerWidth;
    const H = window.innerHeight;
    if (y >= H - 10 && (x <= 10 || x >= W - 10)) overUI = true;
    else if (y >= H - 6 && x >= W * 0.15 && x <= W * 0.85) overUI = true;
  }
  setDockIgnore(!overUI);
}

document.addEventListener('mousemove', (e) => trackPointer(e.clientX, e.clientY));
document.documentElement.addEventListener('mouseleave', () => {
  if (drag) return;
  resetDockPointer();
});

// 鼠标「离开」Dock：放大从当前位置缓回去（不改 lay.x，免得一下跳回原大小）、藏名字标签、
// 取消按下变暗和按住弹菜单的计时。主进程在鼠标离开 Dock 区域、启动台开关时会发 dock-pointer-out——
// 启动台这种全屏窗口盖住 Dock 时 Dock 收不到 mouseleave，不复原的话图标会一直停在放大+按下+标签的样子。
function resetDockPointer(suppressMs = 0) {
  if (suppressMs) pointerSuppressUntil = Date.now() + suppressMs;
  dockShell.querySelectorAll('.dock-item').forEach((el) => {
    if (el._cancelPress) el._cancelPress();
    else el.classList.remove('pressed');
  });
  if (drag && drag.started) return; // 拖动中由拖动自己收尾
  drag = null; // 按下了还没拖起来的，作废
  lay.tipMuted = null;
  if (lay.inside) {
    lay.inside = false;
    onDockLeave();
  }
  lay.target = 0;
  hideTooltip();
  syncMouseIgnore();
  scheduleFrame();
}

function spawnPoof(x, y) {
  const p = document.createElement('div');
  p.className = 'poof-burst';
  p.style.left = `${x}px`;
  p.style.top = `${y}px`;
  document.body.appendChild(p);
  setTimeout(() => p.remove(), 450);
}

// 弹出面板/菜单放在 Dock 板子上方
function popupBottom() {
  const g = geo();
  return Math.round(window.innerHeight - g.shellTop + 8);
}

function anchorCenterX(anchorEl) {
  const g = geo();
  const sl = g.slots.find((s) => s.el === anchorEl);
  if (sl) return g.shellLeft + sl.left + sl.w / 2; // 静止位置（菜单打开时放大会收回去）
  const r = anchorEl.getBoundingClientRect();
  return r.left + r.width / 2;
}

// ============================================================================
// 下载堆栈（网格）
// ============================================================================
function escapeHtml(t) {
  return String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// 堆栈显示的名字：换过文件夹就用文件夹名，没换就是「下载」
function stackName() {
  const d = appState && appState.settings && appState.settings.dockStackDir;
  return d ? (String(d).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '下载') : '下载';
}

async function toggleDownloadsStack(anchorEl) {
  if (dlPopoverOpen) {
    hideDownloadsStack();
    return;
  }
  hideContextMenu();
  hideWinPopover();
  const data = await window.macShell.listDownloadsStack();
  dlPopover.innerHTML = `
    <div class="dl-head"><span>${escapeHtml((data && data.name) || '下载')}</span><button class="dl-open">在访达中打开</button></div>
    <div class="dl-grid"></div>
  `;
  dlPopover.querySelector('.dl-open').addEventListener('click', (ev) => {
    ev.stopPropagation();
    hideDownloadsStack();
    if (data && data.dir) window.macShell.openPath(data.dir);
  });
  const grid = dlPopover.querySelector('.dl-grid');
  const items = (data && data.items) || [];
  if (items.length === 0) {
    grid.innerHTML = '<div class="dl-empty">没有项目</div>';
  } else {
    items.forEach((it, i) => {
      const cell = document.createElement('div');
      cell.className = 'dl-cell';
      cell.title = it.name;
      cell.innerHTML = `${it.isDir ? DL_FOLDER_SVG : DL_FILE_SVG}<div class="dl-name"></div>`;
      cell.querySelector('.dl-name').textContent = it.name;
      cell.addEventListener('click', (ev) => {
        ev.stopPropagation();
        hideDownloadsStack();
        window.macShell.openPath(it.path);
      });
      cell.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        hideDownloadsStack();
        window.macShell.revealInExplorer(it.path);
      });
      grid.appendChild(cell);
      // 文件换成真实图标（前 16 个，逐个取，不一次起一堆进程）
      if (!it.isDir && i < 16 && window.macShell.extractIcon) {
        loadDlIcon(cell, it.path, i);
      }
    });
  }
  const bottom = popupBottom();
  dlPopover.style.bottom = `${bottom}px`;
  dlPopover.style.maxHeight = `${Math.max(80, window.innerHeight - bottom - 30)}px`;
  grid.style.maxHeight = `${Math.max(40, window.innerHeight - bottom - 30 - 44)}px`;
  const cx = anchorCenterX(anchorEl);
  dlPopover.style.left = `${Math.round(clamp(cx - 176, 8, window.innerWidth - 360))}px`;
  dlPopover.style.right = 'auto';
  dlPopover.classList.add('visible');
  dlPopoverOpen = true;
  dlAnchor = anchorEl;
  lay.target = 0;
  scheduleFrame();
  syncMouseIgnore();
}

let dlIconChain = Promise.resolve();
function loadDlIcon(cell, filePath) {
  dlIconChain = dlIconChain.then(async () => {
    if (!dlPopoverOpen || !cell.isConnected) return;
    try {
      const res = await window.macShell.extractIcon(filePath);
      const src = res && (res.iconDataUrl || (res.iconPath ? toFileUrl(res.iconPath) : ''));
      if (src && cell.isConnected) {
        const img = document.createElement('img');
        img.className = 'dl-ico';
        img.style.objectFit = 'contain';
        img.src = src;
        cell.querySelector('.dl-ico').replaceWith(img);
      }
    } catch {}
  });
}

function hideDownloadsStack() {
  if (!dlPopoverOpen) return;
  dlPopover.classList.remove('visible');
  dlPopoverOpen = false;
  syncMouseIgnore();
}

// ============================================================================
// 多窗口一览（右键「显示所有窗口」/ 再次点击前台的多窗口应用）
// ============================================================================
winPopover.addEventListener('mouseenter', () => {
  clearTimeout(popoverHideTimer);
  isHoveringPopover = true;
  syncMouseIgnore();
});
winPopover.addEventListener('mouseleave', () => {
  isHoveringPopover = false;
});
// Smooth mouse-wheel -> horizontal scroll on multi-window preview strip
winPopover.addEventListener('wheel', (e) => {
  if (winPopover.scrollWidth <= winPopover.clientWidth) return;
  e.preventDefault();
  const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
  winPopover.scrollLeft += delta * 1.35;
}, { passive: false });

function showWinPopover(anchorEl, wins) {
  if (!wins || wins.length < 1 || ctxOpen) {
    hideWinPopover();
    return;
  }
  hideDownloadsStack();
  clearTimeout(popoverHideTimer);
  winPopover.innerHTML = '';
  wins.forEach((w) => {
    const card = document.createElement('div');
    card.className = 'win-pop-card';
    card.title = w.title || w.appName || w.processName;
    const thumbHtml = w.thumbPath
      ? `<img class="win-pop-thumb" src="${toFileUrl(w.thumbPath, thumbBust())}" alt="" onerror="this.style.visibility='hidden'" />`
      : '<div class="win-pop-thumb"></div>';
    card.innerHTML = `<button class="win-pop-close" title="关闭窗口">×</button>${thumbHtml}<div class="win-pop-title"></div>`;
    card.querySelector('.win-pop-title').textContent = w.title || w.appName || w.processName;
    card.querySelector('.win-pop-close').addEventListener('click', (ev) => {
      ev.stopPropagation();
      window.macShell.closeWindow(w.hwnd);
      card.remove();
      if (winPopover.children.length === 0) hideWinPopover();
    });
    card.addEventListener('click', (ev) => {
      ev.stopPropagation();
      hideWinPopover();
      window.macShell.focusWindow(w.hwnd, Math.round(anchorCenterX(anchorEl)));
    });
    winPopover.appendChild(card);
  });

  const estWidth = Math.min(720, wins.length * 164 + 16);
  const cx = anchorCenterX(anchorEl);
  winPopover.style.bottom = `${popupBottom()}px`;
  winPopover.style.left = `${Math.round(clamp(cx - estWidth / 2, 12, window.innerWidth - estWidth - 12))}px`;
  winPopover.classList.add('visible');
  winPopoverOpen = true;
  lay.target = 0;
  scheduleFrame();
  syncMouseIgnore();
}

function hideWinPopover() {
  if (!winPopoverOpen && !winPopover.classList.contains('visible')) return;
  winPopover.classList.remove('visible');
  winPopoverOpen = false;
  isHoveringPopover = false;
  syncMouseIgnore();
}

// ============================================================================
// 触发角 / 底边感应条
// ============================================================================
edgeTrigger.addEventListener('mouseenter', () => {
  if (fsEdgeLocked()) return;
  clearTimeout(edgeHideTimer);
  isEdgeRevealed = true;
  updateAutoHideState();
});

edgeTrigger.addEventListener('mouseleave', () => {
  edgeHideTimer = setTimeout(() => {
    if (!isHoveringDock) {
      isEdgeRevealed = false;
      updateAutoHideState();
    }
  }, dockHideDelayMs(450));
});

// 触发角：在主进程里按鼠标位置判断（main.js 的 hotCornerTick）

// ============================================================================
// 右键菜单（macOS Dock 菜单：窗口列表 / 选项 ▸ / 显示所有窗口 / 隐藏 / 退出）
// ============================================================================
document.addEventListener('mousedown', (e) => {
  if (ctxOpen && !ctxMenu.contains(e.target) && !ctxSub.contains(e.target)) {
    hideContextMenu();
    // 和 macOS 一样：点菜单外面只是关菜单
    if (!e.target.closest || !e.target.closest('.dock-item')) e.stopPropagation();
  }
  if (dlPopoverOpen && !dlPopover.contains(e.target) && !(dlAnchor && dlAnchor.contains(e.target))) hideDownloadsStack();
  if (winPopoverOpen && !winPopover.contains(e.target)) hideWinPopover();
}, true);

document.addEventListener('mouseup', (e) => {
  if (!ctxOpen || !ctxPress || e.button !== ctxPress.button) return;
  const press = ctxPress;
  ctxPress = null; // 这一按只管一次松开
  const row = e.target.closest && e.target.closest('.ctx-item');
  if (!row || row.classList.contains('disabled')) return;
  // 刚按下就松开、没怎么动：不算选（菜单留着，再点）
  const held = performance.now() - press.at > 320 || Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6;
  if (!held) return;
  e.stopPropagation();
  if (row._sub) { openSubmenu(row, row._sub); return; }
  const run = row._run;
  hideContextMenu();
  if (run) run(e);
}, true);

if (window.macShell.onMenuEscPressed) window.macShell.onMenuEscPressed(() => { if (ctxOpen) hideContextMenu(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (ctxOpen) hideContextMenu();
    if (winPopoverOpen) hideWinPopover();
    if (dlPopoverOpen) hideDownloadsStack();
  }
});

function buildMenuRows(container, actions, isSub) {
  container.innerHTML = '';
  let hasCheck = false;
  actions.forEach((act) => {
    if (act.sep) {
      const sep = document.createElement('div');
      sep.className = 'ctx-sep';
      container.appendChild(sep);
      return;
    }
    const row = document.createElement('div');
    row.className = 'ctx-item' + (act.disabled ? ' disabled' : '');
    row.textContent = act.label;
    if (act.checked || act.mark) {
      hasCheck = true;
      const c = document.createElement('span');
      c.className = 'ctx-check';
      c.textContent = act.checked ? '✓' : act.mark;
      row.appendChild(c);
    }
    if (act.sub) {
      const a = document.createElement('span');
      a.className = 'ctx-arrow';
      a.innerHTML = '<svg width="7" height="11" viewBox="0 0 7 11"><path d="M1.2 1.2 5.6 5.5 1.2 9.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      row.appendChild(a);
      row._sub = act.sub;
      row.addEventListener('mouseenter', () => openSubmenu(row, act.sub));
      row.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openSubmenu(row, act.sub);
      });
    } else {
      if (!isSub) row.addEventListener('mouseenter', closeSubmenu);
      row._run = act.disabled ? null : act.run;
      row.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (act.disabled) return;
        hideContextMenu();
        if (act.run) act.run(ev);
      });
    }
    container.appendChild(row);
  });
  return hasCheck;
}

function closeSubmenu() {
  ctxSub.classList.remove('visible');
  ctxMenu.querySelectorAll('.ctx-item.hot').forEach((r) => r.classList.remove('hot'));
}

function openSubmenu(row, actions) {
  closeSubmenu();
  row.classList.add('hot');
  buildMenuRows(ctxSub, typeof actions === 'function' ? actions() : actions, true);
  ctxSub.style.bottom = 'auto';
  ctxSub.style.top = '0px';
  ctxSub.style.left = '0px';
  ctxSub.style.maxHeight = `${window.innerHeight - 30}px`;
  ctxSub.classList.add('visible');
  const rr = row.getBoundingClientRect();
  const mr = ctxMenu.getBoundingClientRect();
  const w = ctxSub.offsetWidth;
  const h = ctxSub.offsetHeight;
  let left = mr.right - 3;
  if (left + w > window.innerWidth - 4) left = mr.left - w + 3;
  const top = clamp(rr.top - 5, 26, window.innerHeight - h - 4);
  ctxSub.style.left = `${Math.round(left)}px`;
  ctxSub.style.top = `${Math.round(top)}px`;
}

// 和 macOS 一样：菜单开着时程序坞定在按下那一刻的样子——被点的图标保持放大，别的图标不再跟着鼠标动；
// 菜单浮在放大后的图标上方。press：这次菜单是不是按下（右键按下 / 左键长按）弹出来的，按住拖到某项松开就选它
let ctxPress = null;
let ctxOpenedAt = 0;
let pendingPress = null; // 右键按下 / 左键长按弹菜单时记下这一按（菜单可能要等一下数据才出来）
function notePress(ev, button) {
  pendingPress = ev ? { button, clientX: ev.clientX, clientY: ev.clientY, t: performance.now() } : null;
}
function showContextMenu(anchorEl, actions, press) {
  if (!press && pendingPress && performance.now() - pendingPress.t < 1500) press = pendingPress;
  pendingPress = null;
  hideWinPopover();
  hideDownloadsStack();
  closeSubmenu();
  buildMenuRows(ctxMenu, actions, false);
  const g = geo();
  applyLayout(); // 换到另一个图标上右键时，先按现在的鼠标位置把放大算好再定菜单位置
  const sl = g.slots.find((x) => x.el === anchorEl);
  // 被点的图标一定是放得最大的那个：菜单开着时程序坞定住的样子和松开后跟鼠标的样子不一样，
  // 在定住的程序坞上点另一个图标，按鼠标位置算出来的最大的可能是旁边那个 → 以被点的图标为中心
  if (sl && lay.A > 0) {
    const xr = lay.x - g.shellLeft;
    if (!(xr >= sl.curL && xr < sl.curR)) { lay.x = g.shellLeft + sl.center; applyLayout(); }
  }
  const iconTop = sl ? g.tileBottom - T * (sl.s || 1) : g.shellTop;
  const bottom = Math.max(popupBottom(), Math.round(window.innerHeight - iconTop + T * 0.14));
  ctxMenu.style.bottom = `${bottom}px`;
  ctxMenu.style.maxHeight = `${Math.max(60, window.innerHeight - bottom - 26)}px`; // 上面留阴影的位置
  ctxMenu.style.left = '0px';
  ctxMenu.classList.add('visible');
  const w = ctxMenu.offsetWidth;
  const cx = sl ? g.shellLeft + (sl.curL + sl.curR) / 2 : anchorCenterX(anchorEl);
  ctxMenu.style.left = `${Math.round(clamp(cx - w / 2, 6, window.innerWidth - w - 6))}px`;
  ctxOpen = true;
  ctxOpenedAt = performance.now();
  // 程序坞窗口不抢焦点，键盘按键到不了这里：借全局的 Esc（和菜单栏菜单一样），按 Esc 关菜单
  try { if (window.macShell.setMenuEsc) window.macShell.setMenuEsc(true); } catch { }
  lay.freeze = true;
  ctxPress = press ? { button: press.button, at: performance.now(), x: press.clientX, y: press.clientY } : null;
  dockShell.classList.add('ctx-open');
  hideTooltip();
  scheduleFrame();
  syncMouseIgnore();
}

function hideContextMenu() {
  if (!ctxOpen && !ctxMenu.classList.contains('visible')) return;
  // 排查「右键菜单一打开就关」：刚开不到 1.5 秒就被关掉时记下是哪条路关的
  try {
    const dt = performance.now() - ctxOpenedAt;
    if (ctxOpen && dt < 1500 && window.macShell.diagLog) {
      const st = String(new Error().stack || '').split('\n').slice(2, 5).map((l) => l.trim().replace(/\(.*[\\/]/, '(')).join(' < ');
      window.macShell.diagLog('dock-ctx-quickclose', { dt: Math.round(dt), st });
    }
  } catch { }
  ctxMenu.classList.remove('visible');
  closeSubmenu();
  if (ctxOpen) { try { if (window.macShell.setMenuEsc) window.macShell.setMenuEsc(false); } catch { } }
  ctxOpen = false;
  lay.freeze = false;
  ctxPress = null;
  dockShell.classList.remove('ctx-open');
  trackPointer(lay.realX != null ? lay.realX : lay.x, lay.realY != null ? lay.realY : lay.y); // 收菜单后跟上鼠标现在的位置
  syncMouseIgnore();
  if (pendingRender && !isHoveringDock) {
    pendingRender = false;
    renderDock(true);
  }
}

function truncate(s, n) {
  s = String(s || '');
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function isPathLike(p) {
  return /^[a-zA-Z]:[\\/]|^\\\\/.test(String(p || ''));
}

// 一个应用的标准菜单
// 「退出」：和 macOS 一样真的退出（抖音、微信这类点关闭只是缩到托盘，以前 Dock 里退出等于没退）
// 「退出」：真正退出（缩到托盘的也退）。软件不理关闭、窗口又开在眼前时，像 macOS 一样问一句要不要强制退出
async function quitDockApp(pid, wins, anchorEl, name) {
  if (!pid || !window.macShell.quitAppFull) {
    (wins || []).forEach((w) => window.macShell.closeWindow(w.hwnd));
    return;
  }
  const r = await window.macShell.quitAppFull(pid).catch(() => null);
  // 系统进程（比如商店应用被系统收掉后只剩外框）不能整个结束：只关它的窗口
  if (r && r.error === 'protected') { (wins || []).forEach((w) => window.macShell.closeWindow(w.hwnd)); return; }
  if (r && r.stubborn && anchorEl && anchorEl.isConnected) {
    showContextMenu(anchorEl, [
      { label: `「${truncate(name || '应用', 20)}」没有响应退出`, disabled: true },
      { sep: true },
      { label: '强制退出', run: () => window.macShell.quitAppFull(pid, true) },
      { label: '取消', run: () => { } },
    ]);
  }
}

// 「登录时打开」的勾：开着的开机启动程序（主进程读 Windows 的 Run / 启动文件夹，缓存着）；固定的快捷方式先换成 exe
let loginExes = new Set();
const loginExeOf = new Map(); // 快捷方式 → exe
function prefetchLogin(target) {
  window.macShell.loginItems().then((l) => { loginExes = new Set(l || []); }).catch(() => { });
  const t = String(target || '');
  if (t && /\.lnk$/i.test(t) && !loginExeOf.has(t)) window.macShell.loginExe(t).then((e) => loginExeOf.set(t, e || '')).catch(() => { });
}
function loginExeFor(target) {
  const t = String(target || '');
  return /\.lnk$/i.test(t) ? (loginExeOf.get(t) || '') : (/\.exe$/i.test(t) ? t : '');
}

function appMenuActions({ name, wins, pinned, onKeepToggle, revealPath, loginTarget, openRun, quitAll, forcePid, newWindowRun, newWindowTarget, multiOpen, showAllRun, altKey }) {
  const actions = [];
  const sorted = (wins || []).slice(0, 12);
  if (sorted.length) {
    sorted.forEach((w) => {
      actions.push({
        label: truncate(w.title || name, 46),
        checked: Boolean(w.isForeground) && !w.isMinimized,
        mark: w.isMinimized ? '◆' : '',
        run: () => window.macShell.focusWindow(w.hwnd),
      });
    });
    actions.push({ sep: true });
  }
  // 新建窗口（浏览器还有无痕 / 隐私窗口）：认得出这个应用怎么开新窗口才显示
  const nw = !newWindowRun && newWindowTarget && window.macShell.newWindowSpec ? window.macShell.newWindowSpec(newWindowTarget) : null;
  if (newWindowRun) {
    actions.push({ label: '新建窗口', run: newWindowRun });
    actions.push({ sep: true });
  } else if (nw && nw.ok) {
    actions.push({ label: '新建窗口', run: () => window.macShell.newAppWindow(newWindowTarget, false) });
    if (nw.priv) actions.push({ label: nw.priv, run: () => window.macShell.newAppWindow(newWindowTarget, true) });
    actions.push({ sep: true });
  } else if (multiOpen && multiOpen.exe && window.macShell.multiOpen) {
    // 开着的软件没有「新建窗口」的办法（微信这类只许开一个）：再开一份（多开）
    actions.push({ label: '再开一个', run: () => window.macShell.multiOpen(multiOpen.exe, multiOpen.pids || [], name) });
    actions.push({ sep: true });
  }
  // 选项 ▸（和 macOS 一样：在程序坞中保留 / 登录时打开 / 在…中显示）。子菜单打开时才生成，勾是最新的
  if (loginTarget) prefetchLogin(loginTarget);
  const opts = () => {
    const o = [];
    if (onKeepToggle) o.push({ label: '在程序坞中保留', checked: pinned, run: onKeepToggle });
    const exe = loginTarget ? loginExeFor(loginTarget) : '';
    if (exe) {
      const on = loginExes.has(exe.toLowerCase());
      o.push({ label: '登录时打开', checked: on, run: () => window.macShell.setLoginItem(exe, !on, name).then((r) => { if (r && r.ok) prefetchLogin(''); }) });
    }
    if (revealPath) o.push({ label: '在资源管理器中显示', run: () => window.macShell.revealInExplorer(revealPath) });
    return o;
  };
  if (onKeepToggle || revealPath || loginTarget) {
    actions.push({ label: '选项', sub: opts });
    actions.push({ sep: true });
  }
  if (sorted.length) {
    if (showAllRun && sorted.length > 1) actions.push({ label: '显示所有窗口', run: showAllRun });
    // macOS 的「隐藏」：这个应用的窗口全部收起来（不进右边的最小化区、不播动画），点一下图标就都回来
    actions.push({
      label: '隐藏',
      run: () => window.macShell.hideAppWindows(sorted.map((w) => String(w.hwnd))),
    });
    if (altKey && forcePid) actions.push({ label: '强制退出', run: () => window.macShell.killPid(forcePid) });
    else if (quitAll) actions.push({ label: '退出', run: quitAll });
  } else if (openRun) {
    actions.push({ label: '打开', run: openRun });
    if (altKey && forcePid) actions.push({ label: '强制退出', run: () => window.macShell.killPid(forcePid) });
  }
  // 去掉末尾多余的分隔线
  while (actions.length && actions[actions.length - 1].sep) actions.pop();
  return actions;
}

function thumbBust() {
  return Math.floor(Date.now() / 8000);
}

function toFileUrl(p, bust) {
  return window.macShell.fileUrl(p, bust);
}

// ============================================================================
// 数据 -> Dock 模型
// ============================================================================
const recentOrder = new Map();
let recentSeq = 0;

function computeModel() {
  const pinned = (appState && appState.pinnedApps) || [];
  const pendingTodos = ((appState && appState.todos) || []).filter((t) => !t.done).length;
  const pinnedProcesses = new Set();

  const pinnedEntries = pinned.map((app) => {
    const matchProc = (app.processMatch || '').toLowerCase();
    if (matchProc) pinnedProcesses.add(matchProc);
    let matchingWins = [];
    let matchingTray = null;
    if (app.id === 'finder') {
      matchingWins = openWindows.filter((w) => w.className === 'CabinetWClass' || w.className === 'ExploreWClass');
    } else if (matchProc) {
      matchingWins = openWindows.filter((w) => (w.processName || '').toLowerCase().includes(matchProc));
      matchingTray = trayApps.find(
        (t) => (t.processName || '').toLowerCase().includes(matchProc) || (t.name || '').toLowerCase() === (app.name || '').toLowerCase()
      ) || null;
    }
    const matchingWin = matchingWins.find((w) => w.isForeground) || matchingWins.find((w) => !w.isMinimized) || matchingWins[0] || null;
    return { app, matchingWin, matchingWins, matchingTray, badge: app.id === 'notes' ? pendingTodos : 0 };
  });

  // 没固定的运行中应用（按进程归组；只剩最小化窗口的应用也算在运行，和 macOS 一样）
  const groupedRecent = new Map();
  for (const w of openWindows) {
    const p = (w.processName || '').toLowerCase();
    if (!p || pinnedProcesses.has(p)) continue;
    if (!groupedRecent.has(p)) groupedRecent.set(p, []);
    groupedRecent.get(p).push(w);
  }
  // 应用自带的辅助程序（装在应用目录的子文件夹里，比如抖音的 tray\douyin_widget.exe）开了窗口：
  // 算到主应用名下，不在程序坞上多出一个同名图标（点它启动的是辅助程序，一闪就退）
  const pinnedDirs = pinned.map((a) => appDirOf(a.path)).filter(Boolean);
  const runDirs = new Map();
  for (const [p, ws] of groupedRecent) { const d = appDirOf((ws.find((w) => isPathLike(w.exePath)) || {}).exePath); if (d) runDirs.set(p, d); }
  for (const [p, ws] of [...groupedRecent]) {
    const d = runDirs.get(p);
    if (!d) continue;
    if (pinnedDirs.some((pd) => pd !== d && d.startsWith(pd))) { groupedRecent.delete(p); continue; }
    for (const [q, dq] of runDirs) {
      if (q === p || dq === d || !d.startsWith(dq) || !groupedRecent.has(q)) continue;
      groupedRecent.get(q).push(...ws);
      groupedRecent.delete(p);
      break;
    }
  }
  // 顺序按第一次出现的先后固定（和 macOS 一样），不跟着窗口前后层次变——不然每切一次应用 Dock 就重排、重画
  for (const k of groupedRecent.keys()) if (!recentOrder.has(k)) recentOrder.set(k, recentSeq++);
  const recentGroups = Array.from(groupedRecent.entries())
    .sort((a, b) => recentOrder.get(a[0]) - recentOrder.get(b[0]))
    .map((e) => e[1])
    .slice(0, 14);

  // 最小化的格子按「什么时候最小化的」排，新的接在最右边（下载堆栈左边），和 macOS 一样，也和神奇效果的落点一致。
  // 以前按系统窗口层次排，刚最小化的窗口排到最前面：动画落在右边、格子却出现在左边，整排再挪一下（1.0.13 修）
  // 正在飞进来的窗口也算：窗口列表可能还没报「已最小化」（慢的电脑上要等好一会儿），格子要和动画同时长出来
  const minAll = openWindows.filter((w) => (w.isMinimized && w.dockMin !== false) || genieIncoming.has(String(w.hwnd)) || genieHidden.has(String(w.hwnd)));
  for (const k of [...genieThumb.keys()]) if (!minAll.some((w) => String(w.hwnd) === k)) genieThumb.delete(k);
  const minLive = new Set(minAll.map((w) => String(w.hwnd)));
  for (const k of [...minSince.keys()]) if (!minLive.has(k) && !genieIncoming.has(k)) minSince.delete(k);
  minAll.forEach((w, i) => { const k = String(w.hwnd); if (!minSince.has(k)) minSince.set(k, genieIncoming.get(k) || (performance.timeOrigin + performance.now() + i * 0.001)); });
  const minimizedWins = minAll.slice().sort((a, b) => minSince.get(String(a.hwnd)) - minSince.get(String(b.hwnd))).slice(-8);
  const trashCount = systemInfo.recycleCount || 0;

  const fingerprint = JSON.stringify({
    p: pinnedEntries.map((x) => [x.app.id, x.app.name, x.matchingWins.map((w) => `${w.hwnd}:${w.isMinimized ? 1 : 0}`).join(','), Boolean(x.matchingWin || x.matchingTray), x.matchingTray ? x.matchingTray.pid : '', x.badge, Boolean(x.app.iconDataUrl)]),
    r: recentGroups.map((grp) => [grp[0].processName, grp[0].appName || '', grp.map((w) => `${w.hwnd}:${w.isMinimized ? 1 : 0}`).join(',')]),
    m: minimizedWins.map((w) => [w.hwnd, w.iconPath, w.thumbPath || '']),
    t: trashCount > 0 ? 1 : 0,
    rq: recentQuit.map((e) => e.proc).join(','),
    sd: stackName(),
    tc: trashCount,
    g: [[...genieIncoming.keys()], [...genieHidden], [...genieLeaving.keys()]],
  });

  return { pinnedEntries, recentGroups, minimizedWins, trashCount, fingerprint };
}

// ============================================================================
// 位图图标：判断形状（macOS 风格自带留白的方块 / 满幅方块 / 其他），决定怎么摆
// ============================================================================
const iconShapeCache = new Map();

function classifyIcon(img) {
  const N = 64;
  const c = document.createElement('canvas');
  c.width = N;
  c.height = N;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, N, N);
  const data = g.getImageData(0, 0, N, N).data; // 跨源会抛错，外面兜底
  const a = (x, y) => data[(y * N + x) * 4 + 3];
  let minX = N; let minY = N; let maxX = -1; let maxY = -1;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (a(x, y) > 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return { kind: 'jail' };
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  if (bh < bw - 3 || bh > bw + 9) return { kind: 'jail' };
  let opaque = 0;
  let total = 0;
  const yEnd = Math.min(N, minY + bw);
  for (let y = minY; y < yEnd; y++) {
    for (let x = minX; x <= maxX; x++) {
      total++;
      if (a(x, y) > 200) opaque++;
    }
  }
  if (opaque / total < 0.86) return { kind: 'jail' };
  if (bw <= 58) return { kind: 'full', minX, minY, bw, N };
  return { kind: 'bleed' };
}

function applyIconShape(wrap, img, info) {
  wrap.classList.remove('pending', 'jail', 'bleed', 'full');
  wrap.classList.add(info.kind);
  if (info.kind === 'full') {
    const k = 100 / info.bw;
    img.style.width = `${(info.N * k).toFixed(2)}%`;
    img.style.height = `${(info.N * k).toFixed(2)}%`;
    img.style.left = `${(-info.minX * k).toFixed(2)}%`;
    img.style.top = `${(-info.minY * k).toFixed(2)}%`;
  }
}

function setupBitmapIcon(wrap, img, src) {
  const cached = iconShapeCache.get(src);
  if (cached) {
    applyIconShape(wrap, img, cached);
    return;
  }
  wrap.classList.add('pending');
  const done = () => {
    let info;
    try { info = classifyIcon(img); } catch { info = { kind: 'jail' }; }
    iconShapeCache.set(src, info);
    applyIconShape(wrap, img, info);
  };
  if (img.complete && img.naturalWidth) done();
  else {
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', () => applyIconShape(wrap, img, { kind: 'jail' }), { once: true });
  }
}

// ============================================================================
// 一个 Dock 格子
// ============================================================================
const bounceStarts = new Map(); // key -> 开始时间（重建 DOM 时接着跳）

function startBounce(el, key, count = BOUNCE_COUNT) {
  bounceStarts.set(key, { t: Date.now(), count });
  el.classList.remove('bouncing', 'bounce-once');
  const lift = el.querySelector(':scope > .dock-lift');
  if (lift) lift.style.animationDelay = '';
  void el.offsetWidth;
  el.classList.add(count > 1 ? 'bouncing' : 'bounce-once');
  setTimeout(() => {
    const b = bounceStarts.get(key);
    if (b && Date.now() - b.t >= BOUNCE_MS * count - 20) bounceStarts.delete(key);
  }, BOUNCE_MS * count + 30);
}

function makeTileShell(key, tip) {
  const el = document.createElement('div');
  el.className = 'dock-item';
  if (key) el.dataset.key = key;
  el.dataset.tip = tip || '';
  const lift = document.createElement('div');
  lift.className = 'dock-lift';
  const scale = document.createElement('div');
  scale.className = 'dock-scale';
  lift.appendChild(scale);
  el.appendChild(lift);
  return { el, lift, scale };
}

// 右键一按下就弹菜单（和 macOS 一样）。Windows 上 contextmenu 要等松开右键才来，每次都慢一拍（1.0.5）
function onRightPress(el, fn) {
  el.addEventListener('mousedown', (ev) => {
    if (ev.button !== 2) return;
    ev.preventDefault();
    ev.stopPropagation();
    el._rightPressAt = performance.now();
    notePress(ev, 2);
    fn(ev);
  });
  el.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (performance.now() - (el._rightPressAt || 0) < 2000) return; // 按下时已经弹过了
    fn(ev);
  });
}

// 按下变暗；按住 0.48 秒弹出菜单（macOS 的按住 Dock 图标）
function attachPress(el, onLongPress) {
  let timer = null;
  el.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    el.classList.add('pressed');
    el._longPressed = false;
    clearTimeout(timer);
    if (onLongPress) {
      const at = { clientX: ev.clientX, clientY: ev.clientY };
      timer = setTimeout(() => {
        if (drag && drag.started) return;
        el._longPressed = true;
        el.classList.remove('pressed');
        notePress(at, 0); // 还按着左键：拖到某项松开就选它（和 macOS 一样）
        onLongPress(el);
      }, 480);
    }
  });
  const cancel = () => {
    clearTimeout(timer);
    el.classList.remove('pressed');
  };
  el.addEventListener('mouseup', cancel);
  el.addEventListener('mouseleave', cancel);
  el._cancelPress = cancel;
}

function createDockItem({ key, ident, name, iconHtml, bare, iconPath, iconDataUrl, isRunning, badge, noBounce, onClick, onContextMenu }) {
  const { el, scale } = makeTileShell(key, name);
  if (ident) el.dataset.ident = String(ident).toLowerCase(); // 同一个应用（进程名）：固定 / 取消固定时认得出是同一个图标，挪过去而不是一个消失一个冒出来
  if (isRunning) el.classList.add('running');

  const wrap = document.createElement('div');
  wrap.className = 'dock-icon-wrap' + (bare ? ' bare' : '');
  if (iconHtml) {
    wrap.innerHTML = iconHtml;
  } else if (iconDataUrl || iconPath) {
    const img = document.createElement('img');
    const src = iconDataUrl || toFileUrl(iconPath);
    img.src = src;
    img.alt = '';
    img.draggable = false;
    wrap.appendChild(img);
    setupBitmapIcon(wrap, img, src);
  } else {
    wrap.classList.add('letter');
    wrap.textContent = (name || '?').slice(0, 2).toUpperCase();
  }
  scale.appendChild(wrap);

  if (badge && badge > 0) {
    const b = document.createElement('div');
    b.className = 'dock-badge';
    b.textContent = badge > 99 ? '99+' : String(badge);
    scale.appendChild(b);
  }

  const dot = document.createElement('div');
  dot.className = 'dock-dot';
  el.appendChild(dot);

  // 重建 DOM 时弹跳接着跳（应用起来了就不再接着跳）
  const b = key && bounceStarts.get(key);
  if (b && !isRunning) {
    const elapsed = Date.now() - b.t;
    if (elapsed < BOUNCE_MS * b.count) {
      el.classList.add(b.count > 1 ? 'bouncing' : 'bounce-once');
      el.querySelector(':scope > .dock-lift').style.animationDelay = `-${elapsed}ms`;
    }
  }

  attachPress(el, onContextMenu);

  el.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (el._longPressed || el._dragged) {
      el._longPressed = false;
      el._dragged = false;
      return;
    }
    hideContextMenu();
    if (!isRunning && key && !noBounce) {
      lay.tipMuted = el;
      tooltipEl.classList.remove('visible');
      startBounce(el, key);
    }
    if (onClick) onClick(ev);
  });

  if (onContextMenu) {
    onRightPress(el, (ev) => {
      if (el._cancelPress) el._cancelPress();
      onContextMenu(el, ev);
    });
  }
  return el;
}

// ============================================================================
// 最小化窗口格子：缩略图按比例放进格子（和 macOS 一样四周留空、小圆角、淡阴影、右下角应用小图标）；
// 没有缩略图（MacGlass 启动前就最小化的、截不到的）就把应用图标大大地放在格子中间
// ============================================================================
const blankThumbs = new Set(); // 加载失败 / 全黑全透明的缩略图地址，重建时直接走图标

function fitMinThumb(img) {
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  if (!nw || !nh) return;
  const a = nw / nh;
  // 格子是正方形：宽高百分比可以互换着算
  if (a >= 1) {
    img.style.width = '100%';
    img.style.height = `${(100 / a).toFixed(2)}%`;
  } else {
    img.style.height = '100%';
    img.style.width = `${(100 * a).toFixed(2)}%`;
  }
  img.classList.remove('loading');
}

function thumbLooksBlank(img) {
  try {
    const N = 32;
    const c = document.createElement('canvas');
    c.width = N;
    c.height = N;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, N, N);
    const d = g.getImageData(0, 0, N, N).data;
    let lit = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 16) continue;
      if (d[i] + d[i + 1] + d[i + 2] > 36) lit++;
    }
    return lit < N * N * 0.01;
  } catch {
    return false; // 读不了像素就当它是好的
  }
}

function addMinBadge(tile, iconSrc) {
  if (!iconSrc) return;
  const badge = document.createElement('img');
  badge.className = 'dock-min-badge';
  badge.alt = '';
  badge.draggable = false;
  badge.addEventListener('error', () => badge.remove(), { once: true });
  badge.src = iconSrc;
  tile.appendChild(badge);
}

// 没有画面的最小化窗口（MacGlass 启动前就最小化了 / 截出来是黑的）：先放应用图标，同时请主进程补截一张，
// 补好了换成窗口画面（和 macOS 一样，程序坞右边是窗口缩略图）
const minSnapThumb = new Map(); // hwnd -> { path, at }
if (window.macShell.onMinSnapDone) {
  window.macShell.onMinSnapDone((m) => {
    if (!m || !m.hwnd || !m.path) return;
    minSnapThumb.set(String(m.hwnd), { path: m.path, at: Date.now() });
    renderDock();
  });
}
function fillMinFallback(tile, iconSrc, hwnd) {
  if (hwnd && window.macShell.requestMinSnap && !minSnapThumb.has(String(hwnd))) window.macShell.requestMinSnap(hwnd);
  tile.innerHTML = '';
  tile.classList.add('fallback');
  if (iconSrc) {
    const img = document.createElement('img');
    img.className = 'dock-min-icon';
    img.alt = '';
    img.draggable = false;
    img.addEventListener('error', () => {
      img.remove();
      if (!tile.querySelector('.dock-min-generic')) tile.insertAdjacentHTML('beforeend', GENERIC_WINDOW_SVG);
    }, { once: true });
    img.src = iconSrc;
    tile.appendChild(img);
  } else {
    tile.insertAdjacentHTML('beforeend', GENERIC_WINDOW_SVG);
  }
}

// 没有任何图标时：macOS 通用应用图标的样子（浅灰圆角方块 + 窗口符号）
const GENERIC_WINDOW_SVG = '<svg class="dock-min-generic" viewBox="0 0 64 64"><defs><linearGradient id="gwb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fdfdfe"/><stop offset="1" stop-color="#e3e5e9"/></linearGradient></defs><rect x="3" y="3" width="58" height="58" rx="13.5" fill="url(#gwb)" stroke="rgba(0,0,0,0.12)" stroke-width="0.8"/><rect x="14" y="17" width="36" height="30" rx="4" fill="#ffffff" stroke="#8e939c" stroke-width="2.2"/><path d="M14 25h36" stroke="#8e939c" stroke-width="2.2"/><circle cx="19" cy="21" r="1.4" fill="#ff5f57"/><circle cx="23.5" cy="21" r="1.4" fill="#febc2e"/><circle cx="28" cy="21" r="1.4" fill="#28c840"/></svg>';

// ============================================================================
// 渲染
// ============================================================================
// 这个窗口现在是不是前台：用每 0.5 秒更新的 systemInfo（Dock 不再为前台切换整个重画）
function isFgWin(w) {
  if (!w) return false;
  if (systemInfo && systemInfo.foregroundHwnd) return String(systemInfo.foregroundHwnd) === String(w.hwnd);
  return Boolean(w.isForeground);
}

// 和 macOS 一样点程序坞上的应用：切到这个应用；已经在用它了（窗口在前台）就什么都不做（不会像 Windows 任务栏那样最小化）；
// 窗口全都最小化了就还原最近最小化的那个
function dockClickApp(wins, mainWin, anchorX) {
  hideWinPopover();
  // 图标还在（鼠标停在 Dock 上没重排）但窗口全没了：应用已经退出，重新打开它
  const alive = new Set(openWindows.map((w) => String(w.hwnd)));
  if (wins.length && !wins.some((w) => alive.has(String(w.hwnd)))) {
    const exe = (wins.find((w) => isPathLike(w.exePath)) || {}).exePath;
    if (exe) window.macShell.launchTarget(exe);
    renderDock(true); // 鼠标还停在 Dock 上也马上换成最新的样子，不留一个点了没反应的旧图标
    return;
  }
  const visible = wins.filter((w) => !w.isMinimized);
  if (visible.length) {
    if (visible.some(isFgWin)) return;
    const w = mainWin && !mainWin.isMinimized ? mainWin : visible[0];
    window.macShell.focusWindow(w.hwnd, anchorX);
    return;
  }
  const w = wins.slice().sort((a, b) => (minSince.get(String(b.hwnd)) || 0) - (minSince.get(String(a.hwnd)) || 0))[0];
  if (w) window.macShell.focusWindow(w.hwnd, anchorX);
}

// 和 macOS「在程序坞中显示最近使用的 App」一样：没固定的应用退出后，图标留在中间这一段（没有小圆点），最多 3 个，点一下再打开
const RECENT_QUIT_KEY = 'mg.dock.recentQuit';
let recentQuit = [];
try { recentQuit = (JSON.parse(localStorage.getItem(RECENT_QUIT_KEY) || '[]') || []).filter((e) => e && e.proc && e.exe).slice(0, 3); } catch { recentQuit = []; }
const recentInfo = new Map(); // 正在运行、没固定的应用：proc → { proc, name, exe, iconPath }
// 应用的安装目录（exe 所在文件夹，小写、带结尾的 \）。系统目录、Program Files 根这种公共目录不算（不然系统里的程序全被认成一家）
function appDirOf(p) {
  const s = String(p || '').replace(/\//g, '\\');
  const i = s.lastIndexOf('\\');
  if (i <= 0) return '';
  const d = s.slice(0, i + 1).toLowerCase();
  const parts = d.split('\\').filter(Boolean);
  if (parts.length < 3) return '';
  if (/^[a-z]:\\windows\\/.test(d)) return '';
  if (/^[a-z]:\\program files( \(x86\))?\\(common files\\|windowsapps\\)?$/.test(d)) return '';
  return d;
}
// 一看就是辅助程序的进程名（xxx_widget、xxx_tray、xxx-helper、updater…）
const HELPER_PROC_RE = /[_\-.](widget|helper|tray|update|updater|crashpad|crashreport|crash|service|svc|daemon|agent|launcher|host|renderer|gpu|utility)$/i;
let quitCheckTimer = 0;
function scheduleQuitCheck() {
  if (quitCheckTimer) return;
  quitCheckTimer = setTimeout(() => { quitCheckTimer = 0; renderDock(true); }, 4200);
}
function saveRecentQuit() { try { localStorage.setItem(RECENT_QUIT_KEY, JSON.stringify(recentQuit)); } catch { } }
function removeRecentQuit(proc) {
  recentQuit = recentQuit.filter((e) => e.proc !== proc);
  saveRecentQuit();
  renderDock(true);
}

let recentSeen = false; // 第一次画 Dock 时不播进场动画
// 鼠标停在 Dock 上时整排不重建（放大会跳），但窗口已经关掉的最小化格子不能一直留着（点了没反应）：
// 鼠标静止 0.45 秒、没开菜单、没在拖，就补一次重画把它拿掉（macOS 也是当场拿掉）
let deadTileTimer = null;
function armDeadTileFlush() {
  if (deadTileTimer) return;
  deadTileTimer = setTimeout(function tick() {
    deadTileTimer = null;
    if (!pendingRender) return;
    const alive = new Set(openWindows.map((w) => String(w.hwnd)));
    const dead = [...document.querySelectorAll('[data-key^="min:"]')].some((el) => !alive.has(el.dataset.key.slice(4)) && !genieIncoming.has(el.dataset.key.slice(4)));
    if (!dead) return;
    if (ctxOpen || (drag && drag.started) || performance.now() - lastPointerAt < 450) { deadTileTimer = setTimeout(tick, 250); return; }
    renderDock(true);
  }, 450);
}

function renderDock(force = false) {
  if (!appState) return;
  const model = computeModel();
  if (!force && model.fingerprint === lastRenderFingerprint) return;

  // 鼠标在 Dock 上、菜单开着、正在拖动时不重建（不然放大会跳）；离开后补上
  if (!force && (isHoveringDock || ctxOpen || lay.A > 0)) {
    pendingRender = true;
    armDeadTileFlush();
    return;
  }
  if (drag && drag.started) {
    pendingRender = true;
    return;
  }

  // 诊断：记下每次整个重画是哪一部分变了（闪烁排查用）
  try {
    if (window.macShell.diagLog) {
      const a = lastRenderFingerprint ? JSON.parse(lastRenderFingerprint) : {};
      const b = JSON.parse(model.fingerprint);
      const changed = Object.keys(b).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
      window.macShell.diagLog('dock-render', { force, changed });
    }
  } catch { }
  lastRenderFingerprint = model.fingerprint;
  pendingRender = false;
  hideTooltip();
  const flipBefore = captureDockFlip();
  requestAnimationFrame(afterDockLayout);

  // 1. 固定的应用
  zonePinned.innerHTML = '';
  model.pinnedEntries.forEach(({ app, matchingWin, matchingWins, matchingTray, badge }, idx) => {
    const removable = app.id !== 'finder' && app.id !== 'launchpad';
    const isRunning = Boolean(matchingWin || matchingTray);
    const item = createDockItem({
      key: `pin:${app.id}`,
      ident: (matchingWin && matchingWin.processName) || (matchingTray && matchingTray.processName) || app.processMatch || '', // 正在运行的进程名优先（显示桌面时窗口要缩进这里）
      name: app.name,
      iconHtml: app.icon ? (BUILTIN_ICONS[app.icon] || '') : '',
      iconPath: app.iconPath || (matchingTray ? matchingTray.iconPath : '') || (matchingWin ? matchingWin.iconPath : ''),
      iconDataUrl: app.iconDataUrl || (matchingTray ? matchingTray.iconDataUrl : '') || (matchingWin ? matchingWin.iconDataUrl : ''),
      isRunning,
      badge,
      noBounce: isVirtualTarget(app.target), // 启动台是浮层，不弹跳
      onClick: () => {
        const anchorX = Math.round(anchorCenterX(item));
        // 「开始」：MacGlass 自己的开始菜单，从这个图标上方长出来（底边贴着程序坞）
        if (app.target === '__startmenu__') { window.macShell.toggleStartMenu(startAnchorOf(item)); return; }
        if (matchingWins.length && !isVirtualTarget(app.target)) {
          dockClickApp(matchingWins, matchingWin, anchorX);
        } else if (matchingTray && !isVirtualTarget(app.target)) {
          window.macShell.wakeApp(matchingTray.pid, matchingTray.name, matchingTray.exePath, matchingTray.hwnd);
        } else {
          // 启动台是盖住整个屏幕的浮层：Dock 收不到鼠标离开，自己先复原
          if (app.target === '__spotlight__') resetDockPointer(700);
          window.macShell.launchTarget(app.target).then((r) => {
            if (r && r.missing && item.isConnected) {
              // 固定的应用找不到了（卸载了、挪走了、所在的硬盘没插）：说清楚，给一个移除的入口（和 macOS 的问号一样）
              const stopB = () => { bounceStarts.delete(`pin:${app.id}`); item.classList.remove('bouncing', 'bounce-once'); };
              stopB();
              showContextMenu(item, [
                { label: `找不到「${truncate(app.name || '应用', 20)}」`, disabled: true },
                { sep: true },
                ...(removable ? [{ label: '从程序坞中移除', run: () => window.macShell.unpinApp(app.id) }] : []),
                { label: '好', run: () => { } },
              ]);
            }
          }).catch(() => { });
        }
      },
      onContextMenu: (anchorEl, ev) => {
        const exe = (matchingWin && matchingWin.exePath) || (matchingTray && matchingTray.exePath) || (isPathLike(app.target) ? app.target : '');
        const actions = appMenuActions({
          name: app.name,
          wins: isVirtualTarget(app.target) ? [] : matchingWins,
          pinned: true,
          onKeepToggle: removable ? () => window.macShell.unpinApp(app.id) : null,
          revealPath: app.id === 'finder' || app.id === 'launchpad' ? '' : exe,
          loginTarget: app.id === 'finder' || app.id === 'launchpad' ? '' : (exe || app.target),
          openRun: () => {
            if (matchingTray && !isVirtualTarget(app.target)) window.macShell.wakeApp(matchingTray.pid, matchingTray.name, matchingTray.exePath, matchingTray.hwnd);
            else {
              if (!isVirtualTarget(app.target) && !isRunning) startBounce(anchorEl, `pin:${app.id}`);
              window.macShell.launchTarget(app.target);
            }
          },
          // 访达不能退出（和 macOS 一样）
          quitAll: app.id === 'finder' ? null : () => quitDockApp(((matchingWin && matchingWin.pid) || (matchingTray && matchingTray.pid) || 0), matchingWins, anchorEl, app.name),
          forcePid: app.id === 'finder' ? 0 : ((matchingWin && matchingWin.pid) || (matchingTray && matchingTray.pid) || 0),
          newWindowRun: app.id === 'finder' ? () => window.macShell.launchTarget(app.target) : null,
          newWindowTarget: isVirtualTarget(app.target) ? '' : (exe || app.target),
          multiOpen: isRunning && isPathLike(exe) && /\.exe$/i.test(exe) ? { exe, pids: [(matchingWin && matchingWin.pid) || (matchingTray && matchingTray.pid) || 0].filter(Boolean) } : null,
          showAllRun: () => showWinPopover(anchorEl, matchingWins),
          altKey: Boolean(ev && ev.altKey),
        });
        showContextMenu(anchorEl, actions);
      },
    });
    attachDrag(item, { idx, app, removable });
    zonePinned.appendChild(item);
  });

  // 2. 没固定的运行中应用
  // 和 macOS 一样：新出现的图标从 0 宽长出来、把两边挤开；退出的图标收起来，不再凭空出现/消失
  const st0 = (appState && appState.settings) || {};
  const animOk = recentSeen && st0.reduceMotion !== true;
  const oldRecent = [...zoneRecent.children].filter((e) => e.dataset && e.dataset.key && !e.classList.contains('dock-leave'));
  const oldKeys = oldRecent.map((e) => e.dataset.key);
  const hadRecent = divRecent.style.display === 'block';
  zoneRecent.innerHTML = '';
  // 刚退出的（上次还在运行、这次没了，也没被固定）：记进「最近使用」
  const runningProcs = new Set(model.recentGroups.map((g) => (g[0].processName || '').toLowerCase()));
  const pinnedProcs = new Set(model.pinnedEntries.map((e) => (e.app.processMatch || '').toLowerCase()).filter(Boolean));
  // 窗口一时不在列表里（程序卡了一下、正在滑动）不算退出：消失超过 4 秒才算；缩到托盘里还在运行的（微信关掉窗口）也不算
  const trayProcs = new Set((trayApps || []).map((t) => (t.processName || '').toLowerCase()).filter(Boolean));
  let rqChanged = false;
  const nowMs = Date.now();
  for (const [proc, info] of [...recentInfo]) {
    if (runningProcs.has(proc)) { info.goneAt = 0; continue; }
    if (!info.goneAt) info.goneAt = nowMs;
    if (nowMs - info.goneAt < 4000) { scheduleQuitCheck(); continue; }
    recentInfo.delete(proc);
    if (pinnedProcs.has(proc) || trayProcs.has(proc) || !info.exe || HELPER_PROC_RE.test(proc)) continue;
    recentQuit = [info, ...recentQuit.filter((e) => e.proc !== proc)].slice(0, 3);
    rqChanged = true;
  }
  model.recentGroups.forEach((g) => {
    const w0 = g[0];
    const proc = (w0.processName || '').toLowerCase();
    if (proc) recentInfo.set(proc, { proc, name: w0.appName || w0.processName, exe: isPathLike(w0.exePath) ? w0.exePath : '', iconPath: w0.iconPath || '', goneAt: 0 });
  });
  const rqBefore = recentQuit.length;
  recentQuit = recentQuit.filter((e) => !runningProcs.has(e.proc) && !pinnedProcs.has(e.proc));
  if (rqChanged || recentQuit.length !== rqBefore) saveRecentQuit();
  // 辅助程序、装在别的应用（运行中 / 固定的）目录里的程序不显示；同名的只留一个
  const knownDirs = [...model.recentGroups.map((g) => appDirOf((g.find((w) => isPathLike(w.exePath)) || {}).exePath)), ...((appState && appState.pinnedApps) || []).map((a) => appDirOf(a.path))].filter(Boolean);
  const seenNames = new Set(model.recentGroups.map((g) => String(g[0].appName || g[0].processName || '').toLowerCase()));
  const rqShown = recentQuit.filter((e) => {
    if (trayProcs.has(e.proc) || HELPER_PROC_RE.test(e.proc)) return false;
    const d = appDirOf(e.exe);
    if (d && knownDirs.some((k) => k !== d && d.startsWith(k))) return false;
    const n = String(e.name || '').toLowerCase();
    if (n && seenNames.has(n)) return false;
    seenNames.add(n);
    return true;
  }).slice(0, 3);
  divRecent.style.display = model.recentGroups.length + rqShown.length > 0 ? 'block' : 'none';
  divRecent.classList.remove('dock-enter', 'dock-leave');
  if (animOk && !hadRecent && model.recentGroups.length + rqShown.length > 0) divRecent.classList.add('dock-enter');
  model.recentGroups.forEach((grp) => {
    const w = grp.find((x) => x.isForeground) || grp.find((x) => !x.isMinimized) || grp[0];
    const appName = w.appName || w.processName;
    const item = createDockItem({
      key: `run:${(w.processName || '').toLowerCase()}`,
      ident: w.processName || '',
      name: appName,
      iconPath: w.iconPath,
      iconDataUrl: w.iconDataUrl,
      isRunning: true,
      onClick: () => {
        dockClickApp(grp, w, Math.round(anchorCenterX(item)));
      },
      onContextMenu: (anchorEl, ev) => {
        const actions = appMenuActions({
          name: appName,
          wins: grp,
          pinned: false,
          onKeepToggle: () => window.macShell.pinApp({
            name: appName,
            target: w.exePath || w.processName,
            processMatch: w.processName,
            iconPath: w.iconPath,
            iconDataUrl: w.iconDataUrl,
          }),
          revealPath: isPathLike(w.exePath) ? w.exePath : '',
          loginTarget: isPathLike(w.exePath) ? w.exePath : '',
          quitAll: () => quitDockApp(w.pid || 0, grp, anchorEl, appName),
          forcePid: w.pid || 0,
          newWindowTarget: w.exePath || '',
          multiOpen: isPathLike(w.exePath) && /\.exe$/i.test(w.exePath) ? { exe: w.exePath, pids: [...new Set(grp.map((x) => x.pid).filter(Boolean))] } : null,
          showAllRun: () => showWinPopover(anchorEl, grp),
          altKey: Boolean(ev && ev.altKey),
        });
        showContextMenu(anchorEl, actions);
      },
    });
    if (animOk && !oldKeys.includes(item.dataset.key) && !flipBefore.byIdent.has(item.dataset.ident || '\u0000')) {
      item.classList.add('dock-enter');
      setTimeout(() => item.classList.remove('dock-enter'), 480);
    }
    zoneRecent.appendChild(item);
  });
  // 最近用过、已经退出的：图标留着，没有小圆点（键和运行时一样，退出时图标原地留下，不会缩掉再长出来）
  rqShown.forEach((e) => {
    const key = `run:${e.proc}`;
    const launch = (el) => {
      const tray = trayApps.find((t) => (t.processName || '').toLowerCase() === e.proc);
      if (tray) { window.macShell.wakeApp(tray.pid, tray.name, tray.exePath, tray.hwnd); return; }
      startBounce(el, key);
      window.macShell.launchTarget(e.exe).then((r) => {
        // 程序已经不在了：直接从程序坞拿掉
        if (r && r.missing) { removeRecentQuit(e.proc); return; }
        // 点了 20 秒还没有它的窗口、托盘图标（一闪就退的、只是个启动器的）：也拿掉，别留一个点了没反应的图标
        setTimeout(() => {
          const p = e.proc;
          const up = openWindows.some((w) => (w.processName || '').toLowerCase() === p) || (trayApps || []).some((t) => (t.processName || '').toLowerCase() === p);
          if (!up && recentQuit.some((x) => x.proc === p)) removeRecentQuit(p);
        }, 20000);
      }).catch(() => { });
    };
    const item = createDockItem({
      key,
      ident: e.proc,
      name: e.name,
      iconPath: e.iconPath,
      isRunning: false,
      onClick: () => launch(item),
      onContextMenu: (anchorEl, ev) => {
        const actions = appMenuActions({
          name: e.name,
          wins: [],
          pinned: false,
          onKeepToggle: () => { window.macShell.pinApp({ name: e.name, target: e.exe, processMatch: e.proc, iconPath: e.iconPath }); removeRecentQuit(e.proc); },
          revealPath: e.exe,
          loginTarget: e.exe,
          openRun: () => launch(anchorEl),
          altKey: Boolean(ev && ev.altKey),
        });
        actions.push({ sep: true }, { label: '从程序坞中移除', run: () => removeRecentQuit(e.proc) });
        showContextMenu(anchorEl, actions);
      },
    });
    if (animOk && !oldKeys.includes(key) && !flipBefore.byIdent.has(item.dataset.ident || '\u0000')) {
      item.classList.add('dock-enter');
      setTimeout(() => item.classList.remove('dock-enter'), 480);
    }
    zoneRecent.appendChild(item);
  });
  if (animOk) {
    const newKeys = new Set([...zoneRecent.children].map((e) => e.dataset.key));
    let ghosts = 0;
    const pinnedIdents = new Set([...zonePinned.children].map((e) => e.dataset.ident).filter(Boolean));
    oldRecent.forEach((el, i) => {
      if (newKeys.has(el.dataset.key)) return;
      if (el.dataset.ident && pinnedIdents.has(el.dataset.ident)) return; // 被「在程序坞中保留」挪到左边去了：不在原地收起
      el.classList.remove('bouncing', 'bounce-once', 'dock-enter');
      el.classList.add('dock-leave');
      zoneRecent.insertBefore(el, zoneRecent.children[i] || null);
      ghosts++;
      setTimeout(() => { if (el.parentNode) el.remove(); }, 400);
    });
    if (ghosts && model.recentGroups.length + rqShown.length === 0) {
      // 最后一个也退出了：分隔线跟着收起
      divRecent.style.display = 'block';
      divRecent.classList.add('dock-leave');
      setTimeout(() => { if (divRecent.classList.contains('dock-leave')) { divRecent.classList.remove('dock-leave'); divRecent.style.display = zoneRecent.children.length ? 'block' : 'none'; } }, 400);
    }
  }
  recentSeen = true;

  // 3. 最小化的窗口 + 下载 + 废纸篓
  zoneRight.innerHTML = '';
  const now = Date.now();
  const minimizedKeys = new Set(model.minimizedWins.map((w) => String(w.hwnd)));
  model.minimizedWins.forEach((w) => {
    const key = String(w.hwnd);
    const { el, scale } = makeTileShell(`min:${key}`, w.title || w.appName || w.processName);
    el.classList.add('dock-min-item');
    el.dataset.hwnd = key;
    if (genieHidden.has(key)) el.classList.add('genie-hidden');
    if (genieLeaving.has(key)) {
      el.classList.add('genie-leaving');
      el.style.animationDelay = `-${now - genieLeaving.get(key)}ms`;
    } else if (genieIncoming.has(key)) {
      // 格子还在长：接着长，不从头来
      el.classList.add('genie-slot');
      el.style.animationDelay = `-${now - genieIncoming.get(key)}ms`;
    }

    const tile = document.createElement('div');
    tile.className = 'dock-min-tile';
    const iconSrc = w.iconDataUrl || (w.iconPath ? toFileUrl(w.iconPath) : '');
    const snapped = minSnapThumb.get(key);
    const thumbPath = genieThumb.get(key) || (snapped && snapped.path) || w.thumbPath;
    if (thumbPath) {
      if (!minimizedSince.has(key)) minimizedSince.set(key, Date.now());
      const bust = genieThumb.has(key) ? genieIncoming.get(key) || minSince.get(key) : snapped ? snapped.at : minimizedSince.get(key);
      const src = toFileUrl(thumbPath, bust);
      if (blankThumbs.has(src)) {
        fillMinFallback(tile, iconSrc, key);
      } else {
        const img = document.createElement('img');
        img.className = 'dock-min-thumb loading';
        img.alt = '';
        img.draggable = false;
        // 先挂事件再给 src：加载好了按比例放进格子；坏图 / 全黑全透明（截不到的窗口）换成应用图标
        img.addEventListener('load', () => {
          if (thumbLooksBlank(img)) {
            blankThumbs.add(src);
            fillMinFallback(tile, iconSrc, key);
            return;
          }
          fitMinThumb(img);
        }, { once: true });
        img.addEventListener('error', () => {
          blankThumbs.add(src);
          fillMinFallback(tile, iconSrc, key);
        }, { once: true });
        img.src = src;
        tile.appendChild(img);
        addMinBadge(tile, iconSrc);
      }
    } else {
      fillMinFallback(tile, iconSrc, key);
    }
    scale.appendChild(tile);
    attachPress(el, null);

    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      hideContextMenu();
      // 窗口已经没了（应用退出了，鼠标还停在 Dock 上所以缩略图没来得及撤）：重新打开这个应用，不去还原一个不存在的窗口（以前一闪就没）
      if (!openWindows.some((x) => String(x.hwnd) === key)) {
        if (isPathLike(w.exePath)) window.macShell.launchTarget(w.exePath);
        el.classList.add('min-gone');
        renderDock(true);
        return;
      }
      window.macShell.focusWindow(w.hwnd);
    });
    onRightPress(el, () => {
      showContextMenu(el, [
        { label: '打开', run: () => window.macShell.focusWindow(w.hwnd) },
        { sep: true },
        { label: '关闭', run: () => window.macShell.closeWindow(w.hwnd) },
      ]);
    });
    zoneRight.appendChild(el);
  });
  // 动画正在飞过来、窗口列表里还没有它：先放一个空格子占位
  for (const [key, ts] of genieIncoming) {
    if (minimizedKeys.has(key)) continue;
    const slot = document.createElement('div');
    slot.className = 'dock-item dock-min-item genie-slot';
    slot.dataset.hwnd = key;
    slot.style.animationDelay = `-${now - ts}ms`;
    zoneRight.appendChild(slot);
  }

  // 下载堆栈（macOS 默认就在废纸篓左边）
  const dlItem = createDockItem({
    key: 'downloads',
    name: stackName(),
    iconHtml: BUILTIN_ICONS.downloads,
    bare: true,
    isRunning: true, // 不弹跳、不显示运行点
    onClick: () => toggleDownloadsStack(dlItem),
    // 和 macOS 的堆栈一样：排序方式、打开文件夹；Windows 上多一个「选择文件夹…」（macOS 是把文件夹拖进程序坞）
    onContextMenu: async (anchorEl) => {
      const data = await window.macShell.listDownloadsStack().catch(() => null);
      const name = (data && data.name) || '下载';
      const sort = (data && data.sort) || 'added';
      const sortItem = (val, label) => ({ label, checked: sort === val, run: () => window.macShell.setStackOption('sort', val) });
      const items = [
        { label: '打开堆栈', run: () => toggleDownloadsStack(dlItem) },
        { sep: true },
        { label: '排序方式', sub: [sortItem('name', '名称'), sortItem('added', '添加日期'), sortItem('modified', '修改日期'), sortItem('kind', '种类')] },
        { label: '选择文件夹…', run: () => window.macShell.chooseStackDir() },
      ];
      if (data && data.custom) items.push({ label: '恢复为“下载”', run: () => window.macShell.setStackOption('reset') });
      items.push({ sep: true }, { label: `打开“${name}”`, run: () => { if (data && data.dir) window.macShell.openPath(data.dir); } });
      showContextMenu(anchorEl, items);
    },
  });
  dlItem.classList.remove('running');
  zoneRight.appendChild(dlItem);

  const trashItem = createDockItem({
    key: 'trash',
    name: '废纸篓',
    iconHtml: model.trashCount > 0 ? BUILTIN_ICONS.trashFull : BUILTIN_ICONS.trashEmpty,
    bare: true,
    isRunning: true,
    onClick: () => window.macShell.openRecycleBin(),
    onContextMenu: (anchorEl) => {
      showContextMenu(anchorEl, [
        { label: '打开', run: () => window.macShell.openRecycleBin() },
        { sep: true },
        {
          label: '清倒废纸篓…',
          disabled: model.trashCount <= 0,
          // 和 macOS 一样先问一句（永久删除，不能撤销）：就在 Dock 菜单里确认，不弹别的窗口
          run: () => setTimeout(() => showContextMenu(anchorEl, [
            { label: `要永久抹掉废纸篓中的 ${model.trashCount} 个项目吗？`, disabled: true },
            { label: '此操作无法撤销。', disabled: true },
            { sep: true },
            { label: '清倒废纸篓', run: () => window.macShell.emptyRecycleBin() },
            { label: '取消', run: () => { } },
          ]), 140),
        },
      ]);
    },
  });
  trashItem.classList.remove('running');
  zoneRight.appendChild(trashItem);

  invalidateGeo();
  if (recentSeen && st0.reduceMotion !== true) playDockFlip(flipBefore);
}

// 重画前后同一个图标换了位置（固定 / 取消固定、旁边的图标插进来或拿走）：从旧位置平滑滑到新位置（和 macOS 一样），不跳。
// 先按键认，键变了（运行中 → 固定）再按应用认。用叠加动画（composite add），不碰放大引擎写在 style.transform 上的位移
function captureDockFlip() {
  const byKey = new Map();
  const byIdent = new Map();
  dockShell.querySelectorAll('.dock-item, .dock-divider').forEach((el) => {
    if (el.offsetParent === null || el.classList.contains('dock-leave')) return;
    const x = el.getBoundingClientRect().left;
    if (el.dataset.key) byKey.set(el.dataset.key, x);
    else if (el.id) byKey.set('#' + el.id, x);
    if (el.dataset.ident && !byIdent.has(el.dataset.ident)) byIdent.set(el.dataset.ident, x);
  });
  return { byKey, byIdent };
}
function playDockFlip(before) {
  if (!before || (!before.byKey.size && !before.byIdent.size)) return;
  const moves = [];
  dockShell.querySelectorAll('.dock-item, .dock-divider').forEach((el) => {
    if (el.offsetParent === null || el.classList.contains('dock-leave') || el.classList.contains('dock-enter')) return;
    const k = el.dataset.key || (el.id ? '#' + el.id : '');
    let x0 = k ? before.byKey.get(k) : undefined;
    if (x0 === undefined && el.dataset.ident) x0 = before.byIdent.get(el.dataset.ident);
    if (x0 === undefined) return;
    moves.push([el, x0]);
  });
  // 先全部量完再动（量一个动一个会每次都重新排版）
  const dxs = moves.map(([el, x0]) => x0 - el.getBoundingClientRect().left);
  moves.forEach(([el], i) => {
    const dx = dxs[i];
    if (Math.abs(dx) < 0.5) return;
    try {
      el.animate([{ transform: `translate3d(${dx.toFixed(2)}px,0,0)` }, { transform: 'translate3d(0,0,0)' }],
        { duration: 340, easing: 'cubic-bezier(.25,.8,.25,1)', composite: 'add' });
    } catch { }
  });
}

// ============================================================================
// 拖动排序（固定区）：图标跟着鼠标，其余图标平滑让位；拖出 Dock 松手 = 移除（噗一声）
// ============================================================================

function attachDrag(item, { idx, app, removable }) {
  item.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || drag) return;
    drag = { el: item, idx, app, removable, startX: ev.clientX, startY: ev.clientY, pointerId: ev.pointerId, started: false };
  });
}

document.addEventListener('pointermove', (ev) => {
  if (!drag) return;
  if (!drag.started) {
    // 左键其实已经松开了（松开那一下落在窗口外面 / 窗口正穿透，没收到 pointerup）：作废，不然下一次随手一动就当成拖图标，把刚打开的菜单关掉
    if ((ev.buttons & 1) === 0) { drag = null; return; }
    // 按住弹出了菜单（长按）：这时候移动是在菜单里挑选，不是拖图标（和 macOS 一样）
    if (ctxOpen) { drag = null; return; }
    if (Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) < 5) return;
    beginDrag(ev);
  }
  updateDrag(ev.clientX, ev.clientY);
});

document.addEventListener('pointerup', (ev) => {
  if (!drag) return;
  if (!drag.started) {
    drag = null;
    return;
  }
  endDrag(ev.clientX, ev.clientY);
});

function beginDrag(ev) {
  const g = geo();
  const src = drag.el;
  drag.started = true;
  if (src._cancelPress) src._cancelPress();
  src._dragged = true;
  try { src.setPointerCapture(drag.pointerId); } catch {}
  hideContextMenu();
  hideTooltip();
  const r = src.querySelector('.dock-scale').getBoundingClientRect();
  drag.grabX = ev.clientX - (r.left + r.width / 2);
  drag.grabY = ev.clientY - r.bottom;
  drag.others = [...zonePinned.querySelectorAll(':scope > .dock-item')].filter((e) => e !== src);
  drag.state = new Map();
  drag.others.forEach((e) => drag.state.set(e, { gap: 0, post: 0, keep: 1, tGap: 0, tPost: 0, tKeep: 1 }));
  drag.state.set(src, { gap: 0, post: 0, keep: 1, tGap: 0, tPost: 0, tKeep: drag.others.length ? 0 : 1 });
  drag.target = drag.idx;
  drag.removing = false;
  // 鬼影：复制一份图标跟着鼠标
  dragGhost.innerHTML = '';
  const lift = document.createElement('div');
  lift.className = 'dock-lift';
  const sc = src.querySelector('.dock-scale').cloneNode(true);
  sc.style.transform = '';
  lift.appendChild(sc);
  const label = document.createElement('div');
  label.className = 'ghost-remove';
  label.textContent = '移除';
  dragGhost.appendChild(lift);
  dragGhost.appendChild(label);
  dragGhost.classList.remove('settle', 'removing');
  dragGhost.classList.add('visible');
  src.classList.add('drag-source');
  drag.slabTop = g.shellTop;
  lay.target = 0;
  setDockIgnore(false);
  updateAutoHideState();
  scheduleFrame();
}

function updateDrag(x, y) {
  const g = geo();
  const gy = Math.max(30, y - drag.grabY - T); // 「移除」标签别被窗口顶边裁掉
  dragGhost.style.transform = `translate3d(${(x - drag.grabX - T / 2).toFixed(1)}px,${gy.toFixed(1)}px,0)`;
  const removing = drag.removable && y < drag.slabTop - T * 0.9;
  if (removing !== drag.removing) {
    drag.removing = removing;
    dragGhost.classList.toggle('removing', removing);
  }
  // 插到哪：按其余图标静止时的中心比
  const xr = x - g.shellLeft;
  let k = 0;
  for (const e of drag.others) {
    const sl = g.slots.find((s) => s.el === e);
    if (sl && sl.center < xr) k++;
  }
  drag.target = k;
  drag.others.forEach((e, i) => {
    const st = drag.state.get(e);
    st.tGap = !removing && i === k ? T : 0;
    st.tPost = !removing && i === drag.others.length - 1 && k === drag.others.length ? T : 0;
  });
  scheduleFrame();
}

function stepDrag(dt) {
  const f = 1 - Math.exp(-dt / 70);
  let moving = false;
  for (const st of drag.state.values()) {
    for (const [v, t] of [['gap', 'tGap'], ['post', 'tPost'], ['keep', 'tKeep']]) {
      const d = st[t] - st[v];
      if (Math.abs(d) < (v === 'keep' ? 0.002 : 0.1)) st[v] = st[t];
      else {
        st[v] += d * f;
        moving = true;
      }
    }
  }
  return moving;
}

async function endDrag(x, y) {
  const d = drag;
  const src = d.el;
  if (d.removing) {
    spawnPoof(x, Math.max(30, y - T / 2));
    dragGhost.classList.remove('visible');
    const res = await window.macShell.unpinApp(d.app.id);
    if (Array.isArray(res) && appState) appState.pinnedApps = res;
    finishDrag();
    return;
  }
  const to = d.target;
  if (to === d.idx) {
    // 放回原位：鬼影飞回格子
    settleGhostTo(src);
    setTimeout(() => {
      src.classList.remove('drag-source');
      finishDrag(false);
    }, 200);
    return;
  }
  // 鬼影落到空位上，再按新顺序重建
  const g = geo();
  const owner = to < d.others.length ? d.others[to] : d.others[d.others.length - 1];
  const sl = g.slots.find((s) => s.el === owner);
  if (sl) {
    const left = to < d.others.length ? sl.curL - T : sl.curR;
    dragGhost.classList.add('settle');
    dragGhost.style.transform = `translate3d(${(g.shellLeft + left).toFixed(1)}px,${(g.tileBottom - T).toFixed(1)}px,0)`;
  }
  const resP = window.macShell.reorderPinnedApps(d.idx, to);
  await new Promise((r) => setTimeout(r, 200));
  const res = await resP;
  if (Array.isArray(res) && appState) appState.pinnedApps = res;
  finishDrag();
}

function settleGhostTo(src) {
  const g = geo();
  const sl = g.slots.find((s) => s.el === src);
  if (!sl) return;
  dragGhost.classList.add('settle');
  dragGhost.style.transform = `translate3d(${(g.shellLeft + sl.left).toFixed(1)}px,${(g.tileBottom - T).toFixed(1)}px,0)`;
}

function finishDrag(rerender = true) {
  drag = null;
  dragGhost.classList.remove('visible', 'settle', 'removing');
  dragGhost.innerHTML = '';
  if (rerender) renderDock(true);
  else invalidateGeo();
  trackPointer(lay.x, lay.y);
  updateAutoHideState();
}

// 从资源管理器拖 .exe / .lnk / 文件到 Dock 上：固定到 Dock
dockShell.addEventListener('dragover', (e) => {
  if (e.dataTransfer && e.dataTransfer.types.includes('Files')) {
    e.preventDefault();
  }
});
dockShell.addEventListener('drop', (e) => {
  const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
  const filePath = files.length > 0 ? window.macShell.getFilePath(files[0]) : '';
  if (filePath) {
    e.preventDefault();
    const f = files[0];
    const cleanName = f.name.replace(/\.(exe|lnk|bat|cmd)$/i, '');
    window.macShell.pinApp({ name: cleanName, target: filePath, processMatch: cleanName.toLowerCase() });
  }
});

// ============================================================================
// 神奇效果握手
// ============================================================================
// 告诉主进程：下一个最小化格子在哪、每个最小化窗口的格子在哪（Dock 窗口内坐标，x 是格子中心，
// 都按不放大的静止尺寸算——offsetLeft 不受放大/自动隐藏的 transform 影响）
// 排查卡顿用：滑入滑出期间逐帧记时（帧数、最长间隔、超过 25ms 的帧数），远程读 window.__slidePerf
function sampleSlide(tag) {
  const start = performance.now();
  let last = start, n = 0, maxGap = 0, slow = 0;
  const tick = (t) => {
    const g = t - last; last = t; n++;
    if (g > maxGap) maxGap = g;
    if (g > 25) slow++;
    if (t - start < 600) requestAnimationFrame(tick);
    else {
      window.__slidePerf = window.__slidePerf || [];
      window.__slidePerf.push({ tag, frames: n, maxGap: Math.round(maxGap), slow });
      if (window.__slidePerf.length > 20) window.__slidePerf.shift();
    }
  };
  requestAnimationFrame(tick);
}

// 「开始」图标中心和程序坞上沿（屏幕 DIP）：开始菜单贴着程序坞、对准这个图标打开（单按 Win 键时也用它）
function startAnchorOf(el) {
  const r = el.getBoundingClientRect();
  const top = dockShell.getBoundingClientRect().top;
  return { x: window.screenX + r.left + r.width / 2, top: window.screenY + top };
}
let lastStartAnchor = '';
function reportStartAnchor() {
  const el = [...zonePinned.children].find((c) => c.dataset.key === 'pin:start');
  if (!el || !window.macShell.setStartAnchor) return;
  const a = startAnchorOf(el);
  const k = `${Math.round(a.x)},${Math.round(a.top)}`;
  if (k === lastStartAnchor) return;
  lastStartAnchor = k;
  window.macShell.setStartAnchor(a);
}

function reportDockMetrics() {
  reportStartAnchor();
  const g = measureGeo();
  if (!lay.geo) lay.geo = g;
  const dlSlot = g.slots.find((s) => s.el.parentElement === zoneRight && !s.el.classList.contains('dock-min-item'));
  if (!dlSlot) return;
  const inset = T * MIN_TILE_INSET; // 和 .dock-min-tile 的 inset 一致：动画落点 = 缩略图在格子里的位置
  const box = T - inset * 2;
  const metrics = {
    // 新格子插在下载堆栈前面；插进去后整排左移半格，新格子中心正好落在现在下载堆栈的左边缘
    next: { x: g.shellLeft + dlSlot.left, y: g.tileBottom - T + inset, w: box, h: box },
    tiles: {},
  };
  g.slots.forEach((s) => {
    // 还在长出来的格子不报（宽度还没到位，报了动画就落偏）；长完会再报一次
    if (!s.el.classList.contains('dock-min-item') || !s.el.dataset.hwnd || s.w < T * 0.98) return;
    const bw = s.w - inset * 2;
    metrics.tiles[s.el.dataset.hwnd] = { x: g.shellLeft + s.left + s.w / 2, y: g.tileBottom - s.w + inset, w: bw, h: bw };
  });
  // 每个应用图标的位置（按进程名）：显示桌面时窗口缩进自己应用的图标
  metrics.apps = {};
  g.slots.forEach((s) => {
    const id = s.item && s.el.dataset.ident;
    if (!id || metrics.apps[id] || s.el.classList.contains('dock-leave')) return;
    metrics.apps[id] = { x: g.shellLeft + s.left + s.w / 2, y: g.tileBottom - T + inset, w: box, h: box };
  });
  window.macShell.reportDockMetrics(metrics);
}

function afterDockLayout() {
  reportDockMetrics();
  for (const key of [...genieRevealPending]) {
    const el = zoneRight.querySelector(`.dock-min-item[data-hwnd="${CSS.escape(key)}"]`);
    if (!el || !el.querySelector('.dock-min-tile')) continue;
    genieRevealPending.delete(key);
    const img = el.querySelector('.dock-min-thumb');
    // 缩略图加载好了再让主进程撤掉动画，不然会空一下
    if (img && !img.complete) {
      const ack = () => window.macShell.dockTileShown(key);
      img.addEventListener('load', ack, { once: true });
      img.addEventListener('error', ack, { once: true });
    } else {
      window.macShell.dockTileShown(key);
    }
  }
}

// 最小化动画用的那张截图：Dock 格子里也用它（和动画最后一帧完全一样；系统另截的缩略图是窗口还原后的样子，最大化的窗口比例都不对）
const genieThumb = new Map(); // hwnd -> 截图路径
function onGenieDock({ hwnd, phase, thumb }) {
  const key = String(hwnd);
  const now = Date.now();
  if (phase === 'incoming' && thumb) {
    genieThumb.set(key, thumb);
    try { const im = new Image(); im.src = toFileUrl(thumb, now); if (im.decode) im.decode().catch(() => { }); } catch { }
  }
  if (phase === 'incoming') {
    genieIncoming.set(key, now);
    minSince.set(key, now); // 排到最右边，正是动画要落的地方
    genieHidden.add(key);
    genieLeaving.delete(key);
    genieHoldUntil = now + 1800;
    updateAutoHideState();
    setTimeout(() => {
      // 格子长完以后就是普通格子，不再带动画
      if (genieIncoming.get(key) === now) {
        genieIncoming.delete(key);
        renderDock(true);
      }
    }, GENIE_SLOT_MS + 20);
  } else if (phase === 'landed') {
    genieIncoming.delete(key);
    genieHidden.delete(key);
    genieRevealPending.add(key);
    genieHoldUntil = Date.now() + 600;
    setTimeout(() => {
      genieRevealPending.delete(key);
      updateAutoHideState();
    }, 1600);
  } else if (phase === 'outgoing') {
    genieLeaving.set(key, now);
    genieHidden.delete(key);
    genieHoldUntil = now + 900;
    updateAutoHideState();
    setTimeout(() => {
      if (genieLeaving.get(key) === now) {
        genieLeaving.delete(key);
        renderDock(true);
      }
    }, 1500);
  }
  renderDock(true); // 鼠标停在 Dock 上也要立刻更新
  scheduleFrame();
}

// ============================================================================
// 启动
// ============================================================================
// 图标都解码好了再滑上来（最多等 1.2 秒），不会出现程序坞先出来、图标再一个个蹦出来
async function bootReveal() {
  const t0 = performance.now();
  await new Promise((r) => setTimeout(r, 60));
  const imgs = [...document.querySelectorAll('#dock-shell img')];
  await Promise.race([Promise.all(imgs.map((i) => (i.decode ? i.decode().catch(() => { }) : null))), new Promise((r) => setTimeout(r, 1200))]);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  document.body.classList.add('boot-in');
  document.body.classList.remove('booting');
  setTimeout(() => document.body.classList.remove('boot-in'), 800);
  void t0;
}

async function init() {
  appState = await window.macShell.getState();
  openWindows = await window.macShell.listWindows();
  trayApps = (await window.macShell.listTrayApps()) || [];
  systemInfo = await window.macShell.getSystemInfo();
  const initialTheme = await window.macShell.getResolvedTheme();
  document.body.classList.toggle('theme-light', initialTheme === 'light');
  applySizing();
  renderDock(true);
  bootReveal();
  if (window.macShell.onShellExit) window.macShell.onShellExit(() => {
    document.body.classList.remove('boot-in', 'booting');
    document.body.classList.add('exiting');
  });

  window.macShell.onStateUpdate((st) => {
    appState = st;
    settlePreview(st);
    applySizing();
    if (!magEnabled()) lay.target = 0;
    updateAutoHideState();
    renderDock(false);
  });
  window.macShell.onWindowsUpdate((wins) => {
    openWindows = wins || [];
    // 还原完成后，窗口已经不在最小化列表里，收起动画的标记可以清了
    const minimized = new Set(openWindows.filter((w) => w.isMinimized).map((w) => String(w.hwnd)));
    for (const k of [...genieLeaving.keys()]) if (!minimized.has(k)) genieLeaving.delete(k);
    for (const k of [...minimizedSince.keys()]) if (!minimized.has(k)) minimizedSince.delete(k);
    // 鼠标停在 Dock 上时不重排，应用退出后它的缩略图会先留着：先淡掉，鼠标离开再撤
    const alive = new Set(openWindows.map((w) => String(w.hwnd)));
    zoneRight.querySelectorAll('.dock-min-item[data-hwnd]').forEach((el) => el.classList.toggle('min-gone', !alive.has(el.dataset.hwnd)));
    renderDock(genieRevealPending.size > 0 || genieIncoming.size > 0);
  });
  window.macShell.onGenieDock(onGenieDock);
  // 图标进出场（宽度 0 ↔ 一格）播完再量一次格子位置：以前只在开始时量，刚打开 / 关掉一个应用后马上最小化，落点差半格
  dockShell.addEventListener('animationend', (e) => {
    if (!/^(dockSlotIn|dockSlotOut|dockDivIn|dockDivOut|genie-slot-grow|genie-slot-shrink)$/.test(e.animationName)) return;
    invalidateGeo();
    requestAnimationFrame(reportDockMetrics);
  });
  window.addEventListener('resize', () => {
    applySizing();
    invalidateGeo();
    requestAnimationFrame(reportDockMetrics);
  });
  window.macShell.onTrayAppsUpdate((apps) => {
    trayApps = apps || [];
    renderDock(false);
  });
  window.macShell.onSystemInfo((info) => {
    systemInfo = info || systemInfo;
    updateAutoHideState();
    renderDock(false);
  });
  window.macShell.onThemeUpdate((t) => document.body.classList.toggle('theme-light', t === 'light'));
  if (window.macShell.onDockPointerOut) window.macShell.onDockPointerOut(() => resetDockPointer());
  if (window.macShell.onDockFgHere) window.macShell.onDockFgHere((h) => { fgHere = h !== false; updateAutoHideState(); });
  if (window.macShell.onDockHop) {
    window.macShell.onDockHop((phase) => {
      if (phase === 'out') {
        // 原来那块屏上快速滑下去
        hopping = true;
        dockShell.style.transition = 'transform 0.22s cubic-bezier(0.5, 0, 0.84, 0.36)';
        updateAutoHideState();
        return;
      }
      // 已经在新屏上：从底下滑上来；鼠标不往 Dock 上走的话过一会儿按原来的规则收起
      hopping = false;
      dockShell.style.transition = '';
      clearTimeout(edgeHideTimer);
      isEdgeRevealed = true;
      updateAutoHideState();
      edgeHideTimer = setTimeout(() => {
        if (!isHoveringDock && !ctxOpen) { isEdgeRevealed = false; updateAutoHideState(); }
      }, Math.max(1500, dockHideDelayMs(0)));
    });
  }
  // 拖图标、右键菜单、弹出层开着时告诉主进程：这时不换屏（换屏会让拖动坐标错位、弹层跟着跑）
  if (window.macShell.dockBusy) {
    let busySent = false;
    setInterval(() => {
      const busy = Boolean(drag || ctxOpen || winPopoverOpen || dlPopoverOpen);
      if (busy !== busySent) { busySent = busy; window.macShell.dockBusy(busy); }
    }, 120);
  }
  // 主进程看到鼠标在 Dock 窗口范围里（穿透状态下 Electron 转发的移动有时收不到，比如启动台盖过一次以后）：照样判断要不要接收鼠标
  if (window.macShell.onDockPointerAt) window.macShell.onDockPointerAt((p) => { if (p && !drag) trackPointer(p.x, p.y); });
}

init();


// ============================================================================
// 自检巡逻：本该成立的状态不成立时当场纠正，并报给主进程记日志（看哪一种最多，就知道哪里没修到根上）
// ============================================================================
(() => {
  const heal = (what) => { try { if (window.macShell.selfHeal) window.macShell.selfHeal(what); } catch { } };
  let stuckPending = 0, ctxMismatch = 0, hoverBusy = false;
  setInterval(async () => {
    if (document.hidden) return;
    // 1. 推迟的重画一直没补（鼠标早就离开了）：程序坞停在旧样子
    if (pendingRender && !isHoveringDock && !ctxOpen && !(drag && drag.started) && lay.A === 0) {
      if (++stuckPending >= 2) { stuckPending = 0; heal('pending-render'); renderDock(true); }
    } else stuckPending = 0;
    // 2. 右键菜单：记的「开着」和画面上对不上（连续 3 秒）
    if (ctxOpen !== ctxMenu.classList.contains('visible')) {
      if (++ctxMismatch >= 2) { ctxMismatch = 0; heal('ctx-mismatch'); hideContextMenu(); }
    } else ctxMismatch = 0;
    // 3. 以为鼠标还在程序坞上（漏了「离开」）：3 秒没收到鼠标位置就问一次主进程鼠标在哪
    if (isHoveringDock && !ctxOpen && !drag && !hoverBusy && performance.now() - lastPointerAt > 3000 && window.macShell.getCursorPoint) {
      hoverBusy = true;
      try {
        const p = await window.macShell.getCursorPoint();
        if (p && isHoveringDock) {
          const x = p.x - window.screenX, y = p.y - window.screenY;
          if (!hitDock(x, y)) { heal('hover-stuck'); trackPointer(x, y); }
        }
      } catch { } finally { hoverBusy = false; }
    }
  }, 1500);
})();
