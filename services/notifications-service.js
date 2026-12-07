// Windows 应用通知 → Mac 样式：读 Windows 的通知数据库（wpndatabase.db），新来的发给菜单栏做右上角横幅，
// 最近的全部列进通知中心；可选把 Windows 自己的弹窗关掉（注册表 ShowBanner=0，退出时原样还回去）。
// 隐私：诊断记录里只写条数和 AUMID，不写通知内容。
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { fileURLToPath } = require('url');

let DatabaseSync = null;
try { ({ DatabaseSync } = require('node:sqlite')); } catch { DatabaseSync = null; }

const DB_DIR = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Microsoft', 'Windows', 'Notifications');
const DB_PATH = path.join(DB_DIR, 'wpndatabase.db');
const HELPER_PS1 = path.join(__dirname, 'notif-helper.ps1');
const MAX_LIST = 60;
// FILETIME（1601 年起的 100 纳秒）在 SQL 里直接换成毫秒，避免 JS 读到超过安全整数的值
const Q_ROWS = `SELECT n."Order" AS ord, n.Id AS id, h.PrimaryId AS aumid, h.RecordId AS hid, n.Tag AS tag, n."Group" AS grp,
  (n.ArrivalTime / 10000 - 11644473600000) AS t
  FROM Notification n JOIN NotificationHandler h ON h.RecordId = n.HandlerId
  WHERE n.Type = 'toast' ORDER BY n."Order" DESC LIMIT ${MAX_LIST}`;
// 这些应用的通知要在 Windows 自己的弹窗里接听 / 关闹钟，保留原生弹窗，MacGlass 只列进通知中心
const KEEP_NATIVE = /^(Windows\.SystemToast\.Calling|Microsoft\.WindowsAlarms_|Microsoft\.YourPhone_)/i;
// 常见的已知文件夹（不带显式 AUMID 的 Win32 程序用「{文件夹 GUID}\相对路径」当 AUMID）
const KNOWN_FOLDERS = {
  '1AC14E77-02E7-4E5D-B744-2EB1AE5198B7': () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'),
  'D65231B0-B2F1-4857-A4CE-A8E7C6EA7D27': () => path.join(process.env.SystemRoot || 'C:\\Windows', 'SysWOW64'),
  'F38BF404-1D43-42F2-9305-67DE0B28FC23': () => process.env.SystemRoot || 'C:\\Windows',
  '6D809377-6AF0-444B-8957-A3773F02200E': () => process.env.ProgramW6432 || process.env.ProgramFiles || 'C:\\Program Files',
  '905E63B6-C1BF-494E-B29C-65B732D3D21A': () => process.env.ProgramFiles || 'C:\\Program Files',
  '7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E': () => process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
  'F1B32785-6FBA-4FCF-9D55-7B8E7F157091': () => process.env.LOCALAPPDATA || '',
  '3EB685DB-65F9-4CF6-A03A-E3EF65729F3D': () => process.env.APPDATA || '',
  '5CD7AEE2-2219-4A67-B85D-6C9CE15660CB': () => path.join(process.env.LOCALAPPDATA || '', 'Programs'),
  '62AB5D82-FDC1-4DC3-A9DD-070D1D495D97': () => process.env.ProgramData || 'C:\\ProgramData',
};
// 点通知时按协议打开（和 Windows 一样），这些协议不放行
const BLOCKED_SCHEMES = /^(file|javascript|vbscript|data|ms-msdt|search-ms|search|ms-officecmd|shell|ms-appinstaller)$/i;
const PERSISTENT_SCENARIOS = /^(alarm|reminder|incomingcall|urgent)$/i;

// ───────────── toast XML 解析（只要文字和图片，不引第三方库） ─────────────
function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k === 'amp') return '&';
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    try { return Number.isFinite(n) ? String.fromCodePoint(n) : m; } catch { return m; }
  });
}
function parseAttrs(s) {
  const out = {};
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(s || ''))) out[m[1].toLowerCase()] = decodeEntities(m[2] != null ? m[2] : m[3]);
  return out;
}
function parseToast(xml) {
  const res = { texts: [], attribution: '', images: [], launch: '', activation: '', scenario: '', duration: '', header: '' };
  if (!xml) return res;
  const root = /<toast\b([^>]*)>/i.exec(xml);
  if (root) {
    const a = parseAttrs(root[1]);
    res.launch = a.launch || '';
    res.activation = (a.activationtype || '').toLowerCase();
    res.scenario = a.scenario || '';
    res.duration = a.duration || '';
  }
  const hd = /<header\b([^>]*)\/?>/i.exec(xml);
  if (hd) res.header = parseAttrs(hd[1]).title || '';
  // 只看第一个 binding（ToastGeneric 或老模板 ToastText02 等）
  const bm = /<binding\b[^>]*>([\s\S]*?)<\/binding>/i.exec(xml);
  const body = bm ? bm[1] : xml;
  const tre = /<text\b([^>]*?)(?:\/>|>([\s\S]*?)<\/text>)/gi;
  let m;
  while ((m = tre.exec(body))) {
    const a = parseAttrs(m[1]);
    const txt = decodeEntities(String(m[2] || '').replace(/<[^>]+>/g, '')).trim();
    if (!txt) continue;
    if ((a.placement || '').toLowerCase() === 'attribution') res.attribution = txt;
    else res.texts.push(txt);
  }
  const ire = /<image\b([^>]*?)\/?>/gi;
  while ((m = ire.exec(body))) {
    const a = parseAttrs(m[1]);
    res.images.push({ src: a.src || '', placement: (a.placement || '').replace(/_/g, '').toLowerCase(), circle: /circle/i.test(a['hint-crop'] || '') });
  }
  return res;
}

// 图片地址 → 本机文件（只认本机文件；网络图片不去下载）
function localImage(src, aumid) {
  if (!src) return '';
  let p = '';
  try {
    if (/^file:/i.test(src)) p = fileURLToPath(src);
    else if (/^[a-z]:[\\/]/i.test(src)) p = src;
    else if (/^ms-appdata:\/\/\/(local|roaming|temp)\//i.test(src) && aumid.includes('!')) {
      const [, where, rest] = /^ms-appdata:\/\/\/(local|roaming|temp)\/(.*)$/i.exec(src);
      const dir = { local: 'LocalState', roaming: 'RoamingState', temp: 'TempState' }[where.toLowerCase()];
      p = path.join(process.env.LOCALAPPDATA || '', 'Packages', aumid.split('!')[0], dir, decodeURIComponent(rest));
    }
  } catch { p = ''; }
  if (!p) return '';
  try {
    const st = fs.statSync(p);
    return st.isFile() && st.size > 0 && st.size < 25 * 1024 * 1024 ? p : '';
  } catch { return ''; }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return fallback; }
}
function writeJson(file, data) {
  try { fs.writeFileSync(file, JSON.stringify(data)); } catch { }
}

function create(opts) {
  const { app, ipcMain, shell, win32, diag } = opts;
  const userData = app.getPath('userData');
  const RECORD = path.join(userData, 'notif-native-banners.json'); // 改过哪些 ShowBanner、原来是什么
  const PENDING = path.join(userData, 'notif-native-banners.pending.json'); // PowerShell 改之前先写这里，崩了也能还原
  const APPS_CACHE = path.join(userData, 'notif-apps.json');
  const log = (type, data) => { try { if (diag) diag.log(type, data); } catch { } };
  const settings = () => (opts.getSettings && opts.getSettings()) || {};
  const macStyleOn = () => settings().macStyleNotifications !== false;

  let watcher = null;
  let pollTimer = null;
  let debounce = null;
  let busy = false;
  let again = false;
  let stopped = true;
  let lastStat = '';
  let bannerOrder = -1; // 这个之前的都是旧通知，不弹横幅
  let handlerCount = -1;
  let list = [];
  let listSig = '';
  const parsed = new Map(); // `${id}:${ord}` -> parseToast 结果
  let apps = readJson(APPS_CACHE, {}) || {};
  let lastRows = null; // 最近一次读到的行（带解析结果），名字查完后重建列表、点通知时用
  const resolving = new Map(); // aumid -> Promise

  // ───────────── 读数据库：原文件只读打开；打不开（被锁）再复制一份读 ─────────────
  function withDb(fn) {
    if (!DatabaseSync) return null;
    let db = null;
    try {
      db = new DatabaseSync(DB_PATH, { readOnly: true });
      return fn(db);
    } catch (e) {
      try { if (db) db.close(); } catch { }
      db = null;
      const tmp = path.join(os.tmpdir(), 'mac-glass-wpn');
      try {
        fs.mkdirSync(tmp, { recursive: true });
        // 跳过 -shm（系统常锁住它）；只复制 db 和 -wal 并读写打开临时副本让 SQLite 正常回放 WAL
        try { fs.unlinkSync(path.join(tmp, 'wpn.db-shm')); } catch { }
        for (const s of ['', '-wal']) {
          try { fs.copyFileSync(DB_PATH + s, path.join(tmp, 'wpn.db' + s)); } catch { try { fs.unlinkSync(path.join(tmp, 'wpn.db' + s)); } catch { } }
        }
        db = new DatabaseSync(path.join(tmp, 'wpn.db'));
        return fn(db);
      } catch (e2) {
        log('win-notif', { dbError: String((e2 && e2.message) || e2).slice(0, 120) });
        return null;
      }
    } finally {
      try { if (db) db.close(); } catch { }
    }
  }

  function readDb() {
    return withDb((db) => {
      const rows = db.prepare(Q_ROWS).all();
      const hc = db.prepare('SELECT count(*) AS c FROM NotificationHandler').get().c;
      const getPayload = db.prepare('SELECT Payload AS p FROM Notification WHERE Id = ?');
      let getData = null;
      const keep = new Set();
      for (const r of rows) {
        const key = `${r.id}:${r.ord}`;
        keep.add(key);
        let p = parsed.get(key);
        if (!p) {
          let xml = '';
          try {
            const pr = getPayload.get(r.id);
            const buf = pr && pr.p ? Buffer.from(pr.p) : null;
            if (buf) xml = buf[0] === 0xff && buf[1] === 0xfe ? buf.slice(2).toString('utf16le') : buf.toString('utf8');
          } catch { xml = ''; }
          p = parseToast(xml);
          parsed.set(key, p);
        }
        // 数据绑定的文字（{progressTitle} 这类）每次都重新取
        if (p.texts.some((t) => /^\{[\w.]+\}$/.test(t))) {
          try {
            getData = getData || db.prepare('SELECT Key AS k, Value AS v FROM NotificationData WHERE NotificationId = ?');
            const data = Object.fromEntries(getData.all(r.id).map((d) => [d.k, d.v]));
            r.texts = p.texts.map((t) => (/^\{([\w.]+)\}$/.test(t) ? String(data[t.slice(1, -1)] || '') : t)).filter(Boolean);
          } catch { }
        }
        r.p = p;
      }
      for (const k of parsed.keys()) if (!keep.has(k)) parsed.delete(k);
      lastRows = rows;
      return { rows, hc };
    });
  }

  // ───────────── 应用名字和图标 ─────────────
  function knownFolderExe(aumid) {
    const m = /^\{([0-9A-F-]{36})\}\\(.+)$/i.exec(aumid);
    if (!m) return '';
    const base = KNOWN_FOLDERS[m[1].toUpperCase()];
    return base ? path.join(base(), m[2]) : '';
  }
  function installedByName(name) {
    if (!name) return null;
    const n = String(name).toLowerCase();
    const list2 = (opts.installedApps && opts.installedApps()) || [];
    return list2.find((a) => String(a.name || '').toLowerCase() === n) || null;
  }
  function guessName(aumid) {
    if (/!/.test(aumid)) {
      const fam = aumid.split('!')[0].split('_')[0];
      return fam.split('.').pop() || fam;
    }
    const el = /^electron\.app\.(.+)$/i.exec(aumid);
    if (el) return el[1];
    const kf = knownFolderExe(aumid);
    if (kf) return path.basename(kf).replace(/\.exe$/i, '');
    if (/^NotifyIconGeneratedAumid_/i.test(aumid) || /^\{[0-9A-F-]{36}\}$/i.test(aumid)) return '';
    const parts = aumid.split('.').filter((s) => !/^(v?\d+|app|exe|com|cn|net|org|desktop)$/i.test(s));
    return parts[parts.length - 1] || aumid;
  }
  function fileOk(p) { try { return Boolean(p) && fs.statSync(p).isFile(); } catch { return false; } }
  let helperSeq = 0;
  function runHelper(mode, input, outFile) {
    return new Promise((resolve) => {
      if (!fs.existsSync(HELPER_PS1)) return resolve(null);
      const seq = ++helperSeq;
      const inFile = path.join(os.tmpdir(), `mg-notif-${mode}-${process.pid}-${seq}.json`);
      const out = outFile || path.join(os.tmpdir(), `mg-notif-${mode}-${process.pid}-${seq}-out.json`);
      try { fs.writeFileSync(inFile, JSON.stringify(input)); } catch { return resolve(null); }
      try { if (!outFile) fs.unlinkSync(out); } catch { }
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', HELPER_PS1, '-Mode', mode, '-In', inFile, '-Out', out],
        { windowsHide: true, timeout: 30000 }, (err) => {
          try { fs.unlinkSync(inFile); } catch { }
          const res = readJson(out, null);
          if (!outFile) { try { fs.unlinkSync(out); } catch { } }
          resolve(err && !res ? null : (Array.isArray(res) ? res : res ? [res] : null));
        });
    });
  }

  // 图标文件的边长（PNG 读文件头，ICO 取里面最大的一张）；读不出来返回 0
  function iconSide(file) {
    try {
      const fd = fs.openSync(file, 'r');
      try {
        const b = Buffer.alloc(4096);
        const n = fs.readSync(fd, b, 0, 4096, 0);
        if (n >= 24 && b.readUInt32BE(0) === 0x89504e47) return b.readUInt32BE(16);
        if (n >= 6 && b.readUInt16LE(0) === 0 && b.readUInt16LE(2) === 1) {
          let best = 0;
          const cnt = b.readUInt16LE(4);
          for (let i = 0; i < cnt && 6 + i * 16 + 16 <= n; i++) best = Math.max(best, b[6 + i * 16] || 256);
          return best;
        }
      } finally { fs.closeSync(fd); }
    } catch { }
    return 0;
  }
  // 太小的图标（有的软件给系统通知只注册了 16×16，比如 Logitech G HUB）放到 36px 会糊
  const iconTooSmall = (file) => { const sd = iconSide(file); return sd > 0 && sd < 64; };

  async function resolveApps(items) {
    // items: [{ aumid, scheme }]
    const need = items.filter((it) => {
      const c = apps[it.aumid];
      return !c || Date.now() - (c.at || 0) > 7 * 24 * 3600 * 1000 || (c.iconPath && !fileOk(c.iconPath)) || (c.iconPath && !c.iconV && iconTooSmall(c.iconPath));
    }).filter((it) => !resolving.has(it.aumid));
    if (!need.length) return Promise.all(items.map((it) => resolving.get(it.aumid)).filter(Boolean));
    const job = (async () => {
      const rawRes = await runHelper('resolve', need);
      if (rawRes === null) return; // helper 调用失败，不把空结果缓存 7 天
      const res = rawRes || [];
      const byId = new Map(res.map((r) => [r.aumid, r]));
      for (const it of need) {
        const r = byId.get(it.aumid) || {};
        const aumid = it.aumid;
        const regName = /^(@|ms-resource:)/i.test(r.regName || '') ? '' : (r.regName || '');
        const inst = installedByName(regName) || installedByName(r.startName) || installedByName(guessName(aumid));
        let exe = knownFolderExe(aumid) || r.protoExe || '';
        if (!exe && inst && /\.exe$/i.test(inst.target || '')) exe = inst.target;
        const name = regName || r.startName || (inst && inst.name) || r.protoDesc || ''; // 查不到就留空，用通知里的标题头或猜的名字
        let iconPath = '';
        const regIcon = String(r.regIcon || '');
        // 注册的图标够大才直接用；太小的先从程序本身取大图标（256），取不到再退回小的
        const regOk = /\.(png|ico|jpe?g|bmp)$/i.test(regIcon) && fileOk(regIcon);
        if (regOk && !iconTooSmall(regIcon)) iconPath = regIcon;
        const tryIcon = async (target) => {
          if (iconPath || !target || !win32 || !win32.extractIcon) return;
          try { const ico = await win32.extractIcon(target); if (ico && fileOk(ico.iconPath)) iconPath = ico.iconPath; } catch { }
        };
        if (aumid.includes('!')) await tryIcon(`shell:AppsFolder\\${aumid}`);
        await tryIcon(exe);
        if (r.startName && !aumid.includes('\\')) await tryIcon(`shell:AppsFolder\\${aumid}`);
        if (inst) await tryIcon(inst.path || inst.target);
        if (!iconPath && regOk) iconPath = regIcon;
        apps[aumid] = { name: name || '', iconPath, exe, appsFolder: Boolean(r.startName) || aumid.includes('!'), instPath: (inst && inst.path) || '', at: Date.now(), iconV: 2 };
      }
      writeJson(APPS_CACHE, apps);
      log('win-notif-apps', { resolved: need.map((it) => it.aumid) });
    })();
    for (const it of need) resolving.set(it.aumid, job);
    try { await job; } finally { for (const it of need) resolving.delete(it.aumid); }
    return null;
  }

  // ───────────── 生成给界面的列表 ─────────────
  function schemeOf(launch) {
    const m = /([a-z][a-z0-9+.-]{1,40}):\/\//i.exec(launch || '');
    return m ? m[1].toLowerCase() : '';
  }
  function toItem(r) {
    const p = r.p || {};
    const info = apps[r.aumid] || {};
    const texts = r.texts || p.texts || [];
    const imgs = p.images || [];
    const logo = imgs.find((im) => im.placement === 'applogooverride');
    const pic = imgs.find((im) => im.placement === 'hero') || imgs.find((im) => !im.placement || im.placement === 'inline');
    const avatarPath = logo ? localImage(logo.src, r.aumid) : '';
    const name = info.name || p.header || guessName(r.aumid) || '通知';
    const persistent = PERSISTENT_SCENARIOS.test(p.scenario || '');
    return {
      id: `wn-${r.id}`,
      wn: true,
      ord: r.ord,
      aumid: r.aumid,
      key: `${r.aumid}|${r.tag || ''}|${r.grp || ''}`,
      source: name,
      iconPath: info.iconPath || '',
      avatarPath: avatarPath && avatarPath !== info.iconPath ? avatarPath : '',
      avatarRound: Boolean(logo && logo.circle),
      imagePath: pic ? localImage(pic.src, r.aumid) : '',
      title: texts[0] || '',
      body: texts.slice(1).join('\n'),
      attribution: p.attribution || '',
      time: r.t > 0 ? r.t : Date.now(),
      persistent,
      life: persistent ? 0 : /long/i.test(p.duration || '') ? 25000 : 5000,
      nativeBanner: KEEP_NATIVE.test(r.aumid) || !macStyleOn(),
    };
  }
  function emitList() {
    const sig = JSON.stringify(list.map((n) => [n.id, n.ord, n.source, n.iconPath, n.title, n.body, n.nativeBanner]));
    if (sig === listSig) return;
    listSig = sig;
    if (opts.sendAll) opts.sendAll('win-notif-list', list);
  }

  async function refresh() {
    if (stopped) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      const data = readDb();
      if (!data) return;
      const { rows, hc } = data;
      const maxOrd = rows.reduce((m, r) => Math.max(m, r.ord), 0);
      const first = bannerOrder < 0;
      const fresh = first ? [] : rows.filter((r) => r.ord > bannerOrder).sort((a, b) => a.ord - b.ord);
      if (first || maxOrd > bannerOrder) bannerOrder = Math.max(bannerOrder, maxOrd);
      // 先用已知信息出列表，名字 / 图标查到后再更新一次
      list = rows.map(toItem);
      emitList();
      if (first) log('win-notif', { start: true, toasts: rows.length, apps: Array.from(new Set(rows.map((r) => r.aumid))) });
      const unknown = Array.from(new Map(rows.map((r) => [r.aumid, { aumid: r.aumid, scheme: schemeOf(r.p && r.p.launch) }])).values());
      const pending = resolveApps(unknown);
      if (fresh.length) {
        // 新应用第一次来通知：等名字和图标（最多 1.5 秒）再弹，不然先出个铃铛又变
        await Promise.race([pending, new Promise((r) => setTimeout(r, 1500))]);
        const s = settings();
        const quiet = s.doNotDisturb === true || (opts.isFullscreen && opts.isFullscreen());
        const items = fresh.map(toItem);
        log('win-notif', { incoming: items.length, apps: items.map((n) => n.aumid), shown: !quiet && macStyleOn() });
        if (!quiet && macStyleOn() && opts.sendTop) {
          const shown = fresh.filter((r, i) => !items[i].nativeBanner).slice(-3);
          shown.forEach((r) => opts.sendTop('win-notif-banner', toItem(r)));
          // 名字 / 图标晚到：横幅还在的话原地换上（update: true 不会新弹一条）
          pending.then(() => {
            shown.forEach((r, i) => {
              const before = items[fresh.indexOf(r)];
              const now = toItem(r);
              if (before && (now.source !== before.source || now.iconPath !== before.iconPath)) opts.sendTop('win-notif-banner', { ...now, update: true });
            });
          }).catch(() => { });
        }
      }
      pending.then(() => { if (!stopped && lastRows) { list = lastRows.map(toItem); emitList(); } }).catch(() => { });
      if (hc !== handlerCount) {
        handlerCount = hc;
        if (macStyleOn()) syncNativeBanners();
      }
    } catch (e) {
      log('win-notif', { error: String((e && e.message) || e).slice(0, 120) });
    } finally {
      busy = false;
      if (again) { again = false; setTimeout(refresh, 50); }
    }
  }
  // 节流而不是防抖：Windows 写完一条通知后几秒内还会陆续写库，防抖会一直往后推（以前横幅晚 3 秒多才出来）
  function schedule(ms = 80) {
    if (debounce) return;
    debounce = setTimeout(() => { debounce = null; refresh(); }, ms);
  }
  function statSig() {
    try {
      const a = fs.statSync(DB_PATH + '-wal');
      const b = fs.statSync(DB_PATH);
      return `${a.size}:${a.mtimeMs}:${b.size}:${b.mtimeMs}`;
    } catch { return ''; }
  }

  // ───────────── 点通知：按协议打开，或者把应用切到前台 / 启动它 ─────────────
  async function activate(id) {
    const n = list.find((x) => x.id === id);
    if (!n) return { ok: false };
    const raw = (lastRows || []).find((r) => `wn-${r.id}` === id);
    const p = (raw && raw.p) || {};
    const info = apps[n.aumid] || {};
    log('win-notif-click', { aumid: n.aumid });
    if (p.activation === 'protocol' && /^[a-z][a-z0-9+.-]{1,40}:/i.test(p.launch)) {
      const scheme = p.launch.split(':')[0];
      if (!BLOCKED_SCHEMES.test(scheme)) {
        try { await shell.openExternal(p.launch); return { ok: true, via: 'protocol' }; } catch { }
      }
    }
    const wins = (opts.listWindows && opts.listWindows()) || [];
    const exe = String(info.exe || '').toLowerCase();
    const exeBase = exe ? path.basename(exe) : '';
    const pkg = n.aumid.includes('!') ? n.aumid.split('!')[0].split('_')[0].toLowerCase() : '';
    const el = /^electron\.app\.(.+)$/i.exec(n.aumid);
    const nm = String(info.name || '').toLowerCase();
    const match = (w) => {
      const wp = String(w.exePath || '').toLowerCase();
      const pn = String(w.processName || '').toLowerCase();
      if (exe && (wp === exe || (exeBase && path.basename(wp) === exeBase))) return true;
      if (pkg && wp.includes(`\\windowsapps\\${pkg}_`)) return true;
      if (el && pn === el[1].toLowerCase()) return true;
      if (nm && String(w.appName || '').toLowerCase() === nm) return true;
      return false;
    };
    const hits = wins.filter(match);
    const w = hits.find((x) => !x.isMinimized) || hits[0];
    if (w && opts.focusWindow) {
      try { await opts.focusWindow(w.hwnd); return { ok: true, via: 'focus' }; } catch { }
    }
    const target = info.appsFolder && !n.aumid.includes('\\') ? `shell:AppsFolder\\${n.aumid}` : (info.exe || info.instPath || '');
    if (target && win32 && win32.launchTarget) return win32.launchTarget(target);
    return { ok: false };
  }

  // ───────────── Windows 自己的弹窗：开关 ShowBanner ─────────────
  let regChain = Promise.resolve();
  function loadRecord() {
    const rec = readJson(RECORD, null) || { entries: {} };
    if (!rec.entries) rec.entries = {};
    // 上次 PowerShell 改到一半就崩了：把它改之前记下的原值并进来（已经记过的不覆盖）
    const pend = readJson(PENDING, null);
    if (Array.isArray(pend)) {
      for (const e of pend) if (e && e.aumid && !rec.entries[e.aumid]) rec.entries[e.aumid] = { had: Boolean(e.had), value: Number(e.value) || 0, created: e.created || '' };
      writeJson(RECORD, rec);
      try { fs.unlinkSync(PENDING); } catch { }
    }
    return rec;
  }
  function handlerIds() {
    return withDb((db) => db.prepare('SELECT DISTINCT PrimaryId AS a FROM NotificationHandler').all().map((r) => r.a)) || [];
  }
  function syncNativeBanners() {
    regChain = regChain.then(async () => {
      const rec = loadRecord();
      if (opts.manageNativeBanners === false) return; // 测试用：不碰注册表
      if (macStyleOn() && !stopped) {
        const todo = handlerIds().filter((a) => a && !KEEP_NATIVE.test(a) && !rec.entries[a] && (!opts.nativeFilter || opts.nativeFilter(a)));
        if (!todo.length) return;
        const res = await runHelper('apply', todo.map((a) => ({ aumid: a })), PENDING);
        if (res) {
          for (const e of res) if (e && e.aumid && !rec.entries[e.aumid]) rec.entries[e.aumid] = { had: Boolean(e.had), value: Number(e.value) || 0, created: e.created || '' };
          writeJson(RECORD, rec);
          try { fs.unlinkSync(PENDING); } catch { }
        }
        log('win-notif-native', { hidden: todo.length, ok: Boolean(res) });
      } else {
        await restoreNative(rec);
      }
    }).catch(() => { });
    return regChain;
  }
  async function restoreNative(rec) {
    const ids = Object.keys(rec.entries || {});
    if (!ids.length) { try { fs.unlinkSync(RECORD); } catch { } return; }
    const res = await runHelper('restore', ids.map((a) => ({ aumid: a, ...rec.entries[a] })));
    if (!res) { log('win-notif-native', { restore: ids.length, ok: false }); return; }
    const okIds = new Set(res.filter((r) => r && r.ok).map((r) => r.aumid));
    for (const a of ids) if (okIds.has(a)) delete rec.entries[a];
    if (Object.keys(rec.entries).length) writeJson(RECORD, rec);
    else { try { fs.unlinkSync(RECORD); } catch { } }
    log('win-notif-native', { restored: okIds.size, left: Object.keys(rec.entries).length });
  }

  // ───────────── 生命周期 ─────────────
  function start() {
    if (!stopped) return;
    stopped = false;
    if (process.platform !== 'win32' || !DatabaseSync || !fs.existsSync(DB_PATH)) {
      log('win-notif', { unavailable: true, sqlite: Boolean(DatabaseSync) });
      // 数据库读不了也要把上次留下的注册表改动还回去
      if (!macStyleOn()) syncNativeBanners();
      return;
    }
    try {
      watcher = fs.watch(DB_DIR, { persistent: false }, (_ev, name) => {
        if (!name || String(name).toLowerCase().startsWith('wpndatabase')) schedule();
      });
      watcher.on('error', () => { try { watcher.close(); } catch { } watcher = null; });
    } catch { watcher = null; }
    // 兜底：10 秒看一眼文件有没有变，变了才读库
    pollTimer = setInterval(() => {
      const s = statSig();
      if (s && s !== lastStat) { lastStat = s; schedule(0); }
    }, 10000);
    lastStat = statSig();
    refresh();
    // 设置关着但上次异常退出留下了改动：还原
    if (!macStyleOn()) syncNativeBanners();
  }
  function stop() {
    stopped = true;
    clearTimeout(debounce);
    clearInterval(pollTimer);
    pollTimer = null;
    if (watcher) { try { watcher.close(); } catch { } watcher = null; }
  }
  // 正常退出：停监听，把 Windows 弹窗设置还原
  async function shutdown() {
    stop();
    await regChain.catch(() => { });
    await restoreNative(loadRecord());
  }

  if (ipcMain) {
    ipcMain.handle('win-notif-list', () => list);
    ipcMain.handle('win-notif-activate', (_e, id) => activate(String(id || '')));
  }

  return { start, stop, shutdown, syncNativeBanners, refresh: () => schedule(0), _test: { parseToast, readDb, resolveApps, apps: () => apps } };
}

module.exports = { create, parseToast };
