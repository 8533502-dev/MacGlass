// macOS 调度中心（Mission Control）/ 应用窗口（App Exposé）
// 主进程发 'mission-control-show'：
//   { type:'open', seq, mode:'all'|'app', stamp, windows:[{hwnd,title,appName,iconPath,thumbPath,rect:{left,top,right,bottom}(DIP，相对主屏)}], wallpaperPath }
//   { type:'update', seq, stamp, thumbs:[{hwnd,thumbPath,rect}] }  新截图到了，换上
//   { type:'close' }  再按一次快捷键：飞回原位再关
const shell = window.macShell;
const stage = document.getElementById('mc-stage');
const wallEl = document.getElementById('mc-wall');
// 减弱动态效果：飞入飞出直接到位（html[data-motion=reduced] 由 preload 按设置打上）
const dur = () => (document.documentElement.dataset.motion === 'reduced' ? 1 : 320);
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

let tiles = []; // { hwnd, el, img, real:{x,y,w,h}, slot:{x,y,w,h}, data }
let seq = 0;
let state = 'idle'; // idle | opening | open | closing
let selIdx = -1;
let wallDataUrl = '';
let wallPath = '';
let animTimer = null;

// ---------- 壁纸：铺满（和 Windows「填充」一样），不模糊，压暗交给 .mc-dim ----------
function applyWallpaper() {
  const layers = [];
  if (wallPath) layers.push(`url("${shell.fileUrl(wallPath)}")`);
  if (wallDataUrl) layers.push(`url("${wallDataUrl}")`);
  if (layers.length) {
    wallEl.style.backgroundImage = layers.join(', ');
    wallEl.style.backgroundColor = '#1c1d22';
  } else {
    wallEl.style.backgroundImage = '';
  }
}
function setWallpaper(w) {
  wallDataUrl = (w && w.dataUrl) || '';
  applyWallpaper();
}

// ---------- 排版：按窗口中心的上下顺序分行，每行再按左右排序，尽量保留原来的大致位置；行数挑最省空间的 ----------
function computeLayout(items, area, mode) {
  const n = items.length;
  if (!n) return [];
  const gapX = mode === 'app' ? 48 : 40;
  const gapY = 52; // 行距里要放得下标题
  const wins = items.map((it, i) => ({ i, w: Math.max(40, it.real.w), h: Math.max(30, it.real.h), cx: it.real.x + it.real.w / 2, cy: it.real.y + it.real.h / 2 }));
  const byY = wins.slice().sort((a, b) => a.cy - b.cy || a.cx - b.cx);
  const totalW = wins.reduce((s, w) => s + w.w, 0);
  const totalArea = wins.reduce((s, w) => s + w.w * w.h, 0);

  let best = null;
  for (let numRows = 1; numRows <= n; numRows++) {
    const ideal = totalW / numRows;
    const rows = [];
    let idx = 0;
    for (let r = 0; r < numRows && idx < n; r++) {
      const row = [];
      let width = 0;
      while (idx < n) {
        const w = byY[idx];
        // 不是最后一行：再放一个会超过理想行宽的一半以上就换行
        if (row.length && r < numRows - 1 && width + w.w / 2 > ideal) break;
        row.push(w);
        width += w.w;
        idx++;
      }
      rows.push(row);
    }
    while (idx < n) rows[rows.length - 1].push(byY[idx++]);
    const realRows = rows.filter((r) => r.length);
    let scale = 1; // 和 macOS 一样不放大
    let sumH = 0;
    for (const row of realRows) {
      const rw = row.reduce((s, w) => s + w.w, 0);
      scale = Math.min(scale, (area.w - (row.length - 1) * gapX) / rw);
      sumH += Math.max(...row.map((w) => w.h));
    }
    scale = Math.min(scale, (area.h - (realRows.length - 1) * gapY) / sumH);
    if (!(scale > 0)) continue;
    const usage = (scale * scale * totalArea) / (area.w * area.h);
    if (!best || usage > best.usage * 1.001) best = { usage, scale, rows: realRows };
    else if (realRows.length > best.rows.length + 1) break; // 越分越差了
  }
  if (!best) {
    const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
    const rows = Math.max(1, Math.ceil(n / cols));
    const cw = Math.max(40, Math.floor((area.w - (cols - 1) * gapX) / cols));
    const ch = Math.max(30, Math.floor((area.h - (rows - 1) * gapY) / rows));
    return items.map((_, i) => ({
      x: Math.round(area.x + (i % cols) * (cw + gapX)),
      y: Math.round(area.y + Math.floor(i / cols) * (ch + gapY)),
      w: cw,
      h: ch,
    }));
  }

  const s = best.scale;
  const slots = new Array(n);
  const rowHs = best.rows.map((row) => Math.max(...row.map((w) => w.h)) * s);
  const totalH = rowHs.reduce((a, b) => a + b, 0) + (best.rows.length - 1) * gapY;
  let y = area.y + (area.h - totalH) / 2;
  best.rows.forEach((row, ri) => {
    const sorted = row.slice().sort((a, b) => a.cx - b.cx);
    const rowW = sorted.reduce((sum, w) => sum + w.w * s, 0) + (sorted.length - 1) * gapX;
    let x = area.x + (area.w - rowW) / 2;
    for (const w of sorted) {
      const sw = w.w * s;
      const sh = w.h * s;
      slots[w.i] = { x: Math.round(x), y: Math.round(y + (rowHs[ri] - sh) / 2), w: Math.max(1, Math.round(sw)), h: Math.max(1, Math.round(sh)) };
      x += sw + gapX;
    }
    y += rowHs[ri] + gapY;
  });
  return slots;
}

function layoutArea(mode) {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const top = mode === 'app' ? 56 : 76; // 空间栏下面
  const side = Math.max(40, Math.round(W * 0.04));
  const bottom = Math.max(56, Math.round(H * 0.07));
  return { x: side, y: top, w: W - side * 2, h: H - top - bottom };
}

// 从格子变到真实位置的 transform（transform-origin 左上角）
function transformTo(slot, real) {
  const sx = real.w / Math.max(1, slot.w);
  const sy = real.h / Math.max(1, slot.h);
  return `translate3d(${(real.x - slot.x).toFixed(1)}px, ${(real.y - slot.y).toFixed(1)}px, 0) scale3d(${sx.toFixed(4)}, ${sy.toFixed(4)}, 1)`;
}

function thumbUrl(p, stamp) {
  return p ? shell.fileUrl(p, stamp || Date.now()) : '';
}

function buildTile(data, stamp) {
  const el = document.createElement('div');
  el.className = 'mc-win';
  const frame = document.createElement('div');
  frame.className = 'mc-frame';
  const iconUrl = data.iconPath ? shell.fileUrl(data.iconPath) : '';
  let img = null;
  const noshot = () => {
    if (frame.querySelector('.mc-noshot')) return;
    const ph = document.createElement('div');
    ph.className = 'mc-noshot';
    if (iconUrl) {
      const ic = document.createElement('img');
      ic.src = iconUrl;
      ph.appendChild(ic);
    }
    frame.appendChild(ph);
  };
  if (data.thumbPath) {
    img = document.createElement('img');
    img.className = 'mc-thumb';
    img.draggable = false;
    img.onerror = () => { img.remove(); noshot(); };
    img.src = thumbUrl(data.thumbPath, stamp);
    frame.appendChild(img);
  } else {
    noshot();
  }
  const ring = document.createElement('div');
  ring.className = 'mc-ring';
  const label = document.createElement('div');
  label.className = 'mc-label' + (iconUrl ? '' : ' no-icon');
  if (iconUrl) {
    const ic = document.createElement('img');
    ic.src = iconUrl;
    ic.onerror = () => { ic.remove(); label.classList.add('no-icon'); };
    label.appendChild(ic);
  }
  const t = document.createElement('span');
  t.textContent = data.title || data.appName || '';
  label.appendChild(t);
  el.append(frame, ring, label);
  return { el, frame, img };
}

function clearAnimTimer() {
  if (animTimer) clearTimeout(animTimer);
  animTimer = null;
}

function setSel(i) {
  if (selIdx === i) return;
  if (tiles[selIdx]) tiles[selIdx].el.classList.remove('sel');
  selIdx = i;
  if (tiles[selIdx]) tiles[selIdx].el.classList.add('sel');
}

// 预热：页面一加载就悄悄排一行和窗口标签同字体的中英文（看不见），中文字体在开机时就加载好。
// 以前第一次打开时才去找中文字体，动画头上卡 80 毫秒左右（之后就不卡）
(() => {
  const warm = document.createElement('div');
  warm.className = 'mc-label';
  warm.textContent = '微信 设置 文件 资源管理器 Google Chrome 记事本 终端 0123456789';
  warm.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;pointer-events:none';
  document.body.appendChild(warm);
  void warm.offsetWidth;
  if (document.fonts && document.fonts.load) document.fonts.load('600 12px "Microsoft YaHei UI"', '微信设置').catch(() => { });
  setTimeout(() => warm.remove(), 3000);
})();

// ---------- 打开 ----------
function open(p) {
  clearAnimTimer();
  seq = p.seq || 0;
  state = 'opening';
  selIdx = -1;
  wallPath = p.wallpaperPath || '';
  applyWallpaper();
  document.body.classList.toggle('mode-app', p.mode === 'app');
  document.body.classList.remove('mc-open');
  document.body.classList.add('mc-animating');
  stage.textContent = '';

  const list = Array.isArray(p.windows) ? p.windows : [];
  const items = list.map((d) => {
    const r = d.rect || { left: 0, top: 0, right: 400, bottom: 300 };
    return { data: d, real: { x: r.left, y: r.top, w: Math.max(1, r.right - r.left), h: Math.max(1, r.bottom - r.top) } };
  });
  const area = layoutArea(p.mode);
  const slots = computeLayout(items, area, p.mode);
  tiles = items.map((it, i) => {
    const t = buildTile(it.data, p.stamp);
    const slot = slots[i];
    const el = t.el;
    el.style.left = `${slot.x}px`;
    el.style.top = `${slot.y}px`;
    el.style.width = `${slot.w}px`;
    el.style.height = `${slot.h}px`;
    // 列表是从最上层往下排的：一开始照原来的前后顺序叠着
    el.style.zIndex = String(1000 - i);
    el.style.transition = 'none';
    el.style.transform = transformTo(slot, it.real);
    // 提前告诉浏览器要动：图层和截图贴图在等解码的那几帧里就建好，第一次打开动画头上不再卡一下
    el.style.willChange = 'transform';
    el.dataset.idx = String(i);
    stage.appendChild(el);
    return { hwnd: String(it.data.hwnd), el, img: t.img, frame: t.frame, real: it.real, slot, data: it.data };
  });
  void stage.offsetWidth; // 先按原位排好
  if (shell.missionControlReady) shell.missionControlReady(seq);

  const mySeq = seq;
  // 先在后台把窗口截图解码好再飞（最多等 150 毫秒）：以前一开始就在第一帧里同步解码好几张大图，动画头上卡一下（实测 92ms）
  const decodes = tiles.map((t) => (t.img && t.img.decode ? t.img.decode().catch(() => { }) : null)).filter(Boolean);
  Promise.race([Promise.all(decodes), new Promise((r) => setTimeout(r, 80))]).then(() => requestAnimationFrame(() => {
    if (seq !== mySeq || state !== 'opening') return;
    document.body.classList.add('mc-open');
    for (const t of tiles) {
      t.el.style.transition = `transform ${dur()}ms ${EASE}`;
      t.el.style.transform = 'none';
    }
    animTimer = setTimeout(() => {
      if (seq !== mySeq) return;
      state = 'open';
      document.body.classList.remove('mc-animating');
      pushLive();
      // 已经停在某个窗口上：直接显示描边
      const hov = stage.querySelector('.mc-win:hover');
      if (hov) setSel(Number(hov.dataset.idx));
    }, dur() + 20);
  }));
}

// 截不到画面的窗口：卡片停稳以后，让主进程在卡片位置盖系统实时缩略图（关的时候先收掉）
function pushLive() {
  if (state !== 'open' || !shell.mcLiveShow) return;
  const items = tiles.filter((t) => t.live && t.el.isConnected).map((t) => {
    const r = t.frame.getBoundingClientRect();
    return { hwnd: t.hwnd, x: r.left, y: r.top, w: r.width, h: r.height };
  });
  if (items.length) shell.mcLiveShow(items);
}
function hideLive() {
  if (shell.mcLiveHide) shell.mcLiveHide();
}

// 新截图到了：预加载好再换，不闪
function update(p) {
  if (!p || p.seq !== seq) return;
  if (Array.isArray(p.failed) && p.failed.length) {
    let added = false;
    for (const h of p.failed) {
      const t = tiles.find((x) => x.hwnd === String(h));
      if (t && !t.live) { t.live = true; added = true; }
    }
    if (added) pushLive();
  }
  for (const th of p.thumbs || []) {
    const t = tiles.find((x) => x.hwnd === String(th.hwnd));
    if (!t || !th.thumbPath) continue;
    if (th.rect) {
      const r = th.rect;
      t.real = { x: r.left, y: r.top, w: Math.max(1, r.right - r.left), h: Math.max(1, r.bottom - r.top) };
    }
    const url = thumbUrl(th.thumbPath, p.stamp);
    const pre = new Image();
    pre.onload = () => {
      if (!t.el.isConnected) return;
      if (t.img) {
        t.img.src = url;
      } else {
        const img = document.createElement('img');
        img.className = 'mc-thumb';
        img.draggable = false;
        img.src = url;
        const ph = t.frame.querySelector('.mc-noshot');
        if (ph) ph.remove();
        t.frame.appendChild(img);
        t.img = img;
      }
    };
    pre.src = url;
  }
}

// ---------- 关闭：所有窗口飞回原位；点了某个窗口就把它放到最上面，飞回去以后切到它 ----------
function close(targetIdx) {
  if (state === 'closing' || state === 'idle') {
    if (state === 'idle') shell.hideMissionControl();
    return;
  }
  clearAnimTimer();
  hideLive();
  state = 'closing';
  const mySeq = seq;
  const target = tiles[targetIdx] || null;
  document.body.classList.add('mc-animating');
  document.body.classList.remove('mc-open');
  // 批量读取当前 transform 再批量写回，避免 N 个窗口交错读写触发布局抖动
  const curTransforms = tiles.map((t) => getComputedStyle(t.el).transform);
  tiles.forEach((t, i) => {
    const cur = curTransforms[i];
    t.el.style.transition = 'none';
    t.el.style.transform = cur === 'none' ? '' : cur;
  });
  void stage.offsetWidth;
  if (target) target.el.style.zIndex = '5000';
  tiles.forEach((t) => {
    t.el.style.transition = `transform ${dur()}ms ${EASE}`;
    t.el.style.transform = transformTo(t.slot, t.real);
  });
  setSel(-1);
  // 飞回去的同时就把选中的窗口切到前面（调度中心盖在最上面，看不出来），动画放完马上收起，不再等
  const focusP = target ? Promise.resolve().then(() => shell.focusWindow(target.hwnd)).catch(() => { }) : null;
  animTimer = setTimeout(async () => {
    if (seq !== mySeq) return;
    if (focusP) await Promise.race([focusP, new Promise((r) => setTimeout(r, 250))]);
    if (seq !== mySeq) return;
    state = 'idle';
    shell.hideMissionControl();
  }, dur() + 10);
}

// ---------- 鼠标 ----------
stage.addEventListener('mousemove', (e) => {
  if (state !== 'open') return;
  const w = e.target.closest && e.target.closest('.mc-win');
  setSel(w ? Number(w.dataset.idx) : -1);
});
stage.addEventListener('mouseleave', () => { if (state === 'open') setSel(-1); });
document.addEventListener('click', (e) => {
  if (state !== 'open' && state !== 'opening') return;
  const w = e.target.closest && e.target.closest('.mc-win');
  close(w ? Number(w.dataset.idx) : -1);
});
document.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- 键盘：方向键挑窗口，回车打开，Esc 关 ----------
function centerOf(t) {
  return { x: t.slot.x + t.slot.w / 2, y: t.slot.y + t.slot.h / 2 };
}
function moveSel(dir) {
  if (!tiles.length) return;
  if (selIdx < 0 || !tiles[selIdx]) {
    const fg = tiles.findIndex((t) => t.data.isForeground);
    setSel(fg >= 0 ? fg : 0);
    return;
  }
  const c = centerOf(tiles[selIdx]);
  let best = -1;
  let bestScore = Infinity;
  tiles.forEach((t, i) => {
    if (i === selIdx) return;
    const o = centerOf(t);
    const dx = o.x - c.x;
    const dy = o.y - c.y;
    let main;
    let cross;
    if (dir === 'left') { main = -dx; cross = Math.abs(dy); }
    else if (dir === 'right') { main = dx; cross = Math.abs(dy); }
    else if (dir === 'up') { main = -dy; cross = Math.abs(dx); }
    else { main = dy; cross = Math.abs(dx); }
    if (main <= 4) return;
    const score = main + cross * 2;
    if (score < bestScore) { bestScore = score; best = i; }
  });
  if (best >= 0) setSel(best);
}
document.addEventListener('keydown', (e) => {
  if (state === 'idle') return;
  const k = e.key;
  if (k === 'Escape') { e.preventDefault(); close(-1); return; }
  if (state !== 'open' && state !== 'opening') return;
  if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
    e.preventDefault();
    moveSel(k.slice(5).toLowerCase());
  } else if (k === 'Enter') {
    e.preventDefault();
    close(selIdx >= 0 ? selIdx : -1);
  } else if (k === 'Tab') {
    e.preventDefault();
    if (tiles.length) setSel(((selIdx < 0 ? -1 : selIdx) + (e.shiftKey ? tiles.length - 1 : 1)) % tiles.length);
  }
});

// ---------- 接主进程 ----------
if (shell.onWallpaperUpdate) shell.onWallpaperUpdate((w) => setWallpaper(w));
if (shell.getWallpaper) shell.getWallpaper().then((w) => setWallpaper(w)).catch(() => { });
if (shell.onMissionControlShow) {
  shell.onMissionControlShow((p) => {
    if (!p) return;
    if (p.type === 'open') open(p);
    else if (p.type === 'update') update(p);
    else if (p.type === 'close') close(-1);
  });
}
// 窗口被主进程藏起来（失焦等）以后，下次打开从头来（含正在开场动画时被取消，中止挂起的 pushLive）
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    seq++;
    hideLive();
    clearAnimTimer();
    state = 'idle';
  }
});
