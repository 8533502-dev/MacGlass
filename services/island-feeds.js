// 灵动岛的系统事件（只在 Windows 上跑）：
//   下载完成 —— 盯着「下载」文件夹，新文件写完了就提示（忽略 .crdownload / .part / .tmp 这类半成品）
//   剪贴板图片 —— 剪贴板里新出现图片时提示「已拷贝」并带缩略图
//   麦克风 / 摄像头在用 —— 每 3 秒用 reg query 看一次 CapabilityAccessManager 的 LastUsedTimeStop（0 = 正在用）
// 发给菜单栏：'island-alert'（提示）和 'island-activity'（{ privacy: { mic, cam } }）
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const PARTIAL_RE = /\.(crdownload|part|partial|tmp|temp|download|opdownload|aria2|!ut|bc!|xltd|td|downloading)$/i;
const IMAGE_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;

function start(opts) {
  const { app, clip, nativeImage, send } = opts;
  const quitting = opts.isQuitting || (() => false);
  const timers = [];
  let watcher = null;
  if (process.platform !== 'win32') return { stop() { } };

  // ───── 下载完成 ─────
  let dlDir = path.join(os.homedir(), 'Downloads');
  try { const p = app && app.getPath && app.getPath('downloads'); if (p) dlDir = p; } catch { }
  const pending = new Map();
  const done = new Set();
  const startedAt = Date.now();
  async function fileThumb(full) {
    try {
      if (IMAGE_RE.test(full) && fs.statSync(full).size < 15 * 1024 * 1024) {
        const img = nativeImage.createFromPath(full);
        if (!img.isEmpty()) return img.resize({ height: 76, quality: 'good' }).toDataURL();
      }
      const ic = await app.getFileIcon(full, { size: 'large' });
      return ic && !ic.isEmpty() ? ic.toDataURL() : '';
    } catch { return ''; }
  }
  function check(name, lastSize) {
    pending.delete(name);
    if (quitting()) return;
    const full = path.join(dlDir, name);
    let st;
    try { st = fs.statSync(full); } catch { return; }
    if (!st.isFile() || st.size <= 0) return;
    // 只认刚写完的文件（启动前就有的、从别处复制 / 挪进来的旧文件修改时间早，不算）
    if (st.mtimeMs < Math.max(startedAt, Date.now() - 120000)) return;
    // 大小还在变：再等等
    if (lastSize !== st.size) {
      pending.set(name, setTimeout(() => check(name, st.size), 1200));
      return;
    }
    if (fs.existsSync(full + '.crdownload') || fs.existsSync(full + '.part')) return;
    const key = `${name}|${st.size}`;
    if (done.has(key)) return;
    done.add(key);
    if (done.size > 200) done.delete(done.values().next().value);
    fileThumb(full).then((thumb) => {
      if (quitting()) return;
      send('island-alert', {
        source: '下载', kind: 'download', title: '下载完成', body: name, path: full, thumb,
      });
    }).catch(() => { });
  }
  try {
    if (fs.existsSync(dlDir)) {
      watcher = fs.watch(dlDir, { persistent: false }, (_ev, name) => {
        name = String(name || '');
        if (!name || name.includes(path.sep) || name.startsWith('.') || name.startsWith('~$') || PARTIAL_RE.test(name)) return;
        if (/^desktop\.ini$|^thumbs\.db$|^unconfirmed \d+/i.test(name)) return;
        clearTimeout(pending.get(name));
        pending.set(name, setTimeout(() => check(name, -1), 1500));
      });
      watcher.on('error', () => { try { watcher.close(); } catch { } watcher = null; });
    }
  } catch { watcher = null; }

  // ───── 剪贴板图片 ─────
  // 优先看系统剪贴板序号（不触碰 OpenClipboard，避免每 1.5 秒和 Excel/PS/远程桌面抢剪贴板锁）；
  // 只有序号真的变了（且不是密码管理器标了 secret）才去读格式与图片
  let lastSeq = null;
  let lastFmt = null;
  let fmtBusy = false;
  timers.push(setInterval(async () => {
    if (quitting() || fmtBusy) return;
    fmtBusy = true;
    try {
      let seq = '';
      if (opts.clipSeq) {
        let r = null;
        try { r = await opts.clipSeq(); } catch { }
        if (r && typeof r.seq === 'number') {
          if (lastSeq === null) { lastSeq = r.seq; return; } // 启动时剪贴板原有的图片不算
          if (r.seq === lastSeq) return;
          lastSeq = r.seq;
          if (r.secret) return; // 密码管理器标了忽略，不碰剪贴板
          seq = String(r.seq);
        }
      }
      const fmtsArr = await clip.types();
      const key = `${seq}#${fmtsArr.join('|')}`;
      if (lastFmt === null && !seq) { lastFmt = key; return; }
      if (key === lastFmt) return;
      lastFmt = key;
      const fmts = fmtsArr.join('|');
      if (!/image\//i.test(fmts)) return;
      if (clip.isSensitiveTypes(fmtsArr)) return;
      if (opts.clipboardAllowed && !opts.clipboardAllowed()) return;
      const img = await clip.readImage();
      if (img.isEmpty()) return;
      const sz = img.getSize();
      const thumb = img.resize(sz.height > sz.width ? { height: 76, quality: 'good' } : { width: 120, quality: 'good' }).toDataURL();
      send('island-alert', { source: '剪贴板', kind: 'clipboard', title: '已拷贝', body: `图片 ${sz.width} × ${sz.height}`, thumb });
    } catch { /* 读不了就算了 */ } finally { fmtBusy = false; }
  }, 1500));

  // ───── 麦克风 / 摄像头在用（隐私指示点） ─────
  // 一次 reg query 查整个 ConsentStore（只要 LastUsedTimeStop 这个值），按键名分麦克风 / 摄像头；0x0 = 还没停 = 正在用
  const STORE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore';
  let privacy = { mic: false, cam: false };
  let busy = false;
  function parse(stdout) {
    const out = { mic: false, cam: false };
    let cur = '';
    for (const line of String(stdout || '').split(/\r?\n/)) {
      if (/^HKEY_/i.test(line)) { cur = line.toLowerCase(); continue; }
      if (!/LastUsedTimeStop\s+REG_QWORD\s+0x0+\s*$/i.test(line)) continue;
      if (cur.includes('\\microphone\\')) out.mic = true;
      else if (cur.includes('\\webcam\\')) out.cam = true;
    }
    return out;
  }
  const applyPrivacy = (next) => {
    if (next.mic !== privacy.mic || next.cam !== privacy.cam) {
      privacy = next;
      send('island-activity', { privacy });
    }
  };
  timers.push(setInterval(() => {
    if (busy || quitting()) return;
    busy = true;
    // 常驻 bridge 里直接读注册表（以前每 3 秒启动一次 reg.exe，一小时上千个进程）；bridge 不支持时退回 reg.exe
    if (opts.privacyState) {
      opts.privacyState().then((r) => {
        busy = false;
        if (r && typeof r.mic === 'boolean') applyPrivacy({ mic: r.mic, cam: Boolean(r.cam) });
      }, () => { busy = false; });
      return;
    }
    execFile('reg', ['query', STORE, '/s', '/v', 'LastUsedTimeStop'], { windowsHide: true, timeout: 2500, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      busy = false;
      if (err && !stdout) return;
      applyPrivacy(parse(stdout));
    });
  }, 3000));

  return {
    privacy: () => privacy,
    stop() {
      timers.forEach(clearInterval);
      pending.forEach(clearTimeout);
      try { if (watcher) watcher.close(); } catch { }
    },
  };
}

module.exports = { start };
