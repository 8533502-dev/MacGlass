// 强制退出应用程序（macOS 样式）
// ↑↓ 选择 · Enter / 双击 / 「强制退出」→ 确认后结束进程 · Esc 关闭（确认框里 Esc = 取消）· F5 刷新；窗口在前台时每 5 秒自动刷新
const listEl = document.getElementById('fq-list');
const killBtn = document.getElementById('fq-kill');
const sheetBg = document.getElementById('fq-sheet-bg');
const sheetIcon = document.getElementById('fq-sheet-icon');
const sheetTitle = document.getElementById('fq-sheet-title');
const sheetOk = document.getElementById('fq-sheet-ok');
let apps = [];
let selectedIdx = 0;
let refreshTimer = null;

const keyOf = (a) => (a && (a.processName || a.name) || '').toLowerCase();
const isExplorer = (a) => keyOf(a) === 'explorer';

function fillIcon(box, app, size) {
  box.className = 'fq-ico letter';
  box.innerHTML = '';
  const letter = document.createElement('span');
  letter.textContent = String(app.name || '?').trim().slice(0, 1).toUpperCase();
  box.appendChild(letter);
  const src = app.iconDataUrl || (app.iconPath ? window.macShell.fileUrl(app.iconPath) : '');
  if (!src) return;
  const img = new Image();
  img.onload = () => {
    box.classList.remove('letter');
    box.innerHTML = '';
    // macOS 风格的大图标直接放；Windows 的小 exe 图标在大尺寸（提示框）里垫圆角方块
    box.classList.toggle('plate', img.naturalWidth < 96 && size > 24);
    box.appendChild(img);
  };
  img.src = src;
}

function render() {
  listEl.innerHTML = '';
  if (apps.length === 0) {
    listEl.innerHTML = '<div class="fq-empty">没有正在运行的应用</div>';
    syncButton();
    return;
  }
  apps.forEach((app, idx) => {
    const row = document.createElement('div');
    row.className = 'fq-row' + (idx === selectedIdx ? ' selected' : '');
    const ico = document.createElement('div');
    fillIcon(ico, app, 20);
    const name = document.createElement('span');
    name.className = 'fq-row-name';
    name.textContent = app.name;
    if (app.isHung) {
      const hung = document.createElement('span');
      hung.className = 'fq-hung';
      hung.textContent = '（未响应）';
      name.appendChild(hung);
    }
    row.appendChild(ico);
    row.appendChild(name);
    row.addEventListener('mousedown', () => {
      selectedIdx = idx;
      syncSelected();
    });
    row.addEventListener('dblclick', () => askKill());
    listEl.appendChild(row);
  });
  syncButton();
}

function syncButton() {
  const cur = apps[selectedIdx];
  killBtn.disabled = !cur;
  killBtn.textContent = cur && isExplorer(cur) ? '重新开启' : '强制退出';
}

function syncSelected() {
  listEl.querySelectorAll('.fq-row').forEach((r, i) => {
    const active = i === selectedIdx;
    r.classList.toggle('selected', active);
    if (active) r.scrollIntoView({ block: 'nearest' });
  });
  syncButton();
}

async function refreshList() {
  let wins = [];
  let trays = [];
  try {
    const [rw, rt] = await Promise.allSettled([
      window.macShell.listWindows(),
      window.macShell.listTrayApps(),
    ]);
    wins = rw.status === 'fulfilled' && Array.isArray(rw.value) ? rw.value : [];
    trays = rt.status === 'fulfilled' && Array.isArray(rt.value) ? rt.value : [];
  } catch { }
  const prevKey = keyOf(apps[selectedIdx]);
  const map = new Map();
  (wins || []).forEach((w) => {
    const key = (w.processName || '').toLowerCase();
    if (!key) return;
    const hit = map.get(key);
    if (hit) {
      if (w.isHung) hit.isHung = true;
      return;
    }
    map.set(key, {
      name: w.appName || w.processName, processName: w.processName, title: w.title, pid: w.pid, hwnd: w.hwnd,
      iconPath: w.iconPath, iconDataUrl: w.iconDataUrl, isHung: Boolean(w.isHung),
    });
  });
  (trays || []).forEach((t) => {
    const key = (t.processName || '').toLowerCase();
    if (!key || map.has(key)) return;
    map.set(key, { name: t.name || t.processName, processName: t.processName, pid: t.pid, hwnd: t.hwnd, iconPath: t.iconPath, iconDataUrl: t.iconDataUrl });
  });
  apps = Array.from(map.values());
  const keep = prevKey ? apps.findIndex((a) => keyOf(a) === prevKey) : -1;
  if (keep >= 0) selectedIdx = keep;
  if (selectedIdx >= apps.length) selectedIdx = Math.max(0, apps.length - 1);
  if (!sheetBg.classList.contains('show')) render();
}

// ---------- 确认 ----------
function askKill() {
  const target = apps[selectedIdx];
  if (!target) return;
  fillIcon(sheetIcon, target, 56);
  const restart = isExplorer(target);
  sheetTitle.textContent = restart ? `你要重新开启“${target.name}”吗？` : `你要强制“${target.name}”退出吗？`;
  sheetOk.textContent = restart ? '重新开启' : '强制退出';
  sheetBg.classList.add('show');
  sheetOk.focus();
}
function closeSheet() {
  sheetBg.classList.remove('show');
  listEl.focus();
}

async function killSelected() {
  const target = apps[selectedIdx];
  closeSheet();
  if (!target) return;
  try {
    if (target.pid) {
      await window.macShell.killPid(target.pid);
    } else if (target.hwnd) {
      await window.macShell.closeWindow(target.hwnd);
    }
  } catch { }
  const idx = apps.indexOf(target);
  if (idx >= 0) apps.splice(idx, 1);
  if (selectedIdx >= apps.length) selectedIdx = Math.max(0, apps.length - 1);
  render();
  setTimeout(refreshList, 900);
}

document.getElementById('fq-close-dot').addEventListener('click', () => window.macShell.hideForceQuit());
killBtn.addEventListener('click', askKill);
sheetOk.addEventListener('click', killSelected);
document.getElementById('fq-sheet-cancel').addEventListener('click', closeSheet);
sheetBg.addEventListener('mousedown', (e) => { if (e.target === sheetBg) closeSheet(); });

document.addEventListener('keydown', (e) => {
  const sheetOpen = sheetBg.classList.contains('show');
  if (e.key === 'Escape') {
    e.preventDefault();
    if (sheetOpen) closeSheet();
    else window.macShell.hideForceQuit();
    return;
  }
  if (sheetOpen) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (document.activeElement && document.activeElement.id === 'fq-sheet-cancel') closeSheet();
      else killSelected();
    }
    return;
  }
  if (e.key === 'ArrowDown' && apps.length) {
    e.preventDefault();
    selectedIdx = Math.min(apps.length - 1, selectedIdx + 1);
    syncSelected();
  } else if (e.key === 'ArrowUp' && apps.length) {
    e.preventDefault();
    selectedIdx = Math.max(0, selectedIdx - 1);
    syncSelected();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    askKill();
  } else if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && (e.key === 'r' || e.key === 'R'))) {
    e.preventDefault();
    refreshList();
  } else if ((e.ctrlKey || e.metaKey) && (e.key === 'w' || e.key === 'W')) {
    e.preventDefault();
    window.macShell.hideForceQuit();
  }
});

function startAutoRefresh() {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => {
    if (document.hasFocus()) refreshList();
  }, 5000);
}
window.addEventListener('focus', () => refreshList());

window.macShell.onForceQuitOpen(() => {
  selectedIdx = 0;
  apps = [];
  closeSheet();
  render();
  refreshList();
  startAutoRefresh();
});

window.macShell.onThemeUpdate((t) => document.body.classList.toggle('theme-light', t === 'light'));
window.macShell.getResolvedTheme().then((t) => document.body.classList.toggle('theme-light', t === 'light'));
syncButton();
