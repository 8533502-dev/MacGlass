// MacGlass 的开始菜单：Windows 开始菜单的功能，macOS 的样子。
//   首页：已固定（右键可固定 / 取消 / 移到最前）+ 推荐（最近打开的文件）
//   全部应用：按拼音首字母分组
//   打字就搜：应用、Windows 设置页、文件；↑↓ 选，回车打开
//   底栏：账户（更改账户设置 / 锁定 / 注销）、文件资源管理器、设置、电源（锁定 / 睡眠 / 关机 / 重启）
const $ = (id) => document.getElementById(id);
const ms = window.macShell;
const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let state = null;
let apps = [];          // 已安装的应用（和启动台同一份）
let localFiles = [];    // 本机常用位置的文件（和聚焦同一份）
let recent = [];        // 最近打开的文件
let view = 'home';
let sel = 0;            // 搜索结果里选中的那一行
let results = [];

// ---------- 图标：和启动台共用缓存（同一个 file:// 源，localStorage 是同一份） ----------
const ICON_STORE = 'lpIcon2:';
const iconCache = new Map();
const iconQueue = [];
let iconBusy = 0;
function pumpIcons() {
  while (iconBusy < 5 && iconQueue.length) {
    const job = iconQueue.shift();
    iconBusy++;
    job().finally(() => { iconBusy--; pumpIcons(); });
  }
}
function appIcon(app) {
  if (app.iconDataUrl) return Promise.resolve(app.iconDataUrl);
  if (app.iconPath) return Promise.resolve(ms.fileUrl(app.iconPath));
  const key = app.path || app.target || '';
  if (!key) return Promise.resolve('');
  if (iconCache.has(key)) return Promise.resolve(iconCache.get(key));
  let saved = '';
  try { saved = localStorage.getItem(ICON_STORE + key) || ''; } catch { }
  if (saved) { const u = ms.fileUrl(saved); iconCache.set(key, u); return Promise.resolve(u); }
  const p = new Promise((resolve) => {
    iconQueue.push(() => ms.extractIcon(app.iconFrom || key).then((r) => {
      const url = (r && r.iconPath ? ms.fileUrl(r.iconPath) : '') || (r && r.iconDataUrl) || '';
      if (r && r.iconPath) { try { localStorage.setItem(ICON_STORE + key, r.iconPath); } catch { } }
      iconCache.set(key, url);
      resolve(url);
    }).catch(() => { iconCache.set(key, ''); resolve(''); }));
    pumpIcons();
  });
  iconCache.set(key, p);
  return p;
}
function fileIcon(p) {
  const key = 'file:' + p;
  if (iconCache.has(key)) return Promise.resolve(iconCache.get(key));
  const pr = (ms.startFileIcon ? ms.startFileIcon(p) : Promise.resolve('')).then((u) => { iconCache.set(key, u || ''); return u || ''; }).catch(() => '');
  iconCache.set(key, pr);
  return pr;
}
function placeholder(name) {
  const ch = String(name || '?').trim().charAt(0).toUpperCase() || '?';
  return `<div class="ph">${esc(ch)}</div>`;
}
// 先放占位（名字首字），图标到了再换上
function fillIcon(box, promise, name) {
  box.innerHTML = placeholder(name);
  Promise.resolve(promise).then((url) => {
    if (!url || !box.isConnected) return;
    const img = new Image();
    img.onload = () => { if (box.isConnected) { box.innerHTML = ''; box.appendChild(img); } };
    img.src = url;
  });
}

// ---------- 数据 ----------
const keyOf = (a) => String(a.path || a.target || '');
const visibleApps = () => apps.filter((a) => a && a.name && a.kind !== 'hidden');
function findApp(key) { return apps.find((a) => keyOf(a) === key) || null; }
function exeBase(t) { const m = /([^\\/]+?)(\.exe)?$/i.exec(String(t || '')); return m ? m[1].toLowerCase() : ''; }

// 已固定：用户固定过就照用户的；没设过：程序坞上固定的那些 + 常用应用，凑满三行
function pinnedApps() {
  const saved = state && state.settings && Array.isArray(state.settings.startPinned) ? state.settings.startPinned : null;
  if (saved) return saved.map(findApp).filter(Boolean);
  const list = [];
  const add = (a) => { if (a && !list.includes(a) && list.length < 18) list.push(a); };
  const vis = visibleApps();
  const dock = (state && state.pinnedApps) || [];
  dock.forEach((d) => {
    if (!d || String(d.target || '').startsWith('__')) return;
    const want = [exeBase(d.target), String(d.processMatch || '').toLowerCase()].filter(Boolean);
    add(vis.find((a) => want.includes(exeBase(a.target)) || a.name === d.name));
  });
  vis.filter((a) => a.kind === 'app').sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')).forEach(add);
  return list;
}
function savePinned(list) {
  const keys = list.map(keyOf).filter(Boolean);
  if (state && state.settings) state.settings.startPinned = keys;
  ms.updateSettings({ startPinned: keys });
}
function isPinned(app) { return pinnedApps().some((a) => keyOf(a) === keyOf(app)); }

// ---------- 首页 ----------
function renderPins() {
  const box = $('pins');
  const list = pinnedApps();
  box.innerHTML = '';
  if (!list.length) { box.innerHTML = '<div class="empty" style="grid-column:1/-1">右键「全部应用」里的应用，选「固定到开始」</div>'; return; }
  list.forEach((a) => {
    const t = document.createElement('div');
    t.className = 'tile';
    t.title = a.name;
    t.innerHTML = '<div class="ic"></div><div class="nm"></div>';
    t.querySelector('.nm').textContent = a.name;
    fillIcon(t.querySelector('.ic'), appIcon(a), a.name);
    t.addEventListener('click', () => launchApp(a));
    t.addEventListener('contextmenu', (e) => { e.preventDefault(); appMenu(a, e); });
    box.appendChild(t);
  });
}
function ago(ms0) {
  const d = Date.now() - ms0;
  if (d < 60e3) return '刚刚';
  if (d < 3600e3) return `${Math.floor(d / 60e3)} 分钟前`;
  if (d < 86400e3 && new Date(ms0).getDate() === new Date().getDate()) return `${Math.floor(d / 3600e3)} 小时前`;
  const t = new Date(ms0);
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (t.toDateString() === y.toDateString()) return '昨天';
  return `${t.getMonth() + 1} 月 ${t.getDate()} 日`;
}
function renderRecent() {
  const box = $('recent');
  box.innerHTML = '';
  if (!recent.length) { box.innerHTML = '<div class="empty" style="grid-column:1/-1">最近打开的文件会显示在这里</div>'; return; }
  recent.slice(0, 6).forEach((f) => {
    const r = document.createElement('div');
    r.className = 'rec';
    r.title = f.path;
    r.innerHTML = '<div class="ic"></div><div class="tx"><div class="nm"></div><div class="sub"></div></div>';
    r.querySelector('.nm').textContent = f.name;
    r.querySelector('.sub').textContent = ago(f.mtime);
    fillIcon(r.querySelector('.ic'), fileIcon(f.path), f.name);
    r.addEventListener('click', () => openFile(f.path));
    r.addEventListener('contextmenu', (e) => { e.preventDefault(); fileMenu(f, e); });
    box.appendChild(r);
  });
}

// ---------- 全部应用：按拼音首字母分组 ----------
function initialOf(name) {
  const c = String(name || '').trim().charAt(0);
  if (/[a-z]/i.test(c)) return c.toUpperCase();
  if (/[0-9]/.test(c)) return '#';
  const ini = window.PinyinLite ? window.PinyinLite.toPinyinInitials(c) : '';
  return /^[a-z]/i.test(ini) ? ini.charAt(0).toUpperCase() : '#';
}
function appRow(a, sub) {
  const r = document.createElement('div');
  r.className = 'row';
  r.innerHTML = '<div class="ic"></div><span class="nm"></span>' + (sub ? '<span class="sub"></span>' : '');
  r.querySelector('.nm').textContent = a.name;
  if (sub) r.querySelector('.sub').textContent = sub;
  fillIcon(r.querySelector('.ic'), appIcon(a), a.name);
  r.addEventListener('click', () => launchApp(a));
  r.addEventListener('contextmenu', (e) => { e.preventDefault(); appMenu(a, e); });
  return r;
}
function renderAll() {
  const box = $('all');
  box.innerHTML = '';
  const groups = new Map();
  visibleApps().map((a) => ({ a, k: initialOf(a.name) }))
    .sort((x, y) => (x.k === '#') - (y.k === '#') || x.k.localeCompare(y.k) || x.a.name.localeCompare(y.a.name, 'zh-CN'))
    .forEach(({ a, k }) => { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(a); });
  for (const [k, list] of groups) {
    const h = document.createElement('div');
    h.className = 'letter';
    h.textContent = k;
    box.appendChild(h);
    list.forEach((a) => box.appendChild(appRow(a)));
  }
}

// ---------- 搜索：应用、Windows 设置、文件 ----------
const SETTINGS = [
  ['显示', 'ms-settings:display', 'display screen 屏幕 分辨率 缩放 亮度'],
  ['声音', 'ms-settings:sound', 'sound audio volume 音量 扬声器 麦克风'],
  ['通知', 'ms-settings:notifications', 'notification 通知'],
  ['电源和电池', 'ms-settings:powersleep', 'power sleep battery 睡眠 电池 电源'],
  ['存储', 'ms-settings:storagesense', 'storage disk 磁盘 空间 清理'],
  ['多任务处理', 'ms-settings:multitasking', 'snap 贴靠 多任务'],
  ['系统信息', 'ms-settings:about', 'about pc 关于 电脑 名称 配置'],
  ['蓝牙和其他设备', 'ms-settings:bluetooth', 'bluetooth device 蓝牙 设备'],
  ['打印机和扫描仪', 'ms-settings:printers', 'printer 打印'],
  ['鼠标', 'ms-settings:mousetouchpad', 'mouse 鼠标 指针 滚轮'],
  ['网络和 Internet', 'ms-settings:network', 'network internet 网络 上网'],
  ['WLAN', 'ms-settings:network-wifi', 'wifi wlan 无线'],
  ['以太网', 'ms-settings:network-ethernet', 'ethernet 有线 网线'],
  ['VPN', 'ms-settings:network-vpn', 'vpn'],
  ['代理', 'ms-settings:network-proxy', 'proxy 代理'],
  ['个性化', 'ms-settings:personalization', 'personalization 个性化 外观'],
  ['背景', 'ms-settings:personalization-background', 'wallpaper background 壁纸 背景'],
  ['颜色', 'ms-settings:colors', 'color dark light 颜色 深色 浅色 主题色'],
  ['主题', 'ms-settings:themes', 'theme 主题'],
  ['锁屏界面', 'ms-settings:lockscreen', 'lock screen 锁屏'],
  ['字体', 'ms-settings:fonts', 'font 字体'],
  ['已安装的应用', 'ms-settings:appsfeatures', 'apps uninstall 应用 卸载 程序'],
  ['默认应用', 'ms-settings:defaultapps', 'default 默认 打开方式'],
  ['启动应用', 'ms-settings:startupapps', 'startup 开机 启动 自启'],
  ['你的信息', 'ms-settings:yourinfo', 'account 账户 帐户 头像'],
  ['登录选项', 'ms-settings:signinoptions', 'password pin 密码 登录'],
  ['日期和时间', 'ms-settings:dateandtime', 'date time clock 日期 时间 时区'],
  ['语言和区域', 'ms-settings:regionlanguage', 'language region 语言 区域'],
  ['输入', 'ms-settings:typing', 'typing keyboard 输入 键盘 输入法'],
  ['游戏', 'ms-settings:gaming-gamebar', 'game 游戏'],
  ['辅助功能', 'ms-settings:easeofaccess', 'accessibility 辅助 无障碍'],
  ['隐私和安全性', 'ms-settings:privacy', 'privacy 隐私 权限 安全'],
  ['Windows 更新', 'ms-settings:windowsupdate', 'update 更新 升级 补丁'],
  ['Windows 安全中心', 'windowsdefender:', 'defender security virus 杀毒 安全 病毒'],
  ['夜间模式', 'ms-settings:nightlight', 'night light 护眼 夜间'],
  ['剪贴板', 'ms-settings:clipboard', 'clipboard 剪贴板'],
  ['任务栏', 'ms-settings:taskbar', 'taskbar 任务栏'],
  ['控制面板', 'control', 'control panel 控制面板'],
  ['任务管理器', 'taskmgr', 'task manager 任务管理器 进程'],
  ['设备管理器', 'devmgmt.msc', 'device manager 驱动 设备管理器'],
];
function score(text, q) {
  const n = String(text || '').toLowerCase();
  if (!n || !q) return 0;
  if (n === q) return 6;
  if (n.startsWith(q)) return 5;
  if (n.split(/[\s\-_.·（(]+/).some((w) => w && w.startsWith(q))) return 4;
  const P = window.PinyinLite;
  const ini = P ? P.toPinyinInitials(text || '').toLowerCase() : '';
  if (ini && ini.startsWith(q)) return 3.5;
  const pm = P && P.pinyinMatch && /[^\x00-\x7f]/.test(text || '') ? P.pinyinMatch(text, q) : 0;
  if (pm === 2) return 3.4;
  if (n.includes(q)) return 3;
  if (ini && ini.includes(q)) return 2;
  if (pm === 1 && q.replace(/\s+/g, '').length >= 3) return 1.5;
  return 0;
}
function runSearch(qRaw) {
  const q = qRaw.trim().toLowerCase();
  results = [];
  if (!q) return;
  const ranked = (list, get, limit) => list.map((x) => ({ x, s: get(x) })).filter((o) => o.s > 0).sort((a, b) => b.s - a.s).slice(0, limit).map((o) => o.x);
  ranked(visibleApps(), (a) => score(a.name, q), 8).forEach((a) => results.push({ type: 'app', a }));
  ranked(SETTINGS, (s) => Math.max(score(s[0], q), s[2].split(' ').some((w) => w.startsWith(q)) ? 2.5 : 0), 5).forEach((s) => results.push({ type: 'setting', s }));
  const files = [...recent, ...localFiles.filter((f) => !f.isDir)];
  const seen = new Set();
  ranked(files.filter((f) => { const k = String(f.path).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }), (f) => score(f.name, q), 6).forEach((f) => results.push({ type: 'file', f }));
}
const GLYPH = {
  setting: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21M5.6 5.6l1.7 1.7M16.7 16.7l1.7 1.7M5.6 18.4l1.7-1.7M16.7 7.3l1.7-1.7"/></svg>',
};
function renderResults() {
  const box = $('results');
  box.innerHTML = '';
  if (!results.length) { box.innerHTML = '<div class="empty">没有找到结果</div>'; return; }
  let lastType = '';
  const TITLE = { app: '应用', setting: '设置', file: '文件' };
  results.forEach((r, i) => {
    if (r.type !== lastType) {
      const h = document.createElement('div');
      h.className = 'letter';
      h.textContent = i === 0 ? '最佳匹配' : TITLE[r.type];
      box.appendChild(h);
      if (i === 0 && results[1] && results[1].type === r.type) lastType = '__best';
      else lastType = r.type;
    }
    let row;
    if (r.type === 'app') row = appRow(r.a, '应用');
    else if (r.type === 'setting') {
      row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = `<div class="gl settings">${GLYPH.setting}</div><span class="nm"></span><span class="sub">设置</span>`;
      row.querySelector('.nm').textContent = r.s[0];
      row.addEventListener('click', () => openTarget(r.s[1]));
    } else {
      row = document.createElement('div');
      row.className = 'row';
      row.title = r.f.path;
      row.innerHTML = '<div class="ic"></div><span class="nm"></span><span class="sub"></span>';
      row.querySelector('.nm').textContent = r.f.name;
      row.querySelector('.sub').textContent = shortDir(r.f.path);
      fillIcon(row.querySelector('.ic'), fileIcon(r.f.path), r.f.name);
      row.addEventListener('click', () => openFile(r.f.path));
      row.addEventListener('contextmenu', (e) => { e.preventDefault(); fileMenu(r.f, e); });
    }
    row.dataset.idx = String(i);
    row.addEventListener('mousemove', () => { if (sel !== i) { sel = i; paintSel(false); } });
    box.appendChild(row);
    // 「最佳匹配」后面同类的接着放在本类标题下
    if (i === 0 && lastType === '__best') {
      const h = document.createElement('div');
      h.className = 'letter';
      h.textContent = TITLE[r.type];
      box.appendChild(h);
      lastType = r.type;
    }
  });
  paintSel(true);
}
function shortDir(p) {
  const parts = String(p || '').split(/[\\/]/);
  parts.pop();
  return parts.slice(-2).join('\\');
}
function paintSel(scroll) {
  document.querySelectorAll('#results .row').forEach((r) => {
    const on = Number(r.dataset.idx) === sel;
    r.classList.toggle('sel', on);
    if (on && scroll) r.scrollIntoView({ block: 'nearest' });
  });
}
function openResult(i) {
  const r = results[i];
  if (!r) return;
  if (r.type === 'app') launchApp(r.a);
  else if (r.type === 'setting') openTarget(r.s[1]);
  else openFile(r.f.path);
}

// ---------- 切换页面 ----------
function setView(v) {
  view = v;
  $('v-home').className = 'sm-view' + (v === 'home' ? '' : v === 'all' ? ' hide-left' : ' hide-fade');
  $('v-all').className = 'sm-view' + (v === 'all' ? '' : ' hide-right');
  $('v-search').className = 'sm-view' + (v === 'search' ? '' : ' hide-fade');
}
$('btn-all').addEventListener('click', () => { renderAll(); $('all').scrollTop = 0; $('btn-all').blur(); setView('all'); });
$('btn-back').addEventListener('click', () => setView('home'));
$('q').addEventListener('input', () => {
  const v = $('q').value;
  if (!v.trim()) { setView('home'); return; }
  runSearch(v);
  sel = 0;
  renderResults();
  setView('search');
});
document.addEventListener('keydown', (e) => {
  // 中文/日文输入法选词期间不拦截 Esc/Enter/方向键；焦点不在搜索框且开始打中文（Process）时先聚焦搜索框
  if (e.isComposing || e.keyCode === 229) {
    if (document.activeElement !== $('q') && !e.ctrlKey && !e.altKey && !e.metaKey) $('q').focus();
    return;
  }
  if (e.key === 'Escape') {
    if ($('menu').classList.contains('show')) { hideMenu(); return; }
    if ($('q').value) { $('q').value = ''; setView('home'); return; }
    if (view === 'all') { setView('home'); return; }
    close();
    return;
  }
  if (view === 'search' && results.length) {
    if (e.key === 'ArrowDown') { sel = Math.min(results.length - 1, sel + 1); paintSel(true); e.preventDefault(); return; }
    if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); paintSel(true); e.preventDefault(); return; }
    if (e.key === 'Enter') { openResult(sel); e.preventDefault(); return; }
  }
  // 直接打字就搜（焦点不在输入框时）
  if (document.activeElement !== $('q') && (e.key.length === 1 || e.key === 'Process') && !e.ctrlKey && !e.altKey && !e.metaKey) $('q').focus();
});

// ---------- 打开 ----------
function close() { hideMenu(); ms.hideStartMenu(); }
function launchApp(a) { ms.launchTarget(a.path || a.target); close(); }
function openTarget(t) { ms.launchTarget(t); close(); }
function openFile(p) { ms.openPath(p); close(); }

// ---------- 小菜单 ----------
function showMenu(items, x, y, originBottom) {
  const m = $('menu');
  m.innerHTML = '';
  items.forEach((it) => {
    if (it === '-') { const s = document.createElement('div'); s.className = 'msep'; m.appendChild(s); return; }
    const d = document.createElement('div');
    d.className = 'mi' + (it.danger ? ' danger' : '');
    d.textContent = it.label;
    d.addEventListener('click', (e) => { e.stopPropagation(); hideMenu(); it.run(); });
    m.appendChild(d);
  });
  const panel = $('panel').getBoundingClientRect();
  m.style.left = '0px'; m.style.top = '0px';
  m.classList.remove('show');
  const w = m.offsetWidth, h = m.offsetHeight;
  let lx = x - panel.left, ly = originBottom ? y - panel.top - h - 6 : y - panel.top;
  lx = Math.max(6, Math.min(panel.width - w - 6, lx));
  ly = Math.max(6, Math.min(panel.height - h - 6, ly));
  m.style.left = `${lx}px`;
  m.style.top = `${ly}px`;
  m.style.setProperty('--mo', originBottom ? '50% 100%' : '0 0');
  void m.offsetWidth;
  m.classList.add('show');
}
function hideMenu() { $('menu').classList.remove('show'); }
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('#menu')) hideMenu();
  if (!e.target.closest('#panel')) close();
});
// 窗口四周的透明边（放阴影的）不接鼠标：点下去穿到程序坞 / 桌面（菜单失焦自己收起）。鼠标进了面板才接
let mouseOnPanel = null;
function setMouseOnPanel(on) {
  if (mouseOnPanel === on) return;
  mouseOnPanel = on;
  ms.setIgnoreMouse('startMenu', !on);
}
document.addEventListener('mousemove', (e) => setMouseOnPanel(Boolean(e.target.closest('#panel'))));
$('panel').addEventListener('mouseleave', () => setMouseOnPanel(false));
function appMenu(a, e) {
  const pins = pinnedApps();
  const idx = pins.findIndex((p) => keyOf(p) === keyOf(a));
  const items = [{ label: '打开', run: () => launchApp(a) }];
  if (/\.(exe|lnk|bat|cmd)$/i.test(a.path || a.target || '')) items.push({ label: '以管理员身份运行', run: () => { ms.runAsAdmin(a.path || a.target); close(); } });
  items.push('-');
  if (idx >= 0) {
    if (idx > 0) items.push({ label: '移到最前面', run: () => { const l = pins.slice(); l.unshift(l.splice(idx, 1)[0]); savePinned(l); renderPins(); } });
    items.push({ label: '从「开始」取消固定', run: () => { savePinned(pins.filter((p) => keyOf(p) !== keyOf(a))); renderPins(); } });
  } else {
    items.push({ label: '固定到「开始」', run: () => { savePinned([...pins, a]); renderPins(); } });
  }
  items.push({ label: '固定到程序坞', run: () => ms.pinApp({ name: a.name, target: a.path || a.target, processMatch: a.name.toLowerCase() }) });
  if (a.path && /^[a-z]:\\/i.test(a.path)) items.push({ label: '打开文件位置', run: () => { ms.revealInExplorer(a.path); close(); } });
  items.push('-');
  items.push({ label: '卸载…', danger: true, run: () => { ms.uninstallApp(a.path || a.target, a.name); close(); } });
  showMenu(items, e.clientX, e.clientY);
}
function fileMenu(f, e) {
  showMenu([
    { label: '打开', run: () => openFile(f.path) },
    { label: '打开文件位置', run: () => { ms.revealInExplorer(f.path); close(); } },
    { label: '复制文件路径', run: () => ms.copyText(f.path) },
  ], e.clientX, e.clientY);
}
$('user').addEventListener('click', (e) => {
  const r = $('user').getBoundingClientRect();
  showMenu([
    { label: '更改账户设置', run: () => openTarget('ms-settings:yourinfo') },
    { label: '锁定', run: () => { close(); ms.lockScreen(); } },
    { label: '注销', run: () => { close(); ms.systemPower('logout'); } },
  ], r.left + 4, r.top, true);
  e.stopPropagation();
});
$('btn-power').addEventListener('click', (e) => {
  const r = $('btn-power').getBoundingClientRect();
  showMenu([
    { label: '锁定', run: () => { close(); ms.lockScreen(); } },
    { label: '睡眠', run: () => { close(); ms.systemPower('sleep'); } },
    '-',
    { label: '重启', run: () => { close(); ms.systemPower('restart'); } },
    { label: '关机', run: () => { close(); ms.systemPower('shutdown'); } },
  ], r.right - 190, r.top, true);
  e.stopPropagation();
});
$('btn-files').addEventListener('click', () => openTarget('explorer'));
$('btn-settings').addEventListener('click', () => openTarget('ms-settings:'));

// ---------- 账户 ----------
async function loadUser() {
  try {
    const u = await ms.startUser();
    $('uname').textContent = (u && u.name) || '用户';
    const av = $('avatar');
    if (u && u.avatar) av.innerHTML = `<img src="${esc(ms.fileUrl(u.avatar))}" alt="" />`;
    else av.textContent = String((u && u.name) || '用').charAt(0).toUpperCase();
  } catch { }
}

// ---------- 毛玻璃：模糊的壁纸对准面板在屏幕上的位置（和聚焦一样） ----------
async function buildVib(info) {
  if (!info || !info.dataUrl) { document.body.classList.remove('has-vib'); return; }
  try {
    const img = new Image();
    img.src = info.dataUrl;
    await img.decode();
    const W = screen.width || 1920, H = screen.height || 1080;
    const s = Math.max(W / img.width, H / img.height);
    const dw = img.width * s, dh = img.height * s;
    const ox = (W - dw) / 2, oy = (H - dh) / 2;
    const k = 0.2;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(W * k));
    c.height = Math.max(1, Math.round(H * k));
    const g = c.getContext('2d');
    g.filter = 'blur(7px) saturate(1.6)';
    g.drawImage(img, ox * k, oy * k, dw * k, dh * k);
    const st = document.body.style;
    st.setProperty('--vib-img', `url("${c.toDataURL('image/jpeg', 0.82)}")`);
    st.setProperty('--vib-w', `${W}px`);
    st.setProperty('--vib-h', `${H}px`);
    document.body.classList.add('has-vib');
    syncVib();
  } catch { document.body.classList.remove('has-vib'); }
}
function syncVib() {
  const p = $('panel');
  p.style.setProperty('--vx', `${Math.round(window.screenX - (screen.availLeft != null ? screen.availLeft : 0) + p.offsetLeft)}px`);
  p.style.setProperty('--vy', `${Math.round(window.screenY - (screen.availTop != null ? screen.availTop : 0) + p.offsetTop)}px`);
}

// ---------- 打开 / 关上 ----------
async function refreshData() {
  try { state = await ms.getState(); } catch { }
  try { recent = (await ms.startRecent()) || []; } catch { recent = []; }
  try { const f = await ms.listLocalFiles(); if (Array.isArray(f)) localFiles = f; } catch { }
  // Windows 没记最近打开的文件（隐私设置里关了）：用桌面 / 文档 / 下载里最近改过的文件
  // 快捷方式（.lnk / .url）是应用入口，不算「最近的文件」（以前推荐里一排「xxx.lnk」白纸图标）
  if (!recent.length) recent = localFiles.filter((f) => f && !f.isDir && f.mtime && !/\.(lnk|url)$/i.test(f.name || '')).map((f) => ({ name: f.name, path: f.path, mtime: typeof f.mtime === 'number' ? f.mtime : Date.parse(f.mtime) || 0 })).sort((a, b) => b.mtime - a.mtime).slice(0, 6);
  renderRecent();
  try {
    const list = await ms.listInstalledApps();
    if (Array.isArray(list) && list.length) apps = list;
  } catch { }
  renderPins();
  if (view === 'all') renderAll();
}
ms.onStartMenuOpen((m) => {
  // 从「开始」图标那边长出来（图标在面板外面时贴着面板边）
  const pad = (m && m.pad) || 60;
  const pw = $('panel').offsetWidth || 620;
  const ox = m && Number.isFinite(m.originX) ? Math.max(0, Math.min(pw, m.originX - pad)) : null;
  $('panel').style.setProperty('--ox', ox == null ? '50%' : `${Math.round(ox)}px`);
  mouseOnPanel = null;
  setMouseOnPanel(Boolean(m && m.mouseIn));
  hideMenu();
  $('q').value = '';
  setView('home');
  document.body.classList.remove('open', 'closing');
  syncVib();
  void $('panel').offsetWidth;
  requestAnimationFrame(() => {
    document.body.classList.add('open');
    $('q').focus();
  });
  refreshData();
});
ms.onStartMenuClose(() => {
  hideMenu();
  document.body.classList.remove('open');
  document.body.classList.add('closing');
});
ms.onStateUpdate && ms.onStateUpdate((st) => { state = st; if (document.body.classList.contains('open')) renderPins(); });
ms.onInstalledAppsUpdate && ms.onInstalledAppsUpdate((list) => { if (Array.isArray(list) && list.length) { apps = list; renderPins(); } });

(async function init() {
  try { document.body.classList.toggle('theme-light', (await ms.getResolvedTheme()) === 'light'); } catch { }
  ms.onThemeUpdate((t) => document.body.classList.toggle('theme-light', t === 'light'));
  if (ms.getWallpaper) ms.getWallpaper().then(buildVib).catch(() => { });
  if (ms.onWallpaperUpdate) ms.onWallpaperUpdate(buildVib);
  loadUser();
  refreshData();
})();
