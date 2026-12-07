// 预览用的假 macShell：invoke 类方法返回 fixtures 里的数据，on* 类方法记下回调，预览脚本用 __preview.emit 触发
const { contextBridge } = require('electron');
const fixtures = require('./fixtures');
// FIXTURES_EXTRA=某个 js 文件：导出 { invoke: {...}, events: {...} }，覆盖/补充默认假数据（各界面自己的场景用它，别改 fixtures.js）
if (process.env.FIXTURES_EXTRA) {
  const extra = require(require('path').resolve(process.env.FIXTURES_EXTRA));
  Object.assign(fixtures.invoke, extra.invoke || {});
  Object.assign(fixtures.events, extra.events || {});
}

const listeners = {};
const calls = [];
function fileUrl(p, bust) {
  if (!p) return '';
  const url = 'file://' + String(p).replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/');
  return bust ? `${url}?v=${bust}` : url;
}
// on 方法名 -> 频道名（和 preload.js 一致）
const ON = {
  onWindowsUpdate: 'windows-update', onSystemInfo: 'system-info', onStateUpdate: 'state-update', onIslandAlert: 'island-alert',
  onToggleIsland: 'toggle-island', onToggleNotif: 'toggle-notif', onSpotlightFocus: 'spotlight-focus', onLaunchpadFocus: 'launchpad-focus', onLaunchpadClose: 'launchpad-close',
  onQuickLookData: 'quicklook-data', onMediaUpdate: 'media-update', onLyricsUpdate: 'lyrics-update', onTrayAppsUpdate: 'tray-apps-update',
  onThemeUpdate: 'theme-update', onSwitcherOpen: 'switcher-open', onForceQuitOpen: 'force-quit-open', onOsdHud: 'osd-hud',
  onPlayGenie: 'play-genie', onTopBarSlide: 'top-bar-slide', onUpdateProgress: 'update-progress', onSettingsOpen: 'settings-open',
  onGenieClear: 'genie-clear', onGenieDock: 'genie-dock', onWallpaperUpdate: 'wallpaper-update', onDockPointerOut: 'dock-pointer-out', onDockPointerAt: 'dock-pointer-at', onShellExit: 'shell-exit',
  onTrayIcons: 'tray-icons', onTrayMenuEvent: 'tray-menu-event', onIslandActivity: 'island-activity',
  onDesktopMenuOpen: 'desktop-menu-open', onDesktopMenuClose: 'desktop-menu-close',
};
const api = { fileUrl, getFilePath: () => '' };
for (const [m, ch] of Object.entries(ON)) {
  api[m] = (cb) => { (listeners[ch] = listeners[ch] || []).push(cb); };
}
const clone = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
const invokeNames = Object.keys(fixtures.invoke);
for (const n of invokeNames) {
  api[n] = async (...args) => { calls.push(n); const v = fixtures.invoke[n]; return clone(typeof v === 'function' ? v(...args) : v); };
}
// 其余方法（发命令的）：记一下，返回 { ok: true }
const OTHER = ['setIgnoreMouse', 'setTopFocusable', 'updateSettings', 'pinApp', 'unpinApp', 'reorderPinnedApps', 'wakeApp', 'killPid',
  'arrangeDesktop', 'peekNativeTaskbar', 'setTrayAppVisibility', 'setDesktopStickyNote', 'setVolume', 'toggleMute', 'setBrightness',
  'focusWindow', 'minimizeWindow', 'toggleMaximizeWindow', 'tileWindow', 'setTrafficLightsExpanded', 'genieDone', 'genieReady',
  'reportDockMetrics', 'dockTileShown', 'triggerScreenshot', 'closeWindow', 'launchTarget', 'sendMediaKey', 'lockScreen', 'showDesktop',
  'missionControl', 'switchSpace', 'openRecycleBin', 'emptyRecycleBin', 'toggleTaskbar', 'toggleControlCenter', 'toggleSpotlight',
  'toggleLaunchpad', 'toggleNotif', 'toggleSwitcher', 'hideSwitcher', 'toggleForceQuit', 'hideForceQuit', 'openSettings', 'hideSettings',
  'downloadAndApplyUpdate', 'hideLaunchpad', 'hideSpotlight', 'hideControlCenter', 'openQuickLook', 'closeQuickLook', 'addTodo',
  'toggleTodo', 'deleteTodo', 'setQuickNote', 'addShelfFiles', 'removeShelfFile', 'openPath', 'revealInExplorer', 'copyText', 'quitApp',
  'trayClick', 'reportTrayRects', 'getTrayIcons', 'trayMenuCancel', 'trayMenuSkin', 'trayQuitApp', 'trayMenuRects', 'trayMenuSelect', 'trayMenuExpand'];
for (const n of OTHER) if (!api[n]) api[n] = async () => { calls.push(n); return { ok: true }; };

// 调度中心（renderer/mission-control）
if (!api.onMissionControlShow) api.onMissionControlShow = (cb) => { (listeners['mission-control-show'] = listeners['mission-control-show'] || []).push(cb); };
for (const n of ['toggleMissionControl', 'hideMissionControl', 'missionControlReady']) if (!api[n]) api[n] = async () => { calls.push(n); return { ok: true }; };
// 桌面右键菜单（renderer/context-menu）
if (!api.desktopMenuLayout) api.desktopMenuLayout = async () => ({ menuLeft: 14, menuTop: 14, subOnRight: true });
if (!api.desktopMenuChoose) api.desktopMenuChoose = async () => { calls.push('desktopMenuChoose'); };
// 桌面小组件（renderer/widgets）
for (const [m, ch] of [['onWidgetsEdit', 'widgets-edit'], ['onWidgetsDesktop', 'widgets-desktop']]) if (!api[m]) api[m] = (cb) => { (listeners[ch] = listeners[ch] || []).push(cb); };
for (const n of ['widgetsSetMode', 'widgetsRects', 'widgetsTouch', 'widgetsOpen', 'editWidgets']) if (!api[n]) api[n] = async (...a) => { calls.push(n + (a.length ? ':' + JSON.stringify(a) : '')); return { ok: true }; };
// Windows 应用通知（renderer/menubar 的横幅和通知中心）
for (const [m, ch] of [['onWinNotifications', 'win-notif-list'], ['onWinNotifBanner', 'win-notif-banner']]) if (!api[m]) api[m] = (cb) => { (listeners[ch] = listeners[ch] || []).push(cb); };
if (!api.getWinNotifications) api.getWinNotifications = async () => [];
if (!api.activateWinNotification) api.activateWinNotification = async (id) => { calls.push('activateWinNotification:' + id); return { ok: true }; };
// 台前调度侧栏（renderer/stage-manager）：__preview.emit('stage-update', {...}) 喂卡片
if (!api.onStageUpdate) api.onStageUpdate = (cb) => { (listeners['stage-update'] = listeners['stage-update'] || []).push(cb); };
for (const n of ['stageReady', 'stageRects', 'stageHover', 'stageActivate', 'stageMerge', 'stageCombine', 'stageSplit', 'stageClose', 'stageCenterFg', 'requestMinSnap']) if (!api[n]) api[n] = async (...a) => { calls.push(n + (a.length ? ':' + JSON.stringify(a).slice(0, 300) : '')); return { ok: true }; };
// 开始菜单（renderer/startmenu）
for (const [m, ch] of [['onStartMenuOpen', 'startmenu-open'], ['onStartMenuClose', 'startmenu-close'], ['onInstalledAppsUpdate', 'installed-apps-update']]) if (!api[m]) api[m] = (cb) => { (listeners[ch] = listeners[ch] || []).push(cb); };
for (const n of ['hideStartMenu', 'toggleStartMenu', 'setStartAnchor', 'runAsAdmin', 'uninstallApp', 'pinApp']) if (!api[n]) api[n] = async () => { calls.push(n); return { ok: true }; };
if (!api.startRecent) api.startRecent = async () => [];
if (!api.startUser) api.startUser = async () => ({ name: 'User', avatar: '' });
if (!api.startFileIcon) api.startFileIcon = async () => '';
if (!api.listInstalledApps) api.listInstalledApps = async () => [];
if (!api.listLocalFiles) api.listLocalFiles = async () => [];
// 设置（renderer/settings）
if (!api.hub) api.hub = async (op) => (op === 'mail-list' ? { accounts: [] } : {});
if (!api.getConflicts) api.getConflicts = async () => (process.env.PREVIEW_CONFLICTS ? JSON.parse(process.env.PREVIEW_CONFLICTS) : []);
if (!api.conflictAction) api.conflictAction = async () => [];
if (!api.listSnapshots) api.listSnapshots = async () => [];
contextBridge.exposeInMainWorld('macShell', api);
contextBridge.exposeInMainWorld('__preview', {
  emit: (ch, data) => (listeners[ch] || []).forEach((cb) => { try { cb(clone(data)); } catch (e) { console.error(e); } }),
  emitDefaults: () => {
    for (const [ch, data] of Object.entries(fixtures.events)) (listeners[ch] || []).forEach((cb) => { try { cb(clone(data)); } catch (e) { console.error(e); } });
  },
  calls: () => calls.slice(),
  fixtures: () => clone({ invoke: Object.fromEntries(invokeNames.map((n) => [n, typeof fixtures.invoke[n] === 'function' ? fixtures.invoke[n]() : fixtures.invoke[n]])), events: fixtures.events }),
  assets: fixtures.ASSETS,
});
