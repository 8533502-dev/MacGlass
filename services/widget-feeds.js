// 桌面小组件的数据和「点小组件打开应用」：天气（Open-Meteo）、城市搜索、照片、照片缩略图、最近文件、常用应用。
// main.js 只接两个 IPC：widgets-data(kind, arg) 和 widgets-open(kind, arg)，逻辑都在这里。
const fs = require('fs');
const path = require('path');

const IMG_EXT = /\.(jpe?g|png|webp|gif|bmp|heic|avif)$/i;

function create({ app, shell, net, nativeImage, store, win32, focusWindow, toggleLaunchpad, installedApps }) {
  const cache = new Map(); // key -> { t, v }
  const cached = async (key, ttl, fn) => {
    const c = cache.get(key);
    if (c && Date.now() - c.t < ttl) {
      cache.delete(key);
      cache.set(key, c);
      return c.v;
    }
    const v = await fn();
    cache.delete(key);
    cache.set(key, { t: Date.now(), v });
    // 上限 48 条 LRU，避免照片缩略图 base64 无限堆积占满主进程内存
    while (cache.size > 48) cache.delete(cache.keys().next().value);
    return v;
  };

  // 走 Chromium 网络栈（跟系统代理），没有就用 Node 的 fetch
  async function getJson(url) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 9000);
    try {
      const f = net && typeof net.fetch === 'function' ? net.fetch.bind(net) : fetch;
      const r = await f(url, { signal: ctl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function weather(arg) {
    const lat = Number(arg && arg.lat);
    const lon = Number(arg && arg.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { ok: false, error: 'bad-city' };
    const key = `wx:${lat.toFixed(2)},${lon.toFixed(2)}`;
    try {
      return await cached(key, 10 * 60 * 1000, async () => {
        const url = 'https://api.open-meteo.com/v1/forecast'
          + `?latitude=${lat}&longitude=${lon}`
          + '&current=temperature_2m,weather_code,is_day'
          + '&hourly=temperature_2m,weather_code,is_day'
          + '&daily=weather_code,temperature_2m_max,temperature_2m_min'
          + '&timezone=auto&forecast_days=6';
        const j = await getJson(url);
        const cur = j.current || {};
        const hrs = j.hourly || {};
        const times = hrs.time || [];
        // 从当前这一小时开始往后 6 个
        const curHour = String(cur.time || '').slice(0, 13);
        let start = times.findIndex((t) => String(t).slice(0, 13) === curHour);
        if (start < 0) start = 0;
        const hourly = [];
        for (let i = start; i < Math.min(times.length, start + 6); i++) {
          hourly.push({ time: times[i], temp: hrs.temperature_2m[i], code: hrs.weather_code[i], isDay: hrs.is_day[i] === 1 });
        }
        const d = j.daily || {};
        const daily = (d.time || []).map((t, i) => ({ date: t, code: d.weather_code[i], max: d.temperature_2m_max[i], min: d.temperature_2m_min[i] }));
        return {
          ok: true,
          fetchedAt: Date.now(),
          current: { temp: cur.temperature_2m, code: cur.weather_code, isDay: cur.is_day === 1, time: cur.time },
          hourly,
          daily,
        };
      });
    } catch (e) {
      const c = cache.get(key);
      if (c) return { ...c.v, stale: true }; // 断网：用上次的
      return { ok: false, error: String(e && e.message || e) };
    }
  }

  async function geocode(name) {
    const q = String(name || '').trim().slice(0, 60);
    if (!q) return [];
    try {
      const j = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=zh&format=json`);
      return (j.results || []).map((r) => ({
        name: r.name, admin1: r.admin1 || '', country: r.country || '', lat: r.latitude, lon: r.longitude, tz: r.timezone || '',
      }));
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    }
  }

  // 图片文件夹：本层 + 下一层，新的在前
  function photos() {
    return cached('photos', 5 * 60 * 1000, async () => {
      let root = '';
      try { root = app.getPath('pictures'); } catch { return []; }
      const out = [];
      const scan = (dir, depth) => {
        let ents = [];
        try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const en of ents) {
          if (en.name.startsWith('.') || en.name === 'desktop.ini') continue;
          const full = path.join(dir, en.name);
          if (en.isDirectory()) { if (depth < 1 && out.length <= 600) scan(full, depth + 1); continue; }
          if (!IMG_EXT.test(en.name)) continue;
          try {
            const st = fs.statSync(full);
            if (st.size < 8 * 1024) continue; // 太小的多半是图标
            out.push({ path: full, mtime: st.mtimeMs });
          } catch { }
          if (out.length > 600) return;
        }
      };
      scan(root, 0);
      return out.sort((a, b) => b.mtime - a.mtime).slice(0, 120);
    });
  }

  // 系统缩略图（不用把整张大图读进页面）
  async function thumb(arg) {
    const p = String(arg && arg.path || '');
    const size = Math.max(64, Math.min(1024, Number(arg && arg.size) || 728));
    if (!p) return '';
    return cached(`th:${size}:${p}`, 30 * 60 * 1000, async () => {
      try {
        const img = await nativeImage.createThumbnailFromPath(p, { width: size, height: size });
        if (img && !img.isEmpty()) return img.toDataURL();
      } catch { }
      return '';
    });
  }

  async function fileIcon(p, size) {
    try {
      const img = await app.getFileIcon(p, { size: size || 'normal' });
      return img && !img.isEmpty() ? img.toDataURL() : '';
    } catch { return ''; }
  }

  // 最近打开的文件：%APPDATA%\Microsoft\Windows\Recent 里的快捷方式，跳过文件夹和已经不在的
  function recent() {
    return cached('recent', 30 * 1000, async () => {
      const dir = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Recent');
      let names = [];
      try { names = fs.readdirSync(dir).filter((n) => /\.lnk$/i.test(n)); } catch { return []; }
      const lnks = names.map((n) => {
        const full = path.join(dir, n);
        try { return { full, mtime: fs.statSync(full).mtimeMs }; } catch { return null; }
      }).filter(Boolean).sort((a, b) => b.mtime - a.mtime).slice(0, 60);
      const out = [];
      const seen = new Set();
      for (const l of lnks) {
        if (out.length >= 12) break;
        let target = '';
        try { target = shell.readShortcutLink(l.full).target || ''; } catch { continue; }
        if (!target || seen.has(target.toLowerCase())) continue;
        try { if (!fs.statSync(target).isFile()) continue; } catch { continue; }
        seen.add(target.toLowerCase());
        out.push({ name: path.basename(target), path: target, mtime: l.mtime, icon: await fileIcon(target, 'normal') });
      }
      if (out.length) return out;
      // 系统关了「显示最近打开的项目」时 Recent 是空的：退回桌面、下载、文档里最近改过的文件
      const SKIP = /^(~\$|\.)|\.(lnk|url|ini|tmp|crdownload|part|partial|download)$/i;
      const files = [];
      for (const k of ['desktop', 'downloads', 'documents']) {
        let d = '';
        try { d = app.getPath(k); } catch { continue; }
        let list = [];
        try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
        for (const e of list) {
          if (!e.isFile() || SKIP.test(e.name)) continue;
          const full = path.join(d, e.name);
          try { files.push({ full, mtime: fs.statSync(full).mtimeMs }); } catch { /* 跳过 */ }
        }
      }
      files.sort((a, b) => b.mtime - a.mtime);
      for (const f of files.slice(0, 12)) {
        out.push({ name: path.basename(f.full), path: f.full, mtime: f.mtime, icon: await fileIcon(f.full, 'normal') });
      }
      return out;
    });
  }

  // 常用应用：程序坞里固定的应用（启动台除外），图标尽量用真的
  async function apps() {
    const list = ((store.getState() || {}).pinnedApps || []).filter((a) => a && a.target && a.target !== '__spotlight__' && a.target !== '__startmenu__');
    const inst = (typeof installedApps === 'function' ? installedApps() : []) || [];
    const out = [];
    for (const a of list.slice(0, 16)) {
      const item = { id: a.id, name: a.name, target: a.target, processMatch: a.processMatch || '', icon: a.icon || '', iconPath: a.iconPath || '', iconDataUrl: a.iconDataUrl || '' };
      if (!item.icon && !item.iconPath && !item.iconDataUrl) {
        const hit = inst.find((x) => x && (x.target === a.target || x.path === a.target || x.name === a.name) && x.iconPath);
        if (hit) item.iconPath = hit.iconPath;
        else if (path.isAbsolute(a.target) && fs.existsSync(a.target)) item.iconDataUrl = await fileIcon(a.target, 'large');
      }
      out.push(item);
    }
    return out;
  }

  async function data(kind, arg) {
    if (kind === 'weather') return weather(arg);
    if (kind === 'geocode') return geocode(arg);
    if (kind === 'photos') return photos();
    if (kind === 'thumb') return thumb(arg);
    if (kind === 'recent') return recent();
    if (kind === 'apps') return apps();
    return null;
  }

  // ── 点小组件打开对应的应用 ──
  const hasProto = (scheme) => {
    try { return Boolean(app.getApplicationNameForProtocol(`${scheme}://`)); } catch { return false; }
  };
  const openUrl = async (u) => { await shell.openExternal(u); return { ok: true, target: u }; };

  // 已经开着窗口就切过去，否则启动
  async function focusOrLaunch(match, launch) {
    try {
      const wins = (await win32.listWindows()) || [];
      const w = wins.find(match);
      if (w) { await focusWindow(w.hwnd); return { ok: true, focused: w.hwnd }; }
    } catch { }
    if (launch) return launch();
    return { ok: false, error: 'not-running' };
  }

  async function openMusic(appId) {
    const id = String(appId || '');
    if (!id) return { ok: false, error: 'no-app' };
    const aumid = id.includes('!');
    const exe = id.replace(/^.*[\\/!]/, '').replace(/\.exe$/i, '').toLowerCase();
    const pkg = aumid ? id.split('!')[0].split('_')[0].toLowerCase() : '';
    const match = (w) => {
      const pn = String(w.processName || '').toLowerCase();
      const ep = String(w.exePath || '').toLowerCase();
      return pn === exe || (pkg && ep.includes(pkg));
    };
    return focusOrLaunch(match, async () => {
      if (aumid) return win32.launchTarget(`shell:AppsFolder\\${id}`);
      // 播放器缩到托盘时：再启动一次 exe，单实例的播放器会把自己的窗口拿出来
      const inst = (typeof installedApps === 'function' ? installedApps() : []) || [];
      const hit = inst.find((x) => x && /\.exe$/i.test(String(x.target || '')) && path.basename(String(x.target)).replace(/\.exe$/i, '').toLowerCase() === exe);
      if (hit) return win32.launchTarget(hit.target);
      return { ok: false, error: 'player-not-found' };
    });
  }

  async function open(kind, arg) {
    try {
      if (kind === 'clock') return openUrl(hasProto('ms-clock') ? 'ms-clock:' : 'ms-settings:dateandtime');
      if (kind === 'calendar') {
        for (const s of ['outlookcal', 'ms-outlook']) if (hasProto(s)) return openUrl(`${s}:`);
        return openUrl('https://outlook.live.com/calendar/');
      }
      if (kind === 'weather') return openUrl(hasProto('bingweather') ? 'bingweather:' : 'https://www.msn.cn/zh-cn/weather/forecast');
      if (kind === 'system') {
        const p = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'Taskmgr.exe');
        const err = await shell.openPath(p);
        return { ok: !err, error: err || undefined };
      }
      if (kind === 'music') return openMusic(arg);
      if (kind === 'app') {
        const a = arg || {};
        if (!a.target) return { ok: false };
        if (a.target === '__spotlight__') { toggleLaunchpad(); return { ok: true }; }
        const pm = String(a.processMatch || '').toLowerCase();
        return focusOrLaunch(pm && pm !== 'explorer' ? (w) => String(w.processName || '').toLowerCase() === pm : () => false, () => win32.launchTarget(a.target));
      }
      if (kind === 'path') {
        const err = await shell.openPath(String(arg || ''));
        return { ok: !err, error: err || undefined };
      }
      if (kind === 'folder' && arg === 'pictures') {
        const err = await shell.openPath(app.getPath('pictures'));
        return { ok: !err, error: err || undefined };
      }
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    }
    return { ok: false, error: 'unknown-kind' };
  }

  return { data, open };
}

module.exports = { create };
