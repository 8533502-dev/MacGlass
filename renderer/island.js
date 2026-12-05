// ───────────── 灵动岛：照 iPhone 灵动岛做 ─────────────
// 状态：空闲（小刘海）→ 紧凑（一个活动：左右两侧）→ 最小（两个活动：第二个分出去成小圆）→ 展开（点按）；
// 提示（AI 通知 / 下载完成 / 已拷贝）和 HUD（音量 / 亮度 / 媒体键）会临时长大，几秒后弹回去，展开时排队。
// 形状只动 #island 一个元素的 --iw / --ih / --ir，过渡曲线是按弹簧算出来的 linear()；内容层按最终尺寸排好，只淡入淡出。
// 本文件在 menubar.js 之前加载，只定义函数和状态；menubar.js 末尾调 islandSetup()。
// 用到 menubar.js 的全局：island、islandAnchor、expanded、state、lastNowPlaying、currentLyrics、icon、escapeHtml、ICON_PATHS、
// alertLook、pushTopRightToast、updatePointerPassThrough、showOsdFromMediaKey、IS_SECONDARY 以及各弹窗的开关函数。

let POMO_FULL = 25 * 60; // 专注 / 休息的总时长，由 island-hub.js 的专注页设置
let pomoSeconds = POMO_FULL;
let pomoRunning = false;
let pomoInterval = null;

const ISL = {
  ready: false,
  mode: 'idle', // idle | compact | alert | hud | drag | expanded
  view: 'home', // 展开时：music | timer | home
  hover: false,
  acts: [], // 当前活动，按优先级
  alert: null, // 正在显示的提示 / HUD
  queue: [],
  alertTimer: 0,
  geo: null,
  viewH: {},
  privacy: { mic: false, cam: false },
  dragging: false,
  entered: false,
  openedAt: 0,
  leaveTimer: 0,
  tick: 0,
  npAt: 0,
  artKey: '',
  compactKey: '',
  minimalKey: '',
  debugShelf: null,
  motion: null,
  bar: 24,
  prevFg: '',
  reserve: null,
  noRefocus: false,
};

// ───── 弹簧 → CSS linear() 曲线 ─────
// response：周期（秒），damping：阻尼比（<1 会过冲一点）。返回 { ease, dur(ms) }
function islSpring(response, damping) {
  const w0 = (2 * Math.PI) / response;
  const z = damping;
  const x = (t) => {
    if (z < 1) {
      const wd = w0 * Math.sqrt(1 - z * z);
      return 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + ((z * w0) / wd) * Math.sin(wd * t));
    }
    return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  };
  let settle = 0;
  for (let t = 0; t < 2; t += 1 / 240) if (Math.abs(1 - x(t)) > 0.002) settle = t;
  const dur = Math.round((settle + 1 / 240) * 1000);
  const n = Math.max(24, Math.min(80, Math.round(dur / 9)));
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(i === n ? '1' : x((dur / 1000) * (i / n)).toFixed(4));
  return { ease: `linear(${pts.join(', ')})`, dur };
}
function islBuildMotion() {
  const reduce = typeof reducedMotion === 'function' && reducedMotion();
  const hasLinear = window.CSS && CSS.supports && CSS.supports('transition-timing-function', 'linear(0, 0.5, 1)');
  if (reduce) {
    const m = { ease: 'ease', dur: 160 };
    return { open: m, close: m, hover: m, swap: m, reduce: true };
  }
  if (!hasLinear) {
    return {
      open: { ease: 'cubic-bezier(0.3, 1.25, 0.4, 1)', dur: 520 },
      close: { ease: 'cubic-bezier(0.25, 1, 0.4, 1)', dur: 340 },
      hover: { ease: 'cubic-bezier(0.3, 1.3, 0.5, 1)', dur: 420 },
      swap: { ease: 'cubic-bezier(0.3, 1.15, 0.4, 1)', dur: 460 },
    };
  }
  return {
    open: islSpring(0.46, 0.74), // 展开：略过冲，约 0.5 秒稳住
    close: islSpring(0.3, 0.95), // 收起：快，几乎不过冲
    hover: islSpring(0.36, 0.62), // 悬停鼓起：软弹
    swap: islSpring(0.42, 0.82), // 展开页之间切换
  };
}

// ───── 小工具 ─────
const $isl = (id) => document.getElementById(id);
function islFmt(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(sec / 60);
  const s = String(sec % 60).padStart(2, '0');
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
// 音乐（网易云、QQ 音乐、Spotify…）才有封面卡片、歌词、展开的播放页；抖音、B 站、浏览器视频这类不算（主进程给 np.kind）
function islHasMusic() {
  const np = lastNowPlaying;
  return Boolean(np && np.hasSession && np.title && np.kind !== 'video');
}
// 视频来源：在前台（正在看）时灵动岛什么都不显示；切到后台还在出声时只显示应用图标 + 一条细声波，点一下回到它（和 iPhone 一样）
function islMediaSrcWin() {
  const np = lastNowPlaying || {};
  const base = String(np.srcBase || '');
  if (!base) return null;
  const norm = (x) => String(x || '').replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
  const wins = typeof openWindows !== 'undefined' ? openWindows : [];
  return wins.find((w) => norm(w.processName) === base || norm(w.exePath) === base) || null;
}
function islSrcFront() {
  const np = lastNowPlaying || {};
  const base = String(np.srcBase || '');
  if (!base) return false;
  const norm = (x) => String(x || '').replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
  const wins = typeof openWindows !== 'undefined' ? openWindows : [];
  const fw = wins.find((w) => w.isForeground);
  const fgPath = typeof lastSysInfo !== 'undefined' && lastSysInfo ? lastSysInfo.foregroundPath : '';
  return norm(fgPath) === base || Boolean(fw && (norm(fw.processName) === base || norm(fw.exePath) === base));
}
function islVideoBg() {
  const np = lastNowPlaying || {};
  return Boolean(np.hasSession && np.kind === 'video' && np.isPlaying && !islSrcFront());
}
function islFocusMediaSrc() {
  const w = islMediaSrcWin();
  if (w && w.hwnd) { window.macShell.focusWindow(w.hwnd); return; }
  const np = lastNowPlaying || {};
  const t = (typeof trayApps !== 'undefined' ? trayApps : []).find((a) => String(a.name || '').replace(/\.exe$/i, '').toLowerCase() === np.srcBase);
  if (t) window.macShell.wakeApp(t.pid, t.name, t.exePath, t.hwnd);
}
function islMediaIconHtml(size) {
  const w = islMediaSrcWin();
  const src = w ? (w.iconDataUrl || (w.iconPath ? window.macShell.fileUrl(w.iconPath) : '')) : '';
  return src ? `<img class="ic-appicon" src="${src}" style="width:${size}px;height:${size}px" alt="" />` : `<span class="ic-glyph">${icon('play', size - 3, 2.1)}</span>`;
}
function islNpPos() {
  const np = lastNowPlaying || {};
  const dur = Number(np.duration) || 0;
  let pos = Number(np.position) || 0;
  if (np.isPlaying && ISL.npAt) pos += (Date.now() - ISL.npAt) / 1000;
  return { pos: dur > 0 ? Math.min(pos, dur) : pos, dur };
}
function islTyping() {
  const a = document.activeElement;
  return Boolean(a && island.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable));
}
function islShelfCount() {
  if (ISL.debugShelf != null) return ISL.debugShelf;
  return ((state && state.shelfFiles) || []).length;
}
function islPomoActive() {
  return pomoRunning || (pomoSeconds > 0 && pomoSeconds < POMO_FULL);
}

// ───── 活动：按优先级排（正在播放的音乐 > 计时 > 暂停的音乐 > 暂存架） ─────
function islComputeActs() {
  const acts = [];
  const music = islHasMusic();
  const playing = music && lastNowPlaying.isPlaying;
  if (playing) acts.push({ kind: 'music', view: 'music' });
  else if (islVideoBg()) acts.push({ kind: 'media', view: 'home' });
  if (islPomoActive()) acts.push({ kind: 'timer', view: 'timer' });
  // 微信 / QQ 等有新消息（island-hub.js 判断）：排在暂停的音乐前面
  const unread = window.Hub && Hub.unread ? Hub.unread() : [];
  if (unread.length) acts.push({ kind: 'msg', view: 'home', n: unread.length, first: unread[unread.length - 1] });
  if (music && !playing) acts.push({ kind: 'music', view: 'music' });
  if (islShelfCount() > 0) acts.push({ kind: 'shelf', view: 'home' });
  return acts;
}

function islDerive() {
  if (expanded) return 'expanded';
  if (ISL.dragging) return 'drag';
  if (ISL.alert) return ISL.alert.hud ? 'hud' : 'alert';
  return ISL.acts.length ? 'compact' : 'idle';
}

// 各状态的尺寸（宽、高、底部圆角）
function islTarget(mode) {
  const bar = ISL.bar;
  const dot = ISL.privacy.mic || ISL.privacy.cam ? 16 : 0;
  let g;
  switch (mode) {
    case 'expanded': {
      const w = { music: 440, timer: 400, home: 780 }[ISL.view] || 440;
      const r = { music: 38, timer: 34, home: 40 }[ISL.view] || 36;
      return { w, h: ISL.viewH[ISL.view] || 180, r };
    }
    case 'alert': return ISL.alert && ISL.alert.multi ? { w: 400, h: 84, r: 28 } : { w: 380, h: 64, r: 24 }; // multi：正文两行（每日简报这类）
    case 'hud': return { w: 320, h: bar + 8, r: 16 };
    case 'drag': return { w: 400, h: 108, r: 30 };
    case 'compact': g = { w: 268 + dot, h: bar, r: 11 }; break;
    default: g = { w: 200 + dot, h: bar, r: 10 };
  }
  // 悬停：轻轻鼓起 ~5%
  if (ISL.hover) g = { w: Math.round(g.w * 1.05), h: bar + 2, r: g.r + 2 };
  return g;
}

// 托盘图标最多排到哪：按「静止」时的宽度算（不跟着悬停 / 提示变），再留出最小圆的位置
function islandReserve() {
  const dot = ISL.privacy.mic || ISL.privacy.cam ? 16 : 0;
  const w = (ISL.acts.length ? 268 : 200) + dot;
  return (w * 1.05) / 2 + (ISL.acts.length > 1 ? 36 : 0);
}

// ───── 渲染：算出状态 → 切内容层 → 改形状 ─────
function islRender(reason) {
  if (!ISL.ready) return;
  const prevMode = ISL.mode;
  ISL.acts = islComputeActs();
  const mode = islDerive();
  ISL.mode = mode;

  // 展开页的高度：内容层按最终宽度排好版，量一次（不在动画里量）
  if (mode === 'expanded' && ISL.view !== 'home') {
    const el = $isl(ISL.view === 'timer' ? 'isl-timer' : 'isl-music');
    ISL.viewH[ISL.view] = Math.ceil(el.offsetHeight);
  } else if (mode === 'expanded') {
    ISL.viewH.home = $isl('isl-home').offsetHeight || 470;
  }

  const g = islTarget(mode);
  const prev = ISL.geo || g;
  const grow = g.w * g.h > prev.w * prev.h + 4;
  let kind = reason === 'hover' ? 'hover' : grow ? 'open' : 'close';
  if (prevMode === 'expanded' && mode === 'expanded') kind = 'swap';
  const m = ISL.motion[kind];
  const s = island.style;
  s.setProperty('--isl-ease', m.ease);
  s.setProperty('--isl-dur', `${m.dur}ms`);
  // 收起：内容先淡出，形状晚一点点再缩；新内容等形状缩得差不多再出来
  const closing = kind === 'close' && prevMode !== mode;
  s.setProperty('--isl-geo-delay', closing ? '55ms' : '0ms');
  s.setProperty('--isl-in-delay', closing ? '170ms' : kind === 'swap' ? '60ms' : '80ms');
  if (reason !== 'hover' || prevMode !== mode) islSetViews(mode);
  s.setProperty('--iw', `${g.w}px`);
  s.setProperty('--ih', `${g.h}px`);
  s.setProperty('--ir', `${g.r}px`);
  ISL.geo = g;

  const area = g.w * g.h;
  const idleArea = 200 * ISL.bar;
  island.classList.toggle('big', area > idleArea * 1.6 && mode !== 'expanded' && mode !== 'drag');
  island.classList.toggle('huge', mode === 'expanded' || mode === 'drag');
  const dotOn = (ISL.privacy.mic || ISL.privacy.cam) && (mode === 'idle' || mode === 'compact');
  island.classList.toggle('has-dot', dotOn);
  $isl('isl-dot').classList.toggle('cam', ISL.privacy.cam);
  // 全屏时菜单栏收着：提示 / 展开时灵动岛自己垂下来
  islandAnchor.classList.toggle('peek', mode === 'alert' || mode === 'hud' || mode === 'expanded' || mode === 'drag');
  islandAnchor.classList.toggle('np-playing', Boolean((islHasMusic() || islVideoBg()) && lastNowPlaying.isPlaying));

  islRenderCompact();
  islRenderMinimal(mode === 'compact' ? ISL.acts[1] : null);
  const reserve = Math.round(islandReserve());
  if (reserve !== ISL.reserve) {
    const first = ISL.reserve == null;
    ISL.reserve = reserve;
    if (!first && typeof renderTrayApps === 'function') {
      lastTrayFingerprint = '';
      renderTrayApps();
    }
  }
}

function islSetViews(mode) {
  const on = {
    'isl-compact': mode === 'compact',
    'isl-alert': mode === 'alert',
    'isl-hud': mode === 'hud',
    'isl-drag': mode === 'drag',
    'isl-music': mode === 'expanded' && ISL.view === 'music',
    'isl-timer': mode === 'expanded' && ISL.view === 'timer',
    'isl-home': mode === 'expanded' && ISL.view === 'home',
  };
  for (const [id, v] of Object.entries(on)) $isl(id).classList.toggle('on', v);
}

// ───── 紧凑态的左右两侧 ─────
function islArtHtml(cls, size) {
  const np = lastNowPlaying || {};
  if (np.thumbnailPath) return `<img class="${cls}" src="${escapeHtml(window.macShell.fileUrl(np.thumbnailPath))}" alt="" draggable="false" />`;
  return `<span class="${cls} ph">${icon('music', size, 2)}</span>`;
}
const WAVE_HTML = '<span class="isl-wave"><i></i><i></i><i></i><i></i><i></i></span>';
// 有未读消息的应用（同一个应用多开只算一个），最新的在前
function islMsgApps() {
  const list = window.Hub && Hub.unread ? Hub.unread() : [];
  const out = [];
  for (const u of [...list].reverse()) if (!out.some((x) => x.app.key === u.app.key)) out.push(u);
  return out;
}
function islRenderCompact() {
  const a = ISL.acts[0];
  const np = lastNowPlaying || {};
  const key = a ? `${a.kind}|${a.kind === 'music' ? np.thumbnailPath : ''}|${a.kind === 'media' ? np.srcBase : ''}|${a.kind === 'shelf' ? islShelfCount() : ''}|${a.kind === 'msg' ? `${a.n}:${a.first.key}:${islMsgApps().map((u) => u.key).join(',')}` : ''}` : '';
  if (key !== ISL.compactKey) {
    ISL.compactKey = key;
    const lead = $isl('ic-lead');
    const trail = $isl('ic-trail');
    if (!a) { lead.innerHTML = ''; trail.innerHTML = ''; }
    else if (a.kind === 'music') {
      lead.innerHTML = islArtHtml('ic-art', 11);
      trail.innerHTML = WAVE_HTML;
    } else if (a.kind === 'media') {
      lead.innerHTML = islMediaIconHtml(18);
      trail.innerHTML = WAVE_HTML.replace('isl-wave', 'isl-wave thin');
    } else if (a.kind === 'timer') {
      lead.innerHTML = `<span class="ic-glyph orange">${icon('timer', 15, 2.1)}</span>`;
      trail.innerHTML = '<span class="ic-time" id="ic-time"></span>';
    } else if (a.kind === 'msg') {
      // 有未读的应用各一个小图标（微信、QQ、飞书…，最新的在最前，最多 3 个）；右边是最新那个的名字
      const apps = islMsgApps();
      lead.innerHTML = `<span class="ic-msgstack">${apps.slice(0, 3).map((u, i) => `<span class="ic-msgic" style="z-index:${3 - i}">${Hub.msgIcon(u, 16)}</span>`).join('')}</span>`;
      trail.innerHTML = `<span class="ic-msgtxt">${escapeHtml(Hub.msgLabel(a.first))}<i>${apps.length > 1 ? apps.length : ''}</i></span>`;
    } else {
      lead.innerHTML = `<span class="ic-glyph">${icon('tray', 15, 1.9)}</span>`;
      trail.innerHTML = `<span class="ic-badge">${islShelfCount()}</span>`;
    }
  }
  const t = $isl('ic-time');
  if (t) {
    const txt = islFmt(pomoSeconds);
    if (t.textContent !== txt) t.textContent = txt;
    t.classList.toggle('paused', !pomoRunning);
  }
}

// ───── 最小：第二个活动的小圆 ─────
function islRenderMinimal(a) {
  const el = $isl('island-minimal');
  const m = ISL.motion.open;
  el.style.setProperty('--isl-min-ease', m.ease);
  el.style.setProperty('--isl-min-dur', `${m.dur}ms`);
  const np = lastNowPlaying || {};
  const key = a ? `${a.kind}|${np.thumbnailPath || ''}|${islShelfCount()}|${a.kind === 'msg' ? a.first.key : ''}` : '';
  if (key !== ISL.minimalKey) {
    ISL.minimalKey = key;
    if (!a) el.innerHTML = '';
    else if (a.kind === 'music') el.innerHTML = np.thumbnailPath ? islArtHtml('', 11) : `<span style="color:rgb(var(--art-rgb))">${icon('music', 12, 2.1)}</span>`;
    else if (a.kind === 'media') el.innerHTML = islMediaIconHtml(14);
    else if (a.kind === 'timer') el.innerHTML = `<svg class="ring" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8.4" fill="none" stroke="rgba(255,159,10,0.28)" stroke-width="2.2"/><circle id="min-ring" cx="10" cy="10" r="8.4" fill="none" stroke="#ff9f0a" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="52.8" stroke-dashoffset="0"/></svg><span style="color:#ff9f0a;display:grid">${icon('timer', 10, 2.4)}</span>`;
    else if (a.kind === 'msg') el.innerHTML = `<span class="min-msg">${Hub.msgIcon(a.first, 14)}<i></i></span>`;
    else el.innerHTML = `<span class="min-badge">${islShelfCount()}</span>`;
  }
  const ring = $isl('min-ring');
  if (ring) ring.setAttribute('stroke-dashoffset', String((52.8 * (1 - pomoSeconds / POMO_FULL)).toFixed(2)));
  el.classList.toggle('on', Boolean(a));
}

// 播放器名字（SMTC 的 appId -> 好认的名字，和桌面小组件一致）
const ISL_PLAYER_NAMES = { cloudmusic: '网易云音乐', qqmusic: 'QQ 音乐', spotify: 'Spotify', kugou: '酷狗音乐', kwmusic: '酷我音乐', applemusicwin: '音乐', foobar2000: 'foobar2000', msedge: 'Edge', chrome: 'Chrome', firefox: 'Firefox', vlc: 'VLC', potplayermini64: 'PotPlayer', bilibili: '哔哩哔哩' };
function islPlayerName(appId) {
  const raw = String(appId || '');
  const base = raw.replace(/^.*[\\/!]/, '').replace(/\.exe$/i, '').replace(/_[a-z0-9]{10,}$/i, '');
  if (ISL_PLAYER_NAMES[base.toLowerCase()]) return ISL_PLAYER_NAMES[base.toLowerCase()];
  if (/spotify/i.test(raw)) return 'Spotify';
  if (/applemusic|AppleInc\./i.test(raw)) return '音乐';
  return base.length <= 16 ? base : '';
}

// ───── 正在播放（展开页 + 主页卡片） ─────
function islRenderNowPlaying() {
  const np = lastNowPlaying || {};
  const has = islHasMusic();
  const artKey = `${has}|${np.thumbnailPath || ''}`;
  const appName = islPlayerName(np.appId);
  document.querySelectorAll('#island [data-art]').forEach((box) => {
    if (box.dataset.key === artKey) return;
    box.dataset.key = artKey;
    const big = box.closest('.home-np') ? 26 : 24;
    box.outerHTML = np.thumbnailPath && has
      ? `<img class="im-art" data-art data-key="${escapeHtml(artKey)}" src="${escapeHtml(window.macShell.fileUrl(np.thumbnailPath))}" alt="" draggable="false" />`
      : `<div class="im-art" data-art data-key="${escapeHtml(artKey)}">${icon('music', big, 1.8)}</div>`;
  });
  document.querySelectorAll('#island [data-np-title]').forEach((e) => { e.textContent = has ? np.title : '未在播放'; });
  document.querySelectorAll('#island [data-np-artist]').forEach((e) => { e.textContent = has ? [np.artist, np.album].filter(Boolean).join(' — ') : '在音乐软件里播放歌曲，这里就能控制'; });
  document.querySelectorAll('#island [data-np-src]').forEach((e) => { e.textContent = has && appName ? appName : (has ? '正在播放' : ''); });
  document.querySelectorAll('#island [data-np-key="playpause"]').forEach((b) => { b.innerHTML = icon(np.isPlaying ? 'pause' : 'play', 24); });
  if (window.Hub) Hub.onMedia();
  islTickNowPlaying();
  islArtColor();
}
// 进度条和歌词：只在展开时每 0.5 秒更新
function islTickNowPlaying() {
  const { pos, dur } = islNpPos();
  document.querySelectorAll('#island [data-np-scrub]').forEach((row) => {
    row.hidden = !(dur > 0);
    if (!(dur > 0)) return;
    row.querySelector('[data-np-el]').textContent = islFmt(pos);
    row.querySelector('[data-np-rem]').textContent = `-${islFmt(dur - pos)}`;
    row.querySelector('[data-np-fill]').style.transform = `scaleX(${Math.max(0, Math.min(1, pos / dur)).toFixed(4)})`;
  });
  const ly = $isl('isl-music').querySelector('[data-np-lyric]');
  let line = '';
  if (islHasMusic() && currentLyrics && currentLyrics.lines && currentLyrics.lines.length && currentLyrics.title === lastNowPlaying.title) {
    const ms = dur > 0 ? pos * 1000 : Date.now() - (currentLyrics.startedAt || 0);
    for (const l of currentLyrics.lines) { if (l.timeMs <= ms) line = l.text; else break; }
  }
  if (ly.textContent !== line) ly.textContent = line;
}
function islStartTick() {
  if (ISL.tick) return;
  islTickNowPlaying();
  ISL.tick = setInterval(() => {
    if (!expanded) { islStopTick(); return; }
    islTickNowPlaying();
  }, 500);
}
function islStopTick() {
  clearInterval(ISL.tick);
  ISL.tick = 0;
}

// 专辑封面主色 → 波形颜色（取饱和度高的像素加权平均，再提亮，保证在黑底上看得见）
function islArtColor() {
  const np = lastNowPlaying || {};
  const p = islHasMusic() ? np.thumbnailPath : '';
  if (p === ISL.artKey) return;
  ISL.artKey = p;
  if (!p) { islandAnchor.style.setProperty('--art-rgb', '255, 255, 255'); return; }
  const img = new Image();
  img.onload = () => {
    if (ISL.artKey !== p) return;
    try {
      const c = document.createElement('canvas');
      c.width = 16; c.height = 16;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, 16, 16);
      const d = g.getImageData(0, 0, 16, 16).data;
      let r = 0, gg = 0, b = 0, wsum = 0;
      for (let i = 0; i < d.length; i += 4) {
        const R = d[i], G = d[i + 1], B = d[i + 2];
        const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
        const sat = mx ? (mx - mn) / mx : 0;
        const w = (sat * sat + 0.02) * (mx / 255 + 0.1) * (d[i + 3] / 255);
        r += R * w; gg += G * w; b += B * w; wsum += w;
      }
      if (!wsum) return;
      let [h, s, l] = islRgbToHsl(r / wsum, gg / wsum, b / wsum);
      s = Math.min(1, s * 1.25);
      l = Math.max(0.62, Math.min(0.78, l));
      const [R, G, B] = islHslToRgb(h, s, l);
      islandAnchor.style.setProperty('--art-rgb', `${R}, ${G}, ${B}`);
    } catch { islandAnchor.style.setProperty('--art-rgb', '255, 255, 255'); }
  };
  img.onerror = () => islandAnchor.style.setProperty('--art-rgb', '255, 255, 255');
  img.src = window.macShell.fileUrl(p);
}
function islRgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function islHslToRgb(h, s, l) {
  if (!s) return [l, l, l].map((v) => Math.round(v * 255));
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((v) => Math.round(v * 255));
}

// ───── 展开 / 收起 ─────
function islDefaultView() {
  const a = ISL.acts[0] || islComputeActs()[0];
  return a ? a.view : 'home';
}
function setExpanded(next, view) {
  next = Boolean(next);
  if (next) {
    if (openMenuKey) closeDropdown();
    if (notifOpen) setNotifOpen(false);
    if (aboutOpen) setAboutOpen(false);
    if (trayOpen) setTrayOpen(false);
    if (!expanded) {
      ISL.openedAt = Date.now();
      ISL.entered = island.matches(':hover');
      // 点灵动岛会把焦点抢到菜单栏窗口：记下原来的前台窗口，收起时还给它
      ISL.prevFg = typeof fgInfo === 'function' ? String(fgInfo().fgHwnd || '') : '';
      islSelectTab('home');
    }
    ISL.view = view || (expanded ? ISL.view : islDefaultView());
    // 用户要用灵动岛了：正在显示的提示让位（HUD 直接丢，普通提示放回队列）
    if (ISL.alert) {
      clearTimeout(ISL.alertTimer);
      if (!ISL.alert.hud) ISL.queue.unshift(ISL.alert);
      ISL.alert = null;
    }
    if (ISL.view === 'music' || ISL.view === 'home') islRenderNowPlaying();
    if (ISL.view === 'timer') islRenderTimer();
  }
  const was = expanded;
  expanded = next;
  clearTimeout(ISL.leaveTimer);
  if (expanded && !was) window.macShell.setTopFocusable(true);
  if (!expanded) {
    islStopTick();
    if (was) {
      islRefocus();
      setTimeout(islNextAlert, 520);
    }
  }
  islRender();
  if (expanded) islStartTick();
  if (window.Hub) { if (expanded && ISL.view === 'home') Hub.onOpen(); else Hub.onClose(); }
  updatePointerPassThrough();
}
// 收起后把焦点还给原来的前台窗口（不然鼠标移开自动收起后，打字会打到菜单栏窗口里）。
// 晚一点再做：要是收起是因为别的菜单 / 托盘菜单要打开，焦点得留给它们
function islRefocus() {
  const h = ISL.prevFg;
  ISL.prevFg = '';
  if (ISL.noRefocus) { ISL.noRefocus = false; return; }
  if (!h) return;
  setTimeout(() => {
    if (expanded || anyOverlayOpen() || (typeof traySess !== 'undefined' && traySess) || !document.hasFocus()) return;
    const w = (openWindows || []).find((x) => String(x.hwnd) === h);
    if (w && !w.isMinimized) window.macShell.focusWindow(h);
  }, 90);
}
// 展开页的标签（日程 / 待办 / 专注 / 天气 / 系统 / 文件）交给 island-hub.js；'home' = 停在上次那一页
function islSelectTab(name) {
  if (window.Hub) Hub.select(name);
}

// ───── 提示 / HUD ─────
// a: { source, title, body, thumb, kind, path, action } 或 HUD：{ hud: 'level'|'media', key, icon, label, value, text }
function islShowAlert(a) {
  if (!ISL.ready || !a) return;
  if (a.hud) {
    if (expanded) return; // HUD 不排队：展开着就不打扰
    // 同类 HUD 原地更新（拖音量条时不反复弹）
    if (ISL.alert && ISL.alert.hud && ISL.alert.key === a.key) {
      ISL.alert = a;
      islFillHud(a);
      islArmAlert(1500);
      return;
    }
    if (ISL.alert && !ISL.alert.hud) ISL.queue.unshift(ISL.alert);
    ISL.alert = a;
    islFillHud(a);
    islRender();
    islArmAlert(1500);
    return;
  }
  // 切歌提示不排队：正在显示上一首就原地换成新的；被别的提示占着就不弹了
  if (a.kind === 'track') {
    if (expanded || ISL.dragging) return;
    if (ISL.alert && ISL.alert.kind === 'track') { ISL.alert = a; a.shownAt = Date.now(); islFillAlert(a); islArmAlert(3200); return; }
    if (ISL.alert) return;
  }
  if (expanded || ISL.dragging || ISL.alert) {
    ISL.queue.push(a);
    if (ISL.queue.length > 6) ISL.queue.shift();
    return;
  }
  // 要两行的提示：正文一行放得下就还是普通高度，不留一大块空
  if (a.multi && a.body && islTextW(a.body, '400 11.5px') <= 400 - 13 - 18 - 40 - 11 - 4) a.multi = false;
  ISL.alert = a;
  a.shownAt = Date.now();
  islFillAlert(a);
  islRender();
  islArmAlert(a.ms || (a.multi ? 7000 : ISL.queue.length > 1 ? 2400 : 3600));
}
let islMeasureCtx = null;
function islTextW(text, font) {
  if (!islMeasureCtx) islMeasureCtx = document.createElement('canvas').getContext('2d');
  islMeasureCtx.font = `${font} ${getComputedStyle(document.body).fontFamily}`;
  return islMeasureCtx.measureText(String(text)).width;
}
function islArmAlert(ms) {
  clearTimeout(ISL.alertTimer);
  ISL.alertTimer = setTimeout(islEndAlert, ms);
}
function islEndAlert() {
  clearTimeout(ISL.alertTimer);
  if (!ISL.alert) return;
  // 鼠标停在提示上：先不收（最多留 10 秒，免得鼠标一直搁在屏幕顶上它就永远不走）
  if (!ISL.alert.hud && island.matches(':hover') && Date.now() - (ISL.alert.shownAt || 0) < 10000) { islArmAlert(1200); return; }
  ISL.alert = null;
  islRender();
  setTimeout(islNextAlert, 480);
}
function islNextAlert() {
  if (expanded || ISL.alert || ISL.dragging || !ISL.queue.length) return;
  islShowAlert(ISL.queue.shift());
}
function islFillAlert(a) {
  const look = alertLook(a.kind === 'download' ? '下载' : a.kind === 'clipboard' ? '剪贴板' : a.kind === 'track' ? '音乐' : a.source);
  const ic = $isl('ia-icon');
  ic.className = 'ia-icon';
  if (a.thumb) {
    ic.classList.add('thumb');
    if (a.kind === 'download' && !/^data:image\/(jpeg|png);base64,.{3000,}/.test(a.thumb)) ic.classList.add('contain');
    ic.style.background = '';
    ic.innerHTML = `<img src="${escapeHtml(a.thumb)}" alt="" draggable="false" />`;
  } else {
    ic.style.background = a.bg || look.bg;
    ic.innerHTML = icon(a.icon || look.ic, 21, 1.9);
  }
  $isl('ia-title').textContent = String(a.title || '新提醒').replace(/[\u{1F300}-\u{1FAFF}☀-➿]/gu, '').trim();
  $isl('ia-sub').textContent = a.body || '';
  island.classList.toggle('alert-multi', Boolean(a.multi));
  $isl('ia-sub').hidden = !a.body;
  const src = a.kind === 'download' ? '点按显示' : a.kind === 'clipboard' ? '' : (a.source && !/^(inbox|system)$/i.test(a.source) ? a.source : '');
  const acc = $isl('ia-acc');
  if (a.kind === 'track') acc.innerHTML = WAVE_HTML; // 和 Mac 一样：右边一串跟着节奏跳的音浪
  else acc.textContent = a.acc != null ? a.acc : a.multi || src === String(a.title || '').trim() ? '' : src; // 两行的提示（简报）正文要整宽，右边不放来源；来源和标题一样就不重复
  acc.style.color = a.accColor || '';
}
function islFillHud(a) {
  $isl('ih-icon').innerHTML = icon(a.icon || 'speakerWave', 15, 2);
  $isl('ih-label').textContent = a.label || '';
  const hud = $isl('isl-hud');
  hud.classList.toggle('text', a.hud === 'media');
  if (a.hud === 'level') $isl('ih-fill').style.width = `${Math.max(0, Math.min(100, a.value || 0))}%`;
  $isl('ih-val').textContent = a.text || '';
}
function islAlertClick() {
  const a = ISL.alert;
  if (!a) return;
  if (a.kind === 'track') { ISL.alert = null; clearTimeout(ISL.alertTimer); setExpanded(true, 'music'); return; }
  if (typeof a.onClick === 'function') {
    // 中枢的提醒（日程 / 待办 / 喝水 / 专注）：各自处理点击
    ISL.alert = null;
    clearTimeout(ISL.alertTimer);
    islRender();
    try { a.onClick(); } catch { }
    setTimeout(islNextAlert, 480);
    return;
  }
  if (a.action === 'open-update') window.macShell.openSettings('update');
  else if (a.action === 'open-conflicts') window.macShell.openSettings('conflicts');
  else if (a.kind === 'download' && a.path) window.macShell.revealInExplorer(a.path);
  else if (a.source === '文件架') {
    ISL.alert = null;
    clearTimeout(ISL.alertTimer);
    setExpanded(true, 'home');
    islSelectTab('files');
    return;
  }
  ISL.alert = null;
  islRender();
  setTimeout(islNextAlert, 480);
}

// 对外：menubar.js / 主进程来的提示都走这里
function showIslandAlert(alert) {
  if (!alert) return;
  const isHud = alert.body === 'HUD';
  const isProgress = typeof alert.progress === 'number';
  // 音量 / 亮度：主进程同时发了 osd-hud，那一路会显示，这里不重复
  if (/音量|亮度/.test(alert.source || '')) {
    if (isHud) showOsdFromMediaKey();
    return;
  }
  if (IS_SECONDARY) { pushTopRightToast(alert); return; }
  if (isHud) {
    const t = String(alert.title || '');
    const ic = /下一/.test(t) ? 'next' : /上一/.test(t) ? 'prev' : 'playpause';
    const np = islHasMusic() ? lastNowPlaying.title : '';
    islShowAlert({ hud: 'media', key: 'media', icon: ic, label: t.replace(/[\u{1F300}-\u{1FAFF}☀-➿]/gu, '').trim(), text: np });
    return;
  }
  if (isProgress) {
    islShowAlert({ hud: 'level', key: alert.source || 'progress', icon: alertLook(alert.source).ic, label: alert.title || '', value: alert.progress, text: `${Math.round(alert.progress)}%` });
    return;
  }
  islShowAlert({ ...alert });
}
// 音量 / 亮度 HUD（menubar.js 的 showOsd 先问这里，灵动岛接了就不显示右上角的指示器）
function islandHud(p) {
  if (!ISL.ready || IS_SECONDARY || !p) return false;
  const pct = Math.max(0, Math.min(100, Math.round(Number(p.value || 0))));
  if (p.kind === 'brightness') {
    islShowAlert({ hud: 'level', key: 'brightness', icon: 'sun', label: '亮度', value: pct, text: `${pct}%` });
  } else {
    const muted = Boolean(p.muted);
    const ic = muted || pct === 0 ? 'speakerSlash' : pct < 34 ? 'speaker' : 'speakerWave';
    islShowAlert({ hud: 'level', key: 'volume', icon: ic, label: '音量', value: muted ? 0 : pct, text: muted ? '静音' : `${pct}%` });
  }
  return true;
}

// ───── 设置 → 外观 → 灵动岛 里的开关（没设过 = 打开） ─────
function islOpt(key) {
  const s = (state && state.settings) || {};
  return s[key] !== false;
}

// ───── 切歌时弹一下：封面 + 歌名 + 歌手，3 秒后缩回去（点一下展开播放器） ─────
function islMaybePeekTrack() {
  const np = lastNowPlaying || {};
  if (!islHasMusic()) return;
  const key = `${np.title}|${np.artist || ''}`;
  const prev = ISL.lastTrack;
  ISL.lastTrack = key;
  if (prev === key) return;
  // 刚启动时读到的那首不算「切歌」；之后从没有音乐到开始播放也弹
  if (!prev && Date.now() - (ISL.readyAt || Date.now()) < 5000) return;
  if (IS_SECONDARY || !islOpt('islandSongPeek')) return;
  clearTimeout(ISL.peekTimer);
  // 等一下封面：播放器经常先报歌名、过几百毫秒才给封面
  ISL.peekTimer = setTimeout(() => {
    const cur = lastNowPlaying || {};
    if (`${cur.title}|${cur.artist || ''}` !== key || !cur.isPlaying || expanded) return;
    islShowAlert({
      kind: 'track',
      source: islPlayerName(cur.appId),
      icon: 'music',
      title: cur.title,
      body: cur.artist || islPlayerName(cur.appId) || '',
      thumb: cur.thumbnailPath ? window.macShell.fileUrl(cur.thumbnailPath) : '',
      acc: '',
    });
  }, 650);
}

// ───── 滚轮：在灵动岛上上下滚调音量，左右滑（或 Shift+滚轮）切歌 ─────
function islWheelSetup() {
  let accX = 0, accY = 0, lastSkip = 0, vol = null, volAt = 0, sending = false, pending = null;
  const pushVol = async () => {
    if (sending || pending == null) return;
    sending = true;
    const v = pending; pending = null;
    try { const r = await window.macShell.setVolume(v); if (r && typeof r.volume === 'number') vol = r.volume; } catch { }
    sending = false;
    if (pending != null) pushVol();
  };
  island.addEventListener('wheel', async (e) => {
    if (expanded || !islOpt('islandWheel')) return;
    e.preventDefault();
    const horiz = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (horiz) {
      if (!islHasMusic()) return;
      accX += e.shiftKey ? e.deltaY : e.deltaX;
      if (Math.abs(accX) >= 60 && Date.now() - lastSkip > 650) {
        const dir = accX > 0 ? 'next' : 'prev';
        accX = 0; lastSkip = Date.now();
        window.macShell.sendMediaKey(dir);
      }
      return;
    }
    accY += e.deltaY;
    const steps = Math.trunc(accY / 50);
    if (!steps) return;
    accY -= steps * 50;
    // 2 秒没滚过就重新读一次音量（期间可能被别的地方改了）
    if (vol == null || Date.now() - volAt > 2000) {
      try { const r = await window.macShell.getVolume(); vol = Number(r && (r.volume ?? r)) || 0; } catch { vol = 50; }
    }
    volAt = Date.now();
    vol = Math.max(0, Math.min(100, vol - steps * 2));
    pending = vol;
    pushVol();
  }, { passive: false });
}

// ───── 电池：插上电源 / 拔掉电源 / 电量低到 20%、10% 时弹一下（台式机没有电池，不会弹） ─────
async function islBatterySetup() {
  if (IS_SECONDARY || !navigator.getBattery) return;
  let b;
  try { b = await navigator.getBattery(); } catch { return; }
  const pct = () => Math.round(b.level * 100);
  let warned = 0;
  b.addEventListener('chargingchange', () => {
    if (!islOpt('islandBattery')) return;
    if (b.charging) {
      warned = 0;
      islShowAlert({ kind: 'battery', source: '电池', icon: 'batteryBolt', bg: 'linear-gradient(180deg,#4cd964,#1fa94a)', title: '正在充电', body: '', acc: `${pct()}%`, accColor: '#30d158' });
    } else {
      islShowAlert({ kind: 'battery', source: '电池', icon: 'battery', bg: 'linear-gradient(180deg,#8e8e93,#5b5b60)', title: '已断开电源', body: '', acc: `${pct()}%` });
    }
  });
  b.addEventListener('levelchange', () => {
    if (b.charging || !islOpt('islandBattery')) return;
    const p = pct();
    const th = p <= 10 ? 10 : p <= 20 ? 20 : 0;
    if (!th || th === warned) return;
    warned = th;
    islShowAlert({ kind: 'battery', source: '电池', icon: 'batteryLow', bg: 'linear-gradient(180deg,#ff6b6b,#e5383b)', title: '电量不足', body: '请连接电源', acc: `${p}%`, accColor: '#ff453a' });
  });
}

// ───── 专注计时 ─────
function islRenderTimer() {
  const t = $isl('it-time');
  t.textContent = islFmt(pomoSeconds);
  t.classList.toggle('paused', !pomoRunning);
  $isl('it-toggle').innerHTML = icon(pomoRunning ? 'pause' : 'play', 20);
}
function renderPomo() {
  islRenderTimer();
  updateIslandLive();
}
// 专注计时的开始 / 暂停 / 重置都由中枢的专注页管（它会回写 pomoSeconds / pomoRunning / POMO_FULL）
function pomoToggle() {
  if (window.Hub) Hub.focusToggle();
}
function pomoReset() {
  if (window.Hub) Hub.focusReset();
  if (expanded && ISL.view === 'timer') setExpanded(true, 'home');
}

// ───── 活动有变化时调（播放状态、计时、暂存架、待办） ─────
function updateIslandLive() {
  if (!ISL.ready) return;
  islRender();
}
function islandOnMedia(np) {
  if (!ISL.ready) return;
  // posAt：主进程读到这个进度的时间（进度没跳过就不会重发，所以一直按它推算）
  ISL.npAt = np && np.posAt && np.posAt <= Date.now() + 1000 ? np.posAt : Date.now();
  islMaybePeekTrack();
  islRenderNowPlaying();
  islRender();
  // 展开着「正在播放」但音乐没了：换到主页
  if (expanded && ISL.view === 'music' && !islHasMusic()) setExpanded(true, 'home');
}
function islandOnState() {
  if (!ISL.ready) return;
  islRender();
}

// ───── 事件 ─────
function islandSetup() {
  if (ISL.ready) return;
  Object.assign(ICON_PATHS, {
    grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
    stop: '<line x1="7" y1="7" x2="17" y2="17" stroke-width="2.6"/><line x1="17" y1="7" x2="7" y2="17" stroke-width="2.6"/>',
    download: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v8"/><path d="m8.5 12.5 3.5 3.5 3.5-3.5"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2.4"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    battery: '<rect x="2.5" y="7" width="17" height="10" rx="2.6"/><path d="M21.6 10.4v3.2" stroke-width="2.2"/>',
    batteryBolt: '<rect x="2.5" y="7" width="17" height="10" rx="2.6"/><path d="M21.6 10.4v3.2" stroke-width="2.2"/><path d="M12.3 8.4 8.6 12.6h3l-1.2 3 3.8-4.4h-3z" fill="currentColor" stroke="none"/>',
    batteryLow: '<rect x="2.5" y="7" width="17" height="10" rx="2.6"/><path d="M21.6 10.4v3.2" stroke-width="2.2"/><rect x="4.7" y="9.2" width="3.2" height="5.6" rx="1" fill="currentColor" stroke="none"/>',
    airdrop: '<path d="M7.6 16.6a6.4 6.4 0 1 1 8.8 0"/><path d="M5 19.3a10 10 0 1 1 14 0"/><path d="M10.2 13.9a2.6 2.6 0 1 1 3.6 0"/><circle cx="12" cy="12" r="0.9" fill="currentColor" stroke="none"/>',
  });
  ISL.bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bar-h')) || 24;
  ISL.motion = islBuildMotion();
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (mq.addEventListener) mq.addEventListener('change', () => { ISL.motion = islBuildMotion(); });
  }

  // 静态图标
  $isl('btn-collapse-island').innerHTML = icon('chevronUp', 13, 2.4);
  $isl('drag-icon').innerHTML = icon('airdrop', 22, 1.9);
  document.querySelectorAll('#island [data-drop-orb]').forEach((e) => { e.innerHTML = icon('airdrop', 20, 1.9); });
  document.querySelectorAll('#island [data-isl-home]').forEach((b) => { b.innerHTML = icon('grid', b.closest('.it-label') ? 13 : 16, 1.8); });
  document.querySelectorAll('#island [data-isl-close]').forEach((b) => { b.innerHTML = icon('chevronUp', 15, 2.2); });
  document.querySelectorAll('#island [data-np-key]').forEach((b) => {
    const k = b.getAttribute('data-np-key');
    if (k !== 'playpause') b.innerHTML = icon(k, 22);
  });
  document.querySelectorAll('[data-media]').forEach((btn) => {
    const act = btn.getAttribute('data-media');
    btn.innerHTML = icon(act === 'playpause' ? 'playpause' : act, 14);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.macShell.sendMediaKey(act);
    });
  });
  $isl('it-stop').innerHTML = icon('stop', 18);

  // 点按：紧凑 / 空闲 → 展开；提示 → 执行它的动作
  island.addEventListener('click', (e) => {
    if (ISL.mode === 'alert' || ISL.mode === 'hud') {
      e.stopPropagation();
      islAlertClick();
      return;
    }
    if (!expanded) {
      e.stopPropagation();
      // 紧凑态是「有新消息」：直接打开那个应用（和 iPhone 点灵动岛回到 App 一样）
      const a = ISL.acts[0];
      if (ISL.mode === 'compact' && a && a.kind === 'msg' && window.Hub) { Hub.openMsg(a.first); return; }
      // 后台在放视频：回到那个应用（不展开）
      if (ISL.mode === 'compact' && a && a.kind === 'media') { islFocusMediaSrc(); return; }
      setExpanded(true);
    }
  });
  // 想直接进「工作台」（日程、待办、天气…全部菜单）：右键灵动岛直接打开；放音乐时展开的是音乐页，
  // 在音乐页往下滚一下也进工作台，在工作台顶部往上滚回音乐页（不用非得点左下角的小按钮）
  island.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (ISL.mode === 'alert' || ISL.mode === 'hud') return;
    setExpanded(true, 'home');
  });
  let viewWheel = 0, viewWheelAt = 0;
  island.addEventListener('wheel', (e) => {
    if (!expanded || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
    const inHubTop = Boolean(e.target.closest && e.target.closest('.hub-top'));
    if (ISL.view === 'music' || (ISL.view === 'home' && inHubTop && islHasMusic())) {
      e.preventDefault();
      if (Date.now() - viewWheelAt > 600) viewWheel = 0;
      viewWheelAt = Date.now();
      viewWheel += e.deltaY;
      if (ISL.view === 'music' && viewWheel > 60) { viewWheel = 0; setExpanded(true, 'home'); }
      else if (ISL.view === 'home' && viewWheel < -60) { viewWheel = 0; setExpanded(true, 'music'); }
    }
  }, { passive: false });
  $isl('island-minimal').addEventListener('click', (e) => {
    e.stopPropagation();
    const a = ISL.acts[1];
    if (a && a.kind === 'msg' && window.Hub) Hub.openMsg(a.first);
    else if (a && a.kind === 'media') islFocusMediaSrc();
    else if (a) setExpanded(true, a.view);
  });
  $isl('btn-collapse-island').addEventListener('click', (e) => {
    e.stopPropagation();
    setExpanded(false);
  });
  document.querySelectorAll('#island [data-isl-close]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); setExpanded(false); }));
  document.querySelectorAll('#island [data-isl-home]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); setExpanded(true, 'home'); }));
  document.querySelectorAll('#island [data-np-key]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const k = b.getAttribute('data-np-key');
      window.macShell.sendMediaKey(k);
      // 先按预期改图标，下一次轮询再校正
      if (k === 'playpause' && lastNowPlaying && lastNowPlaying.hasSession) {
        const { pos } = islNpPos();
        lastNowPlaying = { ...lastNowPlaying, isPlaying: !lastNowPlaying.isPlaying, position: pos };
        ISL.npAt = Date.now();
        islRenderNowPlaying();
        islRender();
      }
    });
  });
  $isl('it-toggle').addEventListener('click', (e) => { e.stopPropagation(); pomoToggle(); });
  $isl('it-stop').addEventListener('click', (e) => { e.stopPropagation(); pomoReset(); });
  if (window.Hub) Hub.init();

  islWheelSetup();
  islBatterySetup();
  ISL.readyAt = Date.now();

  // 悬停：轻轻鼓起；展开时鼠标离开 0.7 秒收起（拖文件、正在输入时不收）
  island.addEventListener('mouseenter', () => {
    clearTimeout(ISL.leaveTimer);
    if (expanded) { ISL.entered = true; return; }
    ISL.hover = true;
    if (ISL.mode === 'idle' || ISL.mode === 'compact') islRender('hover');
  });
  island.addEventListener('mouseleave', () => {
    if (ISL.hover) {
      ISL.hover = false;
      if (ISL.mode === 'idle' || ISL.mode === 'compact') islRender('hover');
    }
    if (ISL.mode === 'alert' && ISL.alert) islArmAlert(1400);
    if (expanded && ISL.entered) {
      clearTimeout(ISL.leaveTimer);
      ISL.leaveTimer = setTimeout(() => {
        if (!expanded || ISL.dragging || islTyping() || island.matches(':hover')) return;
        setExpanded(false);
      }, 700);
    }
  });
  // 点到别的窗口（菜单栏窗口失去焦点）：收起
  window.addEventListener('blur', () => {
    if (expanded && !ISL.dragging && Date.now() - ISL.openedAt > 400) setExpanded(false);
  });

  // 拖文件到灵动岛暂存
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
    setTopIgnore(false);
    if (!ISL.dragging) {
      ISL.dragging = true;
      clearTimeout(ISL.leaveTimer);
      const n = islShelfCount();
      $isl('dz-sub').textContent = n ? `暂存架里已有 ${n} 个文件` : '之后点灵动岛就能找到';
      islandAnchor.classList.add('drop-hot');
      if (expanded && ISL.view !== 'home') setExpanded(true, 'home');
      if (expanded) islSelectTab('files');
      islRender();
    }
  });
  const endDrag = () => {
    if (!ISL.dragging) return;
    ISL.dragging = false;
    islandAnchor.classList.remove('drop-hot');
    islRender();
    setTimeout(islNextAlert, 400);
  };
  window.addEventListener('dragleave', (e) => {
    if (e.relatedTarget === null) {
      endDrag();
      updatePointerPassThrough();
    }
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    endDrag();
    const files = Array.from(e.dataTransfer.files || [])
      .map((f) => ({ name: f.name, path: window.macShell.getFilePath(f) }))
      .filter((f) => f.path);
    if (files.length > 0) {
      await window.macShell.addShelfFiles(files);
      if (!expanded) showIslandAlert({ source: '文件架', title: `已暂存 ${files.length} 个文件`, body: files.map((f) => f.name).join('、') });
    }
    updatePointerPassThrough();
  });

  // 麦克风 / 摄像头在用
  const onAct = (a) => {
    if (!a || !a.privacy) return;
    ISL.privacy = { mic: Boolean(a.privacy.mic), cam: Boolean(a.privacy.cam) };
    islRender();
  };
  if (window.macShell.onIslandActivity) window.macShell.onIslandActivity(onAct);
  if (window.macShell.getIslandActivity) window.macShell.getIslandActivity().then(onAct).catch(() => { });

  // 在「当前窗口」里点了别的窗口：焦点交给它，收起时不要再还回去
  island.addEventListener('click', (e) => { if (e.target.closest('.win-mini-item')) ISL.noRefocus = true; }, true);

  ISL.ready = true;
  renderPomo();
  islRenderNowPlaying();
  islRender();
}

// ───── 调试：CDP / 开发者工具里强制各个状态 ─────
// window.__island.debug('alert', { source: 'Claude Code', title: '任务完成', body: '已发布 0.7.0' })
window.__island = {
  state: () => ({ mode: ISL.mode, view: ISL.view, acts: ISL.acts.map((a) => a.kind), queue: ISL.queue.length, alert: ISL.alert, privacy: ISL.privacy, geo: ISL.geo }),
  debug(kind, data = {}) {
    switch (kind) {
      case 'alert': showIslandAlert({ source: 'Claude Code', title: '任务完成', body: '示例提醒', ...data }); break;
      case 'download': showIslandAlert({ source: '下载', kind: 'download', title: '下载完成', body: 'example.zip', ...data }); break;
      case 'clipboard': showIslandAlert({ source: '剪贴板', kind: 'clipboard', title: '已拷贝', body: '图片 1920 × 1080', ...data }); break;
      case 'hud': islandHud({ kind: 'volume', value: 60, ...data }); break;
      case 'media': showIslandAlert({ source: '媒体', title: '下一曲', body: 'HUD', ...data }); break;
      case 'music': {
        const np = { hasSession: true, isPlaying: true, title: '晴天', artist: '周杰伦', position: 62, duration: 269, ...data };
        lastNowPlaying = np;
        if (typeof renderNowPlaying === 'function') renderNowPlaying(np); else islandOnMedia(np);
        break;
      }
      case 'nomusic': lastNowPlaying = { hasSession: false }; if (typeof renderNowPlaying === 'function') renderNowPlaying(lastNowPlaying); break;
      case 'timer': {
        if (data.seconds != null) pomoSeconds = Math.max(0, Math.round(data.seconds));
        if (data.running === false) { pomoRunning = false; clearInterval(pomoInterval); renderPomo(); } else if (!pomoRunning) pomoToggle(); else renderPomo();
        break;
      }
      case 'notimer': pomoReset(); break;
      case 'shelf': ISL.debugShelf = data == null || typeof data === 'object' ? null : Number(data); islRender(); break;
      case 'privacy': ISL.privacy = { mic: Boolean(data.mic), cam: Boolean(data.cam) }; islRender(); break;
      case 'expand': setExpanded(true, typeof data === 'string' ? data : undefined); break;
      case 'tab': islSelectTab(String(data)); break;
      case 'collapse': setExpanded(false); break;
      case 'hover': ISL.hover = data !== false; islRender('hover'); break;
      case 'drag': if (data === false) window.dispatchEvent(new DragEvent('dragleave', { relatedTarget: null })); else window.dispatchEvent(new DragEvent('dragover', { cancelable: true })); break;
      default: break;
    }
    return this.state();
  },
};
