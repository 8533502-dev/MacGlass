// 灵动岛中枢（日程 / 待办 / 专注 / 喝水 / 天气 / 系统 / 文件）主进程这一半：
//   数据存 userData/hub.json（只收白名单里的键，写盘合并 0.4 秒）
//   剪贴板历史存 userData/clip/（clip.json + 图片），最近 30 条 + 固定的
//   .ics 导入、天气（Open-Meteo，含日出日落 / 逐小时 / 7 天）、按 IP 定位、系统性能和蓝牙电量（bridge 常驻 hub 进程）
const { encodePngFile } = require('./png-worker');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KEYS = new Set(['events', 'todos', 'water', 'focus', 'weather', 'prefs', 'fired', 'evDone']);
const CLIP_MAX = 30;

function create({ app, clip, nativeImage, dialog, net, win32, send, sensitive }) {
  const dir = app.getPath('userData');
  const file = path.join(dir, 'hub.json');
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { data = {}; }
  let saveTimer = null;
  function saveSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try { fs.writeFileSync(file + '.tmp', JSON.stringify(data)); fs.renameSync(file + '.tmp', file); } catch { }
    }, 400);
  }
  function flush() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
      try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(data)); fs.renameSync(file + '.tmp', file); } catch {
        try { fs.writeFileSync(file, JSON.stringify(data)); } catch { }
      }
    }
    if (clipTimer) { clearInterval(clipTimer); clipTimer = null; }
    if (clipSaveTimer) {
      clearTimeout(clipSaveTimer);
      clipSaveTimer = null;
      try { fs.mkdirSync(clipDir, { recursive: true }); fs.writeFileSync(clipFile + '.tmp', JSON.stringify(clips)); fs.renameSync(clipFile + '.tmp', clipFile); } catch {
        try { fs.writeFileSync(clipFile, JSON.stringify(clips)); } catch { }
      }
    }
  }
  function load() { return data; }
  function save(key, value) {
    if (!KEYS.has(key)) return false;
    data[key] = value;
    saveSoon();
    return true;
  }

  // ───── 网络 ─────
  async function getJson(url, ms = 9000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try {
      const f = net && typeof net.fetch === 'function' ? net.fetch.bind(net) : fetch;
      const r = await f(url, { signal: ctl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } finally { clearTimeout(t); }
  }
  const wxCache = new Map();
  async function weather(city) {
    const lat = Number(city && city.lat), lon = Number(city && city.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { ok: false, error: 'bad-city' };
    const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    const c = wxCache.get(key);
    if (c && Date.now() - c.t < 10 * 60 * 1000) return c.v;
    try {
      const j = await getJson('https://api.open-meteo.com/v1/forecast'
        + `?latitude=${lat}&longitude=${lon}`
        + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m'
        + '&hourly=temperature_2m,weather_code,is_day,precipitation_probability'
        + '&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max,uv_index_max'
        + '&timezone=auto&forecast_days=7');
      const cur = j.current || {};
      const h = j.hourly || {};
      const times = h.time || [];
      let start = times.findIndex((t) => String(t).slice(0, 13) === String(cur.time || '').slice(0, 13));
      if (start < 0) start = 0;
      const hourly = [];
      for (let i = start; i < Math.min(times.length, start + 24); i++) {
        hourly.push({ time: times[i], temp: h.temperature_2m[i], code: h.weather_code[i], isDay: h.is_day[i] === 1, pop: (h.precipitation_probability || [])[i] });
      }
      const d = j.daily || {};
      const daily = (d.time || []).map((t, i) => ({
        date: t, code: d.weather_code[i], max: d.temperature_2m_max[i], min: d.temperature_2m_min[i],
        sunrise: (d.sunrise || [])[i], sunset: (d.sunset || [])[i], pop: (d.precipitation_probability_max || [])[i], uv: (d.uv_index_max || [])[i],
      }));
      const v = {
        ok: true, fetchedAt: Date.now(),
        current: { temp: cur.temperature_2m, feels: cur.apparent_temperature, humidity: cur.relative_humidity_2m, wind: cur.wind_speed_10m, code: cur.weather_code, isDay: cur.is_day === 1, time: cur.time },
        hourly, daily,
      };
      wxCache.set(key, { t: Date.now(), v });
      return v;
    } catch (e) {
      if (c) return { ...c.v, stale: true };
      return { ok: false, error: String((e && e.message) || e) };
    }
  }
  async function geocode(q) {
    q = String(q || '').trim().slice(0, 60);
    if (!q) return [];
    try {
      const j = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=zh&format=json`);
      return (j.results || []).map((r) => ({ name: r.name, admin1: r.admin1 || '', country: r.country || '', lat: r.latitude, lon: r.longitude }));
    } catch { return []; }
  }
  // 按网络出口 IP 粗略定位到城市（用户点「自动定位」时才查）
  async function locate() {
    const tries = [
      async () => { const j = await getJson('https://ipapi.co/json/', 6000); return { name: j.city, admin1: j.region, lat: j.latitude, lon: j.longitude }; },
      async () => { const j = await getJson('https://ipwho.is/', 6000); return { name: j.city, admin1: j.region, lat: j.latitude, lon: j.longitude }; },
    ];
    for (const t of tries) {
      try {
        const r = await t();
        if (!r || !Number.isFinite(Number(r.lat))) continue;
        // IP 库给的是英文名（Zhengzhou / Henan Sheng）：用地名搜索换成中文，取离定位点最近的那个
        try {
          const list = await geocode(r.name);
          const near = list
            .map((c) => ({ c, d: Math.hypot(c.lat - r.lat, c.lon - r.lon) }))
            .sort((a, b) => a.d - b.d)[0];
          if (near && near.d < 1.5) return { ok: true, city: { ...near.c, lat: r.lat, lon: r.lon } };
        } catch { }
        return { ok: true, city: r };
      } catch { }
    }
    return { ok: false };
  }

  // ───── .ics 导入 ─────
  const icsTzCache = new Map();
  function icsZonedDate(y, mo, da, hr, mi, sc, tz) {
    try {
      let fmt = icsTzCache.get(tz);
      if (!fmt) {
        fmt = new Intl.DateTimeFormat('en-US', {
          timeZone: tz, hour12: false,
          year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit',
        });
        icsTzCache.set(tz, fmt);
      }
      const guess = Date.UTC(y, mo - 1, da, hr, mi, sc);
      const parts = {};
      for (const p of fmt.formatToParts(new Date(guess))) if (p.type !== 'literal') parts[p.type] = Number(p.value);
      const ph = parts.hour === 24 ? 0 : parts.hour;
      const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, ph, parts.minute, parts.second);
      return new Date(guess + (guess - asUtc));
    } catch {
      return new Date(y, mo - 1, da, hr, mi, sc);
    }
  }
  function icsDate(v, params) {
    v = String(v || '').trim();
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
    if (!m) return null;
    const allDay = !m[4] || /VALUE=DATE(?!-)/i.test(params || '');
    let d;
    if (allDay) d = new Date(+m[1], +m[2] - 1, +m[3]);
    else if (m[7]) d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)));
    else {
      const tzm = /TZID=([^;:]+)/i.exec(params || '');
      const tz = tzm ? tzm[1].replace(/^["']|["']$/g, '').trim() : '';
      d = tz ? icsZonedDate(+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] || 0), tz) : new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    }
    return { d, allDay };
  }
  const p2 = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const hm = (d) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  function parseIcs(text) {
    const lines = String(text || '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
    const out = [];
    let ev = null, inAlarm = false;
    for (const raw of lines) {
      const line = raw.trimEnd();
      if (line === 'BEGIN:VEVENT') { ev = {}; inAlarm = false; continue; }
      if (line === 'END:VEVENT') { if (ev) out.push(ev); ev = null; inAlarm = false; continue; }
      if (!ev) continue;
      if (line === 'BEGIN:VALARM') { inAlarm = true; continue; }
      if (line === 'END:VALARM') { inAlarm = false; continue; }
      const i = line.indexOf(':');
      if (i < 0) continue;
      const head = line.slice(0, i), val = line.slice(i + 1);
      const name = head.split(';')[0].toUpperCase(), params = head.slice(name.length);
      const unesc = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
      if (inAlarm) {
        if (name === 'TRIGGER' && !/VALUE=DATE-TIME/i.test(params) && ev.remind == null) {
          const m = /^-?P(?:(\d+)W)?(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/.exec(val);
          if (m) ev.remind = (+(m[1] || 0)) * 10080 + (+(m[2] || 0)) * 1440 + (+(m[3] || 0)) * 60 + (+(m[4] || 0));
        }
        continue;
      }
      if (name === 'SUMMARY') ev.title = unesc(val);
      else if (name === 'DTSTART') ev.start = icsDate(val, params);
      else if (name === 'DTEND') ev.end = icsDate(val, params);
      else if (name === 'LOCATION') ev.location = unesc(val);
      else if (name === 'DESCRIPTION') ev.notes = unesc(val).slice(0, 500);
      else if (name === 'UID') ev.uid = val;
      else if (name === 'STATUS') ev.status = val.toUpperCase();
      else if (name === 'RRULE') {
        const f = /FREQ=(\w+)/.exec(val);
        ev.repeat = f ? ({ DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' }[f[1].toUpperCase()] || 'none') : 'none';
      }
    }
    return out.filter((e) => e.start && e.start.d && !isNaN(e.start.d) && e.status !== 'CANCELLED').slice(0, 3000).map((e) => {
      const s = e.start, en = e.end;
      const id = 'ics-' + crypto.createHash('md5').update(String(e.uid || '') + (e.title || '') + s.d.toISOString()).digest('hex').slice(0, 12);
      const ds = ymd(s.d);
      return {
        id, src: 'ics', title: (e.title || '（无标题）').slice(0, 120), date: ds, allDay: s.allDay,
        start: s.allDay ? '' : hm(s.d), end: !s.allDay && en && en.d ? (ymd(en.d) === ds ? hm(en.d) : '24:00') : '',
        remind: Number.isFinite(e.remind) ? e.remind : (s.allDay ? -1 : 10), repeat: e.repeat || 'none',
        location: e.location || '', notes: e.notes || '',
      };
    });
  }
  async function importIcs(parentWin) {
    const opts = { title: '导入日历（.ics）', properties: ['openFile', 'multiSelections'], filters: [{ name: '日历文件', extensions: ['ics', 'ical', 'ifb'] }] };
    const r = parentWin && !parentWin.isDestroyed() ? await dialog.showOpenDialog(parentWin, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
    let events = [];
    for (const f of r.filePaths.slice(0, 10)) {
      try { if (fs.statSync(f).size < 20 * 1024 * 1024) events = events.concat(parseIcs(fs.readFileSync(f, 'utf8'))); } catch { }
    }
    return { ok: true, events };
  }

  // ───── 剪贴板历史 ─────
  const clipDir = path.join(dir, 'clip');
  const clipFile = path.join(clipDir, 'clip.json');
  let clips = [];
  try { clips = JSON.parse(fs.readFileSync(clipFile, 'utf8')) || []; } catch { clips = []; }
  let clipSeq = null;
  let clipTimer = null;
  let clipSaveTimer = null;
  let ignoreUntilSeq = null; // 我们自己写回剪贴板的那一次不记
  let clipErr = '';
  function clipSave() {
    if (clipSaveTimer) return;
    clipSaveTimer = setTimeout(() => {
      clipSaveTimer = null;
      try { fs.mkdirSync(clipDir, { recursive: true }); fs.writeFileSync(clipFile + '.tmp', JSON.stringify(clips)); fs.renameSync(clipFile + '.tmp', clipFile); } catch { }
    }, 500);
  }
  function clipTrim() {
    const pinned = clips.filter((c) => c.pinned);
    const rest = clips.filter((c) => !c.pinned);
    const keep = rest.slice(0, CLIP_MAX);
    for (const c of rest.slice(CLIP_MAX)) if (c.img) { try { fs.unlinkSync(c.img); } catch { } }
    clips = [...pinned, ...keep].sort((a, b) => b.at - a.at);
  }
  // 看起来像密钥 / 令牌：不记进剪贴板历史（已经记下的只显示打码的，点了照样拷原文）
  function looksSecret(text) {
    const t = String(text || '').trim();
    if (t.length < 20 || t.length > 5000) return false;
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(t)) return true;
    if (/\s/.test(t)) return false; // 有空格、换行的是普通文字
    if (/^(sk|pk|rk)-[A-Za-z0-9_-]{16,}$/.test(t)) return true; // OpenAI / MiniMax / Stripe…
    if (/^(gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}$/.test(t) || /^xox[abprs]-[A-Za-z0-9-]{10,}$/.test(t)) return true;
    if (/^AKIA[0-9A-Z]{16}$/.test(t) || /^AIza[0-9A-Za-z_-]{30,}$/.test(t)) return true;
    if (/^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/.test(t)) return true; // JWT
    if (/^[a-z]+:\/\//i.test(t) || /^[0-9a-f]+$/i.test(t)) return false; // 网址、十六进制（提交号）不算
    // 长串、大小写字母和数字混着、看不出单词：随机生成的令牌
    if (t.length >= 32 && /[A-Z]/.test(t) && /[a-z]/.test(t) && /[0-9]/.test(t) && !/[\u4e00-\u9fff]/.test(t) && new Set(t).size >= 20) return true;
    return false;
  }
  const maskSecret = (t) => `${String(t).trim().slice(0, 7)}••••••••••••（密钥，已隐藏）`;
  function clipPublic() {
    return clips.map((c) => ({ id: c.id, kind: c.kind, text: c.kind === 'text' ? (looksSecret(c.text) ? maskSecret(c.text) : c.text.slice(0, 2000)) : '', img: c.img || '', w: c.w || 0, h: c.h || 0, at: c.at, pinned: Boolean(c.pinned), secret: c.kind === 'text' && looksSecret(c.text) }));
  }
  function clipPush() { send('hub-clip', clipPublic()); }
  function prefs() { return data.prefs || {}; }
  let clipBusy = false;
  async function clipTick() {
    if (clipBusy || prefs().clipHistory === false) return;
    clipBusy = true;
    try {
    let r = null;
    try { r = await win32.hubClipSeq(); } catch (e) { clipErr = `seq: ${e && e.message}`; }
    if (!r || typeof r.seq !== 'number') return;
    if (clipSeq === null) { clipSeq = r.seq; return; }
    if (r.seq === clipSeq) return;
    clipSeq = r.seq;
    if (ignoreUntilSeq !== null && r.seq <= ignoreUntilSeq + 1) { ignoreUntilSeq = null; return; }
    if (r.secret) return; // 密码管理器标了「不要记录」
    try { if (sensitive && await sensitive()) return; } catch { }
    try {
      const text = await clip.readText();
      if (text && text.trim()) {
        if (looksSecret(text)) return; // 密钥、令牌不记
        const t = text.length > 20000 ? text.slice(0, 20000) : text;
        const hit = clips.find((c) => c.kind === 'text' && c.text === t);
        if (hit) { hit.at = Date.now(); } else clips.unshift({ id: crypto.randomBytes(6).toString('hex'), kind: 'text', text: t, at: Date.now() });
      } else {
        const img = await clip.readImage();
        if (img.isEmpty()) return;
        const sz = img.getSize();
        const small = img.resize({ width: 24, height: 24 }).toBitmap();
        const hash = crypto.createHash('md5').update(small).update(`${sz.width}x${sz.height}`).digest('hex').slice(0, 16);
        const hit = clips.find((c) => c.kind === 'image' && c.hash === hash);
        if (hit) hit.at = Date.now();
        else {
          fs.mkdirSync(clipDir, { recursive: true });
          const id = crypto.randomBytes(6).toString('hex');
          const big = sz.width > 1600 ? img.resize({ width: 1600, quality: 'good' }) : img;
          const p = path.join(clipDir, `${id}.png`);
          // 压 PNG 放到后台线程（主进程里压一张 1600 宽的截图要一两百毫秒，复制截图时整个界面卡一下）
          if (!(await encodePngFile(big, p))) return;
          if (clips.some((c) => c.kind === 'image' && c.hash === hash)) { try { fs.unlinkSync(p); } catch { } return; } // 删掉重复的孤儿图
          clips.unshift({ id, kind: 'image', img: p, w: sz.width, h: sz.height, hash, at: Date.now() });
        }
      }
      clipTrim();
      clipSave();
      clipPush();
    } catch (e) { clipErr = String((e && e.stack) || e).slice(0, 400); }
    } finally { clipBusy = false; }
  }
  function clipStart() {
    if (clipTimer || process.platform !== 'win32') return;
    clipTimer = setInterval(() => { clipTick(); }, 700);
  }
  async function clipCopy(id) {
    const c = clips.find((x) => x.id === id);
    if (!c) return false;
    try {
      ignoreUntilSeq = clipSeq;
      let ok = false;
      if (c.kind === 'text') ok = await clip.writeText(c.text);
      else if (c.img) ok = await clip.writeImage(nativeImage.createFromPath(c.img));
      if (!ok) { ignoreUntilSeq = null; return false; }
      c.at = Date.now();
      clips.sort((a, b) => b.at - a.at);
      clipSave();
      clipPush();
      return true;
    } catch { ignoreUntilSeq = null; return false; }
  }
  function clipPin(id, on) {
    const c = clips.find((x) => x.id === id);
    if (c) { c.pinned = Boolean(on); clipTrim(); clipSave(); clipPush(); }
    return true;
  }
  function clipRemove(id) {
    const i = clips.findIndex((x) => x.id === id);
    if (i >= 0) { const [c] = clips.splice(i, 1); if (c.img) { try { fs.unlinkSync(c.img); } catch { } } clipSave(); clipPush(); }
    return true;
  }
  function clipClear() {
    for (const c of clips) if (!c.pinned && c.img) { try { fs.unlinkSync(c.img); } catch { } }
    clips = clips.filter((c) => c.pinned);
    clipSave();
    clipPush();
    return true;
  }

  return {
    load, save, flush, weather, geocode, locate, importIcs, parseIcs,
    clipStart, clipList: clipPublic, clipDebug: () => ({ clipSeq, timer: Boolean(clipTimer), n: clips.length, clipErr, ignoreUntilSeq }), clipCopy, clipPin, clipRemove, clipClear,
    perf: () => win32.hubPerf(), bt: (fresh) => win32.hubBt(fresh),
  };
}

module.exports = { create };
