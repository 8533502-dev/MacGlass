#!/usr/bin/env node
/*
 * 发布 MacGlass 测试版热更新到开发者自己的服务器（Windows / Mac 都能跑，只用 Node 自带模块）。
 * 给大家用的正式版发到 GitHub：scripts/release-github.js（npm run release:github）。
 *
 *   npm run publish:update -- patch "这次改了什么"      # 0.1.0 -> 0.1.1
 *   npm run publish:update -- minor "说明"              # 0.1.x -> 0.2.0
 *   npm run publish:update -- 0.3.0 "说明"              # 指定版本号
 *   加 --dry 只在 dist-updates/ 里生成，不上传、不提交
 *
 * 做的事：检查 git 已提交 → 查服务器当前版本（防止两个人发同一个号）→ 改 package.json 版本号
 * → 打包 main.js / preload.js / package.json / renderer / services / scripts 成 zip
 * → 上传 zip 和 manifest.json → git 提交「发布 x.y.z」、打标签、推送。
 *
 * 账号密码：环境变量 MACGLASS_USER / MACGLASS_PASSWORD，或源码根目录的 .macglass-cloud.json
 * （{"user":"macglass","password":"..."}，已在 .gitignore 里，不会被提交）。
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
// 测试服务器地址不写进源码：放在 scripts/.publish-target.json（{"host":"..."}，不进 git）或环境变量 MACGLASS_TEST_HOST
function testHost() {
  if (process.env.MACGLASS_TEST_HOST) return process.env.MACGLASS_TEST_HOST;
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, '.publish-target.json'), 'utf8')).host || ''; } catch { return ''; }
}
const TEST_HOST = testHost();
const PUBLIC_BASE = `http://${TEST_HOST}/macglass`;
const UPLOAD_BASE = `http://${TEST_HOST}/macglass-pub`;
const PACK = ['main.js', 'preload.js', 'package.json', 'renderer', 'services', 'scripts'];
const SKIP = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini', '.local-env.sh', '.publish-target.json']);

function die(msg) {
  console.error(`\n[发布中止] ${msg}`);
  process.exit(1);
}

function git(args, opts = {}) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
}

function hasGit() {
  try { git(['rev-parse', '--is-inside-work-tree']); return true; } catch { return false; }
}

function parseVer(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function cmpVer(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  return 0;
}

function loadCreds() {
  if (process.env.MACGLASS_USER && process.env.MACGLASS_PASSWORD) {
    return { user: process.env.MACGLASS_USER, password: process.env.MACGLASS_PASSWORD };
  }
  const f = path.join(ROOT, '.macglass-cloud.json');
  if (fs.existsSync(f)) {
    try {
      const c = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (c.user && c.password) return c;
    } catch { /* fallthrough */ }
  }
  // 用 http://macglass:密码@<测试服务器>/git/macglass.git 克隆的，直接从远程地址里取
  try {
    const u = new URL(git(['remote', 'get-url', 'origin']));
    if (u.username && u.password) return { user: decodeURIComponent(u.username), password: decodeURIComponent(u.password) };
  } catch { /* fallthrough */ }
  // git 自己存的凭据（Mac 钥匙串 / Windows 凭据管理器），不弹窗
  try {
    const out = execFileSync('git', ['credential', 'fill'], {
      cwd: ROOT,
      input: `protocol=http\nhost=${TEST_HOST}\nusername=macglass\n\n`,
      encoding: 'utf8',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: 10000,
    });
    const kv = Object.fromEntries(out.split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    if (kv.username && kv.password) return { user: kv.username, password: kv.password };
  } catch { /* fallthrough */ }
  return null;
}

function request(method, url, { body, auth, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const h = { ...headers };
    if (auth) h.Authorization = 'Basic ' + Buffer.from(`${auth.user}:${auth.password}`).toString('base64');
    if (body) h['Content-Length'] = body.length;
    const req = (u.protocol === 'https:' ? https : http).request(u, { method, headers: h, timeout: 120000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => req.destroy(new Error('连接服务器超时')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

// ---------- 最小 zip 写入器（deflate + UTF-8 文件名，PowerShell Expand-Archive 能正确解出中文名） ----------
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

function makeZip(entries) {
  // entries: [{ name: 'a/b.js', data: Buffer } | { name: 'a/', dir: true }]
  const d = new Date();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const raw = e.dir ? Buffer.alloc(0) : e.data;
    const comp = e.dir ? raw : zlib.deflateRawSync(raw, { level: 9 });
    const method = e.dir ? 0 : 8;
    const crc = e.dir ? 0 : crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8 文件名
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(dosTime, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(dosTime, 12);
    ch.writeUInt16LE(dosDate, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(e.dir ? 0x10 : 0, 38);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function collect(rel, out) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return;
  const st = fs.statSync(abs);
  const name = rel.split(path.sep).join('/');
  if (st.isDirectory()) {
    out.push({ name: name + '/', dir: true });
    for (const child of fs.readdirSync(abs).sort()) {
      if (SKIP.has(child)) continue;
      collect(path.join(rel, child), out);
    }
  } else {
    out.push({ name, data: fs.readFileSync(abs) });
  }
}

async function main() {
  if (!TEST_HOST) die('没有配置测试服务器：在 scripts/.publish-target.json 写 {"host":"..."}，或设环境变量 MACGLASS_TEST_HOST（公开版用 npm run release:github 发到 GitHub）');
  const args = process.argv.slice(2);
  const dry = args.includes('--dry');
  const allowDirty = args.includes('--allow-dirty');
  const pos = args.filter((a) => !a.startsWith('--'));
  const bump = pos[0];
  const notes = pos.slice(1).join(' ').trim() || '功能优化与体验升级';
  if (!bump) die('用法：npm run publish:update -- patch|minor|major|x.y.z "这次改了什么"');

  const useGit = hasGit();
  if (useGit && !dry && !allowDirty) {
    const dirty = git(['status', '--porcelain']);
    if (dirty) die(`还有没提交的改动，先 git commit 再发布：\n${dirty}`);
  }

  // 改了 C# 没重新编译 bridge：exe 还是旧的，发出去就是旧功能（2026-12-05 真出过：改完 Win 键判断忘了编译）
  try { execFileSync(process.execPath, [path.join(__dirname, 'bridge-src-hash.js'), '--check'], { stdio: 'pipe' }); }
  catch (e) { die(String((e.stderr || e.stdout || e.message)).trim()); }
  // 自动化安全防线：防止全屏游戏被打断、托盘唤醒失效、流畅度退化等同类 bug 复发
  try { execFileSync(process.execPath, [path.join(__dirname, 'check-safety-guards.js')], { stdio: 'pipe' }); }
  catch (e) { die(String((e.stderr || e.stdout || e.message)).trim()); }

  const creds = dry ? null : loadCreds();
  if (!dry && !creds) die('没找到账号密码：设置环境变量 MACGLASS_USER / MACGLASS_PASSWORD，或在源码根目录放 .macglass-cloud.json');

  const pkgPath = path.join(ROOT, 'package.json');
  const pkgText = fs.readFileSync(pkgPath, 'utf8');
  const cur = parseVer(JSON.parse(pkgText).version) || [0, 0, 0];

  // 服务器上的版本：新版本号必须比它大，防止两台电脑/两个 Agent 发同一个号
  let remote = null;
  try {
    const r = await request('GET', `${PUBLIC_BASE}/manifest.json?t=${Date.now()}`);
    if (r.status === 200) remote = parseVer(JSON.parse(r.body.toString('utf8')).version);
  } catch (e) {
    if (!dry) die(`连不上服务器：${e.message}`);
  }
  const base = remote && cmpVer(remote, cur) > 0 ? remote : cur;

  let next;
  if (bump === 'patch') next = [base[0], base[1], base[2] + 1];
  else if (bump === 'minor') next = [base[0], base[1] + 1, 0];
  else if (bump === 'major') next = [base[0] + 1, 0, 0];
  else next = parseVer(bump);
  if (!next) die(`版本号写法不对：${bump}`);
  if (remote && cmpVer(next, remote) <= 0) die(`服务器上已经是 ${remote.join('.')}，新版本号要比它大（现在是 ${next.join('.')}）。先 git pull 拿最新代码。`);
  const version = next.join('.');

  // 改版本号（只替换数字，保留原来的格式）
  fs.writeFileSync(pkgPath, pkgText.replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`));
  const lockPath = path.join(ROOT, 'package-lock.json');
  if (fs.existsSync(lockPath)) {
    const lock = fs.readFileSync(lockPath, 'utf8');
    // 顶层和 packages[""] 的 version
    let n = 0;
    fs.writeFileSync(lockPath, lock.replace(/("version"\s*:\s*")[^"]*(")/g, (m, a, b) => (n++ < 2 ? `${a}${version}${b}` : m)));
  }

  const entries = [];
  for (const p of PACK) collect(p, entries);
  const zip = makeZip(entries);
  const zipName = `macglass-${version}.zip`;
  const sha256 = crypto.createHash('sha256').update(zip).digest('hex');
  const manifest = {
    version,
    publishedAt: new Date().toISOString(),
    notes,
    downloadUrl: zipName,
    sha256,
    size: zip.length,
  };
  // 测试通道的清单能签就签（没有私钥也照样发：自己配的更新地址不强制签名）
  const sig = signManifest(manifest, { optional: true });
  if (sig) manifest.signature = sig;

  const outDir = path.join(ROOT, 'dist-updates');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, zipName), zip);
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`更新包：dist-updates/${zipName}（${(zip.length / 1024).toFixed(1)} KB，${entries.filter((e) => !e.dir).length} 个文件）`);
  console.log(`SHA-256：${sha256}`);

  if (dry) {
    fs.writeFileSync(pkgPath, pkgText);
    if (fs.existsSync(lockPath) && useGit) { try { git(['checkout', '--', 'package-lock.json']); } catch { /* ignore */ } }
    console.log('\n--dry：只生成本地文件，没上传，版本号已改回。');
    return;
  }

  // 先传 zip，再传 manifest：客户端看到新 manifest 时 zip 一定已经在了
  for (const [name, body] of [[zipName, zip], ['manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n')]]) {
    const r = await request('PUT', `${UPLOAD_BASE}/${name}`, { body, auth: creds });
    if (r.status !== 201 && r.status !== 204) {
      fs.writeFileSync(pkgPath, pkgText);
      die(`上传 ${name} 失败：HTTP ${r.status}${r.status === 401 ? '（账号密码不对）' : ''}`);
    }
  }
  // 回读校验
  const check = await request('GET', `${PUBLIC_BASE}/${zipName}`);
  if (check.status !== 200 || crypto.createHash('sha256').update(check.body).digest('hex') !== sha256) {
    die('上传后回读校验不一致，请重试');
  }
  console.log(`\n已发布 ${version}：${PUBLIC_BASE}/manifest.json`);

  if (useGit) {
    try {
      git(['add', 'package.json', 'package-lock.json']);
      git(['commit', '-m', `发布 ${version}：${notes}`]);
      git(['tag', '-f', `v${version}`]);
      git(['push', 'origin', 'HEAD', `v${version}`]);
      console.log('git：已提交版本号、打标签并推送。');
    } catch (e) {
      console.warn(`git 提交/推送没成功（更新已经发出去了），请手动处理：${(e.stderr || e.message || '').toString().trim()}`);
    }
  }
  console.log('Windows 上的 MacGlass：设置 → 云端软件更新 → 检查更新。');
}

if (require.main === module) main().catch((e) => die(e && e.message ? e.message : String(e)));
// 更新清单签名：Ed25519 私钥放在 Mac 钥匙串（服务名 macglass-update-signing，内容是 PEM 的 base64），
// 或环境变量 MACGLASS_SIGNING_KEY（同样是 PEM 的 base64）。公钥写在 services/updater-service.js 里
function signingKey() {
  let b64 = process.env.MACGLASS_SIGNING_KEY || '';
  if (!b64 && process.platform === 'darwin') {
    try { b64 = execFileSync('security', ['find-generic-password', '-s', 'macglass-update-signing', '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { }
  }
  if (!b64) return null;
  return crypto.createPrivateKey(Buffer.from(b64, 'base64').toString('utf8'));
}
function signManifest(manifest, { optional = false } = {}) {
  const key = signingKey();
  if (!key) {
    if (optional) return '';
    throw new Error('找不到更新签名私钥（钥匙串 macglass-update-signing 或环境变量 MACGLASS_SIGNING_KEY）');
  }
  const { signedPayload, verifyManifestSignature } = require('../services/updater-service');
  const signature = crypto.sign(null, Buffer.from(signedPayload(manifest)), key).toString('base64');
  if (!verifyManifestSignature({ ...manifest, signature })) throw new Error('签名和软件里的公钥对不上（私钥换过？）');
  return signature;
}

module.exports = { makeZip, collect, PACK, ROOT, signManifest, loadCreds, request, TEST_HOST };
