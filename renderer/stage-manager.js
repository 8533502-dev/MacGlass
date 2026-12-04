// 台前调度左边那一列：主程序（main.js 的 stage）告诉我哪些应用收在这里，按最近用过的排，
// 同一个应用叠成一摞、左下角压着应用图标；点一下那个应用就回到中间（主程序放飞回去的动画）
const stageList = document.getElementById('stage-list');
let lastFp = '';
let lastIgnore = true;
let prevKeys = new Set();

// 主程序有时会自己把窗口改回穿透而网页不知道：同样的状态也每 0.4 秒重发一次（主程序那边只有真的变了才会去设）
let lastIgnoreSent = 0;
function setStageIgnore(ignore) {
  const now = performance.now();
  if (ignore === lastIgnore && now - lastIgnoreSent < 400) return;
  lastIgnore = ignore; lastIgnoreSent = now;
  window.macShell.setIgnoreMouse('stageManager', ignore);
}
document.addEventListener('mousemove', (e) => {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  setStageIgnore(!(el && el.closest('.stage-card')) || document.body.classList.contains('covered'));
});
document.addEventListener('mouseleave', () => setStageIgnore(true));

const PH_DOTS = '<i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i>';
function layerHtml(thumb, v, cls) {
  const inner = thumb
    ? `<img class="stage-thumb" src="${window.macShell.fileUrl(thumb, v)}" alt="" draggable="false" />`
    : `<div class="stage-ph"><div class="stage-ph-bar">${PH_DOTS}</div><div class="stage-ph-body"><b style="width:70%"></b><b style="width:90%"></b><b style="width:55%"></b></div></div>`;
  return `<div class="stage-layer ${cls}">${inner}</div>`;
}

function renderStage(m) {
  const apps = (m && m.apps) || [];
  document.body.classList.toggle('covered', Boolean(m && m.covered));
  if (m && m.covered) setStageIgnore(true);
  const fp = JSON.stringify(apps.map((a) => [a.key, a.thumb, a.v, a.count, a.iconPath]));
  if (fp === lastFp) return;
  lastFp = fp;
  const keys = new Set(apps.map((a) => a.key));
  stageList.innerHTML = '';
  apps.forEach((a, i) => {
    const card = document.createElement('div');
    card.className = `stage-card${prevKeys.has(a.key) ? '' : ' enter'}`;
    card.style.animationDelay = `${i * 0.03}s`;
    card.title = a.name || '';
    let html = '<div class="stage-inner">';
    if (a.count > 2) html += layerHtml('', 0, 'back2');
    if (a.count > 1) html += layerHtml('', 0, 'back1');
    html += layerHtml(a.thumb, a.v, 'front');
    if (a.iconPath) html += `<img class="stage-icon" src="${window.macShell.fileUrl(a.iconPath)}" alt="" draggable="false" />`;
    html += '</div>';
    card.innerHTML = html;
    card.addEventListener('click', () => {
      card.classList.add('leaving');
      window.macShell.stageActivate(a.key);
    });
    stageList.appendChild(card);
  });
  prevKeys = keys;
}

async function init() {
  const t = await window.macShell.getResolvedTheme();
  document.body.classList.toggle('theme-light', t === 'light');
  window.macShell.onThemeUpdate((theme) => document.body.classList.toggle('theme-light', theme === 'light'));
  window.macShell.onStageUpdate(renderStage);
  window.macShell.stageReady();
}

init();
