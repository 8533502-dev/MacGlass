const stageList = document.getElementById('stage-list');
let lastFp = '';
let lastIgnore = true;
let prevKeys = new Set();

function setStageIgnore(ignore) {
  if (ignore === lastIgnore) return;
  lastIgnore = ignore;
  window.macShell.setIgnoreMouse('stageManager', ignore);
}

document.addEventListener('mousemove', (e) => {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  setStageIgnore(!(el && el.closest('.stage-card')));
});
document.addEventListener('mouseleave', () => setStageIgnore(true));

const PH_DOTS = '<i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i>';

function layerHtml(w, cls) {
  const inner = w.thumbPath
    ? `<img class="stage-thumb" src="${window.macShell.fileUrl(w.thumbPath, Math.floor(Date.now() / 8000))}" alt="" draggable="false" />`
    : `<div class="stage-ph"><div class="stage-ph-bar">${PH_DOTS}</div><div class="stage-ph-body"><b style="width:70%"></b><b style="width:90%"></b><b style="width:55%"></b></div></div>`;
  return `<div class="stage-layer ${cls}">${inner}</div>`;
}

// 和 macOS 一样按 App 分组：同一个 App 的窗口叠成一摞，点一下切到最近用的那个
function groupWindows(wins) {
  const groups = [];
  const byKey = new Map();
  (wins || []).filter((w) => !w.isForeground && !w.isMinimized).forEach((w) => {
    const key = String(w.processName || w.exePath || w.hwnd).toLowerCase();
    let g = byKey.get(key);
    if (!g) {
      g = { key, wins: [] };
      byKey.set(key, g);
      groups.push(g);
    }
    g.wins.push(w);
  });
  return groups.slice(0, 5);
}

function renderStage(wins) {
  const groups = groupWindows(wins);
  const fp = JSON.stringify(groups.map((g) => g.wins.map((w) => [w.hwnd, w.title, w.thumbPath, w.iconPath])));
  if (fp === lastFp) return;
  lastFp = fp;

  const keys = new Set(groups.map((g) => g.key));
  stageList.innerHTML = '';
  groups.forEach((g, i) => {
    const w = g.wins[0];
    const card = document.createElement('div');
    card.className = `stage-card${prevKeys.has(g.key) ? '' : ' enter'}`;
    card.style.animationDelay = `${i * 0.04}s`;
    card.title = g.wins.map((x) => x.title || x.processName).join('\n');
    let html = '';
    if (g.wins[2]) html += layerHtml(g.wins[2], 'back2');
    if (g.wins[1]) html += layerHtml(g.wins[1], 'back1');
    html += layerHtml(w, 'front');
    const iconSrc = w.iconDataUrl || window.macShell.fileUrl(w.iconPath);
    if (iconSrc) html += `<img class="stage-icon" src="${iconSrc}" alt="" draggable="false" />`;
    card.innerHTML = html;
    card.addEventListener('click', () => window.macShell.focusWindow(w.hwnd));
    stageList.appendChild(card);
  });
  prevKeys = keys;
}

async function init() {
  const t = await window.macShell.getResolvedTheme();
  document.body.classList.toggle('theme-light', t === 'light');
  renderStage(await window.macShell.listWindows());
  window.macShell.onWindowsUpdate((wins) => renderStage(wins));
  window.macShell.onThemeUpdate((theme) => document.body.classList.toggle('theme-light', theme === 'light'));
}

init();
