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
  headphones: '<path d="M4.2 15.5v-3.3a7.8 7.8 0 0 1 15.6 0v3.3"/><rect x="3.4" y="13.6" width="4.4" height="6.6" rx="1.8" fill="currentColor" stroke="none"/><rect x="16.2" y="13.6" width="4.4" height="6.6" rx="1.8" fill="currentColor" stroke="none"/>',
  display: '<rect x="3" y="4.5" width="18" height="12" rx="2.2"/><path d="M9 20h6M12 16.5V20"/>',
  phone: '<rect x="7" y="2.8" width="10" height="18.4" rx="2.6"/><path d="M10.6 5.4h2.8"/>',
  check: '<path d="m5 12.5 4.4 4.4L19 7.4" stroke-width="2.2"/>',
  lockSm: '<rect x="6" y="11" width="12" height="9" rx="2.2" fill="currentColor" stroke="none"/><path d="M8.6 11V8.4a3.4 3.4 0 0 1 6.8 0V11"/>',
  wifi1: '<path d="M2.6 9.3a13.6 13.6 0 0 1 18.8 0" opacity="0.3"/><path d="M5.8 12.7a9 9 0 0 1 12.4 0" opacity="0.3"/><path d="M9 16a4.4 4.4 0 0 1 6 0"/><circle cx="12" cy="19.2" r="1.3" fill="currentColor" stroke="none"/>',
  wifi2: '<path d="M2.6 9.3a13.6 13.6 0 0 1 18.8 0" opacity="0.3"/><path d="M5.8 12.7a9 9 0 0 1 12.4 0"/><path d="M9 16a4.4 4.4 0 0 1 6 0"/><circle cx="12" cy="19.2" r="1.3" fill="currentColor" stroke="none"/>',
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

// ---------- 详情里的列表：声音输出设备 / Wi-Fi / 蓝牙 ----------
const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function devRow({ icon, name, on, st, tail, busy }) {
  return `<div class="dev-row${busy ? ' busy' : ''}"><div class="circle${on ? ' on' : ''}">${svg(icon)}</div><span class="nm">${esc(name)}</span>${st != null ? `<span class="st">${esc(st)}</span>` : ''}${tail ? `<span class="tail">${svg(tail)}</span>` : ''}</div>`;
}
// 列表内容变了，面板高度跟着变（详情开着时）
function refitDetail() {
  const panel = document.querySelector('.detail-panel.show');
  if (panel && root.classList.contains('detail-open')) animateRootHeight(panel.offsetHeight + 24 + 2);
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
  const fill = (box, list, emptyText) => {
    box.innerHTML = list.length ? list.map(rowHtml).join('') : (emptyText ? `<div class="dev-empty">${emptyText}</div>` : '');
    box.querySelectorAll('.dev-row').forEach((row, i) => row.addEventListener('click', () => pickWifi(list[i])));
    const input = box.querySelector('.join-box input');
    if (input) {
      const btn = box.querySelector('.join-box button');
      const go = () => joinWifi(joinFor, input.value);
      btn.addEventListener('click', go);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); if (e.key !== 'Escape') e.stopPropagation(); });
      setTimeout(() => input.focus(), 30);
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
  renderWifi();
}
async function joinWifi(ssid, password) {
  if (!ssid || wifiBusy) return;
  const n = (wifi.networks || []).find((x) => x.ssid === ssid);
  if (n && n.secure && password.length < 8) { joinErr = '密码至少 8 位'; renderWifi(); return; }
  wifiBusy = ssid; joinErr = ''; renderWifi();
  const r = await sys('wifi-join', password ? [ssid, password] : [ssid]);
  wifiBusy = '';
  if (r && r.ok) { joinFor = ''; await loadWifi(false); return; }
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
  if (panel) animateRootHeight(panel.offsetHeight + 24 + 2);
  if (name === 'sound') loadAudio();
  if (name === 'wifi') { joinFor = ''; joinErr = ''; if (wifi) renderWifi(); loadWifi(false).then(() => { if (root.classList.contains('detail-open')) loadWifi(true); }); }
  if (name === 'bt') loadBt();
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
    root.classList.remove('detail-open');
    root.style.height = '';
  }, 120));
}

init();
