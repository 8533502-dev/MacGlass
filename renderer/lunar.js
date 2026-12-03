// 农历 / 节气 / 节日（灵动岛日程页用）
// 农历用 Chromium 自带的 ICU 中国历法（Intl 'zh-CN-u-ca-chinese'），闰月、春节都由它算；
// 节气按太阳视黄经每 15° 一个算（Meeus 低精度公式，误差几分钟），换成北京时间取日期。
(function () {
  const LUNAR_FMT = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { year: 'numeric', month: 'long', day: 'numeric' });
  const DAY_NAMES = ['初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
    '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
    '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];
  const MONTH_FIX = { '十一月': '冬月', '十二月': '腊月', '一月': '正月' };
  const cache = new Map();

  function lunarOf(date) {
    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    let v = cache.get(key);
    if (v) return v;
    const noon = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
    let month = '', day = 1, yearName = '';
    try {
      for (const p of LUNAR_FMT.formatToParts(noon)) {
        if (p.type === 'month') month = p.value;
        else if (p.type === 'day') day = Number(p.value) || 1;
        else if (p.type === 'yearName') yearName = p.value;
      }
    } catch { }
    const leap = month.startsWith('闰');
    let base = leap ? month.slice(1) : month;
    base = MONTH_FIX[base] || base;
    v = { month: (leap ? '闰' : '') + base, monthBase: base, leap, day, dayName: DAY_NAMES[day - 1] || String(day), yearName };
    if (cache.size > 4000) cache.clear();
    cache.set(key, v);
    return v;
  }

  // ───── 节气 ─────
  const TERM_NAMES = ['春分', '清明', '谷雨', '立夏', '小满', '芒种', '夏至', '小暑', '大暑', '立秋', '处暑', '白露',
    '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至', '小寒', '大寒', '立春', '雨水', '惊蛰'];
  const rad = Math.PI / 180;
  function sunLon(jd) {
    const T = (jd - 2451545.0) / 36525;
    const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
    const M = (357.52911 + 35999.05029 * T - 0.0001537 * T * T) * rad;
    const C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M) + (0.019993 - 0.000101 * T) * Math.sin(2 * M) + 0.000289 * Math.sin(3 * M);
    const om = (125.04 - 1934.136 * T) * rad;
    const lam = L0 + C - 0.00569 - 0.00478 * Math.sin(om);
    return ((lam % 360) + 360) % 360;
  }
  const termCache = new Map(); // year -> Map('MM-DD' -> name)
  function termsOf(year) {
    let m = termCache.get(year);
    if (m) return m;
    m = new Map();
    // 从春分（黄经 0°，约 3 月 20 日）起算，覆盖这一公历年里的 24 个
    const jdMar20 = Date.UTC(year, 2, 20) / 86400000 + 2440587.5;
    for (let k = -6; k < 21; k++) {
      const target = ((k * 15) % 360 + 360) % 360;
      let jd = jdMar20 + k * 15 * 365.2422 / 360;
      for (let i = 0; i < 6; i++) {
        let diff = target - sunLon(jd);
        diff = ((diff + 540) % 360) - 180;
        jd += diff * 365.2422 / 360;
      }
      const bj = new Date((jd - 2440587.5) * 86400000 + 8 * 3600000); // 北京时间
      if (bj.getUTCFullYear() !== year) continue;
      const mmdd = `${String(bj.getUTCMonth() + 1).padStart(2, '0')}-${String(bj.getUTCDate()).padStart(2, '0')}`;
      m.set(mmdd, TERM_NAMES[((k % 24) + 24) % 24]);
    }
    termCache.set(year, m);
    return m;
  }
  function termOf(date) {
    return termsOf(date.getFullYear()).get(`${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`) || '';
  }

  // ───── 节日 ─────
  const SOLAR_FEST = { '01-01': '元旦', '02-14': '情人节', '03-08': '妇女节', '03-12': '植树节', '04-01': '愚人节', '05-01': '劳动节',
    '05-04': '青年节', '06-01': '儿童节', '07-01': '建党节', '08-01': '建军节', '09-10': '教师节', '10-01': '国庆节', '12-24': '平安夜', '12-25': '圣诞节' };
  const LUNAR_FEST = { '正月-1': '春节', '正月-15': '元宵节', '二月-2': '龙抬头', '五月-5': '端午节', '七月-7': '七夕', '七月-15': '中元节',
    '八月-15': '中秋节', '九月-9': '重阳节', '腊月-8': '腊八节', '腊月-23': '小年' };
  // 重要的（日历格子里用红色显示）
  const MAJOR = new Set(['元旦', '春节', '除夕', '元宵节', '清明', '劳动节', '端午节', '中秋节', '国庆节', '七夕']);
  function nthWeekday(date, month, weekday, n) {
    if (date.getMonth() !== month || date.getDay() !== weekday) return false;
    return Math.floor((date.getDate() - 1) / 7) === n - 1;
  }
  function festivalOf(date) {
    const mmdd = `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const out = [];
    const l = lunarOf(date);
    if (!l.leap) {
      const lf = LUNAR_FEST[`${l.monthBase}-${l.day}`];
      if (lf) out.push(lf);
    }
    // 除夕：明天是正月初一
    const tm = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
    const ln = lunarOf(tm);
    if (ln.monthBase === '正月' && ln.day === 1 && !ln.leap) out.push('除夕');
    if (SOLAR_FEST[mmdd]) out.push(SOLAR_FEST[mmdd]);
    if (nthWeekday(date, 4, 0, 2)) out.push('母亲节');
    if (nthWeekday(date, 5, 0, 3)) out.push('父亲节');
    const t = termOf(date);
    if (t === '清明') out.unshift('清明');
    return out;
  }

  // 日历格子里那一行小字：节日 > 节气 > 农历（初一显示月份）
  function cellLabel(date) {
    const f = festivalOf(date);
    if (f.length) return { text: f[0], kind: MAJOR.has(f[0]) ? 'major' : 'fest' };
    const t = termOf(date);
    if (t) return { text: t, kind: 'term' };
    const l = lunarOf(date);
    return { text: l.day === 1 ? l.month : l.dayName, kind: l.day === 1 ? 'month' : 'lunar' };
  }

  const api = { lunarOf, termOf, festivalOf, cellLabel, termsOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.Lunar = api;
})();
