// MacGlass 回归体检：每修好一个 bug，就在 cases.mjs 里加一条检查，发版前全部跑一遍，修过的问题再出现会当场报出来。
//
// 用法（在 Mac 上，Windows 那台已用 --remote-debugging-port=9333 --inspect=9229 启动，并用 ssh 转到本机 19333 / 19229）：
//   node tests/regress/run.mjs            全部
//   node tests/regress/run.mjs alt-tab    只跑名字里带 alt-tab 的
//   MG_SKIP_REAL=1 node tests/regress/run.mjs   不动鼠标键盘（只做状态检查，对方在用电脑时也能跑）
//
// 真实鼠标键盘的检查通过工具目录里的 wrun.sh 在对方桌面会话里执行（MG_TOOLS 可改路径）。
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cases } from './cases.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = process.env.MG_TOOLS || path.resolve(here, '../../../工具/win测试');
const MAIN_PORT = process.env.MG_MAIN_PORT || 19229;
const PAGE_PORT = process.env.MG_PAGE_PORT || 19333;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cdp(wsUrl, method, params, timeout = 30000) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  try {
    return await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('超时')), timeout);
      ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id === 1) { clearTimeout(t); resolve(d.result); } });
      ws.send(JSON.stringify({ id: 1, method, params }));
    });
  } finally { ws.close(); }
}

function unwrap(r) {
  if (r && r.exceptionDetails) throw new Error('脚本出错：' + String((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text).split('\n')[0]);
  return r && r.result ? r.result.value : undefined;
}

// 在主进程里执行（可 await，可 require）
async function main(code, timeout) {
  const list = await (await fetch(`http://127.0.0.1:${MAIN_PORT}/json/list`)).json();
  const url = list[0].webSocketDebuggerUrl.replace(/127\.0\.0\.1:\d+/, `127.0.0.1:${MAIN_PORT}`);
  return unwrap(await cdp(url, 'Runtime.evaluate', { expression: `(async () => { const require = process.mainModule.require.bind(process.mainModule); ${code} })()`, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true }, timeout));
}

// 在某个页面里执行（dock / menubar / settings / switcher …）；页面没开返回 undefined 并抛「没有页面」
async function page(name, code, timeout) {
  const list = await (await fetch(`http://127.0.0.1:${PAGE_PORT}/json/list`)).json();
  const t = list.find((x) => x.type === 'page' && (x.url.endsWith(`/${name}.html`) || x.url.includes(`/${name}.html?`) || x.url.includes(`/${name}.html#`)));
  if (!t) throw new Error(`没有页面 ${name}`);
  return unwrap(await cdp(t.webSocketDebuggerUrl, 'Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true }, timeout));
}
async function hasPage(name) {
  const list = await (await fetch(`http://127.0.0.1:${PAGE_PORT}/json/list`)).json();
  return list.some((x) => x.type === 'page' && x.url.includes(`/${name}.html`));
}

// 在对方桌面会话里跑一段 PowerShell（lib.ps1 已加载：Click / MoveAbs / Key …），返回输出文字
function ps(body, timeoutSec = 60) {
  const f = path.join(os.tmpdir(), `mg-regress-${process.pid}-${Math.random().toString(36).slice(2)}.ps1`);
  fs.writeFileSync(f, body); // wrun.sh 把它拼进自己的脚本：别带 BOM、别写中文（PowerShell 5 按 ANSI 读）
  return new Promise((resolve, reject) => {
    execFile(path.join(TOOLS, 'wrun.sh'), [f, String(timeoutSec)], { timeout: (timeoutSec + 30) * 1000, maxBuffer: 8 << 20 }, (err, out) => {
      fs.rmSync(f, { force: true });
      if (err) reject(err); else resolve(String(out || '').replace(/Windows PowerShell 脚本结束[\s\S]*$/, '').trim());
    });
  });
}

// 一直查到条件成立（或超时），返回最后一次的值
async function until(fn, ms = 3000, every = 120) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) {
    try { v = await fn(); if (v) return v; } catch { }
    await sleep(every);
  }
  return v;
}

class Skip extends Error { }
const ctx = { main, page, hasPage, ps, sleep, until, skip: (why) => { throw new Skip(why); }, real: !process.env.MG_SKIP_REAL };

const filter = process.argv[2] || '';
const results = [];
const t00 = Date.now();
console.log(`MacGlass 回归体检  ${new Date().toLocaleString('zh-CN')}`);
try { console.log('版本：' + await main(`return require('electron').app.getVersion()`)); }
catch (e) { console.log('连不上 MacGlass（调试端口没开，或 ssh 转发没建）：' + e.message); process.exit(2); }

for (const c of cases) {
  if (filter && !filter.split(',').some((f) => f && c.id.includes(f))) continue; // 逗号隔开可以挑几条连着跑
  if (c.real && !ctx.real) { results.push({ c, st: 'skip', msg: '要动鼠标键盘（MG_SKIP_REAL）' }); continue; }
  const t0 = Date.now();
  let st = 'pass', msg = '';
  try {
    const r = await c.run(ctx);
    if (r && r.warn) { st = 'warn'; msg = r.warn; } else if (typeof r === 'string') msg = r;
  } catch (e) {
    if (e instanceof Skip) { st = 'skip'; msg = e.message; } else { st = 'fail'; msg = e.message; }
  }
  // 每条后面收尾，不让上一条的残留影响下一条
  if (c.cleanup) { try { await c.cleanup(ctx); } catch { } }
  const mark = { pass: '✅', fail: '❌', warn: '⚠️ ', skip: '⏭ ' }[st];
  console.log(`${mark} ${c.id.padEnd(22)} ${c.title}${msg ? ' —— ' + msg : ''}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  results.push({ c, st, msg });
}

const n = (s) => results.filter((r) => r.st === s).length;
console.log(`\n通过 ${n('pass')}  失败 ${n('fail')}  提醒 ${n('warn')}  跳过 ${n('skip')}   用时 ${((Date.now() - t00) / 1000).toFixed(0)} 秒`);
process.exit(n('fail') ? 1 : 0);
