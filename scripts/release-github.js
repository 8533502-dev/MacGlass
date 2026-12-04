#!/usr/bin/env node
/*
 * 把当前版本作为正式版发到 GitHub（给大家下载、软件内自动更新用；不占开发者自己的服务器）。
 *
 *   npm run release:github -- "这一版的说明"
 *   加 --skip-installer  不重新打安装包（用 dist/ 里同版本的）
 *   加 --dry            只在 dist-github/ 里生成文件，不推送、不发布
 *
 * 做的事：
 *   1. 在 Mac 上打 Windows 安装包（scripts/build-win-on-mac.sh），确认里面没有 services/diag-key.json
 *   2. 打软件内更新用的 zip（同样不带 diag-key.json）和 manifest.json（下载地址指向这个 Release）
 *   3. 把源码同步到公开仓库（新的干净历史，不带内部说明 AGENTS.md），提交并推送
 *   4. 建 Release v<版本>：安装包 MacGlass-Setup.exe、更新包、manifest.json，标成 Latest
 *
 * 软件里默认的更新地址是 https://github.com/<仓库>/releases/latest/download/manifest.json，
 * 所以发完以后，所有装了公开版的人在「检查更新」里就能看到这一版。
 *
 * 需要：gh 已登录（gh auth status）。在国内网络下给 git/gh 走代理：先 export HTTPS_PROXY=http://127.0.0.1:7897
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { makeZip, collect, PACK, ROOT, signManifest, loadCreds, request, TEST_HOST } = require('./publish-update');

const REPO = process.env.MACGLASS_GITHUB_REPO || '8533502-dev/MacGlass';
// 123 云盘分享文件夹（每次发版要把新安装包传进这个文件夹，链接不变）
const PAN123 = 'https://1822978768.share.123pan.cn/123pan/M3dwjv-EcrU';
const PUBLIC_DIR = process.env.MACGLASS_PUBLIC_DIR || path.resolve(ROOT, '..', 'GitHub公开仓库');
const OUT = path.join(ROOT, 'dist-github');
// 只在开发者自己的版本里有、不能公开的文件
const PRIVATE = new Set(['services/diag-key.json', 'scripts/.local-env.sh', 'scripts/.publish-target.json']);
// 公开仓库里不放的文件（内部协作说明）
const NOT_PUBLIC = ['AGENTS.md', 'CLAUDE.md'];

function die(msg) { console.error(`\n[发布中止] ${msg}`); process.exit(1); }
function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
}
function git(args, cwd = ROOT) { return run('git', args, { cwd }); }
// 推送时用 gh 的登录凭据
function gitGh(args, cwd) { return run('git', ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', ...args], { cwd }); }

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry');
  const skipInstaller = args.includes('--skip-installer');
  const notes = args.filter((a) => !a.startsWith('--')).join(' ').trim();
  if (!notes) die('用法：npm run release:github -- "这一版的说明"');

  if (!dry && git(['status', '--porcelain'])) die('还有没提交的改动，先 git commit');
  try { run('gh', ['auth', 'status']); } catch { die('gh 还没登录：先运行 gh auth login'); }

  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const tag = `v${version}`;
  fs.mkdirSync(OUT, { recursive: true });
  console.log(`发布 ${tag} 到 ${REPO}`);

  // 1. 安装包：64 位和 32 位各一个
  const setups = [
    { arch: 'x64', built: `MacGlass-Setup-${version}.exe`, out: 'MacGlass-Setup.exe', unpacked: 'win-unpacked' },
    { arch: 'ia32', built: `MacGlass-Setup-${version}-ia32.exe`, out: 'MacGlass-Setup-32bit.exe', unpacked: 'win-ia32-unpacked' },
  ];
  for (const st of setups) {
    if (!skipInstaller) {
      console.log(`打 ${st.arch} 安装包…（第一次要下载 Electron，可能要几分钟）`);
      execFileSync('zsh', [path.join(ROOT, 'scripts', 'build-win-on-mac.sh'), st.arch], { cwd: ROOT, stdio: 'inherit' });
    }
    const built = path.join(ROOT, 'dist', st.built);
    if (!fs.existsSync(built)) die(`没找到安装包 ${built}`);
    if (fs.existsSync(path.join(ROOT, 'dist', st.unpacked, 'resources', 'app', 'services', 'diag-key.json'))) {
      die('安装包里带了 services/diag-key.json，不能公开发布（检查 package.json 的 build.files）');
    }
    st.path = path.join(OUT, st.out);
    fs.copyFileSync(built, st.path);
    st.sha256 = crypto.createHash('sha256').update(fs.readFileSync(st.path)).digest('hex');
    console.log(`${st.arch} 安装包：${(fs.statSync(st.path).size / 1048576).toFixed(1)} MB`);
  }

  // 2. 软件内更新包 + manifest
  const entries = [];
  for (const p of PACK) collect(p, entries);
  const pub = entries.filter((e) => !PRIVATE.has(e.name));
  const zip = makeZip(pub);
  const zipName = `macglass-${version}.zip`;
  fs.writeFileSync(path.join(OUT, zipName), zip);
  const manifest = {
    version,
    publishedAt: new Date().toISOString(),
    notes,
    downloadUrl: `https://github.com/${REPO}/releases/download/${tag}/${zipName}`,
    sha256: crypto.createHash('sha256').update(zip).digest('hex'),
    size: zip.length,
  };
  try { manifest.signature = signManifest(manifest); } catch (e) { die(e.message); }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`更新包：${zipName}（${(zip.length / 1024).toFixed(0)} KB，${pub.filter((e) => !e.dir).length} 个文件）`);

  if (dry) { console.log(`\n--dry：文件在 ${OUT}，没有推送和发布。`); return; }

  // 3. 源码同步到公开仓库（干净历史：每次发版一个提交）
  let exists = true;
  try { run('gh', ['repo', 'view', REPO, '--json', 'name']); } catch { exists = false; }
  if (!exists) {
    console.log('创建公开仓库…');
    run('gh', ['repo', 'create', REPO, '--public', '--description', 'MacGlass — 把 Windows 10/11 变成 macOS 的桌面外壳：液态玻璃菜单栏、程序坞、神奇效果、启动台、调度中心、聚焦搜索、控制中心、桌面小组件']);
  }
  if (!fs.existsSync(path.join(PUBLIC_DIR, '.git'))) {
    fs.mkdirSync(PUBLIC_DIR, { recursive: true });
    git(['init', '-b', 'main'], PUBLIC_DIR);
    git(['remote', 'add', 'origin', `https://github.com/${REPO}.git`], PUBLIC_DIR);
    try { gitGh(['fetch', 'origin', 'main'], PUBLIC_DIR); git(['reset', '--hard', 'origin/main'], PUBLIC_DIR); } catch { /* 空仓库 */ }
  } else {
    try { gitGh(['fetch', 'origin', 'main'], PUBLIC_DIR); git(['reset', '--hard', 'origin/main'], PUBLIC_DIR); } catch { /* 还没推过 */ }
  }
  // 清空（保留 .git），再放入 HEAD 的内容
  for (const f of fs.readdirSync(PUBLIC_DIR)) if (f !== '.git') fs.rmSync(path.join(PUBLIC_DIR, f), { recursive: true, force: true });
  const tar = path.join(OUT, 'src.tar');
  git(['archive', '--format=tar', '-o', tar, 'HEAD']);
  run('tar', ['-xf', tar, '-C', PUBLIC_DIR]);
  fs.rmSync(tar);
  for (const f of [...NOT_PUBLIC, ...PRIVATE]) fs.rmSync(path.join(PUBLIC_DIR, f), { force: true });
  const me = JSON.parse(run('gh', ['api', 'user']));
  git(['config', 'user.name', me.login], PUBLIC_DIR);
  git(['config', 'user.email', `${me.id}+${me.login}@users.noreply.github.com`], PUBLIC_DIR);
  git(['add', '-A'], PUBLIC_DIR);
  if (git(['status', '--porcelain'], PUBLIC_DIR)) {
    git(['commit', '-q', '-m', `MacGlass ${version}：${notes}`], PUBLIC_DIR);
  }
  gitGh(['push', '-u', 'origin', 'HEAD:main'], PUBLIC_DIR);
  console.log('源码：已推送到公开仓库');

  // 4. Release：先建草稿、传完文件再公开（manifest 出现时更新包一定已经在了）
  const notesFile = path.join(OUT, 'notes.md');
  const dl = (f) => `https://github.com/${REPO}/releases/download/${tag}/${f}`;
  fs.writeFileSync(notesFile, [
    notes,
    '',
    '### 下载安装',
    '',
    '| | 64 位（绝大多数电脑） | 32 位 |',
    '|---|---|---|',
    `| 直接下载 | [MacGlass-Setup.exe](${dl('MacGlass-Setup.exe')}) | [MacGlass-Setup-32bit.exe](${dl('MacGlass-Setup-32bit.exe')}) |`,
    `| 国内加速 | [MacGlass-Setup.exe](https://ghfast.top/${dl('MacGlass-Setup.exe')}) | [MacGlass-Setup-32bit.exe](https://ghfast.top/${dl('MacGlass-Setup-32bit.exe')}) |`,
    `| 123 云盘 | [MacGlass 文件夹](${PAN123}) | 同一个文件夹 |`,
    '',
    '双击安装（Windows 10 / 11）。以后在 MacGlass 的「设置 → 软件更新」里就能直接更新，不用再下安装包；国内网络会自动走镜像，不用开代理。',
    '',
    '> 第一次运行时 Windows SmartScreen 可能提示「已保护你的电脑」：点「更多信息 → 仍要运行」。',
    '',
    '国内加速链接由第三方提供，打不开时用 123 云盘（点「浏览器下载」不用登录）。下载后可以核对 SHA-256（PowerShell：`Get-FileHash 文件名`）：',
    '',
    ...setups.map((st) => `- \`${path.basename(st.path)}\`：\`${st.sha256}\``),
    '',
  ].join('\n'));
  let hasRelease = true;
  try { run('gh', ['release', 'view', tag, '--repo', REPO]); } catch { hasRelease = false; }
  if (!hasRelease) {
    run('gh', ['release', 'create', tag, '--repo', REPO, '--draft', '--target', 'main', '--title', `MacGlass ${version}`, '--notes-file', notesFile]);
  }
  run('gh', ['release', 'upload', tag, '--repo', REPO, '--clobber', ...setups.map((st) => st.path), path.join(OUT, zipName)]);
  run('gh', ['release', 'upload', tag, '--repo', REPO, '--clobber', path.join(OUT, 'manifest.json')]);
  run('gh', ['release', 'edit', tag, '--repo', REPO, '--draft=false', '--latest', '--notes-file', notesFile]);

  // 5. 镜像分支 updates：只放最新的清单和更新包，国内用户经 jsDelivr 取（每次强推，不留历史）
  const mirrorDir = path.join(OUT, 'updates-branch');
  fs.rmSync(mirrorDir, { recursive: true, force: true });
  fs.mkdirSync(mirrorDir, { recursive: true });
  fs.copyFileSync(path.join(OUT, 'manifest.json'), path.join(mirrorDir, 'manifest.json'));
  fs.copyFileSync(path.join(OUT, zipName), path.join(mirrorDir, zipName));
  fs.writeFileSync(path.join(mirrorDir, 'README.md'), '这个分支只给软件内更新用（国内经 jsDelivr 镜像下载），源码在 main 分支。\n');
  git(['init', '-q', '-b', 'updates'], mirrorDir);
  git(['config', 'user.name', me.login], mirrorDir);
  git(['config', 'user.email', `${me.id}+${me.login}@users.noreply.github.com`], mirrorDir);
  git(['add', '-A'], mirrorDir);
  git(['commit', '-q', '-m', `更新包 ${version}`], mirrorDir);
  gitGh(['push', '-q', '-f', `https://github.com/${REPO}.git`, 'updates:updates'], mirrorDir);
  // 让 jsDelivr 马上换成新的（不刷新的话分支缓存最长 12 小时）
  for (const f of ['manifest.json', zipName]) {
    try { run('curl', ['-s', '-m', '30', `https://purge.jsdelivr.net/gh/${REPO}@updates/${f}`]); } catch { console.log(`（jsDelivr 刷新 ${f} 没成功，最晚 12 小时后自动更新）`); }
  }
  console.log('镜像：updates 分支已更新，jsDelivr 已刷新');

  // 6. 国内服务器的正式版目录 stable/（软件里排在镜像前面；国内不开代理也能更新）。先传 zip 再传清单
  await syncCnMirror(path.join(OUT, zipName), path.join(OUT, 'manifest.json'));

  console.log(`\n已发布：https://github.com/${REPO}/releases/tag/${tag}`);
  console.log(`下载地址：https://github.com/${REPO}/releases/latest/download/MacGlass-Setup.exe`);
  console.log(`国内加速：https://ghfast.top/https://github.com/${REPO}/releases/latest/download/MacGlass-Setup.exe`);

  // 6. 123 云盘由用户手动上传：把安装包复制到「MacGlass/安装包/<版本号>」，打开文件夹和网盘页面，拖进分享文件夹 MacGlass 就行
  const handoff = path.resolve(ROOT, '..', '安装包', version);
  fs.mkdirSync(handoff, { recursive: true });
  for (const st of setups) fs.copyFileSync(st.path, path.join(handoff, path.basename(st.path)));
  console.log(`\n123 云盘：请把「${handoff}」里的两个安装包拖进网盘的 MacGlass 文件夹（建议新建子文件夹 ${version}）`);
  console.log(`分享链接不变：${PAN123}`);
  if (process.platform === 'darwin' && !process.env.MACGLASS_NO_OPEN) {
    try { run('open', [handoff]); run('open', ['https://www.123pan.com']); } catch {}
  }
}

async function syncCnMirror(zipPath, manifestPath) {
  const creds = loadCreds();
  if (!TEST_HOST || !creds) { console.log('（没配服务器账号，国内服务器没同步：npm run release:github -- --cn-only 可以补传）'); return; }
  const files = [[path.basename(zipPath), fs.readFileSync(zipPath)], ['manifest.json', fs.readFileSync(manifestPath)]];
  for (const [name, body] of files) {
    const r = await request('PUT', `http://${TEST_HOST}/macglass-pub/stable/${name}`, { body, auth: creds });
    if (r.status !== 201 && r.status !== 204) { console.log(`国内服务器上传 ${name} 失败：HTTP ${r.status}`); return; }
  }
  const back = await request('GET', `http://${TEST_HOST}/macglass/stable/${path.basename(zipPath)}`);
  const ok = back.status === 200 && crypto.createHash('sha256').update(back.body).digest('hex') === JSON.parse(files[1][1].toString('utf8')).sha256;
  console.log(ok ? '国内服务器：stable/ 已同步' : '国内服务器：回读校验不一致，请重试');
}

// 只把 dist-github 里现成的正式版补传到国内服务器（不重新打包、不发 GitHub）
if (process.argv.includes('--cn-only')) {
  const m = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
  syncCnMirror(path.join(OUT, `macglass-${m.version}.zip`), path.join(OUT, 'manifest.json')).then(() => process.exit(0), (e) => die(e.message));
} else main().catch((e) => die((e && (e.stderr || e.message)) || String(e)));
