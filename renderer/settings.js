let state = null;
let latestManifest = null;

const navItems = Array.from(document.querySelectorAll('.st-nav-item'));
const panes = document.querySelectorAll('.st-pane');
const titleEl = document.getElementById('st-main-title');
const bodyEl = document.getElementById('st-body');
const toolbarEl = document.getElementById('st-toolbar');
const btnBack = document.getElementById('nav-back');
const btnFwd = document.getElementById('nav-fwd');

const PANE_TITLES = {
  update: '软件更新',
  general: '通用',
  appearance: '外观',
  desktop: '桌面与程序坞',
  notif: '通知',
  shortcuts: '键盘快捷键',
  about: '关于本机',
};

// ── 面板切换 + 工具栏前进/后退（和 macOS 系统设置一样记历史） ──
let currentPane = 'update';
const history = ['update'];
let histIdx = 0;

function showPane(key) {
  if (!PANE_TITLES[key]) key = 'update';
  currentPane = key;
  navItems.forEach((n) => n.classList.toggle('active', !n.classList.contains('sb-account') && n.getAttribute('data-pane') === key));
  panes.forEach((p) => p.classList.toggle('active', p.id === `pane-${key}`));
  titleEl.textContent = PANE_TITLES[key];
  bodyEl.scrollTop = 0;
  toolbarEl.classList.remove('scrolled');
  btnBack.disabled = histIdx <= 0;
  btnFwd.disabled = histIdx >= history.length - 1;
}

function switchPane(key, record = true) {
  if (!PANE_TITLES[key]) key = 'update';
  closeMenu();
  if (record && key !== currentPane) {
    history.splice(histIdx + 1);
    history.push(key);
    histIdx = history.length - 1;
  }
  showPane(key);
}

btnBack.addEventListener('click', () => { if (histIdx > 0) { histIdx--; closeMenu(); showPane(history[histIdx]); } });
btnFwd.addEventListener('click', () => { if (histIdx < history.length - 1) { histIdx++; closeMenu(); showPane(history[histIdx]); } });

navItems.forEach((n) => n.addEventListener('click', () => {
  // 「Windows 设置」不是本窗口的面板：直接打开系统的设置应用
  if (n.getAttribute('data-action') === 'ms-settings') {
    window.macShell.launchTarget('ms-settings:');
    return;
  }
  switchPane(n.getAttribute('data-pane'));
}));

// 通用 →「退出 MacGlass…」（苹果菜单里已经去掉了，放在这里）
document.getElementById('btn-quit').addEventListener('click', () => window.macShell.quitApp());
// 公开发布的版本不带上传账号：按钮改成「导出诊断信息」，存到桌面，发给开发者
let diagUpload = true;
if (window.macShell.diagEnabled) {
  window.macShell.diagEnabled().then((on) => {
    diagUpload = Boolean(on);
    if (!on) {
      document.getElementById('btn-diag').textContent = '导出诊断信息';
      document.getElementById('diag-desc').textContent = '遇到问题时导出一个文件（放在桌面），发给开发者：程序坞、菜单栏、窗口的事件记录和显示器设置，以及屏幕最上面和最下面那一条（菜单栏和程序坞）的截图。不含文件内容，也不截屏幕中间。';
    }
  }).catch(() => { });
}
document.getElementById('btn-diag').addEventListener('click', async () => {
  const btn = document.getElementById('btn-diag');
  const desc = document.getElementById('diag-desc');
  const label = diagUpload ? '发送诊断信息' : '导出诊断信息';
  const fn = diagUpload ? window.macShell.sendDiagnostics : window.macShell.exportDiagnostics;
  if (!fn) return;
  btn.disabled = true;
  btn.textContent = diagUpload ? '正在发送…' : '正在导出…';
  const r = await fn().catch(() => null);
  btn.disabled = false;
  btn.textContent = label;
  if (diagUpload) desc.textContent = r && r.ok ? `已发送（${new Date().toLocaleTimeString()}）` : '发送失败，请检查网络后再试';
  else desc.textContent = r && r.ok ? `已保存到桌面：${r.path.split(/[\\/]/).pop()}，把这个文件发给开发者` : '导出失败';
});
document.querySelectorAll('[data-goto]').forEach((r) => r.addEventListener('click', () => switchPane(r.getAttribute('data-goto'))));

let scrollTimer = null;
bodyEl.addEventListener('scroll', () => {
  toolbarEl.classList.toggle('scrolled', bodyEl.scrollTop > 2);
  // macOS 浮动滚动条：滚动时出现，停下一会儿后淡出
  bodyEl.classList.add('scrolling');
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => bodyEl.classList.remove('scrolling'), 900);
});

// ── 红绿灯：关闭 / 最小化都是收起设置窗口；窗口失焦时变灰 ──
document.getElementById('st-close').addEventListener('click', () => window.macShell.hideSettings());
document.getElementById('st-min').addEventListener('click', () => window.macShell.hideSettings());
window.addEventListener('blur', () => { document.body.classList.add('blurred'); closeMenu(); });
window.addEventListener('focus', () => document.body.classList.remove('blurred'));

// ── 侧边栏搜索：按面板里的文字过滤 ──
const searchEl = document.getElementById('st-search');
const searchBox = document.getElementById('sb-search');
const emptyEl = document.getElementById('sb-empty');
function paneText(key) {
  const p = document.getElementById(`pane-${key}`);
  return `${PANE_TITLES[key] || ''} ${p ? p.textContent : ''}`.replace(/\s+/g, ' ').toLowerCase();
}
function applySearch() {
  const q = searchEl.value.trim().toLowerCase();
  searchBox.classList.toggle('has-text', Boolean(q));
  let shown = 0;
  navItems.forEach((n) => {
    const key = n.getAttribute('data-pane');
    const hay = `${n.textContent} ${n.getAttribute('data-search') || ''} ${paneText(key)}`.toLowerCase();
    const hit = !q || hay.includes(q);
    n.classList.toggle('hidden', !hit);
    if (hit) shown++;
  });
  document.querySelectorAll('.sb-sec').forEach((s) => {
    s.style.display = Array.from(s.querySelectorAll('.st-nav-item')).some((n) => !n.classList.contains('hidden')) ? '' : 'none';
  });
  emptyEl.classList.toggle('show', shown === 0);
}
searchEl.addEventListener('input', applySearch);
searchEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const first = navItems.find((n) => !n.classList.contains('hidden') && !n.classList.contains('sb-account') && n.getAttribute('data-pane')) || navItems.find((n) => !n.classList.contains('hidden'));
    if (first) first.click();
  } else if (e.key === 'Escape' && searchEl.value) {
    e.stopPropagation();
    searchEl.value = '';
    applySearch();
  }
});
document.getElementById('st-search-clear').addEventListener('click', (e) => {
  e.preventDefault();
  searchEl.value = '';
  applySearch();
  searchEl.focus();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (openMenu) { closeMenu(); return; }
    if (e.target === searchEl && searchEl.value) return;
    window.macShell.hideSettings();
    return;
  }
  if (e.ctrlKey && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); searchEl.focus(); searchEl.select(); }
  if (e.ctrlKey && (e.key === 'w' || e.key === 'W')) { e.preventDefault(); window.macShell.hideSettings(); }
  if (e.ctrlKey && e.key === '[') btnBack.click();
  if (e.ctrlKey && e.key === ']') btnFwd.click();
});

// ── macOS 弹出式菜单（选中项盖在按钮上，和系统一样） ──
let openMenu = null;
function closeMenu() {
  if (!openMenu) return;
  openMenu.btn.classList.remove('open');
  openMenu.el.remove();
  openMenu = null;
}

function showPopupMenu(btn, options, current, onPick) {
  closeMenu();
  const win = document.getElementById('st-window');
  const menu = document.createElement('div');
  menu.className = 'mac-menu';
  let hl = Math.max(0, options.findIndex((o) => o.value === current));
  const items = options.map((o, i) => {
    const it = document.createElement('div');
    it.className = `mac-menu-item${o.value === current ? ' checked' : ''}`;
    it.innerHTML = '<span class="chk"><svg viewBox="0 0 10 10"><use href="#i-check"/></svg></span><span class="t"></span>';
    it.querySelector('.t').textContent = o.label;
    it.addEventListener('mouseenter', () => setHl(i));
    it.addEventListener('mouseup', () => pick(i));
    it.addEventListener('click', () => pick(i));
    menu.appendChild(it);
    return it;
  });
  function setHl(i) {
    hl = i;
    items.forEach((it, k) => it.classList.toggle('hl', k === i));
  }
  let picked = false;
  function pick(i) {
    if (picked) return;
    picked = true;
    // macOS 选中后菜单项会闪一下再收起
    const it = items[i];
    it.classList.remove('hl');
    setTimeout(() => it.classList.add('hl'), 60);
    setTimeout(() => {
      menu.classList.add('closing');
      setTimeout(() => { if (openMenu && openMenu.el === menu) closeMenu(); }, 160);
      onPick(options[i].value);
    }, 130);
  }
  win.appendChild(menu);
  const wr = win.getBoundingClientRect();
  const br = btn.getBoundingClientRect();
  const mw = Math.max(menu.offsetWidth, br.width + 24);
  menu.style.minWidth = `${mw}px`;
  const firstItem = items[0].getBoundingClientRect();
  const itemH = firstItem.height || 24;
  const selIdx = Math.max(0, options.findIndex((o) => o.value === current));
  // 让选中项的文字和按钮文字重合
  let top = br.top - wr.top + (br.height - itemH) / 2 - 5 - selIdx * itemH;
  // 菜单内边距 5 + 项内边距 6 + 勾选列 14 + 间距 4 = 29；按钮文字左边距 9
  let left = br.left - wr.left + 9 - 29;
  const mh = menu.offsetHeight;
  top = Math.max(8, Math.min(top, wr.height - mh - 8));
  left = Math.max(8, Math.min(left, wr.width - mw - 8));
  menu.style.top = `${top}px`;
  menu.style.left = `${left}px`;
  btn.classList.add('open');
  openMenu = {
    el: menu,
    btn,
    key(e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setHl(Math.min(items.length - 1, hl + 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setHl(Math.max(0, hl - 1)); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(hl); }
    },
  };
}
document.addEventListener('keydown', (e) => { if (openMenu) openMenu.key(e); }, true);
document.addEventListener('mousedown', (e) => {
  if (openMenu && !openMenu.el.contains(e.target) && !openMenu.btn.contains(e.target)) closeMenu();
});
bodyEl.addEventListener('scroll', closeMenu);

const MINFX_OPTIONS = [
  { value: 'genie', label: '神奇效果' },
  { value: 'scale', label: '缩放效果' },
  { value: 'none', label: '不用动画' },
];
const popMinfx = document.getElementById('pop-minfx');
popMinfx.addEventListener('mousedown', (e) => {
  e.preventDefault();
  if (openMenu && openMenu.btn === popMinfx) { closeMenu(); return; }
  const cur = (state && state.settings && state.settings.minimizeEffect) || 'genie';
  showPopupMenu(popMinfx, MINFX_OPTIONS, cur, (v) => {
    popMinfx.querySelector('.pop-text').textContent = (MINFX_OPTIONS.find((o) => o.value === v) || MINFX_OPTIONS[0]).label;
    window.macShell.updateSettings({ minimizeEffect: v });
  });
});

// 程序坞大小
const DOCKSCALE_OPTIONS = [
  { value: '0.8', label: '小' },
  { value: '1', label: '中' },
  { value: '1.2', label: '大' },
  { value: '1.4', label: '特大' },
];
function nearestOption(opts, v) {
  let best = opts[0];
  for (const o of opts) if (Math.abs(Number(o.value) - v) < Math.abs(Number(best.value) - v)) best = o;
  return best;
}
const popDockScale = document.getElementById('pop-dockscale');
popDockScale.addEventListener('mousedown', (e) => {
  e.preventDefault();
  if (openMenu && openMenu.btn === popDockScale) { closeMenu(); return; }
  const s = (state && state.settings) || {};
  const cur = nearestOption(DOCKSCALE_OPTIONS, Number(s.dockScale) || 1).value;
  showPopupMenu(popDockScale, DOCKSCALE_OPTIONS, cur, (v) => {
    popDockScale.querySelector('.pop-text').textContent = nearestOption(DOCKSCALE_OPTIONS, Number(v)).label;
    window.macShell.updateSettings({ dockScale: Number(v) });
  });
});

// 桌面图标排在哪
const DESKICON_OPTIONS = [
  { value: 'mac', label: '右上角' },
  { value: 'win', label: '左上角' },
];
const popDeskIcons = document.getElementById('pop-deskicons');
popDeskIcons.addEventListener('mousedown', (e) => {
  e.preventDefault();
  if (openMenu && openMenu.btn === popDeskIcons) { closeMenu(); return; }
  const s = (state && state.settings) || {};
  const cur = s.macDesktopIcons === false ? 'win' : 'mac';
  showPopupMenu(popDeskIcons, DESKICON_OPTIONS, cur, (v) => {
    popDeskIcons.querySelector('.pop-text').textContent = (DESKICON_OPTIONS.find((o) => o.value === v) || DESKICON_OPTIONS[0]).label;
    if (window.macShell.arrangeDesktop) window.macShell.arrangeDesktop(v);
  });
});

// 程序坞自动隐藏：鼠标离开后等多久收起
const HIDEDELAY_OPTIONS = [
  { value: '0', label: '立即' },
  { value: '0.5', label: '0.5 秒' },
  { value: '1', label: '1 秒' },
  { value: '2', label: '2 秒' },
  { value: '3', label: '3 秒' },
  { value: '5', label: '5 秒' },
];
const popHideDelay = document.getElementById('pop-hidedelay');
popHideDelay.addEventListener('mousedown', (e) => {
  e.preventDefault();
  if (openMenu && openMenu.btn === popHideDelay) { closeMenu(); return; }
  const s = (state && state.settings) || {};
  const cur = String(s.dockHideDelay == null ? 1 : s.dockHideDelay);
  showPopupMenu(popHideDelay, HIDEDELAY_OPTIONS, cur, (v) => {
    popHideDelay.querySelector('.pop-text').textContent = (HIDEDELAY_OPTIONS.find((o) => o.value === v) || HIDEDELAY_OPTIONS[2]).label;
    window.macShell.updateSettings({ dockHideDelay: Number(v) });
  });
});

// ── 设置值渲染 ──
function renderState() {
  if (!state) return;
  const s = state.settings || {};

  document.getElementById('sw-auto-check').classList.toggle('on', s.autoCheckUpdates !== false);
  document.getElementById('sw-taskbar').classList.toggle('on', Boolean(s.hideWindowsTaskbar));
  document.getElementById('sw-autostart').classList.toggle('on', Boolean(s.autoStart));
  document.getElementById('sw-highprio').classList.toggle('on', s.highPriority !== false);
  document.getElementById('sw-autohide').classList.toggle('on', s.dockAutoHide === true);
  const hd = HIDEDELAY_OPTIONS.find((o) => o.value === String(s.dockHideDelay == null ? 1 : s.dockHideDelay)) || HIDEDELAY_OPTIONS[2];
  popHideDelay.querySelector('.pop-text').textContent = hd.label;
  document.getElementById('row-hidedelay').style.opacity = s.dockAutoHide === true ? '' : '0.45';
  popDockScale.querySelector('.pop-text').textContent = nearestOption(DOCKSCALE_OPTIONS, Number(s.dockScale) || 1).label;
  popDeskIcons.querySelector('.pop-text').textContent = s.macDesktopIcons === false ? '左上角' : '右上角';
  document.getElementById('sw-reducemotion').classList.toggle('on', s.reduceMotion === true);
  document.getElementById('sw-swipe').classList.toggle('on', s.swipeSpaces !== false);
  document.getElementById('sw-island').classList.toggle('on', s.islandEnabled !== false);
  document.getElementById('sw-islpeek').classList.toggle('on', s.islandSongPeek !== false);
  document.getElementById('sw-islmsg').classList.toggle('on', s.islandMsgHint !== false);
  document.getElementById('sw-islkeys').classList.toggle('on', s.islandKeyHint !== false);
  document.getElementById('sw-islnet').classList.toggle('on', s.islandNetHint !== false);
  document.getElementById('sw-islwheel').classList.toggle('on', s.islandWheel !== false);
  document.getElementById('sw-islbatt').classList.toggle('on', s.islandBattery !== false);
  ['sw-islpeek', 'sw-islwheel', 'sw-islbatt'].forEach((id) => { const r = document.getElementById(id).closest('.st-row'); r.style.opacity = s.islandEnabled === false ? '0.45' : ''; });
  document.getElementById('sw-mag').classList.toggle('on', s.dockMagnification !== false);
  document.getElementById('sw-ql').classList.toggle('on', s.quickLookEnabled !== false);
  document.getElementById('sw-wallreveal').classList.toggle('on', s.clickWallpaperReveal !== false);
  document.getElementById('sw-maxcover').classList.toggle('on', s.maximizeCoversMenubar !== false);
  document.getElementById('sw-deskmenu').classList.toggle('on', s.desktopMacMenu !== false);
  document.getElementById('sw-hc').classList.toggle('on', s.hotCornersEnabled !== false);
  document.getElementById('sw-fsauto').classList.toggle('on', s.fullscreenAutoHide !== false);
  document.getElementById('sw-clip').classList.toggle('on', Boolean(s.clipboardEnabled));
  document.getElementById('sw-traycolor').classList.toggle('on', Boolean(s.menubarTrayColor));
  document.getElementById('sw-stage').classList.toggle('on', Boolean(s.stageManagerEnabled));
  document.getElementById('sw-tl').classList.toggle('on', Boolean(s.trafficLightsEnabled));
  document.getElementById('sw-widgets').classList.toggle('on', Boolean(s.widgetsEnabled));
  document.getElementById('sw-mackbd').classList.toggle('on', s.macKeyboard !== false);
  document.getElementById('sw-macnotif').classList.toggle('on', s.macStyleNotifications !== false);
  document.getElementById('sw-dnd').classList.toggle('on', Boolean(s.doNotDisturb));

  const fx = MINFX_OPTIONS.find((o) => o.value === s.minimizeEffect) || MINFX_OPTIONS[0];
  popMinfx.querySelector('.pop-text').textContent = fx.label;

  const tm = s.themeMode || 'dark';
  document.querySelectorAll('.appear-opt').forEach((o) => o.classList.toggle('sel', o.getAttribute('data-mode') === tm));
}

// 开关：点一下先在界面上翻转（和 macOS 一样立刻有反馈），再等主进程回传的 state 校正
function bindSwitch(id, key, opts = {}) {
  const el = document.getElementById(id);
  el.addEventListener('click', async () => {
    const s = (state && state.settings) || {};
    const cur = opts.defaultOn ? s[key] !== false : Boolean(s[key]);
    el.classList.toggle('on', !cur);
    if (opts.isTaskbar) await window.macShell.toggleTaskbar(!cur);
    else await window.macShell.updateSettings({ [key]: !cur });
  });
}

bindSwitch('sw-auto-check', 'autoCheckUpdates', { defaultOn: true });
bindSwitch('sw-taskbar', 'hideWindowsTaskbar', { isTaskbar: true });
bindSwitch('sw-autostart', 'autoStart');
bindSwitch('sw-highprio', 'highPriority', { defaultOn: true });
bindSwitch('sw-autohide', 'dockAutoHide');
bindSwitch('sw-reducemotion', 'reduceMotion');
bindSwitch('sw-swipe', 'swipeSpaces', { defaultOn: true });
bindSwitch('sw-island', 'islandEnabled', { defaultOn: true });
bindSwitch('sw-islpeek', 'islandSongPeek', { defaultOn: true });
bindSwitch('sw-islmsg', 'islandMsgHint', { defaultOn: true });
bindSwitch('sw-islkeys', 'islandKeyHint', { defaultOn: true });
bindSwitch('sw-islnet', 'islandNetHint', { defaultOn: true });
bindSwitch('sw-islwheel', 'islandWheel', { defaultOn: true });
bindSwitch('sw-islbatt', 'islandBattery', { defaultOn: true });
bindSwitch('sw-mag', 'dockMagnification', { defaultOn: true });
bindSwitch('sw-ql', 'quickLookEnabled', { defaultOn: true });
bindSwitch('sw-wallreveal', 'clickWallpaperReveal', { defaultOn: true });
bindSwitch('sw-maxcover', 'maximizeCoversMenubar', { defaultOn: true });
bindSwitch('sw-deskmenu', 'desktopMacMenu', { defaultOn: true });
bindSwitch('sw-hc', 'hotCornersEnabled', { defaultOn: true });
bindSwitch('sw-fsauto', 'fullscreenAutoHide', { defaultOn: true });
bindSwitch('sw-clip', 'clipboardEnabled');
bindSwitch('sw-traycolor', 'menubarTrayColor');
bindSwitch('sw-stage', 'stageManagerEnabled');
bindSwitch('sw-tl', 'trafficLightsEnabled');
bindSwitch('sw-widgets', 'widgetsEnabled');
bindSwitch('sw-mackbd', 'macKeyboard', { defaultOn: true });
bindSwitch('sw-macnotif', 'macStyleNotifications', { defaultOn: true });
bindSwitch('sw-dnd', 'doNotDisturb');
document.getElementById('btn-win-notif').addEventListener('click', () => window.macShell.launchTarget('ms-settings:notifications'));
// 桌面与程序坞 →「编辑小组件…」：打开桌面上的小组件库（没开小组件会先打开）
document.getElementById('btn-edit-widgets').addEventListener('click', () => {
  if (typeof window.macShell.editWidgets === 'function') window.macShell.editWidgets();
});

document.querySelectorAll('.appear-opt').forEach((o) => {
  o.addEventListener('click', async () => {
    const mode = o.getAttribute('data-mode');
    document.querySelectorAll('.appear-opt').forEach((x) => x.classList.toggle('sel', x === o));
    if (state && state.settings) state.settings.themeMode = mode;
    // 本窗口先换上（不等主进程广播），自动模式按主进程解析出来的结果
    if (mode !== 'auto') document.body.classList.toggle('theme-light', mode === 'light');
    await window.macShell.updateSettings({ themeMode: mode });
    if (mode === 'auto') {
      try {
        const t = await window.macShell.getResolvedTheme();
        document.body.classList.toggle('theme-light', t === 'light');
      } catch {}
    }
  });
});

// ── 软件更新 ──
const statusEl = document.getElementById('upd-status-text');
const heroEl = document.getElementById('upd-hero');
const notesEl = document.getElementById('upd-notes');
const notesTextEl = document.getElementById('upd-notes-text');
const progWrap = document.getElementById('upd-prog-wrap');
const progFill = document.getElementById('upd-prog-fill');
const btnCheck = document.getElementById('btn-check-upd');
const btnApply = document.getElementById('btn-apply-upd');
const badgeEl = document.getElementById('nav-upd-badge');
const lastCheckEl = document.getElementById('upd-last-check');

let updating = false;

function renderLastCheck() {
  const ts = Number(localStorage.getItem('mg-last-update-check') || 0);
  if (!ts) { lastCheckEl.textContent = ''; return; }
  const d = new Date(ts);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  lastCheckEl.textContent = `上次检查：${sameDay ? '今天' : `${d.getMonth() + 1}月${d.getDate()}日`} ${hm}`;
}

async function runCheck() {
  if (updating) return;
  btnCheck.disabled = true;
  heroEl.classList.add('checking');
  statusEl.textContent = '正在检查更新…';
  notesEl.classList.remove('show');
  btnApply.style.display = 'none';
  progWrap.classList.remove('show');

  let res = null;
  try { res = await window.macShell.checkForUpdates(); } catch (e) { res = { ok: false, error: e && e.message }; }
  btnCheck.disabled = false;
  heroEl.classList.remove('checking');

  if (!res || !res.ok) {
    statusEl.textContent = `无法检查更新：${(res && res.error) || '未知错误'}`;
    return;
  }
  localStorage.setItem('mg-last-update-check', String(Date.now()));
  renderLastCheck();
  if (res.hasUpdate && res.manifest) {
    latestManifest = res.manifest;
    badgeEl.classList.add('show');
    const size = res.manifest.size ? ` · ${(res.manifest.size / 1024 / 1024).toFixed(1)} MB` : '';
    document.getElementById('upd-ver-title').textContent = `MacGlass ${res.manifest.version}`;
    statusEl.textContent = `有可用更新${size}（当前 ${res.currentVersion}）`;
    notesTextEl.textContent = res.manifest.notes || '';
    notesEl.classList.toggle('show', Boolean(res.manifest.notes));
    btnApply.textContent = '立即更新';
    btnApply.disabled = false;
    btnApply.style.display = 'inline-block';
  } else {
    latestManifest = null;
    badgeEl.classList.remove('show');
    document.getElementById('upd-ver-title').textContent = `MacGlass ${res.currentVersion}`;
    statusEl.textContent = 'MacGlass 已是最新版本';
  }
}

btnCheck.addEventListener('click', runCheck);

btnApply.addEventListener('click', async () => {
  if (!latestManifest || updating) return;
  updating = true;
  btnApply.disabled = true;
  btnCheck.disabled = true;
  btnApply.textContent = '正在更新…';
  progWrap.classList.add('show');
  progFill.style.width = '3%';
  statusEl.textContent = `正在下载 MacGlass ${latestManifest.version}…`;

  let res = null;
  try { res = await window.macShell.downloadAndApplyUpdate(latestManifest); } catch (e) { res = { ok: false, error: e && e.message }; }
  if (!res || !res.ok) {
    updating = false;
    btnApply.disabled = false;
    btnCheck.disabled = false;
    btnApply.textContent = '再试一次';
    progWrap.classList.remove('show');
    statusEl.textContent = `更新失败：${(res && res.error) || '下载中断'}`;
  } else {
    progFill.style.width = '100%';
    statusEl.textContent = `已装好 ${res.version}，MacGlass 正在重新打开…`;
  }
});

window.macShell.onUpdateProgress((p) => {
  if (!p) return;
  progWrap.classList.add('show');
  progFill.style.width = `${p.percent || 0}%`;
  if (p.stage === 'downloading') {
    const mb = p.totalBytes ? ` · ${(p.received / 1024 / 1024).toFixed(1)} / ${(p.totalBytes / 1024 / 1024).toFixed(1)} MB` : '';
    statusEl.textContent = `正在下载 ${p.percent || 0}%${mb}`;
  } else if (p.stage === 'verified' || p.stage === 'installing') {
    statusEl.textContent = '下载完成，正在安装…';
  } else if (p.stage === 'restarting') {
    statusEl.textContent = `已装好 ${p.version || ''}，MacGlass 正在重新打开…`;
  }
});

window.macShell.onSettingsOpen((pane) => {
  if (pane) switchPane(pane);
});

function prettyOs(v) {
  const m = /NT\s+(\d+)\.(\d+)\.(\d+)/.exec(v || '');
  if (!m) return v || 'Windows';
  const build = Number(m[3]);
  if (m[1] === '10') return `${build >= 22000 ? 'Windows 11' : 'Windows 10'}（版本 ${build}）`;
  return v;
}

async function init() {
  showPane(currentPane);
  state = await window.macShell.getState();
  renderState();
  renderLastCheck();

  const ver = await window.macShell.getAppVersion();
  document.getElementById('st-ver-side').textContent = `版本 ${ver}`;
  document.getElementById('upd-ver-title').textContent = `MacGlass ${ver}`;
  document.getElementById('st-about-ver').textContent = ver;
  document.getElementById('st-about-sub').textContent = `MacGlass ${ver}`;

  const t = await window.macShell.getResolvedTheme();
  document.body.classList.toggle('theme-light', t === 'light');
  window.macShell.onThemeUpdate((theme) => document.body.classList.toggle('theme-light', theme === 'light'));
  window.macShell.onStateUpdate((st) => {
    state = st;
    renderState();
  });

  let info = null;
  try { info = await window.macShell.getAboutInfo(); } catch { info = null; }
  if (info) {
    document.getElementById('st-about-title').textContent = info.machineName || 'Windows PC';
    document.getElementById('st-about-name').textContent = info.machineName || '--';
    document.getElementById('st-about-hw').textContent = info.cpuCount ? `${info.cpuCount} 个逻辑处理器` : '--';
    document.getElementById('st-about-ram').textContent = info.totalRamGb ? `${Math.round(info.totalRamGb)} GB` : '--';
    document.getElementById('st-about-res').textContent = info.resolution || '--';
    document.getElementById('st-about-os').textContent = prettyOs(info.osVersion);
  } else {
    document.getElementById('st-about-hw').textContent = '--';
  }
}

init();
