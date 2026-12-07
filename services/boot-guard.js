// 启动保护：MacGlass 的入口（package.json 的 main）。
// 软件内更新装新版本前，会把要被换掉的旧文件备份到 %APPDATA%\mac-glass-shell\update-backup（见 updater-service.js）。
// 新版本要是坏的——一启动就崩、main.js 加载就报错、卡死被关掉——连续 3 次没能正常跑满 60 秒，
// 这里就把旧文件放回去、重新打开，用户只会看到「新版本有问题，已退回 x.y.z」，不会卡在打不开。
// 这个文件要尽量少改、只用 Node 自带的模块：它坏了就什么都救不回来。
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const ROOT = path.resolve(__dirname, '..');
const OLD_SUFFIX = '.mg-old-';
const HEALTHY_AFTER_MS = 60 * 1000;
const MAX_FAILS = 2; // 已经失败 2 次，这是第 3 次启动：先退回再说

let userData = '';
try { userData = path.join(app.getPath('appData'), 'mac-glass-shell'); } catch { }
const STATE = () => path.join(userData, 'boot-guard.json');
const BACKUP = () => path.join(userData, 'update-backup');

function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
function writeJson(f, v) { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); } catch { } }
function log(msg) { try { fs.appendFileSync(path.join(userData, 'update-log.txt'), `${new Date().toISOString()} boot-guard ${msg}\n`); } catch { } }

function currentVersion() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || ''; } catch { return ''; }
}

// 盖一个文件：Windows 杀毒软件常短时锁住 .mg-new / 目标文件，带重试并在全部失败时还原旧文件避免半残
function putFile(target, data) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.mg-new`;
  fs.writeFileSync(tmp, data);
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let movedOld = '';
  for (let i = 0; i < 8; i++) {
    try { fs.renameSync(tmp, target); return; } catch { }
    if (!movedOld && fs.existsSync(target)) {
      const bak = `${target}${OLD_SUFFIX}${Date.now()}`;
      try { fs.renameSync(target, bak); movedOld = bak; } catch { }
    }
    try { fs.renameSync(tmp, target); return; } catch (e) {
      if (i === 7) {
        if (movedOld && !fs.existsSync(target)) { try { fs.renameSync(movedOld, target); } catch { } }
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { }
        throw e;
      }
      Atomics.wait(pause, 0, 0, 120 + i * 60);
    }
  }
}

// 把备份的旧版本放回去。成功返回旧版本号
function rollback(reason) {
  const dir = BACKUP();
  const meta = readJson(path.join(dir, 'backup.json'));
  const ver = currentVersion();
  if (!meta || !meta.from || meta.to !== ver) { log(`no usable backup (cur ${ver}, backup ${meta && meta.from}->${meta && meta.to})`); return ''; }
  log(`rolling back ${ver} -> ${meta.from}: ${reason}`);
  // package.json 最后放：它是「版本号」，中途失败的话下次还会再试
  const files = (meta.files || []).filter((r) => r !== 'package.json');
  if ((meta.files || []).includes('package.json')) files.push('package.json');
  for (const rel of files) {
    const src = path.join(dir, 'files', ...rel.split('/'));
    putFile(path.join(ROOT, ...rel.split('/')), fs.readFileSync(src));
  }
  // 新版本新加的文件：挪开（旧版本不认识它们）
  for (const rel of meta.added || []) {
    const t = path.join(ROOT, ...rel.split('/'));
    try { if (fs.existsSync(t)) fs.renameSync(t, `${t}${OLD_SUFFIX}${Date.now()}`); } catch { }
  }
  if (currentVersion() !== meta.from) { log('rollback wrote files but version did not change'); return ''; }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { }
  // 告诉退回去的旧版本：启动后提示用户；自动更新先别再装这个坏版本（手动「检查更新」还能装）
  writeJson(path.join(userData, 'update-result.json'), { from: ver, to: meta.from, rolledBack: true, reason: String(reason || '').slice(0, 300), at: Date.now() });
  writeJson(path.join(userData, 'update-skip.json'), { version: ver, at: Date.now() });
  writeJson(STATE(), { version: meta.from, fails: 0, pending: false });
  log(`rolled back to ${meta.from}`);
  return meta.from;
}

function restartAfterRollback() {
  try {
    const args = process.argv.slice(1).filter((a) => a !== '--mg-after-update');
    args.push('--mg-after-update');
    app.relaunch({ args });
  } catch { }
  app.exit(0);
}

// 调试启动（--inspect / 远程调试端口：开发、自动测试会强制结束进程）不计数，免得测试把版本退回去
const debugging = process.argv.some((a) => /^--(inspect|remote-debugging-port)/.test(a)) || process.defaultApp;

// 已经有实例在跑时，重复双击快捷方式绝不能修改 boot-guard.json 或误触发回滚（main.js 也会在拿不到锁时兜底还原）
const hasRunningInstance = !debugging && !process.argv.includes('--mg-after-update') && !app.hasSingleInstanceLock() && (() => {
  try {
    const lock = app.requestSingleInstanceLock();
    if (!lock) return true;
    // 拿到锁继续运行：不释放，main.js 的 requestSingleInstanceLock 会返回 true（同进程可重入）
    return false;
  } catch { return false; }
})();

let state = null;
let prevState = null;
let rolledBack = false;
if (userData && !debugging && !hasRunningInstance) {
  const ver = currentVersion();
  prevState = readJson(STATE());
  state = prevState ? { ...prevState } : {};
  if (state.version !== ver) state = { version: ver, fails: 0 };
  if (state.pending) state.fails = (state.fails || 0) + 1; // 上次启动没跑到 60 秒就没了，也没正常退出
  state.pending = true;
  state.startedAt = Date.now();
  writeJson(STATE(), state);
  global.__mgBootGuardCancel = () => {
    if (prevState) writeJson(STATE(), prevState);
    else writeJson(STATE(), { version: ver, fails: 0, pending: false });
  };
  if (state.fails >= MAX_FAILS) {
    try { rolledBack = Boolean(rollback(`连续 ${state.fails} 次启动后没能正常运行`)); } catch (e) { log('rollback failed: ' + (e && e.message)); }
    if (rolledBack) restartAfterRollback();
  }
  if (!rolledBack) {
    // 跑满 60 秒算正常；用户自己正常退出也不算失败
    const markOk = () => { if (!state.pending) return; state.pending = false; state.fails = 0; state.okAt = Date.now(); writeJson(STATE(), state); };
    setTimeout(markOk, HEALTHY_AFTER_MS).unref();
    app.on('will-quit', () => { if (state.pending) { state.pending = false; writeJson(STATE(), state); } });
  }
}

if (!rolledBack) {
  try {
    require('../main.js');
  } catch (err) {
    // main.js 一加载就报错（更新包坏了、少了文件）：有备份就马上退回，不用等 3 次
    log('main.js failed to load: ' + (err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err));
    let back = '';
    if (!debugging) { try { back = rollback('main.js 加载出错：' + (err && err.message)); } catch (e) { log('rollback failed: ' + (e && e.message)); } }
    if (back) restartAfterRollback();
    else throw err;
  }
}
