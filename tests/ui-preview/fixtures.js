// 预览用的假数据：模拟 main.js 通过 IPC 给各个界面的数据。各界面需要什么就往这里加。
// 图标/壁纸放在 tests/ui-preview/.assets（不进 git，Mac 上从系统里转出来的）
const path = require('path');
const ASSETS = process.env.PREVIEW_ASSETS || path.join(__dirname, '.assets');
const icon = (n) => path.join(ASSETS, `${n}.png`);

const settings = {
  hideWindowsTaskbar: true, quickLookEnabled: true, dockAutoHide: true, hotCornersEnabled: true,
  fullscreenAutoHide: true, autoStart: false, themeMode: process.env.THEME || 'dark', stageManagerEnabled: false,
  trafficLightsEnabled: false, widgetsEnabled: false, dockScale: 1, dockMagnification: true, glassOpacity: 0.72,
  islandEnabled: true, clipboardEnabled: true, autoCheckUpdates: true, minimizeEffect: 'genie',
};

const state = {
  schemaVersion: 3,
  settings,
  pinnedTrayApps: [],
  hiddenTrayApps: [],
  desktopStickyNote: '今天要做的事',
  pinnedApps: [
    { id: 'finder', name: '访达', icon: 'finder', target: 'explorer', processMatch: 'explorer' },
    { id: 'launchpad', name: '启动台', icon: 'launchpad', target: '__spotlight__', processMatch: '' },
    { id: 'browser', name: '浏览器', icon: 'browser', target: 'msedge', processMatch: 'msedge' },
    { id: 'terminal', name: '终端', icon: 'terminal', target: 'wt', processMatch: 'windowsterminal' },
    { id: 'notes', name: '备忘录', icon: 'notes', target: 'notepad', processMatch: 'notepad' },
    { id: 'calc', name: '计算器', icon: 'calc', target: 'calc', processMatch: 'calculatorapp' },
    { id: 'settings', name: '系统设置', icon: 'settings', target: 'ms-settings:', processMatch: 'systemsettings' },
  ],
  todos: [
    { id: 't1', text: '整理本周的选题', category: 'P0', done: false, createdAt: Date.now() },
    { id: 't2', text: '回复客户邮件', category: 'P1', done: true, createdAt: Date.now() },
  ],
  quickNote: '# 随笔记\n\n下午三点开会',
  shelfFiles: [],
  clipboardHistory: [
    { id: 'c1', text: 'https://github.com/8533502-dev/MacGlass', ts: Date.now() - 60000 },
    { id: 'c2', text: '会议纪要：确定下周发布', ts: Date.now() - 3600000 },
  ],
  recentAlerts: [
    { source: 'Claude Code', title: '任务完成', body: '已经发布 0.3.0', ts: Date.now() - 120000 },
  ],
};

const windows = [
  { hwnd: '1001', title: '微信', processName: 'WeChat', exePath: 'C:\\Program Files\\Tencent\\WeChat\\WeChat.exe', iconPath: icon('Messages'), isMinimized: false, isForeground: false },
  { hwnd: '1002', title: '新标签页 - Microsoft Edge', processName: 'msedge', exePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', iconPath: icon('Safari'), isMinimized: false, isForeground: true },
  { hwnd: '1003', title: '音乐', processName: 'cloudmusic', exePath: 'C:\\Program Files\\Netease\\CloudMusic\\cloudmusic.exe', iconPath: icon('Music'), isMinimized: false, isForeground: false },
  { hwnd: '1004', title: '报表.xlsx - Excel', processName: 'EXCEL', exePath: 'C:\\Program Files\\Microsoft Office\\EXCEL.EXE', iconPath: icon('Calendar'), isMinimized: true, isForeground: false, thumbPath: path.join(ASSETS, 'wall-light.jpg') },
];

const systemInfo = {
  battery: 82, charging: false, hasBattery: true, wifi: true, wifiName: 'Home-5G', bluetooth: true,
  volume: 45, muted: false, brightness: 70, cpu: 12, mem: 48, foregroundTitle: '新标签页 - Microsoft Edge',
  foregroundProcess: 'msedge', foregroundApp: 'Microsoft Edge', isFullscreen: false, isMaximized: false,
};

// 启动台用：模拟用户电脑上的开始菜单（含一堆开发包工具、文档、管理工具），过一遍真正的分类逻辑
const { buildCatalog } = require('../../services/app-catalog');
const iconNames = ['Safari', 'Mail', 'Music', 'Notes', 'Calendar', 'Photos', 'Maps', 'Messages', 'Reminders', 'Calculator', 'App Store', 'System Settings', 'Finder'];
const W32 = 'C:\\Windows\\system32\\';
const rawApps = [
  ['微信', 'C:\\Program Files\\Tencent\\Weixin\\Weixin.exe', '微信'], ['QQ', 'C:\\Program Files\\Tencent\\QQNT\\QQ.exe', ''],
  ['钉钉', 'C:\\x\\DingTalk.exe', ''], ['飞书', 'C:\\x\\Feishu.exe', ''], ['Google Chrome', 'C:\\x\\chrome.exe', ''],
  ['Microsoft Edge', 'C:\\x\\msedge.exe', ''], ['Visual Studio Code', 'C:\\x\\Code.exe', ''], ['Cursor', 'C:\\x\\Cursor.exe', ''],
  ['Antigravity', 'C:\\x\\Antigravity.exe', ''], ['网易云音乐', 'C:\\x\\cloudmusic.exe', ''], ['QQ音乐', 'C:\\x\\QQMusic.exe', ''],
  ['全民K歌', 'C:\\x\\QMKG.exe', ''], ['听歌识曲', 'C:\\x\\tgsq.exe', ''], ['虎牙直播', 'C:\\x\\Huya.exe', ''], ['哔哩哔哩', 'C:\\x\\bilibili.exe', ''],
  ['剪映专业版', 'C:\\x\\JianyingPro.exe', ''], ['Adobe Photoshop 2025', 'C:\\x\\Photoshop.exe', ''], ['Figma', 'C:\\x\\Figma.exe', ''],
  ['OBS Studio', 'C:\\x\\obs64.exe', ''], ['Steam', 'C:\\x\\steam.exe', ''], ['WPS Office', 'C:\\x\\wps.exe', ''], ['Notion', 'C:\\x\\Notion.exe', ''],
  ['百度网盘', 'C:\\x\\BaiduNetdisk.exe', ''], ['WinRAR', 'C:\\x\\WinRAR.exe', 'WinRAR'], ['Snipaste', 'C:\\x\\Snipaste.exe', ''],
  ['Link Duo', 'C:\\x\\Link Duo.exe', ''], ['NVIDIA App', 'C:\\x\\NVIDIA app.exe', ''], ['Clash Verge', 'C:\\x\\clash-verge.exe', ''],
  ['某个新软件', 'D:\\apps\\foo.exe', ''],
  ['记事本', W32 + 'notepad.exe', 'Accessories'], ['画图', W32 + 'mspaint.exe', 'Accessories'], ['任务管理器', W32 + 'Taskmgr.exe', 'System Tools'],
  ['Application Verifier (X64)', W32 + 'appverif.exe', 'Windows Kits'], ['x64 Native Tools Command Prompt for VS 2022', W32 + 'cmd.exe', 'Visual Studio 2022\\Visual Studio Tools\\VC'],
  ['Documentation for Desktop Apps', 'https://x', 'Windows Kits'], ['控制台 RAR 中文手册', 'C:\\x\\Rar.txt', 'WinRAR'], ['卸载 WinRAR', 'C:\\x\\uninstall.exe', 'WinRAR'],
  ['Computer Management', W32 + 'compmgmt.msc', 'Windows Tools'], ['Event Viewer', W32 + 'eventvwr.msc', 'Windows Tools'], ['Disk Cleanup', W32 + 'cleanmgr.exe', 'Windows Tools'],
  ['Character Map', W32 + 'charmap.exe', 'Windows Tools'], ['Remote Desktop Connection', W32 + 'mstsc.exe', 'Accessories'], ['ODBC Data Sources (64-bit)', W32 + 'odbcad32.exe', 'Windows Tools'],
].map(([name, target, folder]) => ({ name, target, folder, path: `C:\\lnk\\${name}.lnk`, source: 'startmenu' }));
rawApps.push({ name: '计算器', aumid: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App', path: 'shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App', source: 'store' });
rawApps.push({ name: '照片', aumid: 'Microsoft.Windows.Photos_8wekyb3d8bbwe!App', path: 'shell:AppsFolder\\Microsoft.Windows.Photos_8wekyb3d8bbwe!App', source: 'store' });
rawApps.push({ name: '设置', aumid: 'windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel', path: 'shell:AppsFolder\\windows.immersivecontrolpanel', source: 'store' });
const installedApps = buildCatalog(rawApps).map((a, i) => ({ ...a, iconPath: icon(iconNames[i % iconNames.length]) }));

function wallpaperFixture() {
  const fs = require('fs');
  const p = process.env.WALL || path.join(ASSETS, 'wall-sonoma.jpg');
  if (!fs.existsSync(p)) return null;
  return { dataUrl: 'data:image/jpeg;base64,' + fs.readFileSync(p).toString('base64'), width: 1920, height: 1920,
    topLuma: Number(process.env.WALL_TOP_LUMA || 0.35), luma: Number(process.env.WALL_LUMA || 0.4) };
}

const nowPlaying = { hasSession: true, title: '晴天', artist: '周杰伦', album: '叶惠美', isPlaying: true, position: 62, duration: 269 };

module.exports = {
  ASSETS,
  // invoke 类：方法名 -> 返回值（可以是函数）
  invoke: {
    getState: () => state,
    getSystemInfo: () => systemInfo,
    listWindows: () => windows,
    listTrayApps: () => [],
    // 托盘图标（设置 → 菜单栏 用）
    getTrayIcons: () => [
      { id: 't1', processName: 'Weixin', uid: 1, tip: '微信', png: 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="#07c160"/></svg>') },
      { id: 't2', processName: 'ToDesk', uid: 2, tip: 'ToDesk', png: 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="#1f7bff"/></svg>') },
      { id: 't3', processName: 'steam', uid: 3, tip: 'Steam' },
      { id: 't4', processName: 'clash-verge', uid: 4, tip: 'Clash Verge 2.5.10', appName: 'Clash Verge' },
      { id: 't5', processName: 'explorer', guid: 'vol', tip: '扬声器 (USB): 46%' },
    ],
    listInstalledApps: () => installedApps,
    getWallpaper: () => wallpaperFixture(),
    systemPower: () => ({ ok: true }),
    listLocalFiles: () => [],
    listDownloadsStack: () => [],
    getVolume: () => 45,
    getBrightness: () => 70,
    getNowPlaying: () => nowPlaying,
    getIslandActivity: () => ({ privacy: { mic: false, cam: false } }),
    getCurrentLyrics: () => null,
    getResolvedTheme: () => settings.themeMode === 'light' ? 'light' : 'dark',
    getAppVersion: () => '0.4.0',
    getAboutInfo: () => ({ machineName: 'DESKTOP-PC', cpuCount: 16, totalRamGb: 32, resolution: '2560 × 1440' }),
    checkForUpdates: () => ({ ok: true, hasUpdate: false, currentVersion: '0.4.0' }),
    extractIcon: () => null,
  },
  // 页面加载后依次推送的事件：频道 -> 数据
  events: {
    'state-update': state,
    'windows-update': windows,
    'system-info': systemInfo,
    'media-update': nowPlaying,
    'theme-update': settings.themeMode === 'light' ? 'light' : 'dark',
    'wallpaper-update': wallpaperFixture(),
  },
};
