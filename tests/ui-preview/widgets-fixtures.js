// 桌面小组件预览用的假数据：FIXTURES_EXTRA=tests/ui-preview/widgets-fixtures.js
//   WLAYOUT=a / b / c 选不同的摆法（见下面 LAYOUTS）；WX=offline 模拟断网；NOMEDIA=1 没在放歌；DESKTOP_PC=1 台式机（没有电池）；EMPTY=1 照片/最近文件/应用都为空
const fs = require('fs');
const path = require('path');
const base = require('./fixtures');

const ASSETS = base.ASSETS;
const env = process.env;
const cell = (c, r) => ({ x: 24 + c * 194, y: 52 + r * 194 });
const W = (id, type, size, c, r, extra) => ({ id, type, size, ...cell(c, r), ...(extra || {}) });

const LAYOUTS = {
  // 天气 / 日历 / 音乐 / 提醒事项 / 照片 / 应用 / 最近文件
  a: [
    W('wx-m', 'weather', 'm', 0, 0), W('wx-s', 'weather', 's', 0, 1), W('clock', 'clock', 's', 1, 1), W('wx-l', 'weather', 'l', 0, 2),
    W('cal-m', 'calendar', 'm', 2, 0), W('cal-l', 'calendar', 'l', 2, 1), W('month', 'month', 's', 2, 3), W('wc-s', 'worldclock', 's', 3, 3),
    W('music-m', 'music', 'm', 4, 0), W('music-s', 'music', 's', 4, 1), W('sys-s', 'system', 's', 5, 1), W('rem-l', 'reminders', 'l', 4, 2),
    W('photos-l', 'photos', 'l', 6, 0), W('apps-m', 'apps', 'm', 6, 2), W('recent-m', 'recent', 'm', 6, 3),
  ],
  // 其余尺寸
  b: [
    W('wc-m', 'worldclock', 'm', 0, 0, { cities: [{ name: '北京', tz: 'Asia/Shanghai' }, { name: '旧金山', tz: 'America/Los_Angeles' }, { name: '巴黎', tz: 'Europe/Paris' }, { name: '悉尼', tz: 'Australia/Sydney' }] }),
    W('sys-m', 'system', 'm', 0, 1), W('rem-m', 'reminders', 'm', 0, 2), W('rem-s', 'reminders', 's', 0, 3), W('cal-s', 'calendar', 's', 1, 3),
    W('notes-m', 'notes', 'm', 2, 0), W('notes-s', 'notes', 's', 2, 1), W('photos-s', 'photos', 's', 3, 1), W('photos-m', 'photos', 'm', 2, 2), W('apps-s', 'apps', 's', 2, 3), W('notes-l2', 'notes', 's', 3, 3),
    W('apps-l', 'apps', 'l', 4, 0), W('recent-l', 'recent', 'l', 4, 2),
    W('clock2', 'clock', 's', 6, 0, { city: { name: '纽约', tz: 'America/New_York' } }), W('month2', 'month', 's', 7, 0, { weekStart: 1 }),
  ],
};

const state = JSON.parse(JSON.stringify(base.invoke.getState()));
state.settings.widgetsEnabled = true;
state.settings.desktopWidgets = LAYOUTS[env.WLAYOUT || 'a'] || LAYOUTS.a;
state.desktopStickyNote = '周五前交方案\n买咖啡豆';
state.todos = [
  { id: 't1', text: '整理本周的选题', category: 'P0', done: false },
  { id: 't2', text: '回复客户邮件', category: 'P1', done: false },
  { id: 't3', text: '下午三点开会', category: 'P1', done: false },
  { id: 't4', text: '给猫买粮', category: 'P2', done: false },
  { id: 't5', text: '早就做完的事', category: 'P1', done: true },
];
state.pinnedApps = [
  ...state.pinnedApps,
  { id: 'music', name: '网易云音乐', target: 'C:\\x\\cloudmusic.exe', iconPath: path.join(ASSETS, 'Music.png'), processMatch: 'cloudmusic' },
  { id: 'mail', name: '邮件', target: 'C:\\x\\mail.exe', iconPath: path.join(ASSETS, 'Mail.png'), processMatch: 'mail' },
  { id: 'photos', name: '照片', target: 'C:\\x\\photos.exe', iconPath: path.join(ASSETS, 'Photos.png'), processMatch: 'photos' },
  { id: 'maps', name: '地图', target: 'C:\\x\\maps.exe', iconPath: path.join(ASSETS, 'Maps.png'), processMatch: 'maps' },
  { id: 'msg', name: '微信', target: 'C:\\x\\weixin.exe', iconPath: path.join(ASSETS, 'Messages.png'), processMatch: 'weixin' },
  { id: 'store', name: '应用商店', target: 'ms-windows-store:', iconPath: path.join(ASSETS, 'App Store.png'), processMatch: '' },
  { id: 'cal', name: '日历', target: 'outlookcal:', iconPath: path.join(ASSETS, 'Calendar.png'), processMatch: '' },
  { id: 'rem', name: '提醒事项', target: 'ms-todo:', iconPath: path.join(ASSETS, 'Reminders.png'), processMatch: '' },
  { id: 'nsf', name: '没有图标的应用', target: 'C:\\x\\foo.exe', processMatch: 'foo' },
];

const sys = env.DESKTOP_PC
  ? { batteryPercent: 100, isCharging: true, hasBattery: false, memoryLoad: 63, foregroundApp: '访达' }
  : { batteryPercent: 76, isCharging: Boolean(env.CHARGING), hasBattery: true, memoryLoad: 58, foregroundApp: '访达' };

const nowPlaying = env.NOMEDIA ? { hasSession: false } : { hasSession: true, title: '晴天', artist: '周杰伦', album: '叶惠美', isPlaying: true, position: 62, duration: 269, appId: 'cloudmusic.exe', thumbnailPath: path.join(ASSETS, 'wall-light.jpg') };

// Open-Meteo 的样子：当前 + 6 小时 + 6 天
function weather() {
  if (env.WX === 'offline') return { ok: false, error: 'net::ERR_INTERNET_DISCONNECTED' };
  const now = new Date();
  const hh = now.getHours();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const night = env.WX === 'night';
  const codes = env.WX === 'rain' ? [61, 63, 80, 61, 3, 2] : [0, 1, 2, 3, 2, 1];
  return {
    ok: true, fetchedAt: Date.now(),
    current: { temp: night ? 3.4 : 12.6, code: codes[0], isDay: !night, time: `${iso(now)}T${String(hh).padStart(2, '0')}:00` },
    hourly: Array.from({ length: 6 }, (_, i) => ({ time: `${iso(now)}T${String((hh + i) % 24).padStart(2, '0')}:00`, temp: 12 + i * 0.7, code: codes[i], isDay: !night && (hh + i) % 24 < 18 })),
    daily: Array.from({ length: 6 }, (_, i) => { const d = new Date(now); d.setDate(d.getDate() + i); return { date: iso(d), code: [0, 3, 61, 71, 95, 2][i], max: [15, 13, 9, 4, 11, 14][i], min: [3, 5, 2, -3, 1, 4][i] }; }),
  };
}

const photoFiles = ['wall-sonoma.jpg', 'wall-light.jpg', 'wall-dark.jpg'].map((n) => path.join(ASSETS, n)).filter((p) => fs.existsSync(p));
const dataUrl = (p) => `data:image/${p.endsWith('.png') ? 'png' : 'jpeg'};base64,${fs.readFileSync(p).toString('base64')}`;
const H = 3600 * 1000;
const recent = [
  { name: '2026 年度预算.xlsx', path: 'C:\\Users\\me\\Documents\\2026 年度预算.xlsx', mtime: Date.now() - 4 * 60 * 1000, icon: '' },
  { name: '产品发布会讲稿.docx', path: 'C:\\Users\\me\\Documents\\产品发布会讲稿.docx', mtime: Date.now() - 2 * H, icon: '' },
  { name: '合同扫描件.pdf', path: 'C:\\Users\\me\\Downloads\\合同扫描件.pdf', mtime: Date.now() - 26 * H, icon: '' },
  { name: '封面设计 v3.png', path: 'C:\\Users\\me\\Pictures\\封面设计 v3.png', mtime: Date.now() - 50 * H, icon: '' },
  { name: 'notes.md', path: 'C:\\Users\\me\\notes.md', mtime: Date.now() - 80 * H, icon: '' },
  { name: '演示视频.mp4', path: 'C:\\Users\\me\\Videos\\演示视频.mp4', mtime: Date.now() - 200 * H, icon: '' },
  { name: '报价单.xlsx', path: 'C:\\Users\\me\\报价单.xlsx', mtime: Date.now() - 300 * H, icon: '' },
];

module.exports = {
  invoke: {
    getState: () => state,
    getSystemInfo: () => sys,
    getNowPlaying: () => nowPlaying,
    widgetsData: (kind, arg) => {
      if (kind === 'weather') return weather();
      if (kind === 'geocode') return [{ name: '上海', admin1: '上海市', country: '中国', lat: 31.22, lon: 121.46 }, { name: '上海街', admin1: '香港', country: '中国', lat: 22.3, lon: 114.17 }];
      if (kind === 'photos') return env.EMPTY ? [] : photoFiles.map((p, i) => ({ path: p, mtime: Date.now() - i * 40 * 24 * H }));
      if (kind === 'thumb') return arg && arg.path && fs.existsSync(arg.path) ? dataUrl(arg.path) : '';
      if (kind === 'recent') return env.EMPTY ? [] : recent;
      if (kind === 'apps') return env.EMPTY ? [] : state.pinnedApps.filter((a) => a.target !== '__spotlight__');
      return null;
    },
    widgetsOpen: () => ({ ok: true }),
  },
  events: {
    'state-update': state,
    'system-info': sys,
    'media-update': nowPlaying,
    'widgets-desktop': { desktop: true, cpu: 23 },
  },
};
