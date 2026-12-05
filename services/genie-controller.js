// 最小化 / 还原窗口的神奇效果调度：截图 → 动画第一帧画好 → 才真正最小化 → Dock 先让出格子 → 动画落进格子 → 格子里的缩略图出现 → 清掉动画。
// 还原倒过来：Dock 收起格子 → 动画从格子展开 → 窗口真正还原 → 清掉动画。
//
// 坐标约定：调用方给的 rect / target 都是屏幕 DIP（主显示器左上角为原点，副屏可以是负数）。
// 每块屏有自己的一个全屏透明动画窗口（主屏 'genie'，副屏 'genie2:<显示器id>'）。两块屏缩放可以不一样，
// 所以播放时先把坐标换成物理像素，再换成每个窗口自己的坐标：动画在物理像素上是连续的一整段，
// 窗口在左屏、Dock 在右屏也能一路飞过去，每块屏只画落在自己身上的那部分。

const os = require('os');

function createGenieController({ getWindows, screen, win32, store, getScale, refreshWindowList, onMinimized }) {
  let seq = 0;
  const waiters = new Map(); // id -> { ready, done, readyTimer, doneTimer }
  let dockMetrics = null; // Dock 窗口上报：新格子位置、各最小化格子位置（Dock 窗口内坐标）
  const snapshots = new Map(); // hwnd -> { path, rect }  最小化时的截图（还原时用）
  const handledAt = new Map(); // hwnd -> ts，防止 Dock 点的最小化又被系统最小化事件再播一遍
  let animGuard = null;
  let clearTimer = null;

  const win = (name) => {
    const w = getWindows()[name];
    return w && !w.isDestroyed() ? w : null;
  };

  function effect() {
    const s = (store.getState().settings) || {};
    if (s.reduceMotion === true) return 'none'; // 减弱动态效果：最小化 / 还原也不播动画
    if (global.__mgNoGpu) return 'none'; // 没有显卡加速：用 Windows 自己的最小化动画（见 main.js checkGpu）
    return ['genie', 'scale', 'none'].includes(s.minimizeEffect) ? s.minimizeEffect : 'genie';
  }

  // Win11 窗口有 8px 圆角，Win10 是直角
  const isWin11 = (() => {
    const m = /^10\.0\.(\d+)/.exec(os.release());
    return Boolean(m && Number(m[1]) >= 22000);
  })();
  const windowRadius = isWin11 ? 8 : 0;

  function toDip(r) {
    if (!r) return null;
    try {
      // 整个矩形一起换算（按它所在的那块屏）。逐角换算时右下角（不含边）正好落到隔壁屏上，缩放不同的两块屏会算错大小
      if (typeof screen.screenToDipRect === 'function') {
        const d = screen.screenToDipRect(null, { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top });
        return { left: Math.round(d.x), top: Math.round(d.y), right: Math.round(d.x + d.width), bottom: Math.round(d.y + d.height) };
      }
    } catch { }
    const sf = getScale();
    const b = screen.getPrimaryDisplay().bounds;
    return {
      left: Math.round(r.left / sf) - b.x,
      top: Math.round(r.top / sf) - b.y,
      right: Math.round(r.right / sf) - b.x,
      bottom: Math.round(r.bottom / sf) - b.y,
    };
  }

  // Dock 窗口内坐标 -> 显示器坐标
  function dockToDisplay(box) {
    const dock = win('dock');
    if (!dock || !box) return null;
    const db = dock.getBounds();
    return { x: box.x + db.x, y: box.y + db.y, w: box.w, h: box.h };
  }

  function fallbackTarget() {
    const b = dockDisplay().bounds;
    return { x: b.x + Math.round(b.width * 0.62), y: b.y + b.height - 62, w: 48, h: 40 };
  }

  // 目标格子：已经在 Dock 里的用它自己的位置，新最小化的用「下一个格子」的位置
  function targetFor(key) {
    const m = dockMetrics;
    if (m && m.tiles && m.tiles[key]) return dockToDisplay(m.tiles[key]);
    if (m && m.next) return dockToDisplay(m.next);
    return fallbackTarget();
  }

  // 动画层平时不隐藏，停在主屏正下方很远处（离主屏最近，缩放不变）：
  // 从隐藏重新显示一个全屏透明窗口，Windows 上第一帧要等几百毫秒，最小化就会先「顿一下」；挪个位置是即时的
  function dockDisplay() {
    const dock = win('dock');
    try { if (dock) return screen.getDisplayMatching(dock.getBounds()); } catch { }
    return screen.getPrimaryDisplay();
  }
  // 每块屏的动画窗口和它的显示器
  function genieWins() {
    const all = screen.getAllDisplays();
    const prim = screen.getPrimaryDisplay();
    const out = [];
    for (const [k, w] of Object.entries(getWindows())) {
      if (!w || w.isDestroyed()) continue;
      if (k === 'genie') out.push({ g: w, d: prim });
      else if (k.startsWith('genie2:')) {
        const d = all.find((x) => String(x.id) === k.slice(7));
        if (d) out.push({ g: w, d });
      }
    }
    return out;
  }
  // 停在自己那块屏正下方很远处（离这块屏最近，缩放不变）
  function parkRectFor(d) {
    const b = d.bounds;
    return { x: b.x + Math.round(b.width / 2), y: b.y + b.height + 6000, width: b.width, height: b.height };
  }
  function parkOne(g, d) {
    if (!g || g.isDestroyed()) return;
    g.setBounds(parkRectFor(d));
    if (!g.isVisible()) g.showInactive();
  }
  function parkAll() {
    for (const { g, d } of genieWins()) parkOne(g, d);
  }

  // DIP ↔ 物理像素（按点所在那块屏的缩放）
  function physPt(x, y) {
    try {
      if (typeof screen.dipToScreenPoint === 'function') return screen.dipToScreenPoint({ x: Math.round(x), y: Math.round(y) });
    } catch { }
    const sf = getScale();
    return { x: Math.round(x * sf), y: Math.round(y * sf) };
  }
  function sfAt(x, y) {
    try { return screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).scaleFactor || 1; } catch { return 1; }
  }
  function rectToPhys(r) {
    try {
      if (typeof screen.dipToScreenRect === 'function') {
        const q = screen.dipToScreenRect(null, { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top });
        return { left: q.x, top: q.y, right: q.x + q.width, bottom: q.y + q.height };
      }
    } catch { }
    const p = physPt(r.left, r.top);
    const sf = sfAt(r.left, r.top);
    return { left: p.x, top: p.y, right: p.x + (r.right - r.left) * sf, bottom: p.y + (r.bottom - r.top) * sf };
  }
  function targetToPhys(t) {
    const p = physPt(t.x, t.y);
    const sf = sfAt(t.x, t.y);
    return { ...t, x: p.x, y: p.y, w: t.w * sf, h: t.h * sf };
  }
  // 物理像素 → 某块屏动画窗口里的坐标
  function localFor(d) {
    const o = physPt(d.bounds.x, d.bounds.y);
    const sf = d.scaleFactor || 1;
    return { o, sf, size: { w: d.bounds.width * sf, h: d.bounds.height * sf } };
  }

  function sendDock(channel, payload) {
    const dock = win('dock');
    if (dock) dock.webContents.send(channel, payload);
  }

  function play(payload) {
    const id = ++seq;
    let readyResolve;
    let doneResolve;
    const ready = new Promise((r) => { readyResolve = r; });
    const done = new Promise((r) => { doneResolve = r; });
    // 只用动画经过的那几块屏（窗口矩形和 Dock 格子围起来的范围）
    const pr = payload.rect ? rectToPhys(payload.rect) : null;
    const pt = payload.target ? targetToPhys(payload.target) : null;
    let wins = genieWins();
    if (pr && pt) {
      const bx = [Math.min(pr.left, pt.x - pt.w / 2), Math.min(pr.top, pt.y), Math.max(pr.right, pt.x + pt.w / 2), Math.max(pr.bottom, pt.y + pt.h)];
      const hit = wins.filter(({ d }) => {
        const L = localFor(d);
        return bx[0] < L.o.x + L.size.w && bx[2] > L.o.x && bx[1] < L.o.y + L.size.h && bx[3] > L.o.y;
      });
      if (hit.length) wins = hit;
    }
    if (!wins.length) {
      readyResolve();
      doneResolve();
      return { id, ready, done };
    }
    if (clearTimer) {
      clearTimeout(clearTimer);
      clearTimer = null;
    }
    // 几个窗口都画好第一帧才算 ready，都放完才算 done
    const entry = {
      r: wins.length,
      d: wins.length,
      ready: (force) => {
        if (force !== true && --entry.r > 0) return;
        if (entry.started) return;
        entry.started = true;
        clearTimeout(entry.readyTimer);
        // 几块屏一起播：都画好第一帧后发同一个起点时间，各自按它算进度，交界处才对得上
        if (wins.length > 1) {
          const t0 = Date.now();
          for (const { g } of wins) if (!g.isDestroyed()) g.webContents.send('genie-start', { id, t0 });
        }
        readyResolve();
      },
      done: (force) => { if (force !== true && --entry.d > 0) return; clearTimeout(entry.doneTimer); waiters.delete(id); readyResolve(); doneResolve(); },
    };
    // 渲染进程没回应也不能卡住：第一帧最多等 350ms，整段最多等 1.6 秒
    entry.readyTimer = setTimeout(() => entry.ready(true), 350);
    entry.doneTimer = setTimeout(() => entry.done(true), 1600);
    waiters.set(id, entry);

    for (const { g, d } of wins) {
      const L = localFor(d);
      g.setBounds({ x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height });
      if (!g.isVisible()) g.showInactive();
      const out = { id, radius: windowRadius, ...payload, sync: wins.length > 1 };
      if (pr) out.rect = { left: (pr.left - L.o.x) / L.sf, top: (pr.top - L.o.y) / L.sf, right: (pr.right - L.o.x) / L.sf, bottom: (pr.bottom - L.o.y) / L.sf };
      if (pt) out.target = { ...pt, x: (pt.x - L.o.x) / L.sf, y: (pt.y - L.o.y) / L.sf, w: pt.w / L.sf, h: pt.h / L.sf };
      g.webContents.send('play-genie', out);
    }
    return { id, ready, done };
  }

  // ───── 显示桌面：所有窗口一起缩进各自应用在程序坞上的图标（不在程序坞右边留缩略图），再按一次一起飞回来 ─────
  const deskSnaps = new Map(); // hwnd -> { imgPath, rect, card, proc }
  function appTarget(proc) {
    const m = dockMetrics;
    const box = m && m.apps && proc ? m.apps[String(proc).toLowerCase()] : null;
    return box ? dockToDisplay(box) : targetFor('');
  }
  function playMulti(direction, items, fx) {
    const id = ++seq;
    let readyResolve, doneResolve;
    const ready = new Promise((r) => { readyResolve = r; });
    const done = new Promise((r) => { doneResolve = r; });
    const wins = genieWins();
    if (!wins.length || !items.length) { readyResolve(); doneResolve(); return { id, ready, done }; }
    if (clearTimer) { clearTimeout(clearTimer); clearTimer = null; }
    const entry = {
      r: wins.length,
      d: wins.length,
      ready: (force) => {
        if (force !== true && --entry.r > 0) return;
        if (entry.started) return;
        entry.started = true;
        clearTimeout(entry.readyTimer);
        if (wins.length > 1) {
          const t0 = Date.now();
          for (const { g } of wins) if (!g.isDestroyed()) g.webContents.send('genie-start', { id, t0 });
        }
        readyResolve();
      },
      done: (force) => { if (force !== true && --entry.d > 0) return; clearTimeout(entry.doneTimer); waiters.delete(id); readyResolve(); doneResolve(); },
    };
    entry.readyTimer = setTimeout(() => entry.ready(true), 500);
    entry.doneTimer = setTimeout(() => entry.done(true), 1800);
    waiters.set(id, entry);
    const phys = items.map((it) => ({ it, pr: rectToPhys(it.rect), pt: targetToPhys(it.target) }));
    for (const { g, d } of wins) {
      const L = localFor(d);
      g.setBounds({ x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height });
      if (!g.isVisible()) g.showInactive();
      const local = phys.map(({ it, pr, pt }) => ({
        imgPath: it.imgPath, card: Boolean(it.card),
        rect: { left: (pr.left - L.o.x) / L.sf, top: (pr.top - L.o.y) / L.sf, right: (pr.right - L.o.x) / L.sf, bottom: (pr.bottom - L.o.y) / L.sf },
        target: { ...pt, x: (pt.x - L.o.x) / L.sf, y: (pt.y - L.o.y) / L.sf, w: pt.w / L.sf, h: pt.h / L.sf },
      }));
      g.webContents.send('play-genie-multi', { id, direction, effect: fx, radius: windowRadius, items: local, sync: wins.length > 1 });
    }
    return { id, ready, done };
  }
  // list: [{ hwnd, info }]。返回 null = 不播（减弱动态效果 / 没有显卡），调用方直接收起窗口
  async function minimizeAllToApps(list) {
    const fx = effect();
    for (const { hwnd } of list) handledAt.set(String(hwnd), Date.now());
    if (fx === 'none' || !list.length) return null;
    const timeout = (ms) => new Promise((r) => setTimeout(() => r(null), ms));
    const items = (await Promise.all(list.map(async ({ hwnd, info }) => {
      const shot = await Promise.race([win32.captureWindow(hwnd).catch(() => null), timeout(700)]);
      let rect = shot && shot.rect ? toDip(shot.rect) : null;
      let imgPath = shot && shot.path;
      let card = false;
      if (!rect || !imgPath) {
        let pr = null;
        try { pr = await win32.windowNormalRect(hwnd); } catch { }
        rect = pr ? toDip(pr) : null;
        imgPath = (info && info.iconPath) || '';
        card = true;
      }
      if (!rect) return null;
      const proc = info && info.processName;
      const it = { key: String(hwnd), imgPath, rect, card, proc, target: appTarget(proc) };
      deskSnaps.set(it.key, it);
      return it;
    }))).filter(Boolean);
    if (!items.length) return null;
    for (const it of items) handledAt.set(it.key, Date.now());
    return playMulti('in', items, fx);
  }
  // 飞回来：hwnds 是还收着的窗口；返回 null = 没有截图可播，直接还原
  function restoreAllFromApps(hwnds) {
    const fx = effect();
    const items = hwnds.map((h) => deskSnaps.get(String(h))).filter(Boolean).map((it) => ({ ...it, target: appTarget(it.proc) }));
    for (const h of hwnds) { handledAt.set(String(h), Date.now()); deskSnaps.delete(String(h)); }
    if (fx === 'none' || !items.length) return null;
    return playMulti('out', items, fx);
  }
  function holdSysWhile(fn) {
    pauseSys();
    return Promise.resolve().then(fn).finally(() => resumeSysSoon());
  }

  // 台前调度：窗口缩到左边那一列（in）/ 从那一列飞回原位（out），缩放效果，不碰 Dock
  // snap: { path, rect(DIP) }，target: 左边那一格 { x(中心), y(顶), w, h }（DIP）
  async function stageMove(hwnd, snap, target, direction) {
    const key = String(hwnd);
    handledAt.set(key, Date.now());
    if (!snap || !snap.path || !snap.rect || !target || effect() === 'none') {
      return direction === 'in' ? win32.minimizeWindow(hwnd) : win32.focusWindow(hwnd);
    }
    const anim = play({ direction, effect: 'scale', imgPath: snap.path, rect: snap.rect, target, duration: direction === 'in' ? 380 : 360 });
    await anim.ready;
    pauseSys();
    let res;
    try { res = direction === 'in' ? await win32.minimizeWindow(hwnd) : await win32.focusWindow(hwnd); } finally { resumeSysSoon(); }
    await anim.done;
    clearSoon(30);
    return res;
  }

  function clearSoon(delay = 40) {
    if (clearTimer) clearTimeout(clearTimer);
    clearTimer = setTimeout(() => {
      clearTimer = null;
      if (waiters.size > 0) return;
      const wins = genieWins();
      for (const { g } of wins) g.webContents.send('genie-clear');
      setTimeout(() => {
        if (waiters.size === 0) for (const { g, d } of wins) parkOne(g, d);
      }, 34);
    }, delay);
  }

  // 等 Dock 把这个窗口的缩略图格子显示出来（最多 1.4 秒）
  const tileWaiters = new Map();
  function waitTileShown(key, ms = 1400) {
    return new Promise((resolve) => {
      const t = setTimeout(() => { tileWaiters.delete(key); resolve(false); }, ms);
      tileWaiters.set(key, () => { clearTimeout(t); tileWaiters.delete(key); resolve(true); });
    });
  }

  async function animateIn(key, imgPath, rect, card) {
    const fx = effect();
    // Dock 让出一个格子（自动隐藏时先冒出来）；顺便把动画用的截图给它，飞行途中先解码好，落地那一刻直接换上同一张图
    sendDock('genie-dock', { hwnd: key, phase: 'incoming', thumb: card ? '' : (imgPath || '') });
    const target = targetFor(key);
    const anim = play({ direction: 'in', effect: fx, imgPath, rect, target, card: Boolean(card) });
    inFlight.set(key, { id: anim.id, target });
    anim.done.then(() => setTimeout(() => { const f = inFlight.get(key); if (f && f.id === anim.id) inFlight.delete(key); }, 1500));
    return anim;
  }

  async function finishIn(key, anim) {
    await anim.done;
    const shown = waitTileShown(key);
    sendDock('genie-dock', { hwnd: key, phase: 'landed' }); // Dock 把格子里的缩略图亮出来
    refreshWindowList();
    await shown;
    clearSoon(16);
  }

  // 系统动画只在神奇效果那一下关掉：先 pause，窗口最小化/还原后过一会儿再 resume（有好几个同时播时等最后一个）
  let sysPauseCount = 0;
  // 神奇效果开着时 Windows 自己的最小化动画一直关着：窗口标题栏的「—」（微信这类自己画标题栏的也一样）
  // 都改播神奇效果，不会和系统动画叠在一起
  let holdSys = false;
  let sysResumeTimer = null;
  function pauseSys() {
    sysPauseCount++;
    clearTimeout(sysResumeTimer);
    if (animGuard) win32.pauseAnimGuard(animGuard);
  }
  function resumeSysSoon() {
    sysPauseCount = Math.max(0, sysPauseCount - 1);
    if (sysPauseCount > 0 || holdSys) return;
    clearTimeout(sysResumeTimer);
    sysResumeTimer = setTimeout(() => { if (sysPauseCount === 0 && animGuard) win32.resumeAnimGuard(animGuard); }, 450);
  }

  // Dock 上点「最小化」或右键菜单
  // pre：调用方手上已有的新鲜快照 { path, rect(DIP) }，有就不再截图
  async function minimize(hwnd, pre, info) {
    const key = String(hwnd);
    handledAt.set(key, Date.now());
    if (onMinimized) onMinimized(key);
    if (effect() === 'none') return win32.minimizeWindow(hwnd);
    let snap = pre && pre.path && pre.rect ? { path: pre.path, rect: null } : await win32.captureWindow(hwnd).catch(() => null);
    let rect = pre && pre.rect ? pre.rect : (snap && toDip(snap.rect));
    let card = false;
    if (!snap || !snap.path || !rect) {
      // 截不到（软件不让截、被挡住）：按窗口的位置播一张带应用图标的卡片，不放黑图或别的窗口
      let pr = null;
      try { pr = await win32.windowNormalRect(hwnd); } catch { }
      rect = pr ? toDip(pr) : null;
      if (!rect) return win32.minimizeWindow(hwnd);
      snap = { path: (info && info.iconPath) || '' };
      card = true;
    }
    snapshots.set(key, { path: snap.path, rect, card });
    const anim = await animateIn(key, snap.path, rect, card);
    await anim.ready; // 动画第一帧已经盖在窗口上，窗口再消失就看不出空档
    pauseSys();
    let res;
    try { res = await win32.minimizeWindow(hwnd); } finally { resumeSysSoon(); }
    refreshWindowList();
    await finishIn(key, anim);
    return res;
  }

  // 窗口自己标题栏上的「—」按钮（系统最小化事件）：窗口已经没了，用最近一次前台快照。
  // 一张快照都没有（软件不让截、窗口从没到过前台）：按窗口原来的位置播一张带应用图标的卡片，不能让窗口「直接没了」
  async function onNativeMinimize(hwnd, meta, info) {
    const key = String(hwnd);
    if (Date.now() - (handledAt.get(key) || 0) < 1200) return;
    handledAt.set(key, Date.now());
    if (onMinimized) onMinimized(key);
    if (effect() === 'none') { refreshWindowList(); return; }
    let snap = meta && meta.path && meta.rect ? { path: meta.path, rect: meta.rect } : null;
    if (!snap) {
      let pr = null;
      try { pr = await win32.windowNormalRect(hwnd); } catch { }
      const rect = pr ? toDip(pr) : null;
      if (!rect) { refreshWindowList(); return; }
      snap = { path: (info && info.iconPath) || '', rect, card: true };
    }
    snapshots.set(key, snap);
    // 系统的最小化动画一直关着（holdSys），这里窗口已经直接消失了，从最近一次的快照接着播
    animateIn(key, snap.path, snap.rect, snap.card).then((anim) => finishIn(key, anim));
    refreshWindowList();
  }

  // 还原：Dock 上点最小化的格子 / 点应用图标
  // info：窗口列表里这一项（有程序坞正在显示的缩略图 thumbPath、应用图标 iconPath）
  async function restore(hwnd, isMinimized, info) {
    const key = String(hwnd);
    // 程序坞右边没有它的格子（点关闭收到后台的、附属窗口、超出 8 个没显示的）：不从格子飞出来，直接还原。
    // 以前没格子也照样从「下一个格子」的位置飞出来，看着像从缩略图区弹出来的
    if (isMinimized && dockMetrics && dockMetrics.tiles && !dockMetrics.tiles[key]) {
      snapshots.delete(key);
      return win32.focusWindow(hwnd);
    }
    let snap = snapshots.get(key);
    // 没有「最小化那一刻」的快照（MacGlass 启动前就最小化的、程序坞补截图的、别的方式最小化的）：
    // 用程序坞格子上的那张图 + 窗口还原后的位置现凑一张，照样从格子飞回去（和 macOS 一样），不让窗口直接冒出来、格子突然没了
    if (!snap && isMinimized && effect() !== 'none') {
      let pr = null;
      try { pr = await win32.windowNormalRect(hwnd); } catch { }
      const rect = pr ? toDip(pr) : null;
      if (rect) {
        const fs = require('fs');
        const path = require('path');
        let img = '';
        const dir = info && info.thumbPath ? path.dirname(info.thumbPath) : '';
        if (dir) {
          let best = 0;
          for (const n of [`genie-${key}.jpg`, `genie-pre-${key}.jpg`, `genie-fg-${key}.jpg`]) {
            try { const t = fs.statSync(path.join(dir, n)).mtimeMs; if (t > best) { best = t; img = path.join(dir, n); } } catch { }
          }
          if (!img && fs.existsSync(info.thumbPath)) img = info.thumbPath;
        }
        snap = img ? { path: img, rect, card: false } : { path: (info && info.iconPath) || '', rect, card: true };
      }
    }
    if (effect() === 'none' || !isMinimized || !snap) {
      // 没动画也要让程序坞上的格子马上平滑收起（鼠标停在程序坞上时它不重排，不说一声格子会一直留着，鼠标一离开才突然没了）
      if (isMinimized) sendDock('genie-dock', { hwnd: key, phase: 'outgoing' });
      return win32.focusWindow(hwnd);
    }
    handledAt.set(key, Date.now());
    const target = targetFor(key);
    sendDock('genie-dock', { hwnd: key, phase: 'outgoing' }); // Dock 里的格子隐藏并收起
    const anim = play({ direction: 'out', effect: effect(), imgPath: snap.path, rect: snap.rect, target, card: Boolean(snap.card) });
    pauseSys();
    let res;
    try {
      await anim.done;
      res = await win32.focusWindow(hwnd); // 系统动画临时关着，窗口直接出现在动画最后一帧的位置
    } finally { resumeSysSoon(); }
    snapshots.delete(key);
    clearSoon(50);
    refreshWindowList();
    return res;
  }

  function onReady(id) {
    const w = waiters.get(id);
    if (w) w.ready();
  }
  function onDone(id) {
    const w = waiters.get(id);
    if (w) w.done();
  }
  // 正在飞向 Dock 的动画：Dock 的格子在这期间变了位置（刚好有应用打开 / 关掉、格子刚长完），把终点改到最新位置
  const inFlight = new Map(); // key -> { id, target }
  function onDockMetrics(m) {
    dockMetrics = m;
    for (const [key, f] of inFlight) {
      const t = targetFor(key);
      if (!t || !f.target) continue;
      if (Math.abs(t.x - f.target.x) < 0.5 && Math.abs(t.y - f.target.y) < 0.5 && Math.abs(t.w - f.target.w) < 0.5) continue;
      f.target = t;
      const pt = targetToPhys(t);
      for (const { g, d } of genieWins()) {
        if (g.isDestroyed()) continue;
        const L = localFor(d);
        g.webContents.send('genie-retarget', { id: f.id, target: { ...pt, x: (pt.x - L.o.x) / L.sf, y: (pt.y - L.o.y) / L.sf, w: pt.w / L.sf, h: pt.h / L.sf } });
      }
    }
  }
  function onDockTileShown(key) {
    const fn = tileWaiters.get(String(key));
    if (fn) fn();
  }

  // 关掉 Windows 自带的最小化动画（不然两个动画叠在一起），MacGlass 退出/崩溃时 bridge 自己恢复
  function syncSystemAnimation() {
    const want = effect() !== 'none';
    if (want && !animGuard) {
      // 用户原来开着 Windows 动画就记下来（1），以后不管守护进程怎么退出都按这个恢复
      const saved = (store.getState().settings || {}).systemMinAnimate;
      animGuard = win32.startAnimGuard(saved === 1 ? 1 : -1, (orig) => {
        if (orig === 1 && saved !== 1) store.updateSettings({ systemMinAnimate: 1 });
      });
    }
    holdSys = Boolean(want && animGuard);
    if (holdSys) win32.pauseAnimGuard(animGuard);
    if (!want && animGuard) {
      win32.stopAnimGuard(animGuard);
      animGuard = null;
    }
  }
  function shutdown() {
    if (animGuard) win32.stopAnimGuard(animGuard);
    animGuard = null;
  }

  function prune(aliveKeys) {
    for (const m of [snapshots, handledAt]) {
      for (const k of m.keys()) if (!aliveKeys.has(k)) m.delete(k);
    }
  }

  // 快速查看：窗口截图从 from（图标位置）放大到 to（窗口位置），或者反过来。rect/target 坐标同上（主屏 DIP）
  // 菜单栏右上角点应用图标、窗口原来收在托盘 / 最小化：窗口从图标里展开（和从 Dock 还原一样的效果，只是朝上）。
  // 快到最后一帧时才把点击转给应用（open），应用把窗口显示在原位，正好接上动画最后一帧
  async function expandFromTray({ imgPath, rect, key, open, iconTarget }) {
    let opened = false;
    const fire = () => { if (opened) return; opened = true; try { open(); } catch { } };
    const fx = effect();
    if (fx === 'none') { fire(); return false; }
    const dur = fx === 'scale' ? 300 : 470;
    // 和从 Dock 还原一样从底下往上：最小化着的从它在 Dock 里的格子出来（格子跟着收起），收进托盘的从 Dock 下一个空位出来
    const k = String(key || '');
    const hasTile = Boolean(k && dockMetrics && dockMetrics.tiles && dockMetrics.tiles[k]);
    // Dock 里有它最小化的格子：从格子里出来；没有：从菜单栏右上角点的那个图标里拉下来
    const target = hasTile || !iconTarget ? targetFor(k) : iconTarget;
    if (hasTile) sendDock('genie-dock', { hwnd: k, phase: 'outgoing' });
    if (k) { handledAt.set(k, Date.now()); snapshots.delete(k); }
    pauseSys();
    let t = null;
    try {
      const anim = play({ direction: 'out', effect: fx, imgPath, rect, target });
      await anim.ready;
      t = setTimeout(fire, Math.max(0, dur - 170));
      await anim.done;
    } finally {
      clearTimeout(t);
      fire();
      clearSoon(140);
      resumeSysSoon();
      refreshWindowList();
    }
    return true;
  }

  async function zoom({ imgPath, windowRect, iconRect, direction }) {
    const anim = play({
      direction: direction === 'open' ? 'out' : 'in',
      effect: 'scale',
      imgPath,
      rect: { left: windowRect.x, top: windowRect.y, right: windowRect.x + windowRect.width, bottom: windowRect.y + windowRect.height },
      target: { x: iconRect.x + iconRect.width / 2, y: iconRect.y, w: iconRect.width, h: iconRect.height },
      radius: 18,
      duration: direction === 'open' ? 280 : 240,
    });
    return {
      ready: anim.ready,
      done: anim.done.then(() => clearSoon(direction === 'open' ? 30 : 10)),
    };
  }

  return { minimizeAllToApps, restoreAllFromApps, holdSysWhile, clearSoon, park: parkAll, zoom, expandFromTray, minimize, stageMove, restore, onNativeMinimize, onReady, onDone, onDockMetrics, onDockTileShown, syncSystemAnimation, shutdown, prune, toDip };
}

module.exports = { createGenieController };
