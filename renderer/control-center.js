let state = null;
const $ = (id) => document.getElementById(id);

// ---------- 图标（照 SF Symbols 画的线条图标，24×24） ----------
const ICONS = {
  wifi: '<path d="M2.6 9.3a13.6 13.6 0 0 1 18.8 0"/><path d="M5.8 12.7a9 9 0 0 1 12.4 0"/><path d="M9 16a4.4 4.4 0 0 1 6 0"/><circle cx="12" cy="19.2" r="1.3" fill="currentColor" stroke="none"/>',
  bluetooth: '<path d="M6.8 7.6 17 16.4 12 20.8V3.2l5 4.4L6.8 16.4"/>',
  airdrop: '<path d="M8.2 15.8a5.4 5.4 0 1 1 7.6 0"/><path d="M5.3 18.7a9.5 9.5 0 1 1 13.4 0"/><path d="M12 12.6 9.6 20h4.8z" fill="currentColor" stroke-width="1.2"/>',
  moon: '<path d="M19.6 14.6A8 8 0 0 1 9.4 4.4a8 8 0 1 0 10.2 10.2z" fill="currentColor" stroke="none"/>',
  stage: '<rect x="8.5" y="5" width="12.5" height="14" rx="2.6"/><path d="M3.6 6.5v3M3.6 11v2M3.6 14.5v3"/>',
  appearance: '<circle cx="12" cy="12" r="8.2"/><path d="M12 3.8a8.2 8.2 0 0 1 0 16.4z" fill="currentColor"/>',
  sun: '<circle cx="12" cy="12" r="3.6" fill="currentColor" stroke="none"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
  speaker: '<path d="M3.8 9.4h3.3L11.6 5.6v12.8L7.1 14.6H3.8z" fill="currentColor" stroke-width="1.4"/><path d="M15.2 9.2a4 4 0 0 1 0 5.6"/><path d="M17.8 6.6a7.7 7.7 0 0 1 0 10.8"/>',
  speakerLow: '<path d="M3.8 9.4h3.3L11.6 5.6v12.8L7.1 14.6H3.8z" fill="currentColor" stroke-width="1.4"/><path d="M15.2 9.2a4 4 0 0 1 0 5.6"/>',
  mute: '<path d="M3.8 9.4h3.3L11.6 5.6v12.8L7.1 14.6H3.8z" fill="currentColor" stroke-width="1.4"/><path d="M15.4 9.4l5 5M20.4 9.4l-5 5"/>',
  taskbar: '<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M3.5 15h17"/><path d="M8 17.3h8" stroke-width="1.6"/>',
  eye: '<path d="M2.4 12S5.8 5.6 12 5.6 21.6 12 21.6 12 18.2 18.4 12 18.4 2.4 12 2.4 12z"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>',
  dock: '<rect x="3" y="4.5" width="18" height="15" rx="3"/><rect x="7" y="14.2" width="10" height="3" rx="1.5" fill="currentColor" stroke="none"/>',
  corners: '<path d="M4 9.5V4h5.5M20 14.5V20h-5.5"/><rect x="8" y="8" width="8" height="8" rx="2" stroke-width="1.6" opacity="0.6"/>',
  traffic: '<circle cx="5.6" cy="12" r="2.8" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="2.8" fill="currentColor" stroke="none"/><circle cx="18.4" cy="12" r="2.8" fill="currentColor" stroke="none"/>',
  widgets: '<rect x="3.5" y="3.5" width="7.4" height="7.4" rx="2"/><rect x="13.1" y="3.5" width="7.4" height="7.4" rx="3.7"/><rect x="3.5" y="13.1" width="17" height="7.4" rx="2"/>',
  power: '<path d="M12 3.6v7.6"/><path d="M7.1 6.4a7.6 7.6 0 1 0 9.8 0"/>',
  screenshot: '<path d="M4 8.5V6.5A2.5 2.5 0 0 1 6.5 4h2M15.5 4h2A2.5 2.5 0 0 1 20 6.5v2M20 15.5v2a2.5 2.5 0 0 1-2.5 2.5h-2M8.5 20h-2A2.5 2.5 0 0 1 4 17.5v-2"/><circle cx="12" cy="12" r="3.2"/>',
  lock: '<rect x="5" y="10.6" width="14" height="10" rx="2.6" fill="currentColor" stroke="none"/><path d="M8 10.6V8a4 4 0 0 1 8 0v2.6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.2"/><path d="m15.2 15.2 5 5"/>',
  gear: '<circle cx="12" cy="12" r="8.2" stroke-width="3.4" stroke-linecap="butt" stroke-dasharray="2.9 3.54"/><circle cx="12" cy="12" r="5.6" stroke-width="2.4"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  note: '<path d="M9 18V5.5l11-2.3V15.6"/><circle cx="6.5" cy="18" r="2.6" fill="currentColor"/><circle cx="17.5" cy="15.6" r="2.6" fill="currentColor"/>',
  prev: '<path d="M11.4 6.2v11.6L3.2 12z"/><path d="M20.6 6.2v11.6L12.4 12z"/>',
  next: '<path d="M12.6 6.2v11.6L20.8 12z"/><path d="M3.4 6.2v11.6L11.6 12z"/>',
  play: '<path d="M7 4.6v14.8L19.4 12z"/>',
  pause: '<rect x="6" y="4.8" width="4.2" height="14.4" rx="1.2"/><rect x="13.8" y="4.8" width="4.2" height="14.4" rx="1.2"/>',
  chev: '<path d="m9 5 7 7-7 7"/>',
};
function svg(name) { return `<svg class="g" viewBox="0 0 24 24">${ICONS[name] || ''}</svg>`; }
function setIcon(el, name) {
  if (!el || el.dataset.cur === name) return;
  el.dataset.cur = name;
  el.innerHTML = svg(name);
}
document.querySelectorAll('[data-icon]').forEach((el) => setIcon(el, el.getAttribute('data-icon')));

// ---------- 开关状态 ----------
function setOn(id, on) { const el = $(id); if (el) el.classList.toggle('on', Boolean(on)); }

function render() {
  if (!state) return;
  const s = state.settings || {};
  setOn('btn-taskbar', s.hideWindowsTaskbar);
  setOn('btn-quicklook', s.quickLookEnabled !== false);
  setOn('btn-autohide', s.dockAutoHide === true);
  setOn('btn-hotcorners', s.hotCornersEnabled !== false);
  setOn('btn-autostart', s.autoStart);
  setOn('btn-stage', s.stageManagerEnabled);
  setOn('btn-traffic', s.trafficLightsEnabled);
  setOn('btn-widgets', s.widgetsEnabled);
  // 专注模式 = MacGlass 的勿扰：开着时通知不弹横幅
  setOn('btn-focus', s.doNotDisturb);
  $('focus-sub').textContent = s.doNotDisturb ? '勿扰模式' : '关闭';

  const tm = s.themeMode || 'dark';
  const dark = tm === 'auto' ? !document.body.classList.contains('theme-light') : tm === 'dark';
  setOn('btn-theme', dark);
  $('theme-label').textContent = tm === 'auto' ? '外观：自动' : '深色模式';
  document.querySelectorAll('[data-theme]').forEach((el) => el.classList.toggle('on', el.getAttribute('data-theme') === tm));
}

// 系统信息里有网络状态时显示出来（目前 win32-bridge 还不给，就显示「网络设置」）
function renderConnectivity(info) {
  if (!info) return;
  if (info.hasWifi === false) {
    setOn('row-wifi', false);
    $('wifi-sub').textContent = '无无线网卡';
  } else if (typeof info.wifi === 'boolean') {
    setOn('row-wifi', info.wifi);
    $('wifi-sub').textContent = info.wifi ? (info.wifiName || '未连接') : '关';
  }
  if (info.hasBluetooth === false) {
    setOn('row-bt', false);
    $('bt-sub').textContent = '无蓝牙';
  } else if (typeof info.bluetooth === 'boolean') {
    setOn('row-bt', info.bluetooth);
    $('bt-sub').textContent = info.bluetooth ? '开' : '关';
  }
}

function toggleSetting(key, defaultOn) {
  const s = (state && state.settings) || {};
  const cur = defaultOn ? s[key] !== false : Boolean(s[key]);
  return window.macShell.updateSettings({ [key]: !cur });
}

$('btn-taskbar').addEventListener('click', () => {
  const next = !(state && state.settings && state.settings.hideWindowsTaskbar);
  window.macShell.toggleTaskbar(next);
});
$('btn-quicklook').addEventListener('click', () => toggleSetting('quickLookEnabled', true));
$('btn-autohide').addEventListener('click', () => toggleSetting('dockAutoHide', false));
$('btn-hotcorners').addEventListener('click', () => toggleSetting('hotCornersEnabled', true));
$('btn-autostart').addEventListener('click', () => toggleSetting('autoStart', false));
$('btn-stage').addEventListener('click', () => toggleSetting('stageManagerEnabled', false));
$('btn-traffic').addEventListener('click', () => toggleSetting('trafficLightsEnabled', false));
$('btn-widgets').addEventListener('click', () => toggleSetting('widgetsEnabled', false));
$('btn-focus').addEventListener('click', () => toggleSetting('doNotDisturb', false));

// 深色模式小开关：和 macOS 一样只在深/浅之间切；「自动」在显示器详情里选
$('btn-theme').addEventListener('click', () => {
  const dark = $('btn-theme').classList.contains('on');
  window.macShell.updateSettings({ themeMode: dark ? 'light' : 'dark' });
});
document.querySelectorAll('[data-theme]').forEach((el) => {
  el.addEventListener('click', () => window.macShell.updateSettings({ themeMode: el.getAttribute('data-theme') }));
});

$('btn-screenshot').addEventListener('click', () => {
  window.macShell.hideControlCenter();
  setTimeout(() => window.macShell.triggerScreenshot(), 180);
});

// 打开 Windows 设置的那些（Wi-Fi / 蓝牙 / 附近共享 / 勿扰 / 显示器 / 声音）
document.querySelectorAll('[data-open]').forEach((el) => {
  el.addEventListener('click', () => {
    window.macShell.hideControlCenter();
    window.macShell.launchTarget(el.getAttribute('data-open'));
  });
});

// ---------- 滑块：指针捕获拖动，IPC 只发最新值 ----------
// 拖动时同一时间只跑一个设置请求；请求期间又拖了，就在结束后补发最新的值
function latestOnly(fn) {
  let busy = false;
  let pending = null;
  return async function push(val) {
    if (busy) { pending = val; return; }
    busy = true;
    try { await fn(val); } catch { }
    busy = false;
    if (pending !== null) {
      const next = pending;
      pending = null;
      push(next);
    }
  };
}

// 一组滑块共享一个值（主界面和详情里的是同一个音量/亮度）
function sliderGroup(ids, { min = 0, onChange }) {
  const els = ids.map($);
  let value = 50;
  let dragging = false;
  let pid = null;
  let raf = 0;
  const paint = (v) => els.forEach((el) => {
    el.style.setProperty('--t', String(v / 100));
    el.setAttribute('aria-valuenow', String(Math.round(v)));
  });
  const commit = (v) => {
    v = Math.max(min, Math.min(100, Math.round(v)));
    if (v === value) return;
    value = v;
    paint(v);
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; onChange(value); });
  };
  els.forEach((el) => {
    const fromX = (x) => {
      const r = el.getBoundingClientRect();
      const h = r.height;
      return ((x - r.left - h / 2) / Math.max(1, r.width - h)) * 100;
    };
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || el.classList.contains('disabled')) return;
      if (e.target.closest('#vol-glyph')) return;
      e.preventDefault();
      el.focus();
      try { el.setPointerCapture(e.pointerId); } catch { }
      dragging = true;
      pid = e.pointerId;
      // 点在滑块上：先平滑跳过去，之后跟手
      commit(fromX(e.clientX));
      requestAnimationFrame(() => { if (dragging) el.classList.add('dragging'); });
    });
    el.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== pid) return;
      commit(fromX(e.clientX));
    });
    const end = (e) => {
      if (!dragging || e.pointerId !== pid) return;
      dragging = false;
      pid = null;
      el.classList.remove('dragging');
      try { el.releasePointerCapture(e.pointerId); } catch { }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : -e.deltaY;
      commit(value + (d > 0 ? 3 : -3));
    }, { passive: false });
    el.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 10 : 5;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { commit(value + step); e.preventDefault(); }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { commit(value - step); e.preventDefault(); }
    });
  });
  return {
    get value() { return value; },
    get dragging() { return dragging; },
    set(v) { if (dragging) return; value = Math.max(0, Math.min(100, Math.round(v))); paint(value); },
    setDisabled(off) { els.forEach((el) => el.classList.toggle('disabled', off)); },
  };
}

let muted = false;
const pushVolume = latestOnly((v) => window.macShell.setVolume(v));
const pushBrightness = latestOnly((v) => window.macShell.setBrightness(v));

function paintVolumeGlyph() {
  const v = volume.value;
  const name = muted || v === 0 ? 'mute' : v < 40 ? 'speakerLow' : 'speaker';
  document.querySelectorAll('#vol-slider .glyph, #vol-slider-2 .glyph').forEach((g) => setIcon(g, name));
  $('mute-switch').classList.toggle('on', muted);
  $('vol-hint').textContent = muted ? '已静音' : '';
}

const volume = sliderGroup(['vol-slider', 'vol-slider-2'], {
  onChange: (v) => { muted = false; paintVolumeGlyph(); pushVolume(v); },
});
const brightness = sliderGroup(['bright-slider', 'bright-slider-2'], {
  min: 5,
  onChange: (v) => pushBrightness(v),
});

function renderVolume(v) {
  if (v == null) return;
  if (typeof v === 'number') v = { volume: v, muted: false };
  muted = Boolean(v.muted);
  volume.set(muted ? 0 : (v.volume ?? 50));
  paintVolumeGlyph();
}

function renderBrightness(b) {
  if (b == null) return;
  if (typeof b === 'number') b = { brightness: b };
  const unsupported = b.supported === false;
  brightness.setDisabled(unsupported);
  $('bright-hint').textContent = unsupported ? '不支持调节亮度' : '';
  $('bright-note').style.display = unsupported ? 'block' : 'none';
  brightness.set(b.brightness ?? 80);
}

async function toggleMute() {
  try { renderVolume(await window.macShell.toggleMute()); } catch { }
}
$('vol-glyph').addEventListener('click', toggleMute);
$('row-mute').addEventListener('click', toggleMute);

// ---------- 正在播放 ----------
function renderNowPlaying(np) {
  const mod = $('mod-media');
  const art = $('cc-art');
  const album = $('cc-album');
  const title = $('cc-media-title');
  const artist = $('cc-media-artist');
  const has = Boolean(np && np.hasSession && np.title);
  mod.classList.toggle('idle', !has);
  if (has) {
    title.textContent = np.title;
    artist.textContent = np.artist || (np.isPlaying ? '正在播放' : '已暂停');
    if (np.thumbnailPath) {
      const url = window.macShell.fileUrl(np.thumbnailPath);
      if (album.getAttribute('src') !== url) album.src = url;
      art.classList.add('has-img');
    } else {
      art.classList.remove('has-img');
    }
  } else {
    title.textContent = '未在播放';
    artist.textContent = '网易云 / QQ 音乐 / Spotify';
    art.classList.remove('has-img');
  }
  setIcon($('btn-playpause'), has && np.isPlaying ? 'pause' : 'play');
}
$('cc-album').addEventListener('error', () => $('cc-art').classList.remove('has-img'));

document.querySelectorAll('[data-media]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const action = btn.getAttribute('data-media');
    if (action === 'playpause') {
      // 先把按钮翻过来，SMTC 轮询 2.8 秒后才会推真实状态
      const playing = $('btn-playpause').dataset.cur === 'pause';
      setIcon($('btn-playpause'), playing ? 'play' : 'pause');
    }
    window.macShell.sendMediaKey(action);
  });
});

// ---------- 详情展开 ----------
const root = $('cc-root');
// 和 macOS 一样：模块展开时整个面板收缩到详情的高度，收回时再长回来
let heightTimer = null;
function animateRootHeight(to, done) {
  clearTimeout(heightTimer);
  const from = root.getBoundingClientRect().height;
  root.style.height = `${from}px`;
  void root.offsetHeight;
  root.style.height = `${to}px`;
  heightTimer = setTimeout(() => { if (done) done(); }, 380);
}
function openDetail(name) {
  let panel = null;
  document.querySelectorAll('.detail-panel').forEach((p) => {
    p.classList.toggle('show', p.id === `detail-${name}`);
    if (p.id === `detail-${name}`) panel = p;
  });
  root.classList.add('detail-open');
  if (panel) animateRootHeight(panel.offsetHeight + 24 + 2);
}
function closeDetail() {
  if (!root.classList.contains('detail-open')) return;
  root.classList.remove('detail-open');
  const main = document.querySelector('.cc-main');
  animateRootHeight(main.offsetHeight + 24 + 2, () => { root.style.height = ''; });
}
document.querySelectorAll('[data-detail]').forEach((el) => {
  el.addEventListener('click', () => openDetail(el.getAttribute('data-detail')));
});
$('cc-detail').addEventListener('click', (e) => { if (e.target === $('cc-detail')) closeDetail(); });
// 点到面板外面（透明窗口的空白处）：和点桌面一样，收起控制中心
document.addEventListener('pointerdown', (e) => {
  if (!root.contains(e.target)) window.macShell.hideControlCenter();
});

// ---------- 底栏 ----------
$('btn-settings').addEventListener('click', () => {
  window.macShell.hideControlCenter();
  window.macShell.openSettings('update');
});
$('btn-lock').addEventListener('click', () => {
  window.macShell.hideControlCenter();
  window.macShell.lockScreen();
});
$('btn-spotlight').addEventListener('click', () => {
  window.macShell.hideControlCenter();
  window.macShell.toggleSpotlight();
});
$('btn-quit').addEventListener('click', () => window.macShell.quitApp());

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (root.classList.contains('detail-open')) closeDetail();
  else window.macShell.hideControlCenter();
});

function applyTheme(theme) {
  document.body.classList.toggle('theme-light', theme === 'light');
  render();
}

async function refreshLive() {
  try { renderVolume(await window.macShell.getVolume()); } catch { }
  try { renderBrightness(await window.macShell.getBrightness()); } catch { }
}

async function init() {
  state = await window.macShell.getState();
  render();
  await refreshLive();
  renderNowPlaying(await window.macShell.getNowPlaying());
  applyTheme(await window.macShell.getResolvedTheme());
  try { renderConnectivity(await window.macShell.getSystemInfo()); } catch { }

  window.macShell.onStateUpdate((st) => { state = st; render(); });
  window.macShell.onMediaUpdate((np) => renderNowPlaying(np));
  window.macShell.onThemeUpdate(applyTheme);
  window.macShell.onSystemInfo(renderConnectivity);

  // 背景模糊：主程序弹出前截下背后那一块（整个窗口大小），这里按窗口坐标对齐后模糊
  if (window.macShell.onCcBackdrop) {
    const bd = document.getElementById('cc-bd');
    window.macShell.onCcBackdrop((m) => {
      if (!m || !m.path) { document.body.classList.remove('has-bd'); return; }
      const r = root.getBoundingClientRect();
      bd.style.backgroundImage = `url("${window.macShell.fileUrl(m.path, m.v)}")`;
      bd.style.backgroundSize = `${window.innerWidth}px ${window.innerHeight}px`;
      bd.style.backgroundPosition = `${40 - r.left}px ${40 - r.top}px`;
      document.body.classList.add('has-bd');
    });
  }
  // 每次弹出：重播下拉动画、回到主界面、刷新音量亮度
  window.addEventListener('focus', () => {
    root.classList.remove('opening');
    void root.offsetWidth;
    root.classList.add('opening');
    refreshLive();
  });
  // 窗口失焦就被隐藏了：直接复位，下次弹出是主界面
  window.addEventListener('blur', () => setTimeout(() => {
    root.classList.remove('detail-open');
    root.style.height = '';
  }, 120));
}

init();
