// 启动台（macOS 样式）：7×5 网格分页；拖动/滚轮/触控板横扫/←→ 翻页；直接打字就搜索（支持拼音首字母）
// 搜索时 ↑↓←→ 移动选中、Enter 打开；左键打开，右键固定到程序坞；点空白处或 Esc 收起
//
// 应用清单来自 listInstalledApps（services/app-catalog.js 已经分好类）：
//   kind  app 自己装的 / system Windows 自带常用 / utility 管理工具（收进「Windows」文件夹）/ hidden 不显示
// 排列：外面只放自己装的应用（按名字排）；Windows 自带的和管理工具都收进最后的「Windows」文件夹。
// 背景：用户自己的壁纸，在 canvas 里模糊、压暗后铺满（不透明，看不到后面的窗口）。
const searchEl = document.getElementById('lp-search');
const searchWrap = document.getElementById('lp-search-wrap');
const trackEl = document.getElementById('lp-track');
const viewportEl = document.getElementById('lp-viewport');
const dotsEl = document.getElementById('lp-dots');
const toastEl = document.getElementById('lp-toast');
const catsEl = document.getElementById('lp-cats');
const bgCanvas = document.getElementById('lp-bg');
const folderEl = document.getElementById('lp-folder');
const folderBox = document.getElementById('lp-folder-box');
const folderTitleEl = document.getElementById('lp-folder-title');
const folderPanel = document.getElementById('lp-folder-panel');
const folderViewport = document.getElementById('lp-folder-viewport');
const folderTrack = document.getElementById('lp-folder-track');
const folderDots = document.getElementById('lp-folder-dots');

const COLS = 7;
const ROWS = 5;
const PAGE_SIZE = COLS * ROWS;
const FCOLS = 5; // 文件夹里每页 5 列，最多 3 行
const FROWS_MAX = 3;
const FOLDER_NAME = 'Windows';

// 分类名（和 services/app-catalog.js 的 CATEGORIES 一致；「其他」分类叫「其他应用」，免得和「其他」文件夹重名）
const CATEGORIES = [
  ['all', '全部'], ['social', '社交通讯'], ['office', '效率办公'], ['media', '影音娱乐'], ['game', '游戏'],
  ['creative', '设计创作'], ['dev', '开发工具'], ['net', '浏览器与网络'], ['tools', '实用工具'], ['system', '系统自带'], ['other', '其他应用'],
];
const KIND_ORDER = { app: 0, system: 1, utility: 2 };
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

let installedApps = []; // 不含 hidden
let mainApps = []; // app + system，已排序
let utilityApps = []; // 收进「Windows」文件夹的
// 自动整理的文件夹（app-catalog.js 的 group）：开发环境的零碎入口、硬件驱动工具
// 自动整理的文件夹（顺序 = 启动台里的顺序）。第一页只放自己装的应用，工具类、Windows 自带的都分类收好
const GROUP_FOLDERS = [['steam', 'Steam 游戏'], ['ai', 'AI'], ['dev', '开发工具'], ['hw', '硬件与驱动'], ['accessory', 'Windows 附件'], ['msapps', '微软应用'], ['systool', '系统工具'], ['access', '辅助功能'], ['other', '其他']];
const SYSTEM_GROUPS = new Set(['accessory', 'msapps', 'systool', 'access']);
let groupApps = {};
let filtered = []; // 当前网格里的条目：应用对象，或 { isFolder, name, apps }
let currentPage = 0;
let totalPages = 1;
let currentCategory = 'all';
let kbdIdx = -1; // 键盘选中的条目（在 filtered 里的序号），-1 表示没有
let toastTimer = null;
const iconCache = new Map();
let iconPackMap = {};

function resolveLpPackIcon(app) {
  if (!app || !iconPackMap) return '';
  const keys = [];
  // 快捷方式（.lnk）本身不是程序：它实际指向的程序（target）也要算——程序坞里「更换图标」是按程序名记的，
  // 像 Link Prompt 程序叫 Niannian.exe，只看快捷方式名对不上，启动台就一直是原来的图标
  for (const raw of [app.iconFrom, app.target, app.path]) {
    const m = String(raw || '').match(/([^\\/]+)\.exe$/i);
    if (!m || !m[1]) continue;
    const p = m[1].toLowerCase();
    if (!keys.includes(`exe:${p}`)) keys.push(`exe:${p}`, p);
  }
  const n = String(app.name || '').trim().toLowerCase().replace(/\s+/g, '');
  if (n) keys.push(`exe:${n}`, n);
  for (const k of keys) {
    if (iconPackMap[k]) return iconPackMap[k];
  }
  return '';
}

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 1600);
}

function byKindThenName(a, b) {
  const k = (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9);
  return k || collator.compare(a.name || '', b.name || '');
}

function setCatalog(list) {
  const items = (Array.isArray(list) ? list : []).filter((a) => a && a.name && a.kind !== 'hidden');
  // 老数据没有 kind：当作自己装的应用
  items.forEach((a) => {
    if (!KIND_ORDER.hasOwnProperty(a.kind)) a.kind = 'app';
    if (!a.category) a.category = a.kind === 'app' ? 'other' : 'system';
  });
  items.sort(byKindThenName);
  installedApps = items;
  // 外面只放自己装的应用；Windows 自带的（计算器、设置、Edge……）和管理工具一起收进一个文件夹
  // 默认排法：同类型的挨在一起顺着排（不收文件夹）——社交、办公、设计、开发、浏览器、影音、游戏、工具、其他；同类按名字。
  // 用户在编辑模式里自己排过就按用户的（见 allEntries）
  const CAT_ORDER = ['social', 'office', 'creative', 'dev', 'net', 'media', 'game', 'tools', 'other', 'system'];
  const catRank = (a) => { const i = CAT_ORDER.indexOf(a.category); return i < 0 ? CAT_ORDER.length : i; };
  mainApps = items.filter((a) => a.kind === 'app' && !a.group && !isLpHidden(a)).sort((a, b) => catRank(a) - catRank(b) || collator.compare(a.name || '', b.name || ''));
  utilityApps = items.filter((a) => a.kind !== 'app' && !a.group && !isLpHidden(a));
  groupApps = {};
  for (const [g] of GROUP_FOLDERS) groupApps[g] = items.filter((a) => a.group === g && !isLpHidden(a));
  renderCats();
}

// ---------- 背景：壁纸 → 模糊 + 压暗 ----------
let wallImg = null;
let wallLuma = 0.4;
function setWallpaper(w) {
  if (!w || !w.dataUrl) {
    wallImg = null;
    drawBackdrop();
    return;
  }
  if (typeof w.luma === 'number') wallLuma = w.luma;
  const img = new Image();
  img.onload = () => { wallImg = img; drawBackdrop(); };
  img.onerror = () => { wallImg = null; drawBackdrop(); };
  img.src = w.dataUrl;
}

// 小尺寸画布上模糊再拉伸铺满：又快又顺滑，和屏幕分辨率无关
function drawBackdrop() {
  document.body.classList.toggle('has-wall', Boolean(wallImg));
  if (!wallImg) return;
  const W = window.innerWidth || 1440;
  const H = window.innerHeight || 900;
  const cw = 480;
  const ch = Math.max(1, Math.round((cw * H) / W));
  const r = Math.round(cw * 0.032); // 约等于屏幕上 1440 宽时 46px 的模糊
  const pad = r * 3;

  // 1) 按「填充」方式（cover）铺到屏幕比例
  const base = document.createElement('canvas');
  base.width = cw;
  base.height = ch;
  const bg = base.getContext('2d');
  const s = Math.max(cw / wallImg.width, ch / wallImg.height);
  const dw = wallImg.width * s;
  const dh = wallImg.height * s;
  bg.drawImage(wallImg, (cw - dw) / 2, (ch - dh) / 2, dw, dh);

  // 2) 四周把边缘像素往外延伸，模糊时边上不会发黑
  const ext = document.createElement('canvas');
  ext.width = cw + pad * 2;
  ext.height = ch + pad * 2;
  const eg = ext.getContext('2d');
  eg.drawImage(base, pad, pad);
  eg.drawImage(base, 0, 0, 1, ch, 0, pad, pad, ch);
  eg.drawImage(base, cw - 1, 0, 1, ch, pad + cw, pad, pad, ch);
  eg.drawImage(ext, 0, pad, ext.width, 1, 0, 0, ext.width, pad);
  eg.drawImage(ext, 0, pad + ch - 1, ext.width, 1, 0, pad + ch, ext.width, pad);

  // 3) 模糊、略提饱和，再按壁纸亮度压暗（亮壁纸压得多一点，白字才看得清）
  bgCanvas.width = cw;
  bgCanvas.height = ch;
  const g = bgCanvas.getContext('2d');
  g.filter = `blur(${r}px) saturate(1.15)`;
  g.drawImage(ext, -pad, -pad);
  g.filter = 'none';
  const dim = Math.max(0.22, Math.min(0.5, 0.25 + (wallLuma - 0.3) * 0.6));
  g.fillStyle = `rgba(0, 0, 0, ${dim.toFixed(3)})`;
  g.fillRect(0, 0, cw, ch);
}

// ---------- 尺寸：按窗口大小算图标大小（全屏时和 macOS 一样大） ----------
function layout() {
  const W = window.innerWidth;
  const H = viewportEl.clientHeight || window.innerHeight * 0.75;
  const padX = Math.max(24, Math.round(W * 0.085));
  const padY = Math.max(6, Math.round(H * 0.02));
  const cellW = (W - padX * 2) / COLS;
  const cellH = (H - padY * 2) / ROWS;
  const icon = Math.round(Math.max(40, Math.min(cellW * 0.6, cellH * 0.64, 116)));
  const st = document.body.style;
  st.setProperty('--lp-icon', `${icon}px`);
  st.setProperty('--lp-label', `${Math.max(11, Math.min(14, Math.round(icon * 0.15)))}px`);
  st.setProperty('--lp-pad-x', `${padX}px`);
  st.setProperty('--lp-pad-y', `${padY}px`);
  st.setProperty('--lp-fcell', `${Math.round(icon * 1.62)}px`);
  st.setProperty('--lp-frow', `${Math.round(icon * 1.52)}px`);
}

// ---------- 图标 ----------
// 取到的图标文件路径记在本地（v2：商店应用快捷方式改了取法，旧记录作废），下次打开不用再找 bridge 取
// 记下的时间超过一天：先照常用记下的图，后台再找 bridge 取一次（软件更新换了图标，图标文件名会变），变了就换上
const packUrls = new Set(); // 图标包 / 自己设置的图标：本身就是完整的图标，不垫浅色底板
const ICON_STORE = 'lpIcon2:';
const ICON_STAMP = 'lpIconAt:';
const ICON_RECHECK_MS = 24 * 3600 * 1000;
function storedIcon(p) {
  try { return localStorage.getItem(ICON_STORE + p) || ''; } catch { return ''; }
}
function storedIconStale(p) {
  try { return Date.now() - Number(localStorage.getItem(ICON_STAMP + p) || 0) > ICON_RECHECK_MS; } catch { return false; }
}
function storeIcon(p, file) {
  try {
    if (file) { localStorage.setItem(ICON_STORE + p, file); localStorage.setItem(ICON_STAMP + p, String(Date.now())); }
    else { localStorage.removeItem(ICON_STORE + p); localStorage.removeItem(ICON_STAMP + p); }
  } catch { }
}
// 后台重新核对图标：一次最多 2 个，不和翻页、打开动画抢
const recheckQueue = [];
const iconRecheckPending = new Set();
let recheckRunning = 0;
function queueIconRecheck(app, box) {
  if (!app || !app.path || recheckQueue.some((q) => q.app.path === app.path)) return;
  recheckQueue.push({ app, box });
  pumpIconRecheck();
}
function pumpIconRecheck() {
  while (recheckRunning < 2 && recheckQueue.length) {
    const { app, box } = recheckQueue.shift();
    recheckRunning++;
    const old = storedIcon(app.path);
    window.macShell.extractIcon(app.iconFrom || app.path)
      .then((res) => {
        const file = res && res.iconPath;
        if (!file) return;
        storeIcon(app.path, file);
        if (file === old) return;
        const url = window.macShell.fileUrl(file);
        iconCache.set(app.path, url);
        if (box && box.isConnected && !resolveLpPackIcon(app)) setBitmap(box, url, null);
      })
      .catch(() => { })
      .finally(() => { recheckRunning--; setTimeout(pumpIconRecheck, 60); });
  }
}
function iconUrlFor(app, fresh = false) {
  const packUrl = resolveLpPackIcon(app);
  if (packUrl) packUrls.add(packUrl);
  if (packUrl) return Promise.resolve(packUrl);
  if (app.iconDataUrl) return Promise.resolve(app.iconDataUrl);
  if (app.iconPath) return Promise.resolve(window.macShell.fileUrl(app.iconPath));
  if (!app.path) return Promise.resolve('');
  if (!fresh && iconCache.has(app.path)) return Promise.resolve(iconCache.get(app.path));
  const saved = fresh ? '' : storedIcon(app.path);
  if (saved) {
    if (storedIconStale(app.path)) iconRecheckPending.add(app.path);
    const url = window.macShell.fileUrl(saved);
    iconCache.set(app.path, url);
    return Promise.resolve(url);
  }
  const p = window.macShell.extractIcon(app.iconFrom || app.path) // Steam 这类 steam:// 地址取不到图标：从游戏本身的程序取
    .then((res) => {
      const url = (res && res.iconPath ? window.macShell.fileUrl(res.iconPath) : '') || (res && res.iconDataUrl) || '';
      if (res && res.iconPath) storeIcon(app.path, res.iconPath);
      iconCache.set(app.path, url);
      return url;
    })
    .catch(() => { iconCache.set(app.path, ''); return ''; });
  iconCache.set(app.path, p);
  return p;
}

function setBitmap(box, url, app) {
  const img = new Image();
  img.onerror = () => {
    // 缓存的图标文件被清理了：重新取一次
    if (!app || !app.path || box.dataset.retried) return;
    box.dataset.retried = '1';
    storeIcon(app.path, '');
    iconCache.delete(app.path);
    iconUrlFor(app, true).then((u) => u && box.isConnected && setBitmap(box, u, null));
  };
  const attach = () => {
    if (!img.naturalWidth) return;
    box.classList.remove('letter', 'blank');
    box.textContent = '';
    // 图标包自带圆角磁贴（SVG/高清图）不加白底；Windows 的老 exe 小图标才垫浅色圆角方块
    // 自己设置的图标、图标包里的图标都是完整的图标，不管多大都不垫底板（以前小于 96 像素的 PNG 也被垫上白底）
    const isPack = packUrls.has(url) || (typeof url === 'string' && url.startsWith('data:image/svg+xml'));
    box.classList.toggle('plate', !isPack && img.naturalWidth < 96);
    box.appendChild(img);
  };
  img.src = url;
  // 先在后台解码好再挂上去：第一次打开启动台时不用在画面里同步解几十张图标（实测会顿 30 多毫秒）
  if (img.decode) img.decode().then(attach, () => { img.onload = attach; });
  else img.onload = attach;
}

function hydrateIcon(app, box) {
  if (!box || box.dataset.hydrated) return;
  box.dataset.hydrated = '1';
  iconUrlFor(app).then((url) => {
    if (url && box.isConnected) setBitmap(box, url, app);
    if (app && iconRecheckPending.delete(app.path)) setTimeout(() => queueIconRecheck(app, box), 1200);
  });
}

// 只给当前页和左右相邻页取图标（每个图标都要找 bridge 取一次，别一次全取）
let nearTimer = null;
function hydrateCards(root, list) {
  root.querySelectorAll('.lp-app').forEach((card) => {
    const entry = list[Number(card.dataset.idx)];
    if (!entry) return;
    if (entry.isFolder) {
      card.querySelectorAll('.lp-mini').forEach((m, i) => entry.apps[i] && hydrateIcon(entry.apps[i], m));
    } else {
      hydrateIcon(entry, card.querySelector('.lp-icon'));
    }
  });
}
function hydratePage(p) {
  const el = trackEl.children[p];
  if (el) hydrateCards(el, filtered);
}
function hydrateNear(page) {
  hydratePage(page);
  clearTimeout(nearTimer);
  nearTimer = setTimeout(() => {
    hydratePage(page + 1);
    hydratePage(page - 1);
    // 再往后每隔一会儿取一页，翻到哪页图标都已经在了（macOS 的启动台翻页不会先出字母再换图标）
    let k = 2;
    const more = () => {
      const n = trackEl.children.length;
      if (page + k >= n && page - k < 0) return;
      hydratePage(page + k);
      hydratePage(page - k);
      k++;
      nearTimer = setTimeout(more, 350);
    };
    nearTimer = setTimeout(more, 350);
  }, 600);
}

// ---------- 网格条目 ----------
function makeFolderEntry() {
  return { isFolder: true, name: FOLDER_NAME, apps: utilityApps };
}
function groupFolderEntries() {
  return GROUP_FOLDERS.filter(([g]) => groupApps[g] && groupApps[g].length).map(([g, name]) => ({ isFolder: true, name, group: g, apps: groupApps[g] }));
}

// ---------- 用户的排列（编辑模式里拖出来的顺序和文件夹），存在本机 ----------
const LAYOUT_KEY = 'mgLaunchpadLayout:v1';
function appKey(a) { return String((a && (a.path || a.target || a.name)) || '').toLowerCase(); }
// 右键「从启动台隐藏」的应用：网格里不放，搜索还能搜到（右键「在启动台中显示」放回来）
const HIDDEN_KEY = 'mgLaunchpadHidden:v1';
let lpHidden = new Set();
try { lpHidden = new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]')); } catch { }
function isLpHidden(a) { return lpHidden.has(appKey(a)); }
function setLpHidden(a, on) {
  const k = appKey(a);
  if (on) lpHidden.add(k); else lpHidden.delete(k);
  try { localStorage.setItem(HIDDEN_KEY, JSON.stringify([...lpHidden])); } catch { }
  setCatalog(installedApps);
  renderGrid();
}
function loadLayout() {
  try { const j = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null'); return j && Array.isArray(j.items) ? j : null; } catch { return null; }
}
let savedLayout = loadLayout();
function saveLayout(entries) {
  savedLayout = {
    items: entries.map((e) => (e.isFolder ? { f: e.id, name: e.name, group: e.group || '', apps: e.apps.map(appKey) } : { a: appKey(e) })),
  };
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(savedLayout)); } catch { }
}
// 自动整理时的条目（没排过时就是这样）：自己装的应用 → 各分类文件夹 → Windows 文件夹
function defaultEntries() {
  const out = mainApps.slice();
  for (const f of groupFolderEntries()) out.push({ ...f, id: 'g:' + f.group, apps: f.apps.slice() });
  if (utilityApps.length) out.push({ isFolder: true, id: 'g:windows', group: 'windows', name: FOLDER_NAME, apps: utilityApps.slice() });
  return out;
}
function allEntries() {
  if (!savedLayout) return defaultEntries();
  const byKey = new Map(installedApps.map((a) => [appKey(a), a]));
  const used = new Set();
  const take = (k) => { const a = byKey.get(k); if (!a || used.has(k) || isLpHidden(a)) return null; used.add(k); return a; };
  const out = [];
  for (const it of savedLayout.items) {
    if (it.a) { const a = take(it.a); if (a) out.push(a); continue; }
    if (it.f) {
      const apps = (it.apps || []).map(take).filter(Boolean);
      out.push({ isFolder: true, id: it.f, name: it.name || '文件夹', group: it.group || '', apps });
    }
  }
  // 新装的应用：有分类的放进对应的自动文件夹（没有就建一个放最后），Windows 自带的进 Windows 文件夹，自己装的排到最后
  const folderOf = (group, name) => {
    let f = out.find((e) => e.isFolder && e.group === group);
    if (!f) { f = { isFolder: true, id: 'g:' + group, group, name, apps: [] }; out.push(f); }
    return f;
  };
  for (const a of installedApps) {
    const k = appKey(a);
    if (used.has(k) || isLpHidden(a)) continue;
    used.add(k);
    if (a.group) folderOf(a.group, (GROUP_FOLDERS.find(([g]) => g === a.group) || [0, '其他'])[1]).apps.push(a);
    else if (a.kind !== 'app') folderOf('windows', FOLDER_NAME).apps.push(a);
    else out.push(a);
  }
  return out.filter((e) => !e.isFolder || e.apps.length > 0);
}

function getFilteredEntries() {
  const q = searchEl.value.trim();
  if (q) {
    // 搜索：自己装的、系统自带、「其他」文件夹里的都搜；融合 PinyinLite + mgPinyin（支持 wx/dy/wg 等拼音首字母与简称秒搜）
    const scoreOf = (a) => {
      const name = String(a.name || '');
      const base = window.mgPinyin ? window.mgPinyin.score(name, q) : 0;
      const lite = window.PinyinLite && window.PinyinLite.matchesQuery(name, q) ? 40 : 0;
      const proc = String(a.path || '').split(/[\\/]/).pop() || '';
      const procScore = window.mgPinyin ? Math.round(window.mgPinyin.score(proc.replace(/\.(exe|lnk)$/i, ''), q) * 0.7) : 0;
      return Math.max(base, lite, procScore);
    };
    const scored = [];
    for (const a of installedApps) {
      const s = scoreOf(a);
      if (s > 0) scored.push({ a, s });
    }
    scored.sort((x, y) => y.s - x.s || byKindThenName(x.a, y.a));
    return scored.map((x) => x.a);
  }
  if (currentCategory === 'all') {
    // 外面：自己装的应用；后面跟着自动整理的文件夹（开发工具、硬件与驱动、Windows）。
    // 用户在编辑模式里排过、建过文件夹的，按用户的来（新装的应用自动放进对应文件夹或排到最后）
    return allEntries();
  }
  // 按分类看时不收文件夹，开发工具分类里能直接看到 Python、Git…
  const list = installedApps.filter((a) => a.kind === 'app' && a.category === currentCategory && !isLpHidden(a));
  if (currentCategory === 'system') {
    list.push(...groupFolderEntries().filter((f) => SYSTEM_GROUPS.has(f.group)));
    if (utilityApps.length) list.push(makeFolderEntry());
  }
  return list;
}

function launchApp(app) {
  window.macShell.launchTarget(app.path || app.target);
  closeLaunchpad();
}

function pinToDock(app) {
  const cached = iconCache.get(app.path);
  let iconDataUrl = typeof cached === 'string' ? cached : '';
  if (app.iconDataUrl) iconDataUrl = app.iconDataUrl;
  window.macShell.pinApp({
    name: app.name,
    target: app.path || app.target,
    processMatch: app.name.toLowerCase(),
    iconDataUrl,
  });
  showToast(`已将「${app.name}」添加到程序坞`);
}

function buildAppCard(app, idx, onClick) {
  const card = document.createElement('div');
  card.className = 'lp-app';
  card.dataset.idx = String(idx);
  const icon = document.createElement('div');
  icon.className = 'lp-icon letter';
  const letter = document.createElement('span');
  letter.className = 'lp-letter';
  letter.textContent = (app.name || '?').trim().slice(0, 1).toUpperCase();
  icon.appendChild(letter);
  const name = document.createElement('div');
  name.className = 'lp-name';
  name.textContent = app.name;
  card.appendChild(icon);
  card.appendChild(name);
  card._entry = app;
  card.addEventListener('click', (e) => {
    e.stopPropagation();
    if (drag.moved || edit.suppressClick) return;
    if (edit.on) return; // 编辑模式（图标在抖）：点应用不打开，和 macOS 一样
    onClick(app);
  });
  card.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });
  return card;
}

function buildFolderCard(entry, idx) {
  const card = document.createElement('div');
  card.className = 'lp-app lp-folder-card';
  card.dataset.idx = String(idx);
  const icon = document.createElement('div');
  icon.className = 'lp-icon';
  const tile = document.createElement('div');
  tile.className = 'lp-foldertile';
  for (let i = 0; i < 9; i++) {
    const m = document.createElement('div');
    m.className = 'lp-mini' + (entry.apps[i] ? ' blank' : '');
    tile.appendChild(m);
  }
  icon.appendChild(tile);
  const name = document.createElement('div');
  name.className = 'lp-name';
  name.textContent = entry.name;
  card.appendChild(icon);
  card.appendChild(name);
  card._entry = entry;
  card.addEventListener('click', (e) => {
    e.stopPropagation();
    if (drag.moved || edit.suppressClick) return;
    openFolder(entry, tile);
  });
  card.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });
  return card;
}

function renderGrid() {
  filtered = getFilteredEntries();
  totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  if (currentPage >= totalPages) currentPage = totalPages - 1;
  if (currentPage < 0) currentPage = 0;
  if (kbdIdx >= filtered.length) kbdIdx = filtered.length - 1;

  trackEl.innerHTML = '';
  cardOf = new Map();
  for (let p = 0; p < totalPages; p++) {
    const page = document.createElement('div');
    page.className = 'lp-page';
    const slice = filtered.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE);
    if (!slice.length) {
      const empty = document.createElement('div');
      empty.className = 'lp-empty';
      empty.textContent = installedApps.length ? '无结果' : '正在读取应用…';
      page.appendChild(empty);
    }
    slice.forEach((entry, i) => {
      const idx = p * PAGE_SIZE + i;
      const card = entry.isFolder ? buildFolderCard(entry, idx) : buildAppCard(entry, idx, launchApp);
      cardOf.set(entry, card);
      if (itemDrag && itemDrag.entry === entry && !itemDrag.inFolder) card.classList.add('lp-src');
      if (idx === kbdIdx) card.classList.add('kbd');
      page.appendChild(card);
    });
    trackEl.appendChild(page);
  }

  renderDots(dotsEl, totalPages, currentPage, (i) => goToPage(i));
  setTrack(0, false);
  hydrateNear(currentPage);
}

function renderDots(el, count, active, onPick) {
  el.innerHTML = '';
  el.style.visibility = count > 1 ? 'visible' : 'hidden';
  for (let i = 0; i < count; i++) {
    const d = document.createElement('div');
    d.className = 'lp-dot' + (i === active ? ' active' : '');
    d.addEventListener('click', (e) => {
      e.stopPropagation();
      onPick(i);
    });
    el.appendChild(d);
  }
}

function setTrack(offsetPx, animate) {
  trackEl.classList.toggle('animating', Boolean(animate));
  const w = viewportEl.clientWidth || window.innerWidth;
  trackEl.style.transform = `translate3d(${-currentPage * w + offsetPx}px, 0, 0)`;
}

function goToPage(next, animate = true) {
  const clamped = Math.max(0, Math.min(totalPages - 1, next));
  if (clamped === currentPage) {
    setTrack(0, animate);
    return;
  }
  currentPage = clamped;
  setTrack(0, animate);
  dotsEl.querySelectorAll('.lp-dot').forEach((d, i) => d.classList.toggle('active', i === currentPage));
  hydrateNear(currentPage);
}

function syncKbd() {
  trackEl.querySelectorAll('.lp-app').forEach((c) => c.classList.toggle('kbd', Number(c.dataset.idx) === kbdIdx));
  if (kbdIdx >= 0) {
    const p = Math.floor(kbdIdx / PAGE_SIZE);
    if (p !== currentPage) goToPage(p);
  }
}

// 在分页网格里移动选中：返回新序号
function stepGrid(idx, total, cols, rows, dx, dy) {
  const size = cols * rows;
  const page = Math.floor(idx / size);
  const inPage = idx % size;
  const col = (inPage % cols) + dx;
  const row = Math.floor(inPage / cols) + dy;
  let next;
  if (col < 0) next = page > 0 ? (page - 1) * size + row * cols + (cols - 1) : idx;
  else if (col >= cols) next = (page + 1) * size + row * cols;
  else if (row < 0 || row >= rows) next = idx;
  else next = page * size + row * cols + col;
  if (next >= total) next = dx > 0 && Math.floor(next / size) > page ? total - 1 : idx;
  return Math.max(0, Math.min(total - 1, next));
}

function moveKbd(dx, dy) {
  if (!filtered.length) return;
  kbdIdx = kbdIdx < 0 ? currentPage * PAGE_SIZE : stepGrid(kbdIdx, filtered.length, COLS, ROWS, dx, dy);
  syncKbd();
}

function activateEntry(entry) {
  if (!entry) return;
  if (entry.isFolder) {
    const card = trackEl.querySelector(`.lp-app[data-idx="${filtered.indexOf(entry)}"] .lp-foldertile`);
    openFolder(entry, card);
  } else {
    launchApp(entry);
  }
}

// ---------- 分类（只显示有应用的分类） ----------
function renderCats() {
  const has = new Set(installedApps.filter((a) => a.kind === 'app').map((a) => a.category));
  if (utilityApps.length || installedApps.some((a) => SYSTEM_GROUPS.has(a.group))) has.add('system');
  const cats = CATEGORIES.filter(([id]) => id === 'all' || has.has(id));
  if (!cats.some(([id]) => id === currentCategory)) currentCategory = 'all';
  catsEl.innerHTML = '';
  catsEl.style.display = cats.length > 2 ? '' : 'none';
  cats.forEach(([id, label]) => {
    const chip = document.createElement('div');
    chip.className = 'lp-cat' + (id === currentCategory ? ' active' : '');
    chip.dataset.cat = id;
    chip.textContent = label;
    chip.addEventListener('click', (e) => {
      e.stopPropagation();
      currentCategory = id;
      if (id !== 'all') exitEdit();
      catsEl.querySelectorAll('.lp-cat').forEach((c) => c.classList.toggle('active', c === chip));
      // 搜索框有字时选分类：清掉搜索，直接看这个分类
      if (searchEl.value) {
        searchEl.value = '';
        searchWrap.classList.remove('has-text');
      }
      currentPage = 0;
      kbdIdx = -1;
      renderGrid();
    });
    catsEl.appendChild(chip);
  });
}

// ---------- 文件夹（macOS 启动台的「其他」） ----------
const folder = { entry: null, page: 0, pages: 1, kbd: -1, closeTimer: null };

function folderOpen() {
  return Boolean(folder.entry);
}

function renderFolder() {
  const apps = folder.entry.apps;
  const rows = Math.max(2, Math.min(FROWS_MAX, Math.ceil(apps.length / FCOLS)));
  const size = FCOLS * rows;
  folder.size = size;
  folder.rows = rows;
  folder.pages = Math.max(1, Math.ceil(apps.length / size));
  folderEl.style.setProperty('--lp-fcols', String(FCOLS));
  folderEl.style.setProperty('--lp-frows', String(rows));
  folderTitleEl.textContent = folder.entry.name;
  folderTitleEl.contentEditable = edit.on && currentCategory === 'all' && !searchEl.value.trim() ? 'true' : 'false';
  folderTrack.innerHTML = '';
  fcardOf = new Map();
  for (let p = 0; p < folder.pages; p++) {
    const page = document.createElement('div');
    page.className = 'lp-fpage';
    apps.slice(p * size, (p + 1) * size).forEach((app, i) => {
      const card = buildAppCard(app, p * size + i, launchApp);
      fcardOf.set(app, card);
      if (itemDrag && itemDrag.entry === app && itemDrag.inFolder) card.classList.add('lp-src');
      page.appendChild(card);
    });
    folderTrack.appendChild(page);
  }
  hydrateCards(folderTrack, apps);
  renderDots(folderDots, folder.pages, folder.page, (i) => goFolderPage(i));
  setFolderTrack(false);
}

function setFolderTrack(animate) {
  folderTrack.classList.toggle('animating', Boolean(animate));
  const w = folderViewport.clientWidth;
  folderTrack.style.transform = `translate3d(${-folder.page * w}px, 0, 0)`;
}

function goFolderPage(next) {
  const p = Math.max(0, Math.min(folder.pages - 1, next));
  if (p === folder.page) return;
  folder.page = p;
  setFolderTrack(true);
  folderDots.querySelectorAll('.lp-dot').forEach((d, i) => d.classList.toggle('active', i === p));
}

function syncFolderKbd() {
  folderTrack.querySelectorAll('.lp-app').forEach((c) => c.classList.toggle('kbd', Number(c.dataset.idx) === folder.kbd));
  if (folder.kbd >= 0) goFolderPage(Math.floor(folder.kbd / folder.size));
}

function openFolder(entry, fromTile) {
  if (!entry || !entry.apps.length) return;
  clearTimeout(folder.closeTimer);
  folder.entry = entry;
  folder.page = 0;
  folder.kbd = -1;
  folderEl.classList.remove('open', 'closing');
  folderEl.classList.add('shown');
  renderFolder();
  // 从文件夹图标的位置放大出来
  if (fromTile) {
    const t = fromTile.getBoundingClientRect();
    const ox = t.left + t.width / 2 - folderBox.offsetLeft;
    const oy = t.top + t.height / 2 - folderBox.offsetTop;
    folderBox.style.transformOrigin = `${ox}px ${oy}px`;
  } else {
    folderBox.style.transformOrigin = '50% 50%';
  }
  void folderEl.offsetWidth;
  document.body.classList.add('folder-open');
  folderEl.classList.add('open');
}

function closeFolder(immediate = false) {
  if (!folderOpen()) return;
  lpTrace('closeFolder drag=' + Boolean(itemDrag));
  folder.entry = null;
  document.body.classList.remove('folder-open');
  clearTimeout(folder.closeTimer);
  if (immediate) {
    folderEl.classList.remove('open', 'closing', 'shown');
    return;
  }
  folderEl.classList.add('closing');
  folderEl.classList.remove('open');
  folder.closeTimer = setTimeout(() => folderEl.classList.remove('shown', 'closing'), 240);
}

// 点文件夹外面：只收起文件夹
folderEl.addEventListener('click', (e) => {
  e.stopPropagation();
  if (e.target.closest('#lp-folder-panel')) return;
  closeFolder();
});
folderEl.addEventListener('mousedown', (e) => e.stopPropagation());


// ---------- 编辑模式（和 macOS 启动台一样：长按图标 → 图标抖动，可以拖动排列、叠成文件夹、拖进拖出文件夹） ----------
const edit = { on: false, suppressClick: false, pressTimer: null, pressCard: null, pressX: 0, pressY: 0 };
let cardOf = new Map(); // 网格条目 → 卡片
let fcardOf = new Map(); // 打开的文件夹里：应用 → 卡片
let itemDrag = null; // 正在拖的图标
window.__lpTrace = [];
function lpTrace(m) { window.__lpTrace.push(Math.round(performance.now()) + ' ' + m); if (window.__lpTrace.length > 60) window.__lpTrace.shift(); }
const LONG_PRESS_MS = 550;

function editAllowed() { return currentCategory === 'all' && !searchEl.value.trim(); }
function enterEdit() {
  if (edit.on || !editAllowed()) return;
  edit.on = true;
  document.body.classList.add('lp-editing');
  if (folderOpen()) folderTitleEl.contentEditable = 'true';
}
function exitEdit() {
  if (!edit.on) return;
  edit.on = false;
  document.body.classList.remove('lp-editing');
  folderTitleEl.contentEditable = 'false';
  folderTitleEl.blur();
}
function suppressNextClick() {
  edit.suppressClick = true;
  setTimeout(() => { edit.suppressClick = false; }, 0);
}

// 列表重新分到各页（沿用原来的卡片节点，图标不会重新加载闪一下），能看见的卡片从旧位置平滑挪到新位置
function relayout(list, map, track, perPage, pageClass, animate) {
  const before = new Map();
  if (animate) for (const e of list) { const c = map.get(e); if (c) before.set(c, c.getBoundingClientRect()); }
  const pages = Math.max(1, Math.ceil(list.length / perPage));
  while (track.children.length < pages) { const pg = document.createElement('div'); pg.className = pageClass; track.appendChild(pg); }
  list.forEach((e, i) => {
    const c = map.get(e);
    if (!c) return;
    c.dataset.idx = String(i);
    const pg = track.children[Math.floor(i / perPage)];
    if (c.parentElement !== pg || pg.children[i % perPage] !== c) pg.insertBefore(c, pg.children[i % perPage] || null);
  });
  while (track.children.length > pages) track.lastElementChild.remove();
  if (!animate) return pages;
  const vw = window.innerWidth;
  const moves = [];
  for (const [c, b] of before) {
    const a = c.getBoundingClientRect();
    const dx = b.left - a.left, dy = b.top - a.top;
    if ((dx || dy) && a.right > 0 && a.left < vw && b.right > 0 && b.left < vw) moves.push([c, dx, dy]);
  }
  for (const [c, dx, dy] of moves) { c.style.transition = 'none'; c.style.transform = `translate(${dx}px,${dy}px)`; }
  if (moves.length) void track.offsetWidth;
  for (const [c] of moves) { c.style.transition = 'transform 0.26s cubic-bezier(0.2, 0.8, 0.2, 1)'; c.style.transform = ''; }
  return pages;
}
function relayoutGrid(animate = true) {
  totalPages = relayout(filtered, cardOf, trackEl, PAGE_SIZE, 'lp-page', animate);
  if (currentPage >= totalPages) currentPage = totalPages - 1;
  renderDots(dotsEl, totalPages, currentPage, (i) => goToPage(i));
}
function relayoutFolder(animate = true) {
  const pages = relayout(folder.entry.apps, fcardOf, folderTrack, folder.size, 'lp-fpage', animate);
  folder.pages = pages;
  renderDots(folderDots, folder.pages, folder.page, (i) => goFolderPage(i));
}

// 鼠标下面是第几格（网格或打开的文件夹），以及是不是正压在那个图标中间（压住一会儿就叠成文件夹 / 放进文件夹）
function cellAt(x, y, inFolder) {
  const track = inFolder ? folderTrack : trackEl;
  const page = track.children[inFolder ? folder.page : currentPage];
  if (!page) return null;
  const r = page.getBoundingClientRect();
  const cs = getComputedStyle(page);
  const pl = parseFloat(cs.paddingLeft) || 0, pr = parseFloat(cs.paddingRight) || 0, pt = parseFloat(cs.paddingTop) || 0, pb = parseFloat(cs.paddingBottom) || 0;
  const cols = inFolder ? FCOLS : COLS, rows = inFolder ? folder.rows : ROWS, per = inFolder ? folder.size : PAGE_SIZE;
  const cw = (r.width - pl - pr) / cols, ch = (r.height - pt - pb) / rows;
  const col = Math.max(0, Math.min(cols - 1, Math.floor((x - r.left - pl) / cw)));
  const row = Math.max(0, Math.min(rows - 1, Math.floor((y - r.top - pt) / ch)));
  const list = inFolder ? folder.entry.apps : filtered;
  const idx = Math.min(list.length - 1, (inFolder ? folder.page : currentPage) * per + row * cols + col);
  const target = list[idx];
  let over = false, onIcon = false;
  const card = target ? (inFolder ? fcardOf : cardOf).get(target) : null;
  if (card) {
    const ir = card.querySelector('.lp-icon').getBoundingClientRect();
    const m = ir.width * 0.22;
    onIcon = x > ir.left && x < ir.right && y > ir.top && y < ir.bottom;
    over = x > ir.left + m && x < ir.right - m && y > ir.top + m && y < ir.bottom - m;
  }
  return { idx, target, card, over, onIcon };
}

function startItemDrag(card, x, y) {
  const entry = card._entry;
  lpTrace('start ' + (entry && entry.name) + ' inFolder=' + Boolean(card.closest('#lp-folder-track')));
  const inFolder = Boolean(card.closest('#lp-folder-track'));
  const icon = card.querySelector('.lp-icon');
  const ir = icon.getBoundingClientRect();
  const ghost = document.createElement('div');
  ghost.className = 'lp-drag-ghost';
  ghost.appendChild(icon.cloneNode(true));
  document.body.appendChild(ghost);
  itemDrag = { entry, inFolder, ghost, offX: x - ir.left, offY: y - ir.top, lastIdx: -1, dwell: null, mergeT: null, merge: null, edgeT: null, edgeDir: 0, outT: null };
  card.classList.add('lp-src');
  moveGhost(x, y);
}
function moveGhost(x, y) {
  itemDrag.ghost.style.transform = `translate3d(${x - itemDrag.offX}px, ${y - itemDrag.offY}px, 0)`;
}
function clearMerge() {
  const d = itemDrag;
  clearTimeout(d.mergeT); d.mergeT = null;
  if (d.merge) { const c = (d.inFolder ? fcardOf : cardOf).get(d.merge); if (c) c.classList.remove('lp-merge'); d.merge = null; }
}
function onItemDragMove(x, y) {
  const d = itemDrag;
  moveGhost(x, y);
  // 文件夹里拖到面板外面：文件夹收起，图标回到外面的网格接着拖
  if (d.inFolder) {
    const pr = folderPanel.getBoundingClientRect();
    const out = x < pr.left - 24 || x > pr.right + 24 || y < pr.top - 24 || y > pr.bottom + 24;
    if (out && !d.outT) d.outT = setTimeout(() => dragOutOfFolder(), 260);
    if (!out && d.outT) { clearTimeout(d.outT); d.outT = null; }
    if (out) return;
  }
  // 贴着左右边停一会儿：翻页
  const vr = (d.inFolder ? folderViewport : viewportEl).getBoundingClientRect();
  const dir = x < vr.left + 36 ? -1 : x > vr.right - 36 ? 1 : 0;
  if (dir !== d.edgeDir) {
    clearTimeout(d.edgeT); d.edgeT = null; d.edgeDir = dir;
    if (dir) d.edgeT = setTimeout(() => edgeFlip(dir), 600);
  }
  if (dir) return;
  const hit = cellAt(x, y, d.inFolder);
  if (!hit || !hit.target) return;
  const canMerge = !d.inFolder && !d.entry.isFolder && hit.target !== d.entry;
  if (canMerge && hit.over) {
    clearTimeout(d.dwell); d.dwell = null;
    if (d.merge !== hit.target && !d.mergeT) {
      clearMerge();
      const t = hit.target;
      d.mergeT = setTimeout(() => {
        d.mergeT = null;
        d.merge = t;
        const c = cardOf.get(t);
        if (c) c.classList.add('lp-merge');
      }, 380);
    }
    return;
  }
  clearMerge();
  // 和 macOS 一样按「手停下来」判断让位：拖着划过一排图标不会挤走任何一个；
  // 在图标之间停 0.12 秒就让位，压在别的图标上（还没到正中间）要停 0.3 秒，免得正要叠上去合成文件夹时把它挤走
  const moved = !d.anchor || Math.hypot(x - d.anchor[0], y - d.anchor[1]) > 5;
  if (!moved) return;
  d.anchor = [x, y];
  clearTimeout(d.dwell);
  const wait = hit.onIcon && hit.target !== d.entry && !d.entry.isFolder && !d.inFolder ? 300 : 120;
  d.dwell = setTimeout(() => {
    d.dwell = null;
    if (itemDrag !== d) return;
    const h = cellAt(d.anchor[0], d.anchor[1], d.inFolder);
    if (!h || !h.target || h.target === d.entry || (h.over && !d.inFolder && !d.entry.isFolder)) return;
    const list = d.inFolder ? folder.entry.apps : filtered;
    const from = list.indexOf(d.entry);
    if (from < 0 || from === h.idx) return;
    list.splice(from, 1);
    list.splice(Math.min(h.idx, list.length), 0, d.entry);
    if (d.inFolder) relayoutFolder(true); else relayoutGrid(true);
  }, wait);
}
function edgeFlip(dir) {
  const d = itemDrag;
  if (!d) return;
  d.edgeT = null;
  if (d.inFolder) {
    goFolderPage(folder.page + dir);
  } else if (dir > 0 && currentPage === totalPages - 1) {
    // 最后一页再往右：放到最后（最后一页满了就多出一页）
    const from = filtered.indexOf(d.entry);
    if (from !== filtered.length - 1 || filtered.length % PAGE_SIZE === 1) {
      filtered.splice(from, 1);
      filtered.push(d.entry);
      if (filtered.length > totalPages * PAGE_SIZE || from === filtered.length - 1) {
        // 需要新的一页
      }
      relayoutGrid(false);
    }
    goToPage(totalPages - 1);
  } else {
    goToPage(currentPage + dir);
  }
  d.lastIdx = -1;
  d.edgeDir = 0;
}
function dragOutOfFolder() {
  const d = itemDrag;
  lpTrace('dragOut d=' + Boolean(d) + ' inFolder=' + Boolean(d && d.inFolder));
  if (!d || !d.inFolder) return;
  d.outT = null;
  const f = folder.entry;
  const at = filtered.indexOf(f);
  f.apps.splice(f.apps.indexOf(d.entry), 1);
  // 只剩一个应用：文件夹解散，剩下的应用留在原位（和 macOS 一样）
  if (f.apps.length <= 1) filtered.splice(at, 1, ...f.apps);
  filtered.splice(Math.min(filtered.length, at + 1), 0, d.entry);
  d.inFolder = false;
  d.lastIdx = -1;
  d.anchor = null;
  saveLayout(filtered); // 先存：重画网格是按存下的排列生成的，不存的话刚才的改动会被盖掉
  closeFolder();
  renderGrid();
  goToPage(Math.floor(filtered.indexOf(d.entry) / PAGE_SIZE), false);
}
function categoryName(a) {
  const c = CATEGORIES.find(([id]) => id === a.category);
  return c && c[0] !== 'all' ? c[1] : '文件夹';
}
function endItemDrag() {
  const d = itemDrag;
  lpTrace('end inFolder=' + Boolean(d && d.inFolder));
  if (!d) return;
  clearTimeout(d.dwell); clearTimeout(d.edgeT); clearTimeout(d.outT); clearTimeout(d.mergeT);
  const merge = d.merge;
  itemDrag = null;
  if (merge && !d.inFolder) {
    filtered.splice(filtered.indexOf(d.entry), 1);
    if (merge.isFolder) {
      merge.apps.push(d.entry);
    } else {
      const f = { isFolder: true, id: 'u:' + Date.now().toString(36), group: '', name: categoryName(merge), apps: [merge, d.entry] };
      filtered.splice(filtered.indexOf(merge), 1, f);
    }
  }
  // 图标落回格子：影子飞到格子的位置再撤掉
  const card = (d.inFolder ? fcardOf : cardOf).get(d.entry);
  const ghost = d.ghost;
  saveLayout(filtered);
  if (merge && !d.inFolder) {
    ghost.remove();
    renderGrid();
    goToPage(currentPage, false);
    return;
  }
  if (card) {
    const ir = card.querySelector('.lp-icon').getBoundingClientRect();
    ghost.style.transition = 'transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1)';
    ghost.style.transform = `translate3d(${ir.left}px, ${ir.top}px, 0)`;
    ghost.classList.add('landing');
    setTimeout(() => { card.classList.remove('lp-src'); ghost.remove(); }, 230);
  } else {
    ghost.remove();
  }
}

// 长按进入编辑模式；编辑模式里按住图标拖动
function onCardDown(e) {
  if (e.button !== 0) return false;
  const card = e.target.closest('.lp-app');
  lpTrace('down card=' + Boolean(card) + ' edit=' + edit.on + ' target=' + (e.target.className || e.target.id));
  if (!card || !card._entry || !editAllowed()) return false;
  edit.pressCard = card;
  edit.pressX = e.clientX;
  edit.pressY = e.clientY;
  clearTimeout(edit.pressTimer);
  if (!edit.on) {
    edit.pressTimer = setTimeout(() => {
      edit.pressTimer = null;
      enterEdit();
      drag.x = null; // 不再算翻页拖动
      drag.active = false;
      suppressNextClick();
      edit.pressArmed = true;
    }, LONG_PRESS_MS);
    return false;
  }
  edit.pressArmed = true;
  return true;
}
document.addEventListener('mousedown', (e) => {
  if (onCardDown(e)) e.stopImmediatePropagation();
}, true);
folderPanel.addEventListener('mousedown', (e) => { if (edit.on) onCardDown(e); });
document.addEventListener('mousemove', (e) => {
  if (itemDrag) { if ((e.buttons & 1) === 0) { dropItemDragHere(); suppressNextClick(); return; } onItemDragMove(e.clientX, e.clientY); return; }
  if (!edit.pressCard) return;
  const moved = Math.hypot(e.clientX - edit.pressX, e.clientY - edit.pressY) > 6;
  if (!moved) return;
  if (edit.pressTimer) { clearTimeout(edit.pressTimer); edit.pressTimer = null; edit.pressCard = null; return; } // 长按前就动了：当翻页拖动
  if (edit.on && edit.pressArmed) {
    const card = edit.pressCard;
    edit.pressCard = null;
    edit.pressArmed = false;
    startItemDrag(card, e.clientX, e.clientY);
  }
}, true);
document.addEventListener('mouseup', () => {
  clearTimeout(edit.pressTimer);
  edit.pressTimer = null;
  edit.pressCard = null;
  edit.pressArmed = false;
  if (itemDrag) { endItemDrag(); suppressNextClick(); }
}, true);

// 文件夹改名：编辑模式里点标题就能改，回车或点别处保存
folderTitleEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); folderTitleEl.blur(); }
  e.stopPropagation();
});
folderTitleEl.addEventListener('blur', () => {
  if (!folder.entry || folderTitleEl.contentEditable !== 'true') return;
  const name = folderTitleEl.textContent.trim().slice(0, 40);
  if (name && name !== folder.entry.name) {
    folder.entry.name = name;
    saveLayout(filtered);
    const c = cardOf.get(folder.entry);
    if (c) c.querySelector('.lp-name').textContent = name;
  } else {
    folderTitleEl.textContent = folder.entry.name;
  }
});
folderTitleEl.addEventListener('mousedown', (e) => e.stopPropagation());

// ---------- 搜索 ----------
searchEl.addEventListener('input', () => {
  searchWrap.classList.toggle('has-text', searchEl.value.length > 0);
  if (searchEl.value.trim()) exitEdit();
  if (folderOpen()) closeFolder();
  currentPage = 0;
  kbdIdx = searchEl.value.trim() ? 0 : -1;
  renderGrid();
});

// ---------- 拖动翻页（跟手，松手按距离/速度决定翻不翻） ----------
const drag = { x: null, startX: 0, lastX: 0, lastT: 0, v: 0, active: false, moved: false };
document.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || folderOpen()) return;
  if (e.target.closest('.lp-search-wrap') || e.target.closest('.lp-cats') || e.target.closest('#lp-dots')) return;
  drag.x = e.clientX;
  drag.startX = e.clientX;
  drag.lastX = e.clientX;
  drag.lastT = performance.now();
  drag.v = 0;
  drag.active = false;
  drag.moved = false;
});
document.addEventListener('mousemove', (e) => {
  if (drag.x === null) return;
  const dx = e.clientX - drag.startX;
  if (!drag.active && Math.abs(dx) > 6) {
    drag.active = true;
    drag.moved = true;
  }
  if (!drag.active) return;
  const now = performance.now();
  drag.v = (e.clientX - drag.lastX) / Math.max(1, now - drag.lastT);
  drag.lastX = e.clientX;
  drag.lastT = now;
  const atEdge = (currentPage === 0 && dx > 0) || (currentPage === totalPages - 1 && dx < 0);
  setTrack(atEdge ? dx / 3 : dx, false);
});
document.addEventListener('mouseup', (e) => {
  if (drag.x === null) return;
  const dx = e.clientX - drag.startX;
  const wasDrag = drag.active;
  drag.x = null;
  drag.active = false;
  if (wasDrag) {
    const w = viewportEl.clientWidth || window.innerWidth;
    if (dx < -w * 0.18 || drag.v < -0.5) goToPage(currentPage + 1);
    else if (dx > w * 0.18 || drag.v > 0.5) goToPage(currentPage - 1);
    else setTrack(0, true);
    setTimeout(() => { drag.moved = false; }, 0);
  }
});

// 点空白处收起（拖动结束的那次 click 不算）
document.addEventListener('click', (e) => {
  if (drag.moved || folderOpen() || edit.suppressClick) return;
  if (e.target.closest('.lp-app') || e.target.closest('.lp-search-wrap') || e.target.closest('.lp-cats') || e.target.closest('#lp-dots')) return;
  if (edit.on) { exitEdit(); return; } // 编辑模式：点空白处只是结束编辑（和 macOS 一样）
  closeLaunchpad();
});

// ---------- 滚轮 / 触控板 ----------
let wheelLock = false;
let wheelAccX = 0;
let wheelAccTimer = null;
window.addEventListener('wheel', (e) => {
  const inFolder = folderOpen();
  const pages = inFolder ? folder.pages : totalPages;
  const go = (d) => (inFolder ? goFolderPage(folder.page + d) : goToPage(currentPage + d));
  if (pages <= 1) return;
  // 触控板横扫：deltaX 连续累计
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    wheelAccX += e.deltaX;
    clearTimeout(wheelAccTimer);
    wheelAccTimer = setTimeout(() => { wheelAccX = 0; }, 180);
    if (!wheelLock && Math.abs(wheelAccX) > 70) {
      go(wheelAccX > 0 ? 1 : -1);
      wheelAccX = 0;
      wheelLock = true;
      setTimeout(() => { wheelLock = false; }, 450);
    }
    return;
  }
  // 鼠标滚轮：一格翻一页（和 macOS 启动台一样）
  if (wheelLock || Math.abs(e.deltaY) < 4) return;
  go(e.deltaY > 0 ? 1 : -1);
  wheelLock = true;
  setTimeout(() => { wheelLock = false; }, 380);
}, { passive: true });

// ---------- 键盘 ----------
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
function folderKeydown(e) {
  if (e.key === 'Escape') {
    e.preventDefault();
    closeFolder();
    return true;
  }
  if (ARROWS[e.key]) {
    e.preventDefault();
    const [dx, dy] = ARROWS[e.key];
    const total = folder.entry.apps.length;
    if (e.ctrlKey || e.metaKey) {
      if (dx) goFolderPage(folder.page + dx);
    } else {
      folder.kbd = folder.kbd < 0 ? folder.page * folder.size : stepGrid(folder.kbd, total, FCOLS, folder.rows, dx, dy);
      syncFolderKbd();
    }
    return true;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    const app = folder.entry.apps[folder.kbd];
    if (app) launchApp(app);
    return true;
  }
  if (e.key === 'Tab') {
    e.preventDefault();
    return true;
  }
  // 打字：收起文件夹，交给搜索
  if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) closeFolder();
  return false;
}

document.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  if (folderOpen() && folderKeydown(e)) return;
  if (e.key === 'Escape' && edit.on) { e.preventDefault(); exitEdit(); return; }
  if (e.key === 'Escape') {
    e.preventDefault();
    if (searchEl.value) {
      searchEl.value = '';
      searchEl.dispatchEvent(new Event('input'));
    } else {
      closeLaunchpad();
    }
    return;
  }
  if (ARROWS[e.key]) {
    e.preventDefault();
    const [dx, dy] = ARROWS[e.key];
    if (e.ctrlKey || e.metaKey) {
      if (dx) goToPage(currentPage + dx);
    } else if (kbdIdx >= 0 || dy) {
      moveKbd(dx, dy);
    } else {
      goToPage(currentPage + dx);
    }
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    activateEntry(filtered[kbdIdx >= 0 ? kbdIdx : (searchEl.value.trim() ? 0 : -1)]);
    return;
  }
  if (e.key === 'Tab') {
    e.preventDefault();
    return;
  }
  if (document.activeElement !== searchEl && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
    // macOS：在启动台里直接打字就开始搜索
    searchEl.focus();
  }
});

// ---------- 打开 / 收起动画 ----------
let closing = false;
function playOpen() {
  closing = false;
  document.body.classList.add('no-anim');
  document.body.classList.remove('open', 'closing');
  void document.body.offsetWidth;
  document.body.classList.remove('no-anim');
  requestAnimationFrame(() => document.body.classList.add('open'));
}
// 动画期间的帧：一共几帧、最长一帧间隔、超过 25ms 的有几帧
function sampleFrames(ms, done) {
  const start = performance.now();
  let last = start, n = 0, maxGap = 0, slow = 0;
  const tick = (t) => {
    const g = t - last;
    last = t;
    n++;
    if (g > maxGap) maxGap = g;
    if (g > 25) slow++;
    if (t - start < ms) requestAnimationFrame(tick);
    else done({ frames: n, maxGap: Math.round(maxGap), slow });
  };
  requestAnimationFrame(tick);
}
// 拖着图标时启动台被关掉 / 失焦 / 松开那一下没收到：就地放下（不合并成文件夹）。以前拖动状态一直留着，
// 下次打开第一次松开鼠标才「放下」，可能把图标放进文件夹、存下意外的顺序
function dropItemDragHere() {
  if (!itemDrag) return;
  itemDrag.merge = null;
  endItemDrag();
}
let closeTimer = null;
let blurTimer = null;
function closeLaunchpad() {
  if (closing) return;
  clearTimeout(closeTimer);
  clearTimeout(blurTimer);
  dropItemDragHere();
  sampleFrames(200, (f) => { if (window.macShell.diagLog) window.macShell.diagLog('lp-close', f); });
  closing = true;
  if (window.__lpMenu) window.__lpMenu.hide();
  exitEdit();
  document.body.classList.add('closing');
  document.body.classList.remove('open');
  if (folderOpen()) closeFolder();
  closeTimer = setTimeout(() => {
    closeTimer = null;
    if (!closing) return;
    window.macShell.hideLaunchpad();
    // 收起后回到未展开状态，下次打开时从放大状态缩回来，不会先闪一下旧画面
    document.body.classList.add('no-anim');
    document.body.classList.remove('closing');
    closeFolder(true);
    closing = false;
  }, 210);
}
// 被别处收起（再按一次快捷键、点了别的窗口）：同样真正隐藏窗口，绝不只清 .open 留下透明全屏挡点击
window.addEventListener('blur', () => {
  dropItemDragHere();
  if (closing) return;
  clearTimeout(blurTimer);
  blurTimer = setTimeout(() => {
    blurTimer = null;
    if (document.hasFocus() || closing) return;
    window.macShell.hideLaunchpad();
    document.body.classList.add('no-anim');
    document.body.classList.remove('open', 'closing');
    closeFolder(true);
  }, 260);
});

let resizeTimer = null;
window.addEventListener('resize', () => {
  layout();
  setTrack(0, false);
  if (folderOpen()) setFolderTrack(false);
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(drawBackdrop, 120);
});

function resetView() {
  closeFolder(true);
  searchEl.value = '';
  searchWrap.classList.remove('has-text');
  currentPage = 0;
  kbdIdx = -1;
  renderGrid();
}

async function loadApps() {
  try {
    setCatalog(await window.macShell.listInstalledApps());
  } catch { }
}

async function init() {
  layout();
  const t = await window.macShell.getResolvedTheme();
  document.body.classList.toggle('theme-light', t === 'light');
  window.macShell.onThemeUpdate((theme) => document.body.classList.toggle('theme-light', theme === 'light'));
  if (window.macShell.onWallpaperUpdate) window.macShell.onWallpaperUpdate((w) => setWallpaper(w));
  if (window.macShell.getWallpaper) {
    window.macShell.getWallpaper().then((w) => { if (w) setWallpaper(w); else if (!wallImg) drawBackdrop(); }).catch(() => { });
  }
  if (window.macShell.getIconPackMap) {
    window.macShell.getIconPackMap().then((m) => { iconPackMap = m || {}; renderGrid(); }).catch(() => { });
  }
  if (window.macShell.onIconPackUpdate) {
    window.macShell.onIconPackUpdate((m) => { iconPackMap = m || {}; renderGrid(); });
  }
  if (window.macShell.getState) {
    window.macShell.getState().then((st) => {
      if (window.mgI18n && st && st.settings) window.mgI18n.apply(st.settings.language || 'zh-CN');
    }).catch(() => { });
  }
  if (window.macShell.onStateUpdate) {
    window.macShell.onStateUpdate((st) => {
      if (window.mgI18n && st && st.settings) window.mgI18n.apply(st.settings.language || 'zh-CN');
    });
  }
  if (window.macShell.onLaunchpadClose) window.macShell.onLaunchpadClose(() => closeLaunchpad());
  // 后台重读出新清单（刚装了软件）：马上换上；正在拖图标时等拖完再换
  if (window.macShell.onInstalledAppsUpdate) {
    window.macShell.onInstalledAppsUpdate((apps) => {
      const apply = () => { if (itemDrag) { setTimeout(apply, 400); return; } setCatalog(apps); renderGrid(); if (folderOpen()) closeFolder(true); };
      apply();
    });
  }
  window.macShell.onLaunchpadFocus(async () => {
    clearTimeout(closeTimer); closeTimer = null;
    clearTimeout(blurTimer); blurTimer = null;
    closing = false;
    const t0 = performance.now();
    layout();
    const t1 = performance.now();
    drawBackdrop();
    const t2 = performance.now();
    resetView();
    const t3 = performance.now();
    playOpen();
    // 打开的每一步花了多久、第一帧什么时候画出来（远程排查启动台卡顿用）
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const first = Math.round(performance.now() - t3);
      sampleFrames(500, (f) => {
        if (window.macShell.diagLog) window.macShell.diagLog('lp-open', { layout: Math.round(t1 - t0), backdrop: Math.round(t2 - t1), reset: Math.round(t3 - t2), firstFrames: first, ...f });
      });
    }));
    searchEl.focus();
    if (!installedApps.length) {
      await loadApps();
      renderGrid();
    }
  });
  renderGrid();
  await loadApps();
  layout();
  renderGrid();
  playOpen();
}

init();
