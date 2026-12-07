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
  let next = clamp(Math.round(BASE_TILE * scale), 28, Math.max(28, maxT));
  // 跨机器防溢出（和 macOS 一样）：在小屏笔记本（如 1080p@150%=1280px）图标过多时，自动按屏宽等比收小格子，绝不裁出屏幕左右两侧；
  // 屏幕够宽时（如 2560px）结果与原来完全一模一样，视觉零变化
  const items = dockShell ? dockShell.querySelectorAll('.dock-item:not(.dock-leave)').length : 0;
  if (items > 0 && window.innerWidth > 320) {
    const divs = dockShell.querySelectorAll('.dock-divider').length;
    const availW = window.innerWidth * 0.92 - divs * 14 - 28;
    const fitByW = Math.floor(availW / items);
    if (fitByW < next) next = clamp(fitByW, 24, next);
  }
  if (next !== T || !document.documentElement.style.getPropertyValue('--t') || !document.documentElement.style.getPropertyValue('--t2')) {
    T = next;
    document.documentElement.style.setProperty('--t', `${T}px`);
    document.documentElement.style.setProperty('--t2', `${T * 2}px`);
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
  sx: -1e5, // 亚帧平滑焦点 X（消除 1000Hz 高 DPI 鼠标细微抖动，同时保持 0 迟滞跟手）
  inside: false,
  A: 0, target: 0, // 放大程度 0..1（进出 Dock 时平滑过渡）
  raf: 0, lastTs: 0,
  geo: null,
  lastVolatileGeo: 0,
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

  const tau = lay.target > lay.A ? 46 : 88; // 进入利落跟手、离开柔和自然回弹（ProMotion 高刷手感）
  lay.A += (lay.target - lay.A) * (1 - Math.exp(-dt / tau));
  if (Math.abs(lay.target - lay.A) < 0.0018) lay.A = lay.target;
  else moving = true;

  if (lay.inside && lay.A > 0 && lay.sx > -1e4 && Math.abs(lay.x - lay.sx) > 0.12) {
    lay.sx += (lay.x - lay.sx) * (1 - Math.exp(-dt / 14));
    moving = true;
  } else if (lay.inside) {
    lay.sx = lay.x;
  }

  if (drag && drag.started && stepDrag(dt)) moving = true;
  const vol = geoVolatile();
  if (!lay.geo || (vol && (lay.A > 0 || (drag && drag.started)) && ts - lay.lastVolatileGeo >= 24)) {
    lay.geo = measureGeo();
    if (vol) lay.lastVolatileGeo = ts;
  }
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
  const xr = (lay.sx > -1e4 ? lay.sx : lay.x) - g.shellLeft;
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
      const hs = sl.s * 0.5;
      const sx = Math.abs(sl.s - 1) < 0.0005 ? '' : `scale3d(${hs.toFixed(4)},${hs.toFixed(4)},1)`;
      if (sx !== sl.sx) { sl.scaleEl.style.transform = sx; sl.sx = sx; }
    }
    const w = sl.w * sl.s;
    sl.curL = sl.left + sl.w / 2 + dx - w / 2;
    sl.curR = sl.curL + w;
  }
  if (Math.abs(E - lay.extra) > 0.08 || (E === 0 && lay.extra !== 0)) {
    // 常规宽度 Dock 直接走纯 GPU scale3d 合成，悬停扫过 0 重排、0 阴影重光栅化（240Hz 锁帧）
    if (g.shellW >= 420) {
      if (dockSlab.style.left) { dockSlab.style.left = ''; dockSlab.style.right = ''; }
      dockSlab.style.transform = E ? `scale3d(${((g.shellW + E) / g.shellW).toFixed(5)},1,1)` : '';
      reportDockSlab();
    } else {
      if (dockSlab.style.transform) dockSlab.style.transform = '';
      const v = E ? `${(-E / 2).toFixed(2)}px` : '';
      dockSlab.style.left = v;
      dockSlab.style.right = v;
      reportDockSlab();
    }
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
let winHoverTimer = null;
let winPopAnchor = null;
function scheduleHoverPreview(el) {
  clearTimeout(winHoverTimer);
  winHoverTimer = null;
  const hoverOn = settingsOf().dockHoverPreview !== false;
  if (!hoverOn || ctxOpen || dlPopoverOpen || (drag && drag.started)) return;
  if (el && el._wins && el._wins.length > 0) {
    clearTimeout(popoverHideTimer);
    if (winPopoverOpen && winPopAnchor === el) return;
    // 已有弹窗打开时，鼠标移到相邻的已打开应用图标上 40ms 顺滑切换；首次悬停 220ms 防扫过误触
    const delay = winPopoverOpen ? 40 : 220;
    winHoverTimer = setTimeout(() => {
      winHoverTimer = null;
      if (lay.hovered === el && !ctxOpen && !dlPopoverOpen && !(drag && drag.started) && el._wins && el._wins.length > 0) {
        showWinPopover(el, el._wins, { fromHover: true, iconSrc: el._winIcon || '' });
      }
    }, delay);
  } else if (winPopoverOpen && !isHoveringPopover) {
    clearTimeout(popoverHideTimer);
    popoverHideTimer = setTimeout(() => {
      if (!isHoveringPopover && (!lay.hovered || lay.hovered !== winPopAnchor)) hideWinPopover();
    }, 220);
  }
}

function updateHover() {
  const g = lay.geo;
  let hit = null;
  if (g && lay.inside && !ctxOpen && !dlPopoverOpen && !(drag && drag.started) && !dockShell.classList.contains('auto-hidden')) {
    const xr = lay.x - g.shellLeft;
    for (const sl of g.slots) {
      if (sl.item && xr >= sl.curL && xr < sl.curR) { hit = sl; break; }
    }
  }
  const el = hit ? hit.el : null;
  if (el !== lay.tipMuted) lay.tipMuted = null;
  const hideTipForPreview = Boolean(winPopoverOpen && el && winPopAnchor === el);
  const text = el && el !== lay.tipMuted && !hideTipForPreview ? el.dataset.tip || '' : '';
  if (el !== lay.hovered || (el && !text && tooltipEl.classList.contains('visible'))) {
    const changed = el !== lay.hovered;
    lay.hovered = el;
    if (changed) scheduleHoverPreview(el);
    if (text && text !== lay.tipText) {
      tooltipEl.textContent = text;
      lay.tipText = text;
      lay.tipW = tooltipEl.offsetWidth; // 只在换图标时量一次
    }
    tooltipEl.classList.toggle('visible', Boolean(text));
  }
  if (hit && text) {
    const cx = g.shellLeft + (hit.curL + hit.curR) / 2;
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
  const g = geo();
  if (!g || !g.shellW) return false;
  const L = window.screenX + g.shellLeft, T = window.screenY + g.shellTop, R = L + g.shellW;
  return r.bottom > T + 4 && r.top < T && r.right > L + 4 && r.left < R - 4;
}

// 自动隐藏打开时，鼠标离开程序坞以后等多久收起（设置里选，默认 1 秒）；最少 minMs，免得鼠标擦边时闪
function dockHideDelayMs(minMs) {
  const s = (appState && appState.settings) || {};
  const sec = Number.isFinite(Number(s.dockHideDelay)) ? Number(s.dockHideDelay) : 1;
  return Math.max(minMs, Math.round(sec * 1000));
}

// 前台是真全屏（游戏、无边框全屏、F11，含游戏弹子窗时 barCoverFs）：碰底边也不滑出来（设置「全屏时碰到边缘也显示」打开时照旧）
function fsEdgeLocked() {
  const st = (appState && appState.settings) || {};
  return Boolean(systemInfo && (systemInfo.isFullscreen || systemInfo.barCoverFs)) && fgHere && st.fullscreenAutoHide !== false && st.fullscreenEdgeReveal !== true;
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
  reportDockSlab();
  if (shouldHide) hideTooltip();
  // 鼠标停在程序坞上时进了真全屏：程序坞从鼠标底下收走，鼠标没动就收不到「离开」，图标一直停在放大的样子（日志里 dock:hover-stuck）。
  // 收走的同时当成鼠标离开
  if (shouldHide && locked && (isHoveringDock || lay.inside)) resetDockPointer();
}

// 主程序有时会自己把窗口改回穿透（截图遮罩结束、全屏收起菜单栏…）而网页不知道：状态变了立即发，相同状态放宽到 4 秒兜底一次，
// 避免悬停移动时每 0.4 秒打一次 SetWindowLong 造成 Dock 放大微卡顿
let lastDockIgnore = true, lastDockIgnoreSent = 0;
function setDockIgnore(ignore) {
  const now = performance.now();
  if (ignore === lastDockIgnore && now - lastDockIgnoreSent < 4000) return;
  lastDockIgnore = ignore; lastDockIgnoreSent = now;
  window.macShell.setIgnoreMouse('dock', ignore);
}

function anyPopupOpen() {
  return ctxOpen || winPopoverOpen || dlPopoverOpen;
}

let popupFlagSent = false;
function syncMouseIgnore() {
  setDockIgnore(!isHoveringDock && !isHoveringPopover && !ctxOpen && !dlPopoverOpen && !drag);
  const open = anyPopupOpen();
  if (open !== popupFlagSent && window.macShell.dockPopupOpen) { popupFlagSent = open; window.macShell.dockPopupOpen(open); }
}
// 点了程序坞弹窗/菜单外面（含程序坞透明穿透的桌面底部 320px 区域、桌面其余区域或别的应用）：立即收起右键菜单 / 预览 / 下载堆栈
if (window.macShell.onOutsideDown) {
  window.macShell.onOutsideDown((m) => {
    if (!m) return;
    const inside = Boolean(m.inside);
    const onDock = inside && hitDock(m.x, m.y);
    const onCtx = inside && (inVisibleEl(ctxMenu, m.x, m.y, 6) || inVisibleEl(ctxSub, m.x, m.y, 6));
    const onPop = inside && inWinPopover(m.x, m.y);
    const onDl = inside && dlPopoverOpen && inVisibleEl(dlPopover, m.x, m.y, 16);
    if (ctxOpen && !onCtx && !onDock) hideContextMenu();
    if (winPopoverOpen && !onPop && !onDock) hideWinPopover();
    if (dlPopoverOpen && !onDl && !onDock) hideDownloadsStack();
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
  clearTimeout(winHoverTimer);
  winHoverTimer = null;
  if (winPopoverOpen && !isHoveringPopover) {
    clearTimeout(popoverHideTimer);
    popoverHideTimer = setTimeout(() => {
      if (!isHoveringPopover && !isHoveringDock) hideWinPopover();
    }, 240);
  }
  edgeHideTimer = setTimeout(() => {
    if (!isHoveringDock && !isHoveringPopover && !ctxOpen) {
      isEdgeRevealed = false;
      updateAutoHideState();
    }
  }, dockHideDelayMs(300));
  scheduleFrame(); // 放大缓回去；缓完再补上推迟的重建
}

// 点了会盖住 Dock 的东西（启动台 / 聚焦）以后，短时间内不再因为鼠标还停在原地而重新放大
let pointerSuppressUntil = 0;

function inVisibleEl(el, x, y, padBottom = 6) {
  if (!el || !el.classList.contains('visible')) return false;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  return x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + padBottom;
}

function inWinPopover(x, y) {
  return winPopoverOpen && inVisibleEl(winPopover, x, y, 26);
}

let lastPointerAt = 0;
function trackPointer(x, y) {
  if (x !== lay.realX || y !== lay.realY) lastPointerAt = performance.now();
  lay.realX = x;
  lay.realY = y;
  // 全屏游戏锁定时：绝不因鼠标滑到底边 6px 或底角 10px 取消穿透，防止游戏里点底部点到隐形 Dock 被强制切回桌面！
  if (fsEdgeLocked() && !anyPopupOpen() && !drag) {
    if (lay.inside || isHoveringDock) resetDockPointer();
    setDockIgnore(true);
    return;
  }
  const overCtx = ctxOpen && (inVisibleEl(ctxMenu, x, y, 6) || inVisibleEl(ctxSub, x, y, 6));
  if (ctxOpen && lay.freeze) {
    // 菜单开着时程序坞定住不缩放，但透明空白区精准穿透，绝不挡住下方打开窗口的点击
    setDockIgnore(!(overCtx || hitDock(x, y)));
    return;
  }
  if (lay.A === 0 || lay.sx <= -1e4) lay.sx = x;
  lay.x = x;
  lay.y = y;
  const inside = Boolean(drag && drag.started) || (Date.now() >= pointerSuppressUntil && hitDock(x, y));
  const overPop = inWinPopover(x, y);
  const overDl = dlPopoverOpen && inVisibleEl(dlPopover, x, y, 16);
  isHoveringPopover = overPop;
  if (inside !== lay.inside) {
    lay.inside = inside;
    if (inside) onDockEnter();
    else onDockLeave();
  }
  // 鼠标移出程序坞和窗口预览卡片外侧：立即关闭预览并恢复鼠标穿透，绝不挡住下方已打开窗口的点击
  if (winPopoverOpen && !inside && !overPop) {
    hideWinPopover();
  }
  lay.target = inside && magEnabled() && !ctxOpen && !(drag && drag.started) ? 1 : 0;
  if (inside || lay.A > 0 || lay.hovered) scheduleFrame();

  // 像素矩形级精准鼠标穿透：只在 Dock / 菜单 / 下载堆栈 / 预览卡片自身 / 底边感应条上接收鼠标；透明空白区 100% 穿透
  let overUI = inside || Boolean(drag) || overCtx || overDl || overPop;
  if (!overUI) {
    const W = window.innerWidth;
    const H = window.innerHeight;
    if (y >= H - 6 && x >= W * 0.15 && x <= W * 0.85) overUI = true;
  }
  setDockIgnore(!overUI);
}

let dockPtrRaf = 0;
let dockPtrX = -1, dockPtrY = -1;
document.addEventListener('mousemove', (e) => {
  dockPtrX = e.clientX;
  dockPtrY = e.clientY;
  if (dockPtrX !== lay.realX || dockPtrY !== lay.realY) lastPointerAt = performance.now();
  lay.realX = dockPtrX;
  lay.realY = dockPtrY;
  if (!dockPtrRaf) {
    dockPtrRaf = requestAnimationFrame((ts) => {
      dockPtrRaf = 0;
      trackPointer(dockPtrX, dockPtrY);
      // 同一帧立即计算并写入 transform，消除 mousemove→RAF→RAF 的双帧输入延迟
      if (lay.raf) {
        cancelAnimationFrame(lay.raf);
        frame(ts);
      }
    });
  }
});
document.documentElement.addEventListener('mouseleave', () => {
  if (dockPtrRaf) { cancelAnimationFrame(dockPtrRaf); dockPtrRaf = 0; }
  if (drag) return;
  resetDockPointer();
});

// 鼠标「离开」Dock：放大从当前位置缓回去（不改 lay.x，免得一下跳回原大小）、藏名字标签、
// 取消按下变暗和按住弹菜单的计时。主进程在鼠标离开 Dock 区域、启动台开关时会发 dock-pointer-out——
// 启动台这种全屏窗口盖住 Dock 时 Dock 收不到 mouseleave，不复原的话图标会一直停在放大+按下+标签的样子。
function resetDockPointer(suppressMs = 0) {
  if (dockPtrRaf) { cancelAnimationFrame(dockPtrRaf); dockPtrRaf = 0; }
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
    <div class="dl-head"><span>${escapeHtml((data && data.name) || '下载')}</span><button class="dl-open">在资源管理器中打开</button></div>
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
  clearTimeout(winHoverTimer);
  isHoveringPopover = true;
  syncMouseIgnore();
});
winPopover.addEventListener('mouseleave', () => {
  isHoveringPopover = false;
  clearTimeout(popoverHideTimer);
  popoverHideTimer = setTimeout(() => {
    if (!isHoveringPopover && (!lay.hovered || lay.hovered !== winPopAnchor)) hideWinPopover();
  }, 200);
});
// 3D Cover Flow 实时窗口预览（悬停已打开的应用图标，支持滚轮弧面切换、点击置顶、单窗口直关）
let livePopSyncTimer = 0;
let cfCards = [];
let cfStageEl = null;
let cfIdx = 0;
let cfWheelAt = 0;

function syncWinPopoverLiveThumbs() {
  if (!window.macShell.dockLiveThumbsShow) return;
  if (!winPopoverOpen || !winPopover.classList.contains('visible')) {
    if (window.macShell.dockLiveThumbsHide) window.macShell.dockLiveThumbsHide();
    return;
  }
  // Cover Flow 模式下只给居中当前激活卡片挂载原生实时 DWM 缩略图，避免透视旋转侧卡穿模
  const activeCard = cfCards[cfIdx];
  const box = activeCard && activeCard.querySelector('.win-pop-thumb-box[data-live-hwnd]');
  if (!box) {
    if (window.macShell.dockLiveThumbsHide) window.macShell.dockLiveThumbsHide();
    return;
  }
  const r = box.getBoundingClientRect();
  if (r.width < 16 || r.height < 16) {
    if (window.macShell.dockLiveThumbsHide) window.macShell.dockLiveThumbsHide();
    return;
  }
  window.macShell.dockLiveThumbsShow([{ hwnd: box.dataset.liveHwnd, x: r.left, y: r.top, w: r.width, h: r.height }]);
}

function renderCardFooters() {
  const n = cfCards.length;
  if (cfStageEl) cfStageEl.classList.toggle('single', n <= 1);
  cfCards.forEach((card, i) => {
    let foot = card.querySelector('.cf-card-foot');
    if (n <= 1) {
      if (foot) foot.remove();
      return;
    }
    if (!foot) {
      foot = document.createElement('div');
      foot.className = 'cf-card-foot';
      card.appendChild(foot);
    }
    foot.innerHTML = '';
    const cnt = document.createElement('span');
    cnt.className = 'cf-count';
    cnt.textContent = `${i + 1}/${n}`;
    const dots = document.createElement('div');
    dots.className = 'cf-dots';
    for (let j = 0; j < n; j++) {
      const dot = document.createElement('button');
      dot.className = 'cf-dot' + (j === cfIdx ? ' active' : '');
      dot.addEventListener('click', (ev) => {
        ev.stopPropagation();
        cfIdx = j;
        layoutCoverFlow(false);
      });
      dots.appendChild(dot);
    }
    foot.append(cnt, dots);
  });
}

function layoutCoverFlow(immediate = false) {
  const n = cfCards.length;
  if (!n) return;
  cfIdx = Math.max(0, Math.min(n - 1, cfIdx));
  cfCards.forEach((card, i) => {
    const off = i - cfIdx;
    const abs = Math.abs(off);
    const sign = off < 0 ? -1 : 1;
    card.classList.toggle('cf-active', off === 0);
    if (off === 0) {
      card.style.transform = 'translate3d(0px, 0px, 0px) scale(1) rotateY(0deg)';
      card.style.opacity = '1';
      card.style.filter = 'brightness(1)';
      card.style.zIndex = '30';
      card.style.pointerEvents = 'auto';
    } else if (abs <= 3) {
      const tx = sign * (72 + (abs - 1) * 34);
      const tz = -(abs * 52);
      const sc = Math.max(0.68, 0.88 - (abs - 1) * 0.09);
      const ry = -sign * Math.min(20, 12 + (abs - 1) * 4);
      const br = Math.max(0.54, 0.84 - (abs - 1) * 0.13);
      card.style.transform = `translate3d(${tx}px, ${abs * 2}px, ${tz}px) scale(${sc.toFixed(3)}) rotateY(${ry}deg)`;
      card.style.opacity = String(Math.max(0.38, 0.94 - (abs - 1) * 0.22));
      card.style.filter = `brightness(${br.toFixed(2)})`;
      card.style.zIndex = String(24 - abs * 4);
      card.style.pointerEvents = 'auto';
    } else {
      card.style.transform = `translate3d(${sign * 150}px, 8px, -180px) scale(0.62) rotateY(${-sign * 22}deg)`;
      card.style.opacity = '0';
      card.style.filter = 'brightness(0.5)';
      card.style.zIndex = '1';
      card.style.pointerEvents = 'none';
    }
  });
  renderCardFooters();
  clearTimeout(livePopSyncTimer);
  if (window.macShell.dockLiveThumbsHide && !immediate) window.macShell.dockLiveThumbsHide();
  livePopSyncTimer = setTimeout(syncWinPopoverLiveThumbs, immediate ? 55 : 230);
}

function stepCoverFlow(dir) {
  if (cfCards.length <= 1) return;
  const next = cfIdx + dir;
  if (next < 0 || next >= cfCards.length) return;
  cfIdx = next;
  layoutCoverFlow(false);
}

winPopover.addEventListener('wheel', (e) => {
  if (cfCards.length <= 1) return;
  e.preventDefault();
  const now = performance.now();
  if (now - cfWheelAt < 85) return;
  const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
  if (Math.abs(delta) < 4) return;
  cfWheelAt = now;
  stepCoverFlow(delta > 0 ? 1 : -1);
}, { passive: false });

function showWinPopover(anchorEl, wins, opts = {}) {
  if (!wins || wins.length < 1 || ctxOpen) {
    hideWinPopover();
    return;
  }
  hideDownloadsStack();
  clearTimeout(popoverHideTimer);
  clearTimeout(winHoverTimer);
  winPopAnchor = anchorEl;
  tooltipEl.classList.remove('visible');
  winPopover.innerHTML = '';
  cfCards = [];
  cfIdx = 0;

  const stageEl = document.createElement('div');
  stageEl.className = 'cf-stage' + (wins.length <= 1 ? ' single' : '');
  cfStageEl = stageEl;
  const sideSpan = Math.min(3, Math.max(0, wins.length - 1));
  const stageW = 264 + sideSpan * 76;
  stageEl.style.width = `${stageW}px`;

  wins.forEach((w) => {
    const card = document.createElement('div');
    card.className = 'win-pop-card';
    const rawTitle = String(w.title || '').trim();
    const rawProc = String(w.processName || '').trim();
    const anchorTip = String((anchorEl && anchorEl.dataset && anchorEl.dataset.tip) || '').trim();
    const titleStr = (rawTitle && rawTitle.toLowerCase() !== rawProc.toLowerCase())
      ? rawTitle
      : (anchorTip || w.appName || rawTitle || rawProc || '窗口');
    card.title = titleStr;
    const iconSrc = w.iconDataUrl || (w.iconPath ? toFileUrl(w.iconPath) : '') || opts.iconSrc || '';
    const snapped = minSnapThumb.get(String(w.hwnd));
    const thumbPath = (snapped && snapped.path) || w.thumbPath || '';
    const head = document.createElement('div');
    head.className = 'win-pop-head';
    if (iconSrc) {
      const ico = document.createElement('img');
      ico.className = 'win-pop-ico';
      ico.src = iconSrc;
      ico.alt = '';
      ico.onerror = () => ico.remove();
      head.appendChild(ico);
    }
    const titleEl = document.createElement('div');
    titleEl.className = 'win-pop-title';
    titleEl.textContent = titleStr;
    head.appendChild(titleEl);

    const closeBtn = document.createElement('button');
    closeBtn.className = 'win-pop-close';
    closeBtn.title = '关闭窗口';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      window.macShell.closeWindow(w.hwnd);
      const pos = cfCards.indexOf(card);
      if (pos >= 0) cfCards.splice(pos, 1);
      card.remove();
      if (cfCards.length === 0) {
        hideWinPopover();
      } else {
        if (cfIdx >= cfCards.length) cfIdx = cfCards.length - 1;
        layoutCoverFlow(false);
      }
    });

    const box = document.createElement('div');
    box.className = 'win-pop-thumb-box';
    if (!w.isMinimized && w.hwnd && /^\d+$/.test(String(w.hwnd))) box.dataset.liveHwnd = String(w.hwnd);
    const showFallback = (badPath) => {
      if (w.isMinimized && w.hwnd && window.macShell.requestMinSnap) {
        window.macShell.requestMinSnap(w.hwnd, badPath || '');
      }
      box.innerHTML = '';
      if (iconSrc) {
        const fi = document.createElement('img');
        fi.className = 'win-pop-fallback-ico';
        fi.src = iconSrc;
        fi.alt = '';
        box.appendChild(fi);
      } else {
        box.insertAdjacentHTML('beforeend', GENERIC_WINDOW_SVG);
      }
      if (w.isMinimized) {
        const tag = document.createElement('span');
        tag.className = 'win-pop-min-tag';
        tag.textContent = '已最小化';
        box.appendChild(tag);
      }
    };
    if (thumbPath) {
      const img = document.createElement('img');
      img.className = 'win-pop-thumb';
      img.alt = '';
      img.draggable = false;
      img.addEventListener('load', () => { if (thumbLooksBlank(img)) showFallback(thumbPath); }, { once: true });
      img.addEventListener('error', () => showFallback(thumbPath), { once: true });
      img.src = toFileUrl(thumbPath, thumbBust());
      box.appendChild(img);
      if (w.isMinimized) {
        const tag = document.createElement('span');
        tag.className = 'win-pop-min-tag';
        tag.textContent = '已最小化';
        box.appendChild(tag);
      }
    } else {
      showFallback('');
    }

    card.append(closeBtn, head, box);
    card.addEventListener('click', (ev) => {
      if (ev.target.closest('.cf-card-foot')) return;
      ev.stopPropagation();
      const idxNow = cfCards.indexOf(card);
      if (idxNow >= 0 && idxNow !== cfIdx) {
        cfIdx = idxNow;
        layoutCoverFlow(false);
        return;
      }
      hideWinPopover();
      const ax = Math.round(anchorCenterX(anchorEl));
      if (window.macShell.dockActivate) {
        window.macShell.dockActivate({
          hwnd: String(w.hwnd || ''),
          pid: w.pid || 0,
          proc: w.processName || '',
          exe: isPathLike(w.exePath) ? w.exePath : '',
          target: isPathLike(w.exePath) ? w.exePath : '',
          name: titleStr,
          anchorX: ax,
          forceFocus: true,
        }).catch(() => { });
      } else {
        window.macShell.focusWindow(w.hwnd, ax);
      }
    });
    stageEl.appendChild(card);
    cfCards.push(card);
  });

  winPopover.appendChild(stageEl);

  // 严格避开悬停放大后最高处的图标：按放大峰值 iconTop + 留白定位，永不与图标重叠，也不超出 Dock 窗口顶部
  const g = geo();
  const sl = g.slots.find((x) => x.el === anchorEl);
  const peakS = opts.fromHover && magEnabled()
    ? Math.max(sl ? (sl.s || 1) : 1, magMax(g))
    : (sl ? (sl.s || 1) : 1);
  const iconTop = sl ? g.tileBottom - T * peakS : g.shellTop;
  const gap = Math.max(14, Math.round(T * 0.22));
  winPopover.style.left = '0px';
  winPopover.classList.add('visible');
  const popW = winPopover.offsetWidth || (stageW + 20);
  const popH = winPopover.offsetHeight || (wins.length > 1 ? 184 : 170);
  const wantBottom = Math.max(popupBottom() + 8, Math.round(window.innerHeight - iconTop + gap));
  const maxBottom = Math.max(popupBottom() + 8, window.innerHeight - popH - 10);
  winPopover.style.bottom = `${Math.min(wantBottom, maxBottom)}px`;
  const cx = sl && opts.fromHover ? g.shellLeft + (sl.curL + sl.curR) / 2 : anchorCenterX(anchorEl);
  winPopover.style.left = `${Math.round(clamp(cx - popW / 2, 12, window.innerWidth - popW - 12))}px`;
  winPopoverOpen = true;
  if (!opts.fromHover) {
    lay.target = 0;
    scheduleFrame();
  }
  syncMouseIgnore();
  layoutCoverFlow(true);
}

function hideWinPopover() {
  clearTimeout(winHoverTimer);
  winHoverTimer = null;
  clearTimeout(popoverHideTimer);
  clearTimeout(livePopSyncTimer);
  if (window.macShell.dockLiveThumbsHide) window.macShell.dockLiveThumbsHide();
  if (!winPopoverOpen && !winPopover.classList.contains('visible')) return;
  winPopover.classList.remove('visible');
  winPopoverOpen = false;
  winPopAnchor = null;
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

// ── 图标包 & 单应用自定义图标覆盖 ──
let iconPackMap = {};
function customIconKeyOf(appId, proc, exePath) {
  const p = String(proc || '').replace(/\.exe$/i, '').trim().toLowerCase();
  if (p) return `exe:${p}`;
  const b = targetProcOf(exePath);
  if (b) return `exe:${b}`;
  if (appId) return `id:${String(appId).trim().toLowerCase()}`;
  return '';
}
function hasCustomIcon(key) {
  return Boolean(key && appState && appState.customIcons && appState.customIcons[key]);
}
function resolvePackIcon(appId, proc, exePath) {
  if (!iconPackMap) return '';
  const keys = [];
  if (appId) keys.push(`id:${String(appId).trim().toLowerCase()}`);
  const p = String(proc || '').replace(/\.exe$/i, '').trim().toLowerCase();
  if (p) { keys.push(`exe:${p}`); keys.push(p); }
  const b = targetProcOf(exePath);
  if (b && b !== p) { keys.push(`exe:${b}`); keys.push(b); }
  for (const k of keys) {
    if (iconPackMap[k]) return iconPackMap[k];
  }
  return '';
}
function applyGlassStyle() {
  const style = (appState && appState.settings && appState.settings.glassStyle) || 'tahoe';
  document.body.classList.toggle('glass-classic', style === 'classic');
}
function applyWallpaperAmbient(info) {
  if (!info || !info.ambient) return;
  const { r, g, b } = info.ambient;
  if ([r, g, b].every((n) => typeof n === 'number' && Number.isFinite(n))) {
    document.documentElement.style.setProperty('--ambient-rgb', `${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}`);
  }
}

function appMenuActions({ name, wins, pinned, onKeepToggle, revealPath, loginTarget, openRun, quitAll, forcePid, newWindowRun, newWindowTarget, multiOpen, showAllRun, iconKey, altKey }) {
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
    if (iconKey && window.macShell.pickCustomIcon) {
      if (o.length) o.push({ sep: true });
      o.push({ label: '更换图标…', run: () => window.macShell.pickCustomIcon(iconKey) });
      if (hasCustomIcon(iconKey) && window.macShell.clearCustomIcon) {
        o.push({ label: '恢复默认图标', run: () => window.macShell.clearCustomIcon(iconKey) });
      }
    }
    return o;
  };
  if (onKeepToggle || revealPath || loginTarget || iconKey) {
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

// 从目标路径（.exe）提取小写进程名；用于缺省 processMatch 的固定项兜底匹配
function targetProcOf(target) {
  const s = String(target || '').replace(/\//g, '\\').trim();
  if (!/\.exe$/i.test(s)) return '';
  return s.split('\\').pop().replace(/\.exe$/i, '').toLowerCase();
}

function procMatches(candidate, want) {
  const c = String(candidate || '').toLowerCase();
  const w = String(want || '').toLowerCase();
  if (!c || !w) return false;
  if (c === w) return true;
  // 避免短进程名（如 qq / wt）误命中 qqmusic / qqlive；长度 >= 4 时允许前缀或包含匹配（如 wegame / wegame_env、douyin / douyin_tray）
  return w.length >= 4 && c.includes(w);
}

// 统一托盘应用匹配：进程名精确 → 进程名包含(>=4字符) → 同非系统安装目录 → 归一化应用名（覆盖 WeGame / GameViewer / 抖音 / 腾讯系等多进程应用）
function findMatchingTray(proc, exeOrTarget, name) {
  const list = trayApps || [];
  const p = String(proc || '').toLowerCase();
  const dir = appDirOf(exeOrTarget);
  const nm = String(name || '').trim().toLowerCase();
  return (p && list.find((t) => String(t.processName || '').toLowerCase() === p))
    || (p.length >= 4 && list.find((t) => String(t.processName || '').toLowerCase().includes(p)))
    || (dir && list.find((t) => { const d = appDirOf(t.exePath); return d && (d === dir || d.startsWith(dir) || dir.startsWith(d)); }))
    || (nm && list.find((t) => String(t.name || '').trim().toLowerCase() === nm))
    || null;
}

const DUP_LOGIN_PROCS = new Set(['qq', 'tim', 'weixin', 'wechat', 'wxwork', 'dingtalk']);
function wakeOrLaunch(tray, fallbackTarget, el, bounceKey) {
  if (!tray) {
    if (fallbackTarget) {
      if (el && bounceKey) startBounce(el, bounceKey);
      window.macShell.launchTarget(fallbackTarget).catch(() => { });
    }
    return;
  }
  window.macShell.wakeApp(tray.pid, tray.name, tray.exePath, tray.hwnd).then((r) => {
    const proc = String(tray.processName || '').toLowerCase();
    if ((!r || !r.ok || r.how === 'none') && fallbackTarget && !DUP_LOGIN_PROCS.has(proc)) {
      if (el && bounceKey) startBounce(el, bounceKey);
      window.macShell.launchTarget(fallbackTarget).catch(() => { });
    }
  }).catch(() => { });
}

function computeModel() {
  const pinned = (appState && appState.pinnedApps) || [];
  const pendingTodos = ((appState && appState.todos) || []).filter((t) => !t.done).length;
  const pinnedProcesses = new Set();

  const pinnedEntries = pinned.map((app) => {
    const matchProc = (app.processMatch || targetProcOf(app.target) || '').toLowerCase();
    const pinDir = appDirOf(app.target);
    const pinName = String(app.name || '').trim().toLowerCase();
    if (matchProc) pinnedProcesses.add(matchProc);
    let matchingWins = [];
    let matchingTray = null;
    if (app.id === 'finder') {
      matchingWins = openWindows.filter((w) => w.className === 'CabinetWClass' || w.className === 'ExploreWClass');
    } else if (!isVirtualTarget(app.target) && app.id !== 'settings') {
      // 级联匹配：进程名 → 同安装目录 → 应用名（修复 Google Chrome.lnk 等快捷方式进程名与真实 exe 不一致导致的重复图标和点不动）
      if (matchProc) {
        matchingWins = openWindows.filter((w) => procMatches(w.processName, matchProc));
      }
      if (!matchingWins.length && pinDir) {
        matchingWins = openWindows.filter((w) => { const d = appDirOf(w.exePath); return d && (d === pinDir || d.startsWith(pinDir)); });
      }
      if (!matchingWins.length && pinName) {
        const pinCompact = pinName.replace(/\s+/g, '');
        matchingWins = openWindows.filter((w) => {
          const an = String(w.appName || '').trim().toLowerCase();
          const pn = String(w.processName || '').trim().toLowerCase();
          return (an && (an === pinName || an.replace(/\s+/g, '') === pinCompact)) || (pn && pn.length >= 4 && pinCompact.includes(pn));
        });
      }
      matchingTray = findMatchingTray(matchProc, app.target, app.name);
      for (const w of matchingWins) {
        const wp = String(w.processName || '').toLowerCase();
        if (wp) pinnedProcesses.add(wp);
      }
      if (matchingTray && matchingTray.processName) pinnedProcesses.add(String(matchingTray.processName).toLowerCase());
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
  const pinnedDirs = pinned.map((a) => appDirOf(a.target || a.path)).filter(Boolean);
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
  const stSet = settingsOf();
  const minIntoApp = Boolean(stSet.dockMinimizeIntoApp);
  const showRecent = Boolean(stSet.dockShowRecent);
  const flatLayout = Boolean(stSet.dockFlatLayout);

  const minAll = minIntoApp ? [] : openWindows.filter((w) => (w.isMinimized && w.dockMin !== false) || genieIncoming.has(String(w.hwnd)) || genieHidden.has(String(w.hwnd)) || genieRevealPending.has(String(w.hwnd)));
  const minLive = new Set(minAll.map((w) => String(w.hwnd)));
  for (const k of [...genieThumb.keys()]) {
    const w = openWindows.find((x) => String(x.hwnd) === k);
    if (!w || (!w.isMinimized && !genieIncoming.has(k) && !genieHidden.has(k) && !genieRevealPending.has(k))) genieThumb.delete(k);
  }
  for (const k of [...minSnapThumb.keys()]) {
    const w = openWindows.find((x) => String(x.hwnd) === k);
    if (!w || (!w.isMinimized && !genieIncoming.has(k) && !genieHidden.has(k) && !genieRevealPending.has(k))) minSnapThumb.delete(k);
  }
  for (const k of [...minSince.keys()]) if (!minLive.has(k) && !genieIncoming.has(k) && !genieRevealPending.has(k)) minSince.delete(k);
  minAll.forEach((w, i) => { const k = String(w.hwnd); if (!minSince.has(k)) minSince.set(k, genieIncoming.get(k) || (performance.timeOrigin + performance.now() + i * 0.001)); });
  // 取消旧版仅限 8 个最小化缩略图的硬限制（提高至 24，超过屏幕宽度由程序坞自适应缩放平滑承接）
  const minimizedWins = minAll.slice().sort((a, b) => minSince.get(String(a.hwnd)) - minSince.get(String(b.hwnd))).slice(-24);
  const trashCount = systemInfo.recycleCount || 0;

  const fingerprint = JSON.stringify({
    p: pinnedEntries.map((x) => [x.app.id, x.app.name, x.matchingWins.map((w) => `${w.hwnd}:${w.isMinimized ? 1 : 0}`).join(','), Boolean(x.matchingWin || x.matchingTray), x.matchingTray ? x.matchingTray.pid : '', x.badge, Boolean(x.app.iconDataUrl)]),
    r: recentGroups.map((grp) => [grp[0].processName, grp[0].appName || '', grp.map((w) => `${w.hwnd}:${w.isMinimized ? 1 : 0}`).join(',')]),
    // 指纹必须包含 genieThumb 与 minSnapThumb，否则主进程补截完真实窗口缩略图后 renderDock 会误判无变化导致一直停留在图标回退态！
    m: minimizedWins.map((w) => {
      const k = String(w.hwnd);
      const sn = minSnapThumb.get(k);
      return [w.hwnd, w.iconPath, genieThumb.get(k) || (sn && sn.path) || w.thumbPath || '', sn ? sn.at : 0];
    }),
    t: trashCount > 0 ? 1 : 0,
    rq: showRecent ? recentQuit.map((e) => e.proc).join(',') : '',
    sd: stackName(),
    tc: trashCount,
    opt: [minIntoApp ? 1 : 0, showRecent ? 1 : 0, flatLayout ? 1 : 0],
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

function createDockItem({ key, ident, name, iconHtml, bare, overrideIcon, iconPath, iconDataUrl, isRunning, badge, noBounce, onClick, onContextMenu }) {
  const { el, scale } = makeTileShell(key, name);
  if (ident) el.dataset.ident = String(ident).toLowerCase(); // 同一个应用（进程名）：固定 / 取消固定时认得出是同一个图标，挪过去而不是一个消失一个冒出来
  if (isRunning) el.classList.add('running');

  const wrap = document.createElement('div');
  wrap.className = 'dock-icon-wrap' + (bare ? ' bare' : '');
  if (overrideIcon) {
    const img = document.createElement('img');
    img.src = overrideIcon;
    img.alt = '';
    img.draggable = false;
    wrap.classList.add('bleed');
    wrap.appendChild(img);
  } else if (iconHtml) {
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

const goodThumbs = new Set();
let blankProbeCanvas = null;
function thumbLooksBlank(img, srcKey) {
  if (srcKey && goodThumbs.has(srcKey)) return false;
  try {
    const N = 32;
    if (!blankProbeCanvas) {
      blankProbeCanvas = document.createElement('canvas');
      blankProbeCanvas.width = N;
      blankProbeCanvas.height = N;
    }
    const g = blankProbeCanvas.getContext('2d', { willReadFrequently: true });
    g.clearRect(0, 0, N, N);
    g.drawImage(img, 0, 0, N, N);
    const d = g.getImageData(0, 0, N, N).data;
    let lit = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 16) continue;
      if (d[i] + d[i + 1] + d[i + 2] > 36) lit++;
    }
    const blank = lit < N * N * 0.01;
    if (!blank && srcKey) {
      if (goodThumbs.size > 200) goodThumbs.clear();
      goodThumbs.add(srcKey);
    }
    return blank;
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
    // 清理该截图路径可能遗留的坏图黑名单，确保新截的真实窗口缩略图立刻替换图标回退态
    const prefix = toFileUrl(m.path);
    for (const s of [...blankThumbs]) if (s.startsWith(prefix)) blankThumbs.delete(s);
    minSnapThumb.set(String(m.hwnd), { path: m.path, at: Date.now() });
    renderDock();
  });
}
function fillMinFallback(tile, iconSrc, hwnd, badPath) {
  if (hwnd && window.macShell.requestMinSnap) {
    const cur = minSnapThumb.get(String(hwnd));
    if (!cur || (badPath && cur.path === badPath)) {
      window.macShell.requestMinSnap(hwnd, badPath || '');
    }
  }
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

// 原生 macOS 程序坞点击逻辑：
// · 窗口在后台或已最小化 → 点一下直接切回/还原到前台；
// · 单个窗口已经在前台 → 保持前台焦点（绝不误最小化，最小化只走窗口黄色按钮或快捷键）；
// · 多个窗口且已在前台 → 展开上方窗口预览弹窗方便选择。
function dockClickApp(wins, mainWin, anchorX, anchorEl) {
  const visible = wins.filter((w) => !w.isMinimized);
  const picked = visible.length
    ? (mainWin && !mainWin.isMinimized ? mainWin : visible[0])
    : wins.slice().sort((a, b) => (minSince.get(String(b.hwnd)) || 0) - (minSince.get(String(a.hwnd)) || 0))[0];
  if (visible.length === 1 && isFgWin(visible[0])) {
    hideWinPopover();
    return;
  }
  if (visible.length > 1 && visible.some(isFgWin) && anchorEl) {
    if (winPopoverOpen && winPopAnchor === anchorEl) hideWinPopover();
    else showWinPopover(anchorEl, wins, { iconSrc: anchorEl._winIcon || '' });
    return;
  }
  hideWinPopover();
  const ref = picked || wins[0];
  if (!ref) return;
  const alive = new Set(openWindows.map((w) => String(w.hwnd)));
  const isStale = !wins.some((w) => alive.has(String(w.hwnd)));
  const exe = (wins.find((w) => isPathLike(w.exePath)) || {}).exePath || '';
  if (window.macShell.dockActivate) {
    window.macShell.dockActivate({
      hwnd: isStale ? '' : String(ref.hwnd || ''),
      pid: ref.pid || 0,
      proc: ref.processName || '',
      exe,
      target: exe,
      name: ref.appName || ref.processName || '',
      anchorX,
    }).catch(() => { });
    if (isStale) renderDock(true);
    return;
  }
  window.macShell.focusWindow(ref.hwnd, anchorX).catch(() => { });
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
    const pinProc = (matchingWin && matchingWin.processName) || (matchingTray && matchingTray.processName) || app.processMatch || targetProcOf(app.target) || '';
    const pinExe = (matchingWin && matchingWin.exePath) || (matchingTray && matchingTray.exePath) || (isPathLike(app.target) ? app.target : '');
    const overrideIcon = isVirtualTarget(app.target) && app.id !== 'settings' ? resolvePackIcon(app.id, '', '') : resolvePackIcon(app.id, pinProc, pinExe);
    const pinIconKey = (app.id === 'finder' || app.id === 'launchpad' || app.id === 'start') ? '' : customIconKeyOf(app.id, pinProc, pinExe);
    const item = createDockItem({
      key: `pin:${app.id}`,
      ident: (matchingWin && matchingWin.processName) || (matchingTray && matchingTray.processName) || app.processMatch || '', // 正在运行的进程名优先（显示桌面时窗口要缩进这里）
      name: app.name,
      overrideIcon,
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
        if (app.target === '__spotlight__') { resetDockPointer(700); window.macShell.launchTarget(app.target).catch(() => { }); return; }
        if (matchingWins.length && !isVirtualTarget(app.target)) {
          dockClickApp(matchingWins, matchingWin, anchorX, item);
          return;
        }
        const spec = {
          id: app.id,
          pid: (matchingTray && matchingTray.pid) || 0,
          proc: app.processMatch || targetProcOf(app.target) || (matchingTray && matchingTray.processName) || '',
          target: app.target,
          exe: (matchingTray && matchingTray.exePath) || (isPathLike(app.target) ? app.target : ''),
          name: app.name || '',
          anchorX,
        };
        const act = window.macShell.dockActivate ? window.macShell.dockActivate(spec) : window.macShell.launchTarget(app.target);
        act.then((r) => {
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
            if (matchingTray && !isVirtualTarget(app.target)) wakeOrLaunch(matchingTray, app.target, anchorEl, `pin:${app.id}`);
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
          iconKey: pinIconKey,
          altKey: Boolean(ev && ev.altKey),
        });
        showContextMenu(anchorEl, actions);
      },
    });
    item._wins = isVirtualTarget(app.target) ? [] : matchingWins;
    item._winIcon = overrideIcon || app.iconDataUrl || (app.iconPath ? toFileUrl(app.iconPath) : '') || (matchingWin && (matchingWin.iconDataUrl || (matchingWin.iconPath ? toFileUrl(matchingWin.iconPath) : ''))) || '';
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
  const knownDirs = [...model.recentGroups.map((g) => appDirOf((g.find((w) => isPathLike(w.exePath)) || {}).exePath)), ...((appState && appState.pinnedApps) || []).map((a) => appDirOf(a.target || a.path))].filter(Boolean);
  const seenNames = new Set(model.recentGroups.map((g) => String(g[0].appName || g[0].processName || '').toLowerCase()));
  const showRecent = Boolean(st0.dockShowRecent);
  const flatLayout = Boolean(st0.dockFlatLayout);
  const rqShown = !showRecent ? [] : recentQuit.filter((e) => {
    if (trayProcs.has(e.proc) || HELPER_PROC_RE.test(e.proc)) return false;
    const d = appDirOf(e.exe);
    if (d && knownDirs.some((k) => k !== d && d.startsWith(k))) return false;
    const n = String(e.name || '').toLowerCase();
    if (n && seenNames.has(n)) return false;
    seenNames.add(n);
    return true;
  }).slice(0, 3);
  divRecent.style.display = (!flatLayout && model.recentGroups.length + rqShown.length > 0) ? 'block' : 'none';
  divRecent.classList.remove('dock-enter', 'dock-leave');
  if (animOk && !flatLayout && !hadRecent && model.recentGroups.length + rqShown.length > 0) divRecent.classList.add('dock-enter');
  model.recentGroups.forEach((grp) => {
    const w = grp.find((x) => x.isForeground) || grp.find((x) => !x.isMinimized) || grp[0];
    const appName = w.appName || w.processName;
    const runOverride = resolvePackIcon('', w.processName, w.exePath);
    const runIconKey = customIconKeyOf('', w.processName, w.exePath);
    const item = createDockItem({
      key: `run:${(w.processName || '').toLowerCase()}`,
      ident: w.processName || '',
      name: appName,
      overrideIcon: runOverride,
      iconPath: w.iconPath,
      iconDataUrl: w.iconDataUrl,
      isRunning: true,
      onClick: () => {
        dockClickApp(grp, w, Math.round(anchorCenterX(item)), item);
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
          iconKey: runIconKey,
          altKey: Boolean(ev && ev.altKey),
        });
        showContextMenu(anchorEl, actions);
      },
    });
    item._wins = grp;
    item._winIcon = runOverride || w.iconDataUrl || (w.iconPath ? toFileUrl(w.iconPath) : '');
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
      const tray = findMatchingTray(e.proc, e.exe, e.name);
      if (!tray) startBounce(el, key);
      const act = window.macShell.dockActivate
        ? window.macShell.dockActivate({ pid: (tray && tray.pid) || 0, proc: e.proc, exe: e.exe, target: e.exe, name: e.name, anchorX: Math.round(anchorCenterX(el)) })
        : (tray ? window.macShell.wakeApp(tray.pid, tray.name, tray.exePath, tray.hwnd) : window.macShell.launchTarget(e.exe));
      act.then((r) => {
        if (r && r.missing) { removeRecentQuit(e.proc); return; }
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
      overrideIcon: resolvePackIcon('', e.proc, e.exe),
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
    if (!flatLayout && ghosts && model.recentGroups.length + rqShown.length === 0) {
      // 最后一个也退出了：分隔线跟着收起
      divRecent.style.display = 'block';
      divRecent.classList.add('dock-leave');
      setTimeout(() => { if (divRecent.classList.contains('dock-leave')) { divRecent.classList.remove('dock-leave'); divRecent.style.display = (!flatLayout && zoneRecent.children.length) ? 'block' : 'none'; } }, 400);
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
        fillMinFallback(tile, iconSrc, key, thumbPath);
      } else {
        const img = document.createElement('img');
        img.className = 'dock-min-thumb loading';
        img.alt = '';
        img.draggable = false;
        // 先挂事件再给 src：加载好了按比例放进格子；坏图 / 全黑全透明（截不到的窗口）换成应用图标并通知主进程做屏幕外 DWM 真截屏
        let retried = false;
        const onThumbReady = () => {
          if (thumbLooksBlank(img, src)) {
            blankThumbs.add(src);
            fillMinFallback(tile, iconSrc, key, thumbPath);
            return;
          }
          fitMinThumb(img);
        };
        img.addEventListener('load', onThumbReady, { once: true });
        img.addEventListener('error', () => {
          // 磁盘覆盖重命名瞬间可能撞到短暂读锁：延迟 180ms 重试一次再降级，绝不误标成坏图
          if (!retried) {
            retried = true;
            setTimeout(() => {
              if (!img.isConnected) return;
              img.addEventListener('load', onThumbReady, { once: true });
              img.src = toFileUrl(thumbPath, Date.now());
            }, 180);
            return;
          }
          blankThumbs.add(src);
          fillMinFallback(tile, iconSrc, key, thumbPath);
        });
        img.src = src;
        if (img.complete && img.naturalWidth > 0) onThumbReady();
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
      const stale = !openWindows.some((x) => String(x.hwnd) === key);
      if (window.macShell.dockActivate) {
        window.macShell.dockActivate({
          hwnd: stale ? '' : key,
          pid: w.pid || 0,
          proc: w.processName || '',
          exe: isPathLike(w.exePath) ? w.exePath : '',
          target: isPathLike(w.exePath) ? w.exePath : '',
          name: w.appName || w.processName || '',
          forceFocus: true,
        }).catch(() => { });
        if (stale) { el.classList.add('min-gone'); renderDock(true); }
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
    name: '回收站',
    iconHtml: model.trashCount > 0 ? BUILTIN_ICONS.trashFull : BUILTIN_ICONS.trashEmpty,
    bare: true,
    isRunning: true,
    onClick: () => window.macShell.openRecycleBin(Math.round(anchorCenterX(trashItem))),
    onContextMenu: (anchorEl) => {
      showContextMenu(anchorEl, [
        { label: '打开', run: () => window.macShell.openRecycleBin(Math.round(anchorCenterX(trashItem))) },
        { sep: true },
        {
          label: '清空回收站…',
          disabled: model.trashCount <= 0,
          // 永久删除前先确认：就在 Dock 菜单里确认，不弹别的窗口
          run: () => setTimeout(() => showContextMenu(anchorEl, [
            { label: `要永久清空回收站中的 ${model.trashCount} 个项目吗？`, disabled: true },
            { label: '此操作无法撤销。', disabled: true },
            { sep: true },
            { label: '清空回收站', run: () => window.macShell.emptyRecycleBin() },
            { label: '取消', run: () => { } },
          ]), 140),
        },
      ]);
    },
  });
  trashItem.classList.remove('running');
  zoneRight.appendChild(trashItem);

  applySizing();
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
  // 拖着拖着左键已经松开了、却没收到 pointerup（松开时被别的窗口抢了焦点、触控笔被打断）：当成放回原位，
  // 不然鬼影一直跟着鼠标，下一次随手一点就当成「放下」，拖出程序坞的话应用就被移除了
  if (drag.started && !drag.ending && (ev.buttons & 1) === 0) { cancelDrag(); return; }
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
// 系统把这次拖动收走了（pointercancel / 抓取丢了）：放回原位
document.addEventListener('pointercancel', () => { if (drag) { if (drag.started) cancelDrag(); else drag = null; } });
document.addEventListener('lostpointercapture', () => { if (drag && drag.started && !drag.ending) setTimeout(() => { if (drag && drag.started && !drag.ending) cancelDrag(); }, 0); }, true);
function cancelDrag() {
  if (!drag || !drag.started || drag.ending) return;
  drag.removing = false;
  dragGhost.classList.remove('removing');
  drag.target = drag.idx;
  endDrag(lay.realX || 0, lay.realY || 0);
}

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
  if (!d || d.ending) return; // 同一次拖动只收尾一次
  d.ending = true;
  const src = d.el;
  if (d.removing) {
    spawnPoof(x, Math.max(30, y - T / 2));
    dragGhost.classList.remove('visible');
    try {
      const res = await window.macShell.unpinApp(d.app.id);
      if (Array.isArray(res) && appState) appState.pinnedApps = res;
    } catch { }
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
  try {
    const resP = window.macShell.reorderPinnedApps(d.idx, to);
    await new Promise((r) => setTimeout(r, 200));
    const res = await resP;
    if (Array.isArray(res) && appState) appState.pinnedApps = res;
  } catch { }
  finishDrag(); // 出错也要收尾，不然拖动状态卡住、程序坞一直在重画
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

// 程序坞玻璃底板的实时位置（窗口内 CSS 像素）交给主进程：
//   ① 底下垫一层系统实时模糊，跟玻璃一样大（窗口滑到程序坞底下时透出来是模糊的，和 macOS 一样）
//   ② 拖窗口碰到玻璃上沿先顿一下
// 玻璃会动（放大、增减图标、滑出滑入）：动的那几帧每帧报一次，停下来 12 帧就不再看
let lastSlabKey = '';
let slabFollowRaf = 0;
let slabStill = 0;
function slabRectNow() {
  if (document.body.classList.contains('exiting')) return null;
  const r = dockSlab.getBoundingClientRect();
  if (r.width < 20 || r.height < 8 || r.top >= window.innerHeight - 2) return null;
  return { x: r.left, y: r.top, w: r.width, h: r.height, rad: T * 0.35 };
}
function slabFollowTick() {
  slabFollowRaf = 0;
  if (!window.macShell.dockSlab) return;
  const r = slabRectNow();
  const k = r ? `${r.x.toFixed(1)},${r.y.toFixed(1)},${r.w.toFixed(1)},${r.h.toFixed(1)},${r.rad.toFixed(1)}` : 'none';
  if (k !== lastSlabKey) {
    lastSlabKey = k;
    slabStill = 0;
    window.macShell.dockSlab(r);
  } else {
    slabStill++;
  }
  if (slabStill < 12) slabFollowRaf = requestAnimationFrame(slabFollowTick);
}
function reportDockSlab() {
  slabStill = 0;
  if (!slabFollowRaf) slabFollowRaf = requestAnimationFrame(slabFollowTick);
}

function reportDockMetrics() {
  reportStartAnchor();
  reportDockSlab();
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
      // 格子长完以后原地撤掉成长动画类，绝不中途整排拆 DOM 重建卡帧
      if (genieIncoming.get(key) === now) {
        genieIncoming.delete(key);
        const el = zoneRight.querySelector(`.dock-min-item[data-hwnd="${CSS.escape(key)}"]`);
        if (el) {
          el.classList.remove('genie-slot');
          el.style.animationDelay = '';
          invalidateGeo();
        } else {
          renderDock(true);
        }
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
    // 缩略图格子已在 incoming 时预解码并就位：直接原地显影（0ms 零 DOM 重建、零图片重载卡帧）
    const existing = zoneRight.querySelector(`.dock-min-item[data-hwnd="${CSS.escape(key)}"]`);
    if (existing && existing.querySelector('.dock-min-tile')) {
      existing.classList.remove('genie-hidden', 'genie-slot');
      existing.style.animationDelay = '';
      lastRenderFingerprint = computeModel().fingerprint;
      invalidateGeo();
      requestAnimationFrame(() => afterDockLayout());
      scheduleFrame();
      return;
    }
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
    // 还原时原地加收拢动画类，避免整排 DOM 重建导致飞出首帧卡顿
    const existing = zoneRight.querySelector(`.dock-min-item[data-hwnd="${CSS.escape(key)}"]`);
    if (existing) {
      existing.classList.remove('genie-hidden', 'genie-slot');
      existing.classList.add('genie-leaving');
      existing.style.animationDelay = '';
      lastRenderFingerprint = computeModel().fingerprint;
      invalidateGeo();
      scheduleFrame();
      return;
    }
  }
  renderDock(true); // 首次 incoming 占位或兜底路径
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
  applyGlassStyle();
  if (window.macShell.getIconPackMap) {
    try { iconPackMap = (await window.macShell.getIconPackMap()) || {}; } catch { iconPackMap = {}; }
  }
  if (window.macShell.onIconPackUpdate) {
    window.macShell.onIconPackUpdate((map) => {
      iconPackMap = map || {};
      lastRenderFingerprint = '';
      renderDock(true);
    });
  }
  if (window.macShell.getWallpaper) {
    try { applyWallpaperAmbient(await window.macShell.getWallpaper()); } catch { }
  }
  if (window.macShell.onWallpaperUpdate) {
    window.macShell.onWallpaperUpdate((info) => applyWallpaperAmbient(info));
  }
  applySizing();
  renderDock(true);
  bootReveal();
  if (window.macShell.onShellExit) window.macShell.onShellExit(() => {
    document.body.classList.remove('boot-in', 'booting');
    document.body.classList.add('exiting');
  });

  window.macShell.onStateUpdate((st) => {
    appState = st;
    applyGlassStyle();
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
    // 神奇效果飞行中且缩略图格子已就位时，推迟整排重建到落地后，防止半途拆 DOM 卡帧
    const needIncomingDom = [...genieIncoming.keys()].some((k) => {
      const el = zoneRight.querySelector(`.dock-min-item[data-hwnd="${CSS.escape(k)}"]`);
      return !el || !el.querySelector('.dock-min-tile');
    });
    if (genieIncoming.size > 0 && !needIncomingDom && genieRevealPending.size === 0) {
      pendingRender = true;
    } else {
      renderDock(genieRevealPending.size > 0 || needIncomingDom);
    }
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
    const prevRecycle = (systemInfo && systemInfo.recycleCount) || 0;
    systemInfo = info || systemInfo;
    updateAutoHideState();
    if (fsEdgeLocked() && !anyPopupOpen() && !drag) setDockIgnore(true);
    const nextRecycle = (systemInfo && systemInfo.recycleCount) || 0;
    if ((prevRecycle > 0) !== (nextRecycle > 0) || prevRecycle !== nextRecycle) {
      renderDock(false);
    }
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
