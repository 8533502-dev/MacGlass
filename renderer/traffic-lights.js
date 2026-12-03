let activeHwnd = '';
let hoverTimer = null;
let closeTimer = null;
const maxBtn = document.getElementById('tl-max');
const tileMenu = document.getElementById('tl-tile-menu');
const pill = document.getElementById('tl-pill');

window.macShell.onSystemInfo((info) => {
  if (info && info.foregroundHwnd) activeHwnd = info.foregroundHwnd;
});

function showTileMenu() {
  clearTimeout(closeTimer);
  window.macShell.setTrafficLightsExpanded(true);
  tileMenu.classList.add('visible');
  pill.classList.add('menu-open');
}

function hideTileMenu() {
  clearTimeout(hoverTimer);
  tileMenu.classList.remove('visible');
  pill.classList.remove('menu-open');
  window.macShell.setTrafficLightsExpanded(false);
}

function scheduleHideMenu() {
  clearTimeout(closeTimer);
  closeTimer = setTimeout(hideTileMenu, 220);
}

maxBtn.addEventListener('mouseenter', () => {
  clearTimeout(closeTimer);
  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(showTileMenu, 260);
});
maxBtn.addEventListener('mouseleave', () => {
  clearTimeout(hoverTimer);
  scheduleHideMenu();
});

tileMenu.addEventListener('mouseenter', () => clearTimeout(closeTimer));
tileMenu.addEventListener('mouseleave', scheduleHideMenu);

document.getElementById('tl-close').addEventListener('click', () => {
  hideTileMenu();
  if (activeHwnd) window.macShell.closeWindow(activeHwnd);
});
document.getElementById('tl-min').addEventListener('click', () => {
  hideTileMenu();
  if (activeHwnd) window.macShell.minimizeWindow(activeHwnd);
});
maxBtn.addEventListener('click', () => {
  hideTileMenu();
  if (activeHwnd) window.macShell.toggleMaximizeWindow(activeHwnd);
});

tileMenu.querySelectorAll('[data-tile]').forEach((el) => {
  el.addEventListener('click', () => {
    const mode = el.getAttribute('data-tile');
    hideTileMenu();
    if (activeHwnd) window.macShell.tileWindow(activeHwnd, mode);
  });
});

tileMenu.querySelector('[data-act="max"]').addEventListener('click', () => {
  hideTileMenu();
  if (activeHwnd) window.macShell.toggleMaximizeWindow(activeHwnd);
});

window.macShell.getResolvedTheme().then((t) => document.body.classList.toggle('theme-light', t === 'light'));
window.macShell.onThemeUpdate((t) => document.body.classList.toggle('theme-light', t === 'light'));
