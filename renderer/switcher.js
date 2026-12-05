// 应用切换器（macOS ⌘Tab 样式）
// 按住 Alt 连按 Tab（或 `）往后选，松开 Alt 就切过去；← → / Tab / Shift+Tab 选择，Enter 切换，Q 退出所选应用，H 隐藏，Esc 取消
const hudEl = document.getElementById('sw-hud');
const listEl = document.getElementById('sw-list');
const nameEl = document.getElementById('sw-name');
let apps = [];
let selectedIdx = 0;

function displayName(app) {
  return app.appName || app.name || app.processName || app.title || '应用';
}

// 图标大小跟着窗口走：窗口越大图标越大（最大 112），应用多了就缩小，和 macOS 一样整条都放得下
function layout() {
  const W = window.innerWidth - 84; // 减掉四周给阴影留的 52 / 40
  const H = window.innerHeight - 68;
  const n = Math.max(1, apps.length);
  // HUD 高度 ≈ 图标 × (0.12 + 1.2 + 0.12) + 22；宽度 ≈ 图标 × (1.24 × n + 0.2)
  const byH = (H - 22) / 1.44;
  const byW = W / (1.24 * n + 0.2);
  const icon = Math.round(Math.max(40, Math.min(112, byH, byW)));
  document.body.style.setProperty('--sw-icon', `${icon}px`);
}

function setBitmap(box, url) {
  const img = new Image();
  img.onload = () => {
    box.classList.remove('letter');
    box.textContent = '';
    box.classList.toggle('plate', img.naturalWidth < 96);
    box.appendChild(img);
  };
  img.src = url;
}

function render() {
  layout();
  listEl.innerHTML = '';
  if (apps.length === 0) {
    listEl.innerHTML = '<div class="sw-empty">没有打开的应用</div>';
    nameEl.textContent = '';
    return;
  }
  apps.forEach((app, idx) => {
    const el = document.createElement('div');
    el.className = 'sw-item' + (idx === selectedIdx ? ' selected' : '');
    const icon = document.createElement('div');
    icon.className = 'sw-icon letter';
    const letter = document.createElement('span');
    letter.textContent = displayName(app).trim().slice(0, 1).toUpperCase();
    icon.appendChild(letter);
    const src = app.iconDataUrl || (app.iconPath ? window.macShell.fileUrl(app.iconPath) : '');
    if (src) setBitmap(icon, src);
    el.appendChild(icon);
    el.addEventListener('mousemove', () => {
      if (selectedIdx !== idx) {
        selectedIdx = idx;
        syncSelected();
      }
    });
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedIdx = idx;
      activateSelected();
    });
    listEl.appendChild(el);
  });
  syncSelected();
}

function syncSelected() {
  const nodes = listEl.querySelectorAll('.sw-item');
  nodes.forEach((n, i) => n.classList.toggle('selected', i === selectedIdx));
  const cur = nodes[selectedIdx];
  const app = apps[selectedIdx];
  nameEl.textContent = app ? displayName(app) : '';
  if (cur) {
    // 名字居中写在选中图标正下方（不超出 HUD 左右边）
    const hud = hudEl.getBoundingClientRect();
    const r = cur.getBoundingClientRect();
    const half = Math.min(nameEl.offsetWidth, 260) / 2;
    let cx = r.left + r.width / 2 - hud.left;
    cx = Math.max(half + 10, Math.min(hud.width - half - 10, cx));
    nameEl.style.left = `${cx}px`;
  }
}

function step(delta) {
  if (!apps.length) return;
  selectedIdx = (selectedIdx + delta + apps.length) % apps.length;
  syncSelected();
}

function activateSelected() {
  const target = apps[selectedIdx];
  window.macShell.hideSwitcher();
  if (target) window.macShell.focusWindow(target.hwnd);
}

async function quitSelected() {
  const target = apps[selectedIdx];
  if (!target) return;
  await window.macShell.closeWindow(target.hwnd);
  apps.splice(selectedIdx, 1);
  if (selectedIdx >= apps.length) selectedIdx = Math.max(0, apps.length - 1);
  render();
  if (apps.length === 0) window.macShell.hideSwitcher();
}

// 滚轮在图标间移动选中
listEl.addEventListener('wheel', (e) => {
  e.preventDefault();
  const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
  if (Math.abs(delta) < 4) return;
  step(delta > 0 ? 1 : -1);
}, { passive: false });

// 点 HUD 外面的透明区域：取消
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('.sw-hud')) window.macShell.hideSwitcher();
});

document.addEventListener('keydown', async (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    window.macShell.hideSwitcher();
  } else if (e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey) || (e.key === '`' && !e.shiftKey)) {
    e.preventDefault();
    step(1);
  } else if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey) || e.key === '~' || (e.key === '`' && e.shiftKey)) {
    e.preventDefault();
    step(-1);
  } else if (e.key === 'Home') {
    e.preventDefault();
    selectedIdx = 0;
    syncSelected();
  } else if (e.key === 'End') {
    e.preventDefault();
    selectedIdx = Math.max(0, apps.length - 1);
    syncSelected();
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    activateSelected();
  } else if (e.key === 'q' || e.key === 'Q') {
    e.preventDefault();
    quitSelected();
  } else if (e.key === 'h' || e.key === 'H') {
    e.preventDefault();
    const target = apps[selectedIdx];
    if (target) {
      await window.macShell.minimizeWindow(target.hwnd);
      window.macShell.hideSwitcher();
    }
  }
});

// macOS：松开 ⌘ 就切到选中的应用（快速按一下 = 切回上一个应用）。这里对应松开 Alt。
// 窗口拿到焦点前就松开了的话收不到这个 keyup，HUD 会留着，用 Enter / 点击切换
document.addEventListener('keyup', (e) => {
  if (e.key !== 'Alt') return;
  e.preventDefault();
  if (!apps.length) return;
  activateSelected();
});

window.addEventListener('resize', () => {
  layout();
  syncSelected();
});

window.macShell.onSwitcherOpen((payload) => {
  if (payload && payload.stepOnly && apps.length > 0) {
    step(1);
    return;
  }
  apps = (payload && payload.apps) || [];
  selectedIdx = payload && Number.isInteger(payload.selected) ? Math.min(payload.selected, Math.max(0, apps.length - 1)) : apps.length > 1 ? 1 : 0;
  hudEl.style.animation = 'none';
  void hudEl.offsetWidth;
  hudEl.style.animation = '';
  render();
  // 键盘钩子打开的：画好这一帧再显示（不闪上一次的内容）
  if (payload && payload.ready) requestAnimationFrame(() => window.macShell.switcherReady());
});

// ⌘Tab 时窗口不拿焦点，按键由键盘钩子转过来
if (window.macShell.onSwitcherCmd) window.macShell.onSwitcherCmd((m) => {
  if (!m) return;
  if (m.cmd === 'step') step(m.d || 1);
  else if (m.cmd === 'commit') { if (apps.length) activateSelected(); else window.macShell.hideSwitcher(); }
  else if (m.cmd === 'cancel') window.macShell.hideSwitcher();
  else if (m.cmd === 'quit') quitSelected();
});

window.macShell.onThemeUpdate((t) => document.body.classList.toggle('theme-light', t === 'light'));
window.macShell.getResolvedTheme().then((t) => document.body.classList.toggle('theme-light', t === 'light'));


// 自检：切换器开着、15 秒没任何动作又不在前台（松开 Alt 的消息丢了），自己收起
let swLastAct = performance.now();
['mousemove', 'keydown', 'wheel', 'mousedown'].forEach((ev) => document.addEventListener(ev, () => { swLastAct = performance.now(); }, true));
window.macShell.onSwitcherOpen(() => { swLastAct = performance.now(); });
if (window.macShell.onSwitcherCmd) window.macShell.onSwitcherCmd(() => { swLastAct = performance.now(); });
// 注意：窗口开了 backgroundThrottling:false，藏起来以后 visibilityState 还是 visible，要问主进程窗口到底在不在
setInterval(async () => {
  if (!apps.length || document.hasFocus() || performance.now() - swLastAct <= 15000) return;
  let shown = false;
  try { shown = window.macShell.switcherVisible ? await window.macShell.switcherVisible() : false; } catch { }
  if (!shown) { swLastAct = performance.now(); return; }
  {
    swLastAct = performance.now();
    try { if (window.macShell.selfHeal) window.macShell.selfHeal('stale'); } catch { }
    window.macShell.hideSwitcher();
  }
}, 3000);
