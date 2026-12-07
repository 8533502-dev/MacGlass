#!/usr/bin/env node
/**
 * MacGlass 发布前自动化安全防线（零外部依赖，Windows / macOS 通用）。
 * 专门守护历史上反复出现的高危同类型 bug，任何一条回归都会在 publish:update 前直接拦截：
 *   1. 全屏游戏免打扰总闸（防止游戏被误判成截图遮罩、触发角/手势/热键/Mac键位/Alt+Tab 打断游戏）
 *   2. 程序坞全应用交互与纯净托盘唤醒（WeGame / GameViewer / 微信 / 快捷方式等）
 *   3. 启动保护与更新器对齐（单实例锁、回滚标记）
 *   4. 高刷/1000Hz 鼠标与空闲降噪流畅度防退化
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const mainJs = read('main.js');
const dockJs = read('renderer/dock.js');
const menubarJs = read('renderer/menubar.js');
const widgetsJs = read('renderer/widgets.js');
const win32Svc = read('services/win32-service.js');
const bridgeCs = read('services/win32-bridge.cs');
const keysCs = read('services/win32-bridge-keys.cs');
const trayCs = read('services/win32-bridge-tray.cs');
const perfCs = read('services/win32-bridge-perf.cs');
const perfSvcJs = read('services/perf-service.js');
const bootGuard = read('services/boot-guard.js');
const preloadJs = read('preload.js');
const pkg = JSON.parse(read('package.json'));

// 动态全项目扫描：IPC 链路、拖拽标题栏防遮挡、全屏伪元素防吞点击、DOM ID 防空指针
function checkDragRegionsSafe() {
  const htmlFiles = fs.readdirSync(path.join(ROOT, 'renderer')).filter((f) => f.endsWith('.html'));
  for (const f of htmlFiles) {
    const html = read(path.join('renderer', f));
    if (!html.includes('-webkit-app-region: drag')) continue;
    // 有拖拽区必须有子树 no-drag 覆盖，且标题栏 h1 不允许 position:absolute left:0 right:0 盖住左上角按钮
    if (!/-webkit-app-region:\s*no-drag/.test(html)) return false;
    if (!/\*\s*\{\s*-webkit-app-region:\s*no-drag/.test(html)) return false;
    if (/\.titlebar\s+h1\s*\{[^}]*position:\s*absolute[^}]*left:\s*0[^}]*right:\s*0/i.test(html)) return false;
  }
  return true;
}

function checkIpcFullWiring() {
  const exposed = new Set(['fileUrl']);
  for (const m of preloadJs.matchAll(/^\s+([a-zA-Z0-9_]+)\s*:/gm)) exposed.add(m[1]);
  const mainAndServices = [mainJs, ...fs.readdirSync(path.join(ROOT, 'services')).filter((f) => f.endsWith('.js')).map((f) => read(path.join('services', f)))].join('\n');
  const handles = new Set([...mainAndServices.matchAll(/ipcMain\.(?:handle|on)\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]));
  for (const m of preloadJs.matchAll(/ipcRenderer\.(?:invoke|sendSync|send)\(\s*['"]([^'"]+)['"]/g)) {
    if (!handles.has(m[1])) return false;
  }
  for (const f of fs.readdirSync(path.join(ROOT, 'renderer')).filter((x) => x.endsWith('.js'))) {
    const src = read(path.join('renderer', f));
    for (const m of src.matchAll(/macShell\.([a-zA-Z0-9_]+)/g)) {
      if (!exposed.has(m[1])) return false;
    }
  }
  return true;
}

function checkRendererDomAndOverlays() {
  const htmlFiles = fs.readdirSync(path.join(ROOT, 'renderer')).filter((f) => f.endsWith('.html'));
  for (const hf of htmlFiles) {
    const html = read(path.join('renderer', hf));
    const lines = html.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (/::(?:before|after)/.test(lines[i]) && /inset:\s*0/.test(lines[i])) {
        const block = lines.slice(i, i + 5).join(' ');
        if (!/pointer-events:\s*none/.test(block)) return false;
      }
    }
    const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/gi)].map((m) => m[1]));
    const scripts = [...html.matchAll(/<script[^>]*src=["']\.?\/?([^"']+)["']/gi)].map((m) => path.basename(m[1]));
    for (const sf of scripts) {
      const sp = path.join(ROOT, 'renderer', sf);
      if (!fs.existsSync(sp)) continue;
      const js = fs.readFileSync(sp, 'utf8');
      if (js.includes("new DragEvent('drop'") || js.includes('new DragEvent("drop"')) return false;
      for (const m of js.matchAll(/document\.getElementById\(\s*['"]([^'"]+)['"]\s*\)\./g)) {
        const id = m[1];
        if (!ids.has(id) && !js.includes(`id = '${id}'`) && !js.includes(`id="${id}"`)) return false;
      }
    }
  }
  return true;
}

const checks = [
  // 1. 全屏游戏 vs 截图遮罩隔离 + 0ms 前台同步
  ['game-overlay-isolation', bridgeCs.includes('GameWindowClasses') && bridgeCs.includes('PointerClippedTo(fg)) return false') && bridgeCs.includes('toolOverlay')],
  ['game-fg-0ms-fs', bridgeCs.includes('{ "fs", fs }') && win32Svc.includes('Boolean(msg.fs)') && mainJs.includes('applyGameFullscreenInstant(fs)')],
  ['game-guard-central-gate', mainJs.includes('function isGameGuardActive()') && mainJs.includes('isGameGuardActive() || overlayActive || updateBusy') && mainJs.includes('isGameGuardActive() || isQuitting') && mainJs.includes('if (!s || overlayActive || isGameGuardActive()) return;') && mainJs.includes('__syncGameGlobalShortcuts')],
  ['game-keys-full-passthrough', keysCs.includes('static bool IsGameFullscreenNow(') && (keysCs.match(/IsGameFullscreenNow\(/g) || []).length >= 5],

  // 2. 程序坞与菜单栏托盘全应用交互 & 托盘纯净唤醒
  ['dock-pure-tray-wake', trayCs.includes('if (wake)') && trayCs.includes('SendPost(ic, WM_LBUTTONDBLCLK') && win32Svc.includes('wake: Boolean(wake)')],
  ['dock-wake-need-tray-fallback', bridgeCs.includes('if (trayFirst) return "need-tray";') && bridgeCs.includes('IsHiddenShowUnsafeApp') && bridgeCs.includes('MonitorFromWindow(h, 0') && bridgeCs.includes('WakeGetLayeredAttr')],
  ['menubar-tray-drawer-wake', menubarJs.includes('renderTrayDrawer(true);') && menubarJs.includes('menuEsc(trayOpen);') && menubarJs.includes('if (!kind && window.macShell.wakeApp)')],
  ['dock-universal-matching', dockJs.includes('function findMatchingTray(') && dockJs.includes('function wakeOrLaunch(') && dockJs.includes('function procMatches(') && !dockJs.includes('appDirOf(a.path)')],
  ['dock-closed-loop-activate', mainJs.includes("ipcMain.handle('dock-activate'") && dockJs.includes('window.macShell.dockActivate(') && read('preload.js').includes("ipcRenderer.invoke('dock-activate'")],
  ['dock-launch-auto-wake', mainJs.includes('const wRes = await win32.wakeApp(') && mainJs.includes('exeForLogin(nextObj.target)')],

  // 3. 启动回滚保护对齐
  ['boot-guard-alignment', pkg.name === 'mac-glass-shell' && mainJs.includes("'mac-glass-shell'") && bootGuard.includes('__mgBootGuardCancel') && bootGuard.includes('--mg-after-update')],

  // 4. 流畅丝滑度防退化
  ['smoothness-guards', menubarJs.includes('ptrMoveRaf') && dockJs.includes('dockPtrRaf') && dockJs.includes('Math.abs(E - lay.extra) > 0.08') && mainJs.includes('lastSysBroadcastJson') && widgetsJs.includes('let isFsHidden = false;')],

  // 5. 性能加速电源自动恢复与电池保护
  ['perf-boost-safe-restore', perfCs.includes('if (!ac)') && perfCs.includes('EmptyWorkingSet') && perfSvcJs.includes('perf-restore.json') && perfSvcJs.includes('recoverIfNeeded') && mainJs.includes('perfSvc.shutdown()') && mainJs.includes('perfSvc.setInGame(next)')],

  // 6. 全窗口交互与 IPC 完整性（防标题栏拖拽吞点击、防遮罩吞点击、防 IPC 断链、防空 ID 崩溃）
  ['ui-drag-no-overlap', checkDragRegionsSafe()],
  ['ipc-full-wiring', checkIpcFullWiring()],
  ['renderer-dom-integrity', checkRendererDomAndOverlays()],

  // 7. 240Hz 原生级流畅度、GPU 零重排合成与 2× 高清防放大发糊
  ['gpu-compositor-smoothness',
    dockJs.includes('scale3d(') &&
    dockJs.includes('sl.s * 0.5') &&
    dockJs.includes('frame(ts);') &&
    read('renderer/dock.html').includes('--t: var(--t2') &&
    mainJs.includes('lastWinBroadcastJson') &&
    !read('renderer/launchpad.html').includes('backdrop-filter:') &&
    !read('renderer/mission-control.html').includes('backdrop-filter:') &&
    read('renderer/mission-control.js').includes('curTransforms')],

  // 8. 最小化/还原零闪烁交接 & UIA 自绘标题栏前置拦截 + 程序坞悬停预览防回归
  ['genie-zero-flash-handoff',
    read('renderer/genie.js').includes('preserveDrawingBuffer: true') &&
    read('renderer/genie.js').includes('prewarmTexture') &&
    read('renderer/genie.js').includes('payload.waitGo') &&
    read('renderer/genie.js').includes('minPresentMs') &&
    read('services/genie-controller.js').includes('function unparkWin(') &&
    read('services/genie-controller.js').includes('{ waitGo: true') &&
    read('services/genie-controller.js').includes('{ alreadyHidden: true') &&
    read('services/genie-controller.js').includes('const target = hasTile ? targetFor(key) : appTarget(') &&
    read('services/genie-controller.js').includes('handledAt.delete(key)') &&
    mainJs.includes('function isGoodTrayMeta(') &&
    mainJs.includes('wake-genie:') &&
    mainJs.includes('windowMinimized.set(String(hwnd), true)') &&
    read('services/win32-bridge-desktopmouse.cs').includes('HitCachedUiaMin') &&
    read('services/win32-bridge-desktopmouse.cs').includes('HitLearnedMin') &&
    read('services/win32-bridge-desktopmouse.cs').includes('learned-min-btns.json') &&
    read('services/win32-bridge-desktopmouse.cs').includes('MaybeProbeUiaMin') &&
    read('services/win32-bridge.cs').includes('BridgeDwmFlush()') &&
    read('services/win32-bridge.cs').includes('WindowShowsAtStrict') &&
    mainJs.includes('fgSnapAt.get') &&
    dockJs.includes('scheduleHoverPreview') &&
    dockJs.includes('inWinPopover') &&
    dockJs.includes('const peakS = opts.fromHover') &&
    !dockJs.includes('window.macShell.minimizeWindow(visible[0].hwnd') &&
    dockJs.includes('const goodThumbs = new Set()') &&
    dockJs.includes('existing.classList.remove(\'genie-hidden\', \'genie-slot\')') &&
    dockJs.includes('genieRevealPending.has(String(w.hwnd))') &&
    mainJs.includes('function resolveWindowThumbPath(') &&
    mainJs.includes('dockMinMarkedAt') &&
    read('renderer/dock.html').includes('.cf-stage')],

  // 9. 右上角菜单栏托盘与程序坞单数据源双向同步 & 防托盘图标漏显守卫
  ['menubar-dock-tray-sync',
    mainJs.includes('function normalizeTrayIcons(') &&
    mainJs.includes('if (!ic || ic.hidden) continue;') &&
    mainJs.includes('const syncDockSoon =') &&
    mainJs.includes('function findAppWindowForTray(') &&
    mainJs.includes('function findTrayWinMeta(') &&
    mainJs.includes('genie.expandFromTray')],
  ['tray-no-missing-icons',
    trayCs.includes('HWND_MESSAGE') &&
    trayCs.includes('if (nim == NIM_ADD) ic.Hidden = false;') &&
    trayCs.includes('HiResIcon.FromExePng(pid)') &&
    read('services/win32-bridge-traystray.cs').includes('HWND_MESSAGE') &&
    read('services/win32-bridge-hiresicon.cs').includes('FromExePng') &&
    read('services/win32-service.js').includes('function trayRebroadcast(') &&
    menubarJs.includes('mask === false') &&
    menubarJs.includes('has-folded')],

  // 10. 原生 DWM 架构五项核心升级防退化（1ms 原生遮罩、DWM 实时悬停预览、全弹窗精准穿透、Tahoe 折射玻璃、任务栏急救）
  ['native-dwm-arch-upgrades',
    read('services/win32-bridge-desktopmouse.cs').includes('UpdateLayeredWindow') &&
    read('services/win32-bridge-desktopmouse.cs').includes('cover-drop') &&
    read('services/win32-service.js').includes('function dropMinCover(') &&
    read('services/win32-bridge-livethumb.cs').includes('showfit ') &&
    dockJs.includes('syncWinPopoverLiveThumbs') &&
    dockJs.includes('function inVisibleEl(') &&
    read('services/win32-bridge.cs').includes('case "taskbar-recover":') &&
    mainJs.includes('MacGlass 一键恢复任务栏.lnk')],

  // 11. 六大旗舰体验升级防退化（圆角磁贴图标包+右键换图标、macOS 指针自动备份还原、Tahoe 环境取色、拼音秒搜+多场景 Dock、任务栏急救脚本、i18n）
  ['flagship-six-upgrades',
    read('services/icon-pack-service.js').includes('class IconPackService') &&
    // 圆角磁贴图标包已按用户要求删掉（2026-12-07），只留右键单应用自定义图标，别再加回来
    !fs.existsSync(path.join(ROOT, 'renderer/assets/icon-packs/tahoe-squircle')) &&
    !read('renderer/settings.html').includes('pop-iconpack') &&
    read('services/icon-pack-service.js').includes('saveCustomIconFile(') &&
    read('services/win32-bridge-cursors.cs').includes('cursors-apply') &&
    read('services/win32-bridge-cursors.cs').includes('cursors-restore') &&
    fs.existsSync(path.join(ROOT, 'services/cursors/macos/m/Arrow.cur')) &&
    fs.existsSync(path.join(ROOT, 'services/cursors/macos/s/Arrow.cur')) &&
    fs.existsSync(path.join(ROOT, 'services/cursors/macos/l/Arrow.cur')) &&
    read('services/store.js').includes("macCursorSize: 'm'") &&
    read('services/genie-controller.js').includes('settleMs') &&
    mainJs.includes('syncMacCursors(true)') &&
    mainJs.includes('extractAmbientFromJpg') &&
    read('renderer/dock.html').includes('--ambient-rgb') &&
    read('renderer/dock.html').includes('body.glass-classic #dock-slab') &&
    dockJs.includes('pickCustomIcon') &&
    read('renderer/pinyin-search.js').includes('window.mgPinyin') &&
    read('renderer/launchpad.js').includes('window.mgPinyin') &&
    read('renderer/spotlight.js').includes('window.mgPinyin') &&
    read('services/store.js').includes('switchDockScene(') &&
    read('renderer/control-center.html').includes('cc-scene-pills') &&
    fs.existsSync(path.join(ROOT, 'scripts/MacGlass-TaskbarRecovery.cmd')) &&
    read('renderer/i18n.js').includes('window.mgI18n')],

  // 12. 240Hz 神奇效果显示呈现、流畅度与交互防退化（零分配 bufferSubData、曲面 SDF 抗锯齿、顶部托盘中心判向、柔和淡出交接、快速连点抢占清理）
  ['genie-240hz-quality',
    read('renderer/genie.js').includes('gl.bufferSubData(') &&
    read('renderer/genie.js').includes('thumbCy < winCy') &&
    read('renderer/genie.js').includes('roundedBoxSdf(') &&
    read('renderer/genie.js').includes('webglcontextlost') &&
    read('renderer/genie.js').includes('onGenieFadeout') &&
    read('services/genie-controller.js').includes('function preemptWaiters()') &&
    read('services/genie-controller.js').includes('function clampRectToDisplay(') &&
    read('services/genie-controller.js').includes("g.webContents.send('genie-fadeout'")],

  // 13. 线上零 Bug 稳定自愈架构（主进程异常隔离、渲染进程重载回灌、鼠标桥接退避自愈、时光机快照与配置迁移）
  ['production-resilience-watchdog',
    mainJs.includes("process.on('uncaughtException'") &&
    mainJs.includes("process.on('unhandledRejection'") &&
    mainJs.includes("app.on('render-process-gone'") &&
    win32Svc.includes('function scheduleDesktopMouseHeal()') &&
    read('services/store.js').includes('createSnapshot(') &&
    read('services/store.js').includes('restoreSnapshot(') &&
    read('services/store.js').includes('importConfig(')],

  // 14. 效率套件完整守护（Dock 3D Cover Flow、增强版台前调度、机械翻页钟、Steam 聚类抽屉、两列快捷键面板）
  ['airdeck-flagship-features',
    dockJs.includes('function layoutCoverFlow(') &&
    read('renderer/dock.html').includes('.cf-stage') &&
    mainJs.includes("ipcMain.on('stage-merge'") &&
    mainJs.includes("ipcMain.on('stage-close'") &&
    mainJs.includes("ipcMain.on('stage-hover'") &&
    read('renderer/widgets.js').includes('flipclock(') &&
    read('services/app-catalog.js').includes("return 'steam'") &&
    read('renderer/settings.html').includes('class="sc-grid"')],

  // 15. 锁定经典丝滑原味神奇效果参数（绝不允许被误改为过急曲线、负 LOD 闪烁或白边闪光，确保 240Hz 三缓冲 DWM 零闪屏）
  ['genie-classic-curve-locked',
    read('renderer/genie.js').includes('easeInOutSine(clamp01(t / 0.45))') &&
    read('renderer/genie.js').includes('const start = (1 - v) * 0.3;') &&
    read('renderer/genie.js').includes('Math.pow(easeInOutSine(q), 1.25)') &&
    read('renderer/genie.js').includes('const minFrames = 3;') &&
    read('renderer/genie.js').includes('payload.justUnparked ? 55 : 28') &&
    !read('renderer/genie.js').includes('texture(uTex, clampedUv, -0.35)')],

  // 16. 程序坞右侧最小化缩略图永不卡在图标回退态（指纹必含 genieThumb & minSnapThumb，还原时必清 minSnapTried）
  ['dock-min-thumb-fingerprint',
    dockJs.includes('minSnapThumb.get(k)') &&
    dockJs.includes('genieThumb.get(k)') &&
    dockJs.includes('blankThumbs.delete(s)') &&
    mainJs.includes('minSnapTried.delete(k)')],

  // 17. 程序坞右侧最小化缩略图不设 8 个硬上限（至少 20 个，超宽由程序坞自动缩放平滑承接）
  ['dock-min-no-low-cap',
    !dockJs.includes('.slice(-8)') &&
    dockJs.includes('.slice(-24)')],

  // 18. 程序坞点击防作用域崩溃 + 全黑缩略图强制走 DWM 补截 + macOS 台前调度拖放合组/点桌面/全屏隐退完整守护
  ['dock-stage-routing-and-minsnap-guard',
    mainJs.indexOf('function isGameWinInfo(') > 0 &&
    mainJs.indexOf('function isGameWinInfo(') < mainJs.indexOf('function stageTryRouteActivate(') &&
    mainJs.includes('const isRejected = diskThumb &&') &&
    mainJs.includes('async function stageCombine(') &&
    mainJs.includes('async function stageToggleDesktopReveal(') &&
    read('renderer/stage-manager.js').includes('setPointerCapture(')],

  // 19. 台前调度侧栏绝不「点了没反应」：操作排队带超时（一步卡住不连累后面）；点卡片不先把卡片藏掉（主进程没切成也还能再点）
  ['stage-click-never-dead',
    mainJs.includes('function stageQueue(fn, label)') &&
    !mainJs.includes('stage.busy = stage.busy.then(() =>') &&
    read('renderer/stage-manager.js').includes('function markFlyingOut(card)') &&
    !/closeMenu\(\);\s*d\.card\.classList\.add\('flying-out'\)/.test(read('renderer/stage-manager.js'))],

  // 20. 台前调度开着时从程序坞点开最小化窗口：收舞台 + 程序坞展开合成同一次动画（以前两段互相打断：图标上先冒出一个窗口再突然变大）
  ['stage-dock-restore-one-anim',
    mainJs.includes('async function stageRestoreFromDock(info)') &&
    mainJs.includes("stageQueue(() => stageRestoreFromDock(info), 'dock-restore')") &&
    read('services/genie-controller.js').includes('async function restorePlan(hwnd, info)')],

  // 21. 台前调度飞行动画落到卡片时：和卡片同样的裁切 + 圆角（不再变成一个方块），起飞点用页面量好的卡片位置
  ['stage3d-card-match',
    read('renderer/genie.js').includes('uniform vec4 uCrop;') &&
    read('renderer/genie.js').includes('STAGE_CARD_RADIUS') &&
    mainJs.includes("ipcMain.on('stage-rects'") &&
    read('renderer/stage-manager.js').includes('function reportCardRects()')],

  // 22. 控制中心快捷开关照 macOS 2×1 控制：横排（图标在左、名称在右）两列；编辑态底栏只留重置 / 添加控制 / 完成
  ['cc-tiles-horizontal',
    /\.tile \{[^}]*flex-direction: row;/.test(read('renderer/control-center.html')) &&
    /\.cc-tiles-grid \{[^}]*repeat\(2, minmax\(0, 1fr\)\)/.test(read('renderer/control-center.html')) &&
    read('renderer/control-center.html').includes('body.cc-editing #btn-quit') &&
    !read('renderer/control-center.html').includes('id="btn-stage"')],

  // 23. 台前调度选「神奇漏斗」时：漏斗横着收进侧栏卡片（像 Dock 放在侧边），并且同样裁切 + 圆角落到卡片上
  ['stage-genie-side',
    read('renderer/genie.js').includes('function genieGeometrySide(') &&
    read('renderer/genie.js').includes('else if (anim.sideFunnel) genieGeometrySide(') &&
    read('renderer/genie.js').includes('if (anim.cardMatch) {')],

  // 24. 点桌面推开窗口再收回：推不走被最小化的窗口，只有「一最小化就缩回托盘」的才从托盘拿回来；
  //     推开期间用户点 × 关掉（藏起来）的窗口保持关着（Link Duo「关了刷新一下桌面又冒出来」）
  ['reveal-keep-closed',
    read('services/win32-bridge-reveal.cs').includes('(minToTray && !IsWindowVisible(h))') &&
    !read('services/win32-bridge-reveal.cs').includes('if (IsIconic(h) || !IsWindowVisible(h)) ShowWindowAsync(h, 4')],

  // 25. 最小化：不等对方回应 + 核对真的最小化了，不肯就补发 SC_MINIMIZE；还是不行，神奇效果不假装收进程序坞
  ['minimize-verified',
    bridgeCs.includes('MgShowWindowAsync(minH, 6 /* SW_MINIMIZE */)') &&
    bridgeCs.includes('0xF020 /* SC_MINIMIZE */') &&
    read('services/genie-controller.js').includes('res.iconic === false')],

  // 26. 全屏判断：别的软件铺满整屏的置顶透明浮层（不是前台）不算全屏；前台窗口被系统藏起来不算；QUNS 不再无条件信
  ['fullscreen-no-overlay',
    read('services/win32-bridge-topcover.cs').includes('h != fgNow && GetAncestor(h, 3 /* GA_ROOTOWNER */) != fgNow') &&
    bridgeCs.includes('fsCloaked') &&
    bridgeCs.includes('!(hasThickFrame && hasCaption) && SHQueryUserNotificationState')],

  // 27. 游戏识别不只靠写死的名单：Windows 游戏栏记的游戏 + Steam 游戏目录
  ['game-exes',
    read('services/win32-bridge-gameexes.cs').includes('GameConfigStore') &&
    mainJs.includes('isGameExePath(w.exePath)')],

  // 28. MacGlass 卡住（主进程 / 程序坞 / 菜单栏不响应）8 秒：任务栏守护进程先把任务栏还给用户，恢复后再藏
  ['watchdog-heartbeat',
    bridgeCs.includes('StartWatchdogHeartbeat();') &&
    bridgeCs.includes('QueryUnbiasedInterruptTime') &&
    read('services/win32-service.js').includes("stdio: ['pipe', 'ignore', 'ignore']") &&
    mainJs.includes('win32.setWatchdogHealth(')],

  // 29. 台前调度拖拽：拖侧栏卡片时窗口临时整屏宽（卡片不被窗口边裁掉），动画从松手处起飞；
  //     拖窗口时侧栏露出来，在侧栏上松手收进侧栏（改大小、贴边分屏不算）
  ['stage-drag',
    read('renderer/stage-manager.js').includes('window.macShell.stageDragWide(true)') &&
    read('renderer/stage-manager.js').includes('draggedScreenRect(d.card)') &&
    mainJs.includes("ipcMain.on('stage-drag-wide'") &&
    mainJs.includes('function stageOnWinMove(') &&
    mainJs.includes('win32.setWinMoveHandler(stageOnWinMove)') &&
    bridgeCs.includes('"win-move"')],

  // 30. 程序坞「计算机」：资源管理器是系统外壳，不拿 explorer.exe 名下的托盘图标（蓝牙、音量）去唤醒，直接开此电脑
  ['dock-finder-no-tray-wake',
    mainJs.includes("const shellExplorer = s.id === 'finder'") &&
    mainJs.includes('if (!shellExplorer && (ic || s.pid))')],

  // 31. 设置侧栏：不重复列「关于本机」（账户卡片就是它），「软件更新」只在有新版本时出现；选中底色用 macOS 的 --sel，不用亮蓝
  ['settings-sidebar-plan',
    (() => { const h = read('renderer/settings.html'); return (h.match(/data-pane="about"/g) || []).length === 1 && h.includes('id="nav-upd" data-pane="update"') && h.includes('.st-nav-item.active { background: var(--sel)'); })()],

  // 32. 程序坞悬停预览：底下的截图和上面盖的系统实时缩略图同样按窗口比例居中放（contain），不然偏方/偏竖的窗口会叠出两层
  ['dock-preview-one-layer',
    /\.win-pop-thumb-box\[data-live-hwnd\] \.win-pop-thumb \{\s*object-fit: contain;/.test(read('renderer/dock.html')) &&
    read('services/win32-bridge-livethumb.cs').includes('if (fitAspect && srcW > 0 && srcH > 0)')],

  // 33. 程序坞玻璃（1:1 macOS）：底下垫系统实时模糊、跟着玻璃动；拖窗口碰到上沿先顿住，只吞真人的移动，不和系统拖动循环抢窗口
  ['dock-glass-blur-resist',
    read('renderer/dock.js').includes('function slabFollowTick()') &&
    mainJs.includes("ipcMain.on('dock-slab'") &&
    read('services/win32-bridge-dockblur.cs').includes('AccentState = 3') &&
    // 模糊层的圆角交给系统（SetWindowRgn 对模糊无效，四个角会露出直角），往里收一点
    read('services/win32-bridge-dockblur.cs').includes('DWMWA_WINDOW_CORNER_PREFERENCE */, ref round') &&
    !read('services/win32-bridge-dockblur.cs').includes('SetWindowRgn(h,') &&
    read('services/win32-bridge-dockblur.cs').includes('cp.ExStyle |= 0x80 | 0x08000000 | 0x20 | 0x8;') &&
    read('services/win32-bridge-desktopmouse.cs').includes('WinFix.DockResist(mv.pt.X, mv.pt.Y, mv.time)') &&
    // 阻力只是顿一下：推够 16 逻辑像素或一直推 0.25 秒就放下去（40 像素真鼠标推不动，2026-12-07 用户反馈）
    // 程序坞底下的系统模糊关掉了（圆角对不齐，用户两次指出）：别再打开；桌面 F5 图标闪一下
    read('services/win32-service.js').includes("dockBlurLine = 'blur 0';") &&
    read('services/win32-bridge-desktopmouse.cs').includes('static void DesktopRefreshBlink()') &&
    // 手感（2026-12-07 用户定的）：这次拖动停在程序坞上沿推不过去；松手从上沿再往下拖才下去
    read('services/win32-bridge-windowguard.cs').includes('dkPassed = v.B > dockT - dockPushPx;') &&
    !read('services/win32-bridge-windowguard.cs').includes('time - dkHeldAt >= 250') &&
    mainJs.includes('push: Math.round(16 * sf)') &&
    // 深色程序坞的底色要压得住底下白色窗口的模糊
    /--dock-tint: rgba\(28, 28, 32, 0\.(5[5-9]|6\d)\)/.test(read('renderer/dock.html'))],

  // 35. 控制中心的毛玻璃底色要压得住白色窗口（白字要看得清）；启动台自定义图标按快捷方式指向的程序找、不垫白底
  ['cc-legible-on-white',
    /body\.has-bd \{ --cc-panel: rgba\(36, 36, 40, 0\.(6[5-9]|[7-9]\d)\)/.test(read('renderer/control-center.html')) &&
    read('renderer/control-center.html').includes(".cc-bd::after { content: ''; position: absolute; inset: 0; background: var(--cc-panel); pointer-events: none; }")],
  ['launchpad-custom-icon',
    read('renderer/launchpad.js').includes('for (const raw of [app.iconFrom, app.target, app.path])') &&
    read('renderer/launchpad.js').includes('packUrls.has(url)') &&
    read('renderer/launchpad.js').includes('function queueIconRecheck(')],

  // 34. 图标缓存认程序文件的修改时间：软件更新换了图标，程序坞跟着换（文件名带修改时间，浏览器缓存也换掉）
  ['icon-cache-follows-exe',
    bridgeCs.includes('File.GetLastWriteTimeUtc(exePath).Ticks') &&
    bridgeCs.includes('safeName + stamp + (isShell')],
];

const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
if (failed.length) {
  console.error('[安全防线未通过] 以下防回归守卫被破坏：' + failed.join(', '));
  process.exit(1);
}
console.log(`安全防线校验通过（${checks.length}/${checks.length}）`);
