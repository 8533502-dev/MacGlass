// 灵动岛「日程」的日历订阅（只读）：
//  - CalDAV 账号：iCloud / 飞书 / 钉钉 / 其他（用户名 + 应用专用密码，Basic 认证）
//  - 网络日历：.ics 订阅地址（webcal:// 或 https://），比如节假日、课程表、Outlook 发布的日历
// 每 30 分钟同步一次，取 60 天前到 1 年后的日程；重复日程在这里展开成一条条具体日期，页面直接按日期显示。
// 密码用 safeStorage 加密存本机；不往服务器写任何东西。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PRESETS = {
  icloud: { name: 'iCloud', url: 'https://caldav.icloud.com/', help: '用户名填 Apple ID 邮箱；密码在 appleid.apple.com → 登录与安全 → App 专用密码 里生成' },
  feishu: { name: '飞书', url: 'https://caldav.feishu.cn/', help: '在飞书 设置 → 日历 → CalDAV 同步 里生成用户名和密码' },
  dingtalk: { name: '钉钉', url: 'https://calendar.dingtalk.com/', help: '在钉钉 日历 → 设置 → CalDAV 账户 里生成用户名和密码' },
  caldav: { name: '其他 CalDAV', url: '', help: '填 CalDAV 服务器地址（例如 https://dav.example.com/），用户名和密码' },
  ics: { name: '网络日历（.ics 链接）', url: '', help: '粘贴日历的订阅链接（webcal:// 或 https:// 开头），比如节假日、课表、Outlook 共享的日历' },
};
const COLORS = ['#ff9f0a', '#30d158', '#bf5af2', '#64d2ff', '#ff375f', '#ffd60a'];

// ───── 小工具 ─────
const p2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const hm = (d) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;
const xmlUnesc = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&amp;/g, '&');
// 取 XML 里某个标签（不管命名空间前缀）的内容
function tagAll(xml, name) {
  const re = new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}
const tag1 = (xml, name) => tagAll(xml, name)[0];
const hasTag = (xml, name) => new RegExp(`<(?:[\\w-]+:)?${name}[\\s/>]`, 'i').test(xml || '');

// ───── iCalendar 解析 + 重复展开 ─────
const tzFmtCache = new Map();
function zonedToDate(y, mo, da, hr, mi, sc, tz) {
  try {
    let fmt = tzFmtCache.get(tz);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hour12: false,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      });
      tzFmtCache.set(tz, fmt);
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
function icsTime(v, params) {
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
    d = tz ? zonedToDate(+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] || 0), tz) : new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  }
  return { d, allDay };
}
function parseVEvents(text) {
  const lines = String(text || '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let ev = null, depth = 0, alarm = false;
  const unesc = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line === 'BEGIN:VEVENT') { ev = { exdates: [] }; depth = 1; continue; }
    if (line === 'END:VEVENT') { if (ev) out.push(ev); ev = null; continue; }
    if (!ev) continue;
    if (line === 'BEGIN:VALARM') { alarm = true; continue; }
    if (line === 'END:VALARM') { alarm = false; continue; }
    const i = line.indexOf(':');
    if (i < 0) continue;
    const head = line.slice(0, i), val = line.slice(i + 1);
    const name = head.split(';')[0].toUpperCase(), params = head.slice(name.length);
    if (alarm) {
      if (name === 'TRIGGER' && !/VALUE=DATE-TIME/i.test(params) && ev.remind == null) {
        const m = /^(-)?P(?:(\d+)W)?(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/.exec(val);
        if (m) ev.remind = Math.max(0, (+(m[2] || 0)) * 10080 + (+(m[3] || 0)) * 1440 + (+(m[4] || 0)) * 60 + (+(m[5] || 0)));
      }
      continue;
    }
    if (name === 'SUMMARY') ev.title = unesc(val);
    else if (name === 'DTSTART') ev.start = icsTime(val, params);
    else if (name === 'DTEND') ev.end = icsTime(val, params);
    else if (name === 'DURATION') {
      const m = /^P(?:(\d+)W)?(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/.exec(val);
      if (m) ev.durMs = ((+(m[1] || 0)) * 7 * 1440 + (+(m[2] || 0)) * 1440 + (+(m[3] || 0)) * 60 + (+(m[4] || 0))) * 60000;
    }
    else if (name === 'LOCATION') ev.location = unesc(val);
    else if (name === 'DESCRIPTION') ev.notes = unesc(val).slice(0, 500);
    else if (name === 'UID') ev.uid = val;
    else if (name === 'STATUS') ev.status = val.toUpperCase();
    else if (name === 'RECURRENCE-ID') ev.recurId = icsTime(val, params);
    else if (name === 'EXDATE') for (const v of val.split(',')) { const t = icsTime(v, params); if (t) ev.exdates.push(ymd(t.d)); }
    else if (name === 'RRULE') {
      const r = {};
      for (const kv of val.split(';')) { const [k, v] = kv.split('='); if (k && v) r[k.toUpperCase()] = v; }
      ev.rrule = r;
    }
  }
  // 保留带 RECURRENCE-ID 的 CANCELLED 记录，供 expand() 从重复系列里排除已取消的单次日程
  return out.filter((e) => e.start && e.start.d && !isNaN(e.start.d) && (e.status !== 'CANCELLED' || e.recurId));
}
const WD = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
// 把一条（可能重复的）日程展开成 [from, to] 之间的具体开始时间
function occurrences(ev, from, to) {
  const s = ev.start.d;
  const endD = ev.end && ev.end.d;
  const r = ev.rrule;
  if (!r) return s >= from && s <= to ? [s] : (endD && endD >= from && s <= to ? [s] : []);
  const interval = Math.max(1, Number(r.INTERVAL) || 1);
  const count = Number(r.COUNT) || 0;
  const until = r.UNTIL ? (icsTime(r.UNTIL, '') || {}).d : null;
  const freq = String(r.FREQ || '').toUpperCase();
  const out = [];
  let n = 0;
  const keep = (d) => {
    if (d < s) return true;
    if (until && d > new Date(until.getTime() + 86399000)) return false;
    if (count && n >= count) return false;
    n++;
    if (d >= from && d <= to) out.push(d);
    return d <= to;
  };
  const at = (y, m, day) => new Date(y, m, day, s.getHours(), s.getMinutes(), s.getSeconds());
  let guard = 0;
  if (freq === 'DAILY') {
    for (let i = 0; guard++ < 4000; i += interval) if (!keep(at(s.getFullYear(), s.getMonth(), s.getDate() + i))) break;
  } else if (freq === 'WEEKLY') {
    const wkst = r.WKST && WD[String(r.WKST).toUpperCase()] != null ? WD[String(r.WKST).toUpperCase()] : 1; // RFC 5545 默认周一
    const rawDays = r.BYDAY ? r.BYDAY.split(',').map((x) => WD[x.slice(-2).toUpperCase()]).filter((x) => x != null) : [s.getDay()];
    const offsets = [...new Set(rawDays.map((wd) => (wd - wkst + 7) % 7))].sort((a, b) => a - b);
    const wkStart = at(s.getFullYear(), s.getMonth(), s.getDate() - ((s.getDay() - wkst + 7) % 7));
    outer: for (let w = 0; guard++ < 2000; w += interval) {
      for (const off of offsets) {
        const d = at(wkStart.getFullYear(), wkStart.getMonth(), wkStart.getDate() + w * 7 + off);
        if (!keep(d)) break outer;
      }
    }
  } else if (freq === 'MONTHLY') {
    const byday = r.BYDAY && /^(-?\d)(\w\w)$/.exec(r.BYDAY.split(',')[0]);
    const bymd = r.BYMONTHDAY ? Number(r.BYMONTHDAY.split(',')[0]) : 0;
    for (let i = 0; guard++ < 600; i += interval) {
      const y = s.getFullYear(), m = s.getMonth() + i;
      let d;
      if (byday) {
        const nth = Number(byday[1]), wd = WD[byday[2].toUpperCase()];
        if (nth > 0) { const f = new Date(y, m, 1); d = at(y, m, 1 + ((wd - f.getDay() + 7) % 7) + (nth - 1) * 7); }
        else { const l = new Date(y, m + 1, 0); d = at(y, m, l.getDate() - ((l.getDay() - wd + 7) % 7) + (nth + 1) * 7); }
      } else {
        const day = bymd < 0 ? new Date(y, m + 1, 0).getDate() + bymd + 1 : bymd || s.getDate();
        if (day > new Date(y, m + 1, 0).getDate()) continue; // 这个月没有 31 号
        d = at(y, m, day);
      }
      if (d.getMonth() !== ((m % 12) + 12) % 12) continue;
      if (!keep(d)) break;
    }
  } else if (freq === 'YEARLY') {
    for (let i = 0; guard++ < 200; i += interval) {
      const d = at(s.getFullYear() + i, s.getMonth(), s.getDate());
      if (d.getDate() !== s.getDate()) continue; // 2 月 29 日
      if (!keep(d)) break;
    }
  } else if (s >= from && s <= to) out.push(s);
  return out;
}
function expand(text, { from, to, srcId, color, calName }) {
  const vevents = parseVEvents(text);
  // 单独改过的某一次（RECURRENCE-ID）：替换原系列里那一天
  const overridden = new Map();
  for (const e of vevents) if (e.recurId) { const k = e.uid || ''; if (!overridden.has(k)) overridden.set(k, new Set()); overridden.get(k).add(ymd(e.recurId.d)); }
  const out = [];
  for (const e of vevents) {
    if (e.status === 'CANCELLED') continue;
    const dur = e.end && e.end.d ? e.end.d - e.start.d : e.durMs || (e.start.allDay ? 86400000 : 3600000);
    const skip = new Set([...(e.exdates || []), ...(!e.recurId && overridden.get(e.uid || '') ? overridden.get(e.uid || '') : [])]);
    for (const d of occurrences(e, from, to)) {
      const ds = ymd(d);
      if (!e.recurId && skip.has(ds)) continue;
      const days = e.start.allDay ? Math.max(1, Math.round(dur / 86400000)) : 1;
      // 跨几天的全天日程：每天都显示
      for (let k = 0; k < Math.min(days, 31); k++) {
        const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + k);
        const end = new Date(d.getTime() + dur);
        out.push({
          id: `sub-${srcId}-${crypto.createHash('md5').update(`${e.uid || e.title}|${d.toISOString()}|${k}`).digest('hex').slice(0, 12)}`,
          src: 'sub', sub: srcId, calName: calName || '', title: (e.title || '（无标题）').slice(0, 120), date: ymd(day), allDay: e.start.allDay,
          start: e.start.allDay ? '' : hm(d), end: e.start.allDay ? '' : (ymd(end) === ds ? hm(end) : '24:00'),
          remind: Number.isFinite(e.remind) ? e.remind : -1, repeat: 'none', location: (e.location || '').slice(0, 120), notes: e.notes || '', color, readonly: true,
        });
      }
    }
    if (out.length > 8000) break;
  }
  return out;
}

// ───── 服务 ─────
function create({ app, safeStorage, net }) {
  const dir = path.join(app.getPath('userData'), 'calsync');
  const cfgFile = path.join(dir, 'sources.json');
  const evFile = path.join(dir, 'events.json');
  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const writeJson = (f, v) => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(`${f}.tmp`, JSON.stringify(v)); fs.renameSync(`${f}.tmp`, f); } catch { } };
  let sources = readJson(cfgFile, []); // [{ id, kind, name, url, user, pass(加密), color, hidden:[calHref] }]
  let cache = readJson(evFile, {}); // id -> { at, events, cals:[{href,name}], error }
  const status = {};
  let sendFn = () => { };
  let timer = null;
  const enc = (s) => { try { if (safeStorage && safeStorage.isEncryptionAvailable()) return `e:${safeStorage.encryptString(s).toString('base64')}`; } catch { } return `p:${Buffer.from(s).toString('base64')}`; };
  const dec = (v) => { v = String(v || ''); try { if (v.startsWith('e:')) return safeStorage.decryptString(Buffer.from(v.slice(2), 'base64')); if (v.startsWith('p:')) return Buffer.from(v.slice(2), 'base64').toString('utf8'); } catch { } return ''; };

  async function req(method, url, { user, pass, body, depth, accept } = {}) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 20000);
    try {
      const headers = { 'User-Agent': 'MacGlass-Calendar/1.0', Accept: accept || '*/*' };
      if (user || pass) headers.Authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
      if (depth != null) headers.Depth = String(depth);
      if (body) headers['Content-Type'] = 'application/xml; charset=utf-8';
      const f = net && typeof net.fetch === 'function' ? net.fetch.bind(net) : fetch;
      const r = await f(url, { method, headers, body, signal: ctl.signal, redirect: 'follow' });
      const text = await r.text();
      if (r.status === 401 || r.status === 403) throw new Error('用户名或密码不对');
      if (r.status >= 400) throw new Error(`服务器返回 ${r.status}`);
      return { status: r.status, text, url: r.url || url };
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('连接超时');
      throw e;
    } finally { clearTimeout(t); }
  }
  const PROP_BASE = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:current-user-principal/><c:calendar-home-set/><d:resourcetype/></d:prop></d:propfind>';
  const PROP_CALS = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:prop><d:resourcetype/><d:displayname/><a:calendar-color/><c:supported-calendar-component-set/></d:prop></d:propfind>';
  const hrefIn = (xml, name) => { const b = tag1(xml, name); return b ? xmlUnesc((tag1(b, 'href') || '').trim()) : ''; };

  // 找到账号下所有放日程的日历
  async function discover(src, pass) {
    let base = src.url;
    let r;
    try { r = await req('PROPFIND', base, { user: src.user, pass, body: PROP_BASE, depth: 0 }); }
    catch (e) {
      if (/用户名或密码/.test(e.message)) throw e;
      const u = new URL(base);
      base = `${u.origin}/.well-known/caldav`;
      r = await req('PROPFIND', base, { user: src.user, pass, body: PROP_BASE, depth: 0 });
    }
    base = r.url || base;
    let home = hrefIn(r.text, 'calendar-home-set');
    if (!home) {
      const principal = hrefIn(r.text, 'current-user-principal');
      if (principal) {
        const pu = new URL(principal, base).toString();
        const r2 = await req('PROPFIND', pu, { user: src.user, pass, body: PROP_BASE, depth: 0 });
        home = hrefIn(r2.text, 'calendar-home-set');
        base = r2.url || pu;
      }
    }
    const homeUrl = home ? new URL(home, base).toString() : base;
    const r3 = await req('PROPFIND', homeUrl, { user: src.user, pass, body: PROP_CALS, depth: 1 });
    const cals = [];
    for (const resp of tagAll(r3.text, 'response')) {
      const rt = tag1(resp, 'resourcetype') || '';
      if (!hasTag(rt, 'calendar')) continue;
      const comps = tag1(resp, 'supported-calendar-component-set');
      if (comps && !/VEVENT/i.test(comps)) continue; // 只放提醒事项（VTODO）的列表不要
      // 一个 response 里可能有 200 / 404 两段 propstat，取有值的
      const href = xmlUnesc((tag1(resp, 'href') || '').trim());
      let fallbackName = href.replace(/\/$/, '').split('/').pop() || '日历';
      try { fallbackName = decodeURIComponent(fallbackName); } catch { }
      const name = xmlUnesc((tag1(resp, 'displayname') || '').trim()) || fallbackName;
      let color = xmlUnesc((tag1(resp, 'calendar-color') || '').trim());
      if (/^#[0-9a-f]{8}$/i.test(color)) color = color.slice(0, 7);
      if (href) cals.push({ href: new URL(href, homeUrl).toString(), name, color: /^#[0-9a-f]{6}$/i.test(color) ? color : '' });
    }
    if (!cals.length) throw new Error('这个账号下没有找到日历');
    return cals;
  }
  const icsUtc = (d) => `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}T${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}Z`;
  async function fetchCal(src, pass, cal, from, to) {
    const body = `<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${icsUtc(from)}" end="${icsUtc(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
    const r = await req('REPORT', cal.href, { user: src.user, pass, body, depth: 1 });
    const have = [];
    const missing = [];
    for (const resp of tagAll(r.text, 'response')) {
      const data = tag1(resp, 'calendar-data');
      const href = xmlUnesc((tag1(resp, 'href') || '').trim());
      if (data && /BEGIN:VCALENDAR/i.test(xmlUnesc(data))) have.push(xmlUnesc(data));
      else if (href && !/\/$/.test(href)) missing.push(new URL(href, cal.href).toString());
    }
    // 飞书这类服务器：查询只回日程地址，正文要再取（calendar-multiget 一次取一批；不支持就一个个下载）
    if (missing.length) have.push(...(await fetchMissing(src, pass, cal, missing.slice(0, 800))));
    return have.join('\n');
  }
  async function fetchMissing(src, pass, cal, hrefs) {
    const out = [];
    let multigetOk = true;
    for (let i = 0; i < hrefs.length && multigetOk; i += 50) {
      const part = hrefs.slice(i, i + 50);
      const body = `<?xml version="1.0" encoding="utf-8"?><c:calendar-multiget xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop>${part.map((h) => `<d:href>${new URL(h).pathname.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</d:href>`).join('')}</c:calendar-multiget>`;
      let got = 0;
      try {
        const r = await req('REPORT', cal.href, { user: src.user, pass, body, depth: 1 });
        for (const d of tagAll(r.text, 'calendar-data')) { const t = xmlUnesc(d); if (/BEGIN:VCALENDAR/i.test(t)) { out.push(t); got++; } }
      } catch { }
      if (!got) multigetOk = false; // 这一批一个都没拿到：服务器不支持，改成逐个下载
    }
    if (multigetOk) return out;
    // 逐个 GET（同时 6 个）
    const rest = hrefs.slice();
    const worker = async () => {
      while (rest.length) {
        const h = rest.shift();
        try {
          const r = await req('GET', h, { user: src.user, pass, accept: 'text/calendar, */*' });
          if (/BEGIN:VCALENDAR/i.test(r.text)) out.push(r.text);
        } catch { }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    return out;
  }
  function windowRange() {
    const n = new Date();
    return { from: new Date(n.getFullYear(), n.getMonth(), n.getDate() - 60), to: new Date(n.getFullYear() + 1, n.getMonth(), n.getDate()) };
  }
  async function syncOne(src) {
    const st = (status[src.id] = status[src.id] || {});
    if (st.busy) return;
    st.busy = true;
    push();
    const { from, to } = windowRange();
    try {
      let events = [];
      let cals = [];
      if (src.kind === 'ics') {
        const url = src.url.replace(/^webcal:\/\//i, 'https://');
        const r = await req('GET', url, { accept: 'text/calendar, */*' });
        if (!/BEGIN:VCALENDAR/i.test(r.text)) throw new Error('这个链接不是日历文件');
        events = expand(r.text, { from, to, srcId: src.id, color: src.color, calName: src.name });
      } else {
        const pass = dec(src.pass);
        cals = await discover(src, pass);
        for (const cal of cals) {
          if ((src.hidden || []).includes(cal.href)) continue;
          try {
            const text = await fetchCal(src, pass, cal, from, to);
            events = events.concat(expand(text, { from, to, srcId: src.id, color: cal.color || src.color, calName: cal.name }));
          } catch (e) { cal.error = String((e && e.message) || e).slice(0, 80); }
        }
      }
      cache[src.id] = { at: Date.now(), events: events.slice(0, 8000), cals: cals.map((c) => ({ href: c.href, name: c.name, color: c.color, error: c.error || '' })), error: '' };
      st.error = '';
    } catch (e) {
      st.error = String((e && e.message) || e).slice(0, 140);
      cache[src.id] = { ...(cache[src.id] || { events: [], cals: [] }), error: st.error };
    } finally {
      st.busy = false;
      writeJson(evFile, cache);
      push();
    }
  }
  async function syncAll() { for (const s of sources) await syncOne(s); }
  function pub(s) {
    const c = cache[s.id] || {};
    const st = status[s.id] || {};
    return { id: s.id, kind: s.kind, name: s.name, url: s.kind === 'ics' ? s.url.replace(/([?&](?:token|key|auth)[^=]*=)[^&]+/gi, '$1…') : s.url, user: s.user || '', color: s.color, busy: Boolean(st.busy), error: st.error || c.error || '', at: c.at || 0, count: (c.events || []).length, cals: (c.cals || []).map((x) => ({ ...x, hidden: (s.hidden || []).includes(x.href) })) };
  }
  function state() {
    let events = [];
    for (const s of sources) events = events.concat((cache[s.id] || {}).events || []);
    return { sources: sources.map(pub), events };
  }
  function push() { sendFn('hub-calsync', state()); }
  function start(send) {
    sendFn = send || sendFn;
    if (timer) return;
    timer = setInterval(() => { syncAll().catch(() => { }); }, 30 * 60 * 1000);
    if (sources.length) setTimeout(() => { syncAll().catch(() => { }); }, 15000);
  }
  async function add(cfg) {
    const kind = cfg.kind in PRESETS ? cfg.kind : 'caldav';
    let url = String(cfg.url || PRESETS[kind].url || '').trim();
    if (kind === 'ics') url = url.replace(/^webcal:\/\//i, 'https://');
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: kind === 'ics' ? '请粘贴 webcal:// 或 https:// 开头的日历链接' : '服务器地址要以 https:// 开头' };
    const user = String(cfg.user || '').trim();
    const pass = String(cfg.pass || '');
    if (kind !== 'ics' && (!user || !pass)) return { ok: false, error: '用户名和密码都要填' };
    let defaultName = `${PRESETS[kind].name}${user ? ` · ${user}` : ''}`;
    if (kind === 'ics') {
      try { defaultName = new URL(url).hostname.replace(/^www\./, ''); } catch { defaultName = '网络日历'; }
    }
    const src = {
      id: crypto.randomBytes(4).toString('hex'), kind, url, user,
      name: String(cfg.name || '').trim().slice(0, 30) || defaultName,
      color: COLORS[sources.length % COLORS.length], hidden: [],
    };
    // 先试一次：能连上、能找到日历才保存
    try {
      if (kind === 'ics') {
        const r = await req('GET', url, { accept: 'text/calendar, */*' });
        if (!/BEGIN:VCALENDAR/i.test(r.text)) throw new Error('这个链接不是日历文件');
      } else await discover(src, pass);
    } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 140) }; }
    if (pass) src.pass = enc(pass);
    sources.push(src);
    writeJson(cfgFile, sources);
    syncOne(src).catch(() => { });
    start();
    return { ok: true };
  }
  function remove(id) {
    sources = sources.filter((s) => s.id !== id);
    delete cache[id];
    writeJson(cfgFile, sources);
    writeJson(evFile, cache);
    push();
    return true;
  }
  function toggleCal(id, href) {
    const s = sources.find((x) => x.id === id);
    if (!s) return false;
    s.hidden = s.hidden || [];
    s.hidden = s.hidden.includes(href) ? s.hidden.filter((h) => h !== href) : [...s.hidden, href];
    writeJson(cfgFile, sources);
    syncOne(s).catch(() => { });
    return true;
  }
  return {
    presets: () => Object.entries(PRESETS).map(([k, v]) => ({ key: k, ...v })),
    state, add, remove, toggleCal, start,
    refresh: () => { syncAll().catch(() => { }); return true; },
  };
}

module.exports = { create, expand, parseVEvents, occurrences };
