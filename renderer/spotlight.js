// 聚焦搜索（macOS 26/27 样式）
// 键盘：↑↓ 选择 · Tab / Shift+Tab（或 Ctrl+↑↓）跳到下一组/上一组 · Enter 打开 · Ctrl+Enter 在资源管理器中显示
//       Ctrl+Y 快速查看文件 · Ctrl+1~4 切换 应用程序/文件/操作/剪贴板 · Esc 先清空输入，再退出
const inputEl = document.getElementById('sp-input');
const resultsEl = document.getElementById('sp-results');
const panelEl = document.getElementById('sp-panel');
const barEl = document.getElementById('sp-bar');
const tokenEl = document.getElementById('sp-token');
const modesEl = document.getElementById('sp-modes');

let mode = 'all';
let installedApps = [];
let localFiles = [];
let state = { clipboardHistory: [] };
let sections = []; // [{ title, items }]
let flatItems = []; // 所有可选的行，按显示顺序
let selectedIdx = 0;
const iconCache = new Map(); // app.path -> dataUrl | ''

const svg = (inner, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" ${extra}>${inner}</svg>`;
const GLYPH = {
  apps: svg('<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/>'),
  files: svg('<path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4"/>'),
  actions: svg('<path d="M13 2.8 5.5 13.2h5.6L10.6 21.2 18.5 10.6h-5.7z"/>'),
  clipboard: svg('<rect x="5.5" y="4.5" width="13" height="16.5" rx="2.4"/><path d="M9.2 4.5V3.6c0-.5.4-.9.9-.9h3.8c.5 0 .9.4.9.9v.9"/><path d="M9 11h6M9 14.5h6M9 18h3.5"/>'),
  taskbarHide: svg('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 15.5h18"/><path d="M9 11.5l3-2.5 3 2.5"/>'),
  taskbarShow: svg('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 15.5h18"/><path d="M9 9.5l3 2.5 3-2.5"/>'),
  controlCenter: svg('<rect x="3.5" y="5" width="17" height="6" rx="3"/><circle cx="17.5" cy="8" r="1.6" fill="currentColor"/><rect x="3.5" y="13" width="17" height="6" rx="3"/><circle cx="6.5" cy="16" r="1.6" fill="currentColor"/>'),
  gear: svg('<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.6M12 18.6v2.6M21.2 12h-2.6M5.4 12H2.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8M18.5 18.5l-1.8-1.8M7.3 7.3 5.5 5.5"/>'),
  desktop: svg('<rect x="3" y="4" width="18" height="12.5" rx="2"/><path d="M9 20.5h6M12 16.5v4"/>'),
  arrangeMac: svg('<rect x="13" y="4" width="7" height="4.5" rx="1.2"/><rect x="13" y="10" width="7" height="4.5" rx="1.2"/><rect x="13" y="16" width="7" height="4.5" rx="1.2"/><path d="M4 12h6M7.5 9.5 10 12l-2.5 2.5"/>'),
  arrangeWin: svg('<rect x="4" y="4" width="7" height="4.5" rx="1.2"/><rect x="4" y="10" width="7" height="4.5" rx="1.2"/><rect x="4" y="16" width="7" height="4.5" rx="1.2"/><path d="M20 12h-6M16.5 9.5 14 12l2.5 2.5"/>'),
  lock: svg('<rect x="5" y="10.5" width="14" height="10" rx="2.4"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5"/>'),
  trash: svg('<path d="M4.5 6.5h15"/><path d="M9.5 6.5V4.8c0-.6.4-1 1-1h3c.6 0 1 .4 1 1v1.7"/><path d="M6.5 6.5l.9 13c.1.9.7 1.5 1.6 1.5h6c.9 0 1.5-.6 1.6-1.5l.9-13"/>'),
  trashEmpty: svg('<path d="M4.5 6.5h15"/><path d="M9.5 6.5V4.8c0-.6.4-1 1-1h3c.6 0 1 .4 1 1v1.7"/><path d="M6.5 6.5l.9 13c.1.9.7 1.5 1.6 1.5h6c.9 0 1.5-.6 1.6-1.5l.9-13"/><path d="M10 11l4 5M14 11l-4 5"/>'),
  globe: svg('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5z"/>'),
  text: svg('<path d="M5 6h14M5 10h14M5 14h14M5 18h9"/>'),
  link: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2"/>'),
  calc: '<svg viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="5" rx="1.2" fill="#d8d8dc"/><circle cx="7.4" cy="12.4" r="1.5" fill="#a5a5aa"/><circle cx="12" cy="12.4" r="1.5" fill="#a5a5aa"/><circle cx="16.6" cy="12.4" r="1.5" fill="#ff9f0a"/><circle cx="7.4" cy="17" r="1.5" fill="#6e6e73"/><circle cx="12" cy="17" r="1.5" fill="#6e6e73"/><circle cx="16.6" cy="17" r="1.5" fill="#ff9f0a"/></svg>',
};

const MODES = [
  { id: 'apps', label: '应用程序', glyph: GLYPH.apps },
  { id: 'files', label: '文件', glyph: GLYPH.files },
  { id: 'actions', label: '操作', glyph: GLYPH.actions },
  { id: 'clipboard', label: '剪贴板', glyph: GLYPH.clipboard },
];

const SYSTEM_ACTIONS = [
  { title: '隐藏 Windows 原生任务栏', glyph: 'taskbarHide', run: () => window.macShell.toggleTaskbar(true) },
  { title: '恢复 Windows 原生任务栏', glyph: 'taskbarShow', run: () => window.macShell.toggleTaskbar(false) },
  { title: '打开控制中心', glyph: 'controlCenter', tint: 'blue', run: () => window.macShell.toggleControlCenter() },
  { title: '打开 Windows 系统设置', glyph: 'gear', run: () => window.macShell.launchTarget('ms-settings:') },
  { title: '显示桌面', glyph: 'desktop', tint: 'blue', run: () => window.macShell.showDesktop() },
  { title: '按 macOS 方式排列桌面图标（靠右）', glyph: 'arrangeMac', run: () => window.macShell.arrangeDesktop('mac') },
  { title: '按 Windows 方式排列桌面图标（靠左）', glyph: 'arrangeWin', run: () => window.macShell.arrangeDesktop('win') },
  { title: '锁定屏幕', glyph: 'lock', run: () => window.macShell.lockScreen() },
  { title: '打开回收站', glyph: 'trash', run: () => window.macShell.openRecycleBin() },
  { title: '清空回收站', glyph: 'trashEmpty', tint: 'orange', run: () => window.macShell.emptyRecycleBin() },
];

// ---------- 计算器 ----------
function tryEvalMath(expr) {
  const clean = String(expr || '').trim()
    .replace(/[＋]/g, '+').replace(/[－—]/g, '-').replace(/[×xX＊]/g, '*').replace(/[÷／]/g, '/')
    .replace(/[（]/g, '(').replace(/[）]/g, ')').replace(/[＾]/g, '^').replace(/[。]/g, '.').replace(/,/g, '')
    .replace(/=\s*$/, '');
  if (!clean || !/^[0-9+\-*/().%\s^]+$/.test(clean) || !/[0-9]/.test(clean) || !/[+\-*/%^]/.test(clean.replace(/^\s*-/, ''))) return null;
  try {
    const val = Function(`"use strict"; return (${clean.replace(/\^/g, '**')})`)();
    if (typeof val === 'number' && Number.isFinite(val)) {
      return { expr: clean.replace(/\s+/g, ' ').trim(), value: Number(val.toPrecision(12)).toString() };
    }
  } catch {
    return null;
  }
  return null;
}

// ---------- 匹配与排序 ----------
function scoreText(text, q) {
  if (!q) return 1;
  const n = String(text || '').toLowerCase();
  if (!n) return 0;
  if (n === q) return 6;
  if (n.startsWith(q)) return 5;
  if (n.split(/[\s\-_.·（(]+/).some((w) => w && w.startsWith(q))) return 4;
  const ini = window.PinyinLite ? window.PinyinLite.toPinyinInitials(text || '').toLowerCase() : '';
  if (ini && ini.startsWith(q)) return 3.5;
  // 全拼：weixin / weix 找到「微信」，yinyue 找到「网易云音乐」（多音字都算）
  const pm = window.PinyinLite && window.PinyinLite.pinyinMatch && /[^\x00-\x7f]/.test(text || '') ? window.PinyinLite.pinyinMatch(text, q) : 0;
  if (pm === 2) return 3.4;
  if (n.includes(q)) return 3;
  if (ini && ini.includes(q)) return 2;
  if (pm === 1 && q.replace(/\s+/g, '').length >= 3) return 1.5;
  if (window.mgPinyin) {
    const ms = window.mgPinyin.score(text, q);
    if (ms >= 80) return 3.6;
    if (ms >= 50) return 2.6;
    if (ms > 0) return 1.8;
  }
  return 0;
}

function rank(list, getText, q, limit) {
  const scored = [];
  list.forEach((x, i) => {
    const s = scoreText(getText(x), q);
    if (s > 0) scored.push({ x, s, i });
  });
  if (q) scored.sort((a, b) => b.s - a.s || a.i - b.i);
  return scored.slice(0, limit).map((o) => Object.assign(o.x, { _score: o.s }));
}

const EXT_COLOR = {
  pdf: '#e5413a', doc: '#2b6fd6', docx: '#2b6fd6', rtf: '#2b6fd6', txt: '#8e8e93', md: '#8e8e93',
  xls: '#1f9d55', xlsx: '#1f9d55', csv: '#1f9d55', ppt: '#e8682a', pptx: '#e8682a', key: '#e8682a',
  png: '#a35bd6', jpg: '#a35bd6', jpeg: '#a35bd6', gif: '#a35bd6', webp: '#a35bd6', heic: '#a35bd6',
  mp4: '#5856d6', mov: '#5856d6', mkv: '#5856d6', mp3: '#ff2d55', wav: '#ff2d55', flac: '#ff2d55',
  zip: '#8e6d4a', rar: '#8e6d4a', '7z': '#8e6d4a', exe: '#636366', msi: '#636366', lnk: '#636366',
};
function fileIconHtml(f) {
  if (f.isDir) {
    return '<svg viewBox="0 0 32 32"><defs><linearGradient id="fdA" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7cc4fa"/><stop offset="1" stop-color="#4aa3ee"/></linearGradient><linearGradient id="fdB" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9fd4fc"/><stop offset="1" stop-color="#5eb0f2"/></linearGradient></defs>'
      + '<path d="M3 8.5c0-1.4 1.1-2.5 2.5-2.5h6.2c.8 0 1.5.4 2 1l1.4 1.7H26.5c1.4 0 2.5 1.1 2.5 2.5V25c0 1.4-1.1 2.5-2.5 2.5h-21C4.1 27.5 3 26.4 3 25z" fill="url(#fdA)"/>'
      + '<path d="M3 12.6c0-1.3 1.1-2.4 2.4-2.4h21.2c1.3 0 2.4 1.1 2.4 2.4V25c0 1.4-1.1 2.5-2.5 2.5h-21C4.1 27.5 3 26.4 3 25z" fill="url(#fdB)"/></svg>';
  }
  const ext = (String(f.name || '').split('.').pop() || '').toLowerCase();
  const color = EXT_COLOR[ext] || '#8e8e93';
  const label = ext && ext.length <= 4 && ext !== String(f.name || '').toLowerCase() ? ext.toUpperCase() : '';
  return `<svg viewBox="0 0 32 32"><path d="M7.5 2.5h12l7 7v18.5c0 .8-.7 1.5-1.5 1.5H7.5C6.7 29.5 6 28.8 6 28V4c0-.8.7-1.5 1.5-1.5z" fill="#fdfdfd" stroke="rgba(0,0,0,0.18)" stroke-width="0.8"/><path d="M19.5 2.5v5.5c0 .8.7 1.5 1.5 1.5h5.5" fill="#e6e6ea" stroke="rgba(0,0,0,0.18)" stroke-width="0.8"/>`
    + (label ? `<rect x="8.5" y="18.5" width="15" height="6.5" rx="1.6" fill="${color}"/><text x="16" y="23.6" text-anchor="middle" font-size="5" font-weight="700" fill="#fff" font-family="Inter MG, Segoe UI, sans-serif">${label}</text>` : `<path d="M10 14h12M10 17.5h12M10 21h8" stroke="#c7c7cc" stroke-width="1.2"/>`)
    + '</svg>';
}

function timeAgo(ts) {
  if (!ts) return '';
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return `${Math.floor(s / 86400)} 天前`;
}

// ---------- 组装结果 ----------
function makeAppItem(app) {
  return {
    kind: 'app', title: app.name, sub: '应用程序', app, score: app._score || 1,
    revealPath: app.path,
    run: () => window.macShell.launchTarget(app.path || app.target),
  };
}
function makeActionItem(a) {
  return { kind: 'action', title: a.title, sub: '操作', action: a, score: a._score || 1, run: a.run };
}
function makeFileItem(f) {
  return {
    kind: 'file', title: f.name, sub: f.folder || '', file: f, score: f._score || 1,
    filePath: f.path, revealPath: f.path,
    run: () => window.macShell.openPath(f.path),
  };
}
function makeClipItem(cb) {
  const text = String(cb.text || '');
  const isUrl = /^https?:\/\/\S+$/i.test(text.trim());
  return {
    kind: 'clip', title: text.replace(/\s+/g, ' ').trim(), sub: `剪贴板 · ${timeAgo(cb.ts)}`, isUrl, score: cb._score || 1,
    run: () => window.macShell.copyText(text),
  };
}

function buildItems() {
  const raw = inputEl.value;
  const q = raw.trim().toLowerCase();
  const out = [];
  const calc = mode === 'all' ? tryEvalMath(raw) : null;

  if (mode === 'all') {
    if (!q) {
      sections = [];
    } else {
      const apps = rank(installedApps.slice(), (a) => a.name, q, 6).map(makeAppItem);
      const actions = rank(SYSTEM_ACTIONS.slice(), (a) => a.title, q, 4).map(makeActionItem);
      const files = rank(localFiles.slice(), (f) => f.name, q, 6).map(makeFileItem);
      const clips = rank((state.clipboardHistory || []).slice(), (c) => c.text, q, 3).map(makeClipItem);

      // 热门搜索结果：计算结果优先，其次是匹配得最好的应用 / 操作 / 文件
      let top = null;
      if (calc) {
        top = {
          kind: 'calc', title: `${calc.expr} = ${calc.value}`, sub: '计算器 · 按回车键拷贝结果', calc,
          run: () => window.macShell.copyText(calc.value),
        };
      } else {
        const pool = [apps[0], actions[0], files[0]].filter(Boolean);
        pool.sort((a, b) => b.score - a.score);
        if (pool[0] && pool[0].score >= 2) top = pool[0];
      }
      if (top) out.push({ title: '热门搜索结果', items: [top], top: true });
      const without = (arr) => arr.filter((x) => x !== top);
      if (without(apps).length) out.push({ title: '应用程序', items: without(apps).slice(0, 5) });
      if (without(actions).length) out.push({ title: '操作', items: without(actions) });
      if (without(files).length) out.push({ title: '文稿', items: without(files).slice(0, 5) });
      if (clips.length) out.push({ title: '剪贴板', items: clips });
      out.push({
        title: '网页',
        items: [{
          kind: 'web', title: `搜索网页“${raw.trim()}”`, sub: '必应',
          run: () => window.macShell.launchTarget(`https://www.bing.com/search?q=${encodeURIComponent(raw.trim())}`),
        }],
      });
      sections = out;
    }
  } else if (mode === 'apps') {
    const list = q ? installedApps.slice() : installedApps.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-CN'));
    const items = rank(list, (a) => a.name, q, 80).map(makeAppItem);
    sections = [{ title: '应用程序', items }];
  } else if (mode === 'files') {
    const list = q ? localFiles.slice() : localFiles.slice().sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    const items = rank(list, (f) => `${f.name}`, q, 80).map(makeFileItem);
    sections = [{ title: q ? '文件' : '最近使用的文件', items }];
  } else if (mode === 'actions') {
    sections = [{ title: '操作', items: rank(SYSTEM_ACTIONS.slice(), (a) => a.title, q, 40).map(makeActionItem) }];
  } else if (mode === 'clipboard') {
    sections = [{ title: '剪贴板历史', items: rank((state.clipboardHistory || []).slice(), (c) => c.text, q, 60).map(makeClipItem) }];
  }

  sections = sections.filter((s) => s.items.length || mode !== 'all');
  flatItems = [];
  sections.forEach((s, si) => s.items.forEach((it) => { it.section = si; flatItems.push(it); }));
  selectedIdx = 0;
  renderResults();
}

// ---------- 图标 ----------
function setBitmap(box, url) {
  const img = new Image();
  img.onload = () => {
    if (!box.isConnected && !box.parentNode) return;
    box.classList.remove('letter');
    box.textContent = '';
    // macOS 风格的大图标（≥96px，自带圆角方块）直接放；Windows 的小 exe 图标垫圆角白底
    box.classList.toggle('plate', img.naturalWidth < 96);
    box.appendChild(img);
  };
  img.src = url;
}

function appIconBox(app, box) {
  box.classList.add('letter');
  box.textContent = (app.name || '?').trim().slice(0, 1).toUpperCase();
  const key = app.path || app.target || app.name;
  if (app.iconDataUrl || app.iconPath) {
    setBitmap(box, app.iconDataUrl || window.macShell.fileUrl(app.iconPath));
    return;
  }
  if (iconCache.has(key)) {
    const url = iconCache.get(key);
    if (url) setBitmap(box, url);
    return;
  }
  const src = app.iconPath || app.iconFrom || app.path;
  if (!src) return;
  iconCache.set(key, '');
  if (app.iconPath && /\.(png|jpe?g|webp|ico|svg)$/i.test(app.iconPath)) {
    const url = window.macShell.fileUrl(app.iconPath);
    iconCache.set(key, url);
    setBitmap(box, url);
    return;
  }
  window.macShell.extractIcon(src).then((res) => {
    const url = (res && res.iconDataUrl) || '';
    iconCache.set(key, url);
    if (url) {
      document.querySelectorAll(`.sp-ico[data-key="${CSS.escape(key)}"]`).forEach((b) => setBitmap(b, url));
    }
  }).catch(() => {});
}

function iconFor(item) {
  const box = document.createElement('div');
  box.className = 'sp-ico';
  if (item.kind === 'app') {
    box.dataset.key = item.app.path || item.app.target || item.app.name;
    appIconBox(item.app, box);
  } else if (item.kind === 'action') {
    box.classList.add('tile');
    if (item.action.tint) box.classList.add(item.action.tint);
    box.innerHTML = GLYPH[item.action.glyph] || GLYPH.actions;
  } else if (item.kind === 'file') {
    box.innerHTML = fileIconHtml(item.file);
    // 图片、视频、PDF：先画图标，缩略图到了再换上（macOS 聚焦搜索也是显示内容缩略图）
    if (!item.file.isDir && window.macShell.fileThumb && item.file.path) {
      const want = item.file.path;
      box.dataset.thumbFor = want;
      window.macShell.fileThumb(want, 96).then((t) => {
        if (!t || box.dataset.thumbFor !== want) return;
        box.innerHTML = `<img class="file-thumb" src="${t}" alt="" draggable="false" />`;
      }).catch(() => { });
    }
  } else if (item.kind === 'clip') {
    box.classList.add('tile');
    box.innerHTML = item.isUrl ? GLYPH.link : GLYPH.text;
  } else if (item.kind === 'calc') {
    box.classList.add('tile', 'calc');
    box.innerHTML = GLYPH.calc;
    box.querySelector('svg').style.cssText = 'width:84%;height:84%';
  } else if (item.kind === 'web') {
    box.classList.add('tile', 'blue');
    box.innerHTML = GLYPH.globe;
  }
  return box;
}

// ---------- 渲染 ----------
function fitPanel() {
  const top = barEl.getBoundingClientRect().bottom + 8;
  panelEl.style.maxHeight = `${Math.max(120, window.innerHeight - top - 64)}px`; // 下面留 64 给阴影
}

function renderResults() {
  resultsEl.innerHTML = '';
  const hasQuery = inputEl.value.trim().length > 0;
  if (mode === 'all' && !hasQuery) {
    panelEl.classList.remove('show');
    return;
  }
  if (!panelEl.classList.contains('show')) {
    panelEl.classList.add('show');
  }
  fitPanel();
  if (!flatItems.length) {
    const empty = document.createElement('div');
    empty.className = 'sp-empty';
    empty.textContent = mode === 'clipboard' && !hasQuery ? '剪贴板历史为空' : '无结果';
    resultsEl.appendChild(empty);
    return;
  }
  let idx = 0;
  sections.forEach((sec) => {
    if (!sec.items.length) return;
    const h = document.createElement('div');
    h.className = 'sp-sec-title';
    h.textContent = sec.title;
    resultsEl.appendChild(h);
    sec.items.forEach((item) => {
      const myIdx = idx++;
      const row = document.createElement('div');
      row.className = 'sp-row' + (sec.top ? ' top' : '');
      row.dataset.idx = String(myIdx);
      row.appendChild(iconFor(item));
      const txt = document.createElement('div');
      txt.className = 'sp-txt';
      const t = document.createElement('span');
      t.className = 'sp-title' + (item.kind === 'calc' ? ' sp-calc-big' : '');
      t.textContent = item.title;
      const s = document.createElement('span');
      s.className = 'sp-sub';
      // 组标题已经说明了类别：普通行里应用/操作不再重复写类别，热门结果写上
      s.textContent = !sec.top && (item.kind === 'app' || item.kind === 'action') ? '' : item.sub;
      txt.appendChild(t);
      if (s.textContent) txt.appendChild(s);
      row.appendChild(txt);
      const kbd = document.createElement('span');
      kbd.className = 'sp-kbd';
      if (item.filePath) kbd.textContent = 'Ctrl+Y 快速查看';
      else if (item.kind === 'calc' || item.kind === 'clip') kbd.textContent = '↩ 拷贝';
      else kbd.textContent = '↩';
      row.appendChild(kbd);
      row.addEventListener('mousemove', () => {
        if (selectedIdx !== myIdx) {
          selectedIdx = myIdx;
          syncSelectedRow(false);
        }
      });
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        executeItem(item, e.ctrlKey);
      });
      resultsEl.appendChild(row);
    });
  });
  syncSelectedRow(false);
}

function syncSelectedRow(shouldScroll = false) {
  resultsEl.querySelectorAll('.sp-row').forEach((r) => {
    const active = Number(r.dataset.idx) === selectedIdx;
    r.classList.toggle('selected', active);
    if (active && shouldScroll) {
      // 选中每组第一行时把组标题也带出来
      const prev = r.previousElementSibling;
      if (prev && prev.classList.contains('sp-sec-title')) prev.scrollIntoView({ block: 'nearest' });
      r.scrollIntoView({ block: 'nearest' });
    }
  });
}

function moveSelection(delta) {
  if (!flatItems.length) return;
  selectedIdx = Math.max(0, Math.min(flatItems.length - 1, selectedIdx + delta));
  syncSelectedRow(true);
}

function jumpSection(dir) {
  if (!flatItems.length) return;
  const cur = flatItems[selectedIdx] ? flatItems[selectedIdx].section : 0;
  const secIds = Array.from(new Set(flatItems.map((x) => x.section)));
  const pos = secIds.indexOf(cur);
  const next = secIds[(pos + dir + secIds.length) % secIds.length];
  selectedIdx = flatItems.findIndex((x) => x.section === next);
  syncSelectedRow(true);
}

let execBusy = false;
async function executeItem(item, reveal = false) {
  if (!item || execBusy) return;
  execBusy = true;
  window.macShell.hideSpotlight();
  try {
    if (reveal && item.revealPath) {
      await window.macShell.revealInExplorer(item.revealPath);
    } else {
      await item.run();
    }
  } catch { } finally {
    execBusy = false;
  }
}

// ---------- 模式（应用程序 / 文件 / 操作 / 剪贴板） ----------
function renderModes() {
  modesEl.innerHTML = '';
  MODES.forEach((m, i) => {
    const b = document.createElement('div');
    b.className = 'sp-mode' + (mode === m.id ? ' active' : '');
    b.innerHTML = `${m.glyph}<span class="sp-tip">${m.label}  Ctrl+${i + 1}</span>`;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      setMode(mode === m.id ? 'all' : m.id);
    });
    modesEl.appendChild(b);
  });
  const cur = MODES.find((m) => m.id === mode);
  tokenEl.classList.toggle('show', Boolean(cur));
  tokenEl.innerHTML = cur ? `${cur.glyph}<span>${cur.label}</span>` : '';
  inputEl.placeholder = cur ? `搜索${cur.label}` : '聚焦搜索';
}

function setMode(next) {
  mode = next;
  renderModes();
  buildItems();
  inputEl.focus();
}

tokenEl.addEventListener('click', () => setMode('all'));

// ---------- 事件 ----------
inputEl.addEventListener('input', buildItems);
document.addEventListener('keydown', async (e) => {
  if (e.isComposing) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'Escape') {
    e.preventDefault();
    if (inputEl.value) {
      inputEl.value = '';
      buildItems();
    } else if (mode !== 'all') {
      setMode('all');
    } else {
      window.macShell.hideSpotlight();
    }
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (ctrl) jumpSection(1); else moveSelection(1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (ctrl) jumpSection(-1); else moveSelection(-1);
  } else if (e.key === 'Tab') {
    e.preventDefault();
    jumpSection(e.shiftKey ? -1 : 1);
  } else if (ctrl && /^[1-4]$/.test(e.key)) {
    e.preventDefault();
    const m = MODES[Number(e.key) - 1];
    setMode(mode === m.id ? 'all' : m.id);
  } else if ((ctrl && (e.key === 'y' || e.key === 'Y')) || (e.key === ' ' && e.shiftKey && flatItems[selectedIdx] && flatItems[selectedIdx].filePath)) {
    const cur = flatItems[selectedIdx];
    if (cur && cur.filePath) {
      e.preventDefault();
      window.macShell.hideSpotlight();
      window.macShell.openQuickLook(cur.filePath);
    }
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (flatItems[selectedIdx]) executeItem(flatItems[selectedIdx], ctrl);
  }
});

// 点到搜索框/结果之外的透明区域：和点到窗口外一样，收起
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('.sp-bar') && !e.target.closest('.sp-panel')) {
    e.preventDefault();
    window.macShell.hideSpotlight();
  }
});
window.addEventListener('resize', fitPanel);

function replayOpenAnimation() {
  [barEl, panelEl].forEach((el) => {
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
  });
}

// ── 毛玻璃：和菜单栏的菜单、通知中心一样，把壁纸缩小模糊后垫在面板底下，按面板在屏幕上的位置对齐 ──
// （Windows 上 backdrop-filter 模糊不到桌面）
let vibSeq = 0;
async function buildVib(info) {
  const seq = ++vibSeq;
  if (!info || !info.dataUrl) { document.body.classList.remove('has-vib'); return; }
  try {
    const img = new Image();
    img.src = info.dataUrl;
    await img.decode();
    if (seq !== vibSeq) return;
    const W = screen.width || 1920;
    const H = screen.height || 1080;
    const s = Math.max(W / img.width, H / img.height);
    const dw = img.width * s, dh = img.height * s;
    const ox = (W - dw) / 2, oy = (H - dh) / 2;
    const k = 0.2; // 缩小画，反正要模糊
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(W * k));
    c.height = Math.max(1, Math.round(H * k));
    const g = c.getContext('2d');
    g.drawImage(img, ox * k, oy * k, dw * k, dh * k);
    g.filter = 'blur(7px) saturate(1.6)';
    g.drawImage(img, ox * k, oy * k, dw * k, dh * k);
    const st = document.body.style;
    st.setProperty('--vib-img', `url("${c.toDataURL('image/jpeg', 0.82)}")`);
    st.setProperty('--vib-w', `${W}px`);
    st.setProperty('--vib-h', `${H}px`);
    document.body.classList.add('has-vib');
    syncVibAll();
  } catch { document.body.classList.remove('has-vib'); }
}
// 面板在屏幕上的位置（不算打开动画的缩放）写进 --vx/--vy
function syncVibAll() {
  document.querySelectorAll('.sp-glass').forEach((el) => {
    let x = 0, y = 0;
    for (let n = el; n; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; }
    el.style.setProperty('--vx', `${Math.round(window.screenX - (screen.availLeft != null ? screen.availLeft : 0) + x)}px`);
    el.style.setProperty('--vy', `${Math.round(window.screenY - (screen.availTop != null ? screen.availTop : 0) + y)}px`);
  });
}
if (typeof ResizeObserver !== 'undefined') {
  const ro = new ResizeObserver(() => syncVibAll());
  document.querySelectorAll('.sp-glass').forEach((el) => ro.observe(el));
}
window.addEventListener('resize', () => syncVibAll());
window.addEventListener('focus', () => syncVibAll());
if (window.macShell.getWallpaper) window.macShell.getWallpaper().then(buildVib).catch(() => { });
if (window.macShell.onWallpaperUpdate) window.macShell.onWallpaperUpdate((w) => buildVib(w));

async function init() {
  renderModes();
  state = await window.macShell.getState();
  if (window.mgI18n && state && state.settings) window.mgI18n.apply(state.settings.language || 'zh-CN');
  installedApps = await window.macShell.listInstalledApps();
  localFiles = await window.macShell.listLocalFiles();
  const initialTheme = await window.macShell.getResolvedTheme();
  document.body.classList.toggle('theme-light', initialTheme === 'light');
  buildItems();

  window.macShell.onThemeUpdate((t) => document.body.classList.toggle('theme-light', t === 'light'));

  window.macShell.onStateUpdate((st) => {
    const prevLen = (state.clipboardHistory || []).length;
    const prevTop = state.clipboardHistory && state.clipboardHistory[0] ? state.clipboardHistory[0].id : '';
    state = st;
    if (window.mgI18n && state && state.settings) window.mgI18n.apply(state.settings.language || 'zh-CN');
    const nextLen = (state.clipboardHistory || []).length;
    const nextTop = state.clipboardHistory && state.clipboardHistory[0] ? state.clipboardHistory[0].id : '';
    if (prevLen !== nextLen || prevTop !== nextTop) {
      buildItems();
    }
  });
  let focusSeq = 0;
  window.macShell.onSpotlightFocus(async () => {
    const mySeq = ++focusSeq;
    // macOS：再次打开时保留上次的搜索词并全选，直接打字就会替换
    if (mode !== 'all') { mode = 'all'; renderModes(); }
    buildItems();
    replayOpenAnimation();
    inputEl.focus();
    inputEl.select();
    try {
      const files = await window.macShell.listLocalFiles();
      if (mySeq !== focusSeq) return;
      localFiles = files;
      const curSel = flatItems[selectedIdx];
      const curKey = curSel ? `${curSel.section}|${curSel.title}|${curSel.sub || ''}` : '';
      buildItems();
      if (curKey) {
        const idx = flatItems.findIndex((it) => `${it.section}|${it.title}|${it.sub || ''}` === curKey);
        if (idx >= 0) { selectedIdx = idx; syncSelectedRow(false); }
      }
    } catch { }
    try {
      const apps = await window.macShell.listInstalledApps();
      if (mySeq === focusSeq && Array.isArray(apps) && apps.length) installedApps = apps;
    } catch { }
  });
}

init();
