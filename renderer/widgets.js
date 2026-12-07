// macOS 27 桌面小组件：放在桌面任意位置、按网格对齐；右键改大小 / 编辑 / 移除；「编辑小组件…」打开底部的小组件库。
// 布局存在 settings.desktopWidgets：[{ id, type, size: 's'|'m'|'l', x, y, ...opts }]（x/y 是窗口里的像素，已对齐网格）
const MS = window.macShell;
const call = (name, ...args) => (typeof MS[name] === 'function' ? MS[name](...args) : undefined);

// ── 尺寸和网格 ──
const SIZE_PX = { s: [170, 170], m: [364, 170], l: [364, 364] };
const SPAN = { s: [1, 1], m: [2, 1], l: [2, 2] };
const GAP = 24;
const PITCH = 170 + GAP;
const ORIGIN = { x: 24, y: 52 }; // 左上角、菜单栏下面（和 macOS 默认一样靠左）
const BOTTOM_RESERVE = 84; // 给程序坞留的地方
const SIZE_LABEL = { s: '小', m: '中', l: '大' };

// 调试用的时间偏移（__widgets.debug({ now }) 模拟跨午夜）
let timeOffset = 0;
const nowDate = () => new Date(Date.now() + timeOffset);

// ── 数据（全部来自 MacGlass 已有的真实数据，没有就不显示，不造假） ──
const data = {
  nowPlaying: { hasSession: false },
  npSyncedAt: Date.now(),
  lyrics: { lines: [], startedAt: 0 },
  lyricLine: '',
  sys: null,
  cpu: null,
  todos: [],
  note: '',
  weather: {}, // 'lat,lon' -> 结果
  photos: null, // [{ path, mtime }]
  recent: null, // [{ name, path, mtime, icon }]
  apps: null, // [{ name, target, icon, iconPath, iconDataUrl }]
};
const recentDone = new Map(); // 刚勾掉的提醒事项多留一会儿（和 macOS 一样）
const leavingTodos = new Set();
let poppedTodo = { id: '', at: 0 };
let mediaPendingAt = 0;

// ── 灵动岛里的日程（自己建的 + 订阅的日历）：日历小组件显示「接下来」，和 macOS 的日历小组件一样 ──
const evStore = { own: [], sub: [], ver: 0 };
const p2w = (n) => String(n).padStart(2, '0');
const ymdOf = (d) => `${d.getFullYear()}-${p2w(d.getMonth() + 1)}-${p2w(d.getDate())}`;
// 天气小组件没单独设城市时，用灵动岛「天气」里的城市（同一台电脑别显示两个城市）
let hubWxCity = null;
const validCity = (c) => (c && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lon)) ? c : null);
async function loadEvents() {
  try {
    const h = await window.macShell.hub('load');
    evStore.own = Array.isArray(h && h.events) ? h.events : [];
    const c = validCity(h && h.weather && h.weather.city);
    if (c && (!hubWxCity || hubWxCity.lat !== c.lat || hubWxCity.lon !== c.lon)) { hubWxCity = c; if (typeof broadcastUpdate === 'function') broadcastUpdate('weather'); }
  } catch { }
  try { const c = await window.macShell.hub('cal-state'); evStore.sub = (c && Array.isArray(c.events)) ? c.events : evStore.sub; } catch { }
  evStore.ver++;
}
if (window.macShell.onHubData) window.macShell.onHubData((m) => {
  if (m && m.key === 'events') { evStore.own = Array.isArray(m.value) ? m.value : []; evStore.ver++; if (typeof broadcastUpdate === 'function') broadcastUpdate('calendar'); }
  if (m && m.key === 'weather') { const c = validCity(m.value && m.value.city); if (c) { hubWxCity = c; if (typeof broadcastUpdate === 'function') broadcastUpdate('weather'); } }
});
if (window.macShell.onHubCalsync) window.macShell.onHubCalsync((st) => { if (st && Array.isArray(st.events)) { evStore.sub = st.events; evStore.ver++; if (typeof broadcastUpdate === 'function') broadcastUpdate('calendar'); } });
loadEvents();
setInterval(loadEvents, 10 * 60 * 1000);
// 和灵动岛同一套重复规则
function evOccurs(ev, d) {
  const ds = ymdOf(d);
  if (!ev || !ev.date || ds < ev.date) return false;
  if (Array.isArray(ev.skip) && ev.skip.includes(ds)) return false;
  const [y, m, dd] = String(ev.date).split('-').map(Number);
  const b = new Date(y, (m || 1) - 1, dd || 1);
  switch (ev.repeat) {
    case 'daily': return true;
    case 'weekdays': return d.getDay() > 0 && d.getDay() < 6;
    case 'weekly': return b.getDay() === d.getDay();
    case 'monthly': return b.getDate() === d.getDate();
    case 'yearly': return b.getMonth() === d.getMonth() && b.getDate() === d.getDate();
    default: return ds === ev.date;
  }
}
// 今天还没结束的日程：全天的在前，其余按开始时间
function upNext(now) {
  const hm = `${p2w(now.getHours())}:${p2w(now.getMinutes())}`;
  return evStore.own.concat(evStore.sub)
    .filter((e) => evOccurs(e, now) && (e.allDay || !(e.end || e.start) || String(e.end || e.start) > hm))
    .sort((a, b) => (a.allDay === b.allDay ? String(a.start || '').localeCompare(String(b.start || '')) : a.allDay ? -1 : 1));
}
function evRows(list, max) {
  const shown = list.slice(0, max);
  let html = shown.map((e) => `<div class="w-ev" style="--ev:${esc(e.color || '#0a84ff')}"><i></i><div class="w-ev-b"><div class="w-ev-t">${esc(e.title || '（无标题）')}</div><div class="w-ev-s">${e.allDay ? '全天' : esc([e.start, e.end].filter(Boolean).join(' – '))}${e.location ? ` · ${esc(e.location)}` : ''}</div></div></div>`).join('');
  if (list.length > max) html += `<div class="w-ev-more">还有 ${list.length - max} 个日程</div>`;
  return html;
}

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const WEEK_SHORT = ['日', '一', '二', '三', '四', '五', '六'];
const MONTHS = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
const CITY_LIST = [
  { name: '北京', tz: 'Asia/Shanghai' }, { name: '香港', tz: 'Asia/Hong_Kong' }, { name: '台北', tz: 'Asia/Taipei' },
  { name: '东京', tz: 'Asia/Tokyo' }, { name: '首尔', tz: 'Asia/Seoul' }, { name: '新加坡', tz: 'Asia/Singapore' },
  { name: '曼谷', tz: 'Asia/Bangkok' }, { name: '新德里', tz: 'Asia/Kolkata' }, { name: '迪拜', tz: 'Asia/Dubai' },
  { name: '莫斯科', tz: 'Europe/Moscow' }, { name: '伊斯坦布尔', tz: 'Europe/Istanbul' }, { name: '柏林', tz: 'Europe/Berlin' },
  { name: '巴黎', tz: 'Europe/Paris' }, { name: '伦敦', tz: 'Europe/London' }, { name: '纽约', tz: 'America/New_York' },
  { name: '芝加哥', tz: 'America/Chicago' }, { name: '丹佛', tz: 'America/Denver' }, { name: '洛杉矶', tz: 'America/Los_Angeles' },
  { name: '温哥华', tz: 'America/Vancouver' }, { name: '多伦多', tz: 'America/Toronto' }, { name: '圣保罗', tz: 'America/Sao_Paulo' },
  { name: '悉尼', tz: 'Australia/Sydney' }, { name: '墨尔本', tz: 'Australia/Melbourne' }, { name: '奥克兰', tz: 'Pacific/Auckland' },
  { name: '檀香山', tz: 'Pacific/Honolulu' },
];
const DEFAULT_CITIES = [CITY_LIST[0], CITY_LIST[3], CITY_LIST[13], CITY_LIST[14]];
const DEFAULT_WX_CITY = { name: '北京', lat: 39.9042, lon: 116.4074 };
let LOCAL_TZ = '';
try { LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { }

const SVGNS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs) {
  const el = document.createElementNS(SVGNS, tag);
  Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
  return el;
}
function h(tag, cls, html) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (html != null) el.innerHTML = html;
  return el;
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
const pad2 = (n) => String(n).padStart(2, '0');

// ── 表盘（时钟 / 世界时钟共用） ──
// big=true：带 12 个数字的大表盘；false：世界时钟里的小表盘（只有刻度，白天白底、夜里黑底）
function makeDial(big, label) {
  const C = 71;
  const svg = svgEl('svg', { viewBox: '0 0 142 142', class: 'dial' });
  const face = svgEl('circle', { cx: C, cy: C, r: 68, fill: 'var(--dial)', stroke: 'var(--dial-ring)', 'stroke-width': 1 });
  svg.appendChild(face);
  const ticks = [];
  for (let i = 0; i < 60; i++) {
    if (big && i % 5 === 0) continue;
    if (!big && i % 5 !== 0) continue;
    const a = (i * 6 * Math.PI) / 180;
    const r1 = big ? 62 : 56;
    const t = svgEl('line', {
      x1: C + Math.sin(a) * r1, y1: C - Math.cos(a) * r1, x2: C + Math.sin(a) * 65, y2: C - Math.cos(a) * 65,
      stroke: 'var(--dial-tick)', 'stroke-width': big ? 0.8 : 3, 'stroke-linecap': 'round',
    });
    ticks.push(t);
    svg.appendChild(t);
  }
  if (big) {
    for (let n = 1; n <= 12; n++) {
      const a = (n * 30 * Math.PI) / 180;
      const t = svgEl('text', {
        x: C + Math.sin(a) * 52, y: C - Math.cos(a) * 52 + 5.5, 'text-anchor': 'middle',
        'font-size': 15, 'font-weight': 500, fill: 'var(--dial-ink)', 'font-family': 'Inter MG, Segoe UI, sans-serif',
      });
      t.textContent = String(n);
      svg.appendChild(t);
    }
    if (label) {
      // 和 macOS 时钟小组件一样，表盘下半部写城市
      const t = svgEl('text', { x: C, y: C + 30, 'text-anchor': 'middle', 'font-size': 10.5, 'font-weight': 600, fill: 'var(--dial-label)', 'font-family': 'Inter MG, PingFang SC, Microsoft YaHei UI, sans-serif' });
      t.textContent = label;
      svg.appendChild(t);
    }
  }
  const ink = 'var(--dial-ink)';
  const hand = (w, len, tail, color) => svgEl('line', { x1: C, y1: C + tail, x2: C, y2: C - len, stroke: color, 'stroke-width': w, 'stroke-linecap': 'round' });
  const hh = hand(big ? 4.2 : 7, big ? 32 : 34, 0, ink);
  const mh = hand(big ? 3.2 : 5.5, big ? 50 : 52, 0, ink);
  const hub = svgEl('circle', { cx: C, cy: C, r: big ? 4.2 : 6, fill: ink });
  const sh = hand(big ? 1.3 : 2.4, 56, 12, 'var(--orange)');
  [hh, mh, hub, sh, svgEl('circle', { cx: C, cy: C, r: big ? 2.4 : 3.4, fill: 'var(--orange)' }), svgEl('circle', { cx: C, cy: C, r: big ? 1 : 1.4, fill: 'var(--dial)' })].forEach((e) => svg.appendChild(e));
  return {
    svg,
    set(hr, mi, se, night) {
      const m = mi + se / 60;
      const hv = (hr % 12) + m / 60;
      hh.setAttribute('transform', `rotate(${hv * 30} ${C} ${C})`);
      mh.setAttribute('transform', `rotate(${m * 6} ${C} ${C})`);
      sh.setAttribute('transform', `rotate(${se * 6} ${C} ${C})`);
      if (!big) {
        const bg = night ? '#1c1c1e' : '#ffffff';
        const fg = night ? '#ffffff' : '#1c1c1e';
        face.setAttribute('fill', bg);
        [hh, mh, hub].forEach((e) => e.setAttribute(e === hub ? 'fill' : 'stroke', fg));
        ticks.forEach((t) => t.setAttribute('stroke', night ? 'rgba(255,255,255,.4)' : 'rgba(0,0,0,.3)'));
      }
    },
  };
}

// 某个时区现在的时分秒，以及和本地差几小时、是今天/明天/昨天
const tzFmtCache = {};
function tzNow(tz, now) {
  let f = tzFmtCache[tz || ''];
  if (!f) {
    const o = { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' };
    try { f = new Intl.DateTimeFormat('en-US', tz ? { ...o, timeZone: tz } : o); } catch { f = new Intl.DateTimeFormat('en-US', o); }
    tzFmtCache[tz || ''] = f;
  }
  const p = {};
  f.formatToParts(now).forEach((x) => { p[x.type] = Number(x.value); });
  const hr = p.hour % 24;
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, hr, p.minute, p.second);
  const localUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds());
  const diffH = Math.round((asUtc - localUtc) / 360000) / 10;
  const dayDiff = Math.round((Date.UTC(p.year, p.month - 1, p.day) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  const day = dayDiff === 0 ? '今天' : dayDiff > 0 ? '明天' : '昨天';
  const off = diffH === 0 ? '+0小时' : `${diffH > 0 ? '+' : ''}${diffH}小时`;
  return { hr, mi: p.minute, se: p.second, label: `${day}，${off}`, night: hr < 6 || hr >= 18 };
}

// ── 农历（系统自带的中国历法） ──
const LUNAR_DAY = ['初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十', '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];
let lunarFmt = null;
try { lunarFmt = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' }); } catch { }
function lunarOf(d) {
  if (!lunarFmt) return null;
  try {
    const p = {};
    lunarFmt.formatToParts(d).forEach((x) => { p[x.type] = x.value; });
    const day = Number(p.day);
    if (!p.month || !day) return null;
    const month = p.month.replace(/^(\d+)月$/, (_, n) => `${'正二三四五六七八九十'.split('')[n - 1] || n}月`).replace(/^一月/, '正月');
    return { month, day: LUNAR_DAY[day - 1] || String(day), first: day === 1 };
  } catch { return null; }
}

// ── 各种小组件：build(size, opts, ctx) -> { card, update(topic), act?(name, el), open?() } ──
// topic: 'tick' | 'media' | 'progress' | 'sys' | 'state' | 'weather' | 'photos' | 'photo-next' | 'recent' | 'apps' | 'all'
function monthGrid(el, now, opts, big) {
  el.innerHTML = '';
  const ws = opts.weekStart === 1 ? 1 : 0;
  for (let i = 0; i < 7; i++) el.appendChild(h('span', 'h', WEEK_SHORT[(i + ws) % 7]));
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const lead = (first.getDay() - ws + 7) % 7;
  for (let i = 0; i < lead; i++) el.appendChild(h('span'));
  const lunar = big && opts.lunar !== false;
  for (let d = 1; d <= days; d++) {
    const wd = (first.getDay() + d - 1) % 7;
    const cell = h('span', d === now.getDate() ? 'today' : (wd === 0 || wd === 6 ? 'wk' : ''));
    if (lunar) {
      const l = lunarOf(new Date(now.getFullYear(), now.getMonth(), d));
      cell.innerHTML = `<b>${d}</b><i>${l ? esc(l.first ? l.month : l.day) : ''}</i>`;
      cell.classList.add('lu');
    } else cell.textContent = String(d);
    el.appendChild(cell);
  }
}

const BUILDERS = {
  clock(size, opts) {
    const city = opts.city && opts.city.tz ? opts.city : null;
    const localCity = CITY_LIST.find((c) => c.tz === LOCAL_TZ);
    const card = h('div', 'w-clock');
    const dial = makeDial(true, city ? city.name : (localCity ? localCity.name : ''));
    card.appendChild(dial.svg);
    return {
      card,
      update() {
        const n = nowDate();
        if (city) { const t = tzNow(city.tz, n); dial.set(t.hr, t.mi, t.se); } else dial.set(n.getHours(), n.getMinutes(), n.getSeconds());
      },
      open: () => call('widgetsOpen', 'clock'),
    };
  },

  // 数字时钟：只显示一个又大又清楚的时间（上面一行小字是日期和星期）。小 / 中 / 大三种，越大字越大
  digital(size, opts) {
    const card = h('div', 'w-digital', '<div class="wd-date"></div><div class="wd-time"></div><div class="wd-lunar"></div>');
    const dateEl = card.querySelector('.wd-date');
    const timeEl = card.querySelector('.wd-time');
    const lunarEl = card.querySelector('.wd-lunar');
    let last = '';
    return {
      card,
      update() {
        const n = nowDate();
        const hr = opts.h12 ? ((n.getHours() + 11) % 12) + 1 : n.getHours();
        const t = `${opts.h12 ? hr : pad2(hr)}:${pad2(n.getMinutes())}`;
        const k = `${t}|${n.getDate()}`;
        if (k === last) return;
        last = k;
        timeEl.textContent = t;
        dateEl.textContent = `${n.getMonth() + 1}月${n.getDate()}日 ${WEEKDAYS[n.getDay()]}`;
        const l = size === 'l' ? lunarOf(n) : null;
        lunarEl.textContent = l ? `农历${l.month}${l.day}` : '';
      },
      open: () => call('widgetsOpen', 'clock'),
    };
  },

  flipclock(size) {
    const showSec = size !== 's';
    const card = h(
      'div',
      'w-flip',
      `<div class="flip-row">`
      + `<div class="flip-card" data-part="h"><span class="flip-ampm"></span><span class="flip-num">00</span></div>`
      + `<div class="flip-card" data-part="m"><span class="flip-num">00</span></div>`
      + (showSec ? `<div class="flip-card sec-card" data-part="s"><span class="flip-num">00</span></div>` : '')
      + `</div><div class="flip-meta"></div>`,
    );
    const hBox = card.querySelector('[data-part="h"]');
    const mBox = card.querySelector('[data-part="m"]');
    const sBox = card.querySelector('[data-part="s"]');
    const hNum = hBox.querySelector('.flip-num');
    const mNum = mBox.querySelector('.flip-num');
    const sNum = sBox && sBox.querySelector('.flip-num');
    const ampm = hBox.querySelector('.flip-ampm');
    const meta = card.querySelector('.flip-meta');
    let lastH = '', lastM = '', lastS = '', lastDay = -1;
    const pulse = (box) => {
      if (!box) return;
      box.classList.remove('flipping');
      void box.offsetWidth;
      box.classList.add('flipping');
    };
    return {
      card,
      update() {
        const now = nowDate();
        const hs = pad2(now.getHours());
        const ms = pad2(now.getMinutes());
        const ss = pad2(now.getSeconds());
        if (hs !== lastH) {
          hNum.textContent = hs;
          ampm.textContent = now.getHours() < 12 ? 'AM' : 'PM';
          if (lastH) pulse(hBox);
          lastH = hs;
        }
        if (ms !== lastM) {
          mNum.textContent = ms;
          if (lastM) pulse(mBox);
          lastM = ms;
        }
        if (sNum && ss !== lastS) {
          sNum.textContent = ss;
          if (lastS) pulse(sBox);
          lastS = ss;
        }
        if (now.getDate() !== lastDay) {
          lastDay = now.getDate();
          const lu = lunarOf(now);
          meta.textContent = `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}${lu ? ` · ${lu.month}${lu.day}` : ''}`;
        }
      },
      open: () => call('widgetsOpen', 'clock'),
    };
  },

  worldclock(size, opts) {
    const cities = (Array.isArray(opts.cities) && opts.cities.length ? opts.cities : DEFAULT_CITIES).slice(0, size === 's' ? 3 : 4);
    const card = h('div', size === 's' ? 'wc-list' : 'wc-dials');
    const rows = cities.map((c) => {
      if (size === 's') {
        const row = h('div', 'wc-row', `<div><div class="wc-city">${esc(c.name)}</div><div class="wc-off"></div></div><div class="wc-time"></div>`);
        card.appendChild(row);
        return { c, off: row.querySelector('.wc-off'), time: row.querySelector('.wc-time') };
      }
      const col = h('div', 'wc-dial');
      const dial = makeDial(false);
      col.appendChild(dial.svg);
      col.appendChild(h('div', 'wc-city', esc(c.name)));
      const off = h('div', 'wc-off');
      col.appendChild(off);
      card.appendChild(col);
      return { c, off, dial };
    });
    return {
      card,
      update() {
        const now = nowDate();
        rows.forEach((r) => {
          const t = tzNow(r.c.tz, now);
          r.off.textContent = t.label;
          if (r.time) r.time.textContent = `${pad2(t.hr)}:${pad2(t.mi)}`;
          else r.dial.set(t.hr, t.mi, t.se, t.night);
        });
      },
      open: () => call('widgetsOpen', 'clock'),
    };
  },

  calendar(size, opts) {
    const today = () => h('div', 'w-cal w-pad', '<div class="w-cal-week"></div><div class="w-cal-day"></div><div class="w-cal-month"></div><div class="w-cal-lunar"></div><div class="w-cal-evs"></div>');
    let card;
    if (size === 's') card = today();
    else if (size === 'm') {
      card = h('div', 'w-cal-m');
      card.appendChild(today());
      card.appendChild(h('div', 'w-month', '<div class="w-month-name"></div><div class="w-month-grid"></div>'));
    } else {
      card = h('div', 'w-cal-l');
      card.appendChild(h('div', 'w-cal-l-head', '<div class="w-cal-day"></div><div><div class="w-cal-week"></div><div class="w-cal-month"></div></div><div class="w-cal-lunar"></div>'));
      card.appendChild(h('div', 'w-month', '<div class="w-month-grid"></div>'));
      card.appendChild(h('div', 'w-cal-evs'));
    }
    let key = '';
    let evKey = '';
    // 日程（灵动岛里建的 + 订阅的日历）：有今天还没结束的就显示「接下来」，没有就照旧显示月份和农历
    const paintEvents = (now) => {
      const list = opts.events === false ? [] : upNext(now);
      const k = JSON.stringify(list.map((e) => [e.title, e.start, e.end, e.color, e.allDay, e.location]));
      if (k === evKey) return;
      evKey = k;
      const max = size === 'l' ? 3 : 2;
      card.classList.toggle('has-evs', list.length > 0);
      card.querySelectorAll('.w-cal-evs').forEach((e) => { e.innerHTML = list.length ? evRows(list, max) : ''; });
    };
    return {
      card,
      update() {
        const now = nowDate();
        paintEvents(now);
        const k = now.toDateString();
        if (k === key) return; // 每秒检查一次，过了午夜就翻到新的一天
        key = k;
        const l = opts.lunar !== false ? lunarOf(now) : null;
        card.querySelectorAll('.w-cal-week').forEach((e) => { e.textContent = WEEKDAYS[now.getDay()]; });
        card.querySelectorAll('.w-cal-day').forEach((e) => { e.textContent = String(now.getDate()); });
        card.querySelectorAll('.w-cal-month').forEach((e) => { e.textContent = `${now.getFullYear()}年${now.getMonth() + 1}月`; });
        card.querySelectorAll('.w-cal-lunar').forEach((e) => { e.textContent = l ? `农历${l.month}${l.day}` : ''; });
        card.querySelectorAll('.w-month-name').forEach((e) => { e.textContent = MONTHS[now.getMonth()]; });
        card.querySelectorAll('.w-month-grid').forEach((e) => monthGrid(e, now, opts, size === 'l'));
      },
      open: () => call('widgetsOpen', 'calendar'),
    };
  },

  month(size, opts) {
    const card = h('div', 'w-month', '<div class="w-month-name"></div><div class="w-month-grid"></div>');
    let key = '';
    return {
      card,
      update() {
        const now = nowDate();
        if (now.toDateString() === key) return;
        key = now.toDateString();
        card.querySelector('.w-month-name').textContent = MONTHS[now.getMonth()];
        monthGrid(card.querySelector('.w-month-grid'), now, opts, false);
      },
      open: () => call('widgetsOpen', 'calendar'),
    };
  },

  reminders(size, opts, ctx) {
    // 日期那一行（灵动岛「待办」里设的日期 / 时间）：今天 14:00、明天、12月8日；过了就是红色
    const dueLine = (t) => {
      if (!t.due) return '';
      const now = nowDate();
      const today = ymdOf(now);
      const tm = new Date(now); tm.setDate(tm.getDate() + 1);
      const [, m, d] = t.due.split('-').map(Number);
      const day = t.due === today ? '今天' : t.due === ymdOf(tm) ? '明天' : `${m}月${d}日`;
      const late = !t.done && (t.due < today || (t.due === today && t.time && t.time < `${p2w(now.getHours())}:${p2w(now.getMinutes())}`));
      return `<div class="w-rem-due${late ? ' late' : ''}">${day}${t.time ? ` ${esc(t.time)}` : ''}</div>`;
    };
    const max = size === 's' ? 3 : size === 'm' ? 5 : 12;
    const icon = '<div class="w-rem-ico"><svg><use href="#i-list"/></svg></div>';
    let card;
    if (size === 'm') {
      card = h('div', 'w-rem-m', `<div class="w-rem-side">${icon}<div><div class="w-rem-count"></div><div class="w-rem-title">提醒事项</div></div></div><div class="w-rem-list"></div>`);
    } else {
      card = h('div', 'w-rem', `<div class="w-rem-top">${icon}<div class="w-rem-count"></div></div><div class="w-rem-title">提醒事项</div><div class="w-rem-list"></div>`);
    }
    const list = card.querySelector('.w-rem-list');
    const count = card.querySelector('.w-rem-count');
    let fp = '';
    let adding = null; // 正在输入的新提醒事项
    const render = () => {
      // 和 macOS 一样：有日期的排前面（按日期、时间），没日期的按原来的顺序
      const dueKey = (t) => (t.due ? `${t.due} ${t.time || '99:99'}` : '9999');
      const items = (data.todos || []).filter((t) => !t.done || recentDone.has(t.id))
        .map((t, i) => [t, i]).sort((a, b) => dueKey(a[0]).localeCompare(dueKey(b[0])) || a[1] - b[1]).map((x) => x[0]);
      const open = (data.todos || []).filter((t) => !t.done).length;
      const shown = items.slice(0, adding ? max - 1 : max);
      const next = JSON.stringify([open, Boolean(adding), ymdOf(nowDate()), shown.map((t) => [t.id, t.text, t.done, t.category, t.due, t.time])]);
      if (next === fp) return;
      fp = next;
      count.textContent = String(open);
      [...list.children].forEach((c) => { if (c !== adding) c.remove(); });
      if (!shown.length && !adding) {
        list.appendChild(h('div', 'w-rem-empty', open === 0 && (data.todos || []).length ? '全部完成' : '没有提醒事项'));
        return;
      }
      shown.forEach((t) => {
        const pop = poppedTodo.id === t.id && Date.now() - poppedTodo.at < 600;
        const it = h('div', `w-rem-item${t.done ? ' done' : ''}${pop ? ' pop' : ''}${leavingTodos.has(t.id) ? ' leaving' : ''}`,
          `<div class="w-rem-dot" data-act="todo"></div><div class="w-rem-body"><div class="w-rem-text">${t.category === 'P0' ? '<span class="w-rem-pri">!!!</span>' : ''}${esc(t.text)}</div>${dueLine(t)}</div>`);
        it.dataset.id = t.id;
        if (adding) list.insertBefore(it, adding); else list.appendChild(it);
      });
    };
    // 点空白处：在列表最后加一行，直接输入新的提醒事项（Windows 上没有「提醒事项」应用可打开）
    const startAdd = () => {
      if (ctx.preview) return;
      if (adding) { adding.querySelector('input').focus(); return; }
      adding = h('div', 'w-rem-item w-rem-new', '<div class="w-rem-dot"></div><input class="w-rem-input" placeholder="新提醒事项" maxlength="80" spellcheck="false" />');
      list.appendChild(adding);
      fp = '';
      render();
      const inp = adding.querySelector('input');
      const mine = adding;
      const finish = (save) => {
        if (adding !== mine) return;
        const text = inp.value.trim();
        adding.remove();
        adding = null;
        fp = '';
        render();
        if (save && text) call('addTodo', text, 'P1');
      };
      inp.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { const t = inp.value.trim(); finish(true); if (t) setTimeout(startAdd, 30); } // 回车连着加下一条
        if (e.key === 'Escape') finish(false);
      });
      inp.addEventListener('blur', () => setTimeout(() => finish(true), 120));
      setTimeout(() => inp.focus(), 0);
    };
    return {
      card,
      update(topic) {
        if (topic !== 'state' && topic !== 'all') return;
        render();
      },
      act(name, el) {
        if (name !== 'todo') return;
        const id = el.closest('.w-rem-item').dataset.id;
        toggleTodo(id);
      },
      open: startAdd,
    };
  },

  notes(size, opts, ctx) {
    const card = h('div', 'w-notes', '<div class="w-notes-head"><svg><use href="#i-notes-app"/></svg>备忘录</div><textarea placeholder="点这里直接记点什么…" spellcheck="false"></textarea>');
    const ta = card.querySelector('textarea');
    if (ctx.preview) ta.tabIndex = -1;
    ta.addEventListener('input', () => {
      data.note = ta.value;
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => call('setDesktopStickyNote', ta.value), 350);
      allInstances().forEach((inst) => { if (inst.type === 'notes' && inst.card !== card) inst.update('state'); });
    });
    ta.addEventListener('keydown', (e) => e.stopPropagation());
    return {
      card,
      update(topic) {
        if (topic !== 'state' && topic !== 'all') return;
        if (document.activeElement !== ta && ta.value !== data.note) ta.value = data.note;
      },
      // 点卡片空白处：光标放到最后，接着写
      open() {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      },
    };
  },

  music(size) {
    const btn = (a, title, icon) => `<button data-act="${a}" title="${title}"><svg><use ${a === 'playpause' ? 'class="pp" ' : ''}href="#${icon}"/></svg></button>`;
    const ctl = `<div class="w-ctl">${btn('prev', '上一首', 'i-prev')}${btn('playpause', '播放/暂停', 'i-play')}${btn('next', '下一首', 'i-next')}</div>`;
    const art = '<div class="w-art"><img class="cover" alt="" /><svg viewBox="0 0 24 24"><use href="#i-note"/></svg></div>';
    const card = h('div', `w-music idle${size === 'l' ? ' w-music-l' : ''}`, size === 's'
      ? `<div class="w-music-bg"><img class="bg" alt="" /></div><div class="w-music-top">${art}<div class="w-ctl">${btn('playpause', '播放/暂停', 'i-play')}</div></div><div class="w-music-title"></div><div class="w-music-artist"></div>`
      : size === 'l'
      // 大号：上面封面和歌名，中间滚动歌词（当前这句高亮，跟着进度往上走），下面进度条和按钮
      ? `<div class="w-music-bg"><img class="bg" alt="" /></div><div class="w-music-head">${art}<div class="w-music-info"><div class="w-music-kicker"></div><div class="w-music-title"></div><div class="w-music-artist"></div></div></div><div class="w-lyr"><div class="w-lyr-in"></div></div><div class="w-music-bottom"><div class="w-prog"><div class="w-prog-fill"></div></div>${ctl}</div>`
      : `<div class="w-music-bg"><img class="bg" alt="" /></div>${art}<div class="w-music-info"><div class="w-music-kicker"></div><div class="w-music-title"></div><div class="w-music-artist"></div><div class="w-music-lyric"></div><div class="w-music-bottom"><div class="w-prog"><div class="w-prog-fill"></div></div>${ctl}</div></div>`);
    const q = (s) => card.querySelector(s);
    let lastCover = null;
    let lyrKey = '';
    let lyrIdx = -2;
    // 大号的滚动歌词：换歌 / 歌词到了才重排，平时只挪位置
    const paintLyrics = (active) => {
      const box = q('.w-lyr-in');
      if (!box) return;
      const lines = active && data.lyrics && data.lyrics.lines ? data.lyrics.lines : [];
      const k = lines.length ? `${data.lyrics.title}|${lines.length}` : (active ? 'none' : 'idle');
      if (k !== lyrKey) {
        lyrKey = k;
        lyrIdx = -2;
        box.style.transform = '';
        box.innerHTML = lines.length
          ? lines.map((l) => `<div class="w-lyr-l">${esc(l.text)}</div>`).join('')
          : `<div class="w-lyr-empty">${active ? '这首歌暂时没有歌词' : '放首歌，歌词会显示在这里'}</div>`;
      }
      if (!lines.length) return;
      const idx = data.lyricIdx == null ? -1 : data.lyricIdx;
      if (idx === lyrIdx) return;
      const rows = box.children;
      if (rows[lyrIdx]) rows[lyrIdx].classList.remove('on');
      lyrIdx = idx;
      const cur = rows[Math.max(0, idx)];
      if (idx >= 0 && cur) cur.classList.add('on');
      // 当前这句停在歌词区上方三分之一处
      const boxH = box.parentElement.clientHeight;
      const y = cur ? cur.offsetTop - Math.round(boxH * 0.3) : 0;
      box.style.transform = `translateY(${-Math.max(0, y)}px)`;
    };
    return {
      card,
      update(topic) {
        const np = data.nowPlaying || {};
        const active = Boolean(np.hasSession && np.title);
        if (topic === 'media' || topic === 'all') {
          card.classList.toggle('idle', !active);
          card.querySelectorAll('.pp').forEach((u) => u.setAttribute('href', active && np.isPlaying ? '#i-pause' : '#i-play'));
          q('.w-music-title').textContent = active ? np.title : '未在播放';
          q('.w-music-artist').textContent = active
            ? ([np.artist, size === 's' ? '' : np.album].filter(Boolean).join(' — ') || playerName(np.appId) || '正在播放')
            : (size === 's' ? '音乐' : '在网易云、QQ 音乐、Spotify 里放首歌');
          const kick = q('.w-music-kicker');
          if (kick) kick.textContent = active ? `${np.isPlaying ? '正在播放' : '已暂停'}${playerName(np.appId) ? ` · ${playerName(np.appId)}` : ''}` : '音乐';
          const src = active && np.thumbnailPath ? MS.fileUrl(np.thumbnailPath, encodeURIComponent(np.title)) : '';
          if (src !== lastCover) {
            lastCover = src;
            [q('.cover'), q('.bg')].forEach((img) => {
              if (src) { img.onload = () => img.classList.add('show'); img.onerror = () => img.classList.remove('show'); img.src = src; } else { img.classList.remove('show'); img.removeAttribute('src'); }
            });
          }
          card.classList.remove('pending');
        }
        if (mediaPendingAt && Date.now() - mediaPendingAt > 4500) card.classList.remove('pending');
        const lyric = q('.w-music-lyric');
        if (lyric) lyric.textContent = active ? data.lyricLine : '';
        if (size === 'l') paintLyrics(active);
        const fill = q('.w-prog-fill');
        if (fill) {
          if (active && np.duration) fill.style.width = `${(npPosition() / np.duration) * 100}%`;
          else fill.style.width = '0%';
        }
      },
      act(name) {
        const np = data.nowPlaying || {};
        if (name === 'playpause' && np.hasSession) {
          np.isPlaying = !np.isPlaying; // 先变，下一轮轮询再校正
          np.position = npPosition();
          data.npSyncedAt = Date.now();
          delete np.posAt;
          broadcastUpdate('media');
        } else if (name === 'next' || name === 'prev') {
          mediaPendingAt = Date.now();
          allInstances().forEach((i) => { if (i.type === 'music') i.card.querySelector('.w-music')?.classList.add('pending'); });
        }
        call('sendMediaKey', name);
      },
      // 点卡片：切到正在放歌的播放器
      open: () => { const np = data.nowPlaying || {}; if (np.hasSession && np.appId) call('widgetsOpen', 'music', np.appId); },
    };
  },

  system(size) {
    const card = h('div', 'w-gauges', '<div class="w-gauge-head"><div class="w-gauge-title"></div><div class="w-gauge-power"></div></div><div class="w-gauge-row"></div><div class="w-gauge-foot"></div>');
    let fp = '';
    return {
      card,
      update(topic) {
        if (topic !== 'sys' && topic !== 'all') return;
        const info = data.sys;
        const hasBattery = Boolean(info && info.hasBattery);
        const bat = Math.round(info && info.batteryPercent != null ? info.batteryPercent : (info && info.battery) || 0);
        const plugged = Boolean(info && (info.isCharging || info.charging)); // PowerLineStatus.Online：插着电
        const mem = info && info.memoryLoad != null ? Math.round(info.memoryLoad) : (info && info.mem != null ? Math.round(info.mem) : null);
        const cpu = data.cpu != null ? data.cpu : (info && info.cpu != null ? Math.round(info.cpu) : null);
        const gauges = [];
        if (hasBattery) gauges.push({ v: bat, color: plugged ? '#30d158' : (bat <= 20 ? '#ff453a' : '#30d158'), center: plugged ? ICON_BOLT : ICON_PC, label: size === 's' ? '' : '电池' });
        if (size !== 's' || !hasBattery) {
          if (cpu != null) gauges.push({ v: cpu, color: 'var(--blue)', label: 'CPU' });
          if (mem != null && info) gauges.push({ v: mem, color: 'var(--purple)', label: '内存' });
        }
        const title = hasBattery ? '电池' : '系统';
        let foot = '';
        if (info) {
          if (hasBattery) foot = plugged ? (bat >= 100 ? '已充满' : '正在充电') : '使用电池';
          else if (size !== 's') foot = '电源已接通';
        }
        const html = gauges.map((g) => `<div class="w-gauge">${ring(g.v, g.color, g.center)}<div class="w-gauge-v">${g.v}%</div>${g.label ? `<div class="w-gauge-l">${g.label}</div>` : ''}</div>`).join('')
          || '<div class="w-gauge-l">正在读取…</div>';
        const next = html + title + foot;
        if (next === fp) return;
        fp = next;
        card.classList.toggle('single', gauges.length === 1);
        card.querySelector('.w-gauge-title').textContent = title;
        card.querySelector('.w-gauge-power').innerHTML = info && !hasBattery ? '<svg viewBox="0 0 16 16"><use href="#i-plug"/></svg>' : '';
        card.querySelector('.w-gauge-row').innerHTML = html;
        card.querySelector('.w-gauge-foot').textContent = foot;
      },
      open: () => call('widgetsOpen', 'system'),
    };
  },

  weather(size, opts) {
    // 城市每次画的时候再定：小组件自己设的 > 灵动岛的 > 默认（灵动岛里换了城市，这里跟着变）
    const cityNow = () => validCity(opts.city) || hubWxCity || DEFAULT_WX_CITY;
    needWeather(cityNow());
    const card = h('div', 'w-wx');
    let fp = '';
    return {
      card,
      update(topic) {
        if (topic !== 'weather' && topic !== 'all' && topic !== 'tick') return;
        const city = cityNow();
        const key = wxKey(city);
        if (!data.weather[key]) needWeather(city);
        const r = data.weather[key];
        const next = JSON.stringify([key, r && r.fetchedAt, r && r.ok, r && r.stale, nowDate().getHours()]);
        if (next === fp) return;
        fp = next;
        renderWeather(card, size, city, r);
      },
      open: () => call('widgetsOpen', 'weather'),
    };
  },

  photos(size, opts, ctx) {
    needFeed('photos');
    const card = h('div', 'w-photo', '<img class="ph a" alt="" /><img class="ph b" alt="" /><div class="ph-cap"></div><div class="ph-empty"><svg viewBox="0 0 32 32"><use href="#i-photos"/></svg><div>图片文件夹里还没有照片</div></div>');
    const imgs = [card.querySelector('.ph.a'), card.querySelector('.ph.b')];
    const cap = card.querySelector('.ph-cap');
    let front = 0;
    let idx = -1;
    let cur = null;
    let listKey = '';
    const offset = ctx.preview ? 0 : Math.floor(Math.random() * 7);
    const show = async (p) => {
      cur = p;
      const want = p.path;
      let src = await call('widgetsData', 'thumb', { path: p.path, size: size === 's' ? 360 : 728 });
      if (!src) src = MS.fileUrl(p.path);
      if (!cur || cur.path !== want) return;
      const back = imgs[1 - front];
      back.onload = () => {
        back.classList.add('show');
        imgs[front].classList.remove('show');
        front = 1 - front;
      };
      back.src = src;
      const d = new Date(p.mtime);
      cap.textContent = size === 's' ? '' : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
    };
    const step = () => {
      const list = data.photos || [];
      if (!list.length) return;
      idx = idx < 0 ? offset % list.length : (idx + 1) % list.length;
      show(list[idx]);
    };
    return {
      card,
      update(topic) {
        if (topic === 'photo-next') { if (!ctx.preview) step(); return; }
        if (topic !== 'photos' && topic !== 'all') return;
        const list = data.photos || [];
        card.classList.toggle('empty', data.photos != null && !list.length);
        const k = list.map((x) => x.path).join('|');
        if (k === listKey) return;
        listKey = k;
        idx = -1;
        step();
      },
      // 点照片：用系统的看图应用打开这一张；没有照片就打开图片文件夹
      open: () => (cur ? call('widgetsOpen', 'path', cur.path) : call('widgetsOpen', 'folder', 'pictures')),
    };
  },

  apps(size, opts, ctx) {
    needFeed('apps');
    const n = size === 's' ? 4 : size === 'm' ? 8 : 16;
    const card = h('div', `w-apps`);
    let fp = '';
    let shown = [];
    return {
      card,
      update(topic) {
        if (topic !== 'apps' && topic !== 'all') return;
        const list = (data.apps || []).slice(0, n);
        const next = JSON.stringify([data.apps == null, list.map((a) => [a.name, a.iconPath, a.icon, (a.iconDataUrl || '').length])]);
        if (next === fp) return;
        fp = next;
        shown = list;
        card.innerHTML = '';
        if (!list.length) {
          card.appendChild(h('div', 'w-apps-empty', data.apps == null ? '' : '在程序坞里固定应用后，会出现在这里'));
          return;
        }
        list.forEach((a, i) => {
          const tile = h('div', 'ap-tile', `<div class="ap-ico" data-act="app"></div>${size === 's' ? '' : `<div class="ap-name">${esc(a.name)}</div>`}`);
          tile.dataset.i = String(i);
          tile.title = a.name;
          const ico = tile.querySelector('.ap-ico');
          const src = a.iconDataUrl || (a.iconPath ? MS.fileUrl(a.iconPath) : '') || builtinIconUrl(a.icon);
          if (src) ico.appendChild(Object.assign(document.createElement('img'), { src, alt: '' }));
          else ico.appendChild(h('div', 'ap-letter', esc(String(a.name || '?').slice(0, 1))));
          card.appendChild(tile);
        });
      },
      act(name, el) {
        if (name !== 'app' || ctx.preview) return;
        const a = shown[Number(el.closest('.ap-tile').dataset.i)];
        if (!a) return;
        el.classList.add('launch');
        setTimeout(() => el.classList.remove('launch'), 500);
        call('widgetsOpen', 'app', { target: a.target, processMatch: a.processMatch });
      },
      open: () => call('toggleLaunchpad'),
    };
  },

  recent(size, opts, ctx) {
    needFeed('recent');
    const n = size === 'm' ? 3 : 9;
    const card = h('div', 'w-recent', '<div class="rc-head"><svg viewBox="0 0 16 16"><use href="#i-clock-arrow"/></svg>最近使用</div><div class="rc-list"></div>');
    const listEl = card.querySelector('.rc-list');
    let fp = '';
    let shown = [];
    return {
      card,
      update(topic) {
        if (topic !== 'recent' && topic !== 'all' && topic !== 'minute') return;
        const list = (data.recent || []).slice(0, n);
        const next = JSON.stringify([data.recent == null, list.map((f) => [f.path, f.mtime, (f.icon || '').length]), Math.floor(Date.now() / 60000)]);
        if (next === fp) return;
        fp = next;
        shown = list;
        listEl.innerHTML = '';
        if (!list.length) {
          listEl.appendChild(h('div', 'rc-empty', data.recent == null ? '' : '没有最近使用的文件'));
          return;
        }
        list.forEach((f, i) => {
          const row = h('div', 'rc-row', `<div class="rc-ico"></div><div class="rc-name"></div><div class="rc-time">${esc(relTime(f.mtime))}</div>`);
          row.dataset.act = 'file';
          row.dataset.i = String(i);
          row.querySelector('.rc-name').textContent = f.name;
          row.title = f.path;
          const ico = row.querySelector('.rc-ico');
          if (f.icon) ico.appendChild(Object.assign(document.createElement('img'), { src: f.icon, alt: '' }));
          else ico.innerHTML = docIcon(f.name);
          listEl.appendChild(row);
        });
      },
      act(name, el) {
        if (name !== 'file' || ctx.preview) return;
        const f = shown[Number(el.dataset.i)];
        if (f) call('widgetsOpen', 'path', f.path);
      },
      open: () => call('launchTarget', 'shell:recent'),
    };
  },
};
let noteTimer = null;

function ring(pct, color, center) {
  const r = 24;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, pct || 0));
  return `<svg viewBox="0 0 56 56">
    <circle cx="28" cy="28" r="${r}" fill="none" stroke="var(--label-3)" stroke-width="5"/>
    <circle cx="28" cy="28" r="${r}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round"
      stroke-dasharray="${(c * p) / 100} ${c}" transform="rotate(-90 28 28)"/>
    ${center || ''}
  </svg>`;
}
const ICON_BOLT = '<path d="M30 17l-8 13h6l-2 9 8-13h-6z" fill="var(--label)"/>';
const ICON_PC = '<rect x="18.5" y="20" width="19" height="13" rx="2" fill="none" stroke="var(--label)" stroke-width="2"/><path d="M24 37h8" stroke="var(--label)" stroke-width="2" stroke-linecap="round"/>';

// 播放器名字（SMTC 的 appId -> 好认的名字）
const PLAYER_NAMES = { cloudmusic: '网易云音乐', qqmusic: 'QQ 音乐', spotify: 'Spotify', kugou: '酷狗音乐', kwmusic: '酷我音乐', applemusicwin: '音乐', foobar2000: 'foobar2000', msedge: 'Edge', chrome: 'Chrome', firefox: 'Firefox', vlc: 'VLC', potplayermini64: 'PotPlayer', bilibili: '哔哩哔哩' };
function playerName(appId) {
  const raw = String(appId || '');
  if (!raw) return '';
  const base = raw.replace(/^.*[\\/!]/, '').replace(/\.exe$/i, '').replace(/_[a-z0-9]{10,}$/i, '');
  const k = base.toLowerCase();
  if (PLAYER_NAMES[k]) return PLAYER_NAMES[k];
  if (/spotify/i.test(raw)) return 'Spotify';
  if (/applemusic|AppleInc\./i.test(raw)) return '音乐';
  return base.length <= 16 ? base : '';
}
// 当前播放进度（秒）：主进程收到时的位置 + 之后走过的时间
function npPosition() {
  const np = data.nowPlaying || {};
  const base = Number(np.position) || 0;
  if (!np.isPlaying) return Math.min(np.duration || Infinity, base);
  const since = np.posAt ? Date.now() - np.posAt : Date.now() - data.npSyncedAt;
  return Math.min(np.duration || Infinity, base + Math.max(0, since) / 1000);
}

// ── 天气 ──
const WX_TEXT = { 0: '晴', 1: '大部晴朗', 2: '局部多云', 3: '阴', 45: '雾', 48: '雾凇', 51: '小毛毛雨', 53: '毛毛雨', 55: '大毛毛雨', 56: '冻毛毛雨', 57: '冻毛毛雨', 61: '小雨', 63: '中雨', 65: '大雨', 66: '冻雨', 67: '冻雨', 71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒', 80: '阵雨', 81: '阵雨', 82: '强阵雨', 85: '阵雪', 86: '强阵雪', 95: '雷阵雨', 96: '雷阵雨伴有冰雹', 99: '雷阵雨伴有冰雹' };
function wxKind(code) {
  const c = Number(code);
  if (c === 0) return 'clear';
  if (c === 1 || c === 2) return 'partly';
  if (c === 3) return 'cloudy';
  if (c === 45 || c === 48) return 'fog';
  if (c >= 51 && c <= 57) return 'drizzle';
  if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) return 'rain';
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'snow';
  if (c >= 95) return 'thunder';
  return 'cloudy';
}
// 天气图标（和 macOS 天气一样是彩色的：黄太阳、白云、蓝雨点）
function wxIcon(code, isDay) {
  const k = wxKind(code);
  const sun = '<circle cx="16" cy="16" r="6" fill="#ffd60a"/><g stroke="#ffd60a" stroke-width="2" stroke-linecap="round"><path d="M16 4v2.6M16 25.4V28M4 16h2.6M25.4 16H28M7.5 7.5l1.9 1.9M22.6 22.6l1.9 1.9M7.5 24.5l1.9-1.9M22.6 9.4l1.9-1.9"/></g>';
  const moon = '<path d="M20.5 6.2a10 10 0 1 0 5.3 15.7A8.2 8.2 0 0 1 20.5 6.2z" fill="#f2f2f7"/>';
  const cloud = (y = 0, fill = '#fff') => `<path transform="translate(0 ${y})" d="M9.6 26h13.2a5.2 5.2 0 0 0 .6-10.4 7.4 7.4 0 0 0-14.1 1.6A4.4 4.4 0 0 0 9.6 26z" fill="${fill}"/>`;
  const smallSun = '<g transform="translate(-4 -5) scale(.78)">' + (isDay ? sun : moon) + '</g>';
  let body = '';
  if (k === 'clear') body = isDay ? sun : moon;
  else if (k === 'partly') body = smallSun + cloud(2);
  else if (k === 'cloudy') body = `<g opacity=".7">${cloud(-4, '#d1d1d6')}</g>${cloud(1)}`;
  else if (k === 'fog') body = `${cloud(-4)}<g stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".85"><path d="M6 25h20M9 29h14"/></g>`;
  else if (k === 'drizzle') body = `${cloud(-5)}<g stroke="#64d2ff" stroke-width="2" stroke-linecap="round"><path d="M12 25l-1 2.5M17 25l-1 2.5M22 25l-1 2.5"/></g>`;
  else if (k === 'rain') body = `${cloud(-5)}<g stroke="#64d2ff" stroke-width="2.2" stroke-linecap="round"><path d="M11.5 24.5l-1.6 4M16.5 24.5l-1.6 4M21.5 24.5l-1.6 4"/></g>`;
  else if (k === 'snow') body = `${cloud(-5)}<g fill="#fff"><circle cx="11" cy="26" r="1.5"/><circle cx="16" cy="28" r="1.5"/><circle cx="21" cy="26" r="1.5"/></g>`;
  else body = `${cloud(-5)}<path d="M17 21.5l-4 6h3l-1.5 4.5 5-6.5h-3l1.5-4z" fill="#ffd60a"/>`;
  return `<svg class="wx-ico" viewBox="0 0 32 32">${body}</svg>`;
}
const wxKey = (c) => `${Number(c.lat).toFixed(2)},${Number(c.lon).toFixed(2)}`;
const tempStr = (t) => (t == null || !Number.isFinite(Number(t)) ? '--' : String(Math.round(t)));
const weatherCities = new Map(); // 正在用的城市 key -> city
const weatherBusy = new Set();
function needWeather(city) {
  const key = wxKey(city);
  weatherCities.set(key, city);
  const r = data.weather[key];
  if (!r || Date.now() - (r.at || 0) > 30 * 60 * 1000) fetchWeather(city);
}
async function fetchWeather(city) {
  const key = wxKey(city);
  if (weatherBusy.has(key)) return;
  weatherBusy.add(key);
  try {
    const r = await call('widgetsData', 'weather', { lat: city.lat, lon: city.lon });
    const prev = data.weather[key];
    if (r && r.ok) data.weather[key] = { ...r, at: Date.now() };
    else if (prev && prev.ok) data.weather[key] = { ...prev, stale: true, at: Date.now() - 25 * 60 * 1000 }; // 断网：留着上次的，5 分钟后再试
    else data.weather[key] = { ok: false, error: (r && r.error) || 'offline', at: Date.now() - 27 * 60 * 1000 }; // 3 分钟后再试
    broadcastUpdate('weather');
  } finally {
    weatherBusy.delete(key);
  }
}
function wxTheme(r) {
  if (!r || !r.ok) return 'wx-none';
  const k = wxKind(r.current.code);
  const day = r.current.isDay;
  if (k === 'clear' || k === 'partly') return day ? 'wx-day' : 'wx-night';
  if (k === 'rain' || k === 'drizzle' || k === 'thunder') return day ? 'wx-rain' : 'wx-night-cloud';
  return day ? 'wx-cloud' : 'wx-night-cloud';
}
function renderWeather(card, size, city, r) {
  card.className = `w-wx size-${size} ${wxTheme(r)}`;
  const name = esc(city.name || '北京');
  if (!r || !r.ok) {
    card.innerHTML = `<div class="wx-city">${name}</div><div class="wx-temp">—°</div><div class="wx-bot"><div class="wx-cond">${r ? '无法获取天气' : '正在获取天气…'}</div><div class="wx-hl">${r ? '联网后会自动重试' : ''}</div></div>`;
    return;
  }
  const cur = r.current;
  const today = (r.daily || [])[0] || {};
  const hl = `最高 ${tempStr(today.max)}° 最低 ${tempStr(today.min)}°`;
  const stale = r.stale ? '<span class="wx-stale">（离线）</span>' : '';
  const head = `<div class="wx-city">${name}<svg viewBox="0 0 16 16"><use href="#i-loc"/></svg>${stale}</div><div class="wx-temp">${tempStr(cur.temp)}°</div>`;
  const tail = `${wxIcon(cur.code, cur.isDay)}<div class="wx-cond">${esc(WX_TEXT[cur.code] || '')}</div><div class="wx-hl">${hl}</div>`;
  if (size === 's') {
    card.innerHTML = `${head}<div class="wx-bot">${tail}</div>`;
    return;
  }
  const hours = (r.hourly || []).slice(0, 6).map((x, i) => {
    const hr = Number(String(x.time).slice(11, 13));
    return `<div class="wx-h"><div class="wx-h-t">${i === 0 ? '现在' : `${hr}时`}</div>${wxIcon(x.code, x.isDay)}<div class="wx-h-v">${tempStr(x.temp)}°</div></div>`;
  }).join('');
  let html = `<div class="wx-top"><div>${head}</div><div class="wx-right">${tail}</div></div><div class="wx-hours">${hours}</div>`;
  if (size === 'l') {
    const days = (r.daily || []).slice(0, 5);
    const lo = Math.min(...days.map((d) => d.min));
    const hi = Math.max(...days.map((d) => d.max));
    const span = Math.max(1, hi - lo);
    html += '<div class="wx-days">' + days.map((d, i) => {
      const dt = new Date(`${d.date}T12:00:00`);
      const label = i === 0 ? '今天' : WEEKDAYS[dt.getDay()].replace('星期', '周');
      const a = ((d.min - lo) / span) * 100;
      const b = ((d.max - lo) / span) * 100;
      return `<div class="wx-d"><div class="wx-d-n">${label}</div>${wxIcon(d.code, true)}<div class="wx-d-lo">${tempStr(d.min)}°</div><div class="wx-bar"><i style="left:${a}%;right:${100 - b}%"></i></div><div class="wx-d-hi">${tempStr(d.max)}°</div></div>`;
    }).join('') + '</div>';
  }
  card.innerHTML = html;
}

// ── 照片 / 最近文件 / 常用应用：主进程读，按需取、定时刷新 ──
const feedAt = {};
const feedBusy = new Set();
const FEED_TTL = { photos: 10 * 60 * 1000, recent: 60 * 1000, apps: 10 * 60 * 1000 };
function needFeed(kind) {
  if (feedBusy.has(kind) || (feedAt[kind] && Date.now() - feedAt[kind] < FEED_TTL[kind])) return;
  fetchFeed(kind);
}
async function fetchFeed(kind) {
  if (feedBusy.has(kind)) return;
  feedBusy.add(kind);
  try {
    const r = await call('widgetsData', kind);
    if (Array.isArray(r)) data[kind] = r;
    else if (data[kind] == null) data[kind] = [];
    feedAt[kind] = Date.now();
    broadcastUpdate(kind);
  } catch {
    if (data[kind] == null) { data[kind] = []; broadcastUpdate(kind); }
  } finally {
    feedBusy.delete(kind);
  }
}
function relTime(ms) {
  const d = new Date(ms);
  const now = nowDate();
  const diff = (now - d) / 60000;
  if (diff < 1) return '刚刚';
  if (diff < 60) return `${Math.floor(diff)} 分钟前`;
  if (d.toDateString() === now.toDateString()) return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return '昨天';
  return d.getFullYear() === now.getFullYear() ? `${d.getMonth() + 1}月${d.getDate()}日` : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}
function docIcon(name) {
  const ext = (String(name).match(/\.([a-z0-9]{1,4})$/i) || [, ''])[1].toUpperCase();
  return `<svg viewBox="0 0 24 24"><path d="M6 2h8l5 5v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" fill="#fbfbfd" stroke="rgba(0,0,0,.2)" stroke-width=".8"/><path d="M14 2v4a1 1 0 0 0 1 1h4" fill="#e5e5ea" stroke="rgba(0,0,0,.18)" stroke-width=".8"/><text x="12" y="18" text-anchor="middle" font-size="5" font-weight="700" fill="#8e8e93" font-family="Inter MG,Segoe UI">${esc(ext)}</text></svg>`;
}
// 程序坞的内置图标（和 renderer/dock.js 一样）
function settingsSvg() {
  let teeth = '';
  for (let i = 0; i < 12; i++) teeth += `<rect x="29.2" y="10.5" width="5.6" height="9" rx="1.4" transform="rotate(${i * 30} 32 32)"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="sgb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b9bdc4"/><stop offset="1" stop-color="#7d828b"/></linearGradient><linearGradient id="sgg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f5f7"/><stop offset="1" stop-color="#b8bcc4"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#sgb)"/><circle cx="32" cy="32" r="25.5" fill="#3d4046"/><g fill="url(#sgg)">${teeth}<circle cx="32" cy="32" r="17"/></g><circle cx="32" cy="32" r="11.5" fill="#55595f"/><circle cx="32" cy="32" r="7" fill="url(#sgg)"/><circle cx="32" cy="32" r="3.2" fill="#55595f"/></svg>`;
}
const BUILTIN_SVG = {
  finder: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="pcbg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#66cfff"/><stop offset="1" stop-color="#1767ea"/></linearGradient><linearGradient id="pcbz" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e3eefb"/></linearGradient><linearGradient id="pcl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#47b2ff"/><stop offset="1" stop-color="#1c74ee"/></linearGradient><linearGradient id="pcr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4faff"/><stop offset="1" stop-color="#d6ebff"/></linearGradient><linearGradient id="pcst" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e9f2fd"/><stop offset="1" stop-color="#c3d6ee"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#pcbg)"/><path d="M27.6 45h8.8l1.4 6.2H26.2z" fill="url(#pcst)"/><rect x="20.5" y="50.6" width="23" height="3.4" rx="1.7" fill="#f2f7fe"/><rect x="9" y="12.8" width="46" height="33.4" rx="5" fill="#0a3d99" opacity="0.28" transform="translate(0 1.2)"/><rect x="9" y="12.4" width="46" height="33.4" rx="5" fill="url(#pcbz)"/><clipPath id="pcs"><rect x="12.4" y="15.8" width="39.2" height="26.6" rx="2.6"/></clipPath><g clip-path="url(#pcs)"><rect x="12.4" y="15.8" width="39.2" height="26.6" fill="url(#pcl)"/><path d="M34.6 15.8h17v26.6H34.7c-1.7-4.2-2.2-8.8-1.6-13.2.3-2.3.9-4.6 1.4-6.7.5-2.3.6-4.6.1-6.7z" fill="url(#pcr)"/></g><path d="M24.4 23v3.6M40.6 23v3.6" stroke="#10213f" stroke-width="1.9" stroke-linecap="round"/><path d="M22 33c5.8 3.8 14.2 3.8 20 0" fill="none" stroke="#10213f" stroke-width="1.9" stroke-linecap="round"/></svg>',
  browser: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#2563eb"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="#ffffff"/><circle cx="32" cy="32" r="24" fill="url(#bg)"/><polygon points="32,14 38,32 32,50 26,32" fill="#fff" transform="rotate(42 32 32)"/><polygon points="32,14 38,32 26,32" fill="#ef4444" transform="rotate(42 32 32)"/></svg>',
  terminal: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="wtbg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2a2d"/><stop offset="1" stop-color="#0c0c0d"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#wtbg)"/><rect x="0.5" y="0.5" width="63" height="63" rx="13.5" fill="none" stroke="rgba(255,255,255,0.09)"/><path d="M13 15.5l7 5-7 5" stroke="#f2f2f4" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/><line x1="23" y1="26.5" x2="31" y2="26.5" stroke="#f2f2f4" stroke-width="2.4" stroke-linecap="round"/></svg>',
  notes: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#fefce8"/><path d="M0 14a14 14 0 0 1 14-14h36a14 14 0 0 1 14 14v4H0z" fill="#facc15"/><line x1="12" y1="30" x2="52" y2="30" stroke="#cbd5e1" stroke-width="2.5" stroke-linecap="round"/><line x1="12" y1="40" x2="46" y2="40" stroke="#cbd5e1" stroke-width="2.5" stroke-linecap="round"/><line x1="12" y1="50" x2="36" y2="50" stroke="#cbd5e1" stroke-width="2.5" stroke-linecap="round"/></svg>',
  calc: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="wcbg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ececf0"/><stop offset="1" stop-color="#c9cad0"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#wcbg)"/><rect x="17" y="8.5" width="30" height="48" rx="7" fill="#1f1f22"/><rect x="20.5" y="12.5" width="23" height="9.5" rx="3" fill="#48484c"/><circle cx="24.6" cy="29.0" r="2.7" fill="#a7a7ad"/><circle cx="32" cy="29.0" r="2.7" fill="#a7a7ad"/><circle cx="39.4" cy="29.0" r="2.7" fill="#ff9f0a"/><circle cx="24.6" cy="35.9" r="2.7" fill="#f2f2f4"/><circle cx="32" cy="35.9" r="2.7" fill="#f2f2f4"/><circle cx="39.4" cy="35.9" r="2.7" fill="#ff9f0a"/><circle cx="24.6" cy="42.8" r="2.7" fill="#f2f2f4"/><circle cx="32" cy="42.8" r="2.7" fill="#f2f2f4"/><circle cx="39.4" cy="42.8" r="2.7" fill="#ff9f0a"/><circle cx="24.6" cy="49.7" r="2.7" fill="#f2f2f4"/><circle cx="32" cy="49.7" r="2.7" fill="#f2f2f4"/><circle cx="39.4" cy="49.7" r="2.7" fill="#ff9f0a"/></svg>',
};
function builtinIconUrl(name) {
  const svg = name === 'settings' ? settingsSvg() : BUILTIN_SVG[name];
  return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : '';
}

// ── 小组件目录（小组件库里的分类和说明）；config：右键菜单里有「编辑「名称」…」 ──
const TYPES = {
  clock: { name: '时钟', cat: 'clock', sizes: ['s'], desc: '用表盘看现在的时间', config: true },
  flipclock: { name: '机械翻页钟', cat: 'clock', sizes: ['s', 'm'], desc: '拟物金属分体翻页时钟，时间跳动自带翻页动效' },
  digital: { name: '数字时钟', cat: 'clock', sizes: ['s', 'm', 'l'], desc: '大字显示现在几点，一眼就看清' },
  worldclock: { name: '世界时钟', cat: 'clock', sizes: ['s', 'm'], desc: '同时看几个城市的时间', config: true },
  calendar: { name: '日历', cat: 'calendar', sizes: ['s', 'm', 'l'], desc: '今天的日期、农历和本月', config: true },
  month: { name: '月历', cat: 'calendar', sizes: ['s'], desc: '一眼看完这个月', config: true },
  weather: { name: '天气', cat: 'weather', sizes: ['s', 'm', 'l'], desc: '现在的天气、逐小时和未来几天', config: true },
  reminders: { name: '提醒事项', cat: 'reminders', sizes: ['s', 'm', 'l'], desc: '点圆圈完成，点空白处添加' },
  notes: { name: '备忘录', cat: 'notes', sizes: ['s', 'm', 'l'], desc: '在桌面上直接记点什么' },
  photos: { name: '照片', cat: 'photos', sizes: ['s', 'm', 'l'], desc: '轮流展示「图片」文件夹里的照片' },
  music: { name: '正在播放', cat: 'music', sizes: ['s', 'm', 'l'], desc: '网易云、QQ 音乐、Spotify 正在放的歌，带滚动歌词' },
  apps: { name: '常用应用', cat: 'apps', sizes: ['s', 'm', 'l'], desc: '程序坞里固定的应用，点一下打开' },
  recent: { name: '最近使用', cat: 'files', sizes: ['m', 'l'], desc: '最近打开过的文件' },
  system: { name: '电池与系统', cat: 'system', sizes: ['s', 'm'], desc: '电量、CPU 和内存占用' },
};
const CATS = [
  { id: 'clock', name: '时钟', bg: '#1c1c1e', icon: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.2" fill="#fff"/><path d="M8 4.2V8l2.6 1.6" stroke="#1c1c1e" stroke-width="1.3" fill="none" stroke-linecap="round"/></svg>' },
  { id: 'calendar', name: '日历', bg: '#fff', icon: () => '<svg viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="#fff"/><path d="M1.5 4.5a3 3 0 0 1 3-3h7a3 3 0 0 1 3 3V6h-13z" fill="#ff3b30"/><text x="8" y="13" text-anchor="middle" font-size="7" font-weight="700" fill="#1c1c1e" font-family="Inter MG,Segoe UI">' + nowDate().getDate() + '</text></svg>' },
  { id: 'weather', name: '天气', bg: 'linear-gradient(180deg,#4aa3f0,#1f6fd1)', icon: '<svg viewBox="0 0 32 32"><circle cx="13" cy="12" r="5" fill="#ffd60a"/><path d="M11 25h12a4.6 4.6 0 0 0 .5-9.2 6.5 6.5 0 0 0-12.4 1.4A3.9 3.9 0 0 0 11 25z" fill="#fff"/></svg>' },
  { id: 'reminders', name: '提醒事项', bg: '#fff', icon: '<svg viewBox="0 0 16 16"><circle cx="4" cy="4.5" r="1.6" fill="#0a84ff"/><circle cx="4" cy="8" r="1.6" fill="#ff3b30"/><circle cx="4" cy="11.5" r="1.6" fill="#ff9500"/><g fill="#c7c7cc"><rect x="7" y="3.9" width="6.5" height="1.2" rx=".6"/><rect x="7" y="7.4" width="6.5" height="1.2" rx=".6"/><rect x="7" y="10.9" width="6.5" height="1.2" rx=".6"/></g></svg>' },
  { id: 'notes', name: '备忘录', bg: '#fff', icon: '<svg viewBox="0 0 16 16"><use href="#i-notes-app"/></svg>' },
  { id: 'photos', name: '照片', bg: '#fff', icon: '<svg viewBox="0 0 32 32"><use href="#i-photos"/></svg>' },
  { id: 'music', name: '音乐', bg: 'linear-gradient(180deg,#fd5d76,#e6304d)', icon: '<svg viewBox="0 0 24 24" fill="#fff"><use href="#i-note"/></svg>' },
  { id: 'apps', name: '常用应用', bg: 'linear-gradient(180deg,#7d7aff,#5e5ce6)', icon: '<svg viewBox="0 0 16 16" fill="#fff"><rect x="3" y="3" width="4.2" height="4.2" rx="1.2"/><rect x="8.8" y="3" width="4.2" height="4.2" rx="1.2"/><rect x="3" y="8.8" width="4.2" height="4.2" rx="1.2"/><rect x="8.8" y="8.8" width="4.2" height="4.2" rx="1.2"/></svg>' },
  { id: 'files', name: '文件', bg: 'linear-gradient(180deg,#63baf7,#3b97ea)', icon: '<svg viewBox="0 0 16 16"><path d="M2 4.6a1.4 1.4 0 0 1 1.4-1.4h3l1.3 1.3h4.9A1.4 1.4 0 0 1 14 5.9v5.7a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 11.6z" fill="#fff"/></svg>' },
  { id: 'system', name: '电池与系统', bg: '#30d158', icon: '<svg viewBox="0 0 16 16"><rect x="2" y="5" width="10.5" height="6" rx="1.6" fill="none" stroke="#fff" stroke-width="1.2"/><rect x="3.4" y="6.4" width="6" height="3.2" rx=".6" fill="#fff"/><rect x="13.2" y="6.9" width="1.2" height="2.2" rx=".5" fill="#fff"/></svg>' },
];

// ── 实例：桌面上的 + 小组件库里的预览，数据变了统一刷新 ──
const deskInsts = new Map(); // id -> { id, type, size, slot, card, update, act, open }
let previewInsts = [];
function allInstances() {
  return [...deskInsts.values(), ...previewInsts];
}
function broadcastUpdate(topic) {
  allInstances().forEach((inst) => { try { inst.update(topic); } catch (e) { console.error(e); } });
}
function buildCard(type, size, opts, preview) {
  const b = BUILDERS[type](size, opts || {}, { preview: Boolean(preview) });
  const card = h('div', `w-card size-${size} w-type-${type}`);
  if (!preview) card.appendChild(h('div', 'w-glass')); // 毛玻璃：卡片背后那一块壁纸，模糊后透出来（见 syncGlass）
  card.appendChild(b.card);
  b.card.style.height = b.card.style.height || '100%';
  const inst = { type, size, card, update: b.update, act: b.act, open: b.open };
  inst.update('all');
  inst.update('tick');
  return inst;
}

// ── 布局：网格对齐、找空位 ──
let layout = [];
let lastSavedJson = '';
let editing = false;
let dragging = null;
const desk = document.getElementById('desk');
const ghost = document.getElementById('ghost');

const cellX = (c) => ORIGIN.x + c * PITCH;
const cellY = (r) => ORIGIN.y + r * PITCH;
const cellOf = (w) => ({ c: Math.max(0, Math.round((w.x - ORIGIN.x) / PITCH)), r: Math.max(0, Math.round((w.y - ORIGIN.y) / PITCH)) });
const maxCols = () => Math.max(2, Math.floor((window.innerWidth - ORIGIN.x * 2 + GAP) / PITCH));
const maxRows = () => Math.max(2, Math.floor((window.innerHeight - ORIGIN.y - BOTTOM_RESERVE + GAP) / PITCH));
const newId = () => `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function occupiedSet(exceptId) {
  const set = new Set();
  layout.forEach((w) => {
    if (w.id === exceptId) return;
    const { c, r } = cellOf(w);
    const [sc, sr] = SPAN[w.size] || SPAN.s;
    for (let i = 0; i < sc; i++) for (let j = 0; j < sr; j++) set.add(`${c + i},${r + j}`);
  });
  return set;
}
function fits(c, r, size, occ) {
  const [sc, sr] = SPAN[size] || SPAN.s;
  if (c < 0 || r < 0 || c + sc > maxCols() || r + sr > maxRows()) return false;
  for (let i = 0; i < sc; i++) for (let j = 0; j < sr; j++) if (occ.has(`${c + i},${r + j}`)) return false;
  return true;
}
// 离 (c, r) 最近的空位；满了就返回 null（放到别的小组件上时，挪到最近的空位，和 macOS 一样不会叠在一起）
function nearestFree(c, r, size, exceptId) {
  const occ = occupiedSet(exceptId);
  if (fits(c, r, size, occ)) return { c, r };
  let best = null;
  let bestD = Infinity;
  for (let cc = 0; cc < maxCols(); cc++) {
    for (let rr = 0; rr < maxRows(); rr++) {
      if (!fits(cc, rr, size, occ)) continue;
      const d = (cc - c) * (cc - c) + (rr - r) * (rr - r) * 1.05;
      if (d < bestD) { bestD = d; best = { c: cc, r: rr }; }
    }
  }
  return best;
}
// 新加的小组件：和 macOS 一样从左上角开始，一列一列往下找
// 点一下添加的小组件放在哪一边：编辑栏「靠左 / 靠右」选过就记住；没选过放在和桌面图标相反的一边
// （MacGlass 的桌面图标从右上角排，小组件就放左边；改回 Windows 排法图标在左边，小组件放右边），不挤桌面图标
let addSide = '';
try { addSide = localStorage.getItem('mg-widget-side') || ''; } catch { }
let macDeskIcons = true;
function sideNow() { return addSide === 'left' || addSide === 'right' ? addSide : (macDeskIcons ? 'left' : 'right'); }
function markSide() {
  document.querySelectorAll('.g-align [data-al]').forEach((b) => b.classList.toggle('on', b.dataset.al === sideNow()));
}
function firstFree(size) {
  const occ = occupiedSet(null);
  const [sc] = SPAN[size] || SPAN.s;
  if (sideNow() === 'right') {
    for (let c = maxCols() - sc; c >= 0; c--) for (let r = 0; r < maxRows(); r++) if (fits(c, r, size, occ)) return { c, r };
    return null;
  }
  for (let c = 0; c < maxCols(); c++) for (let r = 0; r < maxRows(); r++) if (fits(c, r, size, occ)) return { c, r };
  return null;
}
// 拖动时的落点：按小组件左上角所在的格子算（不是四舍五入到任意格）
const cellAt = (x, y) => ({ c: Math.round((x - ORIGIN.x) / PITCH), r: Math.round((y - ORIGIN.y) / PITCH) });

function defaultLayout() {
  const L = [
    ['clock', 's', 0, 0], ['calendar', 's', 1, 0],
    ['music', 'm', 0, 1],
    ['reminders', 'm', 0, 2],
    ['system', 's', 0, 3], ['notes', 's', 1, 3],
  ];
  // Windows 的桌面图标排在左边：默认放在右侧两列，免得挡住图标
  const c0 = Math.max(0, maxCols() - 2);
  return L.map(([type, size, c, r], i) => ({ id: `wd${i}`, type, size, x: cellX(c0 + c), y: cellY(r) }));
}

// 读进来的布局：去掉不认识的、尺寸不支持的；对齐网格；挤在一起的挪到最近的空位
// 屏幕变小（游戏临时改分辨率）时被自动挪开 / 暂时放不下的小组件：记下存档里的原位置。
// 之后在小屏上随手动了别的小组件也要保存，保存时这些仍按原位置写回去，不然屏幕恢复后它们就丢了 / 回不去了
let autoPlaced = new Map(); // id → { x, y（自动放的位置）, orig（存档里的条目） }
let parked = [];            // 放不下、暂时没显示的（存档里的条目）
function normalize(list) {
  const src = Array.isArray(list) ? list : [];
  layout = [];
  autoPlaced = new Map();
  parked = [];
  src.forEach((w) => {
    if (!w || !TYPES[w.type]) return;
    const t = TYPES[w.type];
    const item = { ...w, id: w.id || newId(), size: t.sizes.includes(w.size) ? w.size : t.sizes[0] };
    const { c, r } = cellOf({ x: Number(item.x) || 0, y: Number(item.y) || 0 });
    const spot = nearestFree(c, r, item.size, null);
    if (!spot) { if (w.id) parked.push({ ...w }); return; }
    item.x = cellX(spot.c);
    item.y = cellY(spot.r);
    if (w.id && (spot.c !== c || spot.r !== r)) autoPlaced.set(item.id, { x: item.x, y: item.y, orig: { ...w } });
    layout.push(item);
  });
  return layout;
}

let saveTimer = null;
function saveLayout() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    // 自动挪开、用户没再动过的：按存档里的原位置存；暂时放不下的：原样留在存档里
    const list = layout.map((w) => {
      const a = autoPlaced.get(w.id);
      return a && a.x === w.x && a.y === w.y && a.orig.size === w.size ? { ...w, x: a.orig.x, y: a.orig.y } : { ...w };
    }).concat(parked.filter((p) => !layout.some((w) => w.id === p.id)).map((p) => ({ ...p })));
    lastSavedJson = JSON.stringify(list);
    call('updateSettings', { desktopWidgets: list });
  }, 250);
}

function optsOf(w) {
  const o = { ...w };
  ['id', 'type', 'size', 'x', 'y'].forEach((k) => delete o[k]);
  return o;
}

// 把 layout 画到桌面上（只重建变了类型 / 尺寸 / 设置的）
function renderDesk(animateIds) {
  const seen = new Set();
  layout.forEach((w) => {
    seen.add(w.id);
    let inst = deskInsts.get(w.id);
    const optsKey = JSON.stringify(optsOf(w));
    if (inst && (inst.type !== w.type || inst.size !== w.size || inst.optsKey !== optsKey)) {
      const old = inst;
      const built = buildCard(w.type, w.size, optsOf(w));
      old.slot.replaceChild(built.card, old.card);
      inst = { ...built, id: w.id, slot: old.slot, optsKey };
      deskInsts.set(w.id, inst);
      if (old.size !== w.size) {
        inst.slot.classList.remove('resizing');
        void inst.slot.offsetWidth;
        inst.slot.classList.add('resizing');
        setTimeout(() => inst.slot.classList.remove('resizing'), 420);
      }
    }
    if (!inst) {
      const built = buildCard(w.type, w.size, optsOf(w));
      const slot = h('div', 'w-slot');
      slot.dataset.id = w.id;
      slot.appendChild(built.card);
      const rm = h('div', 'w-remove');
      rm.title = '移除小组件';
      rm.addEventListener('pointerdown', (e) => e.stopPropagation());
      rm.addEventListener('click', (e) => { e.stopPropagation(); removeWidget(w.id); });
      slot.appendChild(rm);
      inst = { ...built, id: w.id, slot, optsKey };
      deskInsts.set(w.id, inst);
      desk.appendChild(slot);
      if (animateIds && animateIds.includes(w.id)) {
        slot.classList.add('adding');
        setTimeout(() => slot.classList.remove('adding'), 420);
      }
    }
    if (!(dragging && dragging.id === w.id)) {
      inst.slot.style.left = `${w.x}px`;
      inst.slot.style.top = `${w.y}px`;
    }
  });
  [...deskInsts.keys()].forEach((id) => {
    if (seen.has(id)) return;
    deskInsts.get(id).slot.remove();
    deskInsts.delete(id);
  });
}

function addWidget(type, size, at) {
  const spot = at ? nearestFree(at.c, at.r, size, null) : firstFree(size);
  if (!spot) return false;
  const w = { id: newId(), type, size, x: cellX(spot.c), y: cellY(spot.r) };
  layout.push(w);
  renderDesk([w.id]);
  saveLayout();
  return w.id;
}

function removeWidget(id) {
  const inst = deskInsts.get(id);
  layout = layout.filter((w) => w.id !== id);
  if (configFor === id) closeConfig();
  if (inst) {
    inst.slot.classList.add('removing');
    deskInsts.delete(id);
    setTimeout(() => inst.slot.remove(), 240);
  }
  saveLayout();
}

function resizeWidget(id, size) {
  const w = layout.find((x) => x.id === id);
  if (!w || w.size === size || !TYPES[w.type].sizes.includes(size)) return;
  const { c, r } = cellOf(w);
  const spot = nearestFree(c, r, size, id);
  if (!spot) return;
  w.size = size;
  w.x = cellX(spot.c);
  w.y = cellY(spot.r);
  renderDesk();
  saveLayout();
}

function setOpts(id, patch) {
  const w = layout.find((x) => x.id === id);
  if (!w) return;
  Object.assign(w, patch);
  renderDesk();
  saveLayout();
}

// ── 鼠标穿透：只有小组件、菜单、设置面板、小组件库接鼠标 ──
// 主程序有时会自己把窗口改回穿透（截图遮罩结束、全屏收起菜单栏…）而网页不知道：同样的状态也每 0.4 秒重发一次，
// 否则网页以为「正在接收点击」不再发，窗口却一直穿透，按钮全都点不了（1.0.4 修）
let lastIgnore = true, lastIgnoreSent = 0;
function setWidgetIgnore(ignore) {
  if (editing || dragging || configEl || ctxEl) ignore = false; // 菜单或设置面板开着：点外面先收起它，不穿透到桌面
  const now = performance.now();
  if (ignore === lastIgnore && now - lastIgnoreSent < 400) return;
  lastIgnore = ignore; lastIgnoreSent = now;
  call('setIgnoreMouse', 'widgets', ignore);
}
document.addEventListener('mousemove', (e) => {
  if (editing || dragging) return;
  const el = document.elementFromPoint(e.clientX, e.clientY);
  setWidgetIgnore(!(el && el.closest('.w-slot, .ctx, .w-config')));
});
document.addEventListener('mouseleave', () => { if (!editing && !dragging) setWidgetIgnore(true); });

// ── 拖动 / 点按：按下后移动超过 5px 是拖，没动就是点 ──
// 点到 data-act 的地方（播放键、提醒事项圆圈、应用图标…）就地操作，点别的地方打开对应的应用（和 macOS 的交互式小组件一样）
const NO_DRAG = 'textarea, input, select, .w-remove';
desk.addEventListener('pointerdown', (e) => {
  const slot = e.target.closest('.w-slot');
  if (!slot) return;
  document.body.classList.remove('mono'); // 点了小组件 = 桌面到前台
  call('widgetsTouch');
  closeCtx();
  if (configEl && configFor !== slot.dataset.id) closeConfig();
  if (e.button !== 0 || e.target.closest(NO_DRAG)) return;
  const w = layout.find((x) => x.id === slot.dataset.id);
  if (!w) return;
  e.preventDefault(); // 别让按下就把文字选上 / 输入框失焦
  // 编辑模式下按在框选好的一组上：整组一起拖；按在没选中的上：清掉选择，只拖这一个
  if (editing && !selectedIds.has(w.id)) clearSelection();
  const group = editing && selectedIds.size > 1 && selectedIds.has(w.id)
    ? layout.filter((x) => selectedIds.has(x.id)).map((x) => ({ w: x, slot: desk.querySelector(`.w-slot[data-id="${x.id}"]`), ox: x.x, oy: x.y })).filter((g) => g.slot)
    : null;
  dragging = { id: w.id, slot, w, sx: e.clientX, sy: e.clientY, ox: w.x, oy: w.y, moved: false, pid: e.pointerId, target: e.target, group };
  slot.classList.add('pressed');
  setWidgetIgnore(false);
});
document.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - dragging.sx;
  const dy = e.clientY - dragging.sy;
  if (!dragging.moved) {
    if (Math.abs(dx) + Math.abs(dy) < 5) return;
    dragging.moved = true;
    closeConfig();
    if (dragging.group) { startGroupDrag(dragging); }
    dragging.slot.classList.remove('pressed', 'settle');
    dragging.slot.classList.add('dragging');
    try { dragging.slot.setPointerCapture(dragging.pid); } catch { }
    const [gw, gh] = SIZE_PX[dragging.w.size];
    ghost.style.width = `${gw}px`;
    ghost.style.height = `${gh}px`;
    ghost.style.display = 'block';
  }
  if (dragging.group) { moveGroupDrag(dragging, dx, dy); return; }
  const x = dragging.ox + dx;
  const y = dragging.oy + dy;
  dragging.slot.style.left = `${x}px`;
  dragging.slot.style.top = `${y}px`;
  const at = cellAt(x, y);
  const spot = nearestFree(at.c, at.r, dragging.w.size, dragging.id);
  dragging.spot = spot;
  if (spot) {
    ghost.style.left = `${cellX(spot.c)}px`;
    ghost.style.top = `${cellY(spot.r)}px`;
  }
});
function endDrag(e) {
  if (!dragging) return;
  const d = dragging;
  dragging = null;
  ghost.style.display = 'none';
  d.slot.classList.remove('dragging', 'pressed');
  if (d.group && d.moved) { endGroupDrag(d); call('widgetsTouch'); return; }
  if (d.moved) {
    if (d.spot) {
      d.w.x = cellX(d.spot.c);
      d.w.y = cellY(d.spot.r);
      saveLayout();
    }
    // 松手：带一点回弹落到格子上
    d.slot.classList.add('settle');
    setTimeout(() => d.slot.classList.remove('settle'), 480);
  } else if (!e || e.type === 'pointerup') {
    tapWidget(d.id, d.target);
  }
  d.slot.style.left = `${d.w.x}px`;
  d.slot.style.top = `${d.w.y}px`;
  call('widgetsTouch');
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

// ── 编辑模式：框选多个小组件一起挪 ──
const selectedIds = new Set();
const marqueeEl = document.getElementById('marquee');
let marquee = null;
function clearSelection() {
  selectedIds.clear();
  desk.querySelectorAll('.w-slot.selected').forEach((s) => s.classList.remove('selected'));
}
function markSelection() {
  desk.querySelectorAll('.w-slot').forEach((s) => s.classList.toggle('selected', selectedIds.has(s.dataset.id)));
}
document.addEventListener('pointerdown', (e) => {
  if (!editing || e.button !== 0) return;
  if (e.target.closest('.w-slot, #gallery, .w-config, .ctx, #drag-new')) return;
  marquee = { sx: e.clientX, sy: e.clientY, moved: false, pid: e.pointerId, base: e.shiftKey || e.ctrlKey ? new Set(selectedIds) : new Set() };
}, true);
document.addEventListener('pointermove', (e) => {
  if (!marquee) return;
  const l = Math.min(marquee.sx, e.clientX), t = Math.min(marquee.sy, e.clientY);
  const r = Math.max(marquee.sx, e.clientX), b = Math.max(marquee.sy, e.clientY);
  if (!marquee.moved) {
    if (r - l + b - t < 6) return;
    marquee.moved = true;
    marqueeEl.style.display = 'block';
  }
  marqueeEl.style.left = `${l}px`; marqueeEl.style.top = `${t}px`;
  marqueeEl.style.width = `${r - l}px`; marqueeEl.style.height = `${b - t}px`;
  selectedIds.clear();
  marquee.base.forEach((id) => selectedIds.add(id));
  for (const w of layout) {
    const [gw, gh] = SIZE_PX[w.size];
    if (w.x < r && w.x + gw > l && w.y < b && w.y + gh > t) selectedIds.add(w.id);
  }
  markSelection();
});
function endMarquee() {
  if (!marquee) return;
  const m = marquee;
  marquee = null;
  marqueeEl.style.display = 'none';
  // 没拖动：就是点了空白处 → 和以前一样退出编辑
  if (!m.moved) { clearSelection(); exitEdit(); }
}
document.addEventListener('pointerup', endMarquee);
document.addEventListener('pointercancel', endMarquee);

// 整组拖：每个都有一个落点框；整组按格子平移，放不下（出屏 / 压到别的）落点框变红，松手退回原处
function startGroupDrag(d) {
  ghost.style.display = 'none';
  d.ghosts = d.group.map((g) => {
    const el = document.createElement('div');
    el.className = 'ghost-x';
    const [gw, gh] = SIZE_PX[g.w.size];
    el.style.width = `${gw}px`; el.style.height = `${gh}px`;
    desk.appendChild(el);
    g.slot.classList.remove('pressed', 'settle');
    g.slot.classList.add('dragging');
    return el;
  });
  try { d.slot.setPointerCapture(d.pid); } catch { }
}
function moveGroupDrag(d, dx, dy) {
  d.group.forEach((g) => { g.slot.style.left = `${g.ox + dx}px`; g.slot.style.top = `${g.oy + dy}px`; });
  const lead = cellOf({ x: d.ox, y: d.oy });
  const at = cellAt(d.ox + dx, d.oy + dy);
  const dc = at.c - lead.c, dr = at.r - lead.r;
  const ids = new Set(d.group.map((g) => g.w.id));
  const occ = new Set();
  layout.forEach((w) => {
    if (ids.has(w.id)) return;
    const { c, r } = cellOf(w);
    const [sc, sr] = SPAN[w.size] || SPAN.s;
    for (let i = 0; i < sc; i++) for (let j = 0; j < sr; j++) occ.add(`${c + i},${r + j}`);
  });
  const ok = d.group.every((g) => { const { c, r } = cellOf({ x: g.ox, y: g.oy }); return fits(c + dc, r + dr, g.w.size, occ); });
  d.groupMove = ok ? { dc, dr } : null;
  d.group.forEach((g, i) => {
    const { c, r } = cellOf({ x: g.ox, y: g.oy });
    const el = d.ghosts[i];
    el.classList.toggle('bad', !ok);
    el.style.left = `${cellX(Math.max(0, c + dc))}px`;
    el.style.top = `${cellY(Math.max(0, r + dr))}px`;
  });
}
function endGroupDrag(d) {
  (d.ghosts || []).forEach((el) => el.remove());
  if (d.groupMove) {
    d.group.forEach((g) => { const { c, r } = cellOf({ x: g.ox, y: g.oy }); g.w.x = cellX(c + d.groupMove.dc); g.w.y = cellY(r + d.groupMove.dr); });
    saveLayout();
  }
  d.group.forEach((g) => {
    g.slot.classList.remove('dragging', 'pressed');
    g.slot.classList.add('settle');
    setTimeout(() => g.slot.classList.remove('settle'), 480);
    g.slot.style.left = `${g.w.x}px`; g.slot.style.top = `${g.w.y}px`;
  });
}

// 一键靠左 / 靠右：整体平移（相互位置不变），贴到屏幕左边 / 右边、从最上面一行开始
function alignWidgets(side) {
  if (!layout.length) return;
  let c0 = Infinity, c1 = -Infinity, r0 = Infinity;
  for (const w of layout) {
    const { c, r } = cellOf(w);
    const [sc] = SPAN[w.size] || SPAN.s;
    c0 = Math.min(c0, c); c1 = Math.max(c1, c + sc); r0 = Math.min(r0, r);
  }
  const dc = side === 'right' ? maxCols() - c1 : -c0;
  const dr = -r0;
  if (!dc && !dr) return;
  for (const w of layout) { const { c, r } = cellOf(w); w.x = cellX(c + dc); w.y = cellY(r + dr); }
  desk.querySelectorAll('.w-slot').forEach((s) => {
    const w = layout.find((x) => x.id === s.dataset.id);
    if (w) { s.style.left = `${w.x}px`; s.style.top = `${w.y}px`; }
  });
  saveLayout();
}
document.querySelectorAll('.g-align [data-al]').forEach((b) => b.addEventListener('click', () => {
  addSide = b.dataset.al;
  try { localStorage.setItem('mg-widget-side', addSide); } catch { }
  markSide();
  alignWidgets(addSide);
}));
markSide();

function tapWidget(id, target) {
  const inst = deskInsts.get(id);
  const w = layout.find((x) => x.id === id);
  if (!inst || !w) return;
  // 编辑模式：小组件不交互；能设置的点一下打开设置（和 macOS 一样）
  if (editing) {
    if (TYPES[w.type].config) openConfig(id);
    return;
  }
  const actEl = target && target.closest && target.closest('[data-act]');
  if (actEl && inst.card.contains(actEl) && inst.act) {
    inst.act(actEl.dataset.act, actEl);
    return;
  }
  inst.slot.classList.add('tapped');
  setTimeout(() => inst.slot.classList.remove('tapped'), 260);
  if (inst.open) inst.open();
}

// 提醒事项：点圆圈完成（圆圈先填满，过两秒这一行收起来，和 macOS 一样）
function toggleTodo(id) {
  const t = (data.todos || []).find((x) => x.id === id);
  if (!t) return;
  t.done = !t.done;
  if (t.done) { recentDone.set(id, Date.now()); poppedTodo = { id, at: Date.now() }; } else recentDone.delete(id);
  broadcastUpdate('state');
  call('toggleTodo', id);
}

// ── 右键菜单（和桌面右键菜单同一套 macOS 样式） ──
let ctxEl = null;
const CHECK_SVG = '<svg viewBox="0 0 12 12" width="12" height="12"><path d="M2.2 6.4l2.4 2.4 5.2-5.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function closeCtx() {
  if (ctxEl) { ctxEl.remove(); ctxEl = null; }
}
// 不在编辑模式时，小组件窗口压在所有窗口下面：菜单交给主进程最上层的菜单窗口显示
let pendingMenu = null;
if (window.macShell && window.macShell.onWidgetsMenuChoose) {
  window.macShell.onWidgetsMenuChoose((id) => {
    const list = pendingMenu;
    pendingMenu = null;
    const it = list && id != null ? list[Number(id)] : null;
    if (it && !it.disabled && it.run) it.run();
  });
}
function showCtx(x, y, items, inPage) {
  closeCtx();
  if (!inPage && !editing && window.macShell && window.macShell.widgetsMenu) {
    pendingMenu = items;
    window.macShell.widgetsMenu({ x, y }, items.map((it, i) => (it === '-' ? { sep: true } : { id: String(i), label: it.label, checked: it.checked == null ? undefined : !!it.checked, disabled: !!it.disabled })));
    return;
  }
  const m = h('div', 'ctx');
  if (items.some((it) => it && it.checked != null)) m.classList.add('has-checks');
  items.forEach((it) => {
    if (it === '-') { m.appendChild(h('div', 'ctx-sep')); return; }
    const row = h('div', `ctx-item${it.disabled ? ' disabled' : ''}`, `<span class="chk">${it.checked ? CHECK_SVG : ''}</span><span>${esc(it.label)}</span>`);
    row.addEventListener('pointerdown', (e) => e.stopPropagation());
    row.addEventListener('click', (e) => {
      e.stopPropagation();
      if (it.disabled) return;
      closeCtx();
      it.run();
    });
    m.appendChild(row);
  });
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  // 和 macOS 一样：左上角在鼠标处，放不下就往左 / 往上开
  m.style.left = `${x + r.width <= window.innerWidth - 6 ? x : Math.max(6, x - r.width)}px`;
  m.style.top = `${y + r.height <= window.innerHeight - 6 ? y : Math.max(30, y - r.height)}px`;
  ctxEl = m;
  setWidgetIgnore(false);
}
function widgetMenuItems(w) {
  const t = TYPES[w.type];
  const items = [];
  if (t.sizes.length > 1) {
    t.sizes.forEach((s) => items.push({ label: SIZE_LABEL[s], checked: w.size === s, run: () => resizeWidget(w.id, s) }));
    items.push('-');
  }
  if (t.config) items.push({ label: `编辑「${t.name}」…`, run: () => openConfig(w.id) }, '-');
  items.push({ label: '移除小组件', run: () => removeWidget(w.id) }, '-', { label: '编辑小组件…', run: () => enterEdit() });
  return items;
}
document.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const slot = e.target.closest('.w-slot');
  if (!slot) return;
  const w = layout.find((x) => x.id === slot.dataset.id);
  if (!w) return;
  if (configEl && configFor !== w.id) closeConfig();
  showCtx(e.clientX, e.clientY, widgetMenuItems(w));
});
document.addEventListener('pointerdown', (e) => {
  if (ctxEl && !e.target.closest('.ctx')) closeCtx();
  if (configEl && !e.target.closest('.w-config, .ctx, .w-slot')) closeConfig();
}, true);
window.addEventListener('blur', () => {
  closeCtx();
  // 点了别的应用：和 macOS 一样收起设置面板、退出编辑（稍等一下，避开焦点来回切换）
  setTimeout(() => {
    if (document.hasFocus() || dragging || gDrag) return;
    // 刚打开编辑的一秒内被别的窗口抢了焦点（菜单收起、桌面拿回前台）：不是用户点了别的应用，拿回焦点、不退出
    if (editing && Date.now() - editSince < 1200) { call('widgetsSetMode', 'edit'); return; }
    closeConfig();
    if (editing) exitEdit();
  }, 400);
});

// ── 「编辑「名称」…」：小组件旁边弹出设置面板，改了马上生效 ──
let configEl = null;
let configFor = '';
function closeConfig() {
  if (!configEl) return;
  const el = configEl;
  configEl = null;
  const inst = deskInsts.get(configFor);
  if (inst) inst.slot.classList.remove('configuring');
  configFor = '';
  el.classList.add('out');
  setTimeout(() => el.remove(), 160);
}
function popButton(label, options, onPick) {
  const b = h('button', 'cfg-pop', `<span>${esc(label)}</span><svg viewBox="0 0 10 14"><path d="M2 5l3-3 3 3M2 9l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    const r = b.getBoundingClientRect();
    showCtx(r.left, r.bottom + 4, options.map((o) => ({ label: o.label, checked: o.label === label, run: () => onPick(o) })), true);
  });
  return b;
}
function cfgRow(label, control) {
  const row = h('div', 'cfg-row', `<div class="cfg-label">${esc(label)}</div>`);
  row.appendChild(control);
  return row;
}
function switchEl(on, onChange) {
  const s = h('button', `cfg-switch${on ? ' on' : ''}`, '<i></i>');
  s.addEventListener('click', (e) => { e.stopPropagation(); s.classList.toggle('on'); onChange(s.classList.contains('on')); });
  return s;
}
function openConfig(id) {
  closeCtx();
  const w = layout.find((x) => x.id === id);
  const inst = deskInsts.get(id);
  if (!w || !inst || !TYPES[w.type].config) return;
  if (configEl) { configEl.remove(); configEl = null; deskInsts.forEach((i) => i.slot.classList.remove('configuring')); }
  const t = TYPES[w.type];
  const el = h('div', 'w-config', `<div class="cfg-title">${esc(t.name)}</div><div class="cfg-body"></div><div class="cfg-foot"><button class="cfg-done">完成</button></div>`);
  const body = el.querySelector('.cfg-body');
  const cityOpts = (extra) => [...(extra || []), ...CITY_LIST.map((c) => ({ label: c.name, city: c }))];
  const fill = () => {
    body.innerHTML = '';
    const cur = layout.find((x) => x.id === id) || w;
    if (cur.type === 'clock') {
      const c = cur.city && cur.city.tz ? cur.city.name : '本地时间';
      body.appendChild(cfgRow('城市', popButton(c, cityOpts([{ label: '本地时间', city: null }]), (o) => { setOpts(id, { city: o.city }); fill(); })));
    } else if (cur.type === 'worldclock') {
      const list = (Array.isArray(cur.cities) && cur.cities.length ? cur.cities : DEFAULT_CITIES).slice(0, 4);
      while (list.length < 4) list.push(DEFAULT_CITIES[list.length]);
      list.forEach((c, i) => body.appendChild(cfgRow(`城市 ${i + 1}`, popButton(c.name, cityOpts(), (o) => {
        const next = list.slice();
        next[i] = o.city;
        setOpts(id, { cities: next });
        fill();
      }))));
      if (cur.size === 's') body.appendChild(h('div', 'cfg-note', '小尺寸只显示前三个城市'));
    } else if (cur.type === 'calendar' || cur.type === 'month') {
      if (cur.type === 'calendar') body.appendChild(cfgRow('显示农历', switchEl(cur.lunar !== false, (on) => setOpts(id, { lunar: on }))));
      if (cur.type === 'calendar') body.appendChild(cfgRow('显示今天的日程', switchEl(cur.events !== false, (on) => setOpts(id, { events: on }))));
      const ws = cur.weekStart === 1 ? '星期一' : '星期日';
      body.appendChild(cfgRow('每周开始于', popButton(ws, [{ label: '星期日', v: 0 }, { label: '星期一', v: 1 }], (o) => { setOpts(id, { weekStart: o.v }); fill(); })));
    } else if (cur.type === 'weather') {
      const city = cur.city && cur.city.name ? cur.city : (hubWxCity || DEFAULT_WX_CITY);
      body.appendChild(cfgRow('位置', h('div', 'cfg-value', esc(city.name))));
      const box = h('div', 'cfg-search', '<svg viewBox="0 0 16 16"><use href="#i-search"/></svg><input placeholder="搜索城市" spellcheck="false" />');
      const res = h('div', 'cfg-results');
      const inp = box.querySelector('input');
      let timer = null;
      let seq = 0;
      inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') closeConfig(); });
      inp.addEventListener('input', () => {
        clearTimeout(timer);
        const q = inp.value.trim();
        if (!q) { res.innerHTML = ''; return; }
        timer = setTimeout(async () => {
          const my = ++seq;
          res.innerHTML = '<div class="cfg-note">正在搜索…</div>';
          const list = await call('widgetsData', 'geocode', q);
          if (my !== seq) return;
          res.innerHTML = '';
          if (!Array.isArray(list)) { res.appendChild(h('div', 'cfg-note', '搜索失败，检查网络连接')); return; }
          if (!list.length) { res.appendChild(h('div', 'cfg-note', '没有找到这个城市')); return; }
          list.slice(0, 6).forEach((c) => {
            const row = h('div', 'cfg-result', `<b>${esc(c.name)}</b><span>${esc([c.admin1, c.country].filter((x) => x && x !== c.name).join('，'))}</span>`);
            row.addEventListener('click', () => { setOpts(id, { city: { name: c.name, lat: c.lat, lon: c.lon } }); fill(); });
            res.appendChild(row);
          });
        }, 320);
      });
      body.appendChild(box);
      body.appendChild(res);
      setTimeout(() => inp.focus(), 50);
    }
  };
  fill();
  el.querySelector('.cfg-done').addEventListener('click', () => closeConfig());
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  document.body.appendChild(el);
  // 放在小组件右边，放不下就放左边；上下对齐小组件
  const r = inst.slot.getBoundingClientRect();
  const cw = el.offsetWidth;
  const ch = el.offsetHeight;
  let x = r.right + 14;
  if (x + cw > window.innerWidth - 10) x = r.left - 14 - cw;
  if (x < 10) x = Math.max(10, r.left + (r.width - cw) / 2);
  const y = Math.max(34, Math.min(r.top, window.innerHeight - ch - BOTTOM_RESERVE));
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.style.transformOrigin = x > r.left ? 'left center' : 'right center';
  configEl = el;
  configFor = id;
  inst.slot.classList.add('configuring');
  setWidgetIgnore(false);
}

// ── 毛玻璃底：和 macOS 一样透出背后的壁纸（模糊 + 提亮饱和度，再盖一层半透明的底色）──
// Windows 上窗口没法模糊它背后的桌面，但壁纸是已知的：每张卡片里放一块壁纸，按卡片在屏幕上的位置对齐，再模糊。
// 壁纸按「填充」铺满主屏（和系统默认一样）；拿不到壁纸就还是原来的半透明实色底
const glassObserver = new MutationObserver((list) => {
  const seen = new Set();
  for (const m of list) {
    if (m.type === 'childList') { syncAllGlass(); return; }
    const slot = m.target.closest && m.target.closest('.w-slot');
    if (slot && !seen.has(slot)) { seen.add(slot); syncGlass(slot); }
  }
});
// 壁纸缩小成一张亮度表（屏幕坐标每 16 像素一格），算每个小组件背后有多亮
let glassLuma = null; // { w, h, k, v: Float32Array }
function buildGlassLuma(img, bw, bh) {
  try {
    const sw = screen.width, sh = screen.height, k = 16;
    const w = Math.max(1, Math.ceil(sw / k)), h = Math.max(1, Math.ceil(sh / k));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, (sw - bw) / 2 / k, (sh - bh) / 2 / k, bw / k, bh / k);
    const d = g.getImageData(0, 0, w, h).data;
    const v = new Float32Array(w * h);
    for (let i = 0; i < v.length; i++) v[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
    glassLuma = { w, h, k, v };
  } catch { glassLuma = null; }
}
function glassTint(card, sx, sy, cw, ch) {
  if (!glassLuma || !card) return;
  const { w, h, k, v } = glassLuma;
  const x0 = Math.max(0, Math.floor(sx / k)), y0 = Math.max(0, Math.floor(sy / k));
  const x1 = Math.min(w, Math.ceil((sx + cw) / k)), y1 = Math.min(h, Math.ceil((sy + ch) / k));
  let sum = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { sum += v[y * w + x]; n++; }
  if (!n) return;
  const L = Math.min(1, (sum / n) * 1.12); // 玻璃层本身提亮了一点
  const T = 0.34; // 白字要的底亮度上限
  const dim = L > T ? (L - T) / Math.max(0.05, L - 0.06) : 0;
  card.style.setProperty('--glass-dim', Math.max(0.12, Math.min(0.58, dim + 0.12)).toFixed(3));
  const TL = 0.8; // 浅色主题：黑字要的底亮度下限
  const wash = L < TL ? (TL - L) / Math.max(0.05, 1 - L) : 0;
  card.style.setProperty('--glass-wash', Math.max(0.24, Math.min(0.72, wash)).toFixed(3));
}
function syncGlass(slot) {
  const g = slot.querySelector(':scope > .w-card > .w-glass, .w-glass');
  if (!g) return;
  const x = slot.offsetLeft + slot.parentElement.offsetLeft, y = slot.offsetTop + slot.parentElement.offsetTop;
  g.style.setProperty('--wx', `${x}px`);
  g.style.setProperty('--wy', `${y}px`);
  const card = g.parentElement;
  glassTint(card, x + window.screenX, y + window.screenY, card.offsetWidth, card.offsetHeight);
}
function syncAllGlass() { document.querySelectorAll('#desk .w-slot').forEach(syncGlass); }
let glassUrl = '';
async function applyGlassWallpaper(wp) {
  try {
    if (!wp || !wp.dataUrl) { document.body.classList.remove('glass'); return; }
    const img = new Image();
    img.src = wp.dataUrl;
    await img.decode();
    const sw = screen.width, sh = screen.height;
    const sc = Math.max(sw / img.naturalWidth, sh / img.naturalHeight);
    const bw = img.naturalWidth * sc, bh = img.naturalHeight * sc;
    buildGlassLuma(img, bw, bh);
    const blob = await (await fetch(wp.dataUrl)).blob();
    const url = URL.createObjectURL(blob);
    const st = document.body.style;
    st.setProperty('--wall', `url("${url}")`);
    st.setProperty('--wall-w', `${bw}px`);
    st.setProperty('--wall-h', `${bh}px`);
    st.setProperty('--wall-x', `${(sw - bw) / 2 - window.screenX}px`);
    st.setProperty('--wall-y', `${(sh - bh) / 2 - window.screenY}px`);
    if (glassUrl) setTimeout(((u) => () => URL.revokeObjectURL(u))(glassUrl), 2000);
    glassUrl = url;
    document.body.classList.add('glass');
    syncAllGlass();
  } catch { document.body.classList.remove('glass'); }
}
(async () => {
  const desk = document.getElementById('desk');
  if (desk) glassObserver.observe(desk, { subtree: true, attributes: true, attributeFilter: ['style'], childList: true });
  try { applyGlassWallpaper(await call('getWallpaper')); } catch { }
  try { call('onWallpaperUpdate', (wp) => applyGlassWallpaper(wp)); } catch { }
  window.addEventListener('resize', () => { call('getWallpaper').then(applyGlassWallpaper, () => { }); });
})();

// ── 编辑模式 + 小组件库 ──
const backdrop = document.getElementById('backdrop');
const backdropImg = document.getElementById('backdrop-img');
let editSince = 0;
async function enterEdit() {
  if (editing) return;
  editing = true;
  editSince = Date.now();
  closeCtx();
  closeConfig();
  lastIgnore = false;
  call('widgetsSetMode', 'edit');
  document.body.classList.add('editing');
  document.body.classList.remove('mono');
  gQ.value = '';
  buildGallery();
  try {
    const wp = await call('getWallpaper');
    if (wp && wp.dataUrl) backdropImg.src = wp.dataUrl;
  } catch { }
}
function exitEdit() {
  if (!editing) return;
  editing = false;
  closeConfig();
  closeCtx();
  document.body.classList.remove('editing');
  clearSelection();
  call('widgetsSetMode', 'normal');
  lastIgnore = true; // 主进程退出编辑时已经恢复穿透
  setTimeout(() => { if (!editing) { previewInsts = []; document.getElementById('g-items').innerHTML = ''; } }, 360);
}
document.getElementById('g-done').addEventListener('click', () => exitEdit());
// 点空白处退出编辑改在框选那里判断（拖了是框选，没拖才退出）
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (ctxEl) closeCtx();
    else if (configEl) closeConfig();
    else if (editing) exitEdit();
  }
});

let galleryCat = 'clock';
const gCats = document.getElementById('g-cats');
const gItems = document.getElementById('g-items');
const gQ = document.getElementById('g-q');
const PREVIEW_SCALE = 0.62;
function buildGallery() {
  gCats.innerHTML = '';
  const q = gQ.value.trim().toLowerCase();
  CATS.forEach((c) => {
    const icon = typeof c.icon === 'function' ? c.icon() : c.icon;
    const row = h('div', `g-cat${!q && c.id === galleryCat ? ' sel' : ''}`, `<span class="g-ico" style="background:${c.bg}">${icon}</span><span>${esc(c.name)}</span>`);
    row.addEventListener('click', () => { galleryCat = c.id; gQ.value = ''; buildGallery(); });
    gCats.appendChild(row);
  });
  const types = Object.entries(TYPES).filter(([k, t]) => (q ? (t.name + t.desc + k).toLowerCase().includes(q) || CATS.find((c) => c.id === t.cat).name.includes(q) : t.cat === galleryCat));
  document.getElementById('g-title').textContent = q ? `搜索「${gQ.value.trim()}」` : CATS.find((c) => c.id === galleryCat).name;
  previewInsts = [];
  gItems.innerHTML = '';
  gItems.scrollLeft = 0;
  if (!types.length) { gItems.appendChild(h('div', 'g-empty', '没有找到小组件')); return; }
  types.forEach(([type, t]) => {
    t.sizes.forEach((size) => {
      const inst = buildCard(type, size, {}, true);
      previewInsts.push(inst);
      const [pw, ph] = SIZE_PX[size];
      const item = h('div', 'g-item');
      const prev = h('div', 'g-prev');
      prev.title = '点按添加，或拖到桌面上';
      prev.style.width = `${pw * PREVIEW_SCALE}px`;
      prev.style.height = `${ph * PREVIEW_SCALE}px`;
      inst.card.style.transform = `scale(${PREVIEW_SCALE})`;
      prev.appendChild(inst.card);
      prev.appendChild(h('div', 'g-add'));
      prev.addEventListener('pointerdown', (e) => startGalleryDrag(e, type, size, prev));
      item.appendChild(prev);
      item.appendChild(h('div', 'g-name', `${esc(t.name)}<span style="color:var(--label-2);font-weight:400"> · ${SIZE_LABEL[size]}</span>`));
      item.appendChild(h('div', 'g-desc', esc(t.desc)));
      gItems.appendChild(item);
    });
  });
}
gQ.addEventListener('input', () => buildGallery());
gQ.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); if (gQ.value) { gQ.value = ''; buildGallery(); } else exitEdit(); } });
// 竖着滚轮也能左右翻小组件库
gItems.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { gItems.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });

// 从小组件库拖出来：拖到桌面上放下；没拖动就是点按添加
const dragNew = document.getElementById('drag-new');
let gDrag = null;
function startGalleryDrag(e, type, size, prev) {
  if (e.button !== 0) return;
  e.preventDefault();
  const r = prev.getBoundingClientRect();
  // 记住按在预览图上的相对位置，拖出来的小组件按这个位置跟着鼠标
  gDrag = { type, size, sx: e.clientX, sy: e.clientY, moved: false, fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height };
}
document.addEventListener('pointermove', (e) => {
  if (!gDrag) return;
  if (!gDrag.moved) {
    if (Math.abs(e.clientX - gDrag.sx) + Math.abs(e.clientY - gDrag.sy) < 6) return;
    gDrag.moved = true;
    const inst = buildCard(gDrag.type, gDrag.size, {}, true);
    previewInsts.push(inst);
    gDrag.inst = inst;
    dragNew.innerHTML = '';
    dragNew.appendChild(inst.card);
    dragNew.style.display = 'block';
    document.body.classList.add('g-dragging');
    const [gw, gh] = SIZE_PX[gDrag.size];
    ghost.style.width = `${gw}px`;
    ghost.style.height = `${gh}px`;
  }
  const [gw, gh] = SIZE_PX[gDrag.size];
  const x = e.clientX - gw * gDrag.fx;
  const y = e.clientY - gh * gDrag.fy;
  dragNew.style.left = `${x}px`;
  dragNew.style.top = `${y}px`;
  const overGallery = Boolean(document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.id === 'gallery'));
  const at = cellAt(x, y);
  gDrag.spot = overGallery ? null : nearestFree(at.c, at.r, gDrag.size, null);
  if (gDrag.spot) {
    ghost.style.left = `${cellX(gDrag.spot.c)}px`;
    ghost.style.top = `${cellY(gDrag.spot.r)}px`;
    ghost.style.display = 'block';
  } else ghost.style.display = 'none';
});
document.addEventListener('pointerup', () => {
  if (!gDrag) return;
  const d = gDrag;
  gDrag = null;
  ghost.style.display = 'none';
  dragNew.style.display = 'none';
  dragNew.innerHTML = '';
  document.body.classList.remove('g-dragging');
  if (d.inst) previewInsts = previewInsts.filter((i) => i !== d.inst);
  if (!d.moved) addWidget(d.type, d.size);
  else if (d.spot) addWidget(d.type, d.size, d.spot);
});

// ── 时钟、进度条、歌词、定时刷新 ──
let isFsHidden = false;
let lastMusicPlaying = false;
setInterval(() => {
  if (isFsHidden && !editing) return;
  broadcastUpdate('tick');
}, 1000);
setInterval(() => {
  if (!isFsHidden || editing) {
    const np = data.nowPlaying;
    const playing = Boolean(np && np.hasSession && np.isPlaying);
    if (playing || lastMusicPlaying) {
      lastMusicPlaying = playing;
      if (np && np.hasSession && data.lyrics && data.lyrics.lines && data.lyrics.lines.length) {
        // 歌词按播放进度走（暂停时停在当前这一句）
        const pos = npPosition() * 1000;
        let active = '';
        let idx = -1;
        const ls = data.lyrics.lines;
        for (let i = 0; i < ls.length; i++) {
          if (ls[i].timeMs <= pos) { active = ls[i].text; idx = i; } else break;
        }
        data.lyricLine = active;
        data.lyricIdx = idx;
      } else { data.lyricLine = ''; data.lyricIdx = -1; }
      allInstances().forEach((i) => { if (i.type === 'music') i.update('progress'); });
    }
  }
  // 刚勾掉的提醒事项：两秒后收起来
  if (recentDone.size) {
    const now = Date.now();
    recentDone.forEach((t, id) => {
      if (now - t < 2000 || leavingTodos.has(id)) return;
      leavingTodos.add(id);
      document.querySelectorAll('.w-rem-item').forEach((el) => { if (el.dataset.id === id) el.classList.add('leaving'); });
      setTimeout(() => { recentDone.delete(id); leavingTodos.delete(id); broadcastUpdate('state'); }, 340);
    });
  }
}, 800);
// 照片每 30 秒换一张
setInterval(() => {
  if (isFsHidden && !editing) return;
  broadcastUpdate('photo-next');
}, 30 * 1000);
// 每分钟：天气过期就重取（30 分钟）、最近文件 / 照片 / 应用按各自的间隔刷新
setInterval(() => {
  const used = new Set(allInstances().map((i) => i.type));
  weatherCities.forEach((city, key) => {
    const r = data.weather[key];
    if (!r || Date.now() - (r.at || 0) > 30 * 60 * 1000) fetchWeather(city);
  });
  ['photos', 'recent', 'apps'].forEach((k) => { if (used.has(k)) needFeed(k); });
  broadcastUpdate('minute');
}, 60 * 1000);

let lastPinnedJson = '';
function applyState(st) {
  if (!st) return;
  if (st.settings) { macDeskIcons = st.settings.macDesktopIcons !== false; markSide(); }
  if (typeof st.desktopStickyNote === 'string') data.note = st.desktopStickyNote;
  if (Array.isArray(st.todos)) {
    data.todos = st.todos.map((t) => ({ ...t, done: recentDone.has(t.id) ? true : t.done }));
  }
  broadcastUpdate('state');
  // 程序坞固定的应用变了：常用应用小组件跟着变
  if (Array.isArray(st.pinnedApps)) {
    const j = JSON.stringify(st.pinnedApps);
    if (j !== lastPinnedJson) {
      const first = !lastPinnedJson;
      lastPinnedJson = j;
      if (!first) { feedAt.apps = 0; fetchFeed('apps'); }
    }
  }
  const s = st.settings || {};
  if (Array.isArray(s.desktopWidgets)) {
    const j = JSON.stringify(s.desktopWidgets);
    if (j !== lastSavedJson && !dragging && !gDrag) {
      lastSavedJson = j;
      normalize(s.desktopWidgets);
      renderDesk();
    }
  }
}

async function init() {
  const st = await call('getState');
  const s = (st && st.settings) || {};
  if (Array.isArray(s.desktopWidgets)) {
    lastSavedJson = JSON.stringify(s.desktopWidgets);
    normalize(s.desktopWidgets);
  } else {
    normalize(defaultLayout()); // 第一次：默认放在右侧，用户动过才保存
  }
  renderDesk(layout.map((w) => w.id));
  applyState(st);
  const t = await call('getResolvedTheme');
  document.body.classList.toggle('theme-light', t === 'light');
  // 「正在播放」小组件只显示音乐：抖音、B 站、浏览器里的视频不算（和灵动岛同一条规则，主进程给 np.kind）
  const musicOnly = (np) => (np && np.hasSession && np.kind !== 'video' ? np : { hasSession: false });
  data.nowPlaying = musicOnly(await call('getNowPlaying'));
  data.npSyncedAt = Date.now();
  data.lyrics = (await call('getCurrentLyrics')) || data.lyrics;
  broadcastUpdate('media');
  try {
    data.sys = await call('getSystemInfo');
    isFsHidden = Boolean(data.sys && (data.sys.isFullscreen || data.sys.barCoverFs));
    broadcastUpdate('sys');
  } catch { }

  call('onMediaUpdate', (np) => {
    data.nowPlaying = musicOnly(np);
    data.npSyncedAt = Date.now();
    mediaPendingAt = 0;
    if (!np || !np.hasSession) { data.lyricLine = ''; data.lyricIdx = -1; lastMusicPlaying = false; }
    else lastMusicPlaying = true; // 切歌 / 暂停那一下确保下一轮刷新进度与歌词
    broadcastUpdate('media');
  });
  call('onLyricsUpdate', (l) => { data.lyrics = l || { lines: [], startedAt: 0 }; data.lyricLine = ''; lastMusicPlaying = true; });
  call('onSystemInfo', (info) => {
    data.sys = info;
    const prevFs = isFsHidden;
    isFsHidden = Boolean(info && (info.isFullscreen || info.barCoverFs));
    if (prevFs && !isFsHidden) { broadcastUpdate('tick'); broadcastUpdate('sys'); }
    else if (!isFsHidden || editing) broadcastUpdate('sys');
  });
  call('onStateUpdate', (st2) => applyState(st2));
  call('onThemeUpdate', (theme) => document.body.classList.toggle('theme-light', theme === 'light'));
  call('onWidgetsEdit', () => enterEdit());
  call('onWidgetsDesktop', (d) => {
    if (!d) return;
    if (d.cpu != null && d.cpu !== data.cpu) { data.cpu = d.cpu; broadcastUpdate('sys'); }
    document.body.classList.toggle('mono', !editing && d.desktop === false);
  });
  // 屏幕变小（游戏临时改分辨率、接投影）：从「存着的布局」重新排，放不下的先挤一挤 / 暂时不显示，但绝不存回去；
  // 屏幕恢复后还按存着的位置摆。以前在挤过的布局上再排，挤掉的小组件就丢了、位置也回不去
  window.addEventListener('resize', () => {
    let saved = null;
    try { saved = lastSavedJson ? JSON.parse(lastSavedJson) : null; } catch { saved = null; }
    normalize(Array.isArray(saved) ? saved : layout);
    renderDesk();
  });
}

// 预览 / 调试用（Windows 上用 CDP 在小组件页面里执行）
window.__widgets = {
  enterEdit, exitEdit, addWidget, removeWidget, resizeWidget, openConfig, closeConfig, setOpts,
  layout: () => layout,
  showCtxFor: (id) => {
    const inst = deskInsts.get(id);
    if (!inst) return;
    const r = inst.card.getBoundingClientRect();
    inst.card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + r.width * 0.6, clientY: r.top + r.height * 0.5 }));
  },
  tap: (id, selector) => {
    const inst = deskInsts.get(id);
    if (!inst) return;
    tapWidget(id, selector ? inst.card.querySelector(selector) : inst.card);
  },
  setMono: (on) => document.body.classList.toggle('mono', on),
  selectCat: (c) => { galleryCat = c; buildGallery(); },
  // 一次设好多个状态：{ nowPlaying, sys, cpu, todos, note, now: '2026-12-31T23:59:50', mono, edit, ctx: id, config: id, refresh: true }
  async debug(s = {}) {
    if ('nowPlaying' in s) { data.nowPlaying = s.nowPlaying || { hasSession: false }; data.npSyncedAt = Date.now(); broadcastUpdate('media'); }
    if ('sys' in s) { data.sys = s.sys; broadcastUpdate('sys'); }
    if ('cpu' in s) { data.cpu = s.cpu; broadcastUpdate('sys'); }
    if (s.todos || 'note' in s) applyState({ todos: s.todos, desktopStickyNote: s.note });
    if (s.now) { timeOffset = new Date(s.now).getTime() - Date.now(); broadcastUpdate('tick'); }
    if (s.realTime) { timeOffset = 0; broadcastUpdate('tick'); }
    if ('mono' in s) document.body.classList.toggle('mono', Boolean(s.mono));
    if (s.edit === true) await enterEdit();
    if (s.edit === false) exitEdit();
    if (s.refresh) { Object.keys(feedAt).forEach((k) => { feedAt[k] = 0; }); weatherCities.forEach((c) => fetchWeather(c)); ['photos', 'recent', 'apps'].forEach((k) => fetchFeed(k)); }
    if (s.ctx) window.__widgets.showCtxFor(s.ctx);
    if (s.config) openConfig(s.config);
    return { layout: layout.map((w) => ({ ...w })), editing, mono: document.body.classList.contains('mono'), data: { ...data, todos: data.todos.length } };
  },
};

let layoutReady = false;
init().finally(() => { layoutReady = true; });

// 把每个小组件占的位置告诉主进程：桌面图标排的时候跳过这些格子（macOS 一样：图标给小组件让位，不会互相盖住）。
// 拖动过程中不报，放下后再报
let lastRectsJson = '';
setInterval(() => {
  if (!layoutReady || dragging || gDrag) return; // 布局没读出来前不报（不然先报一个空的，图标排两遍）
  const rects = layout.map((w) => {
    const sz = SIZE_PX[w.size] || SIZE_PX.s;
    return [Math.round(w.x), Math.round(w.y), Math.round(w.x + sz[0]), Math.round(w.y + sz[1])];
  });
  const j = JSON.stringify(rects);
  if (j === lastRectsJson) return;
  lastRectsJson = j;
  call('widgetsRects', rects);
}, 1000);
