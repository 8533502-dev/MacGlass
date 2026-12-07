// 1:1 Apple macOS Sequoia 台前调度（Stage Manager）—— 240Hz 纯净视觉与全屏指针捕获交互引擎：
//   · 单击卡片：同步 3D 交叉切换工作区（旧舞台退入侧栏与新舞台飞入中央同一帧同时进行）
//   · 拖卡片叠到侧栏另一张卡片上：磁吸高亮并直接合并为一个多应用工作区组（stageCombine）
//   · 拖卡片拉向桌面中央（全屏 setPointerCapture 不断连）或 Shift+单击：直接并入当前前台舞台同屏显示（stageMerge）
//   · 自动检测全黑 PrintWindow 图并通知主进程做屏幕外 DWM 真截屏回填，杜绝长期显示空壳/图标
const stageList = document.getElementById('stage-list');
const stageMenu = document.getElementById('stage-menu');
const moreHint = document.getElementById('stage-more-hint');
const emptyTip = document.getElementById('stage-empty-tip');

const VISIBLE_MAX = 5;
const cardPool = new Map(); // key -> { el, contentFp, app }
const badThumbs = new Set();
let allApps = [];
let scrollOffset = 0;
let curSide = 'left';
let curHideMode = 'auto';
let lastStateFp = '';
let lastIgnore = true;
let lastIgnoreSent = 0;
let menuOpen = false;
let hoveringCard = false;
let hoveredKey = '';
let emptyTimer = null;
let dragState = null;
let lastX = -1, lastY = -1;
let probeCanvas = null;

function setStageIgnore(ignore) {
  ignore = Boolean(ignore);
  const now = performance.now();
  if (ignore === lastIgnore && now - lastIgnoreSent < 360) return;
  lastIgnore = ignore;
  lastIgnoreSent = now;
  window.macShell.setIgnoreMouse('stageManager', ignore);
}
function setHovering(on, key = '') {
  on = Boolean(on);
  key = String(key || '');
  if (on === hoveringCard && (!on || key === hoveredKey)) return;
  hoveringCard = on;
  hoveredKey = on ? key : '';
  if (window.macShell.stageHover) window.macShell.stageHover(on, hoveredKey);
}
function updateNeighborWave(hoverEl) {
  const cards = stageList.children;
  let hoverIdx = -1;
  for (let i = 0; i < cards.length; i++) {
    if (cards[i] === hoverEl) { hoverIdx = i; break; }
  }
  for (let i = 0; i < cards.length; i++) {
    const isNear = hoverIdx >= 0 && Math.abs(i - hoverIdx) === 1;
    cards[i].classList.toggle('neighbor', isNear);
  }
}
function clearDropTargets() {
  for (const child of stageList.children) child.classList.remove('drop-target');
}
function findDropTargetCard(clientX, clientY, excludeCard) {
  for (const child of stageList.children) {
    if (child === excludeCard || child.classList.contains('landing') || child.classList.contains('flying-out') || child.classList.contains('ghost')) continue;
    const r = child.getBoundingClientRect();
    if (clientX >= r.left - 14 && clientX <= r.right + 22 && clientY >= r.top - 10 && clientY <= r.bottom + 10) {
      return child;
    }
  }
  return null;
}
// 卡片静止时在屏幕上的框（不含悬停 / 拖动的变换，含静止的 scale(0.96)）：神奇效果从这里起飞、落到这里，和卡片严丝合缝
const CARD_REST_SCALE = 0.96;
function cardScreenRect(cardEl) {
  let left = 0, top = 0;
  for (let el = cardEl; el && el !== document.body; el = el.offsetParent) { left += el.offsetLeft; top += el.offsetTop; }
  const w0 = cardEl.offsetWidth || 160, h0 = cardEl.offsetHeight || 100;
  const w = w0 * CARD_REST_SCALE, h = h0 * CARD_REST_SCALE;
  const x0 = curSide === 'right' ? left + w0 - w : left;
  return {
    x: Math.round(window.screenX + x0 + w / 2),
    y: Math.round(window.screenY + top + (h0 - h) / 2),
    w: Math.round(w),
    h: Math.round(h),
  };
}
// 拖动中的卡片现在在屏幕上的位置（带着拖动的位移和缩放），格式同 cardScreenRect：x 中心、y 顶边
function draggedScreenRect(cardEl) {
  const r = cardEl.getBoundingClientRect();
  if (!r || r.width < 10) return cardScreenRect(cardEl);
  return {
    x: Math.round(window.screenX + r.left + r.width / 2),
    y: Math.round(window.screenY + r.top),
    w: Math.round(r.width),
    h: Math.round(r.height),
  };
}
let rectsTimer = 0;
let lastRectsFp = '';
function reportCardRects() {
  clearTimeout(rectsTimer);
  rectsTimer = setTimeout(() => {
    if (!window.macShell.stageRects) return;
    const out = {};
    for (const child of stageList.children) {
      const k = child.dataset.key;
      if (k && !child.classList.contains('ghost')) out[k] = cardScreenRect(child);
    }
    const fp = JSON.stringify(out);
    if (fp === lastRectsFp) return;
    lastRectsFp = fp;
    window.macShell.stageRects(out);
  }, 30);
}
window.addEventListener('resize', reportCardRects);
function thumbIsBlank(img) {
  try {
    const N = 24;
    if (!probeCanvas) {
      probeCanvas = document.createElement('canvas');
      probeCanvas.width = N;
      probeCanvas.height = N;
    }
    const g = probeCanvas.getContext('2d', { willReadFrequently: true });
    g.clearRect(0, 0, N, N);
    g.drawImage(img, 0, 0, N, N);
    const d = g.getImageData(0, 0, N, N).data;
    let lit = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] >= 16 && (d[i] + d[i + 1] + d[i + 2] > 36)) lit++;
    }
    return lit < N * N * 0.015;
  } catch {
    return false;
  }
}
function closeMenu() {
  if (!menuOpen) return;
  menuOpen = false;
  stageMenu.classList.remove('open');
  stageMenu.innerHTML = '';
  setHovering(false);
  setStageIgnore(true);
}

document.addEventListener('pointermove', (e) => {
  lastX = e.clientX; lastY = e.clientY;
  if (dragState) {
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) >= 6) {
      dragState.moved = true;
      dragState.card.classList.add('dragging');
      updateNeighborWave(null);
      // 侧栏窗口只有 268 宽：拖出去的卡片会被窗口边裁掉、看不见。拖动期间把窗口临时拉到整屏宽（侧栏那条边不动，卡片位置不变）
      if (window.macShell.stageDragWide) window.macShell.stageDragWide(true);
    }
    if (dragState.moved) {
      const toward = curSide === 'right' ? -dx : dx;
      const pull = Math.max(0, Math.min(1, toward / 90));
      const tilt = (curSide === 'right' ? -14 : 14) * (1 - pull);
      const scale = 0.98 + pull * 0.14;
      dragState.card.style.transform = `translate3d(${Math.round(dx)}px, ${Math.round(dy)}px, ${Math.round(12 + pull * 22)}px) rotateY(${tilt.toFixed(2)}deg) scale(${scale.toFixed(3)})`;

      // 优先检测是否拖到了侧栏另一张卡片上（侧栏内自由合组）
      clearDropTargets();
      const targetEl = toward < 64 ? findDropTargetCard(e.clientX, e.clientY, dragState.card) : null;
      dragState.dropKey = targetEl ? (targetEl.dataset.key || '') : '';
      if (targetEl) targetEl.classList.add('drop-target');

      dragState.readyStage = !targetEl && toward >= 64;
      const badge = dragState.card.querySelector('.stage-drag-badge');
      if (badge) {
        if (targetEl) badge.textContent = '+ 合并为同一工作区';
        else badge.textContent = '+ 加入当前同屏舞台';
      }
      dragState.card.classList.toggle('drag-ready', Boolean(targetEl || dragState.readyStage));
    }
    return;
  }
  if (document.body.classList.contains('covered')) {
    updateNeighborWave(null);
    if (!menuOpen) { setHovering(false); setStageIgnore(true); }
    return;
  }
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const overMenu = Boolean(menuOpen && el && el.closest('#stage-menu'));
  const cardEl = el ? el.closest('.stage-card') : null;
  const overCard = Boolean(cardEl && !cardEl.classList.contains('landing') && !cardEl.classList.contains('flying-out') && !cardEl.classList.contains('ghost'));
  updateNeighborWave(overCard ? cardEl : null);
  const cardKey = overCard ? (cardEl.dataset.key || '') : '';
  setHovering(overCard || overMenu, cardKey);
  setStageIgnore(!(overCard || overMenu));
});

// 拖走的卡片先隐藏；1.5 秒内主进程没把它从列表里拿掉（没合成功），就恢复显示，绝不留下点不了的空位
function markFlyingOut(card) {
  card.classList.add('flying-out');
  clearTimeout(card.__flyTimer);
  card.__flyTimer = setTimeout(() => { card.classList.remove('flying-out'); }, 1500);
}
function finishPointerDrag(e, cancelled) {
  if (!dragState) return;
  const d = dragState;
  dragState = null;
  try { if (d.pointerId != null) d.card.releasePointerCapture(d.pointerId); } catch { }
  clearDropTargets();
  // 拖着松手：动画从卡片被放下的地方起飞（不是从它原来在侧栏的格子）
  const fromRect = d.moved ? draggedScreenRect(d.card) : cardScreenRect(d.card);
  if (d.moved && window.macShell.stageDragWide) window.macShell.stageDragWide(false);
  d.card.classList.remove('dragging', 'drag-ready');
  d.card.style.transform = '';
  if (cancelled) return;
  if (d.moved) {
    if (d.dropKey && window.macShell.stageCombine) {
      markFlyingOut(d.card);
      window.macShell.stageCombine(d.app.key, d.dropKey);
    } else if (d.readyStage) {
      markFlyingOut(d.card);
      if (window.macShell.stageMerge) window.macShell.stageMerge(d.app.key, fromRect);
      else window.macShell.stageActivate(d.app.key, fromRect);
    }
    return;
  }
  closeMenu();
  // 卡片先留在原地：主进程把动画第一帧画好、正好盖在卡片上时才收走它（launching），不出现空档；
  // 主进程那边没切成（窗口没了、出错），卡片照样能再点
  if (e && e.shiftKey && window.macShell.stageMerge) window.macShell.stageMerge(d.app.key, fromRect);
  else window.macShell.stageActivate(d.app.key, fromRect);
}

document.addEventListener('pointerup', (e) => finishPointerDrag(e, false));
document.addEventListener('pointercancel', (e) => finishPointerDrag(e, true));

document.addEventListener('wheel', (e) => {
  if (allApps.length <= VISIBLE_MAX || document.body.classList.contains('covered')) return;
  const maxOff = allApps.length - VISIBLE_MAX;
  const next = Math.max(0, Math.min(maxOff, scrollOffset + (e.deltaY > 0 ? 1 : -1)));
  if (next !== scrollOffset) {
    scrollOffset = next;
    drawCards();
  }
}, { passive: true });
document.addEventListener('pointerdown', (e) => {
  if (menuOpen && !e.target.closest('#stage-menu')) closeMenu();
});
document.addEventListener('mouseleave', () => {
  if (dragState) return; // 指针捕获拖拽出窗口边界时保持顺畅跟踪
  lastX = -1; lastY = -1;
  updateNeighborWave(null);
  if (!menuOpen) { setHovering(false); setStageIgnore(true); }
});
window.addEventListener('blur', () => {
  lastX = -1; lastY = -1;
  updateNeighborWave(null);
  finishPointerDrag(null, true);
  closeMenu();
  setHovering(false);
  setStageIgnore(true);
});

function glassFallbackHtml(iconUrl) {
  const ico = iconUrl ? `<img class="stage-glass-ico" src="${iconUrl}" alt="" draggable="false" />` : '';
  return `<div class="stage-glass-card"><div class="stage-glass-top"></div><div class="stage-glass-body">${ico}</div></div>`;
}

function layerHtml(thumb, v, cls, iconUrl) {
  const src = thumb ? window.macShell.fileUrl(thumb, v) : '';
  const inner = (src && !badThumbs.has(src))
    ? `<img class="stage-thumb" data-raw-path="${String(thumb).replace(/"/g, '&quot;')}" src="${src}" alt="" draggable="false" />`
    : glassFallbackHtml(iconUrl);
  return `<div class="stage-layer ${cls}">${inner}</div>`;
}

function openCardMenu(app, x, y, cardEl) {
  stageMenu.innerHTML = '';
  const nextSide = curSide === 'right' ? 'left' : 'right';
  const nextHide = curHideMode === 'never' ? 'auto' : 'never';
  const fromRect = cardEl ? cardScreenRect(cardEl) : null;
  const items = [
    { label: `切换到 ${app.name || '此工作区'}`, run: () => window.macShell.stageActivate(app.key, fromRect) },
    { label: '加入当前同屏舞台 (+)', run: () => window.macShell.stageMerge && window.macShell.stageMerge(app.key, fromRect) },
  ];
  if (app.isGroup) {
    items.push({ label: '拆分此工作区组合', run: () => window.macShell.stageSplit && window.macShell.stageSplit(app.key) });
  }
  items.push(
    { sep: true },
    { label: '当前窗口居中避让侧栏', run: () => window.macShell.stageCenterFg && window.macShell.stageCenterFg() },
    { label: nextSide === 'right' ? '移至屏幕右侧（避开小组件）' : '移至屏幕左侧', run: () => window.macShell.updateSettings({ stageManagerSide: nextSide }) },
    { label: nextHide === 'never' ? '始终置顶显示侧栏' : '窗口遮挡时自动隐藏', run: () => window.macShell.updateSettings({ stageManagerHideMode: nextHide }) },
    { sep: true },
    { label: '关闭该工作区窗口', danger: true, run: () => window.macShell.stageClose && window.macShell.stageClose(app.key) },
    { label: '关闭台前调度', run: () => window.macShell.updateSettings({ stageManagerEnabled: false }) },
  );
  items.forEach((it) => {
    if (it.sep) {
      const s = document.createElement('div');
      s.className = 'sm-sep';
      stageMenu.appendChild(s);
      return;
    }
    const b = document.createElement('button');
    b.className = 'sm-item' + (it.danger ? ' danger' : '');
    b.textContent = it.label;
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeMenu();
      it.run();
    });
    stageMenu.appendChild(b);
  });
  stageMenu.classList.add('open');
  const mw = stageMenu.offsetWidth || 178;
  const mh = stageMenu.offsetHeight || 225;
  stageMenu.style.left = `${Math.max(8, Math.min(window.innerWidth - mw - 8, x))}px`;
  stageMenu.style.top = `${Math.max(8, Math.min(window.innerHeight - mh - 8, y))}px`;
  menuOpen = true;
  setHovering(true, app.key);
  setStageIgnore(false);
}

function fillCardContent(card, a) {
  const icons = Array.isArray(a.icons) && a.icons.length ? a.icons : [{ iconPath: a.iconPath, iconDataUrl: a.iconDataUrl }];
  const primaryIconUrl = icons[0] ? (icons[0].iconDataUrl || (icons[0].iconPath ? window.macShell.fileUrl(icons[0].iconPath) : '')) : '';
  const thumbs = Array.isArray(a.thumbs) ? a.thumbs : [];
  const mainThumb = a.thumb || thumbs[0] || '';

  let html = '<div class="stage-inner">';
  if (a.count > 2) html += layerHtml(thumbs[2] || '', a.v, 'back2', primaryIconUrl);
  if (a.count > 1) html += layerHtml(thumbs[1] || '', a.v, 'back1', primaryIconUrl);
  html += layerHtml(mainThumb, a.v, 'front', primaryIconUrl);
  html += '<div class="stage-icons">';
  icons.slice(0, 3).forEach((ic, idx) => {
    const u = ic.iconDataUrl || (ic.iconPath ? window.macShell.fileUrl(ic.iconPath) : '');
    if (u) html += `<img class="stage-icon${idx > 0 ? ' sub' : ''}" src="${u}" alt="" draggable="false" />`;
  });
  html += '</div>';
  if (a.name) html += '<div class="stage-tip"></div>';
  html += '<div class="stage-drag-badge">+ 加入当前同屏舞台</div>';
  html += '</div>';
  card.innerHTML = html;

  const tip = card.querySelector('.stage-tip');
  if (tip) tip.textContent = a.count > 1 && icons.length === 1 ? `${a.name} · ${a.count}` : a.name;

  // 若暂无缩略图或检测到 PrintWindow 黑图，立即请求主进程屏幕外 DWM 补截实景画面
  if (!mainThumb && a.hwnd && window.macShell.requestMinSnap) {
    window.macShell.requestMinSnap(a.hwnd, '');
  }
  card.querySelectorAll('img.stage-thumb').forEach((img) => {
    const rawP = img.dataset.rawPath || '';
    const replaceWithGlass = () => {
      badThumbs.add(img.src);
      const layer = img.closest('.stage-layer');
      if (layer) layer.innerHTML = glassFallbackHtml(primaryIconUrl);
      if (a.hwnd && window.macShell.requestMinSnap) window.macShell.requestMinSnap(a.hwnd, rawP);
    };
    img.addEventListener('load', () => {
      if (thumbIsBlank(img)) replaceWithGlass();
    }, { once: true });
    img.addEventListener('error', replaceWithGlass, { once: true });
  });
}

function createCardNode(a) {
  const card = document.createElement('div');
  card.className = 'stage-card';
  card.dataset.key = a.key;
  fillCardContent(card, a);
  card.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const entry = cardPool.get(card.dataset.key);
    if (!entry) return;
    ev.preventDefault();
    try { card.setPointerCapture(ev.pointerId); } catch { }
    dragState = {
      card,
      app: entry.app,
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      moved: false,
      readyStage: false,
      dropKey: '',
    };
  });
  card.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const entry = cardPool.get(card.dataset.key);
    if (entry) openCardMenu(entry.app, ev.clientX, ev.clientY, card);
  });
  return card;
}

// 拿掉一张卡片：脱离排版（其余卡片立刻 FLIP 补位），原地淡出后再删。
// launching：这张卡片正被神奇效果接走——画面已由动画层盖住，缩略图立刻藏起，只把角上的应用图标淡出
function retireCard(el, launching) {
  if (!el || el.parentNode !== stageList || el.classList.contains('ghost')) return;
  clearTimeout(el.__flyTimer);
  el.style.top = `${el.offsetTop}px`;
  el.style.left = `${el.offsetLeft}px`;
  el.classList.add('ghost', launching ? 'launching' : 'retiring');
  el.classList.remove('flying-out', 'enter', 'neighbor', 'drop-target');
  setTimeout(() => { if (el.parentNode === stageList) stageList.removeChild(el); }, launching ? 220 : 200);
}
let launchingKey = '';
function drawCards() {
  const maxOff = Math.max(0, allApps.length - VISIBLE_MAX);
  if (scrollOffset > maxOff) scrollOffset = maxOff;
  const slice = allApps.slice(scrollOffset, scrollOffset + VISIBLE_MAX);
  const nextKeys = new Set(slice.map((a) => a.key));

  const prevTops = new Map();
  for (const child of stageList.children) {
    if (child.classList.contains('ghost')) continue;
    const k = child.dataset.key;
    if (k && nextKeys.has(k)) prevTops.set(k, child.getBoundingClientRect().top);
  }

  for (const [k, entry] of [...cardPool.entries()]) {
    if (!nextKeys.has(k)) {
      retireCard(entry.el, k === launchingKey);
      cardPool.delete(k);
    }
  }

  const movedCards = [];
  slice.forEach((a, i) => {
    const cfp = JSON.stringify([a.name, a.thumb, a.thumbs, a.v, a.count, a.isGroup, a.icons]);
    let entry = cardPool.get(a.key);
    const isNew = !entry;
    if (!entry) {
      const el = createCardNode(a);
      if (!a.landing) {
        el.classList.add('enter');
        el.style.animationDelay = `${i * 0.024}s`;
      }
      entry = { el, contentFp: cfp, app: a };
      cardPool.set(a.key, entry);
    } else {
      entry.app = a;
      if (entry.contentFp !== cfp) {
        entry.contentFp = cfp;
        fillCardContent(entry.el, a);
      }
      entry.el.classList.remove('enter', 'flying-out');
      entry.el.style.animationDelay = '';
    }
    entry.el.classList.toggle('landing', Boolean(a.landing));
    const live = [...stageList.children].filter((c) => !c.classList.contains('ghost'));
    const curAtIdx = live[i];
    if (curAtIdx !== entry.el) {
      stageList.insertBefore(entry.el, curAtIdx || null);
    }
    if (!isNew && prevTops.has(a.key)) {
      movedCards.push({ el: entry.el, prevTop: prevTops.get(a.key) });
    }
  });

  const needFlip = [];
  for (const item of movedCards) {
    const newTop = item.el.getBoundingClientRect().top;
    const dy = item.prevTop - newTop;
    if (Math.abs(dy) > 1) {
      item.el.classList.add('flip-prep');
      item.el.style.setProperty('--flip-y', `${Math.round(dy)}px`);
      needFlip.push(item.el);
    }
  }
  if (needFlip.length) {
    void stageList.offsetHeight;
    for (const el of needFlip) {
      el.classList.remove('flip-prep');
      el.style.setProperty('--flip-y', '0px');
    }
  }

  reportCardRects();
  if (allApps.length > VISIBLE_MAX) {
    moreHint.textContent = `${scrollOffset + 1}-${Math.min(allApps.length, scrollOffset + VISIBLE_MAX)} / ${allApps.length}`;
    moreHint.classList.add('show');
  } else {
    moreHint.classList.remove('show');
  }
}

function renderStage(m) {
  const apps = (m && m.apps) || [];
  curSide = (m && m.side === 'right') ? 'right' : 'left';
  curHideMode = (m && m.hideMode) || 'auto';
  document.body.classList.toggle('side-right', curSide === 'right');
  document.body.classList.toggle('covered', Boolean(m && m.covered));
  document.body.classList.toggle('has-apps', apps.length > 0);
  if (m && m.covered && !menuOpen && !hoveringCard && !dragState) setStageIgnore(true);

  if (m && m.justEnabled && !apps.length) {
    emptyTip.classList.add('show');
    clearTimeout(emptyTimer);
    emptyTimer = setTimeout(() => emptyTip.classList.remove('show'), 3200);
  } else if (apps.length) {
    clearTimeout(emptyTimer);
    emptyTip.classList.remove('show');
  }

  launchingKey = (m && m.launching) || '';
  const fp = JSON.stringify([curSide, apps.map((a) => [a.key, a.hwnd, a.name, a.thumb, a.thumbs, a.v, a.count, a.isGroup, a.icons, a.landing])]);
  if (fp !== lastStateFp) {
    lastStateFp = fp;
    allApps = apps;
    drawCards();
  } else {
    reportCardRects();
  }
  if (!apps.length || ((m && m.covered) && !menuOpen && !hoveringCard && !dragState) || lastX < 0 || lastY < 0) {
    if (!menuOpen && !hoveringCard && !dragState) setStageIgnore(true);
  } else {
    const el = document.elementFromPoint(lastX, lastY);
    const cardEl = el ? el.closest('.stage-card') : null;
    const hitCard = Boolean(cardEl && !cardEl.classList.contains('landing') && !cardEl.classList.contains('flying-out') && !cardEl.classList.contains('ghost'));
    setStageIgnore(!(hitCard || (el && el.closest('#stage-menu'))));
  }
}

async function init() {
  const t = await window.macShell.getResolvedTheme();
  document.body.classList.toggle('theme-light', t === 'light');
  window.macShell.onThemeUpdate((theme) => document.body.classList.toggle('theme-light', theme === 'light'));
  window.macShell.onStageUpdate(renderStage);
  window.macShell.stageReady();
}

init();
