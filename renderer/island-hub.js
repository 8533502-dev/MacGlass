// ───────────── 灵动岛中枢（展开页）：日程 · 待办 · 专注 / 喝水 · 天气 · 系统 · 文件 ─────────────
// 在 island.js 之后、menubar.js 之前加载；islandSetup() 里调 Hub.init()。
// 用到 menubar.js / island.js 的全局：icon、escapeHtml、ICON_PATHS、state、expanded、lastNowPlaying、islHasMusic、
// setExpanded、showIslandAlert、islRender、updateIslandLive、ISL、POMO_FULL、pomoSeconds、pomoRunning、IS_SECONDARY。
// 数据：日程 / 喝水 / 专注 / 天气城市 / 已提醒记录在主进程 hub.json（window.macShell.hub）；待办和桌面「提醒事项」小组件共用 state.todos。
(function () {
  const H = {
    ready: false,
    data: {},
    tab: 'cal',
    pages: {},
    cal: { y: 0, m: 0, sel: '', form: null, delAsk: null, subs: false },
    todo: { list: 'today', open: '', parsed: null },
    focus: { mode: 'focus', total: 25 * 60, remain: 25 * 60, running: false, endAt: 0, timer: 0, round: 0 },
    wx: { res: null, loading: false, results: [], err: '' },
    sys: { timer: 0, btTimer: 0, perf: null, bt: null, cpu: [], gpu: [], down: [], up: [] },
    clips: [],
    clipQ: '',
    icons: new Map(),
  };
  const p2 = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const parseYmd = (s) => { const [y, m, d] = String(s || '').split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const today = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
  const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
  const esc = (s) => escapeHtml(s);
  function el(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  function save(key) { try { window.macShell.hub('save', key, H.data[key]); } catch { } }
  // 表单草稿：边打边记。收起灵动岛去网页里复制授权码再回来，填过的都还在；
  // 邮箱、用户名、地址这些存在本机（重开也在），密码 / 授权码 / Key 只放在内存里，不落盘
  const DRAFT_SECRET = new Set(['pass', 'key']);
  function loadDraft(name, base) { try { return { ...base, ...JSON.parse(localStorage.getItem(`mg-draft-${name}`) || '{}') }; } catch { return { ...base }; } }
  function saveDraft(name, f) {
    const o = {};
    for (const [k, v] of Object.entries(f)) if (!DRAFT_SECRET.has(k)) o[k] = v;
    try { localStorage.setItem(`mg-draft-${name}`, JSON.stringify(o)); } catch { }
  }
  function clearDraft(name) { try { localStorage.removeItem(`mg-draft-${name}`); } catch { } }
  function bindDraft(form, name, f) {
    form.querySelectorAll('input[data-k]').forEach((i) => i.addEventListener('input', () => { f[i.dataset.k] = i.value; saveDraft(name, f); }));
  }
  function visible(tab) { return H.ready && expanded && typeof ISL !== 'undefined' && ISL.view === 'home' && H.tab === tab; }
  let toastTimer = 0;
  function toast(msg) {
    const t = document.getElementById('hub-toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('on'), 1800);
  }
  // 提醒时轻轻响一下（两个音，像 macOS 的提示音）
  let actx = null;
  function isQuietMode() {
    const dnd = Boolean(typeof state !== 'undefined' && state && state.settings && state.settings.doNotDisturb);
    const si = typeof lastSysInfo !== 'undefined' ? lastSysInfo : null;
    const fs = Boolean(si && (si.isFullscreen || si.barCoverFs));
    return dnd || fs;
  }
  function chime() {
    if (isQuietMode()) return;
    try {
      actx = actx || new AudioContext();
      const t0 = actx.currentTime + 0.01;
      [[880, 0], [1318.5, 0.12]].forEach(([f, dt]) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0, t0 + dt);
        g.gain.linearRampToValueAtTime(0.12, t0 + dt + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.5);
        o.connect(g).connect(actx.destination);
        o.start(t0 + dt); o.stop(t0 + dt + 0.55);
      });
    } catch { }
  }

  const HUB_ICONS = {
    cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    cloud: '<path d="M7 18.5h10.2a4.3 4.3 0 0 0 .5-8.57A6 6 0 0 0 6.2 11.4 3.6 3.6 0 0 0 7 18.5z"/>',
    gauge: '<path d="M4.5 17a8.5 8.5 0 1 1 15 0"/><path d="m12 13.5 4-4.5"/><circle cx="12" cy="13.8" r="1.3" fill="currentColor" stroke="none"/>',
    drop: '<path d="M12 3.5s6 6.4 6 10.6a6 6 0 0 1-12 0C6 9.9 12 3.5 12 3.5z"/>',
    repeat: '<path d="M17 3.5 20 6.5 17 9.5"/><path d="M4 11.5v-1a4 4 0 0 1 4-4h12"/><path d="M7 20.5 4 17.5 7 14.5"/><path d="M20 12.5v1a4 4 0 0 1-4 4H4"/>',
    trash: '<path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.9 12.2a1.6 1.6 0 0 0 1.6 1.5h6a1.6 1.6 0 0 0 1.6-1.5L17.5 7"/>',
    chevronLeft: '<path d="m14.5 6-6 6 6 6"/>',
    location: '<path d="M20 4 4 11l7 2 2 7z"/>',
    import: '<path d="M12 3.5v11M7.5 10.5l4.5 4.5 4.5-4.5"/><path d="M4.5 16.5v2a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-2"/>',
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3.5" y="14" width="4" height="6.5" rx="1.6"/><rect x="16.5" y="14" width="4" height="6.5" rx="1.6"/>',
    mouse: '<rect x="6.5" y="3.5" width="11" height="17" rx="5.5"/><path d="M12 7v3"/>',
    keyboard: '<rect x="2.5" y="6.5" width="19" height="11" rx="2.4"/><path d="M6 10h.01M9 10h.01M12 10h.01M15 10h.01M18 10h.01M7.5 14h9"/>',
    edit: '<path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    flag: '<path d="M5.5 21V4.5M5.5 4.5h11l-2.5 4 2.5 4h-11"/>',
    inbox: '<path d="M3.5 13.5 6 5.5h12l2.5 8v5a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M3.5 13.5h5l1.5 2.5h4l1.5-2.5h5"/>',
    week: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 14h2M12 14h2M16 14h.01M8 17h2"/>',
    star: '<path d="m12 4 2.4 5 5.4.6-4 3.7 1.1 5.3L12 16l-4.9 2.6 1.1-5.3-4-3.7 5.4-.6z"/>',
    skip: '<path d="M6 5.5v13l9-6.5z"/><path d="M18 5.5v13"/>',
    reset: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/>',
    sunrise: '<path d="M4 18h16M7 18a5 5 0 0 1 10 0M12 4v4M9.5 6.5 12 4l2.5 2.5M5 11l1.4 1.4M19 11l-1.4 1.4"/>',
    sunset: '<path d="M4 18h16M7 18a5 5 0 0 1 10 0M12 4v4M9.5 5.5 12 8l2.5-2.5M5 11l1.4 1.4M19 11l-1.4 1.4"/>',
    wind: '<path d="M3.5 9h11a2.8 2.8 0 1 0-2.8-2.8M3.5 13.5h15a2.8 2.8 0 1 1-2.8 2.8M3.5 18h7"/>',
    humidity: '<path d="M12 3.5s6 6.4 6 10.6a6 6 0 0 1-12 0C6 9.9 12 3.5 12 3.5z"/><path d="M9.5 14.5a2.5 2.5 0 0 0 2.5 2.5"/>',
    thermo: '<path d="M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z"/>',
    uv: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
    copy2: '<rect x="8" y="8" width="12" height="12" rx="2.4"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    reveal: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
    sparkle: '<path d="M12 3.5c.6 4.3 2.2 5.9 6.5 6.5-4.3.6-5.9 2.2-6.5 6.5-.6-4.3-2.2-5.9-6.5-6.5 4.3-.6 5.9-2.2 6.5-6.5z"/><path d="M18.5 15.5c.25 1.6.9 2.25 2.5 2.5-1.6.25-2.25.9-2.5 2.5-.25-1.6-.9-2.25-2.5-2.5 1.6-.25 2.25-.9 2.5-2.5z"/>',
    calsync: '<path d="M7.5 18.5a4.5 4.5 0 0 1-.6-8.96 6 6 0 0 1 11.5 1.46 3.75 3.75 0 0 1-.4 7.5"/><path d="m9.5 15.5 2.5-2.5 2.5 2.5M12 13v7"/>',
    envelope: '<rect x="3" y="5.5" width="18" height="13" rx="2.6"/><path d="m3.8 7 8.2 6.2L20.2 7"/>',
    back: '<path d="M15 5.5 8.5 12l6.5 6.5"/>',
    chevD: '<path d="m6 9.5 6 6 6-6"/>',
    capslock: '<path d="M12 4 4.5 12H9v4h6v-4h4.5z"/><path d="M9 19.5h6"/>',
    wifiSlash: '<path d="M2.5 9.2a14 14 0 0 1 19 0M5.8 12.6a9.2 9.2 0 0 1 12.4 0M9.1 16a4.4 4.4 0 0 1 5.8 0"/><path d="M4 4l16 16"/>',
    chat: '<path d="M12 4.5c4.7 0 8.5 3.1 8.5 7s-3.8 7-8.5 7c-1 0-2-.1-2.9-.4L5 20l1-3.6c-1.6-1.3-2.5-3-2.5-4.9 0-3.9 3.8-7 8.5-7z"/>',
  };

  // ═════════════ 骨架 ═════════════
  const TABS = [
    { id: 'cal', name: '日程', ic: 'cal' },
    { id: 'todo', name: '待办', ic: 'checklist' },
    { id: 'mail', name: '邮件', ic: 'envelope' },
    { id: 'msg', name: '消息', ic: 'chat' },
    { id: 'focus', name: '专注', ic: 'timer' },
    { id: 'weather', name: '天气', ic: 'cloud' },
    { id: 'sys', name: '系统', ic: 'gauge' },
    { id: 'ai', name: 'AI', ic: 'sparkle' },
    { id: 'files', name: '文件', ic: 'folder' },
  ];
  function buildShell() {
    const tabs = document.getElementById('hub-tabs');
    tabs.innerHTML = '';
    TABS.forEach((t) => {
      const b = el('div', 'hub-tab', `${icon(t.ic, 13, 2)}<span>${t.name}</span>`);
      b.dataset.tab = t.id;
      b.addEventListener('click', (e) => { e.stopPropagation(); select(t.id); });
      tabs.appendChild(b);
    });
    const pages = document.getElementById('hub-pages');
    pages.innerHTML = '';
    for (const t of TABS) {
      const p = el('div', 'hub-page');
      p.id = `hub-${t.id}`;
      pages.appendChild(p);
      H.pages[t.id] = p;
    }
    pages.appendChild(Object.assign(el('div', 'hub-toast'), { id: 'hub-toast' }));
    const np = document.getElementById('hub-np');
    np.addEventListener('click', (e) => { e.stopPropagation(); if (islHasMusic()) setExpanded(true, 'music'); });
  }
  function select(tab) {
    if (tab === 'home' || !tab) tab = H.tab;
    if (tab === 'tools') tab = 'files';
    if (!H.pages[tab]) return;
    const prev = H.tab;
    H.tab = tab;
    document.querySelectorAll('#hub-tabs .hub-tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    for (const [id, p] of Object.entries(H.pages)) p.classList.toggle('on', id === tab);
    if (prev !== tab || !H.pages[tab].dataset.built) render(tab);
    else render(tab);
    syncPolling();
    fitHeight();
    try { const pr = H.data.prefs || {}; if (pr.lastTab !== tab) { H.data.prefs = { ...pr, lastTab: tab }; save('prefs'); } } catch { }
  }
  // 灵动岛跟着内容长高、变矮（和 iPhone 一样）：内容少的页（消息、系统、AI）不再留一大块空；
  // 内容多的页（日程、邮件、文件这类）最高 470，里面自己滚动
  const FIT_TABS = new Set(['msg', 'sys', 'ai', 'todo', 'mail', 'files']);
  const HUB_MAX = 470, HUB_MIN = 150;
  let fitTimer = null, fitObs = null, lastHubH = HUB_MAX;
  function fitHeight() {
    const home = document.getElementById('isl-home');
    const pg = H.pages[H.tab];
    if (!home || !pg) return;
    let h = HUB_MAX;
    if (FIT_TABS.has(H.tab)) {
      // 量页面的自然高度：临时让它按内容排（不撑满），量完放回
      const old = pg.style.cssText;
      pg.style.cssText = `${old};position:absolute;top:0;left:0;right:0;bottom:auto;height:auto`;
      const natural = pg.scrollHeight;
      pg.style.cssText = old;
      const top = home.querySelector('.hub-top');
      const chrome = 8 + 14 + 10 + (top ? top.offsetHeight : 30); // 上下内边距 + 间距 + 顶栏
      h = Math.max(HUB_MIN, Math.min(HUB_MAX, Math.ceil(chrome + natural)));
    }
    if (h !== lastHubH) {
      lastHubH = h;
      home.style.setProperty('--hub-h', `${h}px`);
      if (typeof ISL !== 'undefined' && ISL.mode === 'expanded' && ISL.view === 'home' && typeof islRender === 'function') islRender();
    }
    // 这一页内容变了（来了新消息、数据加载完）：重新量
    if (fitObs) fitObs.disconnect();
    if (FIT_TABS.has(H.tab) && typeof MutationObserver === 'function') {
      fitObs = new MutationObserver(() => { clearTimeout(fitTimer); fitTimer = setTimeout(fitHeight, 120); });
      fitObs.observe(pg, { childList: true, subtree: true, characterData: true });
    }
  }
  function render(tab) {
    const p = H.pages[tab];
    if (!p) return;
    p.dataset.built = '1';
    if (tab === 'ai' && AI.list) aiLoad(false);
    if (tab === 'cal') renderCal();
    else if (tab === 'todo') renderTodo();
    else if (tab === 'focus') renderFocus();
    else if (tab === 'weather') renderWeather();
    else if (tab === 'sys') renderSys();
    else if (tab === 'files') renderFiles();
    else if (tab === 'mail') renderMail();
    else if (tab === 'ai') renderAi();
    else if (tab === 'msg') renderMsgBoard();
  }
  function renderBadges() {
    const set = (tab, n) => {
      const t = document.querySelector(`#hub-tabs .hub-tab[data-tab="${tab}"]`);
      if (!t) return;
      let b = t.querySelector('.hub-badge');
      if (n > 0) {
        if (!b) { b = el('span', 'hub-badge'); t.appendChild(b); }
        b.textContent = n > 99 ? '99+' : String(n);
      } else if (b) b.remove();
    };
    const nowHm = `${p2(new Date().getHours())}:${p2(new Date().getMinutes())}`;
    const evLeft = todayAgenda().filter((x) => !x.done && (x.ev.allDay || (x.ev.end || x.ev.start || '99') > nowHm)).length;
    set('todo', todoOpenToday().length + evLeft);
    set('mail', (MAIL.data.mails || []).filter((m) => !m.read).length);
    set('msg', [...MB.byApp.values()].reduce((a, g) => a + (g.unseen || 0), 0));
  }
  function renderNp() {
    const np = document.getElementById('hub-np');
    if (!np) return;
    const on = typeof islHasMusic === 'function' && islHasMusic();
    np.classList.toggle('on', on);
    if (!on) return;
    const m = lastNowPlaying || {};
    const art = m.thumbnailPath ? `background-image:url("${window.macShell.fileUrl(m.thumbnailPath)}")` : '';
    const key = `${m.title}|${m.thumbnailPath}|${m.isPlaying}`;
    if (np.dataset.k === key) return;
    np.dataset.k = key;
    np.innerHTML = `<span class="art" style='${art}'></span><span class="tt">${esc(m.title || '正在播放')}</span>${m.isPlaying ? '<span class="isl-wave"><i></i><i></i><i></i><i></i><i></i></span>' : ''}`;
  }

  // ═════════════ 日程 ═════════════
  const EV_COLORS = ['#0a84ff', '#30d158', '#ff9f0a', '#ff453a', '#bf5af2', '#ff375f', '#64d2ff', '#ffd60a'];
  const REMIND_OPTS = [[-1, '不提醒'], [0, '日程开始时'], [5, '提前 5 分钟'], [10, '提前 10 分钟'], [15, '提前 15 分钟'], [30, '提前 30 分钟'], [60, '提前 1 小时'], [1440, '提前 1 天']];
  const REPEAT_OPTS = [['none', '不重复'], ['daily', '每天'], ['weekdays', '工作日'], ['weekly', '每周'], ['monthly', '每月'], ['yearly', '每年']];
  const REPEAT_NAME = Object.fromEntries(REPEAT_OPTS);
  function events() { return Array.isArray(H.data.events) ? H.data.events : (H.data.events = []); }
  function occurs(ev, d) {
    const ds = ymd(d);
    if (ds < ev.date) return false;
    if (Array.isArray(ev.skip) && ev.skip.includes(ds)) return false;
    const b = parseYmd(ev.date);
    switch (ev.repeat) {
      case 'daily': return true;
      case 'weekdays': return d.getDay() > 0 && d.getDay() < 6;
      case 'weekly': return b.getDay() === d.getDay();
      case 'monthly': return b.getDate() === d.getDate();
      case 'yearly': return b.getMonth() === d.getMonth() && b.getDate() === d.getDate();
      default: return ds === ev.date;
    }
  }
  // 订阅来的日历（CalDAV / .ics 链接）：主进程已经把重复日程展开成具体日期，只读
  const CALSUB = { sources: [], events: [], presets: [], adding: false, busy: false, err: '', form: loadDraft('calsub', { kind: 'icloud' }) };
  function calOnSync(st) {
    if (!st) return;
    CALSUB.sources = st.sources || [];
    CALSUB.events = st.events || [];
    renderBadges();
    if (visible('todo') && !(document.activeElement && document.activeElement.id === 'td-quick')) renderTodo();
    if (visible('cal') && !H.cal.form && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('.mail-form, .ev-form'))) renderCal();
  }
  function eventsOn(d) {
    return events().concat(CALSUB.events).filter((e) => occurs(e, d)).sort((a, b) => (a.allDay === b.allDay ? String(a.start || '').localeCompare(String(b.start || '')) : a.allDay ? -1 : 1));
  }
  function todosOn(d) {
    const ds = ymd(d);
    return ((state && state.todos) || []).filter((t) => !t.done && t.due === ds);
  }
  function renderCal() {
    const p = H.pages.cal;
    const c = H.cal;
    const now = new Date();
    if (!c.y) { c.y = now.getFullYear(); c.m = now.getMonth(); c.sel = ymd(now); }
    p.innerHTML = '';
    p.className = 'hub-page on cal-wrap';
    // 左：月历
    const left = el('div', 'hub-card cal-left');
    const first = new Date(c.y, c.m, 1);
    const lun = Lunar.lunarOf(new Date(c.y, c.m, 15));
    left.innerHTML = `<div class="cal-head"><div class="cal-title">${c.y}年<b>${c.m + 1}月</b></div><div class="cal-sub">${esc(lun.yearName)}年 ${esc(lun.month)}</div>
      <div class="cal-nav"><button class="hb icon ghost" data-a="prev">${icon('chevronLeft', 13, 2.2)}</button><button class="hb ghost" data-a="today" style="height:22px;padding:0 8px">今天</button><button class="hb icon ghost" data-a="next">${icon('chevronRight', 13, 2.2)}</button></div></div>
      <div class="cal-week">${['一', '二', '三', '四', '五', '六', '日'].map((w) => `<span>${w}</span>`).join('')}</div>`;
    const grid = el('div', 'cal-grid');
    const off = (first.getDay() + 6) % 7;
    const tds = ymd(now);
    for (let i = 0; i < 42; i++) {
      const d = new Date(c.y, c.m, 1 - off + i);
      const ds = ymd(d);
      const lab = Lunar.cellLabel(d);
      const evs = eventsOn(d).length + todosOn(d).length;
      const cell = el('div', `cal-cell${d.getMonth() !== c.m ? ' other' : ''}${d.getDay() === 0 || d.getDay() === 6 ? ' wk' : ''}${ds === tds ? ' today' : ''}${ds === c.sel ? ' sel' : ''}`,
        `<span class="n">${d.getDate()}</span><span class="l ${lab.kind}">${esc(lab.text)}</span>${evs ? `<span class="dots">${'<i></i>'.repeat(Math.min(3, evs))}</span>` : ''}`);
      cell.addEventListener('click', () => {
        c.sel = ds;
        c.form = null;
        if (d.getMonth() !== c.m) { c.y = d.getFullYear(); c.m = d.getMonth(); }
        renderCal();
      });
      cell.addEventListener('dblclick', () => { c.sel = ds; openEvForm(null); });
      grid.appendChild(cell);
    }
    left.appendChild(grid);
    left.querySelector('[data-a="prev"]').onclick = () => { const d = new Date(c.y, c.m - 1, 1); c.y = d.getFullYear(); c.m = d.getMonth(); renderCal(); };
    left.querySelector('[data-a="next"]').onclick = () => { const d = new Date(c.y, c.m + 1, 1); c.y = d.getFullYear(); c.m = d.getMonth(); renderCal(); };
    left.querySelector('[data-a="today"]').onclick = () => { c.y = now.getFullYear(); c.m = now.getMonth(); c.sel = ymd(now); c.form = null; renderCal(); };
    // 滚轮翻月
    left.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) < 20) return;
      e.preventDefault();
      const d = new Date(c.y, c.m + (e.deltaY > 0 ? 1 : -1), 1);
      c.y = d.getFullYear(); c.m = d.getMonth();
      renderCal();
    }, { passive: false });
    p.appendChild(left);
    // 右：这一天
    const right = el('div', 'hub-card cal-right');
    p.appendChild(right);
    if (c.subs) renderSubs(right);
    else if (c.form) renderEvForm(right);
    else renderDay(right);
  }
  function fmtRemind(m) {
    const o = REMIND_OPTS.find((x) => x[0] === m);
    if (o) return o[1];
    if (!(m >= 0)) return '';
    if (m === 0) return '日程开始时';
    if (m % 1440 === 0) return `提前 ${m / 1440} 天`;
    if (m % 60 === 0) return `提前 ${m / 60} 小时`;
    return `提前 ${m} 分钟`;
  }
  function renderDay(box) {
    const c = H.cal;
    const d = parseYmd(c.sel);
    const l = Lunar.lunarOf(d);
    const fest = Lunar.festivalOf(d);
    const term = Lunar.termOf(d);
    const diff = Math.round((d - today()) / 86400000);
    const rel = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === -1 ? '昨天' : diff > 0 ? `${diff} 天后` : `${-diff} 天前`;
    box.innerHTML = `<div class="hub-h"><div><div class="cal-day-title">${d.getMonth() + 1}月${d.getDate()}日 星期${WEEK[d.getDay()]} <span class="sub" style="font-weight:500">· ${rel}</span></div>
      <div class="cal-day-sub">农历${esc(l.month)}${esc(l.dayName)}${[...fest, term && !fest.includes(term) ? term : ''].filter(Boolean).map((x) => ` · ${esc(x)}`).join('')}</div></div><span class="sp"></span>
      <button class="hb icon ghost" data-a="subs" title="订阅日历（iCloud / 飞书 / 钉钉 / CalDAV / .ics 链接）">${icon('calsync', 14, 2)}</button><button class="hb icon ghost" data-a="ics" title="导入日历文件（.ics）">${icon('import', 14, 2)}</button><button class="hb blue" data-a="new">${icon('plus', 12, 2.6)}日程</button></div>`;
    const list = el('div', 'hub-scroll');
    const evs = eventsOn(d);
    const tds = todosOn(d);
    if (!evs.length && !tds.length) list.innerHTML = `<div class="hub-empty">这一天没有安排<br><span style="font-size:11px">双击日期或点「+ 日程」新建</span></div>`;
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    const isToday = c.sel === ymd(new Date());
    evs.forEach((ev) => {
      const sm = ev.start ? Number(ev.start.slice(0, 2)) * 60 + Number(ev.start.slice(3)) : 0;
      const em = ev.end ? Number(ev.end.slice(0, 2)) * 60 + Number(ev.end.slice(3)) : sm + 60;
      const past = isToday && !ev.allDay && em <= nowMin;
      const now = isToday && !ev.allDay && sm <= nowMin && nowMin < em;
      const row = el('div', `ev-row${past ? ' past' : ''}${now ? ' now' : ''}`,
        `<div class="tm">${ev.allDay ? '<b>全天</b>' : `<b>${esc(ev.start)}</b>${esc(ev.end || '')}`}</div>
         <div class="bd"><div class="tt">${esc(ev.title)}</div><div class="mt">${ev.location ? `<span>${esc(ev.location)}</span>` : ''}${ev.repeat && ev.repeat !== 'none' ? `<span>${icon('repeat', 11, 2)} ${REPEAT_NAME[ev.repeat] || ''}</span>` : ''}${ev.remind >= 0 ? `<span>${icon('bell', 11, 2)} ${fmtRemind(ev.remind)}</span>` : ''}${ev.src === 'ics' ? '<span>已导入</span>' : ''}${ev.readonly ? `<span>${icon('calsync', 11, 2)} ${esc(ev.calName || '订阅')}</span>` : ''}</div></div>
         ${ev.readonly ? '' : `<button class="hb icon ghost x" title="删除">${icon('trash', 13, 1.9)}</button>`}`);
      row.style.setProperty('--ev', ev.color || EV_COLORS[0]);
      if (ev.readonly) {
        if (ev.notes) row.title = ev.notes;
      } else {
        row.addEventListener('click', (e) => { if (!e.target.closest('.x')) openEvForm(ev); });
        row.querySelector('.x').addEventListener('click', (e) => { e.stopPropagation(); askDeleteEvent(ev, row); });
      }
      list.appendChild(row);
    });
    if (tds.length) {
      list.appendChild(el('div', 'ev-sec', '当天截止的待办'));
      tds.forEach((t) => list.appendChild(todoRow(t, { compact: true })));
    }
    box.appendChild(list);
    box.querySelector('[data-a="new"]').onclick = () => openEvForm(null);
    box.querySelector('[data-a="ics"]').onclick = importIcs;
    box.querySelector('[data-a="subs"]').onclick = () => { H.cal.subs = true; H.cal.form = null; renderCal(); };
  }
  async function renderSubs(box) {
    if (!CALSUB.presets.length) { try { CALSUB.presets = (await window.macShell.hub('cal-presets')) || []; } catch { } }
    box.innerHTML = `<div class="hub-h"><button class="hb icon ghost" data-a="back" title="返回">${icon('back', 14, 2.2)}</button>订阅日历<span class="sub">只读，30 分钟同步一次</span><span class="sp"></span>
      ${CALSUB.sources.length ? `<button class="hb icon ghost" data-a="ref" title="立即同步">${icon('reset', 13, 2)}</button>` : ''}<button class="hb blue" data-a="add"${CALSUB.adding ? ' disabled' : ''}>${icon('plus', 12, 2.6)}添加</button></div>`;
    box.querySelector('[data-a="back"]').onclick = () => { H.cal.subs = false; CALSUB.adding = false; renderCal(); };
    box.querySelector('[data-a="add"]').onclick = () => { CALSUB.adding = true; CALSUB.err = ''; renderCal(); };
    const ref = box.querySelector('[data-a="ref"]');
    if (ref) ref.onclick = () => { window.macShell.hub('cal-refresh'); toast('正在同步…'); };
    const list = el('div', 'hub-scroll');
    if (CALSUB.adding || !CALSUB.sources.length) list.appendChild(subForm());
    CALSUB.sources.forEach((s) => {
      const st = s.busy ? '正在同步…' : s.error ? s.error : s.at ? `${relTime(s.at)}同步 · ${s.count} 个日程` : '等待同步';
      const row = el('div', `mail-acc${s.error ? ' err' : ''}`, `<div class="hrow"><span class="sub-dot" style="background:${esc(s.color)}"></span><div style="flex:1;min-width:0"><div class="nm">${esc(s.name)}</div><div class="st">${esc(st)}</div></div><button class="hb ghost danger" data-a="del" style="height:20px;font-size:11px">移除</button></div>`);
      if (s.cals && s.cals.length > 1) {
        const cl = el('div', 'sub-cals');
        s.cals.forEach((cal) => {
          const chip = el('span', `sub-cal${cal.hidden ? ' off' : ''}`, `<i style="background:${esc(cal.color || s.color)}"></i>${esc(cal.name)}`);
          chip.title = cal.hidden ? '点按显示' : '点按隐藏';
          chip.onclick = () => window.macShell.hub('cal-toggle', s.id, cal.href);
          cl.appendChild(chip);
        });
        row.appendChild(cl);
      }
      row.querySelector('[data-a="del"]').onclick = (e) => {
        const b = e.currentTarget;
        if (b.dataset.sure) { window.macShell.hub('cal-remove', s.id); return; }
        b.dataset.sure = '1'; b.textContent = '确认移除';
        setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = '移除'; } }, 3000);
      };
      list.appendChild(row);
    });
    box.appendChild(list);
  }
  function subForm() {
    const f = CALSUB.form;
    const pv = CALSUB.presets.find((x) => x.key === f.kind) || { help: '', url: '' };
    const isIcs = f.kind === 'ics';
    const form = el('div', 'mail-form');
    form.innerHTML = `<select class="hin" data-k="kind">${CALSUB.presets.map((x) => `<option value="${x.key}"${x.key === f.kind ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
      <div class="hlab" style="white-space:normal;line-height:1.5">${esc(pv.help || '')}</div>
      ${isIcs || !pv.url ? `<input class="hin" data-k="url" placeholder="${isIcs ? 'webcal://… 或 https://…' : 'https://服务器地址/'}" value="${esc(f.url || '')}" />` : ''}
      ${isIcs ? '' : `<div class="hrow"><input class="hin" data-k="user" placeholder="用户名" value="${esc(f.user || '')}" style="flex:1" /><input class="hin" data-k="pass" type="password" placeholder="密码" value="${esc(f.pass || '')}" style="flex:1" /></div>`}
      <input class="hin" data-k="name" placeholder="名字（可选）" value="${esc(f.name || '')}" />
      ${CALSUB.err ? `<div class="mail-err">${esc(CALSUB.err)}</div>` : ''}
      <div class="hrow">${CALSUB.sources.length ? '<button class="hb" data-a="cancel">取消</button>' : ''}<span style="flex:1"></span><button class="hb blue" data-a="ok"${CALSUB.busy ? ' disabled' : ''}>${CALSUB.busy ? '正在连接…' : '添加'}</button></div>`;
    const v = (k) => { const i = form.querySelector(`[data-k="${k}"]`); return i ? i.value.trim() : ''; };
    bindDraft(form, 'calsub', f);
    form.querySelector('[data-k="kind"]').onchange = (e) => { CALSUB.form = { ...f, kind: e.target.value }; saveDraft('calsub', CALSUB.form); CALSUB.err = ''; renderCal(); };
    const c = form.querySelector('[data-a="cancel"]');
    if (c) c.onclick = () => { CALSUB.adding = false; CALSUB.err = ''; renderCal(); };
    const ok = async () => {
      if (CALSUB.busy) return;
      const pi = form.querySelector('[data-k="pass"]');
      const cfg = { kind: f.kind, url: v('url'), user: v('user'), pass: pi ? pi.value : '', name: v('name') };
      CALSUB.form = { ...f, kind: f.kind, url: cfg.url, user: cfg.user, name: cfg.name, pass: cfg.pass };
      CALSUB.busy = true; CALSUB.err = '';
      renderCal();
      const r = await window.macShell.hub('cal-add', cfg).catch((e) => ({ ok: false, error: String(e) }));
      CALSUB.busy = false;
      if (r && r.ok) { CALSUB.adding = false; CALSUB.form = { kind: f.kind }; clearDraft('calsub'); toast('已添加，正在同步'); }
      else CALSUB.err = (r && r.error) || '添加失败';
      renderCal();
    };
    form.querySelector('[data-a="ok"]').onclick = ok;
    form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') ok(); });
    return form;
  }
  function askDeleteEvent(ev, row) {
    if (!ev.repeat || ev.repeat === 'none') { deleteEvent(ev, 'all'); return; }
    // 重复的日程：问删这一次还是整个系列
    const bar = el('div', 'hrow', '<span class="hlab">删除重复日程：</span><button class="hb" data-k="one">仅这一次</button><button class="hb danger" data-k="all">所有</button><button class="hb ghost" data-k="no">取消</button>');
    bar.style.margin = '-2px 0 6px 10px';
    row.after(bar);
    bar.addEventListener('click', (e) => {
      const k = e.target.closest('button') && e.target.closest('button').dataset.k;
      if (!k) return;
      if (k === 'no') bar.remove(); else deleteEvent(ev, k);
    });
  }
  function deleteEvent(ev, how) {
    if (how === 'one') {
      ev.skip = [...new Set([...(ev.skip || []), H.cal.sel])];
    } else {
      H.data.events = events().filter((x) => x.id !== ev.id);
    }
    save('events');
    renderCal();
    toast('已删除');
  }
  function openEvForm(ev) {
    const n = new Date();
    const h = Math.min(23, n.getHours() + 1);
    const endStr = h < 23 ? `${p2(h + 1)}:00` : '23:59';
    H.cal.form = ev ? { ...ev, _edit: true } : { id: '', title: '', date: H.cal.sel, allDay: false, start: `${p2(h)}:00`, end: endStr, remind: 10, repeat: 'none', color: EV_COLORS[0], location: '' };
    renderCal();
    setTimeout(() => { const i = document.querySelector('#hub-cal .ev-form [name="title"]'); if (i) i.focus(); }, 30);
  }
  function renderEvForm(box) {
    const f = H.cal.form;
    box.innerHTML = `<div class="hub-h">${f._edit ? '编辑日程' : '新建日程'}<span class="sp"></span></div>`;
    const form = el('div', 'ev-form');
    form.innerHTML = `
      <input class="hin" name="title" placeholder="标题" value="${esc(f.title)}" />
      <input class="hin" name="location" placeholder="地点（可选）" value="${esc(f.location || '')}" />
      <div class="hrow"><span class="hlab">日期</span><input class="hin" type="date" name="date" value="${esc(f.date)}" style="flex:1" /><span class="hlab">全天</span><div class="hsw${f.allDay ? ' on' : ''}" data-k="allDay"></div></div>
      <div class="hrow" data-times ${f.allDay ? 'style="display:none"' : ''}><span class="hlab">开始</span><input class="hin" type="time" name="start" value="${esc(f.start || '')}" style="flex:1" /><span class="hlab">结束</span><input class="hin" type="time" name="end" value="${esc(f.end || '')}" style="flex:1" /></div>
      <div class="hrow"><span class="hlab">提醒</span><select class="hin" name="remind" style="flex:1">${REMIND_OPTS.map(([v, n]) => `<option value="${v}"${Number(f.remind) === v ? ' selected' : ''}>${n}</option>`).join('')}</select>
        <span class="hlab">重复</span><select class="hin" name="repeat" style="flex:1">${REPEAT_OPTS.map(([v, n]) => `<option value="${v}"${f.repeat === v ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="hrow"><span class="hlab">颜色</span><div class="ev-colors">${EV_COLORS.map((c) => `<i data-c="${c}" style="background:${c}" class="${c === f.color ? 'on' : ''}"></i>`).join('')}</div></div>
      <div class="hrow" style="margin-top:2px">${f._edit ? '<button class="hb danger" data-a="del">删除</button>' : ''}<span style="flex:1"></span><button class="hb" data-a="cancel">取消</button><button class="hb blue" data-a="ok">${f._edit ? '保存' : '添加'}</button></div>`;
    box.appendChild(form);
    const v = (n) => form.querySelector(`[name="${n}"]`).value;
    form.querySelector('[data-k="allDay"]').onclick = (e) => {
      f.allDay = !f.allDay;
      e.currentTarget.classList.toggle('on', f.allDay);
      form.querySelector('[data-times]').style.display = f.allDay ? 'none' : '';
    };
    form.querySelectorAll('.ev-colors i').forEach((i) => { i.onclick = () => { f.color = i.dataset.c; form.querySelectorAll('.ev-colors i').forEach((x) => x.classList.toggle('on', x === i)); }; });
    form.querySelector('[data-a="cancel"]').onclick = () => { H.cal.form = null; renderCal(); };
    const del = form.querySelector('[data-a="del"]');
    if (del) del.onclick = () => { H.cal.form = null; deleteEvent(f, 'all'); };
    const ok = () => {
      const title = v('title').trim();
      if (!title) { form.querySelector('[name="title"]').focus(); return; }
      const ev = {
        id: f.id || `e-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
        title: title.slice(0, 120), location: v('location').trim().slice(0, 80), date: v('date') || H.cal.sel,
        allDay: f.allDay, start: f.allDay ? '' : v('start'), end: f.allDay ? '' : v('end'),
        remind: Number(v('remind')), repeat: v('repeat'), color: f.color, src: f.src || 'local', skip: f.skip || [],
      };
      if (!ev.allDay && ev.end && ev.start && ev.end <= ev.start) ev.end = '';
      const list = events().filter((x) => x.id !== ev.id);
      list.push(ev);
      H.data.events = list;
      save('events');
      H.cal.form = null;
      H.cal.sel = ev.date;
      const d = parseYmd(ev.date);
      H.cal.y = d.getFullYear(); H.cal.m = d.getMonth();
      renderCal();
      toast(f._edit ? '已保存' : '已添加日程');
    };
    form.querySelector('[data-a="ok"]').onclick = ok;
    form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') ok(); });
  }
  async function importIcs() {
    let r = null;
    try { r = await window.macShell.hub('ics'); } catch { }
    if (!r || !r.ok) return;
    const map = new Map(events().map((e) => [e.id, e]));
    let n = 0;
    for (const e of r.events || []) { if (!map.has(e.id)) n++; map.set(e.id, { ...e, color: (map.get(e.id) || {}).color || EV_COLORS[6] }); }
    H.data.events = [...map.values()];
    save('events');
    renderCal();
    toast(n ? `导入了 ${n} 个日程` : '没有新的日程');
  }

  // ═════════════ 待办（像滴答清单） ═════════════
  const PRI = { P0: { name: '高', c: '#ff453a' }, P2: { name: '中', c: '#ff9f0a' }, P3: { name: '低', c: '#0a84ff' }, P1: { name: '无', c: '' } };
  const TD_REMIND = [[-1, '不提醒'], [0, '准时'], [5, '提前 5 分钟'], [15, '提前 15 分钟'], [30, '提前 30 分钟'], [60, '提前 1 小时'], [1440, '提前 1 天']];
  const TD_REPEAT = [['none', '不重复'], ['daily', '每天'], ['weekdays', '工作日'], ['weekly', '每周'], ['monthly', '每月'], ['yearly', '每年']];
  function todos() { return (state && state.todos) || []; }
  function todoOpenToday() { const t = ymd(new Date()); return todos().filter((x) => !x.done && x.due && x.due <= t); }
  function fmtDue(ds) {
    if (!ds) return '';
    const d = parseYmd(ds);
    const diff = Math.round((d - today()) / 86400000);
    if (diff === 0) return '今天';
    if (diff === 1) return '明天';
    if (diff === 2) return '后天';
    if (diff === -1) return '昨天';
    if (diff > 2 && diff < 7) return `周${WEEK[d.getDay()]}`;
    return d.getFullYear() === new Date().getFullYear() ? `${d.getMonth() + 1}月${d.getDate()}日` : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  }
  function repeatLabel(r) {
    if (!r || !r.type || r.type === 'none') return '';
    if (r.type === 'weekly' && r.days && r.days.length) return `每周${r.days.slice().sort().map((d) => WEEK[d]).join('、')}`;
    return Object.fromEntries(TD_REPEAT)[r.type] || '';
  }
  function advance(d, r) {
    switch (r.type) {
      case 'daily': return addDays(d, 1);
      case 'weekdays': { let n = addDays(d, 1); while (n.getDay() === 0 || n.getDay() === 6) n = addDays(n, 1); return n; }
      case 'weekly': {
        if (r.days && r.days.length) { let n = addDays(d, 1); for (let i = 0; i < 7 && !r.days.includes(n.getDay()); i++) n = addDays(n, 1); return n; }
        return addDays(d, 7);
      }
      case 'monthly': { const n = new Date(d.getFullYear(), d.getMonth() + 1, 1); const last = new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate(); return new Date(n.getFullYear(), n.getMonth(), Math.min(d.getDate(), last)); }
      case 'yearly': return new Date(d.getFullYear() + 1, d.getMonth(), d.getDate());
      default: return null;
    }
  }
  // 完成一次重复任务：滚到下一次（到期日已经过了的，滚到今天以后）
  function nextDue(t) {
    let d = parseYmd(t.due || ymd(new Date()));
    const t0 = today();
    let n = advance(d, t.repeat);
    for (let i = 0; n && n <= t0 && i < 800; i++) n = advance(n, t.repeat);
    return n ? ymd(n) : '';
  }
  async function completeTodo(t, row) {
    if (row) row.classList.add('ticking');
    chime2();
    await new Promise((r) => setTimeout(r, row ? 420 : 0));
    if (t.repeat && t.repeat.type && t.repeat.type !== 'none') {
      const n = nextDue(t);
      await window.macShell.updateTodo(t.id, { due: n, rolled: (t.rolled || 0) + 1 });
      toast(`已完成 · 下次 ${fmtDue(n)}`);
    } else {
      await window.macShell.updateTodo(t.id, { done: true });
    }
  }
  function chime2() {
    try {
      actx = actx || new AudioContext();
      const o = actx.createOscillator(), g = actx.createGain(), t0 = actx.currentTime;
      o.type = 'triangle'; o.frequency.setValueAtTime(1046, t0); o.frequency.exponentialRampToValueAtTime(1568, t0 + 0.08);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.06, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
      o.connect(g).connect(actx.destination); o.start(t0); o.stop(t0 + 0.25);
    } catch { }
  }
  // 快速添加：「明天 9点 开会 !!」「每周一 10:30 周会」「12月20日 交报告」
  const CN_WD = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
  function parseQuick(text) {
    let s = ` ${text} `;
    const out = { due: '', time: '', repeat: { type: 'none', days: [] }, cat: 'P1', tags: [] };
    const t0 = today();
    const take = (re, fn) => { const m = re.exec(s); if (m) { fn(m); s = s.replace(m[0], ' '); return true; } return false; };
    take(/[!！]{3}/, () => { out.cat = 'P0'; out.tags.push('高优先级'); }) || take(/[!！]{2}/, () => { out.cat = 'P2'; out.tags.push('中优先级'); }) || take(/[!！]/, () => { out.cat = 'P3'; out.tags.push('低优先级'); });
    take(/每天/, () => { out.repeat = { type: 'daily', days: [] }; });
    take(/工作日/, () => { out.repeat = { type: 'weekdays', days: [] }; });
    take(/每周([一二三四五六日天、和,，]+)/, (m) => { out.repeat = { type: 'weekly', days: [...new Set([...m[1]].filter((c) => c in CN_WD).map((c) => CN_WD[c]))] }; });
    take(/每周/, () => { out.repeat = { type: 'weekly', days: [] }; });
    take(/每月/, () => { out.repeat = { type: 'monthly', days: [] }; });
    take(/每年/, () => { out.repeat = { type: 'yearly', days: [] }; });
    let d = null;
    take(/大后天/, () => { d = addDays(t0, 3); }) || take(/后天/, () => { d = addDays(t0, 2); }) || take(/明天|明日/, () => { d = addDays(t0, 1); }) || take(/今天|今日|今晚/, () => { d = t0; });
    if (!d) take(/(下下?)?(?:周|星期|礼拜)([一二三四五六日天])/, (m) => {
      const wd = CN_WD[m[2]];
      let diff = (wd - t0.getDay() + 7) % 7;
      if (m[1] === '下') diff = diff + (diff === 0 || wd === 0 || wd > t0.getDay() || t0.getDay() === 0 ? 7 : 7) - (diff > 0 && t0.getDay() !== 0 && wd > t0.getDay() ? 0 : 0);
      if (m[1] === '下下') diff += 14;
      if (!m[1] && diff === 0) diff = 0;
      d = addDays(t0, diff);
    });
    if (!d) take(/(\d{1,2})月(\d{1,2})[日号]?/, (m) => { d = new Date(t0.getFullYear(), +m[1] - 1, +m[2]); if (d < t0) d = new Date(t0.getFullYear() + 1, +m[1] - 1, +m[2]); });
    if (!d) take(/(\d{1,2})[日号](?!\d)/, (m) => { d = new Date(t0.getFullYear(), t0.getMonth(), +m[1]); if (d < t0) d = new Date(t0.getFullYear(), t0.getMonth() + 1, +m[1]); });
    let hh = -1, mm = 0;
    take(/(\d{1,2})[:：](\d{2})/, (m) => { hh = +m[1]; mm = +m[2]; }) ||
      take(/(凌晨|早上|上午|中午|下午|傍晚|晚上|今晚)?\s*(\d{1,2})\s*点\s*(半|(\d{1,2})\s*分?)?/, (m) => { hh = +m[2]; mm = m[3] === '半' ? 30 : m[4] ? +m[4] : 0; if (/下午|傍晚|晚上|今晚/.test(m[1] || '') && hh < 12) hh += 12; if (m[1] === '中午' && hh < 6) hh += 12; });
    if (/今晚/.test(text) && hh >= 0 && hh < 12) hh += 12;
    if (hh >= 0 && hh < 24 && mm < 60) out.time = `${p2(hh)}:${p2(mm)}`;
    if (!d && (out.time || out.repeat.type !== 'none')) d = t0;
    if (out.repeat.type === 'weekly' && out.repeat.days.length && d) { for (let i = 0; i < 7 && !out.repeat.days.includes(d.getDay()); i++) d = addDays(d, 1); }
    if (d) out.due = ymd(d);
    out.title = s.replace(/\s+/g, ' ').trim();
    if (out.due) out.tags.unshift(fmtDue(out.due) + (out.time ? ` ${out.time}` : ''));
    const rl = repeatLabel(out.repeat);
    if (rl) out.tags.push(rl);
    return out;
  }
  // 今天的日程（自己建的 + 订阅的飞书 / iCloud…）也算今天的待办：在「今天」里列出来，可以勾掉（只记在本机，不改日历）
  function evDone() { return H.data.evDone && typeof H.data.evDone === 'object' ? H.data.evDone : (H.data.evDone = {}); }
  function evKey(ev, ds) { return `${ev.id}@${ds}`; }
  function todayAgenda() {
    const ds = ymd(new Date());
    const done = evDone();
    return eventsOn(today()).map((ev) => ({ ev, ds, key: evKey(ev, ds), done: !!done[evKey(ev, ds)] }));
  }
  function setEvDone(key, on) {
    const d = evDone();
    if (on) d[key] = Date.now(); else delete d[key];
    const cut = Date.now() - 14 * 86400000;
    for (const k of Object.keys(d)) if (d[k] < cut) delete d[k];
    save('evDone');
  }
  function agendaRow(a) {
    const { ev } = a;
    const nowHm = `${p2(new Date().getHours())}:${p2(new Date().getMinutes())}`;
    const over = !ev.allDay && (ev.end ? ev.end <= nowHm : ev.start && ev.start < nowHm);
    const live = !ev.allDay && !over && ev.start && ev.start <= nowHm;
    const time = ev.allDay ? '全天' : `${ev.start || ''}${ev.end ? ` – ${ev.end}` : ''}`;
    const meta = [`<span class="${live ? 'today' : ''}">${icon('clock', 11, 2)}${time}${live ? ' · 进行中' : over && !a.done ? ' · 已结束' : ''}</span>`];
    if (ev.location) meta.push(`<span style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${icon('mappin', 11, 2)}${esc(ev.location)}</span>`);
    if (ev.calName) meta.push(`<span>${esc(ev.calName)}</span>`);
    const row = el('div', `td-row td-ev${a.done ? ' done' : ''}${over && !a.done ? ' over' : ''}`,
      `<div class="td-check" style="--pc:${ev.color || '#0a84ff'}">${icon('check', 10, 3)}</div>
       <span class="td-evbar" style="background:${ev.color || '#0a84ff'}"></span>
       <div class="td-body"><div class="td-title">${esc(ev.title || '（无标题）')}</div><div class="td-meta">${meta.join('')}</div></div>`);
    row.querySelector('.td-check').onclick = (e) => { e.stopPropagation(); setEvDone(a.key, !a.done); renderTodo(); renderBadges(); };
    row.onclick = () => { const d = today(); H.cal.sel = ymd(d); H.cal.y = d.getFullYear(); H.cal.m = d.getMonth(); select('cal'); };
    return row;
  }
  function todoLists() {
    const t = ymd(new Date());
    const w = ymd(addDays(today(), 7));
    const open = todos().filter((x) => !x.done);
    return {
      today: { name: '今天', ic: 'star', c: '#0a84ff', items: open.filter((x) => x.due && x.due <= t) },
      week: { name: '最近 7 天', ic: 'week', c: '#bf5af2', items: open.filter((x) => x.due && x.due <= w) },
      inbox: { name: '所有任务', ic: 'inbox', c: '#30d158', items: open },
      done: { name: '已完成', ic: 'check', c: '#8e8e93', items: todos().filter((x) => x.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0)) },
    };
  }
  function renderTodo() {
    const p = H.pages.todo;
    const L = todoLists();
    const cur = L[H.todo.list] ? H.todo.list : 'today';
    const agenda = todayAgenda();
    const keepFocus = document.activeElement && document.activeElement.id === 'td-quick';
    const keepVal = keepFocus ? document.activeElement.value : '';
    p.innerHTML = '';
    p.className = 'hub-page on todo-wrap';
    const side = el('div', 'hub-card todo-side');
    for (const [k, l] of Object.entries(L)) {
      const cnt = l.items.length + (k === 'today' ? agenda.filter((a) => !a.done).length : 0);
      const n = el('div', `todo-nav${k === cur ? ' on' : ''}`, `<span class="ic" style="background:${l.c}">${icon(l.ic, 12, 2.2)}</span><span>${l.name}</span><span class="ct">${k === 'done' ? '' : cnt || ''}</span>`);
      n.onclick = () => { H.todo.list = k; H.todo.open = ''; renderTodo(); };
      side.appendChild(n);
    }
    const tip = el('div', 'hlab', '快速添加可以直接写<br>「明天 9点」「每周一」「!!」');
    tip.style.cssText = 'margin-top:auto;padding:8px;line-height:1.6;font-size:10.5px;color:var(--t3);white-space:normal';
    side.appendChild(tip);
    p.appendChild(side);
    const main = el('div', 'hub-card todo-main');
    const l = L[cur];
    const evLeft = cur === 'today' ? agenda.filter((a) => !a.done).length : 0;
    main.innerHTML = `<div class="hub-h">${l.name}<span class="sub">${cur === 'done' ? `${l.items.length} 项` : `${l.items.length + evLeft} 项待完成`}</span><span class="sp"></span>${cur === 'done' && l.items.length ? '<button class="hb ghost" data-a="clear">清空</button>' : ''}</div>`;
    if (cur !== 'done') {
      const add = el('div', 'todo-add', `<input id="td-quick" class="hin" placeholder="添加任务，回车保存，例如「明天下午3点 交周报 !!」" maxlength="120" /><button class="hb blue icon" title="添加">${icon('plus', 13, 2.6)}</button>`);
      const chips = el('div', 'todo-chips');
      main.appendChild(add);
      main.appendChild(chips);
      const inp = add.querySelector('input');
      inp.value = keepVal;
      const upd = () => {
        const v = inp.value.trim();
        const r = v ? parseQuick(v) : null;
        chips.innerHTML = r ? r.tags.map((t) => `<span class="todo-chip">${esc(t)}</span>`).join('') : '';
      };
      inp.addEventListener('input', upd);
      const submit = async () => {
        const v = inp.value.trim();
        if (!v) return;
        const r = parseQuick(v);
        let due = r.due;
        if (!due && cur === 'today') due = ymd(new Date());
        if (!due && cur === 'week') due = ymd(new Date());
        inp.value = '';
        chips.innerHTML = '';
        await window.macShell.addTodo(r.title || v, r.cat, { due, time: r.time, repeat: r.repeat, remind: r.time ? 0 : -1 });
        // 加到了当前列表看不到的日子（比如在「今天」里加明天的事）：提示一下加到哪了
        const tds = ymd(new Date()), wk = ymd(addDays(today(), 7));
        const shown = cur === 'inbox' || (due && (cur === 'today' ? due <= tds : due <= wk));
        if (!shown) toast(`已添加到 ${due ? fmtDue(due) : '所有任务'}${r.time ? ` ${r.time}` : ''}`);
        setTimeout(() => { const i = document.getElementById('td-quick'); if (i) i.focus(); }, 30);
      };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) submit(); });
      add.querySelector('button').onclick = submit;
      if (keepFocus) setTimeout(() => { inp.focus(); upd(); }, 0);
    }
    const list = el('div', 'hub-scroll');
    if (cur === 'today' && agenda.length) {
      const left = agenda.filter((a) => !a.done).length;
      list.appendChild(el('div', 'td-group', `今日日程<span style="font-weight:500">${left ? `还有 ${left} 项` : '都完成了'}</span>`));
      // 没勾的排前面，同一组里按时间
      agenda.slice().sort((a, b) => (a.done - b.done)).forEach((a) => list.appendChild(agendaRow(a)));
    }
    if (!l.items.length && !(cur === 'today' && agenda.length)) list.innerHTML = `<div class="hub-empty">${cur === 'done' ? '还没有完成的任务' : cur === 'today' ? '今天没有任务，好好休息' : '没有任务'}</div>`;
    else if (cur === 'done') l.items.slice(0, 80).forEach((t) => list.appendChild(todoRow(t)));
    else {
      const t = ymd(new Date()), tm = ymd(addDays(today(), 1));
      const groups = [['已过期', (x) => x.due && x.due < t, 'late'], ['今天', (x) => x.due === t], ['明天', (x) => x.due === tm], ['以后', (x) => x.due && x.due > tm], ['没有日期', (x) => !x.due]];
      const sortFn = (a, b) => String(a.due || '9').localeCompare(String(b.due || '9')) || String(a.time || '99').localeCompare(String(b.time || '99')) || priRank(a) - priRank(b);
      for (const [name, fn, cls] of groups) {
        const items = l.items.filter(fn).sort(sortFn);
        if (!items.length) continue;
        list.appendChild(el('div', `td-group${cls ? ` ${cls}` : ''}`, `${name}<span style="font-weight:500">${items.length}</span>`));
        items.forEach((x) => list.appendChild(todoRow(x)));
      }
    }
    main.appendChild(list);
    const clr = main.querySelector('[data-a="clear"]');
    if (clr) clr.onclick = async () => { for (const x of l.items) await window.macShell.deleteTodo(x.id); toast('已清空'); };
    p.appendChild(main);
  }
  function priRank(t) { return { P0: 0, P2: 1, P3: 2, P1: 3 }[t.category] ?? 3; }
  function todoRow(t, opt = {}) {
    const wrap = el('div');
    const pri = PRI[t.category] || PRI.P1;
    const tds = ymd(new Date());
    const late = t.due && (t.due < tds || (t.due === tds && t.time && t.time < `${p2(new Date().getHours())}:${p2(new Date().getMinutes())}`));
    const meta = [];
    if (t.due && !opt.compact) meta.push(`<span class="${late && !t.done ? 'late' : t.due === tds ? 'today' : ''}">${icon('cal', 11, 2)}${fmtDue(t.due)}${t.time ? ` ${t.time}` : ''}</span>`);
    else if (t.time && opt.compact) meta.push(`<span>${t.time}</span>`);
    const rl = repeatLabel(t.repeat);
    if (rl) meta.push(`<span>${icon('repeat', 11, 2)}${rl}</span>`);
    if (t.remind >= 0 && t.time) meta.push(`<span>${icon('bell', 11, 2)}</span>`);
    if (t.notes) meta.push(`<span style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.notes)}</span>`);
    const row = el('div', `td-row${t.done ? ' done' : ''}${H.todo.open === t.id ? ' open' : ''}`,
      `<div class="td-check" style="${pri.c ? `--pc:${pri.c}` : ''}">${icon('check', 10, 3)}</div>
       <div class="td-body"><div class="td-title">${esc(t.text)}</div>${meta.length ? `<div class="td-meta">${meta.join('')}</div>` : ''}</div>
       <div class="td-acts"><button class="hb icon ghost" data-a="edit" title="详情">${icon('edit', 12, 2)}</button><button class="hb icon ghost" data-a="del" title="删除">${icon('trash', 12, 2)}</button></div>`);
    row.querySelector('.td-check').onclick = (e) => {
      e.stopPropagation();
      if (t.done) window.macShell.updateTodo(t.id, { done: false });
      else completeTodo(t, row);
    };
    row.querySelector('[data-a="del"]').onclick = (e) => { e.stopPropagation(); window.macShell.deleteTodo(t.id); };
    const toggle = (e) => { e.stopPropagation(); H.todo.open = H.todo.open === t.id ? '' : t.id; if (H.tab === 'todo') renderTodo(); else renderCal(); };
    row.querySelector('[data-a="edit"]').onclick = toggle;
    row.addEventListener('dblclick', toggle);
    wrap.appendChild(row);
    if (H.todo.open === t.id && !t.done) wrap.appendChild(todoEditor(t));
    return wrap;
  }
  function todoEditor(t) {
    const r = t.repeat || { type: 'none', days: [] };
    const ed = el('div', 'td-edit');
    ed.innerHTML = `
      <input class="hin" data-k="text" value="${esc(t.text)}" />
      <div class="hrow"><input class="hin" type="date" data-k="due" value="${esc(t.due || '')}" style="width:132px" /><input class="hin" type="time" data-k="time" value="${esc(t.time || '')}" style="width:96px" />
        <select class="hin" data-k="remind" style="width:116px">${TD_REMIND.map(([v, n]) => `<option value="${v}"${Number(t.remind ?? -1) === v ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="hrow"><select class="hin" data-k="repeat" style="width:96px">${TD_REPEAT.map(([v, n]) => `<option value="${v}"${r.type === v ? ' selected' : ''}>${n}</option>`).join('')}</select>
        <div class="td-days" ${r.type === 'weekly' ? '' : 'style="display:none"'}>${[1, 2, 3, 4, 5, 6, 0].map((d) => `<span data-d="${d}" class="${(r.days || []).includes(d) ? 'on' : ''}">${WEEK[d]}</span>`).join('')}</div>
        <div class="hseg" data-k="pri">${['P1', 'P3', 'P2', 'P0'].map((c) => `<span data-c="${c}" class="${(t.category || 'P1') === c ? 'on' : ''}" style="${PRI[c].c ? `color:${PRI[c].c}` : ''}">${icon('flag', 11, 2)}${PRI[c].name}</span>`).join('')}</div></div>
      <input class="hin" data-k="notes" placeholder="备注" value="${esc(t.notes || '')}" />`;
    const patch = (p) => window.macShell.updateTodo(t.id, p);
    const q = (k) => ed.querySelector(`[data-k="${k}"]`);
    q('text').addEventListener('change', () => patch({ text: q('text').value }));
    q('notes').addEventListener('change', () => patch({ notes: q('notes').value }));
    q('due').addEventListener('change', () => patch({ due: q('due').value }));
    q('time').addEventListener('change', () => patch({ time: q('time').value, ...(q('time').value && (t.remind ?? -1) < 0 ? { remind: 0 } : {}), ...(q('time').value && !t.due ? { due: ymd(new Date()) } : {}) }));
    q('remind').addEventListener('change', () => patch({ remind: Number(q('remind').value) }));
    q('repeat').addEventListener('change', () => {
      const type = q('repeat').value;
      const days = type === 'weekly' ? [parseYmd(t.due || ymd(new Date())).getDay()] : [];
      patch({ repeat: { type, days }, ...(!t.due && type !== 'none' ? { due: ymd(new Date()) } : {}) });
    });
    ed.querySelectorAll('.td-days span').forEach((s) => {
      s.onclick = () => {
        const d = Number(s.dataset.d);
        const days = new Set(r.days || []);
        if (days.has(d)) days.delete(d); else days.add(d);
        patch({ repeat: { type: 'weekly', days: [...days] } });
      };
    });
    ed.querySelectorAll('[data-k="pri"] span').forEach((s) => { s.onclick = () => patch({ category: s.dataset.c }); });
    return ed;
  }

  // ═════════════ 专注（番茄钟）+ 喝水 ═════════════
  function fset() { return { focusMin: 25, shortMin: 5, longMin: 15, autoBreak: true, ...(H.data.focus || {}) }; }
  function modeSecs(mode) { const s = fset(); return (mode === 'focus' ? s.focusMin : mode === 'long' ? s.longMin : s.shortMin) * 60; }
  function fRemain() { const f = H.focus; return f.running ? Math.max(0, Math.ceil((f.endAt - Date.now()) / 1000)) : f.remain; }
  function syncIsland() {
    // 灵动岛紧凑态 / 计时展开页沿用 island.js 的 pomoSeconds / pomoRunning / POMO_FULL
    const f = H.focus;
    POMO_FULL = f.total;
    pomoSeconds = fRemain();
    pomoRunning = f.running;
    try {
      islRenderTimer();
      updateIslandLive();
      // 计时停了（没在跑、也没暂停在半路）：展开着计时页就换回中枢
      if (expanded && ISL.view === 'timer' && !f.running && f.remain >= f.total) setExpanded(true, 'home');
    } catch { }
  }
  function fTick() {
    const f = H.focus;
    if (!f.running) return;
    const r = fRemain();
    if (r <= 0) { fFinish(); return; }
    syncIsland();
    if (visible('focus')) paintFocus();
  }
  function fStart() {
    const f = H.focus;
    if (f.remain <= 0) f.remain = f.total;
    f.endAt = Date.now() + f.remain * 1000;
    f.running = true;
    clearInterval(f.timer);
    f.timer = setInterval(fTick, 250);
    syncIsland();
    if (visible('focus')) renderFocus();
  }
  function fPause() {
    const f = H.focus;
    f.remain = fRemain();
    f.running = false;
    clearInterval(f.timer);
    syncIsland();
    if (visible('focus')) renderFocus();
  }
  function fToggle() { if (H.focus.running) fPause(); else fStart(); }
  function fSetMode(mode, run) {
    const f = H.focus;
    clearInterval(f.timer);
    f.mode = mode;
    f.total = modeSecs(mode);
    f.remain = f.total;
    f.running = false;
    if (run) fStart(); else { syncIsland(); if (visible('focus')) renderFocus(); }
  }
  function fReset() { fSetMode(H.focus.mode, false); }
  function fFinish() {
    const f = H.focus;
    clearInterval(f.timer);
    f.running = false;
    f.remain = 0;
    chime();
    if (f.mode === 'focus') {
      const s = fset();
      const log = { ...(s.log || {}) };
      const k = ymd(new Date());
      log[k] = { n: ((log[k] || {}).n || 0) + 1, min: ((log[k] || {}).min || 0) + s.focusMin };
      for (const key of Object.keys(log)) if (key < ymd(addDays(today(), -60))) delete log[key];
      H.data.focus = { ...s, log };
      save('focus');
      f.round = (f.round + 1) % 4;
      const next = f.round === 0 ? 'long' : 'short';
      const statLine = `今天已专注 ${log[k].n} 次 · ${log[k].min} 分钟`;
      showIslandAlert({ source: '专注', title: '专注完成，休息一下', body: statLine, icon: 'timer', bg: '#ff9f0a', acc: next === 'long' ? '长休息' : '休息' });
      // 休息时解乏（AI，设置里可关）：一句轻松的话或一个小拉伸动作，提前生成好的，不用等网络
      window.macShell.hub('assist-relief').then((line) => {
        if (line) showIslandAlert({ source: '休息一下', title: next === 'long' ? '长休息，起来走走' : '休息一下', body: line, icon: 'sparkle', bg: '#5e5ce6', multi: true });
      }).catch(() => { });
      fSetMode(next, s.autoBreak !== false);
    } else {
      showIslandAlert({ source: '专注', title: '休息结束', body: '点一下开始下一个专注', icon: 'timer', bg: '#30d158', onClick: () => fSetMode('focus', true) });
      fSetMode('focus', false);
    }
  }
  function ringSvg(size, stroke, pct, color) {
    const r = (size - stroke) / 2, c = 2 * Math.PI * r;
    return `<svg width="${size}" height="${size}"><circle class="bg" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}"/><circle class="fg" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - Math.max(0, Math.min(1, pct)))}"/></svg>`;
  }
  function paintFocus() {
    const f = H.focus;
    const box = H.pages.focus;
    const t = box.querySelector('.fc-time');
    if (!t) return;
    const r = fRemain();
    t.textContent = `${p2(Math.floor(r / 60))}:${p2(r % 60)}`;
    t.classList.toggle('paused', !f.running && r < f.total);
    const fg = box.querySelector('.focus-card .ring .fg');
    if (fg) {
      const c = Number(fg.getAttribute('stroke-dasharray'));
      fg.setAttribute('stroke-dashoffset', String(c * (1 - r / f.total)));
    }
  }
  function waterSet() { return { on: true, target: 2000, cup: 250, interval: 60, from: '09:00', to: '21:00', ...(H.data.water || {}) }; }
  function waterToday() { const w = waterSet(); return ((w.log || {})[ymd(new Date())] || []); }
  function drink(ml) {
    const w = waterSet();
    const log = { ...(w.log || {}) };
    const k = ymd(new Date());
    log[k] = [...(log[k] || []), { t: Date.now(), ml: ml || w.cup }];
    for (const key of Object.keys(log)) if (key < ymd(addDays(today(), -30))) delete log[key];
    H.data.water = { ...w, log };
    save('water');
    if (visible('focus')) renderFocus();
    const tot = log[k].reduce((a, b) => a + b.ml, 0);
    if (tot >= w.target && tot - (ml || w.cup) < w.target) showIslandAlert({ source: '喝水', title: '今天的喝水目标完成了', body: `${tot} ml`, icon: 'drop', bg: '#40c8e0' });
  }
  function undoDrink() {
    const w = waterSet();
    const log = { ...(w.log || {}) };
    const k = ymd(new Date());
    if (!(log[k] || []).length) return;
    log[k] = log[k].slice(0, -1);
    H.data.water = { ...w, log };
    save('water');
    renderFocus();
  }
  function renderFocus() {
    const p = H.pages.focus;
    const f = H.focus;
    const s = fset();
    const lg = (s.log || {})[ymd(new Date())] || { n: 0, min: 0 };
    p.innerHTML = '';
    p.className = 'hub-page on focus-wrap';
    const color = f.mode === 'focus' ? '#ff9f0a' : '#30d158';
    const r = fRemain();
    const card = el('div', 'hub-card focus-card');
    card.innerHTML = `
      <div class="hseg" data-k="mode">${[['focus', '专注'], ['short', '短休息'], ['long', '长休息']].map(([k, n]) => `<span data-m="${k}" class="${f.mode === k ? 'on' : ''}">${n}</span>`).join('')}</div>
      <div class="ring">${ringSvg(188, 10, r / f.total, color)}<div class="in"><div class="fc-time${!f.running && r < f.total ? ' paused' : ''}">${p2(Math.floor(r / 60))}:${p2(r % 60)}</div><div class="fc-mode" style="color:${color}">${f.mode === 'focus' ? (f.running ? '专注中' : r < f.total ? '已暂停' : '准备专注') : (f.running ? '休息中' : '休息')}</div>
        <div class="fc-dots" style="margin-top:8px">${[0, 1, 2, 3].map((i) => `<i class="${i < (f.round || 0) ? 'on' : ''}"></i>`).join('')}</div></div></div>
      <div class="fc-btns"><button class="fc-btn" data-a="reset" title="重置">${icon('reset', 18, 2)}</button><button class="fc-btn main${f.mode === 'focus' ? '' : ' brk'}" data-a="toggle" title="开始 / 暂停">${icon(f.running ? 'pause' : 'play', 20)}</button><button class="fc-btn" data-a="skip" title="跳过">${icon('skip', 16, 2)}</button></div>
      <div class="fc-stats"><div><b>${lg.n}</b>今天番茄</div><div><b>${lg.min}</b>专注分钟</div></div>
      <div class="fc-set"><span class="hlab">专注</span><select class="hin" data-k="focusMin" style="width:68px">${[15, 20, 25, 30, 40, 45, 50, 60, 90].map((v) => `<option value="${v}"${s.focusMin === v ? ' selected' : ''}>${v} 分</option>`).join('')}</select>
        <span class="hlab">休息</span><select class="hin" data-k="shortMin" style="width:62px">${[3, 5, 10, 15].map((v) => `<option value="${v}"${s.shortMin === v ? ' selected' : ''}>${v} 分</option>`).join('')}</select>
        <span class="hlab">自动休息</span><div class="hsw${s.autoBreak !== false ? ' on' : ''}" data-k="autoBreak"></div></div>`;
    card.querySelectorAll('[data-m]').forEach((b) => { b.onclick = () => fSetMode(b.dataset.m, false); });
    card.querySelector('[data-a="toggle"]').onclick = fToggle;
    card.querySelector('[data-a="reset"]').onclick = fReset;
    card.querySelector('[data-a="skip"]').onclick = () => { if (f.mode === 'focus') fSetMode('short', false); else fSetMode('focus', false); };
    card.querySelectorAll('select[data-k]').forEach((sel) => {
      sel.onchange = () => {
        H.data.focus = { ...fset(), [sel.dataset.k]: Number(sel.value) };
        save('focus');
        if (!f.running) fSetMode(f.mode, false);
      };
    });
    card.querySelector('[data-k="autoBreak"]').onclick = () => { H.data.focus = { ...fset(), autoBreak: fset().autoBreak === false }; save('focus'); renderFocus(); };
    p.appendChild(card);
    // 喝水
    const w = waterSet();
    const log = waterToday();
    const tot = log.reduce((a, b) => a + b.ml, 0);
    const cups = Math.ceil(w.target / w.cup);
    const wc = el('div', 'hub-card water-card');
    wc.innerHTML = `<div class="hub-h">${icon('drop', 14, 2)} 喝水<span class="sp"></span><span class="hlab">提醒</span><div class="hsw${w.on ? ' on' : ''}" data-k="on"></div></div>
      <div class="wt-mid"><div class="wt-top"><div class="ring">${ringSvg(120, 9, tot / w.target, '#40c8e0')}<div class="in" style="color:#64d2ff">${icon('drop', 28, 2)}</div></div>
        <div><div class="wt-num">${tot}<small>/ ${w.target} ml</small></div><div class="wt-sub">${tot >= w.target ? '今天的目标完成了 🎉' : `还差 ${w.target - tot} ml · 约 ${Math.ceil((w.target - tot) / w.cup)} 杯`}</div>
          <div class="hrow" style="margin-top:8px"><button class="hb blue" data-a="drink">${icon('plus', 12, 2.6)}一杯 ${w.cup} ml</button><button class="hb ghost" data-a="undo"${log.length ? '' : ' disabled'}>撤销</button></div></div></div>
      <div class="wt-cups">${Array.from({ length: Math.min(16, cups) }, (_, i) => `<i class="${i < Math.round(tot / w.cup) ? 'on' : ''}"></i>`).join('')}</div>
      <div class="wt-log">${log.slice(-8).map((x) => { const d = new Date(x.t); return `<span>${p2(d.getHours())}:${p2(d.getMinutes())}</span>`; }).join('') || '<span style="background:none;color:var(--t3);padding:0">今天还没喝水</span>'}</div></div>
      <div class="wt-set">
        <span class="hlab">目标</span><select class="hin" data-k="target">${[1200, 1500, 1800, 2000, 2500, 3000].map((v) => `<option value="${v}"${w.target === v ? ' selected' : ''}>${v} ml</option>`).join('')}</select>
        <span class="hlab">每杯</span><select class="hin" data-k="cup">${[150, 200, 250, 300, 400, 500].map((v) => `<option value="${v}"${w.cup === v ? ' selected' : ''}>${v} ml</option>`).join('')}</select>
        <span class="hlab">间隔</span><select class="hin" data-k="interval">${[30, 45, 60, 90, 120].map((v) => `<option value="${v}"${w.interval === v ? ' selected' : ''}>${v} 分钟</option>`).join('')}</select>
        <span class="hlab">时段</span><div class="hrow" style="gap:4px"><input class="hin" type="time" data-k="from" value="${esc(w.from)}" /><input class="hin" type="time" data-k="to" value="${esc(w.to)}" /></div>
      </div>`;
    wc.querySelector('[data-a="drink"]').onclick = () => drink();
    wc.querySelector('[data-a="undo"]').onclick = undoDrink;
    wc.querySelector('[data-k="on"]').onclick = () => { H.data.water = { ...waterSet(), on: !waterSet().on }; save('water'); renderFocus(); };
    wc.querySelectorAll('.wt-set [data-k]').forEach((i) => {
      i.onchange = () => {
        const v = i.tagName === 'SELECT' ? Number(i.value) : i.value;
        H.data.water = { ...waterSet(), [i.dataset.k]: v };
        save('water');
        renderFocus();
      };
    });
    p.appendChild(wc);
  }

  // ═════════════ 天气（Open-Meteo） ═════════════
  function wxInfo(code, isDay) {
    const c = Number(code);
    if (c === 0) return { t: isDay ? '晴' : '晴朗', k: isDay ? 'sun' : 'moon' };
    if (c === 1) return { t: '大部晴朗', k: isDay ? 'sunCloud' : 'moonCloud' };
    if (c === 2) return { t: '多云', k: isDay ? 'sunCloud' : 'moonCloud' };
    if (c === 3) return { t: '阴', k: 'cloud' };
    if (c === 45 || c === 48) return { t: '雾', k: 'fog' };
    if (c >= 51 && c <= 57) return { t: '毛毛雨', k: 'rain' };
    if (c === 61 || c === 80) return { t: c === 80 ? '阵雨' : '小雨', k: 'rain' };
    if (c === 63 || c === 81) return { t: c === 81 ? '阵雨' : '中雨', k: 'rain' };
    if (c === 65 || c === 82 || c === 66 || c === 67) return { t: '大雨', k: 'rain' };
    if (c >= 71 && c <= 77) return { t: c === 71 ? '小雪' : c === 75 ? '大雪' : '雪', k: 'snow' };
    if (c === 85 || c === 86) return { t: '阵雪', k: 'snow' };
    if (c >= 95) return { t: '雷阵雨', k: 'storm' };
    return { t: '—', k: 'cloud' };
  }
  function wxGlyph(code, isDay, size) {
    const k = wxInfo(code, isDay).k;
    const cloud = (dx = 0, dy = 0, f = '#fff') => `<path transform="translate(${dx} ${dy})" d="M9.5 25h14.5a5.5 5.5 0 0 0 .7-10.95A7.6 7.6 0 0 0 10.2 16a4.6 4.6 0 0 0-.7 9z" fill="${f}"/>`;
    const sun = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#ffd60a"/>`;
    const moon = (cx, cy) => `<path d="M${cx + 4} ${cy - 7}a7.5 7.5 0 1 0 6 11.5 6 6 0 0 1-6-11.5z" fill="#f2f2f7"/>`;
    let body = '';
    if (k === 'sun') body = `${sun(16, 16, 7)}<g stroke="#ffd60a" stroke-width="2" stroke-linecap="round">${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => { const r1 = 10.5, r2 = 13.5, ra = a * Math.PI / 180; return `<line x1="${16 + r1 * Math.cos(ra)}" y1="${16 + r1 * Math.sin(ra)}" x2="${16 + r2 * Math.cos(ra)}" y2="${16 + r2 * Math.sin(ra)}"/>`; }).join('')}</g>`;
    else if (k === 'moon') body = moon(13, 16);
    else if (k === 'sunCloud') body = `${sun(20, 11, 6)}${cloud(-2, 2)}`;
    else if (k === 'moonCloud') body = `<g transform="translate(6 -4) scale(.8)">${moon(13, 16)}</g>${cloud(-2, 2)}`;
    else if (k === 'cloud') body = `<g opacity=".65">${cloud(4, -4, '#d1d1d6')}</g>${cloud(-1, 1)}`;
    else if (k === 'fog') body = `${cloud(0, -3, '#d1d1d6')}<g stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".85"><path d="M7 26h18M10 30h12"/></g>`;
    else if (k === 'rain') body = `${cloud(0, -3)}<g stroke="#64d2ff" stroke-width="2" stroke-linecap="round"><path d="M11 26l-1.5 4M16 26l-1.5 4M21 26l-1.5 4"/></g>`;
    else if (k === 'snow') body = `${cloud(0, -3)}<g fill="#fff"><circle cx="11" cy="28" r="1.4"/><circle cx="16" cy="30" r="1.4"/><circle cx="21" cy="28" r="1.4"/></g>`;
    else if (k === 'storm') body = `${cloud(0, -3, '#d1d1d6')}<path d="M17 23l-4 6h3.5l-2 5 5.5-7h-3.5l2-4z" fill="#ffd60a"/>`;
    return `<svg width="${size}" height="${size}" viewBox="0 0 32 32">${body}</svg>`;
  }
  function wxGrad(code, isDay) {
    const k = wxInfo(code, isDay).k;
    if (!isDay) return ['#0b1630', '#22355c'];
    if (k === 'sun' || k === 'sunCloud') return ['#1f68c9', '#58a6ea'];
    if (k === 'rain' || k === 'storm') return ['#34404f', '#5c6b7c'];
    if (k === 'snow') return ['#7f93ab', '#a9bacd'];
    return ['#4f6278', '#7d90a5'];
  }
  async function loadWeather(force) {
    const city = (H.data.weather || {}).city;
    if (!city) return;
    if (H.wx.loading) return;
    if (!force && H.wx.res && H.wx.res.ok && Date.now() - H.wx.res.fetchedAt < 10 * 60 * 1000 && H.wx.cityKey === `${city.lat},${city.lon}`) return;
    H.wx.loading = true;
    try {
      const r = await window.macShell.hub('weather', city);
      H.wx.res = r;
      H.wx.cityKey = `${city.lat},${city.lon}`;
      H.wx.err = r && r.ok ? '' : '天气暂时取不到，稍后再试';
    } catch { H.wx.err = '天气暂时取不到，稍后再试'; }
    H.wx.loading = false;
    if (visible('weather')) renderWeather();
  }
  function setCity(c) {
    H.data.weather = { ...(H.data.weather || {}), city: { name: c.name, admin1: c.admin1 || '', lat: Number(c.lat), lon: Number(c.lon) } };
    save('weather');
    H.wx.res = null;
    H.wx.results = [];
    renderWeather();
    loadWeather(true);
  }
  // 温度条按实际温度上色：冷 → 蓝，凉 → 青绿，暖 → 黄，热 → 橙红
  function tempColor(t) {
    const stops = [[-10, [94, 92, 230]], [0, [100, 210, 255]], [10, [48, 209, 88]], [20, [255, 214, 10]], [30, [255, 159, 10]], [38, [255, 69, 58]]];
    if (t <= stops[0][0]) return `rgb(${stops[0][1]})`;
    for (let i = 1; i < stops.length; i++) {
      if (t <= stops[i][0]) {
        const [t0, c0] = stops[i - 1], [t1, c1] = stops[i];
        const k = (t - t0) / (t1 - t0);
        return `rgb(${c0.map((v, j) => Math.round(v + (c1[j] - v) * k)).join(',')})`;
      }
    }
    return `rgb(${stops[stops.length - 1][1]})`;
  }
  function hhmm(iso) { const m = /T(\d{2}:\d{2})/.exec(String(iso || '')); return m ? m[1] : '--:--'; }
  function renderWeather() {
    const p = H.pages.weather;
    const city = (H.data.weather || {}).city;
    p.innerHTML = '';
    p.className = 'hub-page on wx-wrap';
    const search = el('div', 'wx-search', `<div class="hrow"><input class="hin" placeholder="搜索城市，例如 杭州" style="flex:1" /><button class="hb" data-a="loc" title="按网络位置自动定位">${icon('location', 12, 2)}定位</button>${city ? `<button class="hb icon ghost" data-a="ref" title="刷新">${icon('reset', 13, 2)}</button>` : ''}</div><div class="wx-results"></div>`);
    const inp = search.querySelector('input');
    const resBox = search.querySelector('.wx-results');
    let qt = 0;
    inp.addEventListener('input', () => {
      clearTimeout(qt);
      const q = inp.value.trim();
      if (!q) { resBox.innerHTML = ''; return; }
      qt = setTimeout(async () => {
        const list = await window.macShell.hub('geocode', q).catch(() => []);
        resBox.innerHTML = '';
        (Array.isArray(list) ? list : []).forEach((c) => {
          const it = el('div', '', `${esc(c.name)}<span>${esc([c.admin1, c.country].filter(Boolean).join(' · '))}</span>`);
          it.onclick = () => setCity(c);
          resBox.appendChild(it);
        });
      }, 300);
    });
    search.querySelector('[data-a="loc"]').onclick = async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      const r = await window.macShell.hub('locate').catch(() => null);
      b.disabled = false;
      if (r && r.ok && r.city) setCity(r.city); else toast('定位失败，请直接搜索城市');
    };
    const ref = search.querySelector('[data-a="ref"]');
    if (ref) ref.onclick = () => loadWeather(true);
    if (!city) {
      const empty = el('div', 'hub-card', '');
      empty.style.cssText = 'flex:1;align-items:center;justify-content:center;gap:14px';
      empty.innerHTML = `<div style="opacity:.9">${wxGlyph(2, true, 64)}</div><div style="font-size:15px;font-weight:600">选一个城市看天气</div><div class="hlab">在上面搜索城市，或者点「定位」按网络位置自动找</div>`;
      empty.prepend(search);
      search.style.width = '360px';
      p.appendChild(empty);
      return;
    }
    const r = H.wx.res;
    if (!r || !r.ok) {
      const box = el('div', 'hub-card', '');
      box.style.cssText = 'flex:1;gap:14px';
      box.appendChild(search);
      box.appendChild(el('div', 'hub-empty', H.wx.err ? esc(H.wx.err) : '正在获取天气…'));
      p.appendChild(box);
      loadWeather(false);
      return;
    }
    const cur = r.current || {};
    const d0 = (r.daily || [])[0] || {};
    const info = wxInfo(cur.code, cur.isDay);
    const [g1, g2] = wxGrad(cur.code, cur.isDay);
    const now = el('div', 'wx-now');
    now.style.setProperty('--wx1', g1);
    now.style.setProperty('--wx2', g2);
    now.innerHTML = `<div class="wx-city">${esc(city.name)}${city.admin1 && city.admin1 !== city.name ? `<span style="font-size:11.5px;opacity:.7;font-weight:500">${esc(city.admin1)}</span>` : ''}</div>
      <div class="wx-temp">${Math.round(cur.temp)}°</div><div class="wx-cond">${info.t}</div><div class="wx-hl">最高 ${Math.round(d0.max)}° 最低 ${Math.round(d0.min)}°</div>
      <div class="wx-glyph">${wxGlyph(cur.code, cur.isDay, 76)}</div>
      <div class="wx-facts">
        <div class="wx-fact"><div class="k">${icon('thermo', 11, 2)}体感</div><div class="v">${Math.round(cur.feels)}°</div></div>
        <div class="wx-fact"><div class="k">${icon('humidity', 11, 2)}湿度</div><div class="v">${Math.round(cur.humidity)}%</div></div>
        <div class="wx-fact"><div class="k">${icon('sunrise', 11, 2)}日出</div><div class="v">${hhmm(d0.sunrise)}</div></div>
        <div class="wx-fact"><div class="k">${icon('sunset', 11, 2)}日落</div><div class="v">${hhmm(d0.sunset)}</div></div>
        <div class="wx-fact"><div class="k">${icon('wind', 11, 2)}风速</div><div class="v">${Math.round(cur.wind)} <span style="font-size:11px;font-weight:500">km/h</span></div></div>
        <div class="wx-fact"><div class="k">${icon('uv', 11, 2)}紫外线</div><div class="v">${d0.uv != null ? Math.round(d0.uv) : '—'}</div></div>
      </div>`;
    p.appendChild(now);
    const right = el('div', 'hub-card wx-right');
    right.appendChild(search);
    const hours = el('div', 'wx-hours');
    (r.hourly || []).forEach((h, i) => {
      hours.appendChild(el('div', 'wx-h', `<span>${i === 0 ? '现在' : `${Number(hhmm(h.time).slice(0, 2))}时`}</span>${wxGlyph(h.code, h.isDay, 24)}<span class="pop">${h.pop >= 20 ? `${h.pop}%` : ''}</span><b>${Math.round(h.temp)}°</b>`));
    });
    right.appendChild(hours);
    const days = el('div', 'wx-days hub-scroll');
    const all = r.daily || [];
    const lo = Math.min(...all.map((d) => d.min)), hi = Math.max(...all.map((d) => d.max));
    all.forEach((d, i) => {
      const dt = parseYmd(d.date);
      const a = ((d.min - lo) / Math.max(1, hi - lo)) * 100, b = ((d.max - lo) / Math.max(1, hi - lo)) * 100;
      days.appendChild(el('div', 'wx-d', `<span>${i === 0 ? '今天' : `周${WEEK[dt.getDay()]}`}</span>${wxGlyph(d.code, true, 22)}<span class="lo">${Math.round(d.min)}°</span><div class="wx-bar"><i style="left:${a}%;right:${100 - b}%;background:linear-gradient(90deg,${tempColor(d.min)},${tempColor((d.min + d.max) / 2)},${tempColor(d.max)})"></i></div><span class="hi">${Math.round(d.max)}°</span>`));
    });
    right.appendChild(days);
    const foot = el('div', 'hlab', `${r.stale ? '离线 · ' : ''}更新于 ${new Date(r.fetchedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} · 数据来自 Open-Meteo`);
    foot.style.cssText = 'font-size:10.5px;color:var(--t3);text-align:right';
    right.appendChild(foot);
    p.appendChild(right);
    loadWeather(false);
  }

  // ═════════════ 系统（CPU / GPU / 内存 / 磁盘 / 网络 / 蓝牙电量） ═════════════
  function fmtBytes(b, d = 1) {
    if (!(b >= 0)) return '—';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return `${b.toFixed(b >= 100 || i === 0 ? 0 : d)} ${u[i]}`;
  }
  function fmtRate(b) { return b == null ? '—' : `${fmtBytes(b)}/s`; }
  function syncPolling() {
    const want = H.ready && expanded && typeof ISL !== 'undefined' && ISL.view === 'home' && H.tab === 'sys';
    if (want && !H.sys.timer) {
      pollPerf();
      H.sys.timer = setInterval(pollPerf, 1500);
      pollBt(!H.sys.bt); // 有上次的结果先用着，后台再刷新
      H.sys.btTimer = setInterval(() => pollBt(false), 30000);
    } else if (!want && H.sys.timer) {
      clearInterval(H.sys.timer); clearInterval(H.sys.btTimer);
      H.sys.timer = 0; H.sys.btTimer = 0;
    }
  }
  async function pollPerf() {
    const r = await window.macShell.hub('perf').catch(() => null);
    if (!r || r.error) return;
    const s = H.sys;
    // GPU 计数器偶尔一轮读不到（-1）：沿用上一次的值，免得圆环跳成「—」
    if (!(r.gpu >= 0) && s.perf && s.perf.gpu >= 0) r.gpu = s.perf.gpu;
    const diskKey = JSON.stringify((r.disks || []).map((d) => [d.name, Math.round(d.free / 1e8)])) + `|${r.battery}|${r.charging}`;
    const diskChanged = diskKey !== s.diskKey;
    s.diskKey = diskKey;
    s.perf = r;
    const push = (arr, v) => { arr.push(v); if (arr.length > 60) arr.shift(); };
    if (r.cpu >= 0) push(s.cpu, r.cpu);
    if (r.gpu >= 0) push(s.gpu, r.gpu);
    if (r.down != null) { push(s.down, r.down); push(s.up, r.up); }
    if (visible('sys')) { paintSys(); if (diskChanged) renderSysRight(); }
  }
  async function pollBt(fresh, retry) {
    const r = await window.macShell.hub('bt', fresh).catch(() => null);
    if (r && Array.isArray(r.devices)) { H.sys.bt = r.devices; if (visible('sys')) renderSysRight(); }
    else if (!retry && H.sys.timer) setTimeout(() => pollBt(fresh, true), 2500);
    else if (!H.sys.bt) { H.sys.bt = []; if (visible('sys')) renderSysRight(); }
  }
  function renderSys() {
    const p = H.pages.sys;
    p.innerHTML = '';
    p.className = 'hub-page on sys-wrap';
    const left = el('div', 'sys-left', '');
    left.style.cssText = 'display:flex;flex-direction:column';
    // 圆环一打开就画成上一次读到的值（以前从 0 转上去，每次点开都像在重新加载）
    const pr = H.sys.perf || {};
    left.innerHTML = `<div class="sys-gauges">
        <div class="hub-card sys-g" data-g="cpu"><div class="ring">${ringSvg(78, 7, (pr.cpu >= 0 ? pr.cpu : 0) / 100, '#0a84ff')}<div class="in"><div class="v">—</div></div></div><div class="k">CPU</div><div class="d"></div></div>
        <div class="hub-card sys-g" data-g="gpu"><div class="ring">${ringSvg(78, 7, (pr.gpu >= 0 ? pr.gpu : 0) / 100, '#bf5af2')}<div class="in"><div class="v">—</div></div></div><div class="k">GPU</div><div class="d"></div></div>
        <div class="hub-card sys-g" data-g="mem"><div class="ring">${ringSvg(78, 7, (pr.memLoad || 0) / 100, '#30d158')}<div class="in"><div class="v">—</div></div></div><div class="k">内存</div><div class="d"></div></div>
      </div>
      <div class="hub-card sys-net" style="flex:1"><div class="hub-h">网络<span class="sp"></span><span class="sub" data-uptime></span></div>
        <div class="sys-net-row"><div><div class="k" style="color:#64b5ff">${icon('down', 11, 2.4)}下载</div><div class="v" data-net="down">—</div></div><div><div class="k" style="color:#ffb340">${icon('up', 11, 2.4)}上传</div><div class="v" data-net="up">—</div></div></div>
        <canvas class="sys-spark" width="760" height="120"></canvas></div>`;
    p.appendChild(left);
    const right = el('div', 'sys-right', '');
    right.style.cssText = 'display:flex;flex-direction:column';
    right.id = 'hub-sys-right';
    p.appendChild(right);
    renderSysRight();
    if (H.sys.perf) paintSys();
  }
  function renderSysRight() {
    const right = document.getElementById('hub-sys-right');
    if (!right) return;
    const r = H.sys.perf || {};
    right.innerHTML = '';
    const disks = el('div', 'hub-card', `<div class="hub-h">磁盘<span class="sp"></span>${r.battery != null ? `<span class="sub">电池 ${r.battery}%${r.charging ? ' · 充电中' : ''}</span>` : ''}</div>`);
    disks.style.flexShrink = '0';
    (r.disks || []).slice(0, 4).forEach((d) => {
      const used = d.total - d.free, pct = d.total ? used / d.total : 0;
      const c = pct > 0.9 ? '#ff453a' : pct > 0.75 ? '#ff9f0a' : '#0a84ff';
      disks.appendChild(el('div', 'sys-disk', `<div class="t"><span>${esc(d.label || '本地磁盘')} (${esc(d.name)})</span><span>可用 ${fmtBytes(d.free)} / ${fmtBytes(d.total)}</span></div><div class="sys-bar"><i style="width:${(pct * 100).toFixed(1)}%;background:${c}"></i></div>`));
    });
    if (!(r.disks || []).length) disks.appendChild(el('div', 'hub-empty', '读取中…'));
    right.appendChild(disks);
    const bt = el('div', 'hub-card', `<div class="hub-h">${icon('bluetooth', 13, 2)} 设备电量<span class="sp"></span><button class="hb icon ghost" title="刷新">${icon('reset', 12, 2)}</button></div>`);
    bt.style.flex = '1';
    bt.querySelector('button').onclick = () => pollBt(true);
    const list = el('div', 'hub-scroll');
    const devs = H.sys.bt;
    if (!devs) list.innerHTML = '<div class="hub-empty">读取中…</div>';
    else if (!devs.length) list.innerHTML = '<div class="hub-empty">没有找到能报告电量的蓝牙设备<br><span style="font-size:11px">耳机、键盘、鼠标连上后会显示在这里</span></div>';
    else devs.forEach((d) => {
      const n = String(d.name || '');
      const ic = /耳机|buds|airpods|headset|headphone|freebuds|pods|wh-|wf-/i.test(n) ? 'headphones' : /鼠标|mouse|mx /i.test(n) ? 'mouse' : /键盘|keyboard|keys/i.test(n) ? 'keyboard' : 'bluetooth';
      list.appendChild(el('div', 'bt-row', `<span class="ic">${icon(ic, 14, 2)}</span><span class="nm">${esc(n)}</span><span class="bt-batt"><span class="cap"><i class="${d.battery <= 20 ? 'low' : ''}" style="width:${d.battery}%"></i></span>${d.battery}%</span>`));
    });
    bt.appendChild(list);
    right.appendChild(bt);
  }
  function setRing(card, pct, text, sub) {
    if (!card) return;
    const fg = card.querySelector('.fg');
    const c = Number(fg.getAttribute('stroke-dasharray'));
    fg.setAttribute('stroke-dashoffset', String(c * (1 - Math.max(0, Math.min(1, pct)))));
    card.querySelector('.v').innerHTML = text;
    card.querySelector('.d').textContent = sub || '';
  }
  function paintSys() {
    const p = H.pages.sys;
    const r = H.sys.perf;
    if (!r || !p.querySelector('.sys-gauges')) return;
    setRing(p.querySelector('[data-g="cpu"]'), (r.cpu >= 0 ? r.cpu : 0) / 100, r.cpu >= 0 ? `${Math.round(r.cpu)}<small>%</small>` : '—', '');
    setRing(p.querySelector('[data-g="gpu"]'), (r.gpu >= 0 ? r.gpu : 0) / 100, r.gpu >= 0 ? `${Math.round(r.gpu)}<small>%</small>` : '—', '');
    setRing(p.querySelector('[data-g="mem"]'), (r.memLoad || 0) / 100, `${r.memLoad || 0}<small>%</small>`, r.memTotal ? `${fmtBytes(r.memUsed)} / ${fmtBytes(r.memTotal, 0)}` : '');
    const dn = p.querySelector('[data-net="down"]'), up = p.querySelector('[data-net="up"]');
    if (dn) dn.textContent = fmtRate(r.down);
    if (up) up.textContent = fmtRate(r.up);
    const ut = p.querySelector('[data-uptime]');
    if (ut && r.uptime) { const h = Math.floor(r.uptime / 3600); ut.textContent = `已开机 ${h >= 24 ? `${Math.floor(h / 24)} 天 ` : ''}${h % 24} 小时`; }
    const cv = p.querySelector('.sys-spark');
    if (cv) {
      // 画布按实际显示尺寸 × 缩放比，线条才不会被拉伸
      const dpr = window.devicePixelRatio || 1;
      const cw = Math.round(cv.clientWidth * dpr), ch = Math.round(cv.clientHeight * dpr);
      if (cw > 0 && ch > 0 && (cv.width !== cw || cv.height !== ch)) { cv.width = cw; cv.height = ch; }
      const g = cv.getContext('2d');
      const W = cv.width, Hh = cv.height;
      g.clearRect(0, 0, W, Hh);
      const s = H.sys;
      const max = Math.max(64 * 1024, ...s.down, ...s.up) * 1.15;
      // 和「活动监视器」一样先画淡淡的横格线和底线：刚打开只有几个点时，看得出是「刚开始记」，不是一截断线
      g.lineWidth = 1 * dpr;
      g.strokeStyle = 'rgba(255,255,255,0.06)';
      for (let k = 1; k <= 3; k++) { const y = Math.round(Hh - 4 - (k / 4) * (Hh - 10)) + 0.5; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
      g.strokeStyle = 'rgba(255,255,255,0.14)';
      g.beginPath(); g.moveTo(0, Hh - 4 + 0.5); g.lineTo(W, Hh - 4 + 0.5); g.stroke();
      const line = (arr, col, fill) => {
        if (arr.length < 2) return;
        g.beginPath();
        arr.forEach((v, i) => { const x = W - (arr.length - 1 - i) * (W / 59); const y = Hh - 4 - (v / max) * (Hh - 10); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
        g.strokeStyle = col; g.lineWidth = 1.6 * dpr; g.lineJoin = 'round'; g.stroke();
        g.lineTo(W, Hh); g.lineTo(W - (arr.length - 1) * (W / 59), Hh); g.closePath();
        const gr = g.createLinearGradient(0, 0, 0, Hh); gr.addColorStop(0, fill); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr; g.fill();
      };
      line(s.down, '#4aa8ff', 'rgba(10,132,255,0.32)');
      line(s.up, '#ffb340', 'rgba(255,159,10,0.22)');
    }
  }

  // ═════════════ 文件（暂存架 + 剪贴板历史） ═════════════
  async function fileIcon(p, img) {
    if (H.icons.has(p)) { img.src = H.icons.get(p); img.classList.toggle('thumb', H.icons.get(p + '#t') === 1); return; }
    // 图片、视频、PDF：和 macOS 一样显示内容缩略图
    const t = window.macShell.fileThumb ? await window.macShell.fileThumb(p, 160).catch(() => '') : '';
    if (t) { H.icons.set(p, t); H.icons.set(p + '#t', 1); img.src = t; img.classList.add('thumb'); return; }
    const u = await window.macShell.hub('file-icon', p).catch(() => '');
    if (u) { H.icons.set(p, u); img.src = u; }
  }
  function relTime(t) {
    const s = (Date.now() - t) / 1000;
    if (s < 60) return '刚刚';
    if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
    if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
    const d = new Date(t);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }
  function renderFiles() {
    const p = H.pages.files;
    const keep = document.activeElement && document.activeElement.id === 'clip-q';
    p.innerHTML = '';
    p.className = 'hub-page on files-wrap';
    const files = (state && state.shelfFiles) || [];
    const shelf = el('div', 'hub-card shelf-card', `<div class="hub-h">${icon('tray', 14, 2)} 暂存架<span class="sub">${files.length ? `${files.length} 个文件 · 可以拖出去` : '拖文件到灵动岛暂存'}</span><span class="sp"></span>${files.length ? '<button class="hb ghost" data-a="clear">清空</button>' : ''}</div>`);
    if (!files.length) {
      shelf.appendChild(el('div', 'shelf-drop', `<span class="drop-orb">${icon('airdrop', 20, 1.9)}</span><div style="font-weight:600;color:#fff">把文件拖到这里</div><div style="font-size:11px">暂存在灵动岛，随时拖到别的地方去</div>`));
    } else {
      const grid = el('div', 'shelf-grid');
      files.forEach((f) => {
        const it = el('div', 'sf-item', `<img alt="" draggable="false" /><span class="nm">${esc(String(f.name).replace(/\.(lnk|url)$/i, ''))}</span><button class="hb icon x" title="移出暂存架">${icon('close', 8, 2.6)}</button>`);
        it.title = `${f.name}\n单击预览 · 双击打开 · 右键在资源管理器中显示 · 可直接拖出`;
        fileIcon(f.path, it.querySelector('img'));
        it.draggable = true;
        it.addEventListener('dragstart', (e) => { e.preventDefault(); window.macShell.hubDrag(f.path); });
        it.addEventListener('click', (e) => { if (!e.target.closest('.x')) window.macShell.openQuickLook(f.path); });
        it.addEventListener('dblclick', () => window.macShell.openPath(f.path));
        it.addEventListener('contextmenu', (e) => { e.preventDefault(); window.macShell.revealInExplorer(f.path); });
        it.querySelector('.x').addEventListener('click', (e) => { e.stopPropagation(); window.macShell.removeShelfFile(f.path); });
        grid.appendChild(it);
      });
      shelf.appendChild(grid);
    }
    const clr = shelf.querySelector('[data-a="clear"]');
    if (clr) clr.onclick = async () => { for (const f of files) await window.macShell.removeShelfFile(f.path); };
    p.appendChild(shelf);
    const pr = H.data.prefs || {};
    const on = pr.clipHistory !== false;
    const clip = el('div', 'hub-card clip-card', `<div class="hub-h">${icon('copy2', 14, 2)} 剪贴板<span class="sub">最近 30 条</span><span class="sp"></span><span class="hlab">记录</span><div class="hsw${on ? ' on' : ''}" data-a="on"></div>${H.clips.length ? '<button class="hb ghost" data-a="clear">清空</button>' : ''}</div>
      <div class="hrow"><input id="clip-q" class="hin" placeholder="搜索剪贴板" style="flex:1" value="${esc(H.clipQ)}" /></div>`);
    clip.querySelector('[data-a="on"]').onclick = () => { H.data.prefs = { ...(H.data.prefs || {}), clipHistory: !on }; save('prefs'); renderFiles(); };
    const cc = clip.querySelector('[data-a="clear"]');
    if (cc) cc.onclick = () => window.macShell.hub('clip-clear');
    const q = clip.querySelector('#clip-q');
    q.addEventListener('input', () => { H.clipQ = q.value; paintClips(list); });
    const list = el('div', 'hub-scroll');
    clip.appendChild(list);
    p.appendChild(clip);
    paintClips(list);
    if (keep) setTimeout(() => { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 0);
  }
  function paintClips(list) {
    if (!list) return;
    const pr = H.data.prefs || {};
    const qq = H.clipQ.trim().toLowerCase();
    const items = H.clips.filter((c) => !qq || (c.kind === 'text' && c.text.toLowerCase().includes(qq)));
    list.innerHTML = '';
    if (pr.clipHistory === false) { list.innerHTML = '<div class="hub-empty">剪贴板记录已关闭</div>'; return; }
    if (!items.length) { list.innerHTML = `<div class="hub-empty">${qq ? '没有找到' : '复制过的文字和图片会出现在这里<br><span style="font-size:11px">密码管理器复制的内容不会被记录</span>'}</div>`; return; }
    items.forEach((c) => {
      const row = el('div', `clip-row${c.pinned ? ' pinned' : ''}`,
        `${c.kind === 'image' ? `<div class="im" style="background-image:url('${window.macShell.fileUrl(c.img)}')"></div><div class="tx" style="color:var(--t2)">图片 ${c.w} × ${c.h}</div>` : `<div class="tx">${esc(c.text.slice(0, 300))}</div>`}
         <span class="tm">${c.pinned ? '已固定' : relTime(c.at)}</span>
         <div class="acts"><button class="hb icon ghost" data-a="pin" title="${c.pinned ? '取消固定' : '固定'}">${icon('pin', 12, 2)}</button><button class="hb icon ghost" data-a="del" title="删除">${icon('trash', 12, 2)}</button></div>`);
      row.title = '单击拷贝';
      row.addEventListener('click', async (e) => {
        const a = e.target.closest('[data-a]');
        if (a) {
          e.stopPropagation();
          if (a.dataset.a === 'pin') window.macShell.hub('clip-pin', c.id, !c.pinned);
          else window.macShell.hub('clip-remove', c.id);
          return;
        }
        const ok = await window.macShell.hub('clip-copy', c.id).catch(() => false);
        if (ok) { row.classList.add('copied'); toast('已拷贝到剪贴板'); }
      });
      if (c.kind === 'image') {
        row.draggable = true;
        row.addEventListener('dragstart', (e) => { e.preventDefault(); window.macShell.hubDrag(c.img); });
      }
      list.appendChild(row);
    });
  }

  // ═════════════ 提醒（日程 / 待办 / 喝水），只在主屏的菜单栏里跑 ═════════════
  function fired() { return H.data.fired && typeof H.data.fired === 'object' ? H.data.fired : (H.data.fired = {}); }
  function fire(key, alert) {
    const f = fired();
    if (f[key]) return;
    f[key] = Date.now();
    const cut = Date.now() - 3 * 86400000;
    for (const k of Object.keys(f)) if (f[k] < cut) delete f[k];
    save('fired');
    chime();
    showIslandAlert(alert);
  }
  function atTime(ds, hm) { const d = parseYmd(ds); const [h, m] = String(hm || '09:00').split(':').map(Number); d.setHours(h || 0, m || 0, 0, 0); return d.getTime(); }
  function checkReminders() {
    if (!H.ready || (typeof IS_SECONDARY !== 'undefined' && IS_SECONDARY)) return;
    // 勿扰模式或全屏游戏时不弹日程/待办/喝水提醒，避免打断游戏或勿扰；游戏退出后 20 分钟窗口内仍会补提醒
    if (isQuietMode()) return;
    const now = Date.now();
    const WIN = 20 * 60 * 1000; // 电脑睡眠 / 刚开机：20 分钟内错过的还补提醒
    for (const d of [today(), addDays(today(), 1)]) {
      const ds = ymd(d);
      for (const ev of eventsOn(d)) {
        if (!(ev.remind >= 0)) continue;
        const start = atTime(ds, ev.allDay ? '09:00' : ev.start);
        const at = start - ev.remind * 60000;
        if (now >= at && now - at < WIN && now < start + 30 * 60000) {
          const mins = Math.round((start - now) / 60000);
          fire(`ev:${ev.id}:${ds}`, {
            source: '日程', title: ev.title, icon: 'cal', bg: ev.color || '#0a84ff',
            body: ev.allDay ? '今天 · 全天' : `${ev.start}${ev.end ? ` – ${ev.end}` : ''}${ev.location ? ` · ${ev.location}` : ''}`,
            acc: ev.allDay ? '' : mins > 0 ? `${mins} 分钟后` : '现在',
            onClick: () => { H.cal.sel = ds; H.cal.y = d.getFullYear(); H.cal.m = d.getMonth(); setExpanded(true, 'home'); select('cal'); },
          });
        }
      }
    }
    for (const t of todos()) {
      if (t.done || !t.due || !t.time || !(t.remind >= 0)) continue;
      const due = atTime(t.due, t.time);
      const at = due - t.remind * 60000;
      if (now >= at && now - at < WIN) {
        fire(`td:${t.id}:${t.due}:${t.time}:${t.remind}`, {
          source: '待办', title: t.text, icon: 'checklist', bg: (PRI[t.category] || PRI.P1).c || '#0a84ff',
          body: `${fmtDue(t.due)} ${t.time}${repeatLabel(t.repeat) ? ` · ${repeatLabel(t.repeat)}` : ''}`, acc: '待办',
          onClick: () => { H.todo.list = 'today'; setExpanded(true, 'home'); select('todo'); },
        });
      }
    }
    // 喝水：时段内、离上一杯（或时段开始）满一个间隔、今天还没喝够
    const w = waterSet();
    if (w.on) {
      const ds = ymd(new Date());
      const from = atTime(ds, w.from), to = atTime(ds, w.to);
      const log = waterToday();
      const tot = log.reduce((a, b) => a + b.ml, 0);
      const last = Math.max(from, log.length ? log[log.length - 1].t : 0, H.lastWaterAlert || 0);
      if (now >= from && now <= to && tot < w.target && now - last >= w.interval * 60000) {
        H.lastWaterAlert = now;
        chime();
        showIslandAlert({ source: '喝水', title: '该喝水了', body: `今天 ${tot} / ${w.target} ml · 点一下记一杯`, icon: 'drop', bg: '#40c8e0', acc: `${w.cup} ml`, onClick: () => { drink(); toast(`已记录 ${waterSet().cup} ml`); } });
      }
    }
  }

  // ═════════════ 邮件（IMAP 收信 + 验证码） ═════════════
  const MAIL = { data: { accounts: [], mails: [] }, providers: [], adding: false, form: loadDraft('mail', { provider: 'qq' }), busy: false, err: '', open: '', body: null, filter: 'all', showAcc: false };
  async function mailLoad() {
    try { MAIL.data = (await window.macShell.hub('mail-list')) || MAIL.data; } catch { }
    try { MAIL.providers = (await window.macShell.hub('mail-providers')) || []; } catch { }
  }
  function mailOnList(d) {
    MAIL.data = d || MAIL.data;
    renderBadges();
    if (visible('mail') && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('.mail-form'))) renderMail();
  }
  function spaced(code) { return String(code).length >= 6 && /^\d+$/.test(code) ? `${code.slice(0, Math.ceil(code.length / 2))} ${code.slice(Math.ceil(code.length / 2))}` : String(code); }
  async function copyCode(code) {
    await window.macShell.copyText(String(code));
    toast(`已拷贝验证码 ${code}`);
  }
  function mailOnNew(m) {
    if (!m || (typeof IS_SECONDARY !== 'undefined' && IS_SECONDARY)) return;
    const from = (m.from && m.from.name) || '';
    if (m.code) {
      chime();
      showIslandAlert({
        source: '验证码', title: `验证码 ${spaced(m.code)}`, body: [from, m.subject].filter(Boolean).join(' · '), icon: 'envelope', bg: '#30d158', acc: '点按拷贝',
        onClick: async () => { await window.macShell.copyText(String(m.code)); showIslandAlert({ source: '验证码', title: '已拷贝验证码', body: spaced(m.code), icon: 'copy', bg: '#30d158' }); },
      });
    } else {
      showIslandAlert({ source: '邮件', title: from || '新邮件', body: m.subject, icon: 'envelope', bg: '#0a84ff', onClick: () => { MAIL.open = m.id; setExpanded(true, 'home'); select('mail'); } });
    }
  }
  function fmtMailTime(t) {
    const d = new Date(t);
    const n = new Date();
    if (ymd(d) === ymd(n)) return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
    if (ymd(d) === ymd(addDays(today(), -1))) return '昨天';
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }
  function renderMail() {
    const p = H.pages.mail;
    p.innerHTML = '';
    p.className = 'hub-page on mail-wrap';
    const accs = MAIL.data.accounts || [];
    // 连好了以后账号收起来，整块都给邮件；点右上角的「邮箱」按钮再展开账号（和 Mac 邮件把邮箱栏收起来一样）
    const sideOn = !accs.length || MAIL.adding || MAIL.showAcc;
    const left = el('div', 'hub-card mail-side', `<div class="hub-h">邮箱<span class="sp"></span><button class="hb icon ghost" data-a="add" title="添加邮箱">${icon('plus', 13, 2.4)}</button>${accs.length ? `<button class="hb icon ghost" data-a="fold" title="收起">${icon('back', 13, 2.2)}</button>` : ''}</div>`);
    const fold = left.querySelector('[data-a="fold"]');
    if (fold) fold.onclick = () => { MAIL.showAcc = false; MAIL.adding = false; MAIL.err = ''; renderMail(); };
    left.querySelector('[data-a="add"]').onclick = () => { MAIL.adding = !MAIL.adding; MAIL.err = ''; renderMail(); };
    const al = el('div', 'hub-scroll');
    if (MAIL.adding || !accs.length) al.appendChild(mailForm(accs.length > 0));
    accs.forEach((a) => {
      const pv = MAIL.providers.find((x) => x.key === a.provider);
      const st = a.busy ? '正在收信…' : a.error ? a.error : a.checkedAt ? `${relTime(a.checkedAt)}收过` : '等待收信';
      const row = el('div', `mail-acc${a.error ? ' err' : ''}`, `<div class="nm">${esc(a.email)}</div><div class="st">${esc(pv ? pv.name : '')} · ${esc(st)}</div>
        <div class="hrow" style="margin-top:6px"><span class="hlab">只提醒验证码</span><div class="hsw${a.onlyCodes ? ' on' : ''}" data-a="codes"></div><span style="flex:1"></span><button class="hb ghost danger" data-a="del" style="height:20px;font-size:11px">移除</button></div>`);
      row.querySelector('[data-a="codes"]').onclick = () => window.macShell.hub('mail-opt', a.id, { onlyCodes: !a.onlyCodes });
      row.querySelector('[data-a="del"]').onclick = (e) => {
        const b = e.currentTarget;
        if (b.dataset.sure) { window.macShell.hub('mail-remove', a.id); return; }
        b.dataset.sure = '1'; b.textContent = '确认移除';
        setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = '移除'; } }, 3000);
      };
      al.appendChild(row);
    });
    left.appendChild(al);
    if (sideOn) p.appendChild(left);
    // 右：收件箱 / 正文
    const right = el('div', 'hub-card mail-main');
    p.appendChild(right);
    if (MAIL.open) { mailReader(right); return; }
    const mails = (MAIL.data.mails || []).filter((m) => MAIL.filter === 'all' || m.code || m.isCode);
    const unread = (MAIL.data.mails || []).filter((m) => !m.read).length;
    const accErr = accs.some((a) => a.error);
    const accBtn = accs.length && !sideOn ? `<button class="hb ghost mail-accbtn" data-a="accs" title="${esc(accs.map((a) => a.email).join('\n'))}">${accErr ? '<i class="dot"></i>' : ''}${icon('envelope', 12, 2)}${accs.length > 1 ? `${accs.length} 个邮箱` : esc(accs[0].email.split('@')[0])}</button>` : '';
    right.innerHTML = `<div class="hub-h">${accBtn}收件箱<span class="sub">${unread ? `${unread} 封未读` : ''}</span><span class="sp"></span>
      <div class="hseg" data-k="f"><span data-f="all" class="${MAIL.filter === 'all' ? 'on' : ''}">全部</span><span data-f="code" class="${MAIL.filter === 'code' ? 'on' : ''}">验证码</span></div>
      <button class="hb ghost" data-a="readall"${unread ? '' : ' disabled'}>全部已读</button><button class="hb icon ghost" data-a="ref" title="立即收信">${icon('reset', 13, 2)}</button></div>`;
    right.querySelectorAll('[data-f]').forEach((s) => { s.onclick = () => { MAIL.filter = s.dataset.f; renderMail(); }; });
    const ab = right.querySelector('[data-a="accs"]');
    if (ab) ab.onclick = () => { MAIL.showAcc = true; renderMail(); };
    right.querySelector('[data-a="readall"]').onclick = () => window.macShell.hub('mail-markall');
    right.querySelector('[data-a="ref"]').onclick = () => { window.macShell.hub('mail-refresh'); toast('正在收信…'); };
    const list = el('div', 'hub-scroll');
    if (!accs.length) list.innerHTML = '<div class="hub-empty">添加邮箱后，新邮件和验证码会出现在这里<br><span style="font-size:11px">收到验证码时灵动岛会弹出来，点一下就拷贝</span></div>';
    else if (!mails.length) list.innerHTML = `<div class="hub-empty">${MAIL.filter === 'code' ? '最近没有验证码邮件' : '最近 7 天没有邮件'}</div>`;
    mails.forEach((m) => {
      const row = el('div', `mail-row${m.read ? '' : ' unread'}`, `<div class="top"><span class="fr">${esc((m.from && m.from.name) || '')}</span><span class="tm">${fmtMailTime(m.date)}</span></div>
        <div class="sj">${esc(m.subject)}</div>${m.code ? `<div class="hrow" style="margin-top:4px"><span class="mail-code" title="点按拷贝">${esc(spaced(m.code))}${icon('copy2', 11, 2)}</span></div>` : `<div class="sn">${esc(m.snippet)}</div>`}`);
      row.addEventListener('click', (e) => {
        if (e.target.closest('.mail-code')) { e.stopPropagation(); copyCode(m.code); return; }
        MAIL.open = m.id;
        renderMail();
      });
      list.appendChild(row);
    });
    right.appendChild(list);
  }
  async function mailReader(box) {
    box.innerHTML = '<div class="hub-empty">读取中…</div>';
    const m = await window.macShell.hub('mail-body', MAIL.open).catch(() => null);
    if (!m) { MAIL.open = ''; renderMail(); return; }
    box.innerHTML = `<div class="hub-h"><button class="hb icon ghost" data-a="back" title="返回">${icon('back', 14, 2.2)}</button><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(m.subject)}</span><span class="sp"></span></div>
      <div class="mail-meta">${esc((m.from && m.from.name) || '')} &lt;${esc((m.from && m.from.addr) || '')}&gt; · ${new Date(m.date).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
      ${m.code ? `<div class="mail-bigcode"><span>${esc(spaced(m.code))}</span><button class="hb blue" data-a="copy">${icon('copy2', 12, 2)}拷贝验证码</button></div>` : ''}`;
    const body = el('div', 'hub-scroll mail-body');
    let html = esc(m.text || '（没有正文）');
    if (m.code) html = html.split(esc(m.code)).join(`<mark>${esc(m.code)}</mark>`);
    html = html.replace(/(https?:\/\/[^\s<&]+)/g, '<a data-url="$1">$1</a>');
    body.innerHTML = html;
    body.addEventListener('click', (e) => {
      const a = e.target.closest('a[data-url]');
      if (a) { e.preventDefault(); setExpanded(false); window.macShell.hub('open-url', a.dataset.url); }
    });
    box.appendChild(body);
    box.querySelector('[data-a="back"]').onclick = () => { MAIL.open = ''; renderMail(); };
    const cp = box.querySelector('[data-a="copy"]');
    if (cp) cp.onclick = () => copyCode(m.code);
  }
  function mailForm(cancellable) {
    const f = MAIL.form;
    const pv = MAIL.providers.find((x) => x.key === f.provider) || { help: '' };
    const form = el('div', 'mail-form');
    form.innerHTML = `<div class="hlab" style="white-space:normal;line-height:1.5">${esc(pv.help || '')}</div>
      <select class="hin" data-k="provider">${MAIL.providers.map((x) => `<option value="${x.key}"${x.key === f.provider ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
      <input class="hin" data-k="email" placeholder="邮箱地址" value="${esc(f.email || '')}" />
      <input class="hin" data-k="pass" type="password" placeholder="授权码 / 应用专用密码" value="${esc(f.pass || '')}" />
      ${f.provider === 'custom' ? `<div class="hrow"><input class="hin" data-k="host" placeholder="IMAP 服务器" value="${esc(f.host || '')}" style="flex:1" /><input class="hin" data-k="port" placeholder="993" value="${esc(f.port || '993')}" style="width:56px" /></div>` : ''}
      ${MAIL.err ? `<div class="mail-err">${esc(MAIL.err)}</div>` : ''}
      <div class="hrow">${cancellable ? '<button class="hb" data-a="cancel">取消</button>' : ''}<span style="flex:1"></span><button class="hb blue" data-a="ok"${MAIL.busy ? ' disabled' : ''}>${MAIL.busy ? '正在登录…' : '添加'}</button></div>
      <div class="hlab" style="white-space:normal;font-size:10.5px;color:var(--t3)">授权码加密保存在这台电脑上；只读取收件箱，不会改动服务器上的邮件。</div>`;
    const v = (k) => { const i = form.querySelector(`[data-k="${k}"]`); return i ? i.value.trim() : ''; };
    bindDraft(form, 'mail', f);
    form.querySelector('[data-k="provider"]').onchange = (e) => { MAIL.form = { ...f, provider: e.target.value }; saveDraft('mail', MAIL.form); renderMail(); };
    const c = form.querySelector('[data-a="cancel"]');
    if (c) c.onclick = () => { MAIL.adding = false; MAIL.err = ''; renderMail(); };
    const ok = async () => {
      if (MAIL.busy) return;
      const cfg = { provider: f.provider, email: v('email'), pass: form.querySelector('[data-k="pass"]').value, host: v('host'), port: v('port') };
      MAIL.form = { ...f, provider: f.provider, email: cfg.email, host: cfg.host, port: cfg.port, pass: cfg.pass };
      MAIL.busy = true; MAIL.err = '';
      renderMail();
      const r = await window.macShell.hub('mail-add', cfg).catch((e) => ({ ok: false, error: String(e) }));
      MAIL.busy = false;
      if (r && r.ok) { MAIL.adding = false; MAIL.form = { provider: f.provider }; clearDraft('mail'); toast('邮箱已添加，正在收信'); await mailLoad(); }
      else MAIL.err = (r && r.error) || '添加失败';
      renderMail();
    };
    form.querySelector('[data-a="ok"]').onclick = ok;
    form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') ok(); });
    return form;
  }

  // ═════════════ AI 额度 ═════════════
  const AI = { list: null, kinds: [], adding: false, busy: false, err: '', form: loadDraft('ai', { kind: 'deepseek' }), loading: false };
  async function aiLoad(force) {
    if (AI.loading) return;
    AI.loading = true;
    try { AI.list = (await window.macShell.hub('ai-list', force)) || []; } catch { AI.list = AI.list || []; }
    if (!AI.kinds.length) { try { AI.kinds = (await window.macShell.hub('ai-kinds')) || []; } catch { } }
    AI.loading = false;
    if (visible('ai')) renderAi();
  }
  function fmtLeft(ms) {
    if (ms <= 0) return '已重置';
    const m = Math.round(ms / 60000);
    if (m < 60) return `${m} 分钟后重置`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} 小时 ${m % 60} 分后重置`;
    const d = new Date(Date.now() + ms);
    return `${d.getMonth() + 1}月${d.getDate()}日 ${p2(d.getHours())}:${p2(d.getMinutes())} 重置`;
  }
  function quotaRows(windows) {
    return windows.map((w) => {
      const expired = w.resetsAt && w.resetsAt < Date.now();
      const used = expired ? 0 : Math.max(0, Math.min(100, w.used));
      const c = used >= 85 ? '#ff453a' : used >= 60 ? '#ff9f0a' : '#30d158';
      const label = w.label || (w.minutes === 300 ? '5 小时' : w.minutes === 10080 ? '每周' : `${Math.round(w.minutes / 60)} 小时`);
      return `<div class="ai-q"><div class="t"><span>${esc(label)}</span><span>剩 <b>${Math.round(100 - used)}%</b></span></div><div class="sys-bar"><i style="width:${used}%;background:${c}"></i></div><div class="r">${w.resetsAt ? fmtLeft(w.resetsAt - Date.now()) : ''}</div></div>`;
    }).join('');
  }
  function renderAi() {
    const p = H.pages.ai;
    p.innerHTML = '';
    p.className = 'hub-page on ai-wrap';
    if (!AI.list) { p.appendChild(el('div', 'hub-card', '<div class="hub-empty">读取中…</div>')); aiLoad(false); return; }
    const grid = el('div', 'ai-grid hub-scroll');
    if (!MM.st) window.macShell.hub('assist-status').then((st) => { MM.st = st || {}; if (visible('ai')) renderAi(); }).catch(() => { });
    grid.appendChild(mmCard());
    for (const s of AI.list) {
      const card = el('div', `hub-card ai-card ${s.kind}`);
      if (s.kind === 'codex') {
        card.innerHTML = `<div class="hub-h"><span class="ai-logo" style="background:#0f0f10">${icon('sparkle', 13, 2)}</span>Codex${s.plan ? `<span class="ai-tag">${esc(s.plan)}</span>` : ''}</div>
          ${s.windows.length ? quotaRows(s.windows) : '<div class="hub-empty" style="padding:14px 0">这台电脑上还没用过 Codex</div>'}
          <div class="ai-foot">${s.at ? `数据来自最近一次使用（${relTime(s.at)}）` : '读本机 Codex 记录，不联网'}</div>`;
      } else if (s.kind === 'claude') {
        if (!s.connected) {
          card.innerHTML = `<div class="hub-h"><span class="ai-logo" style="background:#d97757">${icon('sparkle', 13, 2)}</span>Claude</div>
            <div class="hlab" style="white-space:normal;line-height:1.6">连接后，Claude Code 每次刷新状态栏时把 5 小时 / 每周额度交给 MacGlass。只读额度，不用登录令牌；原来的状态栏会照常显示，随时可以断开还原。</div>
            <div class="hrow" style="margin-top:auto"><span style="flex:1"></span><button class="hb blue" data-a="conn">连接 Claude Code</button></div>`;
          card.querySelector('[data-a="conn"]').onclick = async () => {
            const r = await window.macShell.hub('ai-claude-connect').catch(() => null);
            toast(r && r.ok ? '已连接，下次用 Claude Code 时就会显示额度' : `连接失败${r && r.error ? `：${r.error}` : ''}`);
            aiLoad(false);
          };
        } else {
          card.innerHTML = `<div class="hub-h"><span class="ai-logo" style="background:#d97757">${icon('sparkle', 13, 2)}</span>Claude<span class="sp"></span><button class="hb ghost" data-a="dis" style="height:20px;font-size:11px">断开</button></div>
            ${s.windows.length ? quotaRows(s.windows) : '<div class="hub-empty" style="padding:14px 0">已连接<br><span style="font-size:11px">下次在 Claude Code 里对话后就会显示（需要 Pro / Max 订阅）</span></div>'}
            <div class="ai-foot">${s.at ? `更新于 ${relTime(s.at)}` : '来自 Claude Code 状态栏'}</div>`;
          card.querySelector('[data-a="dis"]').onclick = async () => { await window.macShell.hub('ai-claude-disconnect'); toast('已断开，状态栏已还原'); aiLoad(false); };
        }
      } else {
        const d = s.data;
        card.innerHTML = `<div class="hub-h"><span class="ai-logo" style="background:${s.color || '#555'}">${esc(s.name.slice(0, 1))}</span>${esc(s.name)}<span class="sp"></span><button class="hb icon ghost" data-a="del" title="移除">${icon('trash', 12, 2)}</button></div>
          ${s.error ? `<div class="mail-err">${esc(s.error)}</div>` : d ? `<div class="ai-bal">${esc(d.currency)}<b>${Number(d.balance).toFixed(2)}</b></div><div class="hlab">${esc(d.detail || '账户余额')}</div>` : '<div class="hub-empty">查询中…</div>'}
          <div class="ai-foot">${s.at ? `更新于 ${relTime(s.at)}` : ''}</div>`;
        card.querySelector('[data-a="del"]').onclick = async (e) => {
          const b = e.currentTarget;
          if (!b.dataset.sure) { b.dataset.sure = '1'; b.innerHTML = '<span style="font-size:11px;color:#ff453a">确认</span>'; b.style.width = 'auto'; return; }
          await window.macShell.hub('ai-remove', s.id); aiLoad(false);
        };
      }
      grid.appendChild(card);
    }
    // 添加 API 余额
    const add = el('div', 'hub-card ai-card ai-add');
    if (!AI.adding) {
      add.innerHTML = `<div class="ai-plus">${icon('plus', 18, 2)}</div><div style="font-weight:600">添加 API 余额</div><div class="hlab">DeepSeek · Kimi · 硅基流动 · OpenRouter</div>`;
      add.onclick = () => { AI.adding = true; AI.err = ''; renderAi(); };
    } else {
      const f = AI.form;
      add.classList.add('open');
      add.innerHTML = `<div class="hub-h">添加 API 余额</div>
        <select class="hin" data-k="kind">${AI.kinds.map((k) => `<option value="${k.key}"${k.key === f.kind ? ' selected' : ''}>${esc(k.name)}</option>`).join('')}</select>
        <input class="hin" data-k="name" placeholder="名字（可选，比如「工作账号」）" value="${esc(f.name || '')}" />
        <input class="hin" data-k="key" type="password" placeholder="API Key" value="${esc(f.key || '')}" />
        ${AI.err ? `<div class="mail-err">${esc(AI.err)}</div>` : ''}
        <div class="hrow"><button class="hb" data-a="cancel">取消</button><span style="flex:1"></span><button class="hb blue" data-a="ok"${AI.busy ? ' disabled' : ''}>${AI.busy ? '查询中…' : '添加'}</button></div>`;
      bindDraft(add, 'ai', f);
      add.querySelector('[data-k="kind"]').onchange = (e) => { AI.form.kind = e.target.value; saveDraft('ai', AI.form); };
      add.querySelector('[data-a="cancel"]').onclick = (e) => { e.stopPropagation(); AI.adding = false; renderAi(); };
      const ok = async () => {
        if (AI.busy) return;
        AI.busy = true; AI.err = '';
        const cfg = { kind: add.querySelector('[data-k="kind"]').value, name: add.querySelector('[data-k="name"]').value, key: add.querySelector('[data-k="key"]').value };
        renderAi();
        const r = await window.macShell.hub('ai-add', cfg).catch((e) => ({ ok: false, error: String(e) }));
        AI.busy = false;
        if (r && r.ok) { AI.adding = false; AI.form = { kind: AI.form.kind }; clearDraft('ai'); toast('已添加'); aiLoad(true); } else { AI.err = (r && r.error) || '添加失败'; renderAi(); }
      };
      add.querySelector('[data-a="ok"]').onclick = ok;
      add.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') ok(); });
    }
    grid.appendChild(add);
    p.appendChild(grid);
  }

  // ── 每日简报：今天的天气、日程、到期待办（都是本机已有的数据），交给用户选的 AI 写成一两句 ──
  function briefCtx() {
    const now = new Date();
    const wx = H.wx && H.wx.res && H.wx.res.ok ? H.wx.res : null;
    const city = (H.data.weather || {}).city;
    let weather = '';
    if (wx && wx.current) {
      const d0 = (wx.daily || [])[0] || {};
      weather = `${city && city.name ? city.name + ' ' : ''}${wxInfo(wx.current.code, wx.current.isDay).t}，现在 ${Math.round(wx.current.temp)}°，今天 ${Math.round(d0.min)}~${Math.round(d0.max)}°${d0.pop != null ? `，降水概率 ${d0.pop}%` : ''}`;
    }
    const events = eventsOn(now).map((e) => `${e.allDay ? '全天' : e.start || ''} ${e.title || ''}`.trim());
    const t = ymd(now);
    const todosList = todos().filter((x) => !x.done && x.due && x.due <= t).map((x) => `${x.due < t ? '（已过期）' : ''}${x.time ? x.time + ' ' : ''}${x.text}`);
    return { weather, events, todos: todosList };
  }
  function showBrief(text) {
    const h = new Date().getHours();
    showIslandAlert({ source: '今日简报', title: h < 11 ? '早上好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好', body: text, icon: 'sparkle', bg: '#5e5ce6', multi: true, ms: 9000, onClick: () => { setExpanded(true, 'home'); select('cal'); } });
  }

  // ── 「AI」页最上面的灵动岛 AI 卡片：选服务商、填 Key（以及接口地址 / 模型）、测试、开关每日简报 / 休息时解乏，还能马上试一下 ──
  const MM = { st: null, msg: '', busy: '', pick: false, adv: false };
  const AI_ORB = () => `<span class="ai-logo ai-orb">${icon('sparkle', 13, 2)}</span>`;
  function mmCard() {
    const s = (state && state.settings) || {};
    const st = MM.st || {};
    const name = st.name || 'MiniMax';
    const showAdv = MM.adv || st.needBase || st.needModel;
    const card = el('div', 'hub-card ai-card mm-card');
    card.innerHTML = `<div class="hub-h">${AI_ORB()}灵动岛 AI<button class="ai-prov${MM.pick ? ' open' : ''}" data-a="pick" title="换服务商">${esc(name)}${icon('chevD', 10, 2.2)}</button><span class="sp"></span>
        <span class="hlab">每日简报</span><div class="hsw${s.aiBrief !== false ? ' on' : ''}" data-k="aiBrief"></div>
        <span class="hlab" style="margin-left:10px">休息时解乏</span><div class="hsw${s.aiRelief !== false ? ' on' : ''}" data-k="aiRelief"></div></div>
      ${MM.pick ? `<div class="ai-provs">${(st.providers || []).map((p) => `<button class="ai-pv${p.id === st.provider ? ' on' : ''}" data-pv="${esc(p.id)}">${esc(p.name)}${p.has ? '<i></i>' : ''}</button>`).join('')}</div>` : ''}
      <div class="hlab" style="white-space:normal;line-height:1.55">每天第一次用电脑时，用一两句话说今天的天气、日程和待办；番茄钟专注结束休息时，给一句轻松的话或一个小拉伸动作。用你自己的 ${esc(name)} API Key，加密存在这台电脑上。</div>
      <div class="hrow" style="gap:6px">
        <input class="hin" data-k="key" type="password" spellcheck="false" autocomplete="off" style="flex:1" placeholder="${st.hasKey ? `已保存（${esc(st.masked)}），要换就粘贴新的` : `在这里粘贴 ${esc(name)} 的 API Key`}" />
        <button class="hb blue" data-a="save">保存</button>
        <button class="hb ghost" data-a="test"${st.hasKey ? '' : ' disabled'}>测试</button>
      </div>
      ${showAdv ? `<div class="hrow" style="gap:6px">
        <input class="hin" data-k="base" type="text" spellcheck="false" autocomplete="off" style="flex:1.4" value="${esc(st.base || '')}" placeholder="${st.needBase ? '接口地址（必填，OpenAI 兼容，一般以 /v1 结尾）' : `接口地址（默认 ${esc(st.defaultBase || '')}）`}" />
        <input class="hin" data-k="model" type="text" spellcheck="false" autocomplete="off" style="flex:1" value="${esc(st.userModel || '')}" placeholder="${st.needModel ? '模型 / 接入点（必填）' : `模型（留空自动${st.model ? `：${esc(st.model)}` : ''}）`}" />
        <button class="hb ghost" data-a="cfg">保存</button>
      </div>` : ''}
      <div class="hrow" style="gap:6px">
        <button class="hb ghost" data-a="brief"${st.hasKey ? '' : ' disabled'}>${MM.busy === 'brief' ? '正在写…' : '现在来一份简报'}</button>
        <button class="hb ghost" data-a="relief"${st.hasKey ? '' : ' disabled'}>${MM.busy === 'relief' ? '正在写…' : '来一句解乏'}</button>
        <span class="sp"></span>
        ${showAdv && !(st.needBase || st.needModel) ? '<button class="hb ghost" data-a="adv">收起</button>' : !showAdv ? '<button class="hb ghost" data-a="adv">接口地址 / 模型</button>' : ''}
        ${!st.hasKey && st.keyUrl ? '<button class="hb ghost" data-a="get">没有 Key？去创建</button>' : ''}
      </div>
      ${MM.msg ? `<div class="ai-foot" style="white-space:normal">${MM.msg}</div>` : ''}`;
    card.querySelectorAll('.hsw[data-k]').forEach((sw) => { sw.onclick = () => { const k = sw.dataset.k; const on = !sw.classList.contains('on'); sw.classList.toggle('on', on); window.macShell.updateSettings({ [k]: on }); }; });
    card.querySelector('[data-a="pick"]').onclick = () => { MM.pick = !MM.pick; renderAi(); };
    card.querySelectorAll('[data-pv]').forEach((b) => {
      b.onclick = async () => {
        MM.st = await window.macShell.hub('assist-config', { provider: b.dataset.pv });
        MM.pick = false; MM.adv = false; MM.msg = '';
        renderAi();
      };
    });
    const adv = card.querySelector('[data-a="adv"]');
    if (adv) adv.onclick = () => { MM.adv = !MM.adv; renderAi(); };
    const cfg = card.querySelector('[data-a="cfg"]');
    if (cfg) {
      const saveCfg = async () => {
        const r = await window.macShell.hub('assist-config', { base: card.querySelector('[data-k="base"]').value, model: card.querySelector('[data-k="model"]').value });
        if (r && r.error) { MM.msg = `<span style="color:#ff6961">${esc(r.error)}</span>`; renderAi(); return; }
        MM.st = r; MM.msg = '已保存，点「测试」看看能不能连上'; renderAi();
      };
      cfg.onclick = saveCfg;
      card.querySelectorAll('[data-k="base"],[data-k="model"]').forEach((x) => x.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveCfg(); }));
    }
    const inp = card.querySelector('[data-k="key"]');
    const saveKey = async () => {
      const v = inp.value.trim();
      if (!v) { inp.focus(); return; }
      MM.st = await window.macShell.hub('assist-key', v);
      MM.msg = '已保存，点「测试」看看能不能连上';
      renderAi();
    };
    card.querySelector('[data-a="save"]').onclick = saveKey;
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveKey(); });
    const run = async (kind) => {
      if (MM.busy) return;
      MM.busy = kind; MM.msg = kind === 'test' ? `正在连接 ${esc((MM.st && MM.st.name) || 'AI 服务')}…` : ''; renderAi();
      let r = null;
      try {
        if (kind === 'test') r = await window.macShell.hub('assist-test');
        else if (kind === 'brief') r = await window.macShell.hub('assist-brief-now', briefCtx());
        else r = await window.macShell.hub('assist-relief-now');
      } catch (e) { r = { ok: false, error: String(e) }; }
      MM.busy = '';
      if (!r || !r.ok) MM.msg = `<span style="color:#ff6961">没成功</span>：${esc((r && r.error) || '未知错误')}`;
      else if (kind === 'test') { MM.msg = `<span style="color:#30d158">连接正常</span> · ${esc(r.model || (MM.st && MM.st.name) || '')} 回复：${esc(r.text)}`; window.macShell.hub('assist-status').then((x) => { MM.st = x || MM.st; }).catch(() => { }); }
      else {
        MM.msg = `<span style="color:#30d158">${kind === 'brief' ? '今日简报' : '解乏'}</span>：${esc(r.text)}`;
        setExpanded(false); // 收起来看灵动岛弹出的样子
        setTimeout(() => (kind === 'brief' ? showBrief(r.text) : showIslandAlert({ source: '休息一下', title: '休息一下', body: r.text, icon: 'sparkle', bg: '#5e5ce6', multi: true })), 450);
      }
      renderAi();
    };
    card.querySelector('[data-a="test"]').onclick = () => run('test');
    card.querySelector('[data-a="brief"]').onclick = () => run('brief');
    card.querySelector('[data-a="relief"]').onclick = () => run('relief');
    const g = card.querySelector('[data-a="get"]');
    if (g) g.onclick = () => { if (MM.st && MM.st.keyUrl) window.macShell.hub('open-url', MM.st.keyUrl); };
    return card;
  }

  // ═════════════ 消息板块：从 Windows 系统通知里读聊天软件的消息（不读聊天窗口），按应用分组，每个应用最近几条 ═════════════
  const CHAT_RE = /(weixin|wechat|微信|\bqq\b|tencent\.qq|\btim\b|wxwork|企业微信|feishu|lark|飞书|dingtalk|钉钉|teams|telegram|slack|discord|whatsapp|\bline\b|signal|skype|messenger|kakao)/i;
  const CHAT_STYLE = [[/weixin|wechat|微信/i, '微信', '#07c160'], [/wxwork|企业微信/i, '企业微信', '#2f7ff5'], [/\bqq\b|tencent\.qq|\btim\b/i, 'QQ', '#12b7f5'], [/feishu|lark|飞书/i, '飞书', '#3370ff'], [/dingtalk|钉钉/i, '钉钉', '#1677ff'], [/teams/i, 'Teams', '#5b5fc7'], [/telegram/i, 'Telegram', '#2aabee'], [/slack/i, 'Slack', '#611f69'], [/discord/i, 'Discord', '#5865f2'], [/whatsapp/i, 'WhatsApp', '#25d366']];
  const MB = { byApp: new Map(), lastContent: new Map() }; // 应用名 -> { info, items, iconPath, unseen }
  function chatInfo(n) {
    const k = `${n.source || ''} ${n.aumid || ''}`;
    if (!CHAT_RE.test(k)) return null;
    const st = CHAT_STYLE.find(([re]) => re.test(k));
    return st ? { name: st[1], c: st[2] } : { name: n.source || '消息', c: '#34c759' };
  }
  function mbAdd(n, fresh) {
    const ci = chatInfo(n);
    if (!ci) return null;
    let g = MB.byApp.get(ci.name);
    if (!g) { g = { info: ci, items: [], iconPath: '', unseen: 0 }; MB.byApp.set(ci.name, g); }
    if (n.iconPath) g.iconPath = n.iconPath;
    if (!g.items.some((x) => x.id === n.id)) {
      g.items.push(n);
      g.items.sort((a, b) => (b.time || 0) - (a.time || 0));
      if (g.items.length > 20) g.items.length = 20;
      if (fresh) g.unseen += 1;
    }
    return g;
  }
  // 主进程推来的整份系统通知（打开时有历史）
  function onWinNotifList(list) {
    (Array.isArray(list) ? list : []).forEach((n) => mbAdd(n, false));
    if (visible('msg')) renderMsgBoard();
  }
  // 新来的一条：聊天软件的就由灵动岛弹「谁：说了什么」（不再右上角弹横幅，免得同一条出现两次），返回 true
  function onWinNotif(n) {
    if (!n || n.update) return false;
    const g = mbAdd(n, true);
    if (!g) return false;
    MB.lastContent.set(g.info.name, Date.now());
    renderBadges();
    if (visible('msg')) { g.unseen = 0; renderMsgBoard(); renderBadges(); }
    const appKey = (MSG_APPS.find((a) => a.name === g.info.name) || {}).key;
    if (!msgPrefs().on || (appKey && msgPrefs()[appKey] === false)) return false;
    if (typeof IS_SECONDARY !== 'undefined' && IS_SECONDARY) return false;
    const pic = n.avatarPath || n.iconPath || g.iconPath;
    const body = String(n.body || '').replace(/\s+/g, ' ').trim() || '新消息';
    showIslandAlert({ source: g.info.name, title: n.title || g.info.name, body, icon: 'chat', bg: g.info.c, thumb: pic ? window.macShell.fileUrl(pic) : '', acc: g.info.name, multi: body.length > 22, ms: body.length > 22 ? 6000 : 0, onClick: () => mbOpen(g, n) });
    return true;
  }
  function mbOpen(g, n) {
    g.unseen = 0;
    renderBadges();
    if (expanded) setExpanded(false);
    // 点系统通知本身（应用会打开对应的会话）；不行就打开应用
    if (n && n.wn && typeof openAlert === 'function') { openAlert(n); return; }
    const u = msgList().find((x) => x.app.name === g.info.name);
    if (u) msgOpen(u);
  }
  function renderMsgBoard() {
    const p = H.pages.msg;
    if (!p) return;
    p.innerHTML = '';
    p.className = 'hub-page on msg-wrap';
    MB.byApp.forEach((g) => { g.unseen = 0; });
    renderBadges();
    const groups = [...MB.byApp.values()].sort((a, b) => ((b.items[0] || {}).time || 0) - ((a.items[0] || {}).time || 0));
    const flashing = msgList().filter((u) => !MB.byApp.has(u.app.name));
    const grid = el('div', 'msg-grid hub-scroll');
    for (const g of groups) {
      const card = el('div', 'hub-card msg-card');
      const ic = g.iconPath ? `<img src="${window.macShell.fileUrl(g.iconPath)}" alt="" draggable="false" />` : `<span class="msg-ic" style="background:${g.info.c}">${icon('chat', 13, 2)}</span>`;
      card.innerHTML = `<div class="hub-h"><span class="msg-app">${ic}</span>${esc(g.info.name)}<span class="sub">${g.items.length} 条</span><span class="sp"></span><button class="hb ghost" data-a="open" style="height:20px;font-size:11px">打开</button></div>
        <div class="msg-items">${g.items.slice(0, 4).map((n, i) => `<div class="msg-item" data-i="${i}"><div class="msg-top"><b>${esc(n.title || g.info.name)}</b><span>${esc(relTime(n.time))}</span></div><div class="msg-body">${esc(String(n.body || '').replace(/\s+/g, ' ').trim() || '新消息')}</div></div>`).join('')}</div>`;
      card.querySelector('[data-a="open"]').onclick = () => mbOpen(g, g.items[0]);
      card.querySelectorAll('.msg-item').forEach((it) => { it.onclick = () => mbOpen(g, g.items[Number(it.dataset.i)]); });
      grid.appendChild(card);
    }
    for (const u of flashing) {
      const card = el('div', 'hub-card msg-card');
      card.innerHTML = `<div class="hub-h"><span class="msg-app">${msgIconHtml(u, 18)}</span>${esc(msgLabel(u))}<span class="sp"></span><button class="hb ghost" data-a="open" style="height:20px;font-size:11px">打开</button></div>
        <div class="hub-empty" style="padding:10px 0;text-align:left">有新消息<br><span style="font-size:11px">它没有发 Windows 通知，看不到内容（MacGlass 不读聊天窗口）</span></div>`;
      card.querySelector('[data-a="open"]').onclick = () => msgOpen(u);
      grid.appendChild(card);
    }
    if (!groups.length && !flashing.length) {
      grid.appendChild(el('div', 'hub-card msg-card msg-empty', `<div class="hub-empty">还没有消息<br><span style="font-size:11px;line-height:1.6">微信、QQ、飞书等来消息时，最新几条会按应用列在这里。<br>内容来自 Windows 系统通知，MacGlass 不读聊天窗口；<br>软件没有发系统通知时（比如关掉了桌面通知），只会提示「有新消息」。</span></div>`));
    }
    p.appendChild(grid);
  }

  // ═════════════ 消息提醒（微信 / QQ / 企业微信 / 飞书 / 钉钉） ═════════════
  // 不读聊天内容：托盘图标在闪（每一帧都经过 MacGlass 的托盘宿主）或者窗口在闪任务栏按钮（HSHELL_FLASH）就算有新消息；
  // 打开它的窗口（成了前台）或者托盘图标不闪了就算看过了。微信多开按进程分开。
  const MSG_APPS = [
    { key: 'weixin', name: '微信', re: /^(weixin|wechat)$/i, c: '#07c160' },
    { key: 'qq', name: 'QQ', re: /^qq$/i, c: '#12b7f5' },
    { key: 'wxwork', name: '企业微信', re: /^wxwork$/i, c: '#2f7ff5' },
    { key: 'feishu', name: '飞书', re: /^(feishu|lark)$/i, c: '#3370ff' },
    { key: 'dingtalk', name: '钉钉', re: /^dingtalk$/i, c: '#1677ff' },
  ];
  const M = { tray: new Map(), unread: new Map(), timer: 0, icons: [] };
  function msgApp(proc) { return MSG_APPS.find((a) => a.re.test(String(proc || '').replace(/\.exe$/i, ''))) || null; }
  function msgPrefs() { return { ...((H.data.prefs || {}).msg || {}), on: typeof islOpt === 'function' ? islOpt('islandMsgHint') : true }; }
  function msgList() {
    return [...M.unread.values()].sort((a, b) => a.since - b.since);
  }
  function msgTrayIcon(u) {
    const ic = (M.icons || []).find((i) => i && (i.id === u.trayId || (u.pid && i.pid === u.pid && msgApp(i.processName))));
    return ic || null;
  }
  function msgIconHtml(u, size) {
    const ic = M.icons.find((i) => i && i.pid === u.pid && i.png && msgApp(i.processName)) || null;
    const png = (ic && M.tray.get(ic.id) && M.tray.get(ic.id).restPng) || (ic && ic.png) || '';
    if (png) return `<img src="${png}" width="${size}" height="${size}" alt="" draggable="false" style="border-radius:${Math.round(size / 4.5)}px" />`;
    return `<span style="width:${size}px;height:${size}px;border-radius:${Math.round(size / 4)}px;background:${u.app.c};display:grid;place-items:center;color:#fff;font-size:${Math.round(size * 0.5)}px;font-weight:700">${esc(u.app.name.slice(0, 1))}</span>`;
  }
  function msgLabel(u) {
    const same = msgList().filter((x) => x.app.key === u.app.key);
    if (same.length < 2) return u.app.name;
    return `${u.app.name} ${same.indexOf(u) + 1}`;
  }
  function msgMark(app, pid, info) {
    if (!msgPrefs().on || (msgPrefs()[app.key] === false)) return;
    const k = `${app.key}:${pid}`;
    const had = M.unread.get(k);
    if (had) { Object.assign(had, info); return; }
    const u = { key: k, app, pid, since: Date.now(), ...info };
    M.unread.set(k, u);
    msgChanged();
    if (typeof IS_SECONDARY !== 'undefined' && IS_SECONDARY) return;
    // 同一条消息常常既有系统通知（带内容）又让托盘图标闪：等一下，带内容的已经弹过就不再弹「有新消息」
    const shownContent = () => Date.now() - (MB.lastContent.get(app.name) || 0) < 5000;
    if (shownContent()) return;
    // 这个应用发过带内容的系统通知（QQ、飞书…打开了系统通知）：多等一会儿，内容常常比托盘闪烁晚到一两秒，到了就只弹内容
    const sendsContent = MB.byApp.has(app.name);
    setTimeout(() => { if (!shownContent() && M.unread.has(k)) msgAlertPlain(app, u); }, sendsContent ? 2600 : 1200);
  }
  function msgAlertPlain(app, u) {
    showIslandAlert({ source: app.name, title: msgLabel(u), body: '有新消息', icon: 'chat', bg: app.c, acc: '点按打开', thumb: (() => { const ic = msgTrayIcon(u); const t = ic && M.tray.get(ic.id); return (t && t.restPng) || '' ; })(), onClick: () => msgOpen(u) });
  }
  function msgClear(k) { if (M.unread.delete(k)) msgChanged(); }
  function msgChanged() {
    clearInterval(M.timer);
    M.timer = M.unread.size ? setInterval(msgSweep, 1000) : 0;
    renderMsgChips();
    try { updateIslandLive(); } catch { }
  }
  // 托盘图标：一段时间里图片变了好几次 = 在闪
  function msgOnTrayIcons(icons) {
    M.icons = Array.isArray(icons) ? icons : [];
    const now = Date.now();
    const seen = new Set();
    for (const ic of M.icons) {
      const app = ic && msgApp(ic.processName);
      if (!app) continue;
      seen.add(ic.id);
      let t = M.tray.get(ic.id);
      if (!t) { M.tray.set(ic.id, { png: ic.png, restPng: ic.png, changes: [], lastChange: 0 }); continue; }
      if (t.png === ic.png) continue;
      t.png = ic.png;
      t.lastChange = now;
      t.changes = t.changes.filter((x) => now - x < 4000);
      t.changes.push(now);
      if (t.changes.length >= 3) msgMark(app, ic.pid, { trayId: ic.id, src: 'tray' });
    }
    for (const id of [...M.tray.keys()]) if (!seen.has(id)) M.tray.delete(id);
  }
  function msgOnFlash(m) {
    M.flashLog = [...(M.flashLog || []).slice(-19), { ...m, at: Date.now() }];
    if (!m || m.event !== 'flash') return;
    const app = msgApp(m && m.processName);
    if (!app) return;
    msgMark(app, Number(m.pid) || 0, { hwnd: String(m.hwnd || ''), src: 'flash' });
  }
  function msgSweep() {
    const now = Date.now();
    const fg = (typeof fgInfo === 'function' && String(fgInfo().fgHwnd || '')) || '';
    const fgWin = (typeof openWindows !== 'undefined' ? openWindows : []).find((w) => String(w.hwnd) === fg);
    for (const u of msgList()) {
      // 它的窗口到了前台：看过了
      if (fg && (fg === u.hwnd || (fgWin && Number(fgWin.pid) === u.pid))) { msgClear(u.key); continue; }
      if (u.src === 'tray') {
        // 托盘图标 3 秒没再变：不闪了（在别处看过了）；记下它平时的样子
        const t = M.tray.get(u.trayId);
        if (!t) { msgClear(u.key); continue; }
        if (now - t.lastChange > 3000) { t.restPng = t.png; msgClear(u.key); }
      }
    }
  }
  function msgOpen(u) {
    msgClear(u.key);
    if (expanded) setExpanded(false);
    if (u.hwnd) { window.macShell.focusWindow(u.hwnd); return; }
    const ic = msgTrayIcon(u);
    if (!ic) return;
    const el = document.querySelector(`.mb-tray-icon[data-id="${CSS.escape(String(ic.id))}"]`) || document.getElementById('mb-tray-toggle');
    if (typeof pressTray === 'function') pressTray(ic, el, 'left');
  }
  function renderMsgChips() {
    const box = document.getElementById('hub-msg');
    if (!box) return;
    const list = msgList();
    box.innerHTML = '';
    box.classList.toggle('on', list.length > 0);
    list.forEach((u) => {
      const b = el('span', 'hub-msg-chip', `${msgIconHtml(u, 18)}<i></i>`);
      b.title = `${msgLabel(u)} · 有新消息（点按打开）`;
      b.addEventListener('click', (e) => { e.stopPropagation(); msgOpen(u); });
      box.appendChild(b);
    });
  }

  // ═════════════ 大写锁定 / 输入法 / 网络 ═════════════
  function hint(a) {
    if (typeof IS_SECONDARY !== 'undefined' && IS_SECONDARY) return;
    if (typeof islShowAlert === 'function') islShowAlert({ hud: 'media', ...a });
  }
  function onKeyState(m) {
    if (!m || !islOpt('islandKeyHint')) return;
    if (m.event === 'caps') hint({ key: 'caps', icon: 'capslock', label: '大写锁定', text: m.on ? '已打开' : '已关闭' });
    else if (m.event === 'ime') {
      const mode = String(m.mode || '');
      const txt = mode === 'zh' ? '中文' : mode === 'en' ? '英文' : mode === 'kbd:0409' ? 'ABC' : mode.startsWith('kbd:') ? '其他键盘' : '';
      if (txt) hint({ key: 'ime', icon: 'keyboard', label: '输入法', text: txt });
    }
  }
  function onNet(m) {
    if (!m || !islOpt('islandNetHint')) return;
    if (m.online) showIslandAlert({ source: '网络', title: m.ssid ? `已连接「${m.ssid}」` : '网络已连接', body: '', icon: 'wifi', bg: '#0a84ff' });
    else showIslandAlert({ source: '网络', title: '网络已断开', body: '检查一下 Wi-Fi 或网线', icon: 'wifiSlash', bg: '#8e8e93' });
  }

  // ═════════════ 对外 ═════════════
  async function init() {
    if (H.ready) return;
    Object.assign(ICON_PATHS, HUB_ICONS);
    buildShell();
    try { H.data = (await window.macShell.hub('load')) || {}; } catch { H.data = {}; }
    try { H.clips = (await window.macShell.hub('clip-list')) || []; } catch { H.clips = []; }
    if (window.macShell.onHubFlash) window.macShell.onHubFlash(msgOnFlash);
    if (window.macShell.onHubMail) window.macShell.onHubMail(mailOnList);
    if (window.macShell.onHubCalsync) window.macShell.onHubCalsync(calOnSync);
    window.macShell.hub('cal-state').then(calOnSync).catch(() => { });
    if (window.macShell.onHubMailNew) window.macShell.onHubMailNew(mailOnNew);
    mailLoad().then(renderBadges);
    if (window.macShell.onHubKey) window.macShell.onHubKey(onKeyState);
    // 设置页改了专注 / 喝水 / 天气：跟着变（计时没在走时专注时长马上生效）
    if (window.macShell.onHubData) {
      window.macShell.onHubData((m) => {
        if (!m || !m.key) return;
        H.data[m.key] = m.value;
        if (m.key === 'focus' && !H.focus.running) fSetMode(H.focus.mode, false);
        if (m.key === 'weather') loadWeather(true);
        if (visible(H.tab)) select(H.tab);
      });
    }
    if (window.macShell.onHubNet) window.macShell.onHubNet(onNet);
    if (window.macShell.onHubClip) window.macShell.onHubClip((list) => { H.clips = list || []; if (visible('files')) { const l = document.querySelector('#hub-files .clip-card .hub-scroll'); if (l) { const cc = document.querySelector('#hub-files .clip-card [data-a="clear"]'); if (!cc && H.clips.length) renderFiles(); else paintClips(l); } } });
    const s = fset();
    H.focus.total = s.focusMin * 60;
    H.focus.remain = H.focus.total;
    syncIsland();
    H.tab = (H.data.prefs && H.data.prefs.lastTab) || 'cal';
    if (!H.pages[H.tab]) H.tab = 'cal';
    H.lastWaterAlert = Date.now(); // 喝水提醒：开机 / 启动后满一个间隔才第一次提醒
    H.ready = true;
    // 每日简报（AI，设置里可关）：每天第一次用电脑（早上 6 点以后）时，灵动岛用一两句话说今天的天气、日程和待办
    const briefTick = async () => {
      try {
        if (!(await window.macShell.hub('assist-brief-due'))) return;
        const r = await window.macShell.hub('assist-brief', briefCtx());
        if (r && r.ok && r.text) showBrief(r.text);
      } catch { }
    };
    setTimeout(() => { loadWeather(false); setTimeout(briefTick, 6000); }, 8000);
    setInterval(briefTick, 2 * 60 * 1000);
    // 后台先读一次系统数据（CPU 要两次采样才有数），第一次点开「系统」页就有内容，不用等
    // 启动后读系统数据的后台进程可能还没好：没读到就每 3 秒再试，最多 10 次；CPU 要隔一会儿再读一次才准
    let warm = 0;
    const warmUp = async () => {
      await pollPerf();
      if (H.sys.perf) { setTimeout(pollPerf, 1600); if (!H.sys.bt) pollBt(false); return; }
      if (++warm < 10) setTimeout(warmUp, 3000);
    };
    setTimeout(warmUp, 4000);
    select(H.tab);
    renderBadges();
    setInterval(checkReminders, 15000);
    setTimeout(checkReminders, 4000);
    // 跨过零点：日历的「今天」、待办分组跟着换
    let day = ymd(new Date());
    setInterval(() => { const d = ymd(new Date()); if (d !== day) { day = d; renderBadges(); if (expanded) render(H.tab); } }, 60000);
  }
  function onOpen() {
    if (!H.ready) return;
    render(H.tab);
    renderNp();
    syncPolling();
  }
  function onClose() { syncPolling(); }
  function onState() {
    if (!H.ready) return;
    renderBadges();
    if (!expanded || ISL.view !== 'home') return;
    if (H.tab === 'todo') {
      // 正在编辑某一项（输入框有焦点）时不整页重画，免得打字被打断
      const a = document.activeElement;
      if (a && a.closest && a.closest('.td-edit')) return;
      renderTodo();
    } else if (H.tab === 'cal' && !H.cal.form) renderCal();
    else if (H.tab === 'files') renderFiles();
  }
  window.Hub = {
    init, select, onOpen, onClose, onState, onMedia: renderNp, onWinNotif, onWinNotifList, focusToggle: fToggle, focusReset: fReset, tab: () => H.tab, debug: () => H,
    // 消息提醒：menubar.js 收到托盘图标时调；island.js 拿未读列表画紧凑态
    onTrayIcons: msgOnTrayIcons, unread: msgList, openMsg: msgOpen, msgIcon: msgIconHtml, msgLabel, msgDebug: () => M,
  };
})();
