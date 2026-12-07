const menubar = document.getElementById('menubar');
// 副屏上的那条菜单栏（主进程按显示器各开一条，内容一样）
const IS_SECONDARY = new URLSearchParams(location.search).get('secondary') === '1';
if (IS_SECONDARY) document.body.classList.add('secondary-bar');
const islandAnchor = document.getElementById('island-anchor');
const island = document.getElementById('island');
const backdrop = document.getElementById('top-backdrop');
const dropdown = document.getElementById('mb-dropdown');
const submenu = document.getElementById('mb-submenu');
const notifDrawer = document.getElementById('notif-drawer');
const trayDrawer = document.getElementById('tray-drawer');
const aboutModal = document.getElementById('about-modal');

let state = null;
let openWindows = [];
let trayApps = [];
let lastTrayFingerprint = '';
let lastSysInfo = { foregroundApp: '桌面', foregroundHwnd: '' };
let lastWinFingerprint = '';
let expanded = false;
let openMenuKey = null;
let notifOpen = false;
let winNotifs = []; // Windows 应用通知（主进程读系统通知数据库，services/notifications-service.js）
let nbDragging = false; // 正在拖右上角的通知横幅
let trayOpen = false;
let trayEdit = false; // 「›」抽屉里点了「编辑」：图标可以拖进拖出
let trayDragging = false; // 正在拖菜单栏图标（编辑图标时）
let aboutOpen = false;
// 灵动岛的状态（计时、镜子、提示队列）在 island.js

// ───────────── SF Symbols 风格的单色图标（24 视框，描边） ─────────────
const ICON_PATHS = {
  check: '<polyline points="5 12.5 10 17.5 19 7" stroke-width="2.4"/>',
  chevronRight: '<polyline points="9 5 16 12 9 19" stroke-width="2.2"/>',
  close: '<line x1="7" y1="7" x2="17" y2="17" stroke-width="2.4"/><line x1="17" y1="7" x2="7" y2="17" stroke-width="2.4"/>',
  play: '<path d="M7 4.8v14.4L19 12z" fill="currentColor" stroke-linejoin="round"/>',
  pause: '<rect x="6.5" y="5" width="3.8" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.7" y="5" width="3.8" height="14" rx="1.2" fill="currentColor" stroke="none"/>',
  playpause: '<path d="M3.5 6.5v11L11 12z" fill="currentColor" stroke-linejoin="round"/><rect x="13.5" y="6.5" width="2.6" height="11" rx="0.9" fill="currentColor" stroke="none"/><rect x="18.4" y="6.5" width="2.6" height="11" rx="0.9" fill="currentColor" stroke="none"/>',
  next: '<path d="M2.5 6.5v11L11 12z" fill="currentColor" stroke-linejoin="round"/><path d="M11.5 6.5v11L20 12z" fill="currentColor" stroke-linejoin="round"/>',
  prev: '<path d="M21.5 6.5v11L13 12z" fill="currentColor" stroke-linejoin="round"/><path d="M12.5 6.5v11L4 12z" fill="currentColor" stroke-linejoin="round"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19" stroke-width="2.2"/><line x1="5" y1="12" x2="19" y2="12" stroke-width="2.2"/>',
  chevronUp: '<polyline points="6 15 12 9 18 15" stroke-width="2.2"/>',
  speaker: '<path d="M4 9.2h3.2L12 5v14l-4.8-4.2H4z" fill="currentColor" stroke-linejoin="round"/>',
  speakerWave: '<path d="M3 9.2h3.2L11 5v14l-4.8-4.2H3z" fill="currentColor" stroke-linejoin="round"/><path d="M14.5 9a4.2 4.2 0 0 1 0 6"/><path d="M17.2 6.5a7.8 7.8 0 0 1 0 11"/>',
  speakerSlash: '<path d="M3 9.2h3.2L11 5v14l-4.8-4.2H3z" fill="currentColor" stroke-linejoin="round"/><line x1="14.5" y1="9" x2="20.5" y2="15"/><line x1="20.5" y1="9" x2="14.5" y2="15"/>',
  // 音量分档（和 macOS 一样三道声波，没到的那几道淡淡显示）：speakerLv0 静音 / 0%，没有声波；1 一道；2 两道；3 满
  ...(() => {
    const body = '<path d="M2.5 9.2h3.2L10.5 5v14l-4.8-4.2H2.5z" fill="currentColor" stroke-linejoin="round"/>';
    const waves = ['M13.6 9.7a3.3 3.3 0 0 1 0 4.6', 'M16.1 7.5a6.4 6.4 0 0 1 0 9', 'M18.6 5.3a9.5 9.5 0 0 1 0 13.4'];
    const o = {};
    for (let n = 0; n <= 3; n++) o['speakerLv' + n] = body + (n ? waves.map((d, i) => `<path d="${d}"${i < n ? '' : ' opacity="0.28"'}/>`).join('') : '');
    return o;
  })(),
  sun: '<circle cx="12" cy="12" r="4" fill="currentColor"/><g stroke-width="2"><line x1="12" y1="2.5" x2="12" y2="4.5"/><line x1="12" y1="19.5" x2="12" y2="21.5"/><line x1="2.5" y1="12" x2="4.5" y2="12"/><line x1="19.5" y1="12" x2="21.5" y2="12"/><line x1="5.3" y1="5.3" x2="6.7" y2="6.7"/><line x1="17.3" y1="17.3" x2="18.7" y2="18.7"/><line x1="5.3" y1="18.7" x2="6.7" y2="17.3"/><line x1="17.3" y1="6.7" x2="18.7" y2="5.3"/></g>',
  folder: '<path d="M3 7.5a2 2 0 0 1 2-2h4.2l2 2.2H19a2 2 0 0 1 2 2v8.3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  doc: '<path d="M6.5 3h7.5l4.5 4.5V19a2 2 0 0 1-2 2h-10a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><polyline points="13.5 3 13.5 8 18.5 8"/>',
  window: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><line x1="3" y1="9" x2="21" y2="9"/>',
  pin: '<path d="M9 3.5h6l-1 5.5 3.5 3.2v1.6H6.5v-1.6L10 9z" stroke-linejoin="round"/><line x1="12" y1="13.8" x2="12" y2="20.5"/>',
  eyeSlash: '<path d="M3 12s3.3-6 9-6 9 6 9 6-3.3 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.6"/><line x1="4" y1="4" x2="20" y2="20"/>',
  arrowUp: '<line x1="12" y1="19" x2="12" y2="5"/><polyline points="6 11 12 5 18 11"/>',
  timer: '<circle cx="12" cy="13" r="7.5"/><line x1="12" y1="13" x2="12" y2="9"/><line x1="10" y1="2.8" x2="14" y2="2.8"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.6 1.8H4.4z" stroke-linejoin="round"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8l1.6 2.3 2.8-.6.6 2.8 2.4 1.5-1.2 2.6 1.2 2.6-2.4 1.5-.6 2.8-2.8-.6L12 21.2l-1.6-2.3-2.8.6-.6-2.8-2.4-1.5 1.2-2.6-1.2-2.6 2.4-1.5.6-2.8 2.8.6z" stroke-linejoin="round"/>',
  sparkle: '<path d="M12 3c.6 4.6 2.4 6.4 7 7-4.6.6-6.4 2.4-7 7-.6-4.6-2.4-6.4-7-7 4.6-.6 6.4-2.4 7-7z" fill="currentColor" stroke-linejoin="round"/><path d="M18.5 15.5c.25 1.7.8 2.25 2.5 2.5-1.7.25-2.25.8-2.5 2.5-.25-1.7-.8-2.25-2.5-2.5 1.7-.25 2.25-.8 2.5-2.5z" fill="currentColor" stroke="none"/>',
  checklist: '<circle cx="5.5" cy="7" r="1.6" fill="currentColor" stroke="none"/><circle cx="5.5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="5.5" cy="17" r="1.6" fill="currentColor" stroke="none"/><line x1="10" y1="7" x2="20" y2="7"/><line x1="10" y1="12" x2="20" y2="12"/><line x1="10" y1="17" x2="20" y2="17"/>',
  dock: '<rect x="3" y="4" width="18" height="16" rx="3"/><rect x="6.5" y="14.5" width="11" height="3" rx="1.2" fill="currentColor" stroke="none"/>',
  desktop: '<rect x="2.5" y="4" width="19" height="12.5" rx="2"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="16.5" x2="12" y2="20"/>',
  camera: '<path d="M3 8.5a2 2 0 0 1 2-2h2.3L9 4.5h6l1.7 2H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.6" r="3.4"/>',
  wifi: '<path d="M2.6 9.3a13.6 13.6 0 0 1 18.8 0"/><path d="M5.8 12.7a9 9 0 0 1 12.4 0"/><path d="M9 16a4.4 4.4 0 0 1 6 0"/><circle cx="12" cy="19.2" r="1.3" fill="currentColor" stroke="none"/>',
  bluetooth: '<path d="M6.8 7.6 17 16.4 12 20.8V3.2l5 4.4L6.8 16.4"/>',
  terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><polyline points="7 10 10 12.5 7 15"/><line x1="12" y1="15.5" x2="16.5" y2="15.5"/>',
  memory: '<rect x="3" y="7" width="18" height="10" rx="1.6"/><line x1="7" y1="17" x2="7" y2="19.5"/><line x1="12" y1="17" x2="12" y2="19.5"/><line x1="17" y1="17" x2="17" y2="19.5"/><rect x="6" y="10" width="3" height="4" rx="0.5" fill="currentColor" stroke="none"/><rect x="10.5" y="10" width="3" height="4" rx="0.5" fill="currentColor" stroke="none"/><rect x="15" y="10" width="3" height="4" rx="0.5" fill="currentColor" stroke="none"/>',
  note: '<rect x="4" y="3.5" width="16" height="17" rx="2.5"/><line x1="8" y1="9" x2="16" y2="9"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="12.5" y2="17"/>',
  music: '<path d="M9 17.5V6l11-2.5v11.5" stroke-linejoin="round"/><circle cx="6.5" cy="17.5" r="2.6" fill="currentColor"/><circle cx="17.5" cy="15" r="2.6" fill="currentColor"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><polyline points="12 7.5 12 12 15 14"/>',
  mappin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  tray: '<path d="M3.5 13.5l2.4-7.2A2 2 0 0 1 7.8 5h8.4a2 2 0 0 1 1.9 1.3l2.4 7.2V18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" stroke-linejoin="round"/><path d="M3.5 13.5h4.8l1.4 2.4h4.6l1.4-2.4h4.8"/>',
};
function icon(name, size = 16, sw = 1.8) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
}
function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Windows 快捷键 -> macOS 符号（按 Apple 的 Boot Camp 对照：Alt=⌥ Option，Win=⌘ Command），顺序 ⌃⌥⇧⌘
function macKeys(accel) {
  if (!accel) return null;
  const parts = String(accel).split('+').map((p) => p.trim()).filter(Boolean);
  const mods = new Set();
  let key = '';
  parts.forEach((p) => {
    const k = p.toLowerCase();
    // MacGlass 的键位和 Mac 键盘的物理位置一致：Alt = ⌘、Win = ⌥、Ctrl = ⌃
    if (k === 'ctrl' || k === 'control' || k === 'commandorcontrol') mods.add('⌃');
    else if (k === 'alt' || k === 'cmd' || k === 'command') mods.add('⌘');
    else if (k === 'shift') mods.add('⇧');
    else if (k === 'win' || k === 'super' || k === 'meta' || k === 'option') mods.add('⌥');
    else {
      const map = { esc: '⎋', escape: '⎋', space: '空格', enter: '↩', return: '↩', '↵': '↩', left: '←', right: '→', up: '↑', down: '↓', tab: '⇥', backspace: '⌫', delete: '⌦', '~': '`' };
      key = map[k] || (p.length === 1 ? p.toUpperCase() : p);
    }
  });
  const order = ['⌃', '⌥', '⇧', '⌘'].filter((m) => mods.has(m));
  return { mods: order, key };
}

// 键盘符号画成 SVG：Windows 上的字体（微软雅黑 / Segoe）里 ⌃⌥⌘⎋ 要么缺字要么长得不像 Mac
const KEY_GLYPHS = {
  '⌘': '<path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3z"/>',
  '⌥': '<path d="M3 5.5h6l6 13h6"/><path d="M14.5 5.5H21"/>',
  '⌃': '<path d="M5.5 13 12 6.5l6.5 6.5"/>',
  '⇧': '<path d="M12 3.5 3.5 12.2H8V20.5h8v-8.3h4.5z"/>',
  '⎋': '<path d="M13 5.5A7.5 7.5 0 1 1 5.5 13"/><path d="M11.5 11.5 4.5 4.5"/><path d="M4.5 9.5v-5h5"/>',
  '↩': '<path d="M19.5 5v6.5a3.5 3.5 0 0 1-3.5 3.5H5"/><path d="m9 11-4 4 4 4"/>',
  '⌫': '<path d="M9.5 5.5h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-10L3 12z"/><path d="m11.5 9.5 5 5"/><path d="m16.5 9.5-5 5"/>',
  '⇥': '<path d="M3 12h15"/><path d="m13 7 5 5-5 5"/><path d="M21 6v12"/>',
  '←': '<path d="M19 12H5"/><path d="m11 6-6 6 6 6"/>',
  '→': '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  '↑': '<path d="M12 19V5"/><path d="m6 11 6-6 6 6"/>',
  '↓': '<path d="M12 5v14"/><path d="m6 13 6 6 6-6"/>',
};
function keyGlyph(ch) {
  const p = KEY_GLYPHS[ch];
  if (!p) return null;
  return `<svg class="kg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
}
function shortcutHtml(accel) {
  const k = macKeys(accel);
  if (!k) return '';
  const mods = k.mods.map((m) => keyGlyph(m) || escapeHtml(m)).join('');
  const key = keyGlyph(k.key) || escapeHtml(k.key);
  return `<span class="kmods">${mods}</span><span class="kkey">${key}</span>`;
}

// ───────────── 鼠标穿透（按 mousemove 命中测试） ─────────────
// 主程序有时会自己把窗口改回穿透（截图遮罩结束、全屏收起菜单栏…）而网页不知道：同样的状态也每 0.4 秒重发一次，
// 否则网页以为「正在接收点击」不再发，窗口却一直穿透，按钮全都点不了（1.0.4 修）
let lastIgnoreState = true, lastIgnoreSent = 0;
function setTopIgnore(ignore) {
  const now = performance.now();
  if (ignore === lastIgnoreState && now - lastIgnoreSent < 400) return;
  lastIgnoreState = ignore; lastIgnoreSent = now;
  window.macShell.setIgnoreMouse('top', ignore);
}

function anyOverlayOpen() {
  return expanded || Boolean(openMenuKey) || notifOpen || trayOpen || aboutOpen;
}

let isTopSlidUp = false;
const HIT_SELECTOR = '#menubar, #island-anchor, .mb-menu, #notif-drawer, #tray-drawer, #about-modal, #power-dialog, .nb';

// 菜单开着时菜单栏上不出提示文字（macOS 一样）：以前右键一个图标后鼠标往下滑，经过别的图标会冒出「QQ音乐 听我想听」盖在菜单上
let tipsHidden = false;
function hideTip(el) {
  if (!el.hasAttribute || !el.hasAttribute('title')) return;
  el.dataset.tip = el.getAttribute('title');
  el.removeAttribute('title');
}
const tipObserver = new MutationObserver((muts) => {
  if (!tipsHidden) return;
  for (const m of muts) {
    if (m.type === 'attributes') hideTip(m.target);
    else m.addedNodes.forEach((n) => { if (n.nodeType === 1) { hideTip(n); n.querySelectorAll('[title]').forEach(hideTip); } });
  }
});
function syncTips() {
  const busy = Boolean(openMenuKey) || Boolean(traySess) || anyOverlayOpen();
  if (busy === tipsHidden) return;
  tipsHidden = busy;
  const root = document.body;
  if (busy) {
    root.querySelectorAll('[title]').forEach(hideTip);
    tipObserver.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });
  } else {
    tipObserver.disconnect();
    root.querySelectorAll('[data-tip]').forEach((el) => {
      if (!el.hasAttribute('title')) el.setAttribute('title', el.dataset.tip);
      delete el.dataset.tip;
    });
  }
}
setInterval(syncTips, 1000);

function updatePointerPassThrough(clientX = -1, clientY = -1) {
  // 正在拖横幅（往右甩掉）：手指移出横幅也不能穿透
  if (nbDragging || trayDragging) { setTopIgnore(false); return; }
  syncTips();
  const modalOpen = anyOverlayOpen();
  // 通知中心 / 关于本机开着时窗口拉到了整屏高：不能整块挡住鼠标（以前鼠标移到程序坞上，程序坞收不到、要等一会才缩回去），
  // 只在面板上接鼠标，别处照样穿透；点面板外面关掉由桌面鼠标进程报告（见 onOutsideDown）
  const tallOnly = modalOpen && tallWant && !expanded && !openMenuKey && !trayOpen;
  backdrop.classList.toggle('active', modalOpen && !tallOnly);
  if (modalOpen && !tallOnly) {
    setTopIgnore(false);
    return;
  }
  if (tallOnly) {
    if (pageDragging) { setTopIgnore(false); return; }
    const px = clientX >= 0 ? clientX : lastPtrX;
    const py = clientY >= 0 ? clientY : lastPtrY;
    if (px < 0 || py < 0) { setTopIgnore(true); return; }
    const el = document.elementFromPoint(px, py);
    setTopIgnore(!(el && el.closest(HIT_SELECTOR)));
    return;
  }
  const px = clientX >= 0 ? clientX : lastPtrX;
  const py = clientY >= 0 ? clientY : lastPtrY;
  if (px >= 0 && py >= 0) {
    const el = document.elementFromPoint(px, py);
    const overUI = Boolean(el && el.closest(HIT_SELECTOR));
    if (isTopSlidUp && !(el && el.closest('.nb, #power-dialog'))) {
      setTopIgnore(true);
      return;
    }
    setTopIgnore(!overUI);
  } else {
    setTopIgnore(true);
  }
}

let lastPtrX = -1, lastPtrY = -1;
let ptrMoveRaf = 0;
document.addEventListener('mousemove', (e) => {
  lastPtrX = e.clientX; lastPtrY = e.clientY;
  if (!ptrMoveRaf) {
    ptrMoveRaf = requestAnimationFrame(() => {
      ptrMoveRaf = 0;
      if (lastPtrX >= 0 && lastPtrY >= 0) updatePointerPassThrough(lastPtrX, lastPtrY);
    });
  }
});
document.addEventListener('mousedown', (e) => { lastPtrX = e.clientX; lastPtrY = e.clientY; }, true);
window.addEventListener('blur', () => {
  if (ptrMoveRaf) { cancelAnimationFrame(ptrMoveRaf); ptrMoveRaf = 0; }
  lastPtrX = -1; lastPtrY = -1;
  if (nbDragging) nbDragging = false;
  if (trayDrag) { try { trayDragEnd({ clientX: -1, clientY: -1 }); } catch { trayDragging = false; trayDrag = null; } }
  updatePointerPassThrough(-1, -1);
});

[menubar, islandAnchor, dropdown, submenu, notifDrawer, trayDrawer, aboutModal, document.getElementById('power-dialog')].forEach((el) => {
  el.addEventListener('mouseenter', () => setTopIgnore(false));
  el.addEventListener('mouseleave', (e) => {
    if (ptrMoveRaf) { cancelAnimationFrame(ptrMoveRaf); ptrMoveRaf = 0; }
    updatePointerPassThrough(e.clientX, e.clientY);
  });
});

function reducedMotion() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function closeAllPopovers() {
  if (openMenuKey) closeDropdown('quick');
  if (traySess && traySess.mode === 'native') endTraySession(true);
  if (notifOpen) setNotifOpen(false);
  if (trayOpen) setTrayOpen(false);
  if (aboutOpen) setAboutOpen(false);
  if (expanded) setExpanded(false);
}

backdrop.addEventListener('mousedown', () => closeAllPopovers());
// 和 macOS 一样：菜单开着时点菜单外面任何地方（菜单栏空白处、桌面、别的窗口）都收起。
// 菜单栏窗口里的点击自己判断；窗口外面的由桌面鼠标进程报告（只在菜单开着时报告）
var pageDragging = false;
let lastPageDownAt = -1e9;
document.addEventListener('pointerdown', () => { lastPageDownAt = performance.now(); }, true);
const KEEP_OPEN_SELECTOR = '.mb-menu, #notif-drawer, #tray-drawer, #about-modal, #power-dialog, .nb, [data-menu], .mb-tray-icon, #mb-tray-toggle, #mb-clock, #mb-cc, #mb-spotlight, #island-anchor';
document.addEventListener('mousedown', (e) => {
  if (!anyOverlayOpen()) return;
  const t = e.target;
  if (t && t.closest && t.closest(KEEP_OPEN_SELECTOR)) return;
  closeAllPopovers();
}, true);
let lastOverlayOpen = false;
setInterval(() => {
  const open = anyOverlayOpen() || Boolean(traySess);
  if (open === lastOverlayOpen) return;
  lastOverlayOpen = open;
  // 菜单 / 面板刚收起：马上按鼠标现在的位置恢复穿透。以前要等鼠标动一下才恢复——
  // 点桌面关掉菜单后原地再点一下（显示桌面、点桌面图标），这一下被透明的菜单栏窗口吃掉，看着像「点了没反应」
  if (!open) {
    updatePointerPassThrough(lastPtrX, lastPtrY);
    if (lastPtrX < 0) setTopIgnore(true);
  }
  if (window.macShell.topMenuOpen) window.macShell.topMenuOpen(open);
}, 80);
if (window.macShell.onOutsideDown) {
  window.macShell.onOutsideDown((m) => {
    if (!m) return;
    // 窗口拉到整屏高时，「窗口里面」也可能是穿透下去点在桌面 / 程序坞上：看点的地方是不是面板
    if (m.inside && tallWant) {
      // 这次按下页面自己已经收到了（桌面鼠标进程的报告晚到一点，那时关于本机可能已经被拖走了）
      if (pageDragging || performance.now() - lastPageDownAt < 600) return;
      const el = document.elementFromPoint(m.x, m.y);
      if (el && el.closest && el.closest(KEEP_OPEN_SELECTOR)) return;
      if (lastIgnoreState === false) return; // 窗口正接着鼠标：这次点击页面自己收得到，上面已经处理
      closeAllPopovers();
      return;
    }
    if (m.inside) return; // 窗口里面的点击上面已经处理
    if (!anyOverlayOpen() && !(traySess && traySess.mode === 'native')) return;
    // 抽屉里右键出来的应用菜单开着：这一下只收菜单（可能正点在应用自己的菜单上），抽屉留着，再点一下外面才收
    if (trayOpen && traySess) {
      if (openMenuKey) closeDropdown('quick');
      if (traySess.mode === 'native') endTraySession(true);
      return;
    }
    closeAllPopovers();
  });
}
// 点的是菜单栏的空白处（不是菜单、图标、灵动岛…）：焦点还给正在用的应用。
// 以前菜单栏窗口拿到焦点后，全屏时让出来的菜单栏收不回去、窗口一直往下让着（双击菜单栏后窗口和菜单栏叠在一起）
const BAR_ACTIVE_SELECTOR = '.mb-item, .mb-tray-icon, #mb-tray-toggle, #mb-clock, #mb-cc, #mb-spotlight, #island-anchor, #mb-app, [data-menu], button, input, textarea, select, .nb, .mb-menu, #notif-drawer, #tray-drawer, #about-modal, #power-dialog';
document.addEventListener('mousedown', (e) => {
  const t = e.target;
  if (!t || !t.closest || !t.closest('#menubar') || t.closest(BAR_ACTIVE_SELECTOR)) return;
  setTimeout(() => { if (!anyOverlayOpen() && !traySess && window.macShell.restoreFgFocus) window.macShell.restoreFgFocus(); }, 60);
});
// 应用自己的菜单原样显示着（微信）：点菜单栏别处要收起。菜单栏窗口不抢焦点，应用自己察觉不到这次点击
document.addEventListener('mousedown', () => {
  if (traySess && traySess.mode === 'native') endTraySession(true);
});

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

// ───────────── 时钟 & 日历 ─────────────
const WEEK_FULL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const MONTH_CN = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
function updateClock() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  const txt = `${now.getMonth() + 1}月${now.getDate()}日 ${WEEK_FULL[now.getDay()]}  ${hh}:${min}`;
  const el = document.getElementById('mb-clock');
  if (el.textContent !== txt) el.textContent = txt;
}
updateClock();
setInterval(updateClock, 2000);

function renderCalendar() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();
  const dows = ['日', '一', '二', '三', '四', '五', '六'];

  document.getElementById('cal-today-sub').textContent = WEEK_FULL[now.getDay()];
  document.getElementById('cal-big-day').textContent = String(today);
  document.getElementById('cal-month-title').textContent = `${year}年${month + 1}月`;
  document.getElementById('cal-month-short').textContent = MONTH_CN[month];

  const grid = document.getElementById('cal-grid');
  grid.innerHTML = '';
  dows.forEach((d) => {
    const el = document.createElement('div');
    el.className = 'cal-dow';
    el.textContent = d;
    grid.appendChild(el);
  });
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  for (let i = 0; i < firstDay; i++) {
    const empty = document.createElement('div');
    empty.className = 'cal-day empty';
    grid.appendChild(empty);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const el = document.createElement('div');
    const dow = (firstDay + d - 1) % 7;
    el.className = 'cal-day' + (d === today ? ' today' : '') + (dow === 0 || dow === 6 ? ' weekend' : '');
    el.textContent = String(d);
    grid.appendChild(el);
  }
}

// 通知中心 / 关于本机开着时，菜单栏这个窗口拉到整块屏高（见主进程 top-tall）；都关了再缩回去
var tallWant = false; // var：updatePointerPassThrough 可能在这行之前就被调用
async function syncTall() {
  const want = notifOpen || aboutOpen;
  if (want === tallWant) return;
  tallWant = want;
  if (!window.macShell.setTopTall) return;
  if (want) {
    await window.macShell.setTopTall(true).catch(() => { });
    // 等窗口真的变高（resize 到了）再显示，免得动画头几帧还截在旧高度里
    if (window.innerHeight < screen.height - 4) await new Promise((r) => { const t = setTimeout(r, 120); window.addEventListener('resize', () => { clearTimeout(t); r(); }, { once: true }); });
  } else {
    window.macShell.setTopTall(false);
  }
}

async function setNotifOpen(next) {
  if (next) {
    if (openMenuKey) closeDropdown();
    if (trayOpen) setTrayOpen(false);
    if (aboutOpen) setAboutOpen(false);
    if (expanded) setExpanded(false);
    renderCalendar();
    renderNotifCenter();
    // 和 macOS 一样：打开通知中心时，屏幕上的横幅收进去；同步重置 nbDragging 避免节点被删后穿透卡死
    nbDragging = false;
    document.querySelectorAll('#toast-stack .nb').forEach((t) => {
      clearTimeout(t._timer);
      t.remove();
    });
  }
  const wasOpen = notifOpen;
  notifOpen = Boolean(next);
  clearTimeout(setNotifOpen.closeTimer);
  if (notifOpen) await syncTall();
  if (notifOpen !== Boolean(next)) return; // 等窗口变高的时候又被关了
  if (notifOpen) {
    notifDrawer.classList.remove('closing');
    notifDrawer.classList.add('visible');
    requestAnimationFrame(syncNcVib);
  } else if (wasOpen && notifDrawer.classList.contains('visible')) {
    // 和 macOS 一样往右滑出去，不是一下就没了
    notifDrawer.classList.add('closing');
    setNotifOpen.closeTimer = setTimeout(() => { notifDrawer.classList.remove('visible', 'closing'); updatePointerPassThrough(); syncTall(); }, 240);
  } else {
    notifDrawer.classList.remove('visible', 'closing');
    syncTall();
  }
  document.getElementById('mb-clock').classList.toggle('open', notifOpen);
  updatePointerPassThrough();
}

async function setAboutOpen(next) {
  if (next) {
    closeAllPopovers();
    const info = (await window.macShell.getAboutInfo()) || {};
    let ver = info.macGlassVersion || '';
    if (!ver) {
      try { ver = await window.macShell.getAppVersion(); } catch { ver = ''; }
    }
    document.getElementById('about-name').textContent = info.machineName || 'MacGlass Desktop';
    document.getElementById('about-ver').textContent = ver ? (String(ver).startsWith('v') || String(ver).includes('MacGlass') ? ver : `MacGlass ${ver}`) : 'MacGlass';
    const rows = [
      ['处理器', info.cpuCount ? `${info.cpuCount} 核` : '--'],
      ['内存', info.totalRamGb ? `${info.totalRamGb} GB` : '--'],
      ['显示器', info.resolution || '--'],
      ['系统', 'Windows'],
    ];
    document.getElementById('about-specs').innerHTML = rows
      .map(([k, v]) => `<div class="about-row"><span>${escapeHtml(k)}</span><span>${escapeHtml(v)}</span></div>`)
      .join('');
  }
  aboutOpen = Boolean(next);
  if (aboutOpen) {
    await syncTall();
    if (!aboutOpen) return;
    // 每次打开都回到屏幕上方中间（和 macOS 一样）
    aboutModal.style.left = '';
    aboutModal.style.top = '';
    aboutModal.classList.remove('moved');
  }
  aboutModal.classList.toggle('visible', aboutOpen);
  updatePointerPassThrough();
  if (!aboutOpen) syncTall();
}

// 关于本机能拖：按住窗口空白处（不是按钮）拖动，和 macOS 的窗口一样，不能拖出屏幕
aboutModal.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('button, a, input, #about-close')) return;
  const r = aboutModal.getBoundingClientRect();
  const ox = e.clientX - r.left, oy = e.clientY - r.top;
  aboutModal.classList.add('moved');
  aboutModal.style.left = `${r.left}px`;
  aboutModal.style.top = `${r.top}px`;
  aboutModal.setPointerCapture(e.pointerId);
  pageDragging = true; // 拖着的时候窗口一直接鼠标（窗口拉成整屏高时，别处是穿透的）
  setTopIgnore(false);
  const barH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bar-h')) || 24;
  const move = (ev) => {
    const x = Math.max(-r.width + 60, Math.min(window.innerWidth - 60, ev.clientX - ox));
    const y = Math.max(barH, Math.min(window.innerHeight - 40, ev.clientY - oy));
    aboutModal.style.left = `${Math.round(x)}px`;
    aboutModal.style.top = `${Math.round(y)}px`;
  };
  const up = () => { pageDragging = false; aboutModal.removeEventListener('pointermove', move); aboutModal.removeEventListener('pointerup', up); aboutModal.removeEventListener('pointercancel', up); };
  aboutModal.addEventListener('pointermove', move);
  aboutModal.addEventListener('pointerup', up);
  aboutModal.addEventListener('pointercancel', up);
  e.preventDefault();
});

document.getElementById('about-close').addEventListener('click', () => setAboutOpen(false));
document.getElementById('about-more').addEventListener('click', () => {
  setAboutOpen(false);
  window.macShell.openSettings('about');
});
document.getElementById('notif-open-island').addEventListener('click', () => {
  setNotifOpen(false);
  setExpanded(true);
});

// ───────────── 睡眠 / 重新启动 / 关机 / 退出登录 ─────────────
// 重新启动、关机、退出登录和 macOS 一样先弹确认框，60 秒没人管就自动执行
const powerDialog = document.getElementById('power-dialog');
const POWER_TEXT = {
  restart: { title: '你确定要立即重新启动电脑吗？', msg: (n) => `如果你什么都不做，电脑将在 ${n} 秒后自动重新启动。`, ok: '重新启动' },
  shutdown: { title: '你确定要立即关机吗？', msg: (n) => `如果你什么都不做，电脑将在 ${n} 秒后自动关机。`, ok: '关机' },
  logout: { title: '你确定要退出所有应用并退出登录吗？', msg: (n) => `如果你什么都不做，系统将在 ${n} 秒后自动退出登录。`, ok: '退出登录' },
};
let powerAction = null;
let powerLeft = 0;
let powerTimer = null;

async function runPower(action) {
  let r = null;
  try { r = await window.macShell.systemPower(action); } catch (e) { r = { ok: false, error: e && e.message }; }
  if (r && r.ok === false) {
    pushTopRightToast({ source: '系统', title: '操作没有完成', body: r.error || '请稍后再试' });
  }
}
function renderPowerCountdown() {
  const t = POWER_TEXT[powerAction];
  if (t) document.getElementById('pd-msg').textContent = t.msg(powerLeft);
}
function closePowerDialog() {
  clearInterval(powerTimer);
  powerTimer = null;
  powerAction = null;
  powerDialog.classList.remove('visible');
  updatePointerPassThrough();
}
function confirmPowerDialog() {
  const action = powerAction;
  closePowerDialog();
  if (action) runPower(action);
}
function openPowerDialog(action) {
  const t = POWER_TEXT[action];
  if (!t) return;
  clearInterval(powerTimer);
  powerAction = action;
  powerLeft = 60;
  document.getElementById('pd-title').textContent = t.title;
  document.getElementById('pd-ok').textContent = t.ok;
  renderPowerCountdown();
  powerDialog.classList.add('visible');
  syncVib(powerDialog);
  // 要能收到回车 / Esc
  window.macShell.setTopFocusable(true);
  setTopIgnore(false);
  powerTimer = setInterval(() => {
    powerLeft -= 1;
    if (powerLeft <= 0) {
      confirmPowerDialog();
      return;
    }
    renderPowerCountdown();
  }, 1000);
}
document.getElementById('pd-cancel').addEventListener('click', () => closePowerDialog());
document.getElementById('pd-ok').addEventListener('click', () => confirmPowerDialog());

// ───────────── 壁纸：菜单栏黑字/白字 + 菜单的「毛玻璃」底 ─────────────
let wallInfo = null;
let themeIsLight = false;
let barSolid = false;
let vibBuildSeq = 0;

let barLuma = null; // 主进程量的：这条菜单栏下面实际显示的桌面有多亮（比壁纸文件准：纯色、幻灯片、动态壁纸都对）
function applyBarInk() {
  const hasLuma = Boolean(wallInfo && typeof wallInfo.topLuma === 'number');
  // 什么都没拿到时用白字（macOS 默认；白字带阴影，在大多数壁纸上都看得清）。
  // 不跟主题走：Windows 的「系统深色」和「应用浅色」是两个开关，深色桌面上可能被判成浅色主题
  const wallBright = typeof barLuma === 'boolean' ? barLuma : hasLuma ? wallInfo.topLuma > 0.6 : false;
  document.body.classList.toggle('wall-bright', wallBright);
  document.body.classList.toggle('bar-ink-dark', barSolid ? themeIsLight : wallBright);
}

// 把壁纸按「填充」方式铺满屏幕，预先模糊 + 提一点饱和度，存成本窗口大小的一张小图；
// 菜单面板用它垫底（background-position 对齐到面板在屏幕上的位置），看起来就像透出了后面的桌面
async function buildVibrancy(info) {
  const seq = ++vibBuildSeq;
  if (!info || !info.dataUrl) {
    document.body.classList.remove('has-vib');
    return;
  }
  try {
    const img = new Image();
    img.src = info.dataUrl;
    await img.decode();
    if (seq !== vibBuildSeq) return;
    const W = window.innerWidth || window.screen.width;
    const SH = window.screen.height || 900;
    const H = window.innerHeight || 560;
    const s = Math.max(W / img.width, SH / img.height);
    const dw = img.width * s;
    const dh = img.height * s;
    const ox = (W - dw) / 2;
    const oy = (SH - dh) / 2;
    const k = 0.2; // 缩小画，反正要模糊
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(W * k));
    c.height = Math.max(1, Math.round(H * k));
    const g = c.getContext('2d');
    g.drawImage(img, ox * k, oy * k, dw * k, dh * k);
    g.filter = 'blur(7px) saturate(1.6)';
    g.drawImage(img, ox * k, oy * k, dw * k, dh * k);
    const url = c.toDataURL('image/jpeg', 0.82);
    const st = document.body.style;
    st.setProperty('--vib-img', `url("${url}")`);
    st.setProperty('--vib-w', `${W}px`);
    st.setProperty('--vib-h', `${H}px`);
    document.body.classList.add('has-vib');
  } catch {
    document.body.classList.remove('has-vib');
  }
}

// 面板的位置（不算 transform）写进 --vx/--vy，模糊壁纸才能和桌面对上
function syncVib(el) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  const left = el.offsetWidth ? r.left + (r.width - el.offsetWidth) / 2 : r.left;
  const top = el.offsetHeight ? r.top + (r.height - el.offsetHeight) / 2 : r.top;
  el.style.setProperty('--vx', `${Math.round(left)}px`);
  el.style.setProperty('--vy', `${Math.round(top)}px`);
}

function onWallpaper(info) {
  // 换了壁纸：上一次量的亮度作废，先按新壁纸算，等主进程量到新的再换
  if (info && wallInfo && info.key !== wallInfo.key) barLuma = null;
  wallInfo = info || null;
  if (info && info.ambient) {
    const { r, g, b } = info.ambient;
    if ([r, g, b].every((n) => typeof n === 'number' && Number.isFinite(n))) {
      document.documentElement.style.setProperty('--ambient-rgb', `${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}`);
    }
  }
  applyBarInk();
  buildVibrancy(wallInfo);
}
let vibResizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(vibResizeTimer);
  vibResizeTimer = setTimeout(() => { if (wallInfo) buildVibrancy(wallInfo); }, 300);
});

// ───────────── 菜单栏下拉菜单 ─────────────
// 菜单项：{ label, shortcut, run, checked, disabled, submenu:[...], icon } / { sep:true } / { header } / { info:[左, 右] } / { custom(el) }
let subOwnerRow = null;
let subOpenTimer = null;
let menuPressAt = 0;

function closeSubmenu() {
  clearTimeout(subOpenTimer);
  submenu.classList.remove('visible');
  submenu.innerHTML = '';
  if (subOwnerRow) subOwnerRow.classList.remove('active');
  subOwnerRow = null;
}

function resetDropdownSkin() {
  if (!dropdown.classList.contains('skin')) return;
  dropdown.classList.remove('skin');
  dropdown.style.top = '';
  dropdown.style.width = '';
  dropdown.style.height = '';
}

function closeDropdown(fade = false) {
  const prevKey = openMenuKey || '';
  openMenuKey = null;
  menuEsc(false);
  clearTimeout(swapTimer);
  setTimeout(() => { if (!openMenuKey) dropdown.classList.remove('swapping'); }, 200);
  closeSubmenu();
  // 托盘应用的菜单：换皮的要把应用的系统菜单一起关掉；我们自己的兜底菜单关掉就结束会话
  if (prevKey.startsWith('tray:')) {
    endTraySession(true);
  } else if (prevKey.startsWith('trayfb:') && traySess && traySess.mode === 'fallback') {
    // 统一菜单收起：应用自己的菜单还停在屏幕外开着，一起关掉（以前不关，要等 60 秒超时，期间应用一直被它占着）。
    // 只有选了「完整菜单…」时留着：直接把它摆到图标下面，不用让应用重新拼一次
    const keep = trayKeepNativeOnce;
    trayKeepNativeOnce = false;
    endTraySession(!keep);
  }
  // macOS 26：选中一项后闪一下再淡出（~180ms）；点外面 / Esc 关掉淡出 ~120ms；状态面板缩回淡出 140ms
  const isPanel = dropdown.classList.contains('panel');
  const fadeMs = !fade || reducedMotion() ? 0 : isPanel ? 140 : fade === 'quick' ? 120 : 180;
  if (fadeMs) {
    dropdown.style.setProperty('--fade-ms', `${fadeMs}ms`);
    dropdown.classList.add('fade-out');
    setTimeout(() => {
      if (!openMenuKey) {
        dropdown.classList.remove('visible', 'fade-out', 'panel');
        updatePointerPassThrough();
      }
    }, fadeMs);
  } else {
    dropdown.classList.remove('visible', 'fade-out', 'panel');
  }
  document.querySelectorAll('.mb-item.open, .mb-tray-icon.open').forEach((el) => {
    if (!(traySess && traySess.el === el)) el.classList.remove('open');
  });
  if (!fadeMs) resetDropdownSkin();
  else setTimeout(() => { if (!openMenuKey) resetDropdownSkin(); }, fadeMs + 10);
  updatePointerPassThrough();
}

function fgInfo() {
  let fgHwnd = lastSysInfo && lastSysInfo.foregroundHwnd;
  if (!fgHwnd) {
    const fw = openWindows.find((w) => w.isForeground);
    if (fw) fgHwnd = fw.hwnd;
  }
  const fgApp = fgDisplayName(lastSysInfo);
  return { fgHwnd, fgApp };
}

// 菜单栏左上角的应用名。资源管理器（Mac 上的访达）：在桌面上叫「桌面」，开着文件夹窗口时用程序坞第一个图标的名字（默认「计算机」），
// 两边叫法一样；Windows 用户看不懂「访达」
function isExplorerFg(info) {
  if (!info) return true;
  const p = String(info.foregroundProcess || '').toLowerCase();
  return !p || p === 'explorer' || info.foregroundApp === '访达';
}
function explorerFgIsWindow(info) {
  const h = info && info.foregroundHwnd;
  return Boolean(h) && openWindows.some((w) => String(w.hwnd) === String(h));
}
function fgDisplayName(info) {
  if (!isExplorerFg(info)) return (info && info.foregroundApp) || '桌面';
  if (!explorerFgIsWindow(info)) return '桌面';
  const f = ((state && state.pinnedApps) || []).find((a) => a && a.id === 'finder');
  return f && f.name && !/^访达/.test(f.name) ? f.name : '计算机';
}

function buildMenuItems(key) {
  if (key.startsWith('st:') || key.startsWith('trayfb:') || key.startsWith('trayforce:')) return buildStatusItems(key);
  if (key.startsWith('tray:')) {
    const items = (traySess && traySess.id === key.slice(5) && traySess.menuItems) || [];
    const ic = trayById(key.slice(5));
    // 应用自己的菜单最后加一项「在菜单栏中隐藏 / 显示」（和 macOS 的 ⌘ 拖出菜单栏一个意思，这里点一下就行）
    return items.length && ic ? items.concat([{ sep: true }, trayBarToggleItem(ic)]) : items;
  }
  const s = (state && state.settings) || {};
  const { fgHwnd, fgApp } = fgInfo();
  const noWin = !fgHwnd;

  if (key === 'apple') {
    // 和 macOS 的苹果菜单一模一样；MacGlass 自己的东西（控制中心、聚焦、退出 MacGlass 等）不放这里。
    // 「最近使用的项目」没有数据来源，先不放。快捷键按 Mac 键盘的物理位置显示（Alt=⌘、Win=⌥、Ctrl=⌃）。
    return [
      { label: '关于本机', run: () => setAboutOpen(true) },
      { label: '反馈问题…', run: () => window.macShell.openFeedback() },
      // 有没处理的冲突：在这里一直找得到（灵动岛上的提示一闪就过去了）
      ...(liveConflicts.length ? [{ label: `⚠︎ ${liveConflicts.length} 个冲突需要处理…`, run: () => window.macShell.openSettings('conflicts') }] : []),
      { sep: true },
      { label: '系统设置…', run: () => window.macShell.openSettings('general') },
      { label: 'App Store…', run: () => window.macShell.launchTarget('ms-windows-store:') },
      { sep: true },
      { label: '强制退出…', shortcut: 'Alt+Win+Esc', run: () => window.macShell.toggleForceQuit() },
      { sep: true },
      { label: '睡眠', run: () => runPower('sleep') },
      { label: '重新启动…', run: () => openPowerDialog('restart') },
      { label: '关机…', run: () => openPowerDialog('shutdown') },
      { sep: true },
      { label: '锁定屏幕', shortcut: 'Ctrl+Alt+Q', run: () => window.macShell.lockScreen() },
      { label: '注销 Windows 账户…', shortcut: 'Shift+Alt+Q', run: () => openPowerDialog('logout') },
      { sep: true },
      // 关掉 MacGlass 本身（恢复 Windows 任务栏），不影响电脑和别的软件
      { label: '退出 MacGlass', run: () => window.macShell.quitApp() },
    ];
  }
  if (key === 'app') {
    // 和 macOS 一样：隐藏（窗口一下收起来，不进程序坞右边、不播最小化动画，点程序坞图标就回来）/ 隐藏其他 / 全部显示
    const fgWin = openWindows.find((w) => String(w.hwnd) === String(fgHwnd));
    const fgProc = fgWin && (fgWin.processName || '').toLowerCase();
    const shown = (w) => !w.isMinimized;
    const appWins = fgProc ? openWindows.filter((w) => (w.processName || '').toLowerCase() === fgProc && shown(w)) : [];
    const others = openWindows.filter((w) => shown(w) && (fgProc ? (w.processName || '').toLowerCase() !== fgProc : String(w.hwnd) !== String(fgHwnd)));
    const hide = (list) => window.macShell.hideAppWindows(list.map((w) => String(w.hwnd)));
    const hideOthers = { label: '隐藏其他', disabled: others.length === 0, run: () => hide(others) };
    const showAll = { label: '全部显示', disabled: !(window.macShell.hiddenCount && window.macShell.hiddenCount()), run: () => window.macShell.showHiddenApps() };
    const explorer = isExplorerFg(lastSysInfo);
    if (explorer && !explorerFgIsWindow(lastSysInfo)) {
      // 桌面：没有可隐藏的应用，只有「隐藏其他」（让开桌面）和「全部显示」
      return [
        hideOthers,
        showAll,
        { sep: true },
        { label: '桌面与程序坞设置…', run: () => window.macShell.openSettings('desktop') },
        { sep: true },
        { label: '清空回收站…', run: () => window.macShell.emptyRecycleBin() },
      ];
    }
    const items = [
      { label: `隐藏「${fgApp}」`, shortcut: 'Alt+H', disabled: noWin, run: () => hide(appWins.length ? appWins : fgWin ? [fgWin] : []) },
      hideOthers,
      showAll,
      { sep: true },
      { label: '最大化 / 还原窗口', disabled: noWin, run: () => window.macShell.toggleMaximizeWindow(fgHwnd) },
      { sep: true },
    ];
    // 资源管理器不能退出（和访达一样），给「关闭全部窗口」
    if (explorer) items.push({ label: '关闭全部窗口', disabled: !appWins.length, run: () => appWins.forEach((w) => window.macShell.closeWindow(w.hwnd)) });
    else items.push({ label: `退出「${fgApp}」`, shortcut: 'Alt+Q', disabled: noWin, run: () => window.macShell.closeWindow(fgHwnd) });
    return items;
  }
  if (key === 'file') {
    return [
      { label: '新建资源管理器窗口', shortcut: 'Win+E', run: () => window.macShell.launchTarget('explorer') },
      { label: '新建终端窗口', run: () => window.macShell.launchTarget('wt') },
      { label: '新建记事本', run: () => window.macShell.launchTarget('notepad') },
      { sep: true },
      { label: '关闭窗口', shortcut: 'Alt+W', disabled: noWin, run: () => window.macShell.closeWindow(fgHwnd) },
      { sep: true },
      { label: '打开回收站', run: () => window.macShell.openRecycleBin() },
      { label: '清空回收站…', run: () => window.macShell.emptyRecycleBin() },
    ];
  }
  if (key === 'edit') {
    return [
      { label: '截屏', shortcut: 'Shift+Alt+4', run: () => window.macShell.triggerScreenshot() },
      { label: '剪贴板历史', shortcut: 'Alt+Space', run: () => window.macShell.toggleSpotlight() },
      { sep: true },
      {
        label: '打开随笔记',
        shortcut: 'Alt+I',
        run: () => {
          setExpanded(true);
          const tab = document.querySelector('[data-tab="notes"]') || document.querySelector('[data-tab="todo"]');
          if (tab) tab.click();
        },
      },
    ];
  }
  if (key === 'view') {
    return [
      // 和访达「显示」菜单一样：整理 / 整理方式 / 排序方式；另外可以切回 Windows 的靠左排法
      { label: '整理', disabled: ['name', 'kind', 'modified', 'created', 'size'].includes(s.deskSortBy || ''), run: () => window.macShell.arrangeDesktop('cleanup') },
      {
        label: '整理方式',
        disabled: ['name', 'kind', 'modified', 'created', 'size'].includes(s.deskSortBy || ''),
        submenu: [
          { label: '名称', run: () => window.macShell.arrangeDesktop('sort:name') },
          { label: '种类', run: () => window.macShell.arrangeDesktop('sort:kind') },
          { label: '修改日期', run: () => window.macShell.arrangeDesktop('sort:modified') },
          { label: '创建日期', run: () => window.macShell.arrangeDesktop('sort:created') },
          { label: '大小', run: () => window.macShell.arrangeDesktop('sort:size') },
        ],
      },
      {
        label: '排序方式',
        submenu: [['', '无'], ['grid', '对齐网格'], ['name', '名称'], ['kind', '种类'], ['modified', '修改日期'], ['created', '创建日期'], ['size', '大小']]
          .map(([k, l]) => ({ label: l, checked: (s.deskSortBy || '') === k, run: () => window.macShell.arrangeDesktop(`keep:${k}`) })),
      },
      {
        label: '桌面图标位置',
        submenu: [
          { label: '右上角（和 Mac 一样）', checked: s.macDesktopIcons !== false, run: () => window.macShell.arrangeDesktop('mac') },
          { label: '左上角（Windows 方式）', checked: s.macDesktopIcons === false, run: () => window.macShell.arrangeDesktop('win') },
        ],
      },
      { sep: true },
      { label: '自动隐藏和显示程序坞', checked: s.dockAutoHide === true, run: () => window.macShell.updateSettings({ dockAutoHide: s.dockAutoHide !== true }) },
      { label: '程序坞放大效果', checked: s.dockMagnification !== false, run: () => window.macShell.updateSettings({ dockMagnification: !(s.dockMagnification !== false) }) },
      { label: '空格键快速查看', checked: s.quickLookEnabled !== false, run: () => window.macShell.updateSettings({ quickLookEnabled: !(s.quickLookEnabled !== false) }) },
      { sep: true },
      { label: '隐藏 Windows 任务栏', checked: Boolean(s.hideWindowsTaskbar), run: () => window.macShell.toggleTaskbar(!s.hideWindowsTaskbar) },
    ];
  }
  if (key === 'window') {
    const items = [
      { label: '最小化', shortcut: 'Alt+M', disabled: noWin, run: () => window.macShell.minimizeWindow(fgHwnd) },
      { label: '缩放', disabled: noWin, run: () => window.macShell.toggleMaximizeWindow(fgHwnd) },
      { label: '进入全屏幕', shortcut: 'Ctrl+Alt+F', disabled: noWin, run: () => window.macShell.toggleMaximizeWindow(fgHwnd) },
      { label: '填充', disabled: noWin, run: () => window.macShell.tileWindow(fgHwnd, 'fill') },
      { label: '居中', shortcut: 'Ctrl+Alt+Enter', disabled: noWin, run: () => window.macShell.tileWindow(fgHwnd, 'center') },
      { sep: true },
      {
        label: '移动与调整大小',
        disabled: noWin,
        submenu: [
          { header: '半屏' },
          { label: '左', shortcut: 'Ctrl+Alt+Left', run: () => window.macShell.tileWindow(fgHwnd, 'left') },
          { label: '右', shortcut: 'Ctrl+Alt+Right', run: () => window.macShell.tileWindow(fgHwnd, 'right') },
          { sep: true },
          { label: '填充', run: () => window.macShell.tileWindow(fgHwnd, 'fill') },
          { label: '居中', shortcut: 'Ctrl+Alt+Enter', run: () => window.macShell.tileWindow(fgHwnd, 'center') },
        ],
      },
      { sep: true },
      {
        label: '调度中心',
        shortcut: 'Ctrl+Up',
        run: () => (window.macShell.toggleMissionControl ? window.macShell.toggleMissionControl() : window.macShell.missionControl()),
      },
      { label: '切换应用', shortcut: 'Alt+`', run: () => window.macShell.toggleSwitcher() },
      { label: '切换到左侧桌面', shortcut: 'Ctrl+Win+Left', run: () => window.macShell.switchSpace('left') },
      { label: '切换到右侧桌面', shortcut: 'Ctrl+Win+Right', run: () => window.macShell.switchSpace('right') },
      { label: '显示桌面', shortcut: 'Win+D', run: () => window.macShell.showDesktop() },
    ];
    if (openWindows.length > 0) {
      items.push({ sep: true });
      openWindows.slice(0, 10).forEach((w) => {
        items.push({
          label: w.title || w.appName || w.processName,
          checked: Boolean(w.isForeground),
          run: () => window.macShell.focusWindow(w.hwnd),
        });
      });
    }
    return items;
  }
  if (key === 'help') {
    return [
      { label: 'MacGlass 快捷键', run: () => window.macShell.openSettings('shortcuts') },
      { label: '关于 MacGlass', run: () => window.macShell.openSettings('about') },
      { sep: true },
      { label: '检查更新…', run: () => window.macShell.openSettings('update') },
    ];
  }
  if (key === 'sys') {
    const info = lastSysInfo || {};
    if (info.hasBattery) {
      const pct = batteryPct(info);
      return [
        { info: [`<b>电池</b>`, `${pct}%`] },
        { info: ['电源', info.isCharging ? '电源适配器' : '电池'] },
        { sep: true },
        { label: '电池设置…', run: () => window.macShell.launchTarget('ms-settings:batterysaver') },
      ];
    }
    return [
      { info: ['<b>内存</b>', `${info.memoryLoad ?? '--'}%`] },
      { info: ['已使用', escapeHtml(memText(info).replace(/^已使用 |（.*$/g, ''))] },
      { sep: true },
      { label: '打开活动监视器…', run: () => window.macShell.toggleForceQuit() },
    ];
  }
  if (key === 'nowplaying') {
    return [{ custom: (el) => renderNowPlayingPanel(el) }];
  }
  return [];
}

function makeRow(it, level) {
  if (it.sep) {
    const sep = document.createElement('div');
    sep.className = 'mb-sep';
    return sep;
  }
  if (it.header) {
    const h = document.createElement('div');
    h.className = 'mb-head';
    h.textContent = it.header;
    return h;
  }
  if (it.info) {
    const r = document.createElement('div');
    r.className = 'mb-info';
    r.innerHTML = `<span>${it.info[0]}</span><span>${escapeHtml(it.info[1])}</span>`;
    return r;
  }
  if (it.custom) {
    const box = document.createElement('div');
    it.custom(box);
    return box;
  }
  const row = document.createElement('div');
  row.className = 'mb-row' + (it.disabled ? ' disabled' : '');
  row._item = it;
  row._level = level;
  const check = document.createElement('span');
  check.className = 'mb-row-check';
  if (it.checked) check.innerHTML = icon('check', 11, 2.6);
  row.appendChild(check);
  const lbl = document.createElement('span');
  lbl.className = 'mb-row-label';
  if (it.iconUrl) {
    const img = document.createElement('img');
    img.src = it.iconUrl;
    lbl.appendChild(img);
  }
  const txt = document.createElement('span');
  txt.textContent = it.label;
  lbl.appendChild(txt);
  row.appendChild(lbl);
  if (it.submenu) {
    const chev = document.createElement('span');
    chev.className = 'mb-row-chev';
    chev.innerHTML = icon('chevronRight', 10, 2.6);
    row.appendChild(chev);
  } else if (it.shortcut) {
    const sc = document.createElement('span');
    sc.className = 'mb-row-key';
    sc.innerHTML = shortcutHtml(it.shortcut);
    row.appendChild(sc);
  }
  row.addEventListener('mouseenter', () => onRowHover(row));
  row.addEventListener('mouseup', (e) => {
    if (e.button !== 0) return;
    activateRow(row);
  });
  return row;
}

function fillMenu(container, items, level) {
  container.innerHTML = '';
  container.classList.toggle('has-checks', items.some((it) => typeof it.checked === 'boolean'));
  items.forEach((it) => container.appendChild(makeRow(it, level)));
}

function setActiveRow(container, row) {
  container.querySelectorAll('.mb-row.active').forEach((r) => {
    if (r !== row && r !== subOwnerRow) r.classList.remove('active');
  });
  if (row) row.classList.add('active');
}

function onRowHover(row) {
  const container = row._level === 0 ? dropdown : submenu;
  if (row._level === 0) {
    if (subOwnerRow && subOwnerRow !== row) {
      const owner = subOwnerRow;
      closeSubmenu();
      owner.classList.remove('active');
    }
    setActiveRow(dropdown, row.classList.contains('disabled') ? null : row);
    if (row._item.submenu && !row.classList.contains('disabled')) {
      clearTimeout(subOpenTimer);
      subOpenTimer = setTimeout(() => openSubmenu(row), 90);
    }
  } else {
    setActiveRow(container, row.classList.contains('disabled') ? null : row);
  }
}

function openSubmenu(row, selectFirst = false) {
  if (!openMenuKey || subOwnerRow === row) return;
  closeSubmenu();
  subOwnerRow = row;
  row.classList.add('active');
  fillMenu(submenu, row._item.submenu, 1);
  submenu.classList.add('visible');
  if (row._item.onOpen) row._item.onOpen();
  const r = row.getBoundingClientRect();
  const w = submenu.offsetWidth;
  const h = submenu.offsetHeight;
  let left = r.right + 1;
  if (left + w > window.innerWidth - 6) left = r.left - w - 1;
  let top = r.top - 5;
  if (top + h > window.innerHeight - 48) top = Math.max(26, window.innerHeight - h - 48); // 底下留阴影的位置
  submenu.style.left = `${Math.round(left)}px`;
  submenu.style.top = `${Math.round(top)}px`;
  syncVib(submenu);
  if (selectFirst) {
    const first = submenu.querySelector('.mb-row:not(.disabled)');
    if (first) setActiveRow(submenu, first);
  }
  updatePointerPassThrough();
}

let activateSeq = 0;
let activatingRow = false;
function activateRow(row) {
  if (!row || row.classList.contains('disabled') || activatingRow) return;
  const it = row._item;
  if (!it) return;
  if (it.submenu) {
    openSubmenu(row, true);
    return;
  }
  activatingRow = true;
  const seq = ++activateSeq;
  const keyAtClick = openMenuKey;
  if (it.onPick) it.onPick();
  // macOS：选中后高亮闪一下，再淡出菜单
  row.classList.remove('active');
  setTimeout(() => { if (seq === activateSeq) row.classList.add('active'); }, 60);
  setTimeout(() => {
    activatingRow = false;
    if (seq !== activateSeq || openMenuKey !== keyAtClick) return;
    closeDropdown(true);
    if (it.run) it.run();
  }, 130);
}

dropdown.addEventListener('mouseleave', (e) => {
  if (subOwnerRow && e.relatedTarget && submenu.contains(e.relatedTarget)) return;
  if (!subOwnerRow) setActiveRow(dropdown, null);
});
submenu.addEventListener('mouseleave', () => setActiveRow(submenu, null));

let trayKeepDrawer = false; // 在抽屉里右键图标：菜单弹出来时抽屉不收
function openDropdown(key, anchorEl) {
  if (!String(key || '').startsWith('tray:')) menuEsc(false);
  if (expanded) setExpanded(false);
  if (notifOpen) setNotifOpen(false);
  // 若抽屉内某行在等待菜单期间被重画销毁，重新按 data-id 找回活节点，避免菜单跳到屏幕左上角或误关抽屉
  if (anchorEl && !anchorEl.isConnected && traySess && traySess.fromDrawer && traySess.id) {
    anchorEl = document.querySelector(`#tray-drawer-list .tray-row[data-id="${CSS.escape(String(traySess.id))}"]`)
      || document.getElementById('mb-tray-toggle');
    traySess.el = anchorEl;
  }
  const fromDrawer = trayOpen && anchorEl && anchorEl.closest && anchorEl.closest('#tray-drawer');
  if (trayOpen && !fromDrawer) setTrayOpen(false);
  if (aboutOpen) setAboutOpen(false);
  closeSubmenu();
  // 别的托盘应用菜单开着：先关掉（打开的是它自己的兜底菜单时除外）
  if (traySess && key !== `trayfb:${traySess.id}` && key !== `tray:${traySess.id}`) endTraySession(true);
  resetDropdownSkin();
  dropdown.classList.remove('swapping');
  clearTimeout(swapTimer);

  openMenuKey = key;
  document.querySelectorAll('.mb-item.open, .mb-tray-icon.open').forEach((el) => el.classList.remove('open'));
  anchorEl.classList.add('open');

  dropdown.classList.remove('fade-out');
  fillMenu(dropdown, buildMenuItems(key), 0);
  // 状态面板（音量/蓝牙/网络/电池/内存/正在播放）像 macOS 控制中心模块一样从图标处弹出；菜单只是很快地淡入
  const isPanel = key.startsWith('st:') || key === 'sys' || key === 'nowplaying';
  const wasVisible = dropdown.classList.contains('visible');
  dropdown.classList.toggle('panel', isPanel);
  if (!wasVisible) {
    // 重新触发入场动画
    dropdown.classList.remove('anim-in');
    void dropdown.offsetWidth;
    dropdown.classList.add('anim-in');
  }
  dropdown.classList.add('visible');
  const rect = anchorEl.getBoundingClientRect();
  const w = dropdown.offsetWidth;
  if (fromDrawer) {
    // 抽屉里右键的：菜单从这一行旁边弹出来（和子菜单一样，左边放得下放左边），顶部和这一行对齐。
    // 以前按菜单栏上的图标摆，固定在菜单栏下面、左边对齐这一行，结果盖在抽屉左上角
    const d = trayDrawer.getBoundingClientRect();
    const x = d.left - w - 2 >= 6 ? d.left - w - 2 : Math.min(d.right + 2, window.innerWidth - w - 6);
    const h = dropdown.offsetHeight;
    const y = Math.max(6, Math.min(Math.round(rect.top - 5), window.innerHeight - h - 6));
    dropdown.style.left = `${Math.round(x)}px`;
    dropdown.style.top = `${y}px`;
    dropdown.style.transformOrigin = `${x < d.left ? w : 0}px ${Math.round(rect.top + rect.height / 2 - y)}px`;
  } else {
    dropdown.style.top = '';
    const left = Math.min(Math.round(rect.left), window.innerWidth - w - 6);
    dropdown.style.left = `${Math.max(6, left)}px`;
    dropdown.style.transformOrigin = `${Math.round(rect.left + rect.width / 2 - Math.max(6, left))}px 0px`;
  }
  syncVib(dropdown);
  updatePointerPassThrough();
  // 菜单栏窗口没拿到键盘焦点（托盘的兜底菜单、从别的应用前台直接点开的）：临时接管 Esc，关菜单时释放
  if (!document.hasFocus()) menuEsc(true);
}

// macOS 的菜单栏：按下即打开；打开后鼠标滑到别的标题会跟着切换；按住拖到菜单项上松手即执行
const menuAnchors = Array.from(document.querySelectorAll('[data-menu]'));
const leftMenuAnchors = menuAnchors.filter((a) => a.closest('.mb-left'));
menuAnchors.forEach((el) => {
  const key = el.getAttribute('data-menu');
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (openMenuKey === key) {
      closeDropdown('quick');
      return;
    }
    menuPressAt = Date.now();
    openDropdown(key, el);
  });
  // 阿宁要的：点哪个开哪个，鼠标滑过别的菜单标题不自动切过去（macOS 会切，这里不跟）
});

// 键盘：↑↓ 选择，→ 进子菜单/下一个菜单，← 退出子菜单/上一个菜单，回车执行，Esc 关闭
document.addEventListener('keydown', (e) => {
  // 关机 / 重启确认框：回车 = 默认按钮，Esc = 取消
  if (powerAction && !openMenuKey) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closePowerDialog();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      confirmPowerDialog();
      return;
    }
  }
  if (e.key === 'Escape') {
    if (openMenuKey && subOwnerRow) {
      e.preventDefault();
      const owner = subOwnerRow;
      closeSubmenu();
      setActiveRow(dropdown, owner);
      return;
    }
    if (anyOverlayOpen()) {
      e.preventDefault();
      closeAllPopovers();
    }
    return;
  }
  if (!openMenuKey) return;
  if (openMenuKey === 'swap') { if (e.key === 'Escape') closeDropdown('quick'); return; }
  const inSub = submenu.classList.contains('visible') && Boolean(submenu.querySelector('.mb-row.active'));
  const container = inSub ? submenu : dropdown;
  const rows = Array.from(container.querySelectorAll('.mb-row:not(.disabled)'));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!rows.length) return;
    e.preventDefault();
    if (!inSub && subOwnerRow) closeSubmenu();
    const curIdx = rows.findIndex((r) => r.classList.contains('active'));
    const next = e.key === 'ArrowDown'
      ? (curIdx < 0 ? 0 : (curIdx + 1) % rows.length)
      : (curIdx <= 0 ? rows.length - 1 : curIdx - 1);
    setActiveRow(container, rows[next]);
    rows[next].scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter' || e.key === ' ') {
    const active = container.querySelector('.mb-row.active');
    if (active) {
      e.preventDefault();
      activateRow(active);
    }
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    const active = dropdown.querySelector('.mb-row.active');
    if (!inSub && active && active._item.submenu) {
      openSubmenu(active, true);
      return;
    }
    switchTopMenu(1);
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    if (inSub) {
      const owner = subOwnerRow;
      closeSubmenu();
      setActiveRow(dropdown, owner);
      return;
    }
    switchTopMenu(-1);
  }
});

function switchTopMenu(dir) {
  const list = leftMenuAnchors;
  let idx = list.findIndex((a) => a.getAttribute('data-menu') === openMenuKey);
  if (idx < 0) idx = 0;
  const target = list[(idx + dir + list.length) % list.length];
  openDropdown(target.getAttribute('data-menu'), target);
  const first = dropdown.querySelector('.mb-row:not(.disabled)');
  if (first) setActiveRow(dropdown, first);
}

document.getElementById('mb-spotlight').addEventListener('click', () => {
  closeAllPopovers();
  window.macShell.toggleSpotlight();
});
document.getElementById('mb-cc').addEventListener('click', (e) => {
  closeAllPopovers();
  const rect = e.currentTarget.getBoundingClientRect();
  window.macShell.toggleControlCenter(rect.left + rect.width / 2);
});

// ───────────── 菜单栏右侧的状态图标（真托盘：win32-bridge tray-host；不可用时退回按进程猜的后台应用） ─────────────
// 和 macOS 菜单栏图标一样：按下即高亮（菜单开着时一直亮），菜单出现在图标正下方、左对齐；菜单开着时滑到别的图标就切过去。
//  · 系统自己的音量 / 蓝牙 / 网络图标（资源管理器的托盘图标）换成 MacGlass 的单色图标和 macOS 样式的面板。
//  · 第三方应用：点击转给应用；应用弹出标准 Win32 菜单时由 tray-host 让它透明、菜单栏在同一位置画 macOS 样式的菜单（点选仍由系统菜单处理）；
//    应用自己画的弹窗保持原样；右键 350ms 内没反应就显示 MacGlass 的菜单（打开 / 在菜单栏中隐藏 / 退出）。
let trayIcons = null; // null = 托盘宿主不可用（老办法：trayApps）
let trayRectsTimer = null;
let traySess = null; // { id, ic, el, button, mode: 'wait' | 'skin' | 'native' | 'popup' | 'fallback' }

function trayIconKey(ic) {
  return `${ic.processName || ''}:${ic.guid || ic.uid}`.toLowerCase();
}
function trayIconName(ic) {
  const tip = String(ic.tip || '').split(/\r?\n/)[0].trim();
  return tip || ic.appName || ic.processName || '托盘图标';
}
// 托盘应用的显示名，对所有软件同一套规则：
// 1. 提示文字第一行短、像个名字（「抖音」「微信」）就用它；带冒号、百分号、版本号这类状态的不算
// 2. 否则用程序文件的描述，去掉逗号后面的说明和「服务程序 / 托盘 / helper」这类后缀（「WPS服务程序，提供账号登录…」→「WPS」）
// 3. 都不合适再用进程名
function cleanAppLabel(x) {
  let t = String(x || '').split(/[，,（(—–\n]|\s-\s/)[0].trim();
  t = t.replace(/\s*(服务程序|后台服务|托盘程序|托盘|助手程序|系统托盘|tray( app)?|helper|service|daemon|agent|launcher|systray)$/i, '').trim();
  t = t.replace(/[_\-\s]+(tray|helper|service|daemon|agent)$/i, '').trim();
  return t;
}
function nameLike(t) {
  if (!t || t.length > 16) return false;
  if (/[:：%]|\d+\.\d+|https?:|已连接|正在|未连接|音量/.test(t)) return false;
  return /[\u4e00-\u9fa5A-Za-z]/.test(t);
}
function trayAppName(ic) {
  const proc = String(ic.processName || '');
  const tip = cleanAppLabel(String(ic.tip || '').split('\n')[0]);
  const desc = cleanAppLabel(ic.appName || '');
  const descIsRaw = !desc || desc.toLowerCase() === proc.toLowerCase();
  if (nameLike(tip) && (descIsRaw || /[\u4e00-\u9fa5]/.test(tip) || tip.length <= desc.length)) return tip;
  if (!descIsRaw && desc.length <= 20) return desc;
  if (nameLike(tip)) return tip;
  return cleanAppLabel(proc) || proc || '应用';
}
function trayHiddenOnBar(ic) {
  return ((state && state.hiddenTrayApps) || []).some((x) => String(x).toLowerCase() === trayIconKey(ic));
}
function trayBarToggleItem(ic) {
  const hidden = trayHiddenOnBar(ic);
  return {
    label: hidden ? '在菜单栏中显示' : '收进「›」（在菜单栏中隐藏）',
    run: () => {
      // 这一项是我们自己加的：应用的菜单还开着（藏在屏幕外抓着鼠标）就先关掉
      if (traySess && traySess.id === ic.id) endTraySession(true);
      window.macShell.setTrayAppVisibility(trayIconKey(ic), hidden ? 'show' : 'hide');
    },
  };
}
function trayById(id) {
  return (trayIcons || []).find((ic) => ic.id === id) || null;
}

// 资源管理器自己的系统图标（音量、蓝牙、网络、电池）→ MacGlass 自己的状态项
function systemKind(ic) {
  if (String(ic.processName || '').toLowerCase() !== 'explorer') return '';
  const tip = String(ic.tip || '');
  if (/电池|电源|充电|剩余|Battery|charging|plugged/i.test(tip)) return 'battery';
  if (/音量|扬声器|耳机|声音|静音|Speaker|Headphone|Volume|Mute|Audio/i.test(tip)) return 'volume';
  if (/蓝牙|Bluetooth/i.test(tip)) return 'bluetooth';
  if (/网络|Internet|Wi-?Fi|WLAN|以太网|Ethernet|无线|Network/i.test(tip)) return 'wifi';
  return '';
}
// 音量档位：静音或 0% → 0（没有声波），1–33% → 1，34–66% → 2，67–100% → 3（满）
function volumeLevel(v = lastVolume, muted = lastMuted) {
  return muted || v <= 0 ? 0 : v < 34 ? 1 : v < 67 ? 2 : 3;
}
// 音量变了：菜单栏 / 抽屉里的音量图标跟着换档（以前 19% 和静音长得一样）
function syncVolumeGlyphs() {
  const html = systemGlyph('volume');
  document.querySelectorAll('[data-sys-kind="volume"]').forEach((el) => { if (el.innerHTML !== html) el.innerHTML = html; });
}
function systemGlyph(kind) {
  if (kind === 'volume') return icon('speakerLv' + volumeLevel(), 17, 1.6);
  if (kind === 'bluetooth') return icon('bluetooth', 16, 1.7);
  if (kind === 'wifi') return icon('wifi', 17, 1.8);
  return '';
}

// 系统状态项的面板（只用真实数据；没有接口的就只给「…设置」）
function buildStatusItems(key) {
  const info = lastSysInfo || {};
  if (key === 'st:volume') {
    return [
      { info: ['<b>声音</b>', ''] },
      { custom: (el) => renderVolumePanel(el) },
      { sep: true },
      { label: '声音设置…', run: () => window.macShell.launchTarget('ms-settings:sound') },
    ];
  }
  if (key === 'st:bluetooth') {
    const st = info.hasBluetooth === false ? '无蓝牙' : typeof info.bluetooth === 'boolean' ? (info.bluetooth ? '已打开' : '已关闭') : '';
    return [
      { info: ['<b>蓝牙</b>', st] },
      { sep: true },
      { label: '蓝牙设置…', run: () => window.macShell.launchTarget('ms-settings:bluetooth') },
    ];
  }
  if (key === 'st:wifi') {
    const noWifi = info.hasWifi === false;
    const st = noWifi ? '无无线网卡' : typeof info.wifi === 'boolean' ? (info.wifi ? '已打开' : '已关闭') : '';
    const items = [{ info: [noWifi ? '<b>网络</b>' : '<b>Wi‑Fi</b>', st] }];
    if (!noWifi && info.wifi && info.wifiName) {
      items.push({ sep: true }, { header: '已连接的网络' }, { info: [escapeHtml(info.wifiName), '已连接'] });
    }
    items.push({ sep: true }, { label: '网络设置…', run: () => window.macShell.launchTarget(noWifi ? 'ms-settings:network' : 'ms-settings:network-wifi') });
    return items;
  }
  if (key.startsWith('trayfb:')) {
    const ic = trayById(key.slice(7));
    if (!ic) return [];
    const name = trayAppName(ic);
    const rawEl = document.querySelector(`#mb-tray-strip .mb-tray-icon[data-id="${CSS.escape(ic.id)}"]`);
    const el = (rawEl && rawEl.style.display !== 'none' && rawEl.offsetParent !== null) ? rawEl : document.getElementById('mb-tray-toggle');
    return [
      { label: `打开 ${name}`, run: () => (window.macShell.wakeApp ? window.macShell.wakeApp(ic.pid, name, ic.exePath, ic.hwnd) : pressTray(ic, el, 'left')) },
      { label: `${name} 的完整菜单…`, onPick: () => { trayKeepNativeOnce = true; }, run: () => { if (window.macShell.trayNativeNext) window.macShell.trayNativeNext(); setTimeout(() => pressTray(ic, el, 'right'), 60); } },
      { sep: true },
      trayBarToggleItem(ic),
      { label: `退出 ${name}`, run: () => quitTrayApp(ic, el) },
    ];
  }
  if (key.startsWith('trayguard:')) {
    const id = key.slice(10);
    const g = trayGuarded.get(id);
    const ic = trayById(id);
    if (!g) return [];
    const name = ic ? trayAppName(ic) : '这个应用';
    return [
      { info: [`<b>「${escapeHtml(name)}」被它的后台服务重新打开了</b>`, ''] },
      { info: ['要彻底退出，需要连它的后台服务一起停掉', ''] },
      { sep: true },
      { label: '彻底退出（需要管理员权限）', run: () => { trayGuarded.delete(id); window.macShell.stopGuardService(g.services, g.root); } },
      { label: '保持运行', run: () => { trayGuarded.delete(id); } },
    ];
  }
  if (key.startsWith('trayforce:')) {
    const ic = trayById(key.slice(10));
    if (!ic) return [];
    return [
      { info: [`<b>「${escapeHtml(trayAppName(ic))}」没有响应退出</b>`, ''] },
      { sep: true },
      { label: '强制退出', run: () => window.macShell.trayQuitAppAsync(ic.pid, true) },
      { label: '取消', run: () => { } },
    ];
  }
  return [];
}

// 托盘菜单的「退出」：真正退出；软件不理关闭、窗口又开在眼前时问要不要强制退出（和 Dock 一样）
const trayGuarded = new Map(); // 托盘图标 id -> { services, root }
async function quitTrayApp(ic, el) {
  if (!ic.pid || !window.macShell.trayQuitAppAsync) {
    if (window.macShell.trayQuitApp) window.macShell.trayQuitApp(ic.id, ic.pid);
    return;
  }
  const r = await window.macShell.trayQuitAppAsync(ic.pid).catch(() => null);
  if (r && r.guarded && window.macShell.stopGuardService) {
    // 退出后被它自己的后台服务马上又打开了：问要不要连服务一起停（要管理员权限）
    trayGuarded.set(ic.id, r.guarded);
    const anchor = document.querySelector(`#mb-tray-strip .mb-tray-icon[data-id="${CSS.escape(ic.id)}"]`) || el || document.getElementById('mb-tray-toggle');
    openDropdown(`trayguard:${ic.id}`, anchor);
    return;
  }
  if (r && r.stubborn) {
    const anchor = document.querySelector(`#mb-tray-strip .mb-tray-icon[data-id="${CSS.escape(ic.id)}"]`) || el || document.getElementById('mb-tray-toggle');
    openDropdown(`trayforce:${ic.id}`, anchor);
  }
}

// 音量：先拿到真实值再画滑块（以前先按 50 画、再跳到真实值，看着像「点一下音量就变了」）
let volumeKnown = false;
let volumeFetch = null;
function refreshVolume() {
  if (volumeFetch) return volumeFetch;
  volumeFetch = window.macShell.getVolume().then((v) => {
    const val = v && typeof v === 'object' ? (v.muted ? 0 : v.volume) : v;
    if (typeof val === 'number' && Number.isFinite(val)) {
      lastVolume = Math.max(0, Math.min(100, Math.round(val)));
      lastMuted = Boolean(v && typeof v === 'object' && v.muted);
      volumeKnown = true;
      syncVolumeGlyphs();
    }
    return lastVolume;
  }).catch(() => lastVolume).finally(() => { setTimeout(() => { volumeFetch = null; }, 800); });
  return volumeFetch;
}

function renderVolumePanel(el) {
  el.className = 'mb-slider-row';
  el.innerHTML = `<span class="mb-slider-ic">${icon('speaker', 14, 1.6)}</span><input type="range" min="0" max="100" step="1" class="mb-slider" /><span class="mb-slider-ic">${icon('speakerWave', 15, 1.6)}</span>`;
  const range = el.querySelector('input');
  const paint = () => range.style.setProperty('--pct', `${range.value}%`);
  let touched = false;
  const show = (val) => {
    if (touched) return;
    range.value = String(val);
    paint();
    range.style.visibility = '';
  };
  if (volumeKnown) show(lastVolume);
  else range.style.visibility = 'hidden'; // 还不知道真实音量：先不画，拿到再显示，不会跳
  refreshVolume().then((val) => {
    if (!touched && (!volumeKnown || Number(range.value) !== val)) show(val);
    if (range.style.visibility === 'hidden') show(val);
  });
  let pending = null;
  let busy = false;
  const push = async () => {
    if (busy || pending == null) return;
    busy = true;
    const val = pending;
    pending = null;
    try { await window.macShell.setVolume(val); } catch { }
    lastVolume = val;
    volumeKnown = true;
    syncVolumeGlyphs();
    busy = false;
    if (pending != null) push();
  };
  range.addEventListener('input', () => {
    touched = true;
    paint();
    pending = Number(range.value);
    push();
  });
  range.addEventListener('mousedown', (e) => e.stopPropagation());
}

function setTrayOpen(next) {
  const open = Boolean(next);
  if (open) {
    if (openMenuKey) closeDropdown('quick');
    endTraySession(true);
    if (notifOpen) setNotifOpen(false);
    if (aboutOpen) setAboutOpen(false);
    if (expanded) setExpanded(false);
    renderTrayDrawer(true);
    const btnRect = document.getElementById('mb-tray-toggle').getBoundingClientRect();
    const rawRight = Math.max(6, Math.round(window.innerWidth - btnRect.right - 120));
    const maxRight = Math.max(6, window.innerWidth - 270);
    trayDrawer.style.right = `${Math.min(rawRight, maxRight)}px`;
  } else {
    if (openMenuKey && (openMenuKey.startsWith('tray:') || openMenuKey.startsWith('trayfb:'))) closeDropdown('quick');
    if (traySess && traySess.fromDrawer) endTraySession(true);
  }
  trayOpen = open;
  if (!trayOpen && trayEdit) setTrayEdit(false);
  trayDrawer.classList.toggle('visible', trayOpen);
  if (trayOpen) syncVib(trayDrawer);
  document.getElementById('mb-tray-toggle').classList.toggle('open', trayOpen);
  menuEsc(trayOpen);
  updatePointerPassThrough();
  const anyOpen = anyOverlayOpen() || Boolean(traySess);
  lastOverlayOpen = anyOpen;
  if (window.macShell.topMenuOpen) window.macShell.topMenuOpen(anyOpen);
}

// 把点击转给应用：x 取图标中线、left 取图标左边，y 取菜单栏底边（应用的菜单/弹窗出现在图标正下方）
function forwardTrayClick(ic, button, el) {
  const r = el.getBoundingClientRect();
  const barBottom = menubar.getBoundingClientRect().bottom;
  window.macShell.trayClick(ic.id, button, r.left + r.width / 2, Math.max(r.bottom, barBottom), r.left);
}

// 结束托盘会话（应用的系统菜单开着就关掉）
// 托盘菜单开着时主进程临时注册的全局 Esc：会话一结束（不管从哪条路径）就释放，不能把别的程序的 Esc 吃掉
let menuEscOn = false;
function menuEsc(on) {
  on = Boolean(on);
  if (on === menuEscOn && !on) return;
  menuEscOn = on;
  if (window.macShell.setMenuEsc) window.macShell.setMenuEsc(on);
}
let trayKeepNativeOnce = false;
function endTraySession(cancelNative) {
  const s = traySess;
  traySess = null;
  menuEsc(false);
  stopMenuRectReports();
  if (s && s.button === 'right') {
    trayQuietUntil = Date.now() + 1200;
    setTimeout(() => { if (!trayInteracting()) applyFgApp(); }, 1250);
  }
  if (s && s.el) s.el.classList.remove('open');
  // 选了一项（正在执行）时别去关应用的菜单
  if (s && cancelNative && !s.selecting && (s.mode === 'menu' || s.mode === 'native' || s.mode === 'wait' || s.mode === 'fallback') && window.macShell.trayMenuCancel) {
    window.macShell.trayMenuCancel();
  }
}

let swapTimer = null;
// 应用的托盘菜单弹出时会抢走前台：左上角应用名不跟着变（macOS 点状态栏图标不会换应用名），收起后 1.2 秒再按真实前台更新
let pendingFgApp = '';
let trayQuietUntil = 0;
function trayInteracting() {
  // 只管右键菜单；左键是打开应用，应用名应该马上换成它
  return Boolean(traySess && traySess.button === 'right') || Boolean(openMenuKey && /^(tray:|trayfb:|swap$)/.test(openMenuKey)) || Date.now() < trayQuietUntil;
}
function applyFgApp() {
  const appEl = document.getElementById('mb-app');
  if (pendingFgApp && appEl && appEl.textContent !== pendingFgApp) appEl.textContent = pendingFgApp;
}
// 按下状态图标：左键 = 直接打开应用（转发左键）；右键 = 菜单（应用的菜单换成我们的样式，没有就用 MacGlass 的）；双击照转
function pressTray(ic, el, button) {
  const kind = systemKind(ic);
  if (kind && kind !== 'battery') {
    const key = `st:${kind}`;
    if (openMenuKey === key) {
      closeDropdown('quick');
      return;
    }
    if (kind === 'volume') refreshVolume();
    openDropdown(key, el);
    return;
  }
  // 再右键一次自己：收起
  if (traySess && traySess.id === ic.id && traySess.mode !== 'wait' && button === 'right') {
    if (openMenuKey) closeDropdown();
    endTraySession(true);
    return;
  }
  // 一个应用的菜单开着时右键另一个图标：旧菜单先留在原处（不能点），新菜单读到了直接换内容、挪到新图标下，
  // 中间不会先空一下再冒出来（以前要空 0.15~0.3 秒）。新应用显示它自己的菜单 / 读不到时再收掉
  const swapFrom = button === 'right' && openMenuKey && (openMenuKey.startsWith('tray:') || openMenuKey.startsWith('trayfb:'))
    && dropdown.classList.contains('visible') && !dropdown.classList.contains('fade-out');
  if (openMenuKey && !swapFrom) closeDropdown();
  endTraySession(true);
  if (swapFrom) {
    closeSubmenu();
    openMenuKey = 'swap';
    dropdown.classList.add('swapping');
    clearTimeout(swapTimer);
    swapTimer = setTimeout(() => { if (openMenuKey === 'swap') closeDropdown('quick'); }, 900);
  }
  if (notifOpen) setNotifOpen(false);
  if (trayOpen && !trayKeepDrawer) setTrayOpen(false);
  if (aboutOpen) setAboutOpen(false);
  if (expanded) setExpanded(false);
  traySess = { id: ic.id, ic, el, button, mode: 'wait', t0: performance.now(), fromDrawer: trayKeepDrawer };
  el.classList.add('open');
  reportTrayRects(true);
  syncTips();
  forwardTrayClick(ic, button, el);
  // 左键：和 macOS 一样只在按下那一下亮（以前要亮 0.9 秒，点了没弹东西的图标看着像闪了一下）；弹出菜单时会重新点亮
  const sess = traySess;
  if (button !== 'right') {
    setTimeout(() => { if (traySess && traySess.el === el && traySess.mode === 'wait') el.classList.remove('open'); }, 200);
    // 左键单击/双击非系统应用图标后 320ms 仍未弹菜单：补走 wakeApp（若已打开如微信，wakeApp 先检可见窗直接返回不误关；若为 WeGame/GameViewer/Steam 等则自动补双击或重激活）
    if (!systemKind(ic) && window.macShell.wakeApp) {
      setTimeout(() => {
        if (traySess === sess && sess.mode === 'wait') {
          window.macShell.wakeApp(ic.pid, trayAppName(ic), ic.exePath, ic.hwnd).catch(() => { });
        }
      }, 320);
    }
  }
  // 左键：只闪一下（应用自己打开窗口）；主进程 / tray-host 没回应时也别让图标一直亮着
  setTimeout(() => {
    if (traySess === sess && sess.mode === 'wait') endTraySession(false);
    if (openMenuKey === 'swap') closeDropdown('quick');
  }, button === 'right' ? 2500 : 900);
}

function openStatusById(id, button = 'left') {
  if (!id) return;
  if (id.startsWith('mg:')) {
    const key = id.slice(3);
    const el = document.querySelector(`.mb-right [data-menu="${CSS.escape(key)}"]`);
    if (el && !el.hidden) openDropdown(key, el);
    return;
  }
  const ic = trayById(id);
  const el = document.querySelector(`#mb-tray-strip .mb-tray-icon[data-id="${CSS.escape(id)}"]`);
  if (ic && el) pressTray(ic, el, button);
}

function statusMenuActive() {
  return Boolean(openMenuKey) || Boolean(traySess && traySess.mode !== 'wait');
}

// 托盘图标之间不做「滑过去自动切菜单」（右键后滑过别的图标会自己弹菜单，像 bug）；只有左边的文字菜单之间会切
function bindTrayClicks(el, ic, beforeClick) {
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    e.stopPropagation();
    // 编辑图标时：菜单栏上的图标只拖动（拖进抽屉收起、左右换位置），不打开。
    // 不在编辑时按住 ⌘（Alt）拖：和 macOS 一样直接换位置 / 拖进「›」
    if (trayEdit || (e.button === 0 && (e.altKey || e.metaKey))) { if (e.button === 0) trayDragBegin(e, ic, 'bar', el); return; }
    if (beforeClick) beforeClick();
    if (e.button === 2) pressTray(ic, el, 'right');
    else pressTray(ic, el, e.detail === 2 ? 'double' : 'left');
  });
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  if (systemKind(ic) === 'volume') el.addEventListener('mouseenter', () => refreshVolume());
}

// ── 应用自己的托盘菜单 → 用和苹果菜单同一个组件画在图标下面 ──
// tray-host 把应用的菜单藏起来并读出各项；应用的菜单抓着鼠标时，移动/点击由 tray-host 的鼠标钩子转过来（menu-mouse / menu-click）
let menuRectTimer = null;
let lastMenuRectsKey = '';

// 「退出」「退出QQ音乐」「完全退出」「Exit」「Quit xxx」这类菜单项。
// 「退出登录」「退出账号」「退出全屏」「Exit Full Screen」不是退出软件：以前也算，点了 3 秒后软件被关掉
const TRAY_QUIT_RE = /^(完全|彻底)?(退出|关闭程序|结束程序)(?!\s*(登录|登陆|账号|帐号|账户|帐户|当前|全屏|会议|房间|直播|模式|群|频道|游戏|此|该|编辑|勿扰))|^(exit|quit)\b(?!\s*(full\s*-?screen|meeting|room|mode|account|game))/i;
function nativeToItems(list, parentPath) {
  return (list || []).map((n, i) => {
    const path = parentPath.concat(i);
    if (n.separator) return { sep: true };
    const it = { label: n.label || '', disabled: Boolean(n.disabled), path };
    if (n.checked) it.checked = true;
    if (n.shortcut) it.shortcut = n.shortcut;
    if (Array.isArray(n.submenu)) {
      it.submenu = nativeToItems(n.submenu, path);
      if (!it.submenu.length) it.submenu = [{ label: '（空）', disabled: true }];
    } else if (n.lazySubmenu) {
      // UI Automation 读到的子菜单：展开后才知道内容
      it.submenu = [{ label: '…', disabled: true }];
      it.lazyKey = path.join(',');
      it.onOpen = () => window.macShell.trayMenuExpand && window.macShell.trayMenuExpand(path);
    } else {
      it.onPick = () => { if (traySess) traySess.selecting = true; };
      const quitLike = TRAY_QUIT_RE.test(String(n.label || '').replace(/\(&?\w\)|&/g, '').trim());
      const icAtBuild = traySess && traySess.ic; // 选中时会话已经结束了（先收菜单再执行），图标要在这里记下
      it.run = () => {
        const ic = icAtBuild || (traySess && traySess.ic);
        if (window.macShell.trayMenuSelect) window.macShell.trayMenuSelect(path);
        // 点的是软件自己的「退出」：有的软件的菜单代点不灵 / 点了只是缩回去（各家菜单实现不一样，没法一个个适配）。
        // 3 秒后它的图标还在，就由 MacGlass 正常退出它（先请它自己关，弹出「是否保存」这类窗口时停手，不硬关）
        if (quitLike && ic && ic.pid) setTimeout(() => { if (trayById(ic.id) && window.macShell.trayQuitAppAsync) quitTrayApp(ic, null); }, 3000);
      };
    }
    return it;
  });
}

// 有勾选项时整列留出勾的位置（和苹果菜单一样）
function normalizeChecks(items) {
  const any = items.some((it) => it.checked);
  items.forEach((it) => {
    if (it.sep) return;
    if (any && typeof it.checked !== 'boolean') it.checked = false;
    if (Array.isArray(it.submenu)) normalizeChecks(it.submenu);
  });
  return items;
}

function startMenuRectReports() {
  clearInterval(menuRectTimer);
  lastMenuRectsKey = '';
  const send = () => {
    if (!traySess || traySess.mode !== 'menu' || !window.macShell.trayMenuRects) return;
    const list = [];
    [dropdown, submenu].forEach((c) => {
      if (!c.classList.contains('visible')) return;
      const r = c.getBoundingClientRect();
      if (r.width > 0) list.push([r.left, r.top, r.right, r.bottom].map(Math.round));
    });
    const key = JSON.stringify(list);
    if (key === lastMenuRectsKey) return;
    lastMenuRectsKey = key;
    window.macShell.trayMenuRects(list);
  };
  send();
  menuRectTimer = setInterval(send, 60);
}
function stopMenuRectReports() {
  clearInterval(menuRectTimer);
  menuRectTimer = null;
}

function rowAtPoint(x, y) {
  const el = document.elementFromPoint(x, y);
  const row = el && el.closest('.mb-row');
  if (!row || !(dropdown.contains(row) || submenu.contains(row))) return null;
  return row;
}

function onTrayMenuEvent(msg) {
  if (!msg || !msg.event) return;
  const s = traySess;
  if (!s || msg.id !== s.id) return;
  if (msg.event === 'menu') {
    if (msg.skinned && Array.isArray(msg.items)) {
      s.mode = 'menu';
      s.menuItems = normalizeChecks(nativeToItems(msg.items, []));
      openDropdown(`tray:${s.id}`, s.el);
      traySess = s;
      // 按下到菜单画出来用了多久（诊断日志里看哪个应用慢）
      if (s.t0) { const ms = Math.round(performance.now() - s.t0); s.t0 = 0; window.__trayLat = (window.__trayLat || []).concat([[s.ic.processName || s.id, 'menu', ms]]).slice(-20); if (window.macShell.diagLog) window.macShell.diagLog('tray-latency', { p: s.ic.processName, ms, how: 'menu' }); }
      s.el.classList.add('open');
      startMenuRectReports();
      menuEsc(true);
    } else {
      // 读不出来：tray-host 把应用自己的菜单显示在图标下面，图标保持高亮
      if ((s.mode === 'fallback' && openMenuKey) || openMenuKey === 'swap') closeDropdown();
      traySess = s;
      s.mode = 'native';
      if (s.t0) { const ms = Math.round(performance.now() - s.t0); s.t0 = 0; window.__trayLat = (window.__trayLat || []).concat([[s.ic.processName || s.id, 'native', ms]]).slice(-20); if (window.macShell.diagLog) window.macShell.diagLog('tray-latency', { p: s.ic.processName, ms, how: 'native' }); }
      s.el.classList.add('open');
    }
  } else if (msg.event === 'menu-sub') {
    if (s.mode !== 'menu' || !subOwnerRow || subOwnerRow._item.lazyKey !== msg.path) return;
    const row = subOwnerRow;
    const parentPath = row._item.path || [];
    row._item.submenu = normalizeChecks(nativeToItems(msg.items, parentPath));
    if (!row._item.submenu.length) row._item.submenu = [{ label: '（空）', disabled: true }];
    row._item.onOpen = null;
    closeSubmenu();
    openSubmenu(row);
  } else if (msg.event === 'menu-mouse') {
    if (s.mode !== 'menu') return;
    const row = rowAtPoint(msg.x, msg.y);
    if (row) onRowHover(row);
    else if (!msg.inside && !subOwnerRow) setActiveRow(dropdown, null);
  } else if (msg.event === 'menu-click') {
    if (s.mode !== 'menu') return;
    const row = rowAtPoint(msg.x, msg.y);
    if (row) {
      onRowHover(row);
      activateRow(row);
    }
  } else if (msg.event === 'menu-hilite') {
    // 键盘在应用的菜单里移动：高亮同一项
    if (s.mode !== 'menu') return;
    const row = Array.from(dropdown.querySelectorAll('.mb-row')).find((r) => r._item && Array.isArray(r._item.path) && r._item.path.length === 1 && r._item.path[0] === msg.index);
    setActiveRow(dropdown, row || null);
  } else if (msg.event === 'menu-none') {
    if (s.button !== 'right') return;
    s.mode = 'fallback';
    openDropdown(`trayfb:${s.id}`, s.el);
    traySess = s;
  } else if (msg.event === 'menu-closed') {
    if (s.mode === 'fallback') return; // 我们自己的菜单还开着
    const wasMenu = s.mode === 'menu';
    s.selecting = true; // 应用的菜单已经没了，不用再去关
    if (wasMenu && openMenuKey === `tray:${s.id}`) closeDropdown('quick');
    endTraySession(false);
    // 点在别的状态图标上关掉的（那一下被拦下来了）：接着执行那个图标的点击
    if (msg.overId) openStatusById(msg.overId, msg.button === 'right' ? 'right' : 'left');
  }
}

// 菜单栏图标的位置报给主进程（回答应用的 Shell_NotifyIconGetRect；菜单开着时 tray-host 用它判断鼠标滑到了哪个图标）
// 菜单开着时点菜单栏上别的图标，是 bridge 按这张位置表判断点的是哪个。以前只在整排图标重建时报一次：
// 右边的时钟、正在播放、输入法这些一变宽，整排图标往左挪，表还是旧的，点 Clash 会被当成点了旁边的罗技。
// 现在右侧任何东西尺寸一变就重报，每秒再核对一次，按下图标时立刻报
let lastTrayRectsJson = '';
function reportTrayRects(now) {
  clearTimeout(trayRectsTimer);
  if (now) { sendTrayRects(); return; }
  trayRectsTimer = setTimeout(sendTrayRects, 60);
}
function sendTrayRects() {
  {
    if (!trayIcons || !window.macShell.reportTrayRects) return;
    const rects = {};
    const toggle = document.getElementById('mb-tray-toggle').getBoundingClientRect();
    const tr = [toggle.left, toggle.top, toggle.right, toggle.bottom].map(Math.round);
    trayIcons.forEach((ic) => { rects[ic.id] = tr; });
    document.querySelectorAll('#mb-tray-strip .mb-tray-icon[data-id]').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width > 0) rects[el.dataset.id] = [r.left, r.top, r.right, r.bottom].map(Math.round); // 收进箭头的：用箭头的位置
    });
    document.querySelectorAll('.mb-right [data-menu]').forEach((el) => {
      if (el.hidden) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0) rects[`mg:${el.getAttribute('data-menu')}`] = [r.left, r.top, r.right, r.bottom].map(Math.round);
    });
    const json = JSON.stringify(rects);
    if (json === lastTrayRectsJson) return;
    lastTrayRectsJson = json;
    window.macShell.reportTrayRects(rects);
  }
}
(() => {
  const right = document.querySelector('.mb-right');
  if (!right || typeof ResizeObserver === 'undefined') return;
  const ro = new ResizeObserver(() => reportTrayRects());
  // 每次重建先全部取消再重新登记：以前只加不减，托盘区每次重建（调音量每一格都会）留下的旧元素一直被引用着、越积越多
  const watch = () => { ro.disconnect(); ro.observe(right); Array.from(right.querySelectorAll('*')).forEach((el) => { if (el.children.length < 40) ro.observe(el); }); };
  watch();
  let watchQueued = false;
  new MutationObserver(() => {
    if (watchQueued) return;
    watchQueued = true; // 一次重建会连着触发很多次，合成一帧做一次
    requestAnimationFrame(() => { watchQueued = false; watch(); reportTrayRects(); });
  }).observe(right, { childList: true, subtree: true });
  window.addEventListener('resize', () => reportTrayRects());
  setInterval(() => sendTrayRects(), 1000);
})();

// ── macOS 菜单栏图标是单色模板图：把应用的彩色托盘图标转成「按亮度/对比度取形状」的遮罩，用菜单栏文字颜色画 ──
// · 铺满的方块图标（微信：绿底白气泡）：去掉底色，和底色反差大的部分（气泡）留下 → 气泡形状，而不是一个实心方块
// · 本身就是剪影的图标（透明底）：按透明度取形状，里面和主色差很多的细节（深色字、镂空）挖掉
// 设置里「菜单栏图标显示原色」打开时保留原来的颜色
function trayColorMode() {
  return Boolean(state && state.settings && state.settings.menubarTrayColor);
}
const templateCache = new Map(); // png → 遮罩 data URL（'' = 正在算 / 算不出来）
function lum(r, g, b) {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
function templateFromPixels(px, w, h) {
  let opaque = 0;
  let sumL = 0;
  let edgeL = 0;
  let edgeN = 0;
  const band = Math.max(2, Math.round(w / 8));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (px[i + 3] < 128) continue;
      opaque++;
      const L = lum(px[i], px[i + 1], px[i + 2]);
      sumL += L;
      // 靠外圈（但在图标里面）的像素当作「底色」
      const ring = Math.min(x, y, w - 1 - x, h - 1 - y);
      if (ring >= 1 && ring <= band) { edgeL += L; edgeN++; }
    }
  }
  const tile = opaque / (w * h) > 0.5 && edgeN > 0;
  const ref = tile ? edgeL / edgeN : opaque ? sumL / opaque : 0.5;
  const n = w * h;
  const raw = new Float32Array(n);
  const vals = [];
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const a = px[i + 3] / 255;
    const diff = Math.abs(lum(px[i], px[i + 1], px[i + 2]) - ref);
    raw[p] = tile
      ? a * Math.max(0, Math.min(1, (diff - 0.12) * 3.2))
      : a * (1 - Math.max(0, Math.min(1, (diff - 0.4) * 3)));
    if (raw[p] > 0.04) vals.push(raw[p]);
  }
  // macOS 的模板图标是「满色」的：形状里面一律用菜单栏文字颜色、不透明。
  // 反差小的图标（灰底浅字、半透明的图标）算出来的透明度偏低，看着发灰：按形状里较亮的那部分归一化到 1，再把中间值推满，只留边缘的抗锯齿
  vals.sort((x, y) => x - y);
  const peak = vals.length ? Math.max(0.2, vals[Math.floor(vals.length * 0.9)]) : 1;
  const o = new Uint8ClampedArray(px.length);
  let kept = 0;
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const v = Math.max(0, Math.min(1, (raw[p] / peak - 0.12) / 0.6));
    o[i] = 255; o[i + 1] = 255; o[i + 2] = 255;
    o[i + 3] = Math.round(v * 255);
    if (v > 0.5) kept++;
  }
  // 算出来几乎是空的（纯色方块之类）：退回按透明度的剪影（同样推满）
  if (kept < opaque * 0.08) {
    for (let i = 0; i < px.length; i += 4) o[i + 3] = px[i + 3] < 20 ? 0 : Math.min(255, Math.round(((px[i + 3] / 255 - 0.08) / 0.6) * 255));
    return o;
  }
  // 底板上的图案很小（Link Duo：浅灰方块里一个小球）：只取图案就只剩一个点，认不出来。
  // 和 macOS 的模板图标一样，把底板的外轮廓也描出来（「方框 + 里面的图案」）
  if (tile) {
    let gx0 = w, gy0 = h, gx1 = -1, gy1 = -1, tx0 = w, ty0 = h, tx1 = -1, ty1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (o[i + 3] > 128) { if (x < gx0) gx0 = x; if (x > gx1) gx1 = x; if (y < gy0) gy0 = y; if (y > gy1) gy1 = y; }
        if (px[i + 3] >= 128) { if (x < tx0) tx0 = x; if (x > tx1) tx1 = x; if (y < ty0) ty0 = y; if (y > ty1) ty1 = y; }
      }
    }
    const tbw = tx1 - tx0 + 1, tbh = ty1 - ty0 + 1;
    const small = kept < opaque * 0.2 && gx1 >= gx0 && (gx1 - gx0 + 1) < tbw * 0.6 && (gy1 - gy0 + 1) < tbh * 0.6;
    if (small && tbw > 0) {
      const d = Math.max(1, Math.round(Math.min(tbw, tbh) / 13));
      const inside = (x, y) => x >= 0 && y >= 0 && x < w && y < h && px[(y * w + x) * 4 + 3] >= 128;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (!inside(x, y)) continue;
          let edge = false;
          for (let dy = -d; dy <= d && !edge; dy++) {
            for (let dx = -d; dx <= d; dx++) {
              if (dx * dx + dy * dy > d * d) continue;
              if (!inside(x + dx, y + dy)) { edge = true; break; }
            }
          }
          if (edge) o[(y * w + x) * 4 + 3] = Math.max(o[(y * w + x) * 4 + 3], px[(y * w + x) * 4 + 3]);
        }
      }
    }
  }
  return o;
}
function buildTemplate(png) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || 16;
        const h = img.naturalHeight || 16;
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, w, h);
        const px = templateFromPixels(d.data, w, h);
        // 去掉四周的空白再放进正方形：各家图标留白不一样（Link Duo 的图案只占中间一小块，看上去像个点），
        // 裁到图案本身以后再统一缩放，菜单栏上的图标才一样大（和 macOS 的模板图标一样，图案顶满 16pt）
        let x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            if (px[(y * w + x) * 4 + 3] > 40) {
              if (x < x0) x0 = x;
              if (x > x1) x1 = x;
              if (y < y0) y0 = y;
              if (y > y1) y1 = y;
            }
          }
        }
        if (x1 < x0) { resolve(''); return; }
        const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
        const side = Math.max(bw, bh);
        const src = document.createElement('canvas');
        src.width = w;
        src.height = h;
        src.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
        c.width = side;
        c.height = side;
        const g2 = c.getContext('2d');
        g2.clearRect(0, 0, side, side);
        g2.drawImage(src, x0, y0, bw, bh, Math.floor((side - bw) / 2), Math.floor((side - bh) / 2), bw, bh);
        resolve(c.toDataURL('image/png'));
      } catch {
        resolve('');
      }
    };
    img.onerror = () => resolve('');
    img.src = png;
  });
}
function trayMaskFor(png) {
  const m = templateCache.get(png);
  if (m !== undefined) return m;
  templateCache.set(png, null);
  buildTemplate(png).then((mask) => {
    templateCache.set(png, mask ? mask : false);
    if (templateCache.size > 300) templateCache.delete(templateCache.keys().next().value);
    if (trayIcons) renderTrayApps(); // 结构没变：只就地换遮罩
  });
  return null;
}
// 菜单栏上一个应用图标的内容：单色模板（默认）或原色图片；模板提取为空时自动回退原色图标，永不透明消失
function setTrayIconContent(btn, ic, colorMode) {
  const mask = !colorMode && ic.png ? trayMaskFor(ic.png) : null;
  if (colorMode || !ic.png || mask === false) {
    const img = btn.querySelector('img');
    if (img && ic.png) {
      if (img.getAttribute('src') !== ic.png) img.setAttribute('src', ic.png);
    } else if (!img || !ic.png) {
      const html = trayImg(ic.png, ic.appName || ic.processName);
      if (btn.innerHTML !== html) btn.innerHTML = html;
    }
    return;
  }
  let span = btn.querySelector('.tray-tpl');
  if (!span) {
    btn.innerHTML = '<span class="tray-tpl"></span>';
    span = btn.firstChild;
  }
  if (span._mask !== mask) {
    span._mask = mask;
    span.style.webkitMaskImage = mask ? `url("${mask}")` : '';
    span.classList.toggle('pending', !mask);
  }
}

function trayImg(src, name) {
  if (src) return `<img src="${escapeHtml(src)}" alt="" draggable="false" />`;
  return `<span class="tray-fallback">${escapeHtml((name || '?').slice(0, 1))}</span>`;
}

// 菜单栏右侧能给托盘图标用的最左位置（不压到灵动岛和左边的菜单）
function trayLeftLimit() {
  const left = document.querySelector('.mb-left');
  let limit = left ? left.getBoundingClientRect().right + 12 : 0;
  // 按灵动岛「静止」时的宽度留位置（不跟着悬停 / 提示 / 展开变），两个活动时再留出小圆
  if (!IS_SECONDARY) limit = Math.max(limit, window.innerWidth / 2 + islandReserve() + 12);
  return limit;
}

// 图标顺序固定（macOS 一样）：每个图标第一次出现时排个号记下来，之后一直按这个号排。
// 以前直接用系统托盘的登记顺序，应用删掉图标再重新登记（罗技、Clash 状态一变就这样）就会跑到最前面，
// 整排图标错位，正要点 Clash 却点到了罗技
const TRAY_ORDER_KEY = 'mg-tray-order-v1';
let trayOrder = {};
try { trayOrder = JSON.parse(localStorage.getItem(TRAY_ORDER_KEY) || '{}') || {}; } catch { trayOrder = {}; }
// 系统自带的图标（音量、Wi‑Fi、蓝牙…）和 macOS 一样靠右、挨着控制中心；应用的图标在它们左边。
// 第一次见到时排号：系统图标排到最右（号最小），应用排到最左（号最大）
function trayRank(ic) {
  const k = trayIconKey(ic);
  if (!(k in trayOrder)) {
    const vals = Object.values(trayOrder);
    trayOrder[k] = !vals.length ? 0 : systemKind(ic) ? Math.min(...vals) - 1 : Math.max(...vals) + 1;
    try { localStorage.setItem(TRAY_ORDER_KEY, JSON.stringify(trayOrder)); } catch { }
  }
  return trayOrder[k];
}

// 菜单栏放不下所有图标时：先收紧间距（macOS 图标多时也会挤一挤），还放不下就从左边（最新的）开始收进 ‹ 箭头，
// 箭头旁边显示收起了几个（「+3」），一眼就知道箭头里还有图标。屏幕变窄、时钟 / 正在播放变宽、灵动岛变宽都会重新算
let lastTrayFitKey = '';
function fitTrayStrip() {
  const strip = document.getElementById('mb-tray-strip');
  const toggle = document.getElementById('mb-tray-toggle');
  if (!strip || !toggle) return;
  const els = Array.from(strip.children);
  els.forEach((el) => { el.style.display = ''; });
  strip.classList.remove('tight');
  const limit = trayLeftLimit();
  if (els.length && strip.getBoundingClientRect().left < limit) strip.classList.add('tight');
  let k = 0;
  while (k < els.length && strip.getBoundingClientRect().left < limit) {
    els[k].style.display = 'none';
    k++;
  }
  const hiddenKeys = new Set(((state && state.hiddenTrayApps) || []).map((x) => String(x).toLowerCase()));
  const foldedCount = trayShownIcons().filter((ic) => hiddenKeys.has(trayIconKey(ic))).length;
  toggle.classList.toggle('has-more', k > 0);
  toggle.classList.toggle('has-folded', k === 0 && foldedCount > 0);
  let badge = toggle.querySelector('.more');
  if (k > 0) {
    if (!badge) { badge = document.createElement('span'); badge.className = 'more'; toggle.appendChild(badge); }
    badge.textContent = `+${k}`;
    toggle.title = foldedCount > 0 ? `空间收起 ${k} 个，另已手动收起 ${foldedCount} 个` : `还有 ${k} 个图标`;
  } else {
    if (badge) badge.remove();
    toggle.title = foldedCount > 0 ? `已收起 ${foldedCount} 个托盘图标（点击展开）` : '更多菜单栏图标';
  }
  lastTrayFitKey = trayFitKey();
  renderTrayDrawer(); // 挤掉的图标变了：抽屉跟着变（没变时什么都不做）
}
function trayFitKey() {
  const right = document.querySelector('.mb-right');
  const strip = document.getElementById('mb-tray-strip');
  return [innerWidth, Math.round(trayLeftLimit()), right ? Math.round(right.getBoundingClientRect().width - strip.getBoundingClientRect().width) : 0, strip ? strip.children.length : 0].join(',');
}
// 菜单栏右边别的东西变宽变窄（时钟、正在播放、灵动岛）时重新排一次；不变时什么都不做
setInterval(() => {
  if (!trayIcons || document.hidden) return;
  if (trayFitKey() !== lastTrayFitKey) { fitTrayStrip(); reportTrayRects(); }
}, 1000);

function renderRealTray() {
  const hiddenKeys = new Set(((state && state.hiddenTrayApps) || []).map((x) => String(x).toLowerCase()));
  const hasBattery = Boolean(lastSysInfo && lastSysInfo.hasBattery);
  // 先按系统给的顺序给新图标排号（第一次见到时的相对顺序不变），再按号排
  trayIcons.forEach((ic) => trayRank(ic));
  // 以前排过号的：系统图标挪到最右边一次（之后用户自己拖的位置不再动）
  if (!IS_SECONDARY && localStorage.getItem('mg-tray-sys-right-v1') !== '1') {
    const sys = trayIcons.filter((ic) => systemKind(ic)).sort((a, b) => trayRank(a) - trayRank(b));
    if (sys.length) {
      const min = Math.min(...Object.values(trayOrder));
      sys.forEach((ic, i) => { trayOrder[trayIconKey(ic)] = min - sys.length + i; });
      try { localStorage.setItem(TRAY_ORDER_KEY, JSON.stringify(trayOrder)); localStorage.setItem('mg-tray-sys-right-v1', '1'); } catch { }
    }
  }
  const shown = trayIcons.filter((ic) => !ic.hidden && !(systemKind(ic) === 'battery' && hasBattery))
    .slice().sort((a, b) => trayRank(a) - trayRank(b));
  // 结构（有哪些图标、顺序、隐藏、系统图标样式）没变时只换变了的图片和提示文字，不重建：
  // 像 TrafficMonitor「内存 21%」这种每秒都在变的图标，以前每秒把整排图标拆了重建，菜单栏右侧就一直在抖
  const colorMode = trayColorMode();
  const fp = JSON.stringify(['real', shown.map((ic) => [ic.id, systemKind(ic)]), Array.from(hiddenKeys), volumeLevel(), colorMode]);
  if (fp === lastTrayFingerprint) {
    updateTrayContentInPlace(shown);
    return;
  }
  lastTrayFingerprint = fp;

  // 1. 菜单栏：新加的在左边（和 macOS 一样），放不下的从左边开始收进抽屉
  const strip = document.getElementById('mb-tray-strip');
  strip.innerHTML = '';
  const onBar = shown.filter((ic) => !hiddenKeys.has(trayIconKey(ic))).reverse();
  const els = onBar.map((ic) => {
    const btn = document.createElement('div');
    const kind = systemKind(ic);
    btn.className = 'mb-tray-icon' + (kind ? ' sys' : '');
    btn.dataset.id = ic.id;
    btn.title = trayIconName(ic);
    if (kind) { btn.innerHTML = systemGlyph(kind); btn.dataset.sysKind = kind; }
    else setTrayIconContent(btn, ic, colorMode);
    if (traySess && traySess.id === ic.id && !traySess.fromDrawer) { // 抽屉里右键出来的：菜单留在那一行下面
      btn.classList.add('open');
      traySess.el = btn;
    }
    bindTrayClicks(btn, ic, null);
    strip.appendChild(btn);
    return btn;
  });
  fitTrayStrip();

  // 2. 抽屉：只放菜单栏上没有的（收起的 + 菜单栏放不下的），和外面不重复
  renderTrayDrawer(true);
  reportTrayRects();
  noteNewTrayIcons(shown);
}

// 抽屉里的图标 = 被收起的 + 菜单栏放不下（挤掉）的；菜单栏上看得见的不再列（以前全部列一遍，和外面重复）
let lastDrawerKey = '';
function renderTrayDrawer(force) {
  if (!trayIcons) return;
  // 抽屉里右键菜单正开着或等待弹出：暂不重建列表，避免把当前锚点行 DOM 销毁导致菜单错位或抽屉闪关
  if (!force && traySess && traySess.fromDrawer) return;
  const hiddenKeys = new Set(((state && state.hiddenTrayApps) || []).map((x) => String(x).toLowerCase()));
  const shown = trayShownIcons().sort((a, b) => trayRank(a) - trayRank(b));
  const squeezed = new Set(Array.from(document.querySelectorAll('#mb-tray-strip .mb-tray-icon[data-id]')).filter((el) => el.style.display === 'none').map((el) => el.dataset.id));
  const inDrawer = shown.slice().reverse().filter((ic) => hiddenKeys.has(trayIconKey(ic)) || squeezed.has(String(ic.id)));
  const key = JSON.stringify([inDrawer.map((ic) => [ic.id, hiddenKeys.has(trayIconKey(ic))]), shown.length]);
  if (!force && key === lastDrawerKey && document.getElementById('tray-drawer-list').childElementCount) return;
  lastDrawerKey = key;
  const list = document.getElementById('tray-drawer-list');
  list.innerHTML = '';
  if (!inDrawer.length) {
    list.innerHTML = `<div class="tray-empty">${shown.length ? '图标都在菜单栏上了。点「编辑」再点菜单栏上的图标，就能收进这里' : '没有托盘图标'}</div>`;
  }
  inDrawer.forEach((ic) => {
    const key = trayIconKey(ic);
    const isHidden = hiddenKeys.has(key);
    const kind = systemKind(ic);
    const row = document.createElement('div');
    row.className = 'tray-row' + (isHidden ? ' folded' : '');
    row.dataset.id = ic.id;
    row.innerHTML = `
      <div class="tray-row-left">${kind ? `<span class="tray-sys" data-sys-kind="${kind}">${systemGlyph(kind)}</span>` : trayImg(ic.png, ic.appName || ic.processName)}<span class="tray-row-name"></span></div>
      <button type="button" class="tray-pin-btn" data-act="bar" title="${isHidden ? '放到菜单栏' : '移到菜单栏最右（当前因空间收起）'}">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 2.5h7M6 9.5V4.5M3.5 6.8 6 4.3l2.5 2.5"/></svg>
        <span class="tray-pin-txt">${isHidden ? '放回菜单栏' : '移到最右'}</span>
      </button>
    `;
    row.querySelector('.tray-row-name').textContent = kind ? trayIconName(ic) : trayAppName(ic); // 应用用统一的名字（「WPS」不是「WPS服务程序，提供…」），完整提示放在悬停里
    row.title = [ic.appName, ic.tip].filter(Boolean).join('\n');
    row.addEventListener('mousedown', (e) => {
      if (e.target.closest('button, [data-act]')) return;
      if (e.button !== 0 && e.button !== 2) return;
      e.stopPropagation();
      // 编辑时：点一下 = 切换显示/收起，按住拖 = 拖到菜单栏上
      if (trayEdit) { if (e.button === 0) trayDragBegin(e, ic, 'drawer', row); return; }
      if (e.button === 2) {
        // 右键：抽屉留着，菜单就在这一行下面出来（选完「退出」这类还能接着操作别的图标）
        trayKeepDrawer = true;
        try { pressTray(ic, row, 'right'); } finally { trayKeepDrawer = false; }
        return;
      }
      setTrayOpen(false);
      // 抽屉里的普通应用图标左键点击：直接走统一 wakeApp（自动适配单击/双击托盘软件，如微信、WeGame、GameViewer、Steam、QQ）
      // 仅系统图标（音量/网络/蓝牙/输入法）仍走原托盘点击对齐到 ‹ 按钮
      if (!kind && window.macShell.wakeApp) {
        window.macShell.wakeApp(ic.pid, trayAppName(ic), ic.exePath, ic.hwnd).catch(() => { });
        return;
      }
      const anchor = document.getElementById('mb-tray-toggle');
      pressTray(ic, anchor, 'left');
    });
    row.addEventListener('contextmenu', (e) => e.preventDefault());
    const pinBtn = row.querySelector('[data-act="bar"]');
    pinBtn.addEventListener('mousedown', (e) => e.stopPropagation());
    pinBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isHidden) window.macShell.setTrayAppVisibility(key, 'show');
      else trayMoveToEnd(key);
    });
    list.appendChild(row);
  });
  document.getElementById('tray-count-badge').textContent = inDrawer.length ? `· ${inDrawer.length} 个` : '';
}

function trayShownIcons() {
  const hasBattery = Boolean(lastSysInfo && lastSysInfo.hasBattery);
  return (trayIcons || []).filter((ic) => !ic.hidden && !(systemKind(ic) === 'battery' && hasBattery));
}

// 「新出现的图标先收进 ›」（设置 → 菜单栏）：记住见过的图标，没见过的按设置收起。第一次用时把现有的都记成见过（不动它们）
const TRAY_KNOWN_KEY = 'mg-tray-known-v1';
let trayKnown = null;
function noteNewTrayIcons(shown) {
  if (IS_SECONDARY || !shown.length) return;
  if (!trayKnown) {
    try { trayKnown = new Set(JSON.parse(localStorage.getItem(TRAY_KNOWN_KEY) || 'null') || []); } catch { trayKnown = new Set(); }
    if (!trayKnown.size) { shown.forEach((ic) => trayKnown.add(trayIconKey(ic))); localStorage.setItem(TRAY_KNOWN_KEY, JSON.stringify([...trayKnown])); return; }
  }
  const fresh = shown.map(trayIconKey).filter((k) => !trayKnown.has(k));
  if (!fresh.length) return;
  fresh.forEach((k) => trayKnown.add(k));
  try { localStorage.setItem(TRAY_KNOWN_KEY, JSON.stringify([...trayKnown].slice(-400))); } catch { }
  if (state && state.settings && state.settings.trayNewHidden === true && window.macShell.setTrayAppVisibilityBulk) {
    window.macShell.setTrayAppVisibilityBulk(fresh, 'hide');
  }
}

// ── 编辑菜单栏图标：拖进抽屉 = 收起，拖到菜单栏 = 显示，在菜单栏上左右拖 = 换位置 ──
function setTrayEdit(on) {
  trayEdit = Boolean(on);
  trayDrawer.classList.toggle('editing', trayEdit);
  document.body.classList.toggle('tray-editing', trayEdit);
  if (trayEdit && !trayOpen) setTrayOpen(true);
}
let trayDrag = null;
function trayDragBegin(e, ic, from, srcEl) {
  trayDrag = { ic, key: trayIconKey(ic), from, src: srcEl, x0: e.clientX, y0: e.clientY, moved: false, target: null };
  window.addEventListener('mousemove', trayDragMove, true);
  window.addEventListener('mouseup', trayDragEnd, true);
}
// 排到菜单栏图标的最右边（最不容易被挤掉的位置）
function trayMoveToEnd(key) {
  const min = Math.min(0, ...Object.values(trayOrder));
  trayOrder[key] = min - 1;
  try { localStorage.setItem(TRAY_ORDER_KEY, JSON.stringify(trayOrder)); } catch { }
  lastTrayFingerprint = '';
  renderTrayApps();
}
function trayDropTarget(x, y) {
  const toggle = document.getElementById('mb-tray-toggle').getBoundingClientRect();
  const d = trayDrawer.getBoundingClientRect();
  const inR = (r, pad = 0) => x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
  if (inR(d) || inR(toggle, 4)) return { kind: 'hide' };
  const barBottom = menubar.getBoundingClientRect().bottom;
  const strip = document.getElementById('mb-tray-strip');
  const sr = strip.getBoundingClientRect();
  if (y <= barBottom + 6 && x >= sr.left - 60 && x <= toggle.left) {
    // 插到哪两个图标之间（看得见的那些）
    const vis = Array.from(strip.children).filter((el) => el.style.display !== 'none' && el !== trayDrag.src);
    let idx = vis.length;
    for (let i = 0; i < vis.length; i++) { const r = vis[i].getBoundingClientRect(); if (x < r.left + r.width / 2) { idx = i; break; } }
    const ref = vis[idx] ? vis[idx].getBoundingClientRect() : (vis.length ? vis[vis.length - 1].getBoundingClientRect() : null);
    const markX = ref ? (vis[idx] ? ref.left - 1 : ref.right + 1) : sr.right;
    return { kind: 'bar', idx, vis, markX, markY: (ref ? ref.top + ref.height / 2 : barBottom / 2) };
  }
  return null;
}
function trayDragMove(e) {
  const d = trayDrag;
  if (!d) return;
  if (typeof e.buttons === 'number' && (e.buttons & 1) === 0) { trayDragEnd(e); return; }
  if (!d.moved) {
    if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return;
    d.moved = true;
    const g = document.createElement('div');
    g.id = 'tray-drag-ghost';
    const kind = systemKind(d.ic);
    g.innerHTML = kind ? systemGlyph(kind) : trayImg(d.ic.png, d.ic.appName || d.ic.processName);
    document.body.appendChild(g);
    const m = document.createElement('div');
    m.id = 'tray-drop-mark';
    document.body.appendChild(m);
    d.ghost = g; d.mark = m;
    d.src.classList.add('tray-drag-src');
    trayDragging = true;
    setTopIgnore(false);
  }
  d.ghost.style.left = `${e.clientX}px`;
  d.ghost.style.top = `${e.clientY}px`;
  d.target = trayDropTarget(e.clientX, e.clientY);
  trayDrawer.classList.toggle('drop-hi', Boolean(d.target && d.target.kind === 'hide' && d.from === 'bar'));
  if (d.target && d.target.kind === 'bar') {
    d.mark.style.display = 'block';
    d.mark.style.left = `${Math.round(d.target.markX)}px`;
    d.mark.style.top = `${Math.round(d.target.markY - 9)}px`;
  } else d.mark.style.display = 'none';
}
function trayDragEnd(e) {
  const d = trayDrag;
  trayDrag = null;
  window.removeEventListener('mousemove', trayDragMove, true);
  window.removeEventListener('mouseup', trayDragEnd, true);
  if (!d) return;
  if (!d.moved) {
    // 没拖动：抽屉里的行点一下 = 切换显示/收起；菜单栏上的图标点一下什么都不做（编辑中）
    // 没拖动 = 点了一下：菜单栏上的收进来；抽屉里的拿出去（被挤掉、本来就是「显示」的，先把它排到最右边再显示）
    if (d.from === 'bar') { if (trayEdit) window.macShell.setTrayAppVisibility(d.key, 'hide'); return; }
    if (trayHiddenOnBar(d.ic)) window.macShell.setTrayAppVisibility(d.key, 'show');
    else trayMoveToEnd(d.key);
    return;
  }
  e.stopPropagation();
  if (d.ghost) d.ghost.remove();
  if (d.mark) d.mark.remove();
  d.src.classList.remove('tray-drag-src');
  trayDrawer.classList.remove('drop-hi');
  trayDragging = false;
  const t = d.target || trayDropTarget(e.clientX, e.clientY);
  if (!t) return;
  if (t.kind === 'hide') {
    if (!trayHiddenOnBar(d.ic)) window.macShell.setTrayAppVisibility(d.key, 'hide');
    return;
  }
  // 放到菜单栏：重新排号（菜单栏从左到右 = 号从大到小），再显示
  const strip = document.getElementById('mb-tray-strip');
  const overflow = Array.from(strip.children).filter((el) => el.style.display === 'none' && el !== d.src);
  const order = overflow.concat(t.vis).map((el) => trayById(el.dataset.id)).filter(Boolean).map(trayIconKey).filter((k) => k !== d.key);
  order.splice(overflow.length + t.idx, 0, d.key);
  const base = Math.max(0, ...Object.values(trayOrder)) + 1;
  order.forEach((k, i) => { trayOrder[k] = base + (order.length - 1 - i); });
  try { localStorage.setItem(TRAY_ORDER_KEY, JSON.stringify(trayOrder)); } catch { }
  // 先按新顺序重画；要从「›」里拿出来的，状态回来时 renderState 还会再画一次
  lastTrayFingerprint = '';
  renderTrayApps();
  if (trayHiddenOnBar(d.ic)) window.macShell.setTrayAppVisibility(d.key, 'show');
}

function updateTrayContentInPlace(shown) {
  const byId = new Map(shown.map((ic) => [String(ic.id), ic]));
  document.querySelectorAll('#mb-tray-strip .mb-tray-icon[data-id]').forEach((btn) => {
    const ic = byId.get(btn.dataset.id);
    if (!ic || btn.classList.contains('sys')) return;
    setTrayIconContent(btn, ic, trayColorMode());
    const name = trayIconName(ic);
    if (btn.title !== name) btn.title = name;
  });
  // 抽屉开着才更新里面的图片（关着的下次打开会重画）
  if (trayOpen) {
    shown.forEach((ic) => {
      const row = document.querySelector(`#tray-drawer-list .tray-row[data-id="${CSS.escape(String(ic.id))}"]`);
      if (!row) return;
      const img = row.querySelector('.tray-row-left img');
      if (img && ic.png && img.getAttribute('src') !== ic.png) img.setAttribute('src', ic.png);
    });
  }
}

// 老办法（托盘宿主不可用时）：按进程猜的后台应用，左键唤醒，右键打开抽屉
function renderLegacyTray() {
  const pinnedKeys = new Set(((state && state.pinnedTrayApps) || []).map((x) => x.toLowerCase()));
  const hiddenKeys = new Set(((state && state.hiddenTrayApps) || []).map((x) => x.toLowerCase()));
  const fp = JSON.stringify([trayApps.map((a) => [a.pid, a.name, a.iconPath, Boolean(a.iconDataUrl)]), Array.from(pinnedKeys), Array.from(hiddenKeys)]);
  if (fp === lastTrayFingerprint) return;
  lastTrayFingerprint = fp;

  const strip = document.getElementById('mb-tray-strip');
  strip.innerHTML = '';
  const visibleOnBar = trayApps
    .filter((a) => !hiddenKeys.has((a.processName || '').toLowerCase()))
    .sort((a, b) => (pinnedKeys.has((b.processName || '').toLowerCase()) ? 1 : 0) - (pinnedKeys.has((a.processName || '').toLowerCase()) ? 1 : 0))
    .slice(0, 5);

  visibleOnBar.forEach((app) => {
    const btn = document.createElement('div');
    btn.className = 'mb-tray-icon';
    btn.title = app.name;
    btn.innerHTML = trayImg(app.iconDataUrl || window.macShell.fileUrl(app.iconPath), app.name);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.macShell.wakeApp(app.pid, app.name, app.exePath, app.hwnd);
    });
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setTrayOpen(!trayOpen);
    });
    strip.appendChild(btn);
  });

  document.getElementById('tray-count-badge').textContent = `${trayApps.length} 个运行中`;
  const list = document.getElementById('tray-drawer-list');
  list.innerHTML = '';
  if (trayApps.length === 0) {
    list.innerHTML = '<div class="tray-empty">没有后台托盘应用</div>';
    return;
  }
  trayApps.forEach((app) => {
    const isHidden = hiddenKeys.has((app.processName || '').toLowerCase());
    const row = document.createElement('div');
    row.className = 'tray-row' + (isHidden ? ' folded' : '');
    row.innerHTML = `
      <div class="tray-row-left">${trayImg(app.iconDataUrl || window.macShell.fileUrl(app.iconPath), app.name)}<span class="tray-row-name"></span></div>
      <div class="tray-row-actions">
        <button class="tray-mini-btn" data-act="bar" title="${isHidden ? '在菜单栏显示' : '在菜单栏隐藏'}">${icon(isHidden ? 'arrowUp' : 'eyeSlash', 13, 1.9)}</button>
        <button class="tray-mini-btn" data-act="quit" title="退出">${icon('close', 12, 2)}</button>
      </div>
    `;
    row.querySelector('.tray-row-name').textContent = app.name;
    row.addEventListener('click', (ev) => {
      if (ev.target.closest('button')) return;
      setTrayOpen(false);
      window.macShell.wakeApp(app.pid, app.name, app.exePath, app.hwnd);
    });
    row.querySelector('[data-act="bar"]').addEventListener('click', () => {
      window.macShell.setTrayAppVisibility(app.processName, isHidden ? 'show' : 'hide');
    });
    row.querySelector('[data-act="quit"]').addEventListener('click', () => {
      window.macShell.killPid(app.pid);
    });
    list.appendChild(row);
  });
}

function renderTrayApps() {
  if (trayIcons) renderRealTray();
  else renderLegacyTray();
}

window.addEventListener('resize', () => {
  lastTrayFingerprint = '';
  renderTrayApps();
});
setTimeout(() => refreshVolume(), 1500);
if (window.macShell.onTrayMenuEvent) {
  window.macShell.onTrayMenuEvent((msg) => onTrayMenuEvent(msg));
  // 告诉 tray-host：这个菜单栏会画托盘菜单，可以打开换皮；页面卸载时关掉（免得原生菜单透明了却没人画）
  if (window.macShell.trayMenuSkin && !IS_SECONDARY) {
    window.macShell.trayMenuSkin(true);
    window.addEventListener('beforeunload', () => window.macShell.trayMenuSkin(false));
  }
}

document.getElementById('mb-tray-toggle').addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  e.stopPropagation();
  setTrayOpen(!trayOpen);
});

document.getElementById('btn-tray-settings').addEventListener('click', () => {
  setTrayOpen(false);
  window.macShell.openSettings('menubar');
});
document.getElementById('tray-edit-btn').addEventListener('click', (e) => { e.stopPropagation(); setTrayEdit(true); });
document.querySelectorAll('#tray-foot-edit [data-bulk]').forEach((btn) => btn.addEventListener('click', (e) => {
  e.stopPropagation();
  const act = btn.dataset.bulk;
  if (act === 'done') { setTrayEdit(false); return; }
  const keys = trayShownIcons().map(trayIconKey);
  if (keys.length && window.macShell.setTrayAppVisibilityBulk) window.macShell.setTrayAppVisibilityBulk(keys, act === 'show' ? 'show' : 'hide');
}));

document.getElementById('mb-clock').addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  e.stopPropagation();
  setNotifOpen(!notifOpen);
});

// ───────────── 灵动岛：逻辑在 island.js（setExpanded / showIslandAlert / updateIslandLive …） ─────────────
let lastNowPlaying = { hasSession: false };
let currentLyrics = { title: '', lines: [], startedAt: 0 };

// ───────────── 通知：来源 -> 图标（圆角方块 + 单色符号） ─────────────
function alertLook(source) {
  const s = String(source || '').toLowerCase();
  const table = [
    [/软件更新|update/, 'gear', 'linear-gradient(180deg,#a5a9b2,#6e727c)'],
    [/番茄|专注|pomo/, 'timer', 'linear-gradient(180deg,#ffb340,#ff7a1a)'],
    [/inbox|待办|提醒/, 'checklist', 'linear-gradient(180deg,#5fb3ff,#1f7cf2)'],
    [/文件|shelf/, 'folder', 'linear-gradient(180deg,#5ac8fa,#1d9bf0)'],
    [/下载|download/, 'download', 'linear-gradient(180deg,#5ac8fa,#0a84ff)'],
    [/剪贴板|clipboard/, 'copy', 'linear-gradient(180deg,#8e8e93,#5b5b60)'],
    [/程序坞|dock/, 'dock', 'linear-gradient(180deg,#8e8e93,#5b5b60)'],
    [/桌面|desktop/, 'desktop', 'linear-gradient(180deg,#64d2ff,#2f8cff)'],
    [/托盘|tray/, 'tray', 'linear-gradient(180deg,#8e8e93,#5b5b60)'],
    [/镜子|camera|相机/, 'camera', 'linear-gradient(180deg,#5e5ce6,#3634a3)'],
    [/音量|volume/, 'speakerWave', 'linear-gradient(180deg,#ff5e7e,#e0245e)'],
    [/亮度|brightness/, 'sun', 'linear-gradient(180deg,#ffd60a,#ff9f0a)'],
    [/媒体|music|音乐/, 'music', 'linear-gradient(180deg,#ff5e7e,#e0245e)'],
    [/claude/, 'sparkle', 'linear-gradient(180deg,#e98a5f,#c8603a)'],
    [/codex|gpt|openai|^ai$/, 'terminal', 'linear-gradient(180deg,#3a3a3c,#1c1c1e)'],
    [/验证码/, 'envelope', 'linear-gradient(180deg,#5ee07a,#2fb14f)'],
    [/邮件|mail/, 'envelope', 'linear-gradient(180deg,#5fb3ff,#1f7cf2)'],
    [/日历|日程|calendar/, 'cal', 'linear-gradient(180deg,#ff6b6b,#e5383b)'],
    [/喝水|water/, 'drop', 'linear-gradient(180deg,#64d2ff,#30b0e0)'],
    [/网络|wi-?fi|network/, 'wifi', 'linear-gradient(180deg,#5fb3ff,#1f7cf2)'],
    [/天气|weather/, 'cloud', 'linear-gradient(180deg,#64b5ff,#2f7cf2)'],
    [/简报|休息|解乏|assist/, 'sparkle', 'linear-gradient(180deg,#8e8cf6,#5e5ce6)'],
    [/微信|wechat|weixin|qq|飞书|feishu|lark|钉钉|dingtalk|消息/, 'chat', 'linear-gradient(180deg,#5ee07a,#2fb14f)'],
    [/系统|system|电池|battery/, 'gauge', 'linear-gradient(180deg,#a5a9b2,#6e727c)'],
  ];
  for (const [re, ic, bg] of table) if (re.test(s)) return { ic, bg };
  return { ic: 'bell', bg: 'linear-gradient(180deg,#ff6b6b,#e5383b)' };
}
function alertIconHtml(source, cls = 'nb-icon', size = 20) {
  // MacGlass 自己的提醒（冲突提示、登录时打开…）：用 MacGlass 的图标
  if (/mac ?glass/i.test(String(source || ''))) return `<img class="${cls} img" src="./assets/app-icon.png" alt="" draggable="false" />`;
  const look = alertLook(source);
  return `<div class="${cls}" style="background:${look.bg}">${icon(look.ic, size, 1.9)}</div>`;
}
function relTime(t) {
  if (!t) return '';
  const diff = Date.now() - t;
  if (diff < 60 * 1000) return '现在';
  if (diff < 3600 * 1000) return `${Math.floor(diff / 60000)}分钟前`;
  if (diff < 6 * 3600 * 1000) return `${Math.floor(diff / 3600000)}小时前`;
  const d = new Date(t);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return hm;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `昨天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

// ───────────── 通知横幅（和 macOS 一样：右上角从右边弹进来，最新的在最上面，最多 3 条；悬停不消失；往右拖或触控板横扫扔掉） ─────────────

// 图标：应用图标（真图标或单色符号）；带头像的（聊天软件的发送人）头像做大图、应用图标做右下角小角标
function notifIconHtml(a, cls) {
  const appIcon = a.iconPath
    ? `<img class="${cls} img" src="${escapeHtml(window.macShell.fileUrl(a.iconPath))}" alt="" draggable="false" />`
    : alertIconHtml(a.source, cls);
  if (!a.avatarPath) return appIcon;
  const badge = a.iconPath ? `<img class="n-badge" src="${escapeHtml(window.macShell.fileUrl(a.iconPath))}" alt="" draggable="false" />` : '';
  return `<div class="${cls} ava${a.avatarRound ? ' round' : ''}"><img class="n-ava" src="${escapeHtml(window.macShell.fileUrl(a.avatarPath))}" alt="" draggable="false" />${badge}</div>`;
}
// 横幅 / 通知中心卡片共用的内容：p = 'nb' | 'nc'
function notifInnerHtml(a, p, withClose) {
  return `
    ${withClose ? `<button class="${p}-close" title="清除">${icon('close', 9, 3)}</button>` : ''}
    ${notifIconHtml(a, `${p}-icon`)}
    <div class="${p}-main">
      <div class="${p}-top"><span class="${p}-title"></span><span class="${p}-time"></span></div>
      <div class="${p}-body"></div>
    </div>
    ${a.imagePath ? `<img class="${p}-thumb" src="${escapeHtml(window.macShell.fileUrl(a.imagePath))}" alt="" draggable="false" />` : ''}`;
}
function fillNotif(el, a, p, timeText) {
  el.classList.toggle('has-thumb', Boolean(a.imagePath));
  el.querySelector(`.${p}-time`).textContent = timeText;
  el.title = a.source || ''; // 应用名（鼠标停一下看得到；展开的分组标题上也有）
  const title = el.querySelector(`.${p}-title`);
  const body = el.querySelector(`.${p}-body`);
  // 只有一行字的通知：那行当标题
  title.textContent = a.title || a.body || '新通知';
  const bodyText = a.title ? [a.body, a.attribution].filter(Boolean).join('\n') : (a.attribution || '');
  if (bodyText) body.textContent = bodyText;
  else body.remove();
  el.querySelectorAll('img').forEach((im) => im.addEventListener('error', () => { im.style.visibility = 'hidden'; }, { once: true }));
}

function dismissToast(toast) {
  if (!toast || toast._leaving) return;
  toast._leaving = true;
  clearTimeout(toast._timer);
  toast.classList.remove('dragging');
  toast.style.transform = '';
  toast.classList.add('leaving');
  toast.style.marginBottom = `-${toast.offsetHeight + 8}px`;
  setTimeout(() => {
    toast.remove();
    updatePointerPassThrough();
    syncNbVib();
  }, 360);
}

// a：{ source, title, body, attribution, iconPath, avatarPath, imagePath, time }
// o：{ key（同一条通知更新时原地换内容）, life（毫秒，0 = 不自动消失）, onClick, onClose }
function showBanner(a, o = {}) {
  const stack = document.getElementById('toast-stack');
  if (!stack || !a) return;
  const live = Array.from(stack.children).filter((t) => !t._leaving);
  const same = o.key ? live.find((t) => t._key === o.key) : null;
  if (same) {
    // 同一条通知更新了（下载进度、同一会话的新消息）：原地换内容，重新计时
    same._a = a;
    same._o = o;
    same.innerHTML = notifInnerHtml(a, 'nb', true);
    fillNotif(same, a, 'nb', '现在');
    wireBannerClose(same);
    same.classList.remove('bump');
    void same.offsetWidth;
    same.classList.add('bump');
    same._arm();
    return;
  }
  const toast = document.createElement('div');
  toast.className = 'nb';
  toast._key = o.key || '';
  toast._a = a;
  toast._o = o;
  toast.innerHTML = notifInnerHtml(a, 'nb', true);
  fillNotif(toast, a, 'nb', '现在');
  wireBannerClose(toast);
  let hovered = false;
  toast._arm = () => {
    clearTimeout(toast._timer);
    const life = toast._o.life == null ? 5000 : toast._o.life;
    if (life > 0 && !hovered) toast._timer = setTimeout(() => dismissToast(toast), life);
  };
  toast.addEventListener('mouseenter', () => { hovered = true; clearTimeout(toast._timer); });
  toast.addEventListener('mouseleave', () => { hovered = false; if (!nbDragging) toast._arm(); });
  wireBannerGestures(toast);
  // 新的在最上面，旧的往下挪（FLIP：先记位置，插进去后从旧位置滑到新位置）
  const before = new Map(live.map((t) => [t, t.getBoundingClientRect().top]));
  stack.prepend(toast);
  live.forEach((t) => {
    const dy = before.get(t) - t.getBoundingClientRect().top;
    if (!dy) return;
    t.style.transition = 'none';
    t.style.translate = `0 ${dy}px`;
    void t.offsetHeight;
    t.style.transition = '';
    t.style.translate = '';
  });
  live.slice(2).forEach((t) => dismissToast(t));
  syncNbVib();
  setTimeout(syncNbVib, 520); // 旧的往下挪完、收掉的那条走完以后再对一次
  toast._arm();
}
function wireBannerClose(toast) {
  const btn = toast.querySelector('.nb-close');
  if (!btn) return;
  btn.addEventListener('pointerdown', (e) => e.stopPropagation());
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (toast._o.onClose) toast._o.onClose();
    dismissToast(toast);
  });
}
// 点一下：打开应用；往右拖过 90px 或者甩一下：扔掉（还留在通知中心）；往左拖有阻尼
function wireBannerGestures(toast) {
  toast.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || toast._leaving) return;
    const x0 = e.clientX;
    let dx = 0;
    let v = 0;
    let lastX = x0;
    let lastT = performance.now();
    let moved = false;
    try { toast.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    nbDragging = true;
    clearTimeout(toast._timer);
    const move = (ev) => {
      dx = ev.clientX - x0;
      const now = performance.now();
      v = (ev.clientX - lastX) / Math.max(1, now - lastT);
      lastX = ev.clientX;
      lastT = now;
      if (!moved && Math.abs(dx) > 4) { moved = true; toast.classList.add('dragging'); }
      if (moved) toast.style.transform = `translateX(${dx > 0 ? dx : dx / 4}px)`;
    };
    const up = () => {
      toast.removeEventListener('pointermove', move);
      toast.removeEventListener('pointerup', up);
      toast.removeEventListener('pointercancel', up);
      nbDragging = false;
      if (!moved) {
        if (toast._o.onClick) toast._o.onClick();
        dismissToast(toast);
        return;
      }
      if (dx > 90 || v > 0.6) { dismissToast(toast); return; }
      toast.classList.remove('dragging');
      toast.style.transform = '';
      if (!toast.matches(':hover')) toast._arm();
    };
    toast.addEventListener('pointermove', move);
    toast.addEventListener('pointerup', up);
    toast.addEventListener('pointercancel', up);
  });
  // 触控板两指横扫
  let acc = 0;
  let wt = 0;
  toast.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || toast._leaving) return;
    e.preventDefault();
    acc += Math.abs(e.deltaX);
    toast.classList.add('dragging');
    toast.style.transform = `translateX(${Math.min(acc, 160)}px)`;
    clearTimeout(wt);
    if (acc > 70) { dismissToast(toast); return; }
    wt = setTimeout(() => {
      acc = 0;
      toast.classList.remove('dragging');
      toast.style.transform = '';
    }, 160);
  }, { passive: false });
}

// 提醒来源（/notify/<来源> 里的名字）显示成产品名
function prettyAlertSource(src) {
  const s = String(src || '').trim();
  if (!s) return '通知';
  const k = s.toLowerCase();
  if (/^claude(-code)?$/.test(k)) return 'Claude Code';
  if (k === 'codex') return 'Codex';
  if (k === 'cursor') return 'Cursor';
  if (k === 'inbox') return '提醒事项';
  return s;
}
// MacGlass 自己的提示（副屏的 AI 提醒、出错提示）
function pushTopRightToast(alert) {
  if (!alert || typeof alert.progress === 'number') return;
  showBanner({ ...alert, title: alert.title || '新提醒', source: prettyAlertSource(alert.source) }, {
    life: alert.action ? 9000 : 5000,
    onClick: alert.action === 'open-update' ? () => window.macShell.openSettings('update') : null,
  });
}
// Windows 应用来的通知：点横幅打开应用并从通知中心拿掉（macOS 一样）；× 也拿掉；自己消失或者被甩掉的留在通知中心
function pushWinBanner(n) {
  if (!n || !n.id) return;
  if (n.update) {
    const stack = document.getElementById('toast-stack');
    const t = stack && Array.from(stack.children).find((x) => !x._leaving && x._key === n.key);
    if (t) showBanner(n, { ...t._o, key: n.key });
    return;
  }
  if (notifOpen) return; // 通知中心开着：直接进列表，不弹横幅
  showBanner(n, {
    key: n.key,
    life: n.life == null ? 5000 : n.life,
    onClick: () => {
      window.macShell.activateWinNotification(n.id);
      dismissAlerts([n]);
    },
    onClose: () => dismissAlerts([n]),
  });
}

function renderNowPlaying(np) {
  lastNowPlaying = np || { hasSession: false };
  const has = Boolean(np && np.hasSession && np.title);
  document.getElementById('mb-nowplaying').hidden = !has;
  islandOnMedia(lastNowPlaying);
  renderMusicWidget();
  if (openMenuKey === 'nowplaying') {
    if (has) renderNowPlayingPanel(dropdown.firstElementChild || dropdown);
    else closeDropdown();
  }
}

function npArtHtml(np, cls = 'np-art') {
  if (np && np.thumbnailPath) return `<img class="${cls}" src="${escapeHtml(window.macShell.fileUrl(np.thumbnailPath))}" alt="" />`;
  return `<div class="${cls}">${icon('music', 22, 1.8)}</div>`;
}
function wireMediaButtons(root) {
  root.querySelectorAll('[data-np]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      window.macShell.sendMediaKey(b.getAttribute('data-np'));
    });
  });
}
function renderNowPlayingPanel(el) {
  const np = lastNowPlaying || {};
  el.className = 'np-panel';
  el.innerHTML = `
    <div class="np-top">${npArtHtml(np)}<div class="np-meta"><div class="np-title"></div><div class="np-artist"></div></div></div>
    <div class="np-ctrls">
      <button class="np-btn" data-np="prev" title="上一首">${icon('prev', 20)}</button>
      <button class="np-btn" data-np="playpause" title="播放/暂停">${icon(np.isPlaying ? 'pause' : 'play', 22)}</button>
      <button class="np-btn" data-np="next" title="下一首">${icon('next', 20)}</button>
    </div>`;
  el.querySelector('.np-title').textContent = np.title || '未在播放';
  el.querySelector('.np-artist').textContent = [np.artist, np.album].filter(Boolean).join(' — ');
  wireMediaButtons(el);
}
function renderMusicWidget() {
  const box = document.getElementById('wg-music');
  const np = lastNowPlaying || {};
  if (!np.hasSession || !np.title) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.innerHTML = `<div class="wg-music">${npArtHtml(np)}<div class="np-meta" style="flex:1">
      <div class="np-title"></div><div class="np-artist"></div>
      <div class="np-ctrls" style="margin-top:4px">
        <button class="np-btn" data-np="prev">${icon('prev', 17)}</button>
        <button class="np-btn" data-np="playpause">${icon(np.isPlaying ? 'pause' : 'play', 19)}</button>
        <button class="np-btn" data-np="next">${icon('next', 17)}</button>
      </div></div></div>`;
  box.querySelector('.np-title').textContent = np.title;
  box.querySelector('.np-artist').textContent = np.artist || '';
  wireMediaButtons(box);
}

// ───────────── 通知中心 ─────────────
const NC_CLEARED_KEY = 'mg.nc.clearedBefore';
const NC_DISMISSED_KEY = 'mg.nc.dismissed';
const ncExpandedGroups = new Set();
function alertTime(a) {
  return Number(a.time || a.ts || 0);
}
function alertKey(a) {
  return String(a.id || `${a.source}|${a.title}|${alertTime(a)}`);
}
function getDismissed() {
  try { return new Set(JSON.parse(localStorage.getItem(NC_DISMISSED_KEY) || '[]')); } catch { return new Set(); }
}
function saveDismissed(set) {
  try { localStorage.setItem(NC_DISMISSED_KEY, JSON.stringify(Array.from(set).slice(-200))); } catch { /* ignore */ }
}
// MacGlass 自己的提醒 + Windows 应用通知，按时间新的在前
function allAlerts() {
  return [...winNotifs, ...((state && state.recentAlerts) || [])].sort((x, y) => alertTime(y) - alertTime(x));
}
function visibleAlerts() {
  const clearedBefore = Number(localStorage.getItem(NC_CLEARED_KEY) || 0);
  const dismissed = getDismissed();
  return allAlerts().filter((a) => alertTime(a) > clearedBefore && !dismissed.has(alertKey(a)));
}
// 清除（通知中心的 ×、横幅的 ×、点开过的）：记在本机，下次启动也不再出现
function dismissAlerts(arr) {
  const set = getDismissed();
  arr.forEach((x) => set.add(alertKey(x)));
  saveDismissed(set);
  if (notifOpen) renderNotifCenter();
}
// 点通知中心里的一条：Windows 通知打开对应应用，然后拿掉这条
function openAlert(a) {
  if (!a || !a.wn) return false;
  window.macShell.activateWinNotification(a.id);
  setNotifOpen(false);
  dismissAlerts([a]);
  return true;
}
function ncCard(a, withClose = true) {
  const card = document.createElement('div');
  card.className = 'nc-card';
  card.innerHTML = notifInnerHtml(a, 'nc', withClose);
  fillNotif(card, a, 'nc', relTime(alertTime(a)));
  return card;
}
function renderNotifCenter() {
  const list = document.getElementById('notif-list');
  const head = document.getElementById('notif-head');
  const alerts = visibleAlerts().slice(0, 40);
  list.innerHTML = '';
  head.hidden = alerts.length === 0;
  if (alerts.length === 0) return;
  // 按来源分组，同一来源叠成一摞，点开展开（macOS 通知中心的样子）
  const groups = [];
  const bySource = new Map();
  alerts.forEach((a) => {
    const k = a.source || '通知';
    if (!bySource.has(k)) {
      bySource.set(k, []);
      groups.push(k);
    }
    bySource.get(k).push(a);
  });
  groups.slice(0, 8).forEach((src) => {
    const items = bySource.get(src);
    const dismissItems = (arr) => dismissAlerts(arr);
    if (items.length > 1 && ncExpandedGroups.has(src)) {
      const g = document.createElement('div');
      g.className = 'nc-group';
      g.innerHTML = `<div class="nc-group-head"><span class="nc-h"></span><span style="display:flex;gap:6px"><button class="nc-pill-btn" data-a="less">收起</button><button class="nc-pill-btn" data-a="clear" title="清除">${icon('close', 9, 3)}</button></span></div>`;
      g.querySelector('.nc-h').textContent = src;
      g.querySelector('[data-a="less"]').addEventListener('click', () => {
        ncExpandedGroups.delete(src);
        renderNotifCenter();
      });
      g.querySelector('[data-a="clear"]').addEventListener('click', () => dismissItems(items));
      items.slice(0, 6).forEach((a) => {
        const c = ncCard(a);
        c.querySelector('.nc-close').addEventListener('click', (e) => {
          e.stopPropagation();
          dismissItems([a]);
        });
        c.addEventListener('click', () => openAlert(a));
        g.appendChild(c);
      });
      list.appendChild(g);
      return;
    }
    const stack = document.createElement('div');
    stack.className = 'nc-stack' + (items.length > 1 ? ' stacked' : '');
    const c = ncCard(items[0]);
    c.querySelector('.nc-close').addEventListener('click', (e) => {
      e.stopPropagation();
      dismissItems(items);
    });
    if (items.length === 1) c.addEventListener('click', () => openAlert(items[0]));
    if (items.length > 1) {
      c.addEventListener('click', () => {
        ncExpandedGroups.add(src);
        renderNotifCenter();
      });
      const more = document.createElement('div');
      more.className = 'nc-time';
      more.style.marginTop = '3px';
      more.textContent = `还有 ${items.length - 1} 条通知`;
      c.querySelector('.nc-main').appendChild(more);
      stack.insertAdjacentHTML('beforeend', `<div class="nc-ghost g1"></div>${items.length > 2 ? '<div class="nc-ghost g2"></div>' : ''}`);
    }
    stack.appendChild(c);
    list.appendChild(stack);
  });
  syncNcVib();
}
// 通知中心里每张玻璃卡的模糊壁纸要对准它在屏幕上的位置；抽屉滑进来时按「滑到位」的位置算，背景不跟着漂
// 横幅的玻璃：模糊壁纸对准它停稳后的位置（按布局位置算，不受滑入动画的 transform 影响）
function syncNbVib() {
  const stack = document.getElementById('toast-stack');
  if (!stack) return;
  const sr = stack.getBoundingClientRect();
  stack.querySelectorAll('.nb').forEach((t) => {
    t.style.setProperty('--vx', `${Math.round(sr.left + t.offsetLeft)}px`);
    t.style.setProperty('--vy', `${Math.round(sr.top + t.offsetTop)}px`);
  });
}
{ const ts = document.getElementById('toast-stack'); if (ts) ts.addEventListener('transitionend', (e) => { if (e.target === ts) syncNbVib(); }); } // 音量指示器出来时横幅整体下移
function syncNcVib() {
  const drawer = document.getElementById('notif-drawer');
  if (!drawer || !drawer.classList.contains('visible')) return;
  const d = drawer.getBoundingClientRect();
  const dx = d.left - (window.innerWidth - drawer.offsetWidth);
  drawer.querySelectorAll('.nc-card, .nc-ghost, .nc-widget, .nc-pill-btn').forEach((el) => {
    const r = el.getBoundingClientRect();
    el.style.setProperty('--vx', `${Math.round(r.left - dx)}px`);
    el.style.setProperty('--vy', `${Math.round(r.top)}px`);
  });
}
document.getElementById('notif-drawer').addEventListener('scroll', () => syncNcVib(), { passive: true });
window.addEventListener('resize', () => syncNcVib());
document.getElementById('notif-clear').addEventListener('click', () => {
  const newest = allAlerts().reduce((m, a) => Math.max(m, alertTime(a)), 0);
  try { localStorage.setItem(NC_CLEARED_KEY, String(Math.max(newest, Date.now()))); } catch { /* ignore */ }
  renderNotifCenter();
});

function renderTodoWidget() {
  const todos = ((state && state.todos) || []).filter((t) => !t.done);
  document.getElementById('wg-todo-count').textContent = String(todos.length);
  const list = document.getElementById('wg-todo-list');
  list.innerHTML = '';
  if (todos.length === 0) {
    list.innerHTML = '<div class="wg-empty">全部完成</div>';
    return;
  }
  todos.slice(0, 5).forEach((t) => {
    const row = document.createElement('div');
    row.className = 'wg-todo';
    row.innerHTML = `<button class="wg-ring ${t.category === 'P0' ? 'p0' : ''}" title="标记为完成"></button><span></span>`;
    row.querySelector('span').textContent = t.text;
    row.querySelector('button').addEventListener('click', () => window.macShell.toggleTodo(t.id));
    list.appendChild(row);
  });
  if (todos.length > 5) {
    const more = document.createElement('div');
    more.className = 'wg-empty';
    more.textContent = `还有 ${todos.length - 5} 项`;
    list.appendChild(more);
  }
}

function renderState() {
  if (!state) return;
  // 设置 → 外观 →「灵动岛」关掉时整个藏起来
  document.body.classList.toggle('island-off', Boolean(state.settings && state.settings.islandEnabled === false));
  document.body.classList.toggle('glass-classic', Boolean(state.settings && state.settings.glassStyle === 'classic'));
  if (window.mgI18n && state.settings) window.mgI18n.apply(state.settings.language || 'zh-CN');
  islandOnState();
  // 灵动岛中枢（待办 / 日程 / 暂存架）跟着刷新
  if (window.Hub) Hub.onState();

  renderTodoWidget();
  if (notifOpen) renderNotifCenter();
  if (lastTrayFingerprint) {
    lastTrayFingerprint = '';
    renderTrayApps();
  }
}

// 灵动岛里原来的「当前窗口」列表已经去掉了；窗口列表变化不用再画东西
function renderWindows() {}


// ───────────── 菜单栏状态项：电池 / 内存 ─────────────
function batteryPct(info) {
  const v = info.batteryPercent ?? info.battery;
  return Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
}
function batteryGlyph(pct, charging) {
  const w = Math.max(1.5, (pct / 100) * 17);
  const low = pct <= 20 && !charging;
  return `<svg width="27" height="13" viewBox="0 0 27 13" aria-hidden="true">
    <rect x="0.75" y="0.75" width="22" height="11.5" rx="3.6" fill="none" stroke="currentColor" stroke-opacity="0.5" stroke-width="1.2"/>
    <path d="M24.4 4.4v4.2c.9-.3 1.5-1.1 1.5-2.1s-.6-1.8-1.5-2.1z" fill="currentColor" fill-opacity="0.5"/>
    <rect x="2.75" y="2.75" width="${w.toFixed(1)}" height="7.5" rx="1.8" fill="${low ? '#ff453a' : 'currentColor'}"/>
    ${charging ? '<path d="M12.8 1.6 8.6 7h3l-1 4.4L15 6h-3.1z" fill="currentColor" stroke="rgba(0,0,0,0.55)" stroke-width="0.8" stroke-linejoin="round"/>' : ''}
  </svg>`;
}
// 内存条（SF Symbols 的 memorychip 的样子）：上下两排针脚，芯片里按占用从左往右填
function memGlyph(pct) {
  const w = Math.max(1, (pct / 100) * 14);
  const color = pct >= 90 ? '#ff453a' : pct >= 80 ? '#ff9f0a' : 'currentColor';
  const pins = [4.5, 7.5, 10.5, 13.5].map((x) => `<rect x="${x}" y="0.6" width="1.3" height="2.1" rx="0.4"/><rect x="${x}" y="11.3" width="1.3" height="2.1" rx="0.4"/>`).join('');
  return `<svg class="mem-glyph" width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
    <g fill="currentColor" fill-opacity="0.55">${pins}</g>
    <rect x="1.1" y="3.1" width="17.8" height="7.8" rx="2" fill="none" stroke="currentColor" stroke-opacity="0.6" stroke-width="1.2"/>
    <rect x="3" y="5" width="${w.toFixed(1)}" height="4" rx="1" fill="${color}"/>
  </svg>`;
}
function memText(info) {
  const m = Math.round(info.memoryLoad ?? info.mem ?? 0);
  const tot = Number(info.memTotalMb) || 0;
  if (!tot) return `已使用 ${m}%`;
  const used = (tot - (Number(info.memAvailMb) || 0)) / 1024;
  return `已使用 ${used.toFixed(1)} GB / ${(tot / 1024).toFixed(0)} GB（${m}%）`;
}
let lastSysFp = '';
function renderSysItem(info) {
  const el = document.getElementById('mb-sys');
  let fp;
  if (info.hasBattery) {
    const pct = batteryPct(info);
    fp = `b${pct}${info.isCharging ? 'c' : ''}`;
    if (fp !== lastSysFp) el.innerHTML = `<span class="sys-pct">${pct}%</span>${batteryGlyph(pct, Boolean(info.isCharging || info.charging))}`;
    el.title = `电池 ${pct}%`;
  } else if (typeof info.memoryLoad === 'number' || typeof info.mem === 'number') {
    const m = Math.round(info.memoryLoad ?? info.mem);
    fp = `m${m}`;
    if (fp !== lastSysFp) el.innerHTML = `${memGlyph(m)}<span class="mem-pct">${m}%</span>`;
    el.title = `内存 ${memText(info)}`;
  } else {
    el.hidden = true;
    return;
  }
  lastSysFp = fp;
  el.hidden = false;
}

// ───────────── 音量 / 亮度指示器 ─────────────
let osdShownAt = 0;
let osdTimer = null;
let lastVolume = 50;
var lastMuted = false; // var：上面的 volumeLevel 可能在这行之前被调用
function showOsd(payload) {
  const osdHud = document.getElementById('mac-osd-hud');
  if (!osdHud || !payload) return;
  if (payload.kind !== 'brightness') {
    lastVolume = Math.max(0, Math.min(100, Math.round(Number(payload.value || 0))));
    lastMuted = Boolean(payload.muted);
    volumeKnown = !payload.muted;
    syncVolumeGlyphs();
  }
  // 主屏：音量 / 亮度显示在灵动岛里（Boring Notch 那样），副屏才用右上角的指示器
  if (islandHud(payload)) { osdShownAt = Date.now(); return; }
  const pct = Math.max(0, Math.min(100, Math.round(Number(payload.value || 0))));
  const muted = Boolean(payload.muted);
  const kind = payload.kind || 'volume';
  let ic;
  if (kind === 'brightness') {
    document.getElementById('osd-title').textContent = '显示器';
    document.getElementById('osd-value').textContent = `${pct}%`;
    ic = 'sun';
  } else {
    lastVolume = pct;
    volumeKnown = !muted;
    document.getElementById('osd-title').textContent = '声音';
    document.getElementById('osd-value').textContent = muted ? '静音' : `${pct}%`;
    ic = 'speakerLv' + volumeLevel(pct, muted);
  }
  document.getElementById('osd-icon').innerHTML = icon(ic, 15, 1.9);
  document.getElementById('osd-fill').style.width = `${muted ? 0 : pct}%`;
  osdShownAt = Date.now();
  osdHud.classList.add('visible');
  document.body.classList.add('osd-on');
  clearTimeout(osdTimer);
  osdTimer = setTimeout(() => {
    osdHud.classList.remove('visible');
    document.body.classList.remove('osd-on');
  }, 1500);
}
// 媒体键（音量加减/静音）只有提示没有数值时：查一次当前音量再显示
async function showOsdFromMediaKey() {
  try {
    const v = await window.macShell.getVolume();
    const vol = typeof v === 'number' ? v : (v && typeof v.volume === 'number' ? v.volume : lastVolume);
    showOsd({ kind: 'volume', value: vol, muted: Boolean(v && v.muted) });
  } catch { /* ignore */ }
}

// 托盘应用的菜单开着时按 Esc（全局临时注册的）：关掉
if (window.macShell.onMenuEscPressed) {
  window.macShell.onMenuEscPressed(() => {
    if (openMenuKey && subOwnerRow) { closeSubmenu(); menuEsc(true); return; }
    if (openMenuKey) closeDropdown('quick');
  });
}
// 主进程会按「前台窗口在不在这块屏上」发 bar-state；收到过以后就听它的（另一块屏上的最大化窗口不该让这条变成实色）
let barStateSeen = false;
if (window.macShell.onBarState) {
  window.macShell.onBarState((s) => {
    barStateSeen = true;
    document.body.classList.toggle('bar-inactive', !(s && s.active));
    setSolidBar(Boolean(s && s.solid));
  });
}
function applySolidBar(info) {
  if (barStateSeen) return;
  setSolidBar(Boolean(info && (info.fgMaximized || info.isMaximized || info.isFullscreen || info.barCoverMax || info.barCoverFs)));
}
function setSolidBar(solid) {
  document.body.classList.toggle('bar-solid', solid);
  if (solid !== barSolid) {
    barSolid = solid;
    applyBarInk();
  }
}
function applyTheme(t) {
  themeIsLight = t === 'light';
  document.body.classList.toggle('theme-light', themeIsLight);
  applyBarInk();
}

async function bootReveal() {
  const t0 = performance.now();
  try { await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 600))]); } catch { }
  // 托盘图标到了并解码完（最多等到 1.2 秒）
  while (performance.now() - t0 < 1200 && !document.querySelector('.mb-tray-icon')) await new Promise((r) => setTimeout(r, 40));
  const imgs = [...document.querySelectorAll('#menubar img')];
  await Promise.race([Promise.all(imgs.map((i) => (i.decode ? i.decode().catch(() => { }) : null))), new Promise((r) => setTimeout(r, Math.max(0, 1200 - (performance.now() - t0))))]);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  document.body.classList.add('boot-in');
  document.body.classList.remove('booting');
  setTimeout(() => document.body.classList.remove("boot-in"), 650);
}

async function init() {
  state = await window.macShell.getState();
  openWindows = await window.macShell.listWindows();
  renderState();
  renderWindows();

  window.macShell.onStateUpdate((st) => {
    state = st;
    renderState();
  });
  window.macShell.onWindowsUpdate((wins) => {
    openWindows = wins || [];
    renderWindows();
  });
  window.macShell.onSystemInfo((info) => {
    if (!info) return;
    // 前台换了：后台视频的那条声波要不要显示跟着变
    const fgChanged = !lastSysInfo || info.foregroundHwnd !== lastSysInfo.foregroundHwnd;
    lastSysInfo = info;
    if (fgChanged && lastNowPlaying && lastNowPlaying.kind === 'video' && typeof islRender === 'function') islRender();
    if (info.foregroundApp) {
      pendingFgApp = fgDisplayName(info);
      if (!trayInteracting()) applyFgApp();
    }
    renderSysItem(info);
    applySolidBar(info);
  });
  window.macShell.onIslandAlert((alert) => showIslandAlert(alert));
  // Windows 应用通知：列表进通知中心，新来的弹右上角横幅（只有主屏的菜单栏收到横幅）
  if (window.macShell.onWinNotifications) {
    const setWinNotifs = (list) => {
      winNotifs = Array.isArray(list) ? list : [];
      if (notifOpen) renderNotifCenter();
    };
    // 聊天软件的系统通知：灵动岛弹「谁：说了什么」并收进「消息」页，不再右上角弹横幅（同一条不出现两次）
    window.macShell.onWinNotifications((list) => { setWinNotifs(list); if (window.Hub && Hub.onWinNotifList) Hub.onWinNotifList(list); });
    window.macShell.onWinNotifBanner((n) => { if (window.Hub && Hub.onWinNotif && Hub.onWinNotif(n)) return; pushWinBanner(n); });
    window.macShell.getWinNotifications().then((list) => { setWinNotifs(list); if (window.Hub && Hub.onWinNotifList) Hub.onWinNotifList(list); }).catch(() => { });
  }
  window.macShell.onToggleIsland(() => setExpanded(!expanded));
  if (window.macShell.onOpenIslandTab) window.macShell.onOpenIslandTab((tab) => { setExpanded(true); if (window.Hub && tab) window.Hub.select(tab); });
  window.macShell.onToggleNotif(() => setNotifOpen(!notifOpen));
  window.macShell.onMediaUpdate((np) => renderNowPlaying(np));
  window.macShell.onLyricsUpdate((lyr) => { currentLyrics = lyr || { title: '', lines: [], startedAt: 0 }; });
  window.macShell.onTrayAppsUpdate((apps) => {
    trayApps = apps || [];
    if (!trayIcons) renderTrayApps();
  });
  if (window.macShell.onTrayIcons) {
    window.macShell.onTrayIcons((icons) => {
      trayIcons = Array.isArray(icons) ? icons : null;
      renderTrayApps();
      if (window.Hub && Hub.onTrayIcons) Hub.onTrayIcons(trayIcons);
    });
  }
  window.macShell.onThemeUpdate((t) => applyTheme(t));
  if (window.macShell.onWallpaperUpdate) window.macShell.onWallpaperUpdate((info) => onWallpaper(info));
  if (window.macShell.onBarLuma) window.macShell.onBarLuma((v) => { barLuma = typeof v === 'boolean' ? v : null; applyBarInk(); });
  // 内容画好了再滑进来（等字体、托盘图标解码、两帧），最多等 1.2 秒
  bootReveal();
  if (window.macShell.onShellExit) window.macShell.onShellExit(() => {
    document.body.classList.remove('boot-in', 'booting');
    document.body.classList.add('exiting');
  });
  window.macShell.onTopBarSlide((hidden) => {
    if (Boolean(hidden) !== isTopSlidUp) sampleSlide(hidden ? 'bar-up' : 'bar-down');
    isTopSlidUp = Boolean(hidden);
    if (isTopSlidUp && !anyOverlayOpen()) {
      document.body.classList.add('top-slid-up');
      setTopIgnore(true);
    } else if (!isTopSlidUp) {
      document.body.classList.remove('top-slid-up');
    }
  });


  window.macShell.onOsdHud((payload) => showOsd(payload));

  const initialTheme = await window.macShell.getResolvedTheme();
  applyTheme(initialTheme);
  try {
    if (window.macShell.getWallpaper) onWallpaper(await window.macShell.getWallpaper());
  } catch { /* 拿不到壁纸就按主题显示 */ }
  renderNowPlaying(await window.macShell.getNowPlaying());
  currentLyrics = (await window.macShell.getCurrentLyrics()) || currentLyrics;
  try {
    const real = window.macShell.getTrayIcons ? await window.macShell.getTrayIcons() : null;
    if (Array.isArray(real)) trayIcons = real;
  } catch { /* 托盘宿主还没起来 */ }
  if (!trayIcons) trayApps = (await window.macShell.listTrayApps()) || [];
  lastTrayFingerprint = '';
  renderTrayApps();
  try {
    const info = await window.macShell.getSystemInfo();
    if (info) {
      lastSysInfo = { ...lastSysInfo, ...info };
      if (info.foregroundApp) document.getElementById('mb-app').textContent = fgDisplayName(lastSysInfo);
      renderSysItem(info);
      applySolidBar(info);
    }
  } catch { /* ignore */ }
}

islandSetup();
init();


// 快捷键 ⇧⌘Q（Shift+Alt+Q）从主进程打开退出登录确认框
if (window.macShell.onOpenPowerDialog) window.macShell.onOpenPowerDialog((action) => openPowerDialog(action));


// 自检巡逻：菜单关了 Esc 还占着（别的程序按 Esc 没反应）、菜单画面留在屏幕上，当场纠正并记日志
(() => {
  const heal = (what) => { try { if (window.macShell.selfHeal) window.macShell.selfHeal(what); } catch { } };
  let escLeak = 0, ddStale = 0;
  setInterval(() => {
    if (menuEscOn && !openMenuKey && !traySess && !trayOpen) {
      if (++escLeak >= 2) { escLeak = 0; menuEsc(false); heal('esc-leak'); }
    } else escLeak = 0;
    if (!openMenuKey && dropdown.classList.contains('visible') && !dropdown.classList.contains('fade-out')) {
      if (++ddStale >= 2) { ddStale = 0; closeSubmenu(); dropdown.classList.remove('visible', 'panel'); updatePointerPassThrough(); heal('dropdown-stale'); }
    } else ddStale = 0;
  }, 1500);
})();


// 冲突与兼容：苹果菜单里显示「N 个冲突需要处理…」
let liveConflicts = [];
if (window.macShell.getConflicts) {
  const setC = (r) => { liveConflicts = Array.isArray(r) ? r.filter((c) => !c.ignored) : []; };
  window.macShell.getConflicts().then(setC).catch(() => { });
  window.macShell.onConflictsUpdate((r) => setC(r));
}

