// 桌面右键菜单（访达桌面的那一个）。主程序发来菜单内容，这里量好尺寸告诉主程序，主程序摆好窗口再显示。
// 选中一项：高亮闪一下再淡出（和 macOS 一样），然后把这一项的 id 交回主程序去做。
const menuEl = document.getElementById('menu');
const subEl = document.getElementById('sub');
let items = [];
let subOwner = null;
let layout = null; // { menuLeft, menuTop, subOnRight }
let closing = false;
let subTimer = null;

const CHECK = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>';
const CHEV = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>';

function fill(container, list, level) {
  container.innerHTML = '';
  container.classList.toggle('has-checks', list.some((it) => typeof it.checked === 'boolean'));
  list.forEach((it) => {
    if (it.sep) {
      const s = document.createElement('div');
      s.className = 'sep';
      container.appendChild(s);
      return;
    }
    const row = document.createElement('div');
    row.className = 'row' + (it.disabled ? ' disabled' : '');
    row.innerHTML = `<span class="check">${it.checked ? CHECK : ''}</span><span class="label"></span>${it.submenu ? `<span class="chev">${CHEV}</span>` : ''}`;
    row.querySelector('.label').textContent = it.label;
    row._item = it;
    row._level = level;
    row.addEventListener('mouseenter', () => onHover(row));
    // 刚弹出来时松开右键（正好落在第一项上）不算选
    row.addEventListener('mouseup', (e) => { if (performance.now() - shownAt < 250) return; if (e.button === 0 || e.button === 2) choose(row); });
    container.appendChild(row);
  });
}

function setActive(container, row) {
  container.querySelectorAll('.row.active').forEach((r) => { if (r !== row && r !== subOwner) r.classList.remove('active'); });
  if (row && !row.classList.contains('disabled')) row.classList.add('active');
}

function onHover(row) {
  if (closing) return;
  if (row._level === 0) {
    clearTimeout(subTimer);
    if (subOwner && subOwner !== row) closeSub();
    setActive(menuEl, row);
    if (row._item.submenu && !row.classList.contains('disabled')) subTimer = setTimeout(() => openSub(row), 90);
  } else {
    setActive(subEl, row);
  }
}

function openSub(row) {
  if (subOwner === row) return;
  closeSub();
  subOwner = row;
  row.classList.add('active');
  fill(subEl, row._item.submenu, 1);
  subEl.classList.add('visible');
  const r = row.getBoundingClientRect();
  const w = subEl.offsetWidth;
  const left = layout && layout.subOnRight ? r.right + 1 : r.left - w - 1;
  const top = Math.max(20, Math.min(r.top - 5, window.innerHeight - subEl.offsetHeight - 40)); // 四周留阴影的位置
  subEl.style.left = `${Math.max(0, left)}px`;
  subEl.style.top = `${top}px`;
}

function closeSub() {
  clearTimeout(subTimer);
  subTimer = null;
  if (subOwner) subOwner.classList.remove('active');
  subOwner = null;
  subEl.classList.remove('visible');
}

let closeTimer = null;
let menuSeq = 0;
function choose(row) {
  const it = row._item;
  if (closing || !it || it.disabled) return;
  if (it.submenu) { openSub(row); return; }
  closing = true;
  const seq = ++menuSeq;
  clearTimeout(closeTimer);
  // macOS：选中项闪一下（灭 → 亮），再整个菜单淡出
  row.classList.remove('active');
  setTimeout(() => { if (seq === menuSeq) row.classList.add('active'); }, 45);
  setTimeout(() => {
    if (seq !== menuSeq) return;
    menuEl.classList.add('fade-out');
    subEl.classList.add('fade-out');
  }, 90);
  closeTimer = setTimeout(() => {
    closeTimer = null;
    if (seq === menuSeq) window.macShell.desktopMenuChoose(it.id);
  }, 170);
}

function closeNow() {
  if (closing) return;
  closing = true;
  const seq = ++menuSeq;
  clearTimeout(closeTimer);
  menuEl.classList.add('fade-out');
  subEl.classList.add('fade-out');
  closeTimer = setTimeout(() => {
    closeTimer = null;
    if (seq === menuSeq) window.macShell.desktopMenuChoose(null);
  }, 90);
}

// 量尺寸：主菜单、子菜单（取最宽的那个）、子菜单所在行的位置
function measure() {
  menuEl.style.left = '0px';
  menuEl.style.top = '0px';
  menuEl.classList.add('visible');
  const mw = menuEl.offsetWidth;
  const mh = menuEl.offsetHeight;
  let sw = 0, sh = 0, rowY = 0;
  // 每个子菜单都量：取最宽的、最往下伸的，窗口才留得够（不然后面的子菜单被挤到窗口边，阴影切成方块）
  for (const owner of [...menuEl.querySelectorAll('.row')].filter((r) => r._item.submenu)) {
    fill(subEl, owner._item.submenu, 1);
    subEl.classList.add('visible');
    const w = subEl.offsetWidth, h = subEl.offsetHeight;
    subEl.classList.remove('visible');
    sw = Math.max(sw, w);
    if (owner.offsetTop + h >= rowY + sh) { rowY = owner.offsetTop; sh = h; }
  }
  menuEl.classList.remove('visible');
  return { mw, mh, sw, sh, rowY };
}

let shownAt = 0;
let lastMeasureKey = '';
let lastMeasured = null;
function itemsKey(list) {
  return (list || []).map((it) => (it.sep ? '-' : `${it.label}|${it.submenu ? it.submenu.length : 0}`)).join(';');
}
window.macShell.onDesktopMenuOpen(async (payload) => {
  menuSeq++;
  clearTimeout(closeTimer);
  closeTimer = null;
  shownAt = performance.now();
  closing = false;
  closeSub();
  menuEl.classList.remove('fade-out', 'anim-in', 'visible');
  subEl.classList.remove('fade-out');
  document.body.classList.toggle('theme-light', payload.theme === 'light');
  items = payload.items || [];
  fill(menuEl, items, 0);
  const k = itemsKey(items);
  // 若主进程已用缓存尺寸提前把窗口摆到了鼠标位置，且菜单结构一致：0 次 IPC 往返直接首帧瞬弹！
  if (payload.layout && payload.cachedSize && lastMeasured && lastMeasureKey === k &&
      Math.abs(lastMeasured.mw - payload.cachedSize.mw) <= 6 &&
      Math.abs(lastMeasured.mh - payload.cachedSize.mh) <= 6) {
    layout = payload.layout;
    menuEl.style.left = `${layout.menuLeft}px`;
    menuEl.style.top = `${layout.menuTop}px`;
    menuEl.classList.add('visible', 'anim-in');
    return;
  }
  const sz = measure();
  lastMeasureKey = k;
  lastMeasured = sz;
  if (payload.layout && payload.cachedSize &&
      Math.abs(sz.mw - payload.cachedSize.mw) <= 6 &&
      Math.abs(sz.mh - payload.cachedSize.mh) <= 6 &&
      Math.abs(sz.sw - payload.cachedSize.sw) <= 8) {
    layout = payload.layout;
    menuEl.style.left = `${layout.menuLeft}px`;
    menuEl.style.top = `${layout.menuTop}px`;
    menuEl.classList.add('visible', 'anim-in');
    return;
  }
  layout = await window.macShell.desktopMenuLayout(sz);
  if (!layout) return;
  menuEl.style.left = `${layout.menuLeft}px`;
  menuEl.style.top = `${layout.menuTop}px`;
  menuEl.classList.add('visible', 'anim-in');
});

window.macShell.onDesktopMenuClose(() => closeNow());

document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('.menu')) closeNow();
});
// 鼠标离开菜单：去掉高亮（和 macOS 一样，鼠标不在菜单上就没有蓝色选中条）；开着子菜单的那一行留着
menuEl.addEventListener('mouseleave', () => { if (!closing) menuEl.querySelectorAll('.row.active').forEach((r) => { if (r !== subOwner) r.classList.remove('active'); }); });
subEl.addEventListener('mouseleave', () => { if (!closing) subEl.querySelectorAll('.row.active').forEach((r) => r.classList.remove('active')); });
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeNow(); return; }
  // 快捷字母（不显示出来）：桌面右键后按 E = 刷新。按物理键位认，中文输入法开着也一样
  // 认物理键位（中文输入法开着时 key 是 Process）；远程控制 / 软键盘发来的按键没有键位，再按字母认
  const letter = /^Key[A-Z]$/.test(e.code) ? e.code : (/^[a-z]$/i.test(e.key) ? 'Key' + e.key.toUpperCase() : (e.keyCode >= 65 && e.keyCode <= 90 ? 'Key' + String.fromCharCode(e.keyCode) : ''));
  if (!e.ctrlKey && !e.altKey && !e.metaKey && letter) {
    const hit = [...menuEl.querySelectorAll('.row:not(.disabled)')].find((r) => r._item && r._item.key === letter);
    if (hit) { e.preventDefault(); choose(hit); return; }
  }
  const container = subOwner ? subEl : menuEl;
  const rows = [...container.querySelectorAll('.row:not(.disabled)')];
  const cur = rows.findIndex((r) => r.classList.contains('active') && r !== subOwner);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const n = rows.length;
    if (!n) return;
    const i = cur < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (cur + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
    setActive(container, rows[i]);
  } else if (e.key === 'ArrowRight' && !subOwner && cur >= 0 && rows[cur]._item.submenu) {
    openSub(rows[cur]);
    const first = subEl.querySelector('.row:not(.disabled)');
    if (first) setActive(subEl, first);
  } else if (e.key === 'ArrowLeft' && subOwner) {
    const owner = subOwner;
    closeSub();
    setActive(menuEl, owner);
  } else if (e.key === 'Enter' && cur >= 0) {
    choose(rows[cur]);
  }
});
