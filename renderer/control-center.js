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
  island: '<rect x="3.5" y="7.5" width="17" height="9" rx="4.5"/><circle cx="15.5" cy="12" r="1.8" fill="currentColor" stroke="none"/>',
  cursor: '<path d="M6 3.5l11.5 9.5-5.2.8 2.6 5.6-2.3 1.1-2.6-5.6-4 3.6z" fill="currentColor" stroke-width="1.3"/>',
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
  headphones: '<path d="M4.2 15.5v-3.3a7.8 7.8 0 0 1 15.6 0v3.3"/><rect x="3.4" y="13.6" width="4.4" height="6.6" rx="1.8" fill="currentColor" stroke="none"/><rect x="16.2" y="13.6" width="4.4" height="6.6" rx="1.8" fill="currentColor" stroke="none"/>',
  display: '<rect x="3" y="4.5" width="18" height="12" rx="2.2"/><path d="M9 20h6M12 16.5V20"/>',
  phone: '<rect x="7" y="2.8" width="10" height="18.4" rx="2.6"/><path d="M10.6 5.4h2.8"/>',
  check: '<path d="m5 12.5 4.4 4.4L19 7.4" stroke-width="2.2"/>',
  lockSm: '<rect x="6" y="11" width="12" height="9" rx="2.2" fill="currentColor" stroke="none"/><path d="M8.6 11V8.4a3.4 3.4 0 0 1 6.8 0V11"/>',
  wifi1: '<path d="M2.6 9.3a13.6 13.6 0 0 1 18.8 0" opacity="0.3"/><path d="M5.8 12.7a9 9 0 0 1 12.4 0" opacity="0.3"/><path d="M9 16a4.4 4.4 0 0 1 6 0"/><circle cx="12" cy="19.2" r="1.3" fill="currentColor" stroke="none"/>',
  wifi2: '<path d="M2.6 9.3a13.6 13.6 0 0 1 18.8 0" opacity="0.3"/><path d="M5.8 12.7a9 9 0 0 1 12.4 0"/><path d="M9 16a4.4 4.4 0 0 1 6 0"/><circle cx="12" cy="19.2" r="1.3" fill="currentColor" stroke="none"/>',
  bolt: '<path d="M13.2 2.8 5.6 13h5.6l-1 8.2L18.4 11h-5.6z" fill="currentColor" stroke="none"/>',
  plus: '<path d="M12 5v14M5 12h14" stroke-width="2.4"/>',
  mission: '<rect x="3.5" y="4.5" width="7.2" height="6" rx="1.6"/><rect x="13.3" y="4.5" width="7.2" height="6" rx="1.6"/><rect x="6" y="13.5" width="12" height="6" rx="1.6"/>',
  desktop: '<rect x="3" y="4.5" width="18" height="14" rx="2.6"/><path d="M7.5 15.2h9"/>',
  launchpad: '<rect x="4" y="4" width="4" height="4" rx="1" fill="currentColor" stroke="none"/><rect x="10" y="4" width="4" height="4" rx="1" fill="currentColor" stroke="none"/><rect x="16" y="4" width="4" height="4" rx="1" fill="currentColor" stroke="none"/><rect x="4" y="10" width="4" height="4" rx="1" fill="currentColor" stroke="none"/><rect x="10" y="10" width="4" height="4" rx="1" fill="currentColor" stroke="none"/><rect x="16" y="10" width="4" height="4" rx="1" fill="currentColor" stroke="none"/><rect x="4" y="16" width="4" height="4" rx="1" fill="currentColor" stroke="none"/><rect x="10" y="16" width="4" height="4" rx="1" fill="currentColor" stroke="none"/><rect x="16" y="16" width="4" height="4" rx="1" fill="currentColor" stroke="none"/>',
  centerwin: '<rect x="3" y="4" width="18" height="16" rx="2.6"/><rect x="7.5" y="7.5" width="9" height="9" rx="1.6" fill="currentColor" stroke="none"/>',
  tidy: '<path d="M4 7h16M4 12h11M4 17h7"/><path d="m15 15 2 2 4-4"/>',
  switcher: '<rect x="3" y="6.5" width="7.5" height="11" rx="2"/><rect x="13.5" y="6.5" width="7.5" height="11" rx="2"/>',
  todo: '<path d="m4.5 7.5 2 2 3.5-3.5M12.5 7.5h7M4.5 16.5l2 2 3.5-3.5M12.5 16.5h7"/>',
  files: '<path d="M3.5 6.5A2 2 0 0 1 5.5 4.5h4l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  timer: '<circle cx="12" cy="13" r="7"/><path d="M12 13V9.5M9.5 3.5h5"/>',
  gauge: '<path d="M4.5 16.5a8 8 0 1 1 15 0"/><path d="m12 14 4-4"/>',
  cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3.5v3M16 3.5v3"/>',
  sparkle: '<path d="m12 3 2.1 6.4L20.5 11.5l-6.4 2.1L12 20l-2.1-6.4-6.4-2.1 6.4-2.1z" fill="currentColor" stroke="none"/>',
  bell: '<path d="M6.5 15.5h11l-1.4-2.2V10a4.1 4.1 0 1 0-8.2 0v3.3z"/><path d="M10 18a2 2 0 0 0 4 0"/>',
  motion: '<circle cx="15" cy="12" r="5"/><path d="M3.5 12h4M5.5 8.5h3M5.5 15.5h3"/>',
  trash: '<path d="M4.5 7h15M9.5 4.5h5M7 7l1 12.5a1.5 1.5 0 0 0 1.5 1.5h5a1.5 1.5 0 0 0 1.5-1.5L17 7"/>',
  sleep: '<path d="M18.5 14.5A7.5 7.5 0 0 1 9.5 5.5a7.5 7.5 0 1 0 9 9z"/><path d="M15 4h4l-4 4h4"/>',
  forcequit: '<circle cx="12" cy="12" r="8.5"/><path d="m9 9 6 6M15 9l-6 6"/>',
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
  setOn('btn-island', s.islandEnabled !== false);
  setOn('btn-autostart', s.autoStart);
  setOn('btn-cursor', s.macCursorEnabled);
  setOn('btn-widgets', s.widgetsEnabled);
  // 专注模式 = MacGlass 的勿扰：开着时通知不弹横幅
  setOn('btn-focus', s.doNotDisturb);
  $('focus-sub').textContent = s.doNotDisturb ? '勿扰模式' : '关闭';

  const tm = s.themeMode || 'dark';
  const dark = tm === 'auto' ? !document.body.classList.contains('theme-light') : tm === 'dark';
  setOn('btn-theme', dark);
  $('theme-label').textContent = '深色模式';
  $('theme-sub').textContent = tm === 'auto' ? '自动' : (dark ? '开' : '关');
  document.querySelectorAll('[data-theme]').forEach((el) => el.classList.toggle('on', el.getAttribute('data-theme') === tm));
  const activeScene = state.activeDockScene || 'default';
  document.querySelectorAll('#cc-scene-pills .scene-pill').forEach((btn) => {
    btn.classList.toggle('on', btn.dataset.scene === activeScene);
  });
  applyCcLayout(s.ccLayout);
  syncDynamicTileStates();
  if (window.mgI18n) window.mgI18n.apply(s.language || 'zh-CN');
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
$('btn-island').addEventListener('click', () => toggleSetting('islandEnabled', true));
$('btn-autostart').addEventListener('click', () => toggleSetting('autoStart', false));
$('btn-cursor').addEventListener('click', () => toggleSetting('macCursorEnabled', false));
$('btn-widgets').addEventListener('click', () => toggleSetting('widgetsEnabled', false));
$('btn-focus').addEventListener('click', () => toggleSetting('doNotDisturb', false));

// 性能加速 + 安全内存整理
let perfState = null;
let perfTrimReset = null;
function fmtMb(mb) {
  const n = Number(mb) || 0;
  return n >= 1024 ? `${(n / 1024).toFixed(1)} GB` : `${Math.round(n)} MB`;
}
function renderPerf(p) {
  if (p) perfState = p;
  const st = perfState;
  const s = (state && state.settings) || {};
  const active = st ? Boolean(st.active) : Boolean(s.perfBoostManual);
  setOn('btn-perf', active);
  const sub = $('perf-sub');
  if (!sub) return;
  if (!st) {
    sub.textContent = active ? '加速中 · 后台已降噪' : (s.perfAutoGame !== false ? '就绪 · 全屏游戏自动开启' : '关闭');
    return;
  }
  const mem = st.memLoadPct > 0 ? ` · 内存 ${st.memLoadPct}%` : '';
  const pwr = st.powerName ? ` · ${st.powerName}` : '';
  if (active) {
    sub.textContent = (st.reason === 'game' ? '游戏自动加速' : '已开启') + pwr + mem;
  } else {
    sub.textContent = (st.perfAutoGame !== false ? '游戏自动' : '关闭') + mem;
  }
}
$('btn-perf')?.addEventListener('click', async (e) => {
  if (e.target.closest('#btn-perf-trim')) return;
  const next = !(perfState ? perfState.perfBoostManual : Boolean(state && state.settings && state.settings.perfBoostManual));
  setOn('btn-perf', next);
  try {
    if (window.macShell.perfSetManual) renderPerf(await window.macShell.perfSetManual(next));
  } catch { }
});
$('btn-perf-trim')?.addEventListener('click', async (e) => {
  e.stopPropagation();
  const btn = $('btn-perf-trim');
  if (!btn || btn.disabled || !window.macShell.perfTrimMemory) return;
  clearTimeout(perfTrimReset);
  btn.disabled = true;
  btn.classList.remove('done');
  btn.textContent = '整理中…';
  try {
    const r = await window.macShell.perfTrimMemory();
    if (r && r.status) renderPerf(r.status);
    btn.classList.add('done');
    btn.textContent = r && r.freedMb > 0 ? `已释放 ${fmtMb(r.freedMb)}` : '已整理';
  } catch {
    btn.textContent = '整理内存';
  } finally {
    btn.disabled = false;
    perfTrimReset = setTimeout(() => {
      btn.classList.remove('done');
      btn.textContent = '整理内存';
    }, 3000);
  }
});

// 深色模式小开关：和 macOS 一样只在深/浅之间切；「自动」在显示器详情里选
$('btn-theme').addEventListener('click', () => {
  const dark = $('btn-theme').classList.contains('on');
  window.macShell.updateSettings({ themeMode: dark ? 'light' : 'dark' });
});
document.querySelectorAll('[data-theme]').forEach((el) => {
  el.addEventListener('click', () => window.macShell.updateSettings({ themeMode: el.getAttribute('data-theme') }));
});
document.querySelectorAll('#cc-scene-pills .scene-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    const id = btn.dataset.scene;
    if (id && window.macShell.switchDockScene) window.macShell.switchDockScene(id);
  });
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
      if (el.classList.contains('disabled')) return;
      e.preventDefault();
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : -e.deltaY;
      commit(value + (d > 0 ? 3 : -3));
    }, { passive: false });
    el.addEventListener('keydown', (e) => {
      if (el.classList.contains('disabled')) return;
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
    if (action === 'playpause' && !$('mod-media').classList.contains('idle')) {
      // 先把按钮翻过来，SMTC 轮询 2.8 秒后才会推真实状态（空闲无会话时不误翻成暂停图标）
      const playing = $('btn-playpause').dataset.cur === 'pause';
      setIcon($('btn-playpause'), playing ? 'play' : 'pause');
    }
    window.macShell.sendMediaKey(action);
  });
});

// ---------- 详情里的列表：声音输出设备 / Wi-Fi / 蓝牙 ----------
const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function devRow({ icon, name, on, st, tail, busy }) {
  return `<div class="dev-row${busy ? ' busy' : ''}"><div class="circle${on ? ' on' : ''}">${svg(icon)}</div><span class="nm">${esc(name)}</span>${st != null ? `<span class="st">${esc(st)}</span>` : ''}${tail ? `<span class="tail">${svg(tail)}</span>` : ''}</div>`;
}
// 列表内容变了，面板高度跟着变（详情开着时）
function refitDetail() {
  const panel = document.querySelector('.detail-panel.show');
  if (panel && root.classList.contains('detail-open')) animateRootHeight(Math.min(window.innerHeight - 16, panel.offsetHeight + 24 + 2));
}
function sys(cmd, args) { return window.macShell.ccSys ? window.macShell.ccSys(cmd, args).catch(() => null) : Promise.resolve(null); }

// 声音：输出设备（名字里看得出是耳机 / 显示器的换个图标）
function audioIcon(name) {
  if (/耳机|headphone|headset|airpods|buds|earphone/i.test(name)) return 'headphones';
  if (/nvidia|amd high definition|intel.*display|hdmi|displayport|显示器|monitor/i.test(name)) return 'display';
  return 'speaker';
}
// 「扬声器 (HECATE G1500 BAR)」→「HECATE G1500 BAR」；「Q32G11ZNE (NVIDIA High Definition Audio)」→「Q32G11ZNE」
function audioName(name) {
  const m = /^(.*?)\s*\((.+)\)\s*$/.exec(name || '');
  if (!m) return name || '未知设备';
  return !m[1] || /^(扬声器|speakers?|耳机|headphones?|耳麦|headset|数字输出|digital output|线路输出|line out)$/i.test(m[1]) ? m[2] : m[1];
}
let audioDevs = [];
async function loadAudio() {
  const list = await sys('audio-devices');
  if (!Array.isArray(list)) return;
  audioDevs = list;
  renderAudio();
}
function renderAudio(busyId) {
  const box = $('audio-out');
  if (!audioDevs.length) { box.innerHTML = '<div class="dev-empty">没有可用的输出设备</div>'; refitDetail(); return; }
  box.innerHTML = audioDevs.map((d) => devRow({ icon: audioIcon(d.name), name: audioName(d.name), on: d.default, busy: d.id === busyId, st: d.id === busyId ? '' : null })).join('');
  [...box.children].forEach((row, i) => row.addEventListener('click', () => pickAudio(audioDevs[i])));
  refitDetail();
}
async function pickAudio(d) {
  if (!d || d.default) return;
  // 先把选中状态切过去（跟手），再真正设置，设置完以系统为准
  audioDevs.forEach((x) => { x.default = x.id === d.id; });
  renderAudio(d.id);
  await sys('audio-set-default', [d.id]);
  await loadAudio();
  refreshLive();
}

// Wi-Fi：已知网络 / 其他网络；点已知的直接连，点没连过的就地输密码
let wifi = null;
let wifiBusy = '';
let joinFor = '';
let joinErr = '';
// 密码框里已经打的字：列表随时会重画（扫描完成、连接中刷新），重画后放回去，不能清空
let joinPwd = '';
let joinFocusedFor = '';
function sigIcon(n) { return n.signal >= 70 ? 'wifi' : n.signal >= 40 ? 'wifi2' : 'wifi1'; }
async function loadWifi(scan) {
  const r = await sys('wifi-list', scan ? ['scan'] : []);
  if (!r || r.ok === false) {
    wifi = { noWifi: true, on: false, networks: [] };
  } else wifi = r;
  renderWifi();
}
function renderWifi() {
  if (!wifi) return;
  const on = wifi.on !== false && !wifi.noWifi;
  $('wifi-switch').classList.toggle('on', on);
  $('wifi-circle').classList.toggle('on', on);
  const nets = (wifi.networks || []).slice().sort((a, b) => (b.connected - a.connected) || (b.signal - a.signal));
  const known = nets.filter((n) => n.known || n.connected);
  const other = nets.filter((n) => !n.known && !n.connected).slice(0, 12);
  const rowHtml = (n) => {
    let h = devRow({ icon: sigIcon(n), name: n.ssid, on: n.connected, busy: wifiBusy === n.ssid, st: wifiBusy === n.ssid ? '正在连接' : n.connected ? '已连接' : null, tail: n.secure ? 'lockSm' : null });
    if (joinFor === n.ssid) {
      h += `<div class="join-box"><input type="password" placeholder="输入「${esc(n.ssid)}」的密码" /><button>加入</button></div>`;
      if (joinErr) h += `<div class="join-err">${esc(joinErr)}</div>`;
    }
    return h;
  };
  const hadFocus = Boolean(document.activeElement && document.activeElement.closest && document.activeElement.closest('.join-box'));
  const fill = (box, list, emptyText) => {
    box.innerHTML = list.length ? list.map(rowHtml).join('') : (emptyText ? `<div class="dev-empty">${emptyText}</div>` : '');
    box.querySelectorAll('.dev-row').forEach((row, i) => row.addEventListener('click', () => pickWifi(list[i])));
    const input = box.querySelector('.join-box input');
    if (input) {
      const btn = box.querySelector('.join-box button');
      const go = () => joinWifi(joinFor, input.value);
      btn.addEventListener('click', go);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); if (e.key !== 'Escape') e.stopPropagation(); });
      input.addEventListener('input', () => { joinPwd = input.value; });
      input.value = joinPwd;
      // 第一次出来时、或者重画前光标就在密码框里：放回光标（放在末尾）
      if (joinFocusedFor !== joinFor || hadFocus) {
        joinFocusedFor = joinFor;
        setTimeout(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }, hadFocus ? 0 : 30);
      }
    }
  };
  const emptyKnown = wifi.noWifi ? '这台电脑没有无线网卡' : !on ? 'Wi-Fi 已关闭' : '';
  fill($('wifi-known'), on ? known : [], emptyKnown);
  $('wifi-known-title').style.display = on && !known.length ? 'none' : '';
  fill($('wifi-other'), on ? other : [], on && !other.length && !known.length ? '没有找到网络' : '');
  $('wifi-other-title').style.display = on && other.length ? '' : 'none';
  refitDetail();
}
async function pickWifi(n) {
  if (!n || n.connected || wifiBusy) return;
  joinErr = '';
  if (n.known && n.profile) {
    wifiBusy = n.ssid; joinFor = ''; renderWifi();
    await sys('wifi-connect', [n.profile]);
    // 连接要一两秒：等它连上再刷新
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 700));
      await loadWifi(false);
      if ((wifi.networks || []).some((x) => x.ssid === n.ssid && x.connected)) break;
    }
    wifiBusy = ''; renderWifi();
    return;
  }
  if (!n.secure) { joinWifi(n.ssid, ''); return; }
  joinFor = joinFor === n.ssid ? '' : n.ssid;
  joinPwd = ''; joinFocusedFor = '';
  renderWifi();
}
async function joinWifi(ssid, password) {
  if (!ssid || wifiBusy) return;
  const n = (wifi.networks || []).find((x) => x.ssid === ssid);
  // WPA 至少 8 位；老的 WEP 是 5 或 13 位
  if (n && n.secure && password.length < 8 && password.length !== 5) { joinErr = '密码至少 8 位'; renderWifi(); return; }
  wifiBusy = ssid; joinErr = ''; renderWifi();
  // 按原始字节认网络（名字可能是 GBK 编码，解出来的文字对不上）
  const key = n && n.hex ? 'hex:' + n.hex : ssid;
  const r = await sys('wifi-join', password ? [key, password] : [key]);
  wifiBusy = '';
  if (r && r.ok) { joinFor = ''; joinPwd = ''; await loadWifi(false); return; }
  if (r && r.reason === 'unsupported') {
    // 企业网络要账号登录：交给 Windows 的网络面板
    joinFor = '';
    window.macShell.hideControlCenter();
    window.macShell.launchTarget('ms-availablenetworks:');
    return;
  }
  joinErr = '无法加入：密码不正确或信号太弱';
  renderWifi();
}
$('wifi-switch').addEventListener('click', async () => {
  if (!wifi || wifi.noWifi) return;
  const next = !$('wifi-switch').classList.contains('on');
  $('wifi-switch').classList.toggle('on', next);
  const r = await sys('wifi-radio', [next ? 'on' : 'off']);
  if (!r || !r.ok) {
    // 这台电脑不让程序开关无线网卡：打开 Windows 的 Wi-Fi 设置
    window.macShell.hideControlCenter();
    window.macShell.launchTarget('ms-settings:network-wifi');
    return;
  }
  setTimeout(() => loadWifi(next), 900);
});

// 蓝牙：已配对的设备，连着的是蓝色；点了打开 Windows 蓝牙设置去连接 / 断开
function btIcon(name) {
  if (/airpods|buds|耳机|headphone|headset|earphone|beats/i.test(name)) return 'headphones';
  if (/iphone|phone|手机|galaxy|pixel|huawei|xiaomi|redmi|oppo|vivo|honor|荣耀/i.test(name)) return 'phone';
  return 'bluetooth';
}
async function loadBt() {
  const list = await sys('bt-list');
  const box = $('bt-list');
  if (!Array.isArray(list) || !list.length) { box.innerHTML = '<div class="dev-empty">没有配对过的设备</div>'; refitDetail(); return; }
  list.sort((a, b) => b.connected - a.connected);
  box.innerHTML = list.map((d) => devRow({ icon: btIcon(d.name), name: d.name, on: d.connected, st: d.connected ? '已连接' : '未连接' })).join('');
  [...box.children].forEach((row) => row.addEventListener('click', () => {
    window.macShell.hideControlCenter();
    window.macShell.launchTarget('ms-settings:bluetooth');
  }));
  refitDetail();
}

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
  if (panel) animateRootHeight(Math.min(window.innerHeight - 16, panel.offsetHeight + 24 + 2));
  if (name === 'sound') loadAudio();
  if (name === 'wifi') { joinFor = ''; joinErr = ''; joinPwd = ''; joinFocusedFor = ''; if (wifi) renderWifi(); loadWifi(false).then(() => { if (root.classList.contains('detail-open')) loadWifi(true); }); }
  if (name === 'bt') loadBt();
  if (name === 'gallery') {
    const inp = $('gal-search');
    if (inp) inp.value = '';
    renderCcGallery('');
    setTimeout(() => { if (inp) inp.focus(); }, 60);
  }
}
function closeDetail() {
  if (!root.classList.contains('detail-open')) return;
  root.classList.remove('detail-open');
  const main = document.querySelector('.cc-main');
  animateRootHeight(Math.min(window.innerHeight - 16, main.offsetHeight + 24 + 2), () => { root.style.height = ''; });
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

// ---------- 可自定义布局编辑 + 控制库（1:1 macOS Sequoia / iOS 18 自由添加、排序、移除任意功能） ----------
const CC_DEFAULT_STRIPS = ['display', 'sound', 'media', 'perf', 'tiles', 'scene'];
// 台前调度从顶部移进快捷开关（v2）：默认 8 个，两列四行
const CC_DEFAULT_TILES = ['stage', 'taskbar', 'quicklook', 'autohide', 'island', 'widgets', 'cursor', 'autostart'];
// 写在 HTML 里的固定开关（移除时只隐藏，不删节点）
const CC_BUILTIN_TILE_IDS = new Set([...document.querySelectorAll('#cc-tiles-grid > .cc-tile-item[data-tile]')].map((el) => el.dataset.tile));

// 29 项全真实可用控制库（支持任意添加到控制中心快捷网格，点击即生效，拖拽自由排位）
const CC_TILE_CATALOG = [
  // 窗口与桌面
  { id: 'stage', cat: '窗口与桌面', label: '台前调度', desc: '1:1 macOS 多工作区侧栏', icon: 'stage', isOn: (s) => Boolean(s.stageManagerEnabled), run: () => toggleSetting('stageManagerEnabled', false) },
  { id: 'mission', cat: '窗口与桌面', label: '调度中心', desc: '一览全部桌面窗口', icon: 'mission', run: () => { window.macShell.hideControlCenter(); window.macShell.toggleMissionControl('all'); } },
  { id: 'desktop', cat: '窗口与桌面', label: '显示桌面', desc: '一键推开/还原全部窗口', icon: 'desktop', run: () => { window.macShell.hideControlCenter(); window.macShell.showDesktop(); } },
  { id: 'launchpad', cat: '窗口与桌面', label: '启动台', desc: '全屏液态玻璃应用网格', icon: 'launchpad', run: () => { window.macShell.hideControlCenter(); window.macShell.toggleLaunchpad(); } },
  { id: 'centerwin', cat: '窗口与桌面', label: '窗口居中', desc: '当前前台窗口居中避让', icon: 'centerwin', run: () => { window.macShell.hideControlCenter(); if (window.macShell.stageCenterFg) window.macShell.stageCenterFg(); } },
  { id: 'editwidgets', cat: '窗口与桌面', label: '编辑小组件', desc: '打开桌面小组件组件库', icon: 'widgets', run: () => { window.macShell.hideControlCenter(); if (window.macShell.editWidgets) window.macShell.editWidgets(); } },
  { id: 'tidyicons', cat: '窗口与桌面', label: '整理图标', desc: '按 macOS 风格整理桌面', icon: 'tidy', run: () => { window.macShell.hideControlCenter(); if (window.macShell.arrangeDesktop) window.macShell.arrangeDesktop('cleanup'); } },
  { id: 'switcher', cat: '窗口与桌面', label: '应用切换器', desc: '呼出 Alt+Tab 液态切换器', icon: 'switcher', run: () => { window.macShell.hideControlCenter(); window.macShell.toggleSwitcher(); } },
  // 灵动岛与效率
  { id: 'hub_todo', cat: '灵动岛与效率', label: '灵动待办', desc: '打开灵动岛待办清单', icon: 'todo', run: () => { window.macShell.hideControlCenter(); if (window.macShell.openIslandTab) window.macShell.openIslandTab('todo'); } },
  { id: 'hub_files', cat: '灵动岛与效率', label: '文件中转站', desc: '打开灵动岛拖拽暂存台', icon: 'files', run: () => { window.macShell.hideControlCenter(); if (window.macShell.openIslandTab) window.macShell.openIslandTab('files'); } },
  { id: 'hub_focus', cat: '灵动岛与效率', label: '番茄专注', desc: '打开灵动岛专注计时器', icon: 'timer', run: () => { window.macShell.hideControlCenter(); if (window.macShell.openIslandTab) window.macShell.openIslandTab('focus'); } },
  { id: 'hub_sys', cat: '灵动岛与效率', label: '系统监控', desc: '查看实时 CPU/内存/网速', icon: 'gauge', run: () => { window.macShell.hideControlCenter(); if (window.macShell.openIslandTab) window.macShell.openIslandTab('sys'); } },
  { id: 'hub_cal', cat: '灵动岛与效率', label: '日程日历', desc: '打开灵动岛日程与日历', icon: 'cal', run: () => { window.macShell.hideControlCenter(); if (window.macShell.openIslandTab) window.macShell.openIslandTab('cal'); } },
  { id: 'hub_ai', cat: '灵动岛与效率', label: 'AI 助手', desc: '呼出灵动岛 AI 对话面板', icon: 'sparkle', run: () => { window.macShell.hideControlCenter(); if (window.macShell.openIslandTab) window.macShell.openIslandTab('ai'); } },
  { id: 'notif', cat: '灵动岛与效率', label: '通知中心', desc: '展开/收起右侧通知中心', icon: 'bell', run: () => { window.macShell.hideControlCenter(); window.macShell.toggleNotif(); } },
  // 外观与常用开关
  { id: 'taskbar', cat: '外观与交互', label: '隐藏任务栏', desc: '隐藏 Windows 原生任务栏', icon: 'taskbar', isOn: (s) => Boolean(s.hideWindowsTaskbar) },
  { id: 'quicklook', cat: '外观与交互', label: '空格预览', desc: '选中文件按空格快速查看', icon: 'eye', isOn: (s) => s.quickLookEnabled !== false },
  { id: 'autohide', cat: '外观与交互', label: 'Dock 避让', desc: '自动隐藏并智能避让窗口', icon: 'dock', isOn: (s) => s.dockAutoHide === true },
  { id: 'island', cat: '外观与交互', label: '灵动岛', desc: '开关顶部灵动岛交互胶囊', icon: 'island', isOn: (s) => s.islandEnabled !== false },
  { id: 'cursor', cat: '外观与交互', label: '高分指针', desc: '4× 超采样 macOS 指针', icon: 'cursor', isOn: (s) => Boolean(s.macCursorEnabled) },
  { id: 'widgets', cat: '外观与交互', label: '桌面小组件', desc: '显示/隐藏桌面液态小组件', icon: 'widgets', isOn: (s) => Boolean(s.widgetsEnabled) },
  { id: 'screenshot', cat: '外观与交互', label: '截屏', desc: '唤起系统截屏工具', icon: 'screenshot' },
  { id: 'reducemotion', cat: '外观与交互', label: '减弱动态', desc: '关闭过渡动画更省电', icon: 'motion', isOn: (s) => s.reduceMotion === true, run: () => toggleSetting('reduceMotion', false) },
  { id: 'perfgame', cat: '外观与交互', label: '游戏加速', desc: '全屏游戏自动开启性能加速', icon: 'bolt', isOn: (s) => s.perfAutoGame !== false, run: () => toggleSetting('perfAutoGame', true) },
  // 系统与电源
  { id: 'autostart', cat: '系统与电源', label: '开机自启', desc: '随 Windows 登录自动启动', icon: 'power', isOn: (s) => Boolean(s.autoStart) },
  { id: 'trimmem', cat: '系统与电源', label: '整理内存', desc: '温和释放闲置内存不关软件', icon: 'bolt', run: () => { if (window.macShell.perfTrimMemory) window.macShell.perfTrimMemory().then((r) => { if (r && r.status) renderPerf(r.status); }).catch(() => { }); } },
  { id: 'peektaskbar', cat: '系统与电源', label: '看任务栏', desc: '临时显示原生任务栏 6 秒', icon: 'taskbar', run: () => { window.macShell.hideControlCenter(); if (window.macShell.peekNativeTaskbar) window.macShell.peekNativeTaskbar(); } },
  { id: 'forcequit', cat: '系统与电源', label: '强制退出', desc: '结束无响应的应用进程', icon: 'forcequit', run: () => { window.macShell.hideControlCenter(); window.macShell.toggleForceQuit(); } },
  { id: 'recycle', cat: '系统与电源', label: '回收站', desc: '快速打开 Windows 回收站', icon: 'trash', run: () => { window.macShell.hideControlCenter(); if (window.macShell.openRecycleBin) window.macShell.openRecycleBin(); } },
  { id: 'winsettings', cat: '系统与电源', label: '系统设置', desc: '打开 Windows 系统设置', icon: 'gear', run: () => { window.macShell.hideControlCenter(); window.macShell.launchTarget('ms-settings:'); } },
  { id: 'sleep', cat: '系统与电源', label: '睡眠', desc: '立即让电脑进入睡眠状态', icon: 'sleep', run: () => { window.macShell.hideControlCenter(); if (window.macShell.systemPower) window.macShell.systemPower('sleep'); } },
];
const CC_TILE_MAP = new Map(CC_TILE_CATALOG.map((c) => [c.id, c]));

let ccEditing = false;
let ccLayoutCur = { strips: [...CC_DEFAULT_STRIPS], tiles: [...CC_DEFAULT_TILES], hiddenStrips: [], hiddenTiles: [], customTiles: true, v: 2 };
let ccDragKind = '';
let ccDragId = '';

function normCcLayout(raw) {
  const uniq = (arr, allow) => {
    const out = [];
    const seen = new Set();
    for (const x of (Array.isArray(arr) ? arr : [])) {
      if (allow.includes(x) && !seen.has(x)) { seen.add(x); out.push(x); }
    }
    for (const x of allow) if (!seen.has(x)) out.push(x);
    return out;
  };
  const r = (raw && typeof raw === 'object') ? raw : {};
  let activeTiles;
  if (r.customTiles && Array.isArray(r.tiles)) {
    const seen = new Set();
    activeTiles = [];
    for (const id of r.tiles) {
      if (CC_TILE_MAP.has(id) && !seen.has(id)) { seen.add(id); activeTiles.push(id); }
    }
    // v2 以前台前调度固定在顶部：升级时放进快捷开关第一个，不让它凭空消失
    if (r.v !== 2 && !seen.has('stage')) activeTiles.unshift('stage');
  } else {
    // 兼容旧版 { tiles, hiddenTiles } 配置
    const oldOrder = uniq(r.tiles, CC_DEFAULT_TILES);
    const oldHidden = new Set(Array.isArray(r.hiddenTiles) ? r.hiddenTiles : []);
    activeTiles = oldOrder.filter((id) => !oldHidden.has(id));
  }
  return {
    strips: uniq(r.strips, CC_DEFAULT_STRIPS),
    tiles: activeTiles,
    hiddenStrips: (Array.isArray(r.hiddenStrips) ? r.hiddenStrips : []).filter((x) => CC_DEFAULT_STRIPS.includes(x) && x !== 'tiles'),
    hiddenTiles: [],
    customTiles: true,
    v: 2,
  };
}

function wireTileDrag(el) {
  if (!el || el.__ccDragWired) return;
  el.__ccDragWired = true;
  el.addEventListener('dragstart', (e) => {
    if (!ccEditing) { e.preventDefault(); return; }
    e.stopPropagation();
    ccDragKind = 'tile';
    ccDragId = el.dataset.tile;
    el.classList.add('cc-dragging');
    try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ccDragId); } catch { }
  });
  el.addEventListener('dragend', () => {
    el.classList.remove('cc-dragging');
    document.querySelectorAll('.cc-drop-over').forEach((x) => x.classList.remove('cc-drop-over'));
    ccDragKind = ''; ccDragId = '';
  });
  el.addEventListener('dragover', (e) => {
    if (!ccEditing || ccDragKind !== 'tile' || el.dataset.tile === ccDragId) return;
    e.preventDefault();
    e.stopPropagation();
    el.classList.add('cc-drop-over');
  });
  el.addEventListener('dragleave', () => el.classList.remove('cc-drop-over'));
  el.addEventListener('drop', (e) => {
    if (!ccEditing || ccDragKind !== 'tile' || !ccDragId || el.dataset.tile === ccDragId) return;
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove('cc-drop-over');
    const arr = [...ccLayoutCur.tiles];
    const from = arr.indexOf(ccDragId);
    const to = arr.indexOf(el.dataset.tile);
    if (from >= 0 && to >= 0 && from !== to) {
      const [mv] = arr.splice(from, 1);
      arr.splice(to, 0, mv);
      ccLayoutCur.tiles = arr;
      applyCcLayout(ccLayoutCur);
      saveCcLayout();
    }
  });
}

function ensureTileNode(id, tilesBox) {
  let el = tilesBox.querySelector(`:scope > .cc-tile-item[data-tile="${id}"]`);
  if (el) return el;
  const meta = CC_TILE_MAP.get(id);
  if (!meta) return null;
  el = document.createElement('div');
  el.className = 'mod tile press cc-tile-item';
  el.dataset.tile = meta.id;
  el.dataset.tileLabel = meta.label;
  el.dataset.dynamicTile = '1';
  el.title = meta.desc || meta.label;
  el.innerHTML = `<button class="cc-hide-btn" data-hide-tile="${meta.id}" title="移除">−</button><div class="circle">${svg(meta.icon)}</div><div class="tile-text"><div class="label">${esc(meta.label)}</div><div class="sub tile-sub"></div></div>`;
  el.addEventListener('click', () => {
    if (ccEditing) return;
    if (typeof meta.run === 'function') meta.run();
  });
  wireTileDrag(el);
  tilesBox.appendChild(el);
  return el;
}

// 开关类控制在名称下面写「开 / 关」（和 macOS 2×1 控制一样），动作类（截屏、调度中心…）只写名称
function syncDynamicTileStates() {
  const s = (state && state.settings) || {};
  const tilesBox = $('cc-tiles-grid');
  if (!tilesBox) return;
  tilesBox.querySelectorAll(':scope > .cc-tile-item[data-tile]').forEach((el) => {
    const meta = CC_TILE_MAP.get(el.dataset.tile);
    const isToggle = Boolean(meta && typeof meta.isOn === 'function');
    if (isToggle && el.dataset.dynamicTile === '1') el.classList.toggle('on', Boolean(meta.isOn(s)));
    const sub = el.querySelector('.tile-sub');
    if (sub) {
      const txt = isToggle ? (meta.isOn(s) ? '开' : '关') : '';
      if (sub.textContent !== txt) sub.textContent = txt;
    }
  });
}

function applyCcLayout(raw) {
  ccLayoutCur = normCcLayout(raw);
  const stripsBox = $('cc-strips');
  const tilesBox = $('cc-tiles-grid');
  if (stripsBox) {
    const map = {};
    stripsBox.querySelectorAll(':scope > .cc-strip-item[data-strip]').forEach((el) => { map[el.dataset.strip] = el; });
    ccLayoutCur.strips.forEach((id) => {
      const el = map[id];
      if (!el) return;
      el.classList.toggle('cc-hidden', ccLayoutCur.hiddenStrips.includes(id));
      stripsBox.appendChild(el);
    });
  }
  if (tilesBox) {
    const activeSet = new Set(ccLayoutCur.tiles);
    // 先把移除的内置开关隐藏、移除的动态开关从 DOM 摘除
    [...tilesBox.querySelectorAll(':scope > .cc-tile-item[data-tile]')].forEach((el) => {
      const id = el.dataset.tile;
      wireTileDrag(el);
      if (!activeSet.has(id)) {
        if (CC_BUILTIN_TILE_IDS.has(id)) el.classList.add('cc-hidden');
        else el.remove();
      }
    });
    // 按自定义顺序排入全部启用项
    ccLayoutCur.tiles.forEach((id) => {
      const el = ensureTileNode(id, tilesBox);
      if (!el) return;
      el.classList.remove('cc-hidden');
      el.draggable = ccEditing;
      tilesBox.appendChild(el);
    });
  }
  syncDynamicTileStates();
  renderCcHiddenBar();
  if (root.classList.contains('detail-open') && $('detail-gallery')?.classList.contains('show')) {
    renderCcGallery(($('gal-search') && $('gal-search').value) || '');
  }
}

function saveCcLayout() {
  if (state && state.settings) state.settings.ccLayout = JSON.parse(JSON.stringify(ccLayoutCur));
  window.macShell.updateSettings({ ccLayout: ccLayoutCur });
}

function renderCcHiddenBar() {
  const bar = $('cc-hidden-bar');
  if (!bar) return;
  bar.innerHTML = '';
  const items = [];
  ccLayoutCur.hiddenStrips.forEach((id) => {
    const el = document.querySelector(`.cc-strip-item[data-strip="${id}"]`);
    items.push({ kind: 'strip', id, label: (el && el.dataset.stripLabel) || id });
  });
  bar.classList.toggle('has-items', items.length > 0);
  if (!items.length) return;
  const title = document.createElement('div');
  title.className = 'cc-hidden-title';
  title.textContent = '已隐藏的大模块（点击恢复显示）：';
  bar.appendChild(title);
  items.forEach((it) => {
    const btn = document.createElement('button');
    btn.className = 'cc-restore-chip';
    btn.textContent = `+ ${it.label}`;
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      ccLayoutCur.hiddenStrips = ccLayoutCur.hiddenStrips.filter((x) => x !== it.id);
      applyCcLayout(ccLayoutCur);
      saveCcLayout();
    });
    bar.appendChild(btn);
  });
}

const STRIP_ICONS = { display: 'sun', sound: 'speaker', media: 'note', perf: 'bolt', scene: 'dock' };
function renderCcGallery(query = '') {
  const box = $('gal-list');
  if (!box) return;
  const q = String(query || '').trim().toLowerCase();
  const activeSet = new Set(ccLayoutCur.tiles);
  box.innerHTML = '';

  // 1) 若有被隐藏的大模块，排在控制库最顶部方便一键加回
  const hidStrips = ccLayoutCur.hiddenStrips
    .map((id) => {
      const el = document.querySelector(`.cc-strip-item[data-strip="${id}"]`);
      return { id, label: (el && el.dataset.stripLabel) || id };
    })
    .filter((x) => !q || x.label.toLowerCase().includes(q));
  if (hidStrips.length) {
    const sec = document.createElement('div');
    sec.innerHTML = '<div class="gal-cat-title">已隐藏的系统模块</div><div class="gal-grid"></div>';
    const g = sec.querySelector('.gal-grid');
    hidStrips.forEach((st) => {
      const card = document.createElement('div');
      card.className = 'gal-card';
      card.title = `把「${st.label}」放回控制中心`;
      card.innerHTML = `<div class="circle">${svg(STRIP_ICONS[st.id] || 'plus')}</div><div class="gal-name">${esc(st.label)}</div><span class="gal-badge">${svg('plus')}</span>`;
      card.addEventListener('click', () => {
        ccLayoutCur.hiddenStrips = ccLayoutCur.hiddenStrips.filter((x) => x !== st.id);
        applyCcLayout(ccLayoutCur);
        saveCcLayout();
      });
      g.appendChild(card);
    });
    box.appendChild(sec);
  }

  // 2) 分类展示全部 29 项可用控制（支持点击一键添加 / 再次点击移除）
  const cats = ['窗口与桌面', '灵动岛与效率', '外观与交互', '系统与电源'];
  let totalMatched = hidStrips.length;
  cats.forEach((cat) => {
    const list = CC_TILE_CATALOG.filter((c) => c.cat === cat && (!q || c.label.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q) || c.id.includes(q)));
    if (!list.length) return;
    totalMatched += list.length;
    const sec = document.createElement('div');
    sec.innerHTML = `<div class="gal-cat-title">${esc(cat)}</div><div class="gal-grid"></div>`;
    const g = sec.querySelector('.gal-grid');
    list.forEach((item) => {
      const added = activeSet.has(item.id);
      const card = document.createElement('div');
      card.className = 'gal-card' + (added ? ' added' : '');
      card.title = `${item.desc}${added ? '（已添加，点按移除）' : '（点按添加）'}`;
      card.innerHTML = `<div class="circle">${svg(item.icon)}</div><div class="gal-name">${esc(item.label)}</div><span class="gal-badge">${svg(added ? 'check' : 'plus')}</span>`;
      card.addEventListener('click', () => {
        if (activeSet.has(item.id)) {
          ccLayoutCur.tiles = ccLayoutCur.tiles.filter((x) => x !== item.id);
        } else {
          ccLayoutCur.tiles = [...ccLayoutCur.tiles, item.id];
        }
        applyCcLayout(ccLayoutCur);
        saveCcLayout();
      });
      g.appendChild(card);
    });
    box.appendChild(sec);
  });

  if (!totalMatched) {
    box.innerHTML = '<div class="dev-empty">没有找到匹配的控制项</div>';
  }
  refitDetail();
}

function setCcEditing(on) {
  ccEditing = Boolean(on);
  document.body.classList.toggle('cc-editing', ccEditing);
  const btn = $('btn-cc-edit');
  if (btn) {
    btn.textContent = ccEditing ? '完成' : '编辑';
    btn.classList.toggle('edit-on', ccEditing);
  }
  document.querySelectorAll('.cc-strip-item[data-strip]').forEach((el) => { el.draggable = ccEditing; });
  document.querySelectorAll('.cc-tile-item[data-tile]').forEach((el) => { el.draggable = ccEditing; });
}

$('btn-cc-edit')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setCcEditing(!ccEditing);
});
$('btn-cc-add-ctrl')?.addEventListener('click', (e) => {
  e.stopPropagation();
  openDetail('gallery');
});
$('btn-gal-back')?.addEventListener('click', (e) => {
  e.stopPropagation();
  closeDetail();
});
$('gal-search')?.addEventListener('input', (e) => {
  renderCcGallery(e.target.value);
});
$('gal-search')?.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') e.stopPropagation();
});
$('btn-cc-reset')?.addEventListener('click', (e) => {
  e.stopPropagation();
  applyCcLayout({ strips: [...CC_DEFAULT_STRIPS], tiles: [...CC_DEFAULT_TILES], hiddenStrips: [], hiddenTiles: [], customTiles: true, v: 2 });
  saveCcLayout();
});

// 编辑态拦截正常按钮点击（仅放行移除红点）
$('cc-strips')?.addEventListener('click', (e) => {
  if (!ccEditing) return;
  const hs = e.target.closest('[data-hide-strip]');
  if (hs) {
    e.stopPropagation();
    const id = hs.getAttribute('data-hide-strip');
    if (id && !ccLayoutCur.hiddenStrips.includes(id)) ccLayoutCur.hiddenStrips.push(id);
    applyCcLayout(ccLayoutCur);
    saveCcLayout();
    return;
  }
  const ht = e.target.closest('[data-hide-tile]');
  if (ht) {
    e.stopPropagation();
    const id = ht.getAttribute('data-hide-tile');
    if (id) ccLayoutCur.tiles = ccLayoutCur.tiles.filter((x) => x !== id);
    applyCcLayout(ccLayoutCur);
    saveCcLayout();
    return;
  }
  e.stopPropagation();
  e.preventDefault();
}, true);

// 拖拽排序（支持整条模块上下排序 & 快捷开关网格 2D 自由排序）
document.querySelectorAll('.cc-tile-item[data-tile]').forEach((el) => wireTileDrag(el));

document.querySelectorAll('.cc-strip-item[data-strip]').forEach((el) => {
  el.addEventListener('dragstart', (e) => {
    if (!ccEditing) { e.preventDefault(); return; }
    if (e.target && e.target.closest && e.target.closest('.cc-tile-item')) return;
    ccDragKind = 'strip';
    ccDragId = el.dataset.strip;
    el.classList.add('cc-dragging');
    try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ccDragId); } catch { }
  });
  el.addEventListener('dragend', () => {
    el.classList.remove('cc-dragging');
    document.querySelectorAll('.cc-drop-over').forEach((x) => x.classList.remove('cc-drop-over'));
    ccDragKind = ''; ccDragId = '';
  });
  el.addEventListener('dragover', (e) => {
    if (!ccEditing || ccDragKind !== 'strip' || el.dataset.strip === ccDragId) return;
    e.preventDefault();
    el.classList.add('cc-drop-over');
  });
  el.addEventListener('dragleave', () => el.classList.remove('cc-drop-over'));
  el.addEventListener('drop', (e) => {
    if (!ccEditing || ccDragKind !== 'strip' || !ccDragId || el.dataset.strip === ccDragId) return;
    e.preventDefault();
    el.classList.remove('cc-drop-over');
    const arr = [...ccLayoutCur.strips];
    const from = arr.indexOf(ccDragId);
    const to = arr.indexOf(el.dataset.strip);
    if (from >= 0 && to >= 0 && from !== to) {
      const [mv] = arr.splice(from, 1);
      arr.splice(to, 0, mv);
      ccLayoutCur.strips = arr;
      applyCcLayout(ccLayoutCur);
      saveCcLayout();
    }
  });
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (root.classList.contains('detail-open')) { closeDetail(); return; }
  if (ccEditing) { setCcEditing(false); return; }
  window.macShell.hideControlCenter();
});

function applyTheme(theme) {
  document.body.classList.toggle('theme-light', theme === 'light');
  render();
}

async function refreshLive() {
  try { renderVolume(await window.macShell.getVolume()); } catch { }
  try { renderBrightness(await window.macShell.getBrightness()); } catch { }
  try { if (window.macShell.perfStatus) renderPerf(await window.macShell.perfStatus()); } catch { }
}

async function init() {
  // 先挂 IPC 监听再做异步拉取，避免启动期间丢事件或单个 IPC 失败导致全部监听未注册
  window.macShell.onStateUpdate((st) => { state = st; render(); renderPerf(); });
  window.macShell.onMediaUpdate((np) => renderNowPlaying(np));
  window.macShell.onThemeUpdate(applyTheme);
  window.macShell.onSystemInfo(renderConnectivity);
  if (window.macShell.onPerfUpdate) window.macShell.onPerfUpdate((p) => renderPerf(p));

  // 背景模糊：主程序弹出前截下背后那一块（整个窗口大小），这里按窗口坐标对齐后模糊
  if (window.macShell.onCcBackdrop) {
    const bd = document.getElementById('cc-bd');
    // 弹出前：先回到动画第一帧，新背景图解码好再换上（主程序等 window.__ccReady 好了才让窗口露出来，不闪）
    window.macShell.onCcBackdrop((m) => {
      root.classList.remove('opening');
      root.classList.add('pre-open');
      window.__ccReadyV = m && m.v;
      if (!m || !m.path) { document.body.classList.remove('has-bd'); window.__ccReady = Promise.resolve(); return; }
      const url = window.macShell.fileUrl(m.path, m.v);
      const img = new Image();
      img.src = url;
      window.__ccReady = Promise.race([img.decode().catch(() => { }), new Promise((r) => setTimeout(r, 150))]).then(() => {
        const r = root.getBoundingClientRect();
        bd.style.backgroundImage = `url("${url}")`;
        bd.style.backgroundSize = `${window.innerWidth}px ${window.innerHeight}px`;
        bd.style.backgroundPosition = `${40 - r.left}px ${40 - r.top}px`;
        document.body.classList.add('has-bd');
      });
    });
  }

  try { state = await window.macShell.getState(); render(); } catch { }
  await refreshLive();
  try { renderNowPlaying(await window.macShell.getNowPlaying()); } catch { }
  try { applyTheme(await window.macShell.getResolvedTheme()); } catch { }
  try { renderConnectivity(await window.macShell.getSystemInfo()); } catch { }
  // 每次弹出：重播下拉动画、回到主界面、刷新音量亮度
  window.addEventListener('focus', () => {
    root.classList.remove('opening');
    void root.offsetWidth;
    root.classList.remove('pre-open');
    root.classList.add('opening');
    refreshLive();
  });
  // 窗口失焦就被隐藏了：直接复位，下次弹出是主界面
  window.addEventListener('blur', () => setTimeout(() => {
    if (ccEditing) setCcEditing(false);
    root.classList.remove('detail-open');
    root.style.height = '';
  }, 120));
}

init();
