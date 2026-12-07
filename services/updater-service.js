const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn } = require('child_process');

const APP_ROOT = path.resolve(__dirname, '..');
const PKG_PATH = path.join(APP_ROOT, 'package.json');
// 默认从 GitHub Releases 取（https）；设置里可以改成自己的服务器
const REPO = '8533502-dev/MacGlass';
const GH_LATEST = `https://github.com/${REPO}/releases/latest/download/`;
const DEFAULT_MANIFEST_URL = `${GH_LATEST}manifest.json`;

// 国内直连 GitHub 只有十几 KB/s，所以同时问几个国内能用的镜像，谁先给出有效的清单就用谁。
// 镜像是第三方的：从镜像拿到的清单必须带开发者的签名（Ed25519，私钥只在开发者电脑上），
// 清单里又有更新包的 SHA-256，所以镜像改不了要装的东西。GitHub 本身是 https 直连，没签名也接受（丢了私钥还能发版）。
const UPDATE_PUBLIC_KEY = 'MCowBQYDK2VwAyEAG7oVGvrWM2c9hj4olVyfX5xgJbdll130Ae0HPSYrBqQ=';
const JSD = [`https://gcore.jsdelivr.net/gh/${REPO}@updates/`, `https://testingcf.jsdelivr.net/gh/${REPO}@updates/`];
const GH_PROXIES = ['https://ghfast.top/', 'https://gh-proxy.com/'];
// 开发者自己的国内服务器（正式版发布时同步一份过去）：国内不开代理也能稳定更新。
// 换服务器时改这里；旧版本的软件照样能从 GitHub / 镜像拿到带新地址的版本
const CN_MIRROR = 'http://8.136.240.91/macglass/stable/';
const MANIFEST_SOURCES = [
  { name: 'GitHub', url: DEFAULT_MANIFEST_URL, trusted: true },
  { name: '国内服务器', url: `${CN_MIRROR}manifest.json` },
  ...JSD.map((b, i) => ({ name: `jsDelivr${i + 1}`, url: `${b}manifest.json` })),
  ...GH_PROXIES.map((p) => ({ name: new URL(p).host, url: p + DEFAULT_MANIFEST_URL })),
];

// 测试版渠道（发测试版时上传到这里）：设置里打开「接收测试版」才问它，清单必须带正确签名
const BETA_SOURCE = { name: '测试版', url: 'http://8.136.240.91/macglass/manifest.json', beta: true };
let betaOn = false;
function setBeta(on) { betaOn = Boolean(on); }

function signedPayload(m) {
  return `MacGlass update\n${m.version}\n${String(m.sha256 || '').toLowerCase()}\n${m.size}`;
}
function verifyManifestSignature(m) {
  if (!m || !m.signature) return false;
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(UPDATE_PUBLIC_KEY, 'base64'), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(signedPayload(m)), key, Buffer.from(String(m.signature), 'base64'));
  } catch {
    return false;
  }
}
// 同一个更新包能从哪些地方下载（清单里的 sha256 保证内容一样）
function downloadCandidates(m, primaryUrl) {
  const name = `macglass-${m.version}.zip`;
  const gh = `https://github.com/${REPO}/releases/download/v${m.version}/${name}`;
  const list = [primaryUrl, CN_MIRROR + name, gh, ...GH_PROXIES.map((p) => p + gh), ...JSD.map((b) => b + name)];
  return [...new Set(list.filter(Boolean))];
}

function getCurrentVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

function requestUrl(urlStr, headers = {}, maxRedirects = 5, track = null) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch {
      return reject(new Error('更新地址格式无效，请输入完整的 http:// 或 https:// 链接'));
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(
      parsed,
      {
        headers: {
          'User-Agent': `MacGlass-Shell/${getCurrentVersion()}`,
          ...headers,
        },
        timeout: 15000,
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && maxRedirects > 0) {
          res.resume();
          let next;
          try { next = new URL(res.headers.location, parsed); } catch { return reject(new Error('更新地址重定向格式无效')); }
          // 不许从 https 跳到 http（被人在网络中间改成明文就能换掉更新包）
          if (parsed.protocol === 'https:' && next.protocol !== 'https:') return reject(new Error('更新地址被重定向到了不安全的 http 链接，已拒绝'));
          // 跳到别的网站时不带上自己的口令
          const h = next.host === parsed.host ? headers : Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== 'authorization'));
          return resolve(requestUrl(next.toString(), h, maxRedirects - 1, track));
        }
        resolve(res);
      }
    );
    if (track) track.add(req);
    req.on('error', (err) => reject(err));
    req.on('timeout', () => {
      req.destroy(new Error('连接云服务器超时（15秒）'));
    });
  });
}

// 取一份清单（带超时）。返回 { manifest } 或抛错
async function fetchManifest(url, headers, track) {
  const res = await requestUrl(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, { 'Cache-Control': 'no-cache', ...headers }, 5, track);
  if (res.statusCode !== 200) {
    res.resume();
    throw new Error(`更新服务器返回 HTTP ${res.statusCode}`);
  }
  const chunks = [];
  let n = 0;
  for await (const chunk of res) {
    n += chunk.length;
    if (n > 256 * 1024) { res.destroy(); throw new Error('manifest.json 太大'); }
    chunks.push(chunk);
  }
  const manifest = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!manifest || !manifest.version || !manifest.downloadUrl) throw new Error('manifest.json 缺少 version 或 downloadUrl 字段');
  return manifest;
}

function friendlyError(err) {
  const msg = err && err.message ? err.message : '';
  return /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|超时|socket hang up/.test(msg) ? '连不上更新服务器，检查一下网络' : msg || '检查更新失败';
}

function result(manifest, primaryUrl, source) {
  const currentVersion = getCurrentVersion();
  const downloadUrl = new URL(manifest.downloadUrl, primaryUrl).toString();
  return {
    ok: true,
    currentVersion,
    hasUpdate: compareSemver(manifest.version, currentVersion) > 0,
    manifest: { ...manifest, downloadUrl, downloadUrls: downloadCandidates(manifest, downloadUrl) },
    source,
    checkedAt: new Date().toISOString(),
  };
}

async function checkForUpdates(manifestUrl = DEFAULT_MANIFEST_URL, token = '') {
  const cleanUrl = String(manifestUrl || DEFAULT_MANIFEST_URL).trim();
  const headers = {};
  if (token && token.trim()) headers.Authorization = `Bearer ${token.trim()}`;

  // 自己配的更新服务器：只问它（带签名就验）
  if (cleanUrl !== DEFAULT_MANIFEST_URL) {
    try {
      const m = await fetchManifest(cleanUrl, headers);
      if (m.signature && !verifyManifestSignature(m)) return { ok: false, error: '更新清单的签名不对，已拒绝' };
      const r = result(m, cleanUrl, 'custom');
      r.manifest.downloadUrls = [r.manifest.downloadUrl];
      return r;
    } catch (err) {
      return { ok: false, error: friendlyError(err) };
    }
  }

  // 默认：GitHub 和几个镜像一起问。第一份有效的到了以后再等 1.5 秒，取版本号最高的那份
  const track = new Set();
  const valid = [];
  const errors = [];
  await new Promise((resolve) => {
    const sources = betaOn ? [...MANIFEST_SOURCES, BETA_SOURCE] : MANIFEST_SOURCES;
    let pending = sources.length;
    let graceTimer = null;
    // 国内服务器发版时立刻同步、一定是最新的；第三方镜像可能还缓存着旧版本（jsDelivr 国内节点最长 12 小时）。
    // 所以除了「第一份到了再等 1.5 秒」，还要等国内服务器回话（最多等到开始后 6 秒），免得服务器慢一点就拿了镜像的旧版本
    const isCnSrc = (src) => src.url.startsWith(CN_MIRROR) || src.beta;
    let cnLeft = sources.filter(isCnSrc).length; // 国内服务器（正式版、测试版）都回话了才算
    let cnDone = cnLeft === 0;
    let cnDeadlinePassed = false;
    let graceOver = false;
    let cnTimer = null;
    const startAt = Date.now();
    const finish = () => { clearTimeout(graceTimer); clearTimeout(cnTimer); clearTimeout(hardTimer); resolve(); };
    const maybeFinish = () => { if (graceOver && (cnDone || cnDeadlinePassed || Date.now() - startAt >= 5950)) finish(); };
    const hardTimer = setTimeout(finish, 20000);
    for (const src of sources) {
      const isCn = isCnSrc(src);
      fetchManifest(src.url, {}, track)
        .then((m) => {
          if (src.beta && !verifyManifestSignature(m)) throw new Error('测试版清单签名不对');
          if (!verifyManifestSignature(m) && !(src.trusted && !m.signature)) throw new Error(`${src.name} 的更新清单签名不对`);
          valid.push({ m, src });
          if (!graceTimer) {
            graceTimer = setTimeout(() => {
              graceOver = true;
              maybeFinish();
              if (!cnDone && !cnTimer) cnTimer = setTimeout(() => { cnDeadlinePassed = true; maybeFinish(); }, Math.max(0, 6000 - (Date.now() - startAt)));
            }, 1500);
          }
        })
        .catch((err) => errors.push(err))
        .finally(() => {
          if (isCn) { if (--cnLeft <= 0) cnDone = true; maybeFinish(); }
          if (--pending === 0) finish();
        });
    }
  });
  for (const req of track) { try { req.destroy(); } catch { } }
  if (!valid.length) return { ok: false, error: friendlyError(errors[0]) };
  valid.sort((a, b) => compareSemver(b.m.version, a.m.version) || (a.src.trusted ? -1 : 0));
  const best = valid[0];
  return result(best.m, best.src.url, best.src.name);
}

// 从一个地址把更新包整个下到内存（几百 KB 到几 MB），边下边算 SHA-256
function downloadOne(url, headers, track, onBytes) {
  return requestUrl(url, headers, 5, track).then((res) => new Promise((resolve, reject) => {
    if (res.statusCode !== 200) { res.resume(); return reject(new Error(`下载更新包失败：HTTP ${res.statusCode}`)); }
    const hash = crypto.createHash('sha256');
    const chunks = [];
    let received = 0;
    res.on('data', (chunk) => {
      received += chunk.length;
      if (received > 200 * 1024 * 1024) { res.destroy(new Error('更新包太大')); return; }
      hash.update(chunk);
      chunks.push(chunk);
      onBytes(received);
    });
    res.on('error', reject);
    res.on('aborted', () => reject(new Error('下载中断')));
    res.on('end', () => resolve({ data: Buffer.concat(chunks), digest: hash.digest('hex').toLowerCase() }));
  }));
}

async function downloadUpdatePackage(manifest, token = '', onProgress = null) {
  // 必须带校验值：没有就不装
  const want = String(manifest.sha256 || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(want)) throw new Error('更新清单里没有 SHA-256 校验值，不安装');
  const tmpDir = path.join(os.tmpdir(), 'mac-glass-update');
  fs.mkdirSync(tmpDir, { recursive: true });
  const zipPath = path.join(tmpDir, `macglass-${manifest.version}.zip`);

  const headers = {};
  if (token && token.trim()) headers.Authorization = `Bearer ${token.trim()}`;
  const urls = Array.isArray(manifest.downloadUrls) && manifest.downloadUrls.length ? manifest.downloadUrls : [manifest.downloadUrl];
  const totalBytes = Number(manifest.size) || 0;

  // 几个地址错开 1.5 秒依次开始，谁先下完、校验对就用谁，其余的停掉
  const track = new Set();
  let best = 0;
  let lastPct = -1;
  const onBytes = (n) => {
    if (n <= best) return;
    best = n;
    const pct = totalBytes > 0 ? Math.min(99, Math.round((n / totalBytes) * 100)) : 50;
    if (onProgress && pct !== lastPct) { lastPct = pct; onProgress({ stage: 'downloading', percent: pct, received: n, totalBytes }); }
  };
  let won = null;
  const errors = [];
  const timers = [];
  await new Promise((resolve) => {
    let pending = urls.length;
    urls.forEach((url, i) => {
      timers.push(setTimeout(() => {
        if (won) { if (--pending === 0) resolve(); return; }
        // 只给自己的服务器带口令
        const h = i === 0 ? headers : {};
        downloadOne(url, h, track, onBytes)
          .then((r) => {
            if (r.digest !== want) throw new Error('更新包 SHA-256 校验失败，文件可能已损坏');
            if (!won) { won = { ...r, url }; resolve(); }
          })
          .catch((err) => errors.push(err))
          .finally(() => { if (--pending === 0) resolve(); });
      }, i * 1500));
    });
  });
  timers.forEach(clearTimeout);
  for (const req of track) { try { req.destroy(); } catch { } }
  if (!won) {
    const e = errors.find((x) => /SHA-256/.test(x.message)) || errors[0];
    throw new Error(e ? friendlyError(e) : '下载更新包失败');
  }
  fs.writeFileSync(zipPath, won.data);
  if (onProgress) onProgress({ stage: 'verified', percent: 100, received: won.data.length, totalBytes });
  return { zipPath, sha256: won.digest, from: won.url };
}

// ---------- 安装更新：MacGlass 自己解压、覆盖文件（不再依赖后台 PowerShell，杀毒软件拦不到，也不会因为旧进程没退干净而白跑） ----------

// 读 zip（publish-update.js 写的格式：deflate / store，UTF-8 文件名；也兼容一般的 zip）
function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('更新包不是有效的 zip 文件');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('更新包目录损坏');
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8').replace(/\\/g, '/');
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const comp = buf.slice(start, start + compSize);
    let data;
    if (method === 0) data = comp;
    else if (method === 8) data = zlib.inflateRawSync(comp);
    else throw new Error(`更新包用了不支持的压缩方式（${method}）`);
    if (crc32(data) !== crc) throw new Error(`更新包里的 ${name} 校验失败`);
    // 不许写到应用目录外面
    const clean = path.posix.normalize(name);
    if (clean === '..' || clean.startsWith('../') || path.posix.isAbsolute(clean) || /^[a-zA-Z]:/.test(clean)) continue;
    out.push({ name: clean, data });
  }
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const OLD_SUFFIX = '.mg-old-';

// 写一个文件：先写 .mg-new，再改名盖上去；被占用的（比如正在跑的 win32-bridge.exe）先把旧的改名挪开
function replaceFile(target, data) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  try {
    if (fs.existsSync(target) && fs.readFileSync(target).equals(data)) return 'same';
  } catch { }
  const tmp = `${target}.mg-new`;
  fs.writeFileSync(tmp, data);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      fs.renameSync(tmp, target);
      return 'written';
    } catch (err) {
      if (!['EPERM', 'EBUSY', 'EACCES', 'EEXIST'].includes(err.code)) throw err;
      try {
        if (fs.existsSync(target)) fs.renameSync(target, `${target}${OLD_SUFFIX}${Date.now()}`);
      } catch { }
      const until = Date.now() + 150 * (attempt + 1);
      while (Date.now() < until) { /* 等一下再试 */ }
    }
  }
  try { fs.unlinkSync(tmp); } catch { }
  throw new Error(`写不进 ${path.relative(APP_ROOT, target)}（文件被占用或没有权限）`);
}

function canWriteAppDir() {
  const probe = path.join(APP_ROOT, `.mg-write-test-${process.pid}`);
  try {
    fs.writeFileSync(probe, 'x');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

// 把下载好的更新包装进应用目录。成功返回 { ok, version, mode: 'inplace' }；
// 装在需要管理员权限的目录（比如 Program Files）时返回 { ok, mode: 'elevated', stageDir }，由调用方弹管理员确认
function installUpdate(zipPath, expectedVersion) {
  const entries = readZip(fs.readFileSync(zipPath));
  const pkgEntry = entries.find((e) => e.name === 'package.json');
  if (!pkgEntry) throw new Error('更新包里没有 package.json');
  const newVersion = JSON.parse(pkgEntry.data.toString('utf8')).version;
  if (expectedVersion && newVersion !== expectedVersion) {
    throw new Error(`更新包版本是 ${newVersion}，和服务器说的 ${expectedVersion} 对不上`);
  }

  if (!canWriteAppDir()) {
    // 先解压到临时目录，再用管理员权限整体复制过去
    const stageDir = path.join(os.tmpdir(), 'mac-glass-update', `stage-${newVersion}`);
    fs.rmSync(stageDir, { recursive: true, force: true });
    for (const e of entries) {
      const t = path.join(stageDir, ...e.name.split('/'));
      fs.mkdirSync(path.dirname(t), { recursive: true });
      fs.writeFileSync(t, e.data);
    }
    return { ok: true, mode: 'elevated', stageDir, version: newVersion };
  }

  // package.json 最后写：它就是「装完了」的标记，中途失败的话版本号不会变，下次还能再更新
  const ordered = entries.filter((e) => e.name !== 'package.json').concat(pkgEntry);
  // 先把要被换掉的旧文件备份起来：新版本连续启动不起来时，services/boot-guard.js 拿它退回旧版本
  try { backupBeforeInstall(ordered, getCurrentVersion(), newVersion); } catch (e) { /* 备份失败不挡更新 */ }
  let written = 0;
  const touched = [];
  try {
    for (const e of ordered) {
      if (e.name.split('/')[0] === 'node_modules') continue;
      if (replaceFile(path.join(APP_ROOT, ...e.name.split('/')), e.data) === 'written') {
        written++;
        touched.push(e.name);
      }
    }
    const now = getCurrentVersion();
    if (now !== newVersion) throw new Error(`文件已写入，但读回来的版本还是 ${now}`);
    return { ok: true, mode: 'inplace', version: newVersion, written };
  } catch (err) {
    // 中途写失败时立即把已改写的文件从刚建好的备份里还原，避免磁盘上残留新旧混装半残版本
    const bdir = backupDir();
    for (const rel of touched) {
      try {
        const bak = path.join(bdir, 'files', ...rel.split('/'));
        const dst = path.join(APP_ROOT, ...rel.split('/'));
        if (fs.existsSync(bak)) replaceFile(dst, fs.readFileSync(bak));
        else if (fs.existsSync(dst)) fs.renameSync(dst, `${dst}${OLD_SUFFIX}${Date.now()}`);
      } catch { }
    }
    throw err;
  }
}

function backupDir() {
  let base = '';
  try { base = path.join(require('electron').app.getPath('appData'), 'mac-glass-shell'); } catch { base = path.join(os.tmpdir(), 'mac-glass-shell'); }
  return path.join(base, 'update-backup');
}

// 只备份「会变」的文件：内容一样的不用存；新版本才有的记进 added（退回时挪开）
function backupBeforeInstall(entries, fromVersion, toVersion) {
  const dir = backupDir();
  fs.rmSync(dir, { recursive: true, force: true });
  const files = [], added = [];
  for (const e of entries) {
    if (e.name.endsWith('/') || e.name.split('/')[0] === 'node_modules') continue;
    const target = path.join(APP_ROOT, ...e.name.split('/'));
    let old = null;
    try { old = fs.readFileSync(target); } catch { }
    if (!old) { added.push(e.name); continue; }
    if (old.equals(e.data)) continue;
    const dst = path.join(dir, 'files', ...e.name.split('/'));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, old);
    files.push(e.name);
  }
  // backup.json 最后写：有它才算备份完整
  fs.writeFileSync(path.join(dir, 'backup.json'), JSON.stringify({ from: fromVersion, to: toVersion, files, added, at: Date.now() }));
}

// 需要管理员权限时：弹一次 Windows 的管理员确认，用 robocopy 把临时目录复制过去，然后重新打开 MacGlass
function launchElevatedCopy(stageDir) {
  const tmpDir = path.join(os.tmpdir(), 'mac-glass-update');
  const cmdPath = path.join(tmpDir, 'apply-update.cmd');
  const logPath = path.join(tmpDir, 'apply-update.log');
  const exe = process.execPath;
  const relaunchArgs = process.defaultApp ? `"${APP_ROOT}"` : '';
  const script = [
    '@echo off',
    'chcp 65001 >nul',
    `timeout /t 2 /nobreak >nul`,
    `robocopy "${stageDir}" "${APP_ROOT}" /E /R:30 /W:1 /NP /LOG:"${logPath}"`,
    `start "" "${exe}" ${relaunchArgs} --mg-after-update`,
    '',
  ].join('\r\n');
  fs.writeFileSync(cmdPath, script, 'utf8');
  const ps = `Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','""${cmdPath.replace(/['\u2018\u2019\u201A\u201B]/g, (c) => c + c)}""' -Verb RunAs -WindowStyle Hidden`;
  // 等 UAC 有结果：同意了 Start-Process 正常结束（退出码 0）；点了「否」它会报错（退出码 1）。
  // 以前不等结果就退出 MacGlass，点「否」以后脚本没跑，MacGlass 也就再没起来
  return new Promise((resolve) => {
    let child;
    try { child = spawn('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'ignore', windowsHide: true }); } catch { resolve(false); return; }
    child.on('error', () => resolve(false));
    child.on('exit', (code) => resolve(code === 0));
  });
}

// 启动时清掉上次更新换下来的旧文件（当时正在用，删不掉）
function cleanupOldFiles(dir = APP_ROOT, depth = 0) {
  if (depth > 4) return;
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const d of list) {
    if (d.name === 'node_modules' || d.name === '.git') continue;
    const p = path.join(dir, d.name);
    if (d.isDirectory()) cleanupOldFiles(p, depth + 1);
    else if (d.name.includes(OLD_SUFFIX) || d.name.endsWith('.mg-new') || d.name.startsWith('.mg-write-test-')) {
      try { fs.unlinkSync(p); } catch { }
    }
  }
}

module.exports = {
  backupBeforeInstall,
  backupDir,
  setBeta,
  getCurrentVersion,
  compareSemver,
  checkForUpdates,
  downloadUpdatePackage,
  installUpdate,
  launchElevatedCopy,
  cleanupOldFiles,
  readZip,
  verifyManifestSignature,
  signedPayload,
  DEFAULT_MANIFEST_URL,
  MANIFEST_SOURCES,
};
