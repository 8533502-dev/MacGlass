// 应用切换器（macOS ⌘Tab 样式）
// 按住 Alt 连按 ` 往后选，松开 Alt 就切过去；← → / Tab / Shift+Tab 选择，Enter 切换，Q 退出所选应用，H 隐藏，Esc 取消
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
  selectedIdx = apps.length > 1 ? 1 : 0;
  hudEl.style.animation = 'none';
  void hudEl.offsetWidth;
  hudEl.style.animation = '';
  render();
});

window.macShell.onThemeUpdate((t) => document.body.classList.toggle('theme-light', t === 'light'));
window.macShell.getResolvedTheme().then((t) => document.body.classList.toggle('theme-light', t === 'light'));
