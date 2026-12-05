// 回归体检的检查项：每条写清守的是哪个 bug。修好一个新 bug，就在这里加一条。
// real: true 的会动鼠标键盘（对方在用电脑时用 MG_SKIP_REAL=1 跳过）。
// PowerShell 片段里只写英文（PowerShell 5 按 ANSI 读脚本）。

const W32 = `
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class RG {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
'@
function KD([byte]$k) { [MG]::keybd_event($k,0,0,[UIntPtr]::Zero) }
function KU([byte]$k) { [MG]::keybd_event($k,0,2,[UIntPtr]::Zero) }
function WaitUi([int]$ms) { $t = [DateTime]::Now.AddMilliseconds($ms); while ([DateTime]::Now -lt $t) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 15 } }
`;

// 诊断日志里本次启动以后的行（main 进程里执行）
const DIAG_SINCE_START = `
  const fs = require('fs'), path = require('path'), { app } = require('electron');
  const f = path.join(app.getPath('userData'), 'diag-live.log');
  const startedAt = Date.now() - process.uptime() * 1000;
  const lines = fs.readFileSync(f, 'utf8').split('\\n').slice(-4000).filter((l) => Date.parse(l.slice(0, 24)) >= startedAt);
`;


// 扫页面里带阴影的元素：元素在窗口里，阴影却越出窗口边（不贴屏幕边的那几边）→ 会被切成方框
const SHADOW_CHECK = `(edge) => {
  const W = innerWidth, H = innerHeight, out = [];
  const split = (s) => { const r = []; let d = 0, cur = ''; for (const ch of s) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && !d) { r.push(cur); cur = ''; } else cur += ch; } if (cur.trim()) r.push(cur); return r; };
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.boxShadow === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 40) continue;
    if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1) continue;
    let op = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
    if (op < 0.05) continue; // 收起状态（全透明）看不见
    for (const sh of split(cs.boxShadow)) {
      if (/inset/.test(sh)) continue;
      const m = sh.match(/rgba?\\(([^)]*)\\)/); const c = m ? m[1].split(',').map(Number) : [0, 0, 0, 1];
      if ((c.length > 3 ? c[3] : 1) < 0.08) continue;
      const n = (sh.replace(/rgba?\\([^)]*\\)/, '').match(/-?[\\d.]+px/g) || []).map(parseFloat);
      const ox = n[0] || 0, oy = n[1] || 0, ext = (n[2] || 0) + (n[3] || 0);
      const over = Math.max(edge.l ? 0 : -(r.left + ox - ext), edge.t ? 0 : -(r.top + oy - ext), edge.r ? 0 : r.right + ox + ext - W, edge.b ? 0 : r.bottom + oy + ext - H);
      if (over > 2) out.push((el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + String(el.className).split(' ')[0]) + ' 越出 ' + Math.round(over) + 'px');
    }
  }
  return out;
}`;

export const cases = [
  {
    id: 'page-errors',
    title: '各个界面没有脚本报错',
    // 守：设置页 TDZ 报错整页空白（1.1.3 前）、预加载少接口导致页面停摆
    async run({ main, sleep }) {
      await main(`const { webContents, app } = require('electron'); global.__errs = global.__errs || []; const hook = (wc) => { if (wc.__errHook) return; wc.__errHook = 1; wc.on('console-message', (e, level, msg, line, src) => { const lv = typeof level === 'number' ? level : (e && e.level); const m = typeof msg === 'string' ? msg : (e && e.message); if (lv === 3 || lv === 'error') global.__errs.push([String(wc.getURL()).split('/').pop(), String(m).slice(0, 200)]); }); }; webContents.getAllWebContents().forEach(hook); if (!global.__errHookApp) { global.__errHookApp = 1; app.on('web-contents-created', (_, wc) => hook(wc)); } return 1`);
      await sleep(1500);
      const errs = await main(`return (global.__errs || []).filter((e) => !/ResizeObserver|net::ERR_|favicon/.test(e[1]))`);
      if (errs.length) throw new Error(`${errs.length} 条：` + errs.slice(0, 3).map((e) => e.join(' ')).join(' | '));
    },
  },
  {
    id: 'main-lag',
    title: '主进程不卡（定时器延迟）',
    // 守：动态壁纸截图卡主进程 330ms（1.1.2 修）这一类
    async run({ main }) {
      const max = await main(`let max = 0; for (let i = 0; i < 40; i++) { const t = Date.now(); await new Promise((r) => setTimeout(r, 50)); max = Math.max(max, Date.now() - t - 50); } return max;`);
      if (max > 200) throw new Error(`最长卡了 ${max}ms`);
      if (max > 80) return { warn: `最长卡了 ${max}ms` };
      return `最长 ${max}ms`;
    },
  },
  {
    id: 'workarea',
    title: '每块屏幕顶部给菜单栏留了位置',
    // 守：分辨率 / 工作区变化后窗口最大化盖住菜单栏
    async run({ main, skip }) {
      const covers = await main(`return __mgDbg().store.getState().settings.maximizeCoversMenubar !== false`);
      if (covers) skip('设置是「最大化窗口铺满整个屏幕」（菜单栏自己让开），不留位置是对的');
      const r = await main(`return require('electron').screen.getAllDisplays().map((d) => ({ id: d.id, top: d.workArea.y - d.bounds.y }))`);
      const bad = r.filter((d) => d.top < 20);
      if (bad.length) throw new Error('没留位置：' + JSON.stringify(bad));
      return r.map((d) => d.top + 'px').join(' / ');
    },
  },
  {
    id: 'taskbar-hidden',
    title: 'Windows 任务栏是藏着的',
    real: true, // 只读，但要进对方桌面会话
    async run({ ps }) {
      const out = await ps(W32 + `"TB " + [RG]::IsWindowVisible([RG]::FindWindow('Shell_TrayWnd', $null))`, 30);
      if (/TB True/.test(out)) throw new Error('任务栏露出来了');
      if (!/TB False/.test(out)) throw new Error('没读到：' + out.slice(-200));
    },
  },
  {
    id: 'update-latest',
    title: '软件内「检查更新」能连上，且已是最新',
    async run({ page }) {
      const r = await page('dock', `const c = await window.macShell.checkForUpdates(); return { ok: c && c.ok, has: c && c.hasUpdate, cur: c && c.currentVersion, latest: c && c.manifest && c.manifest.version, err: c && (c.error || c.message) }`);
      if (!r || !r.ok) throw new Error('检查更新失败：' + (r && r.err));
      if (r.has) return { warn: `有新版 ${r.latest} 没装（现在 ${r.cur}）` };
      return r.cur;
    },
  },
  {
    id: 'settings-menubar',
    title: '设置 →「菜单栏」页列出右上角所有图标，开关能用',
    // 守：设置页 TDZ 报错（var 修）、列表空白
    async run({ page, hasPage, until, sleep }) {
      await page('dock', `window.macShell.openSettings('menubar'); return 1`);
      if (!await until(() => hasPage('settings'), 5000)) throw new Error('设置窗口没打开');
      const r = await until(() => page('settings', `const rows = document.querySelectorAll('#tray-vis-list .st-row'); const icons = await window.macShell.getTrayIcons(); return rows.length ? { rows: rows.length, icons: (icons || []).length, pane: currentPane } : null`), 5000);
      if (!r) throw new Error('列表是空的');
      if (r.pane !== 'menubar') throw new Error('没跳到菜单栏页：' + r.pane);
      // 第一行的开关点一下：状态要变，菜单栏要跟着变；再点回来
      const flip = async () => page('settings', `const sw = document.querySelector('#tray-vis-list .st-row .mac-switch'); if (!sw) return 'no-switch'; sw.click(); return 1`);
      const before = await page('menubar', `return document.querySelectorAll('.mb-tray-icon').length`);
      const f1 = await flip();
      if (f1 === 'no-switch') throw new Error('行里没找到开关');
      const changed = await until(async () => (await page('menubar', `return document.querySelectorAll('.mb-tray-icon').length`)) !== before, 3000);
      await flip();
      await until(async () => (await page('menubar', `return document.querySelectorAll('.mb-tray-icon').length`)) === before, 3000);
      await sleep(300);
      if (!changed) throw new Error('点了开关，右上角没变化');
      return `${r.rows} 行 / ${r.icons} 个图标`;
    },
    async cleanup({ page }) { await page('settings', `window.close(); return 1`).catch(() => { }); },
  },
  {
    id: 'settings-survives-close',
    title: '设置窗口被关掉（Alt+F4、⌘W、页面 window.close）只是藏起来，不会销毁',
    // 守：设置窗口关一下就销毁了，之后冲突提示、更新进度没地方显示（2026-12-05 体检 conflict-center 连带失败查出）
    async run({ main, page, sleep }) {
      await page('dock', `window.macShell.openSettings('update'); return 1`);
      await sleep(800);
      await page('settings', `window.close(); return 1`).catch(() => { });
      await sleep(600);
      let st = await main(`const w = __mgDbg().windows.settings; return { alive: Boolean(w && !w.isDestroyed()), vis: Boolean(w && !w.isDestroyed() && w.isVisible()) };`);
      if (!st.alive) throw new Error('页面里 window.close 后设置窗口销毁了');
      if (st.vis) throw new Error('设置窗口关不掉');
      // 系统的关闭消息（Alt+F4、红色按钮、⌘W 都是这个）
      await page('dock', `window.macShell.openSettings('update'); return 1`);
      await sleep(800);
      await main(`const w = __mgDbg().windows.settings; const h = w.getNativeWindowHandle(); const hw = h.length >= 8 ? h.readBigUInt64LE(0) : BigInt(h.readUInt32LE(0)); await __mgDbg().win32.closeWindow(String(hw)); return 1;`);
      await sleep(700);
      st = await main(`const w = __mgDbg().windows.settings; return { alive: Boolean(w && !w.isDestroyed()), vis: Boolean(w && !w.isDestroyed() && w.isVisible()) };`);
      if (!st.alive) throw new Error('Alt+F4 / 关闭按钮关掉设置后窗口销毁了');
      if (st.vis) throw new Error('Alt+F4 / 关闭按钮关不掉设置窗口');
    },
  },
  {
    id: 'menu-esc-leak',
    title: '菜单关掉以后不再占着 Esc',
    // 守：兜底菜单 Esc 关不掉 / 关了 Esc 还被占着（1.1.3 修 + 自检）
    async run({ page, sleep }) {
      await page('menubar', `const el = document.querySelector('[data-menu="apple"]'); openDropdown('apple', el); return 1`);
      await sleep(500);
      const open = await page('menubar', `return { key: openMenuKey, vis: dropdown.classList.contains('visible') }`);
      await page('menubar', `closeDropdown(); return 1`);
      await sleep(800);
      const after = await page('menubar', `return { esc: menuEscOn, key: openMenuKey, vis: dropdown.classList.contains('visible') && !dropdown.classList.contains('fade-out') }`);
      if (open.key !== 'apple' || !open.vis) throw new Error('苹果菜单没打开：' + JSON.stringify(open));
      if (after.esc) throw new Error('关了菜单 Esc 还被占着');
      if (after.key || after.vis) throw new Error('菜单没关干净：' + JSON.stringify(after));
    },
    async cleanup({ page }) { await page('menubar', `if (openMenuKey) closeDropdown(); return 1`).catch(() => { }); },
  },
  {
    id: 'alt-tab',
    title: 'Alt+Tab 出 MacGlass 切换器（不出 Windows 自带的），松开就切换；快速按一下切回上一个应用',
    real: true,
    // 守：Alt+Tab 出 Windows 自带的（1.1.3 改）、切换器抢焦点 / 不切
    async run({ ps, main, until }) {
      const vis = `const w = require('electron').BrowserWindow.getAllWindows().find((x) => /switcher\\.html/.test(x.webContents.getURL())); return Boolean(w && w.isVisible())`;
      const job = ps(W32 + `
KD 0x12; Start-Sleep -Milliseconds 80; KD 0x09; Start-Sleep -Milliseconds 40; KU 0x09; Start-Sleep -Milliseconds 900; KU 0x12
Start-Sleep -Milliseconds 900
$f0 = [MG]::GetForegroundWindow()
KD 0x12; Start-Sleep -Milliseconds 80; KD 0x09; Start-Sleep -Milliseconds 40; KU 0x09
$winSw = $false
for ($i = 0; $i -lt 16; $i++) { Start-Sleep -Milliseconds 100; foreach ($c in 'XamlExplorerHostIslandWindow','MultitaskingViewFrame','TaskSwitcherWnd') { $h = [RG]::FindWindow($c, $null); if ($h -ne [IntPtr]::Zero -and [RG]::IsWindowVisible($h)) { $winSw = $true } } }
KU 0x12
Start-Sleep -Milliseconds 700
$f1 = [MG]::GetForegroundWindow()
KD 0x12; Start-Sleep -Milliseconds 60; KD 0x09; Start-Sleep -Milliseconds 30; KU 0x09; Start-Sleep -Milliseconds 40; KU 0x12
Start-Sleep -Milliseconds 800
$f2 = [MG]::GetForegroundWindow()
"FG $f0 $f1 $f2 WINSW $winSw"
`, 40);
      const shown = await until(() => main(vis), 20000, 100);
      const out = await job;
      const m = /FG (\d+) (\d+) (\d+) WINSW (\w+)/.exec(out);
      if (!m) throw new Error('脚本没跑完：' + out.slice(-200));
      const [, f0, f1, f2, winSw] = m;
      if (winSw === 'True') throw new Error('出来的是 Windows 自带的切换器');
      if (!shown) throw new Error('按住 Alt+Tab 没看到 MacGlass 切换器');
      if (f1 === f0) throw new Error('松开 Alt 没切到别的窗口');
      if (f2 !== f0) return { warn: '快速按一下没切回原来的窗口' };
      if (await main(vis)) throw new Error('松开以后切换器没收起');
    },
  },
  {
    id: 'fullscreen-edge',
    title: '全屏（无边框）时碰上下边缘，不弹程序坞和菜单栏',
    real: true,
    // 守：玩全屏游戏往下一滑就出 Dock、往上一顶就出菜单栏（1.1.3 改）
    async run({ ps, page, main, until }) {
      const samples = [];
      let done = false;
      await main(`try { require('fs').unlinkSync('C:\\\\ProgramData\\\\mg-remote\\\\fsform.txt'); } catch { } return 1`).catch(() => 0);
      const job = ps(W32 + `
$p0 = New-Object MG+POINT; [MG]::GetCursorPos([ref]$p0) | Out-Null
$sc = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$fm = New-Object System.Windows.Forms.Form
$fm.FormBorderStyle = 'None'; $fm.StartPosition = 'Manual'; $fm.Bounds = $sc; $fm.BackColor = [System.Drawing.Color]::FromArgb(20,20,24); $fm.Text = 'mg-regress-fullscreen'
$fm.Show(); [RG]::SetForegroundWindow($fm.Handle) | Out-Null
Set-Content C:\\ProgramData\\mg-remote\\fsform.txt ([string]$fm.Handle)
WaitUi 3000
$cx = [int]($sc.X + $sc.Width / 2)
MoveAbs $cx ($sc.Y + [int]($sc.Height / 2)); WaitUi 300
MoveAbs $cx ($sc.Y + $sc.Height - 1); WaitUi 1600
MoveAbs $cx ($sc.Y + [int]($sc.Height / 2)); WaitUi 300
MoveAbs $cx $sc.Y; WaitUi 1600
MoveAbs $cx ($sc.Y + [int]($sc.Height / 2)); WaitUi 300
"FSDONE"
$fm.Close(); $fm.Dispose()
[MG]::SetCursorPos($p0.X, $p0.Y) | Out-Null
`, 50).finally(() => { done = true; });
      // 测试窗口让 MacGlass 的 bridge 提到前台（计划任务里的 PowerShell 没资格抢前台；也不能点屏幕中间——上面可能盖着别的软件）
      (async () => {
        const isFg = () => main(`const si = await __mgDbg().win32.getSystemInfo(); return Boolean(si && si.foregroundTitle === 'mg-regress-fullscreen')`).catch(() => false);
        for (let i = 0; i < 24 && !done; i++) {
          await new Promise((r) => setTimeout(r, 300));
          if (await isFg()) break;
          const h = await main(`try { return require('fs').readFileSync('C:\\\\ProgramData\\\\mg-remote\\\\fsform.txt', 'utf8').trim(); } catch { return ''; }`).catch(() => '');
          if (h) await main(`await __mgDbg().win32.focusWindow(${JSON.stringify(h)}); return 1`).catch(() => 0);
        }
      })();
      const t0 = Date.now();
      while (!done && Date.now() - t0 < 45000) {
        try {
          const d = await page('dock', `return { t: Math.round(performance.now()), fs: Boolean(systemInfo && systemInfo.isFullscreen), p: systemInfo && systemInfo.foregroundProcess, hidden: dockShell.classList.contains('auto-hidden'), lk: fsEdgeLocked(), hov: isHoveringDock, edge: isEdgeRevealed }`);
          samples.push(d);
        } catch { }
        await new Promise((r) => setTimeout(r, 150));
      }
      const out = await job;
      if (!/FSDONE/.test(out)) throw new Error('脚本没跑完：' + out.slice(-200));
      const inFs = samples.filter((s) => s.fs);
      if (inFs.length < 5) return { warn: '这个测试窗口没被认成全屏，没测到（前台：' + [...new Set(samples.map((x) => x.p))].join('、') + '）' };
      const shownDock = inFs.filter((s) => !s.hidden).length;
      const slides = await main(DIAG_SINCE_START + `return lines.filter((l) => / top-slide false/.test(l) && Date.parse(l.slice(0, 24)) > Date.now() - 30000).length`);
      if (shownDock) {
        const i = samples.findIndex((x) => x.fs && !x.hidden);
        throw new Error(`全屏时程序坞露出来 ${shownDock} 次（第 ${i}/${samples.length} 次采样：` + JSON.stringify(samples.slice(Math.max(0, i - 2), i + 3)) + '）');
      }
      if (slides) throw new Error(`全屏时菜单栏滑下来 ${slides} 次`);
      return `全屏采样 ${inFs.length} 次都收着`;
    },
  },
  {
    id: 'steam-one-menu',
    title: 'Steam 托盘右键只出一个菜单（不同时出 MacGlass 的兜底菜单，也不先闪一下 Steam 的）',
    real: true,
    // 守：Steam 菜单由子进程 steamwebhelper 画，没认出来 → 两个菜单（1.1.3 修）
    async run({ ps, page, main, sleep, skip }) {
      const pos = await page('menubar', `const icons = await window.macShell.getTrayIcons(); const ic = (icons || []).find((x) => /^steam$/i.test(x.processName || '')); if (!ic) return null; const el = document.querySelector('.mb-tray-icon[data-id="' + ic.id + '"]'); if (!el) return { drawer: true }; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }`);
      if (!pos) skip('Steam 没在运行');
      if (pos.drawer) skip('Steam 图标收在小箭头里');
      const b = await main(`const w = require('electron').BrowserWindow.getAllWindows().find((x) => /menubar\\.html/.test(x.webContents.getURL())); const d = require('electron').screen.getDisplayMatching(w.getBounds()); return { x: w.getBounds().x, y: w.getBounds().y, s: d.scaleFactor }`);
      const sx = Math.round((b.x + pos.x) * b.s), sy = Math.round((b.y + pos.y) * b.s);
      await ps(`$p0 = New-Object MG+POINT; [MG]::GetCursorPos([ref]$p0) | Out-Null; Set-Content C:\\ProgramData\\mg-remote\\p0.txt "$($p0.X) $($p0.Y)"; Click ${sx} ${sy} 'right'; Start-Sleep -Milliseconds 2500`, 30);
      const st = await page('menubar', `return { fallback: dropdown.classList.contains('visible') && !dropdown.classList.contains('fade-out'), mode: traySess && traySess.mode }`);
      await ps(`Key @(0x1B); Start-Sleep -Milliseconds 300; $p = (Get-Content C:\\ProgramData\\mg-remote\\p0.txt) -split ' '; [MG]::SetCursorPos([int]$p[0], [int]$p[1]) | Out-Null`, 20);
      await sleep(800);
      await page('menubar', `if (openMenuKey) closeDropdown(); return 1`).catch(() => { });
      // 会话结束才写日志：popupClass 有值 = 认到了 Steam 自己的菜单；method 带 unified = 把它藏起来换成我们的（只出一个）
      const last = await main(DIAG_SINCE_START + `const l = lines.filter((x) => / tray-session /.test(x) && /"process":"steam/.test(x) && Date.parse(x.slice(0, 24)) > Date.now() - 20000).pop() || ''; return l.slice(25, 600)`);
      const cls = (/"popupClass":"([^"]*)"/.exec(last) || [])[1] || '';
      const method = (/"method":"([^"]*)"/.exec(last) || [])[1] || '';
      if (!last) return { warn: '没等到这次菜单的记录' };
      if (st.fallback && cls && !/unified/.test(method)) throw new Error('两个菜单同时出来了：' + method);
      if (st.fallback && !cls) throw new Error('没认出 Steam 自己的菜单，又弹了兜底菜单（可能两个都出来）');
      // skipped = Steam 的菜单刚出来时没被认成菜单、原样显示了一下，后来才换成我们的：用户看到「先闪一下 Steam 的完整菜单」（1.1.5 修）
      if (/skipped/.test(method)) throw new Error('Steam 自己的菜单先闪了一下才换掉：' + method);
      return /unified/.test(method) ? '只出 MacGlass 的菜单（Steam 的藏起来了）' : 'Steam 自己的菜单';
    },
  },
  {
    id: 'overlays',
    title: '聚焦 / 启动台 / 调度中心 / 控制中心 / 强制退出：打开、关上都正常，不报错，前台还回去',
    // 守：弹出层关掉后前台没还给原来的应用、打开后关不掉、打开报错
    async run({ main, page, until, sleep }) {
      const list = [
        ['spotlight', 'toggleSpotlight()', 'spotlight'],
        ['launchpad', 'toggleLaunchpad()', 'launchpad'],
        ['mission-control', 'toggleMissionControl()', 'missionControl'],
        ['control-center', 'toggleControlCenter(2400)', 'controlCenter'],
        ['force-quit', 'toggleForceQuit()', 'forceQuit'],
      ];
      const errs0 = await main(`return (global.__errs || []).length`);
      const fgNow = () => main(`return String((__mgStage().fg || {}).hwnd || '')`);
      const fg0 = await fgNow();
      const bad = [], lostFg = [];
      for (const [name, call, key] of list) {
        const before = await fgNow();
        const vis = `const w = __mgDbg().windows.${key}; return Boolean(w && !w.isDestroyed() && w.isVisible())`;
        await page('dock', `window.macShell.${call}; return 1`);
        if (!await until(() => main(vis), 3000)) { bad.push(name + ' 没打开'); continue; }
        await sleep(700);
        await page('dock', `window.macShell.${call}; return 1`);
        if (!await until(async () => !(await main(vis)), 3000)) {
          bad.push(name + ' 关不掉');
          await main(`const w = __mgDbg().windows.${key}; if (w) w.hide(); return 1`);
        }
        // 关掉以后前台要回到打开前的窗口（系统信息半秒刷新一次，等一会儿）
        if (before && !await until(async () => (await fgNow()) === before, 2500)) lostFg.push(name);
        await sleep(300);
      }
      const errs = await main(`return (global.__errs || []).slice(${errs0})`);
      if (errs && errs.length) bad.push('报错：' + errs.slice(0, 2).map((e) => e.join(' ')).join(' | '));
      if (bad.length) throw new Error(bad.join('；'));
      if (lostFg.length) throw new Error('关掉以后前台没还给原来的窗口：' + lostFg.join('、'));
      return fg0 ? '' : '（开始时前台是空的）';
    },
  },
  {
    id: 'desktop-menu-then-overlay',
    title: '关掉桌面右键菜单后马上开聚焦：聚焦留得住（关菜单时还前台不会把它挤掉）',
    // 守：关桌面菜单时把前台还给桌面，晚到一步抢走刚开的聚焦的焦点，聚焦一闪就关（2026-12-05）
    async run({ main, page, sleep }) {
      const vis = () => main(`const w = __mgDbg().windows.spotlight; return Boolean(w && w.isVisible());`);
      await main(`const w = __mgDbg().windows.spotlight; if (w.isVisible()) w.hide(); return 1;`);
      const bad = [];
      for (let k = 0; k < 3; k++) {
        await main(`const d = require('electron').screen.getPrimaryDisplay(); const sf = d.scaleFactor; __mgDbg().openDesktopMenu(Math.round(d.bounds.width * sf * 0.5), Math.round(d.bounds.height * sf * 0.4)); return 1;`);
        await sleep(600);
        await main(`__mgDbg().windows.desktopMenu.webContents.send('desktop-menu-close'); return 1;`);
        await sleep(40 + k * 60);
        await page('dock', `window.macShell.toggleSpotlight(); return 1`);
        await sleep(1400);
        if (!(await vis())) bad.push(`第 ${k + 1} 次`);
        await main(`const w = __mgDbg().windows.spotlight; if (w.isVisible()) w.hide(); return 1;`);
        await sleep(500);
      }
      if (bad.length) throw new Error('关桌面菜单后马上开的聚焦被挤掉了：' + bad.join('、'));
    },
  },
  {
    id: 'no-clipped-shadow',
    title: '所有透明窗口里的面板，阴影都整个落在窗口里（不会被窗口边缘切成方框）',
    // 守：开始菜单四周只留 24 的透明边、阴影 56，被切成一个方形投影（2026-12-05 阿宁：这种东西以后再也不要出现了）
    async run({ main, sleep }) {
      // 开始菜单打开着扫（收起时面板是透明的）
      await main(`__mgDbg().toggleStartMenu('key'); return 1;`);
      await sleep(700);
      const r = await main(`
        const { BrowserWindow, screen } = require('electron');
        const code = ${JSON.stringify(SHADOW_CHECK)};
        const bad = [];
        for (const w of BrowserWindow.getAllWindows()) {
          if (w.isDestroyed()) continue;
          const b = w.getBounds(); const d = screen.getDisplayMatching(b).bounds;
          // 贴着屏幕边的那一边：阴影出去了也在屏幕外，看不见
          const edge = { l: b.x <= d.x, t: b.y <= d.y, r: b.x + b.width >= d.x + d.width, b: b.y + b.height >= d.y + d.height };
          let res = [];
          try { res = await w.webContents.executeJavaScript('(' + code + ')(' + JSON.stringify(edge) + ')'); } catch { }
          for (const x of res) bad.push(w.webContents.getURL().split('/').pop().split('?')[0] + ' ' + x);
        }
        return bad;`).finally(() => main(`__mgDbg().closeStartMenu(); return 1;`));
      if (r.length) throw new Error('阴影被窗口边缘切掉：' + r.slice(0, 5).join('；'));
    },
  },
  {
    id: 'cc-open-no-flash',
    title: '控制中心弹出不闪：窗口先透明，新背景解码好、回到动画第一帧再露出来；不会停在透明',
    // 守：左键点控制中心闪一下——Windows 先显示上次关掉时那一帧（旧背景、面板完整），动画再从透明重播（2026-12-05 阿宁）
    async run({ main, page, sleep }) {
      for (let i = 0; i < 2; i++) {
        await main(`const w = __mgDbg().windows.controlCenter; if (w.isVisible()) w.hide();
          const o = w.show; global.__mgCcShowOp = null; w.show = function () { global.__mgCcShowOp = w.getOpacity(); w.show = o; return o.apply(this, arguments); }; return 1;`);
        await sleep(500);
        await page('dock', `window.macShell.toggleControlCenter(2400); return 1`);
        await sleep(700);
        const r = await main(`const w = __mgDbg().windows.controlCenter;
          const st = await w.webContents.executeJavaScript('(() => { const e = document.getElementById("cc-root"); return { cls: e.className, op: getComputedStyle(e).opacity }; })()');
          return { showOp: global.__mgCcShowOp, op: w.getOpacity(), vis: w.isVisible(), st };`);
        await main(`const w = __mgDbg().windows.controlCenter; if (w.isVisible()) w.hide(); return 1;`);
        if (!r.vis) throw new Error('控制中心没打开');
        if (r.showOp !== 0) throw new Error('显示的那一下窗口不是透明的（会先露出上次关掉时那一帧）：' + r.showOp);
        if (r.op !== 1 || /pre-open/.test(r.st.cls) || Number(r.st.op) < 0.99) throw new Error('打开以后面板还是透明的：' + JSON.stringify(r));
        await sleep(400);
      }
    },
  },
  {
    id: 'volume-glyph-level',
    title: '右上角音量图标按音量分档：静音没有声波，1–33% 一道，34–66% 两道，67% 以上满格',
    // 守：19% 音量时图标只有喇叭、看着像静音（2026-12-05 阿宁）
    async run({ page, sleep, skip }) {
      const r = await page('menubar', `await refreshVolume(); await new Promise((r) => setTimeout(r, 300));
        const el = document.querySelector('.mb-tray-icon[data-sys-kind="volume"]');
        const v = await window.macShell.getVolume();
        const vol = v && typeof v === 'object' ? v.volume : v; const muted = Boolean(v && v.muted);
        if (!el) return { none: true };
        const paths = [...el.querySelectorAll('path')];
        return { vol, muted, waves: paths.length - 1, lit: paths.slice(1).filter((p) => !p.getAttribute('opacity')).length };`);
      if (r.none) return skip('菜单栏上没显示音量图标');
      const want = r.muted || r.vol <= 0 ? 0 : r.vol < 34 ? 1 : r.vol < 67 ? 2 : 3;
      if (r.lit !== want) throw new Error(`音量 ${r.vol}%${r.muted ? '（静音）' : ''}，图标亮了 ${r.lit} 道声波，应该是 ${want} 道`);
      if (want > 0 && r.waves !== 3) throw new Error('没到的声波没有淡淡显示出来（看不出是几成）');
      return `${r.vol}% → ${r.lit} 道`;
    },
  },
  {
    id: 'overlay-early-steal',
    title: '弹出层（聚焦 / 开始菜单）刚打开就被别的窗口抢了前台：拿回焦点、不收起',
    // 守：全屏游戏 / 窗口刚关、系统把前台还给别人，正好在聚焦打开的那一下，聚焦一闪就关（2026-12-05）
    async run({ main, page, sleep }) {
      const bad = [];
      for (const [key, open] of [['spotlight', `window.macShell.toggleSpotlight()`], ['startMenu', `window.macShell.toggleStartMenu()`]]) {
        await main(`const w = __mgDbg().windows.${key}; if (w.isVisible()) w.hide(); return 1;`);
        await sleep(400);
        await page('dock', `${open}; return 1`);
        await sleep(40);
        await main(`await __mgDbg().win32.focusWindow('shell'); return 1;`);
        await sleep(1200);
        const v = await main(`const w = __mgDbg().windows.${key}; return Boolean(w.isVisible() && !w.__closing);`);
        if (!v) bad.push(key);
        await main(`const w = __mgDbg().windows.${key}; if (${key === 'startMenu'}) __mgDbg().closeStartMenu(); else if (w.isVisible()) w.hide(); return 1;`);
        await sleep(400);
      }
      if (bad.length) throw new Error('刚打开就被抢前台，收起了：' + bad.join('、'));
    },
  },
  {
    id: 'overlay-chain',
    title: '关掉一个面板马上开另一个（聚焦→启动台、调度中心→控制中心），新开的不会自己收起',
    // 守：关面板后延迟「还前台」把刚开的新面板的焦点抢走，新面板一闪就关（1.1.5 修）
    async run({ main, page, until, sleep }) {
      const pairs = [['toggleSpotlight()', 'spotlight', 'toggleLaunchpad()', 'launchpad'], ['toggleMissionControl()', 'missionControl', 'toggleControlCenter(2400)', 'controlCenter']];
      const bad = [];
      for (const [openA, a, openB, b] of pairs) {
        const vis = (k) => main(`const w = __mgDbg().windows.${k}; return Boolean(w && !w.isDestroyed() && w.isVisible())`);
        await page('dock', `window.macShell.${openA}; return 1`);
        await until(() => vis(a), 3000);
        await sleep(700);
        await page('dock', `window.macShell.${openA}; return 1`);
        await until(async () => !(await vis(a)), 3000);
        await page('dock', `window.macShell.${openB}; return 1`); // 紧接着开另一个
        await sleep(1200);
        if (!await vis(b)) bad.push(b);
        await page('dock', `window.macShell.${openB}; return 1`);
        await until(async () => !(await vis(b)), 3000);
        await main(`for (const k of ['${a}', '${b}']) { const w = __mgDbg().windows[k]; if (w && w.isVisible()) w.hide(); } return 1`);
        await sleep(500);
      }
      if (bad.length) throw new Error('新开的自己收起了：' + bad.join('、'));
    },
  },
  {
    id: 'tray-drawer',
    title: '「›」里只放菜单栏上没有的图标；抽屉里右键的菜单在旁边弹出；右键菜单能收起 / 显示图标；没有「临时显示任务栏」',
    // 守：抽屉和菜单栏重复列图标、抽屉里右键菜单盖在抽屉左上角、右键不能收起图标（2026-12-05 阿宁提）
    async run({ page }) {
      const r = await page('menubar', `
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        setTrayOpen(true); await wait(150);
        const onBar = new Set([...document.querySelectorAll('#mb-tray-strip .mb-tray-icon[data-id]')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.dataset.id));
        const dup = [...document.querySelectorAll('#tray-drawer-list .tray-row[data-id]')].filter((r) => onBar.has(r.dataset.id)).map((r) => r.textContent.trim());
        const peek = Boolean(document.getElementById('btn-peek-taskbar'));
        // 抽屉里右键菜单的位置：拿一个图标临时做一行，按抽屉里右键的路子打开它的兜底菜单
        const ic = trayShownIcons().find((x) => !systemKind(x));
        let overlap = null, hasToggle = null;
        if (ic) {
          const items = buildMenuItems('trayfb:' + ic.id);
          hasToggle = items.some((it) => /收进|在菜单栏中显示/.test(it.label || ''));
          const row = document.createElement('div'); row.className = 'tray-row'; row.textContent = 'x';
          document.getElementById('tray-drawer-list').appendChild(row);
          openDropdown('trayfb:' + ic.id, row); await wait(120);
          const a = document.getElementById('mb-dropdown').getBoundingClientRect(), d = trayDrawer.getBoundingClientRect();
          overlap = !(a.right <= d.left + 1 || a.left >= d.right - 1);
          closeDropdown(); row.remove();
        }
        setTrayOpen(false);
        return { dup, peek, overlap, hasToggle };`);
      if (r.peek) throw new Error('「临时显示 Windows 任务栏」还在');
      if (r.dup.length) throw new Error('抽屉里列了菜单栏上已有的：' + r.dup.join('、'));
      if (r.overlap) throw new Error('抽屉里右键出来的菜单盖在抽屉上');
      if (r.hasToggle === false) throw new Error('右键菜单里没有「收进 › / 在菜单栏中显示」');
    },
  },
  {
    id: 'bar-click-no-wake',
    title: '点菜单栏空白处，不会把已经藏起来 / 最小化的应用叫出来',
    // 守：点菜单栏空白处「还焦点」给一个已经缩回托盘的窗口，结果走了「唤醒应用」，虎牙助手这类软件被叫出来（2026-12-05）
    async run({ main, page, sleep }) {
      const r = await main(`
        const w32 = __mgDbg().win32; const ext = global.__mgFg().ext;
        if (!ext || !ext.f) return { skip: true };
        const calls = []; const orig = w32.focusWindow; const oldH = ext.f.foregroundHwnd;
        w32.focusWindow = async (h) => { calls.push(String(h)); return { ok: true }; };
        ext.f.foregroundHwnd = '987654321';
        try {
          const { BrowserWindow } = require('electron');
          const mb = BrowserWindow.getAllWindows().find((x) => /menubar\.html$/.test(x.webContents.getURL()));
          await mb.webContents.executeJavaScript('window.macShell.restoreFgFocus(); 1');
          await new Promise((res) => setTimeout(res, 300));
        } finally { w32.focusWindow = orig; ext.f.foregroundHwnd = oldH; }
        return { calls };`);
      if (r.skip) return { warn: '还没记下前台窗口，没测' };
      if (r.calls.length) throw new Error('给不在桌面上的窗口还了焦点（会把应用叫出来）');
    },
  },
  {
    id: 'first-show-no-gray',
    title: '透明窗口第一次显示不闪灰（开机整屏闪一下灰的那个）',
    // 守：铺满屏幕的透明窗口（小组件层）第一次显示时，页面还没画好，Windows 先填 0.1 秒深灰（2026-12-05 开机录屏）
    async run({ main }) {
      const r = await main(`
        const { BrowserWindow } = require('electron');
        const w = new BrowserWindow({ x: -30000, y: -30000, width: 200, height: 120, show: false, frame: false, transparent: true, skipTaskbar: true, focusable: false, backgroundColor: '#00000000' });
        try {
          await w.loadURL('data:text/html,<body style="background:transparent">x</body>');
          w.showInactive();
          const at0 = w.getOpacity();
          await new Promise((res) => setTimeout(res, 700));
          return { at0, after: w.getOpacity(), guarded: Boolean(w.__firstShown) };
        } finally { w.destroy(); }`);
      if (!r.guarded || r.at0 !== 0) throw new Error('第一次显示没有先透明（没画好就露出来会闪灰）');
      if (r.after !== 1) throw new Error('第一次显示以后透明度没恢复：' + r.after);
    },
  },
  {
    id: 'taskbar-slide',
    title: '启动 / 退出时 Windows 任务栏滑下去 / 滑上来（截得到任务栏位置，退出时守护进程能叫停）',
    // 守：任务栏一下子没了 / 冒出来；守护进程叫不停，退出后任务栏要好几秒才出来（2026-12-05）
    async run({ main }) {
      const r = await main(`
        const w32 = __mgDbg().win32;
        const bg = await w32.taskbarSnap('bg');
        const fs = require('fs'); bg.forEach((x) => fs.promises.unlink(x.path).catch(() => {}));
        return { n: bg.length, main: bg.some((x) => x.main), hasGuard: typeof w32.startTopmostGuard === 'function', slide: typeof __mgDbg().slideTaskbar === 'function' };`);
      if (!r.slide || !r.hasGuard) throw new Error('任务栏滑动的代码不在');
      if (!r.n || !r.main) throw new Error('截不到主屏任务栏的位置（任务栏进出会变回一下子）');
    },
  },
  {
    id: 'conflict-center',
    title: '冲突提示留得住：设置 →「冲突与兼容」列出来，写清原因和解决办法，能一键退出冲突软件',
    // 守：冲突只在灵动岛闪一下，过后找不到、不知道怎么解决（2026-12-05，阿宁在另一台电脑上遇到）
    async run({ main, page, sleep }) {
      const r = await main(`
        const cp = require('child_process'); const p = cp.spawn('ping', ['-t', '127.0.0.1'], { windowsHide: true, stdio: 'ignore' });
        global.__mgTstPid = p.pid;
        __mgDbg().notifyConflict('app:体检假冲突', '体检假冲突', '体检造的', { kind: 'app', why: '体检', fix: '点退出', procs: [{ name: 'PING.EXE', pid: p.pid }], actions: ['quit'] });
        return { pid: p.pid };`);
      try {
        await sleep(400);
        const ui = await page('settings', `await loadConflicts(); const c = [...document.querySelectorAll('.conflict-card')].find((x) => x.textContent.includes('体检假冲突')); const b = c && [...c.querySelectorAll('button')].find((x) => x.textContent === '退出这个软件'); if (b) b.click(); return { card: Boolean(c), btn: Boolean(b), badge: document.getElementById('nav-conflict-badge').classList.contains('show') }`);
        if (!ui.card) throw new Error('设置里没列出冲突');
        if (!ui.badge) throw new Error('「冲突与兼容」旁边没有红点');
        if (!ui.btn) throw new Error('没有「退出这个软件」按钮');
        await sleep(4500);
        const alive = await main(`try { process.kill(${r.pid}, 0); return true; } catch { return false; }`);
        if (alive) throw new Error('点了「退出这个软件」，进程还在');
      } finally {
        await main(`try { process.kill(global.__mgTstPid); } catch { } __mgDbg().clearConflict('app:体检假冲突'); return 1;`);
      }
    },
  },
  {
    id: 'dock-multi-open',
    title: '程序坞右键「再开一个」：只关「单实例标记」互斥体再启动一份，别的锁不碰；菜单里有这一项',
    // 守：微信这类只许开一个的软件，程序坞右键开不了第二个（2026-12-05）
    async run({ main, page }) {
      const m = await page('dock', `const a = appMenuActions({ name: '体检', wins: [{ hwnd: 1, title: 't' }], multiOpen: { exe: 'C:\\\\x\\\\a.exe', pids: [1] } }); return a.some((x) => x.label === '再开一个')`);
      if (!m) throw new Error('右键菜单里没有「再开一个」');
      const r = await main(`
        const cp = require('child_process');
        const enc = (t) => Buffer.from(t, 'utf16le').toString('base64');
        const holder = cp.spawn('powershell', ['-NoProfile', '-EncodedCommand', enc('$a = New-Object System.Threading.Mutex($false, "MGRegress_App_Instance_Mutex"); $b = New-Object System.Threading.Mutex($false, "MGRegress_Config_Lock"); Start-Sleep 25')], { windowsHide: true, stdio: 'ignore' });
        const probe = () => cp.execFileSync('powershell', ['-NoProfile', '-EncodedCommand', enc('foreach ($n in "MGRegress_App_Instance_Mutex","MGRegress_Config_Lock") { $m = $null; try { $m = [System.Threading.Mutex]::OpenExisting($n) } catch {} ; [int]($m -ne $null); if ($m) { $m.Close() } }')], { windowsHide: true }).toString().trim().split(/\\s+/).join('');
        try {
          await new Promise((res) => setTimeout(res, 2500));
          const before = probe();
          const out = await __mgDbg().win32.multiOpen('C:\\\\Windows\\\\System32\\\\whoami.exe', [holder.pid]);
          const after = probe();
          return { before, after, out };
        } finally { try { process.kill(holder.pid); } catch { } }`);
      if (r.before !== '11') throw new Error('测试用的互斥体没建起来：' + r.before);
      if (r.after !== '01') throw new Error('关错了：单实例标记应该关、配置锁应该留，实际 ' + r.after + ' ' + JSON.stringify(r.out));
    },
  },
  {
    id: 'dock-pin-slide',
    title: '程序坞图标换位置（在程序坞中保留、取消固定、旁边插进来）是平滑滑过去，不是跳',
    // 守：「在程序坞保留」时右边的图标收起、左边凭空冒出一个，看着一卡（2026-12-05）
    async run({ page }) {
      const r = await page('dock', `
        const items = [...document.querySelectorAll('#zone-pinned .dock-item')];
        if (items.length < 3) return { skip: true };
        const a = items[items.length - 2], b = items[items.length - 1];
        const before = captureDockFlip();
        a.parentNode.insertBefore(b, a);
        playDockFlip(before);
        const ok = [a, b].map((e) => e.getAnimations().some((an) => an.effect && an.effect.composite === 'add'));
        [a, b].forEach((e) => e.getAnimations().forEach((an) => an.cancel()));
        a.parentNode.insertBefore(a, b);
        return { ok };`);
      if (r.skip) return;
      if (!r.ok.every(Boolean)) throw new Error('换了位置的图标没有滑动动画：' + JSON.stringify(r.ok));
    },
  },
  {
    id: 'hide-app-no-thumb',
    title: '菜单栏「隐藏」：窗口直接收起，不飞进程序坞右边的缩略图；「全部显示」放回来',
    // 守：左上角「隐藏访达」时窗口飞到右下角缩略图那里卡一下（2026-12-05）
    async run({ main, page, sleep }) {
      await main(`
        const cp = require('child_process');
        const p = cp.spawn('charmap.exe', [], { detached: true, stdio: 'ignore' });
        global.__mgHidePid = p.pid;
        return { pid: p.pid };`);
      try {
        let hwnd = '';
        for (let i = 0; i < 25 && !hwnd; i++) {
          await sleep(300);
          hwnd = await main(`const ws = await __mgDbg().win32.listWindows(); const w = (ws || []).find((x) => /charmap/i.test(x.processName || '') && !x.isMinimized); return w ? String(w.hwnd) : '';`);
        }
        if (!hwnd) throw new Error('测试窗口（字符映射表）没出来');
        await main(`await __mgDbg().hideAppWindows([${JSON.stringify(hwnd)}]); return 1;`);
        await sleep(1200);
        const a = await main(`const ws = await __mgDbg().win32.listWindows(); const w = ws.find((x) => String(x.hwnd) === ${JSON.stringify(hwnd)}); return { min: w && w.isMinimized, bg: __mgDbg().closedToBg.has(${JSON.stringify(hwnd)}), hidden: __mgDbg().hiddenByUser.has(${JSON.stringify(hwnd)}) };`);
        if (!a.min) throw new Error('隐藏以后窗口还在');
        if (!a.bg || !a.hidden) throw new Error('隐藏的窗口会进程序坞右边的缩略图：' + JSON.stringify(a));
        const can = await page('menubar', `return window.macShell.hiddenCount()`);
        if (!can) throw new Error('有隐藏的窗口，「全部显示」却点不了');
        await page('menubar', `await window.macShell.showHiddenApps(); return 1`);
        await sleep(800);
        const b = await main(`const ws = await __mgDbg().win32.listWindows(); const w = ws.find((x) => String(x.hwnd) === ${JSON.stringify(hwnd)}); return { min: w && w.isMinimized };`);
        if (b.min) throw new Error('「全部显示」没把窗口放回来');
      } finally {
        await main(`try { process.kill(global.__mgHidePid); } catch { } try { require('child_process').execSync('taskkill /F /IM charmap.exe /FI "PID eq ' + global.__mgHidePid + '"', { stdio: 'ignore' }); } catch { } return 1;`);
      }
    },
  },
  {
    id: 'show-desktop-together',
    title: '显示桌面：所有窗口一起收进程序坞（不进右边缩略图区），再按一次一起回来',
    // 守：显示桌面时窗口一个个没了、没有动画（2026-12-05）
    async run({ main, sleep, skip }) {
      const r = await main(`
        const cp = require('child_process');
        global.__mgSdPids = [cp.spawn('charmap.exe', [], { detached: true, stdio: 'ignore' }).pid];
        await new Promise((res) => setTimeout(res, 2500));
        const ws = await __mgDbg().win32.listWindows();
        const vis = (ws || []).filter((w) => !w.isMinimized).map((w) => String(w.hwnd));
        return { vis };`);
      try {
        if (r.vis.length < 1) return skip('没有开着的窗口');
        const t0 = Date.now();
        await main(`await __mgDbg().toggleShowDesktop(); return 1;`);
        const took = Date.now() - t0;
        await sleep(600);
        const a = await main(`const ws = await __mgDbg().win32.listWindows(); const vis = ${JSON.stringify(r.vis)}; return { still: vis.filter((h) => { const w = ws.find((x) => String(x.hwnd) === h); return w && !w.isMinimized; }), thumbs: ws.filter((w) => w.dockMin && vis.includes(String(w.hwnd))).length, shown: Boolean(__mgDbg().deskShown()) };`);
        if (a.still.length) throw new Error('显示桌面后还有窗口没收起：' + a.still.length);
        if (a.thumbs) throw new Error('显示桌面的窗口进了程序坞右边的缩略图区：' + a.thumbs);
        if (took > 2500) throw new Error('显示桌面太慢：' + took + 'ms');
        await main(`await __mgDbg().toggleShowDesktop(); return 1;`);
        await sleep(800);
        const b = await main(`const ws = await __mgDbg().win32.listWindows(); const vis = ${JSON.stringify(r.vis)}; return vis.filter((h) => { const w = ws.find((x) => String(x.hwnd) === h); return w && w.isMinimized; }).length;`);
        if (b) throw new Error('再按一次显示桌面，有 ' + b + ' 个窗口没回来');
      } finally {
        await main(`for (const p of global.__mgSdPids || []) { try { require('child_process').execSync('taskkill /F /FI "PID eq ' + p + '"', { stdio: 'ignore' }); } catch { } } return 1;`);
      }
    },
  },
  {
    id: 'game-fullscreen-detect',
    title: '无边框全屏游戏（窗口比屏幕大一圈、带看不见的边框）也认成全屏：碰上下边缘、四个角都不弹东西，游戏不会被收回桌面',
    // 守：全屏 / 无边框游戏里鼠标甩到最上 / 最下，被强制退回桌面（2026-12-05）
    async run({ main, sleep }) {
      const r = await main(`
        const cp = require('child_process');
        const enc = (t) => Buffer.from(t, 'utf16le').toString('base64');
        const ps = 'Add-Type -AssemblyName System.Windows.Forms; $s = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $f = New-Object System.Windows.Forms.Form; $f.FormBorderStyle = "Sizable"; $f.ControlBox = $false; $f.Text = ""; $f.StartPosition = "Manual"; $f.BackColor = "Black"; $f.Bounds = New-Object System.Drawing.Rectangle(($s.X - 8), ($s.Y - 8), ($s.Width + 16), ($s.Height + 16)); $f.Add_Shown({ $f.Activate() }); [System.Windows.Forms.Application]::Run($f)';
        const p = cp.spawn('powershell', ['-NoProfile', '-STA', '-EncodedCommand', enc(ps)], { stdio: 'ignore' });
        global.__mgGamePid = p.pid;
        return { pid: p.pid };`);
      try {
        let fs = false, info = null;
        for (let i = 0; i < 20 && !fs; i++) {
          await sleep(400);
          info = await main(`const si = await __mgDbg().win32.getSystemInfo(); return { fs: Boolean(si && si.isFullscreen), p: si && si.foregroundProcess };`);
          fs = info.fs && /powershell/i.test(info.p || '');
          // 前台被别的窗口占着（计划任务里起的窗口没资格抢前台）：让 MacGlass 的 bridge 把测试窗口提上来
          if (!fs && i >= 2) await main(`const ws = await __mgDbg().win32.listWindows(); const w = (ws || []).find((x) => x && x.pid === global.__mgGamePid); if (w) await __mgDbg().win32.focusWindow(String(w.hwnd)); return 1;`).catch(() => 0);
        }
        if (!fs) throw new Error('带看不见边框、比屏幕大一圈的无边框窗口没被认成全屏：' + JSON.stringify(info));
      } finally {
        await main(`try { require('child_process').execSync('taskkill /F /T /PID ' + global.__mgGamePid, { stdio: 'ignore' }); } catch { } return 1;`);
      }
    },
  },
  {
    id: 'cc-details-visible',
    title: '控制中心的二级页面（声音 / Wi-Fi / 蓝牙 / 显示器）点开能看到内容；声音里列出输出设备',
    // 守：.cc-detail 被样式改成 relative，详情排到面板外面，点开是空的（2026-12-05）
    async run({ main, page, sleep }) {
      await main(`const w = __mgDbg().windows.controlCenter; if (!w.isVisible()) { w.show(); w.focus(); } return 1;`);
      await sleep(600);
      try {
        for (const d of ['display', 'sound', 'bt']) {
          const r = await page('control-center', `document.getElementById('cc-detail').click(); await new Promise((r) => setTimeout(r, 450)); document.querySelector('[data-detail=${d}]').click(); await new Promise((r) => setTimeout(r, 1400));
            const root = document.getElementById('cc-root').getBoundingClientRect(); const det = document.getElementById('cc-detail').getBoundingClientRect(); const p = document.getElementById('detail-${d}');
            return { inside: det.top >= root.top - 1 && det.top < root.bottom - 40, op: getComputedStyle(document.getElementById('cc-detail')).opacity, h: p.offsetHeight, rows: document.querySelectorAll('#audio-out .dev-row').length };`);
          if (!r.inside) throw new Error(`「${d}」详情没盖在面板上（排到外面去了）`);
          if (r.op !== '1' || r.h < 80) throw new Error(`「${d}」详情看不见：${JSON.stringify(r)}`);
          if (d === 'sound' && r.rows < 1) throw new Error('声音详情里没有列出输出设备');
        }
      } finally {
        await main(`const w = __mgDbg().windows.controlCenter; if (w.isVisible()) w.hide(); return 1;`);
      }
    },
  },
  {
    id: 'start-menu-own',
    title: '开始菜单是 MacGlass 自己的：贴着程序坞、水平居中打开，再点一下关；单按 Win 键也开它，Windows 的开始菜单不出来',
    real: true,
    // 守：开始菜单从程序坞中间（半山腰）冒出来、用的是 Windows 的界面（2026-12-05）
    async run({ main, page, ps, sleep }) {
      const isOpen = () => main(`const w = __mgDbg().windows.startMenu; return Boolean(w && w.isVisible() && !w.__closing);`);
      await main(`__mgDbg().closeStartMenu(); return 1;`);
      await sleep(400);
      const r = await page('dock', `const el = [...document.getElementById('zone-pinned').children].find((c) => c.dataset.key === 'pin:start'); if (!el) return null; el.click(); return 1;`);
      if (!r) throw new Error('程序坞上没有「开始」');
      await sleep(700);
      if (!(await isOpen())) throw new Error('点程序坞「开始」没打开开始菜单');
      const g = await main(`const w = __mgDbg().windows.startMenu; const b = w.getBounds(); const a = __mgDbg().startAnchor(); const d = require('electron').screen.getDisplayMatching(b).bounds;
        const p = await w.webContents.executeJavaScript('(() => { const r = document.getElementById("panel").getBoundingClientRect(); return [r.left, r.right, r.bottom]; })()');
        return { bottom: b.y + p[2], cx: b.x + (p[0] + p[1]) / 2, dcx: d.x + d.width / 2, a };`);
      if (!g.a) throw new Error('程序坞没报「开始」图标的位置');
      if (g.bottom > g.a.top || g.a.top - g.bottom > 20) throw new Error(`开始菜单的底边没贴着程序坞上沿：底边 ${Math.round(g.bottom)}，程序坞上沿 ${Math.round(g.a.top)}`);
      // 守：面板对准最左边的「开始」图标，整个偏到左边看着是歪的（2026-12-05 阿宁）
      if (Math.abs(g.cx - g.dcx) > 2) throw new Error(`开始菜单没有水平居中：面板中线 ${Math.round(g.cx)}，屏幕中线 ${Math.round(g.dcx)}`);
      await page('dock', `[...document.getElementById('zone-pinned').children].find((c) => c.dataset.key === 'pin:start').click(); return 1;`);
      await sleep(600);
      if (await isOpen()) throw new Error('再点一下「开始」没关上');
      await ps(`Key 0x5B`);
      await sleep(900);
      const winOpen = await isOpen();
      const nativeShown = await ps(`Add-Type @'
using System; using System.Runtime.InteropServices;
public static class SMQ { [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowExW(IntPtr p, IntPtr a, string c, string t); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
  public static string Q(uint pid) { IntPtr h = IntPtr.Zero; while ((h = FindWindowExW(IntPtr.Zero, h, "Windows.UI.Core.CoreWindow", null)) != IntPtr.Zero) { uint p; GetWindowThreadProcessId(h, out p); if (p == pid) { int c; DwmGetWindowAttribute(h, 14, out c, 4); return c == 0 ? "shown" : "hidden"; } } return "none"; } }
'@
$p = Get-Process StartMenuExperienceHost -EA 0 | Select-Object -First 1
if ($p) { [SMQ]::Q([uint32]$p.Id) } else { 'none' }`);
      await main(`__mgDbg().closeStartMenu(); return 1;`);
      if (/shown/.test(String(nativeShown))) { await ps(`Key 0x1B`); throw new Error('单按 Win 键弹出了 Windows 自己的开始菜单'); }
      if (!winOpen) throw new Error('单按 Win 键没打开 MacGlass 的开始菜单');
    },
  },
  {
    id: 'desktop-menu-dismiss',
    title: '桌面右键菜单：点菜单外面一下就关（不靠失焦）；鼠标移出菜单不留蓝色高亮',
    // 守：右键菜单出来后点桌面要点好几下才关；鼠标不在菜单上还有蓝色选中条（2026-12-05）
    async run({ main, page, sleep }) {
      await main(`const d = require('electron').screen.getPrimaryDisplay(); const sf = d.scaleFactor; __mgDbg().openDesktopMenu(Math.round(d.bounds.width * sf * 0.45), Math.round(d.bounds.height * sf * 0.35)); return 1;`);
      try {
        await sleep(700);
        const open = await main(`return __mgDbg().desktopMenuOpen();`);
        if (!open) throw new Error('桌面右键菜单没打开');
        const hl = await page('context-menu', `const m = document.getElementById('menu'); const row = m.querySelector('.row:not(.disabled)'); row.dispatchEvent(new MouseEvent('mouseenter')); const on = row.classList.contains('active'); m.dispatchEvent(new MouseEvent('mouseleave')); return { on, after: m.querySelectorAll('.row.active').length };`);
        if (!hl.on) throw new Error('鼠标移到菜单项上没有高亮');
        if (hl.after) throw new Error('鼠标移出菜单，蓝色高亮还在');
        await main(`const d = require('electron').screen.getPrimaryDisplay(); const sf = d.scaleFactor; __mgDbg().onDesktopMouseEvent({ event: 'any-down', x: Math.round(d.bounds.width * sf * 0.9), y: Math.round(d.bounds.height * sf * 0.8), b: 0 }); return 1;`);
        await sleep(500);
        const still = await main(`return __mgDbg().desktopMenuOpen();`);
        if (still) throw new Error('点了菜单外面一下，菜单没关');
      } finally {
        await main(`if (__mgDbg().desktopMenuOpen()) { const w = __mgDbg().windows.desktopMenu; if (w && !w.isDestroyed()) w.webContents.send('desktop-menu-close'); } return 1;`);
      }
    },
  },
  {
    id: 'launchpad-dedupe',
    title: '启动台一个软件一个图标（功能入口、组件、宿主、同一软件的游戏本体都收起来），AI 软件单独一个文件夹',
    // 守：QQ 音乐两个（听歌识曲 / 联接目录）、英雄联盟三个、WPS 简历小程序、电脑管家「软件市场」；AI 文件夹（2026-12-05）
    async run({ main }) {
      const r = await main(`
        const c = require(require('path').join(process.resourcesPath, 'app', 'services', 'app-catalog.js'));
        const raw = [
          { name: 'QQ音乐', target: 'D:\\\\s\\\\QQMusic\\\\QQMusic.exe', args: '', source: 'startmenu', path: 'a.lnk' },
          { name: '听歌识曲', target: 'D:\\\\s\\\\QQMusic\\\\QQMusic.exe', args: '-songrecognition', source: 'startmenu', path: 'b.lnk' },
          { name: '腾讯电脑管家', target: 'D:\\\\s\\\\QQPCMgr\\\\1\\\\QQPCTray.exe', args: '/showui', source: 'startmenu', path: 'c.lnk', product: '腾讯电脑管家' },
          { name: '软件市场', target: 'D:\\\\s\\\\QQPCMgr\\\\1\\\\QQPCSoftMgr.exe', args: '', source: 'startmenu', path: 'd.lnk', product: '腾讯电脑管家' },
          { name: 'Word', target: 'C:\\\\P\\\\Office\\\\root\\\\Office16\\\\WINWORD.EXE', args: '', source: 'startmenu', path: 'e.lnk', product: 'Microsoft Office' },
          { name: 'Excel', target: 'C:\\\\P\\\\Office\\\\root\\\\Office16\\\\EXCEL.EXE', args: '', source: 'startmenu', path: 'f.lnk', product: 'Microsoft Office' },
          { name: '英雄联盟WeGame版', target: 'E:\\\\g\\\\游戏\\\\英雄联盟\\\\WeGameLauncher\\\\launcher.exe', args: '', source: 'startmenu', path: 'g.lnk' },
          { name: 'League of Legends', target: 'E:\\\\g\\\\游戏\\\\英雄联盟\\\\LeagueClient\\\\LeagueClientUx.exe', args: '', source: 'seen', path: 'h' },
          { name: 'WPS简历', target: 'D:\\\\u\\\\AppData\\\\Roaming\\\\Tencent\\\\xwechat\\\\XPlugin\\\\Plugins\\\\R\\\\1\\\\extracted\\\\runtime\\\\WeChatAppEx.exe', args: '', source: 'seen', path: 'i' },
          { name: 'Claude', target: 'C:\\\\Windows\\\\explorer.exe', args: 'shell:AppsFolder\\\\Claude', source: 'startmenu', path: 'j.lnk' },
          { name: 'Cursor', target: 'C:\\\\u\\\\Programs\\\\cursor\\\\Cursor.exe', args: '', source: 'startmenu', path: 'k.lnk' },
          { name: '网页应用', target: 'C:\\\\chrome\\\\chrome_proxy.exe', args: '--app-id=abc', source: 'startmenu', path: 'l.lnk' },
          { name: 'Google Chrome', target: 'C:\\\\chrome\\\\chrome_proxy.exe', args: '', source: 'startmenu', path: 'm.lnk' },
        ];
        const out = c.buildCatalog(raw);
        const vis = out.filter((e) => e.kind !== 'hidden').map((e) => e.name);
        const ai = out.filter((e) => e.group === 'ai').map((e) => e.name);
        return { vis, ai };`);
      const must = ['QQ音乐', '腾讯电脑管家', 'Word', 'Excel', '英雄联盟WeGame版', '网页应用', 'Google Chrome'];
      const mustNot = ['听歌识曲', '软件市场', 'League of Legends', 'WPS简历'];
      for (const n of must) if (!r.vis.includes(n)) throw new Error('不该收起的被收了：' + n);
      for (const n of mustNot) if (r.vis.includes(n)) throw new Error('该收起的还在：' + n);
      if (!r.ai.includes('Claude') || !r.ai.includes('Cursor')) throw new Error('AI 软件没进 AI 文件夹：' + r.ai.join('、'));
    },
  },
  {
    id: 'dock-context-menu',
    title: '程序坞图标右键出菜单，Esc 收起',
    real: true,
    // 守：右键菜单一打开就关、菜单开着程序坞乱动、收起后状态没复位（1.0.x 修了多轮）
    async run({ ps, page, main, until, sleep, skip }) {
      const pt = await page('dock', `const e = [...document.querySelectorAll('[data-key]')].find((x) => x.offsetWidth > 20 && !/trash|launchpad|finder|downloads/i.test(x.dataset.key)); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round((screenX + b.left + b.width / 2) * devicePixelRatio), y: Math.round((screenY + b.top + b.height / 2) * devicePixelRatio), key: e.dataset.key }`);
      if (!pt) skip('程序坞上没有应用图标');
      await ps(`$p0 = New-Object MG+POINT; [MG]::GetCursorPos([ref]$p0) | Out-Null; Set-Content C:\\ProgramData\\mg-remote\\p0.txt "$($p0.X) $($p0.Y)"; Glide ${pt.x} ${pt.y}; Start-Sleep -Milliseconds 300; Click ${pt.x} ${pt.y} 'right'; Start-Sleep -Milliseconds 1500`, 30);
      const open = await page('dock', `return { open: ctxOpen, vis: ctxMenu.classList.contains('visible'), items: ctxMenu.querySelectorAll('.ctx-item, [data-action], li').length }`);
      await ps(`Key @(0x1B); Start-Sleep -Milliseconds 400; $p = (Get-Content C:\\ProgramData\\mg-remote\\p0.txt) -split ' '; Glide ([int]$p[0]) ([int]$p[1])`, 20);
      const closed = await until(() => page('dock', `return !ctxOpen && !ctxMenu.classList.contains('visible')`), 2000);
      if (!closed) await page('dock', `hideContextMenu(); return 1`);
      if (!open.open || !open.vis) throw new Error('右键 ' + pt.key + ' 没出菜单（或马上又关了）');
      if (!closed) throw new Error('按 Esc 菜单没收起');
      return pt.key + '，' + open.items + ' 项';
    },
  },
  {
    id: 'warmup-no-focus-steal',
    title: '开机预热启动台 / 调度中心时不抢前台',
    // 守：刚开机一两分钟内，预热的启动台收起时把前台抢给 MacGlass，正在用的窗口打字没反应（1.1.5 修）
    async run({ main, skip }) {
      const r = await main(DIAG_SINCE_START + `const first = {}; for (const l of lines) { const m = / overlay-refocus (.*)$/.exec(l); if (!m) continue; let j; try { j = JSON.parse(m[1]); } catch { continue; } if (/launchpad|mission-control/.test(j.w) && !first[j.w]) first[j.w] = j.skip || ('back:' + j.back); } return first`);
      const ks = Object.keys(r || {});
      if (!ks.length) skip('这次启动后还没有预热记录（日志被别的内容挤掉了）');
      const bad = ks.filter((k) => r[k] !== 'never-focused' && r[k] !== 'other-app');
      if (bad.length) throw new Error('预热收起时还了前台：' + bad.map((k) => k + ' ' + r[k]).join('、'));
    },
  },
  {
    id: 'old-icon',
    title: '老程序（只有 32 像素小图标）在程序坞上变成 macOS 样式的大图标',
    real: true, // 要在对方电脑上编一个测试程序
    // 守：老游戏（红警、CF）图标在程序坞上又小又糊（1.1.1 做）
    async run({ ps, main }) {
      const exe = 'C:\\ProgramData\\mg-remote\\OldGame32.exe';
      await ps(`if (-not (Test-Path '${exe}')) {
$w = 32; $h = 32; $ms = New-Object IO.MemoryStream; $bw = New-Object IO.BinaryWriter($ms)
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]1); $xor = $w * $h * 4; $and = 4 * $h
$bw.Write([byte]$w); $bw.Write([byte]$h); $bw.Write([byte]0); $bw.Write([byte]0); $bw.Write([uint16]1); $bw.Write([uint16]32); $bw.Write([uint32](40 + $xor + $and)); $bw.Write([uint32]22)
$bw.Write([uint32]40); $bw.Write([int32]$w); $bw.Write([int32]($h * 2)); $bw.Write([uint16]1); $bw.Write([uint16]32); $bw.Write([uint32]0); $bw.Write([uint32]($xor + $and)); $bw.Write([int32]0); $bw.Write([int32]0); $bw.Write([uint32]0); $bw.Write([uint32]0)
for ($y = 0; $y -lt $h; $y++) { for ($x = 0; $x -lt $w; $x++) { $bw.Write([byte]30); $bw.Write([byte]40); $bw.Write([byte]180); $bw.Write([byte]255) } }
for ($i = 0; $i -lt $and; $i++) { $bw.Write([byte]0) }
$bw.Flush(); [IO.File]::WriteAllBytes('C:\\ProgramData\\mg-remote\\old32.ico', $ms.ToArray())
[IO.File]::WriteAllText('C:\\ProgramData\\mg-remote\\old32.cs', 'class P { static void Main() { } }')
& C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe /nologo /target:winexe /win32icon:C:\\ProgramData\\mg-remote\\old32.ico /out:${exe} C:\\ProgramData\\mg-remote\\old32.cs | Out-Null }
"EXE " + (Test-Path '${exe}')`, 60);
      const r = await main(`const r = await __mgDbg().win32.extractIcon(${JSON.stringify(exe)}); if (!r || !r.iconDataUrl) return null; const img = require('electron').nativeImage.createFromDataURL(r.iconDataUrl); const s = img.getSize(); const bm = img.toBitmap(); const a = (x, y) => bm[(y * s.width + x) * 4 + 3]; return { w: s.width, corner: a(2, 2), mid: a(s.width >> 1, s.height >> 1) }`);
      if (!r) throw new Error('取不到图标');
      if (r.w < 128) throw new Error(`还是小图（${r.w} 像素）`);
      if (r.corner > 10 || r.mid < 200) throw new Error('不是圆角方块的样子：' + JSON.stringify(r));
      return `${r.w} 像素圆角图标`;
    },
  },
  {
    id: 'island-workbench',
    title: '灵动岛：音乐页往下滚进工作台；右键灵动岛直接开工作台',
    // 守：放音乐时要进全部菜单得点左下角小按钮（1.1.1 做）
    async run({ page, sleep }) {
      const r = await page('menubar', `
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const out = {};
        setExpanded(false); await wait(350);
        island.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        await wait(450);
        out.rc = { exp: expanded, view: ISL.view };
        setExpanded(false); await wait(350);
        setExpanded(true, 'music'); await wait(450);
        out.music = ISL.view;
        if (ISL.view === 'music') {
          for (let i = 0; i < 2; i++) { island.dispatchEvent(new WheelEvent('wheel', { deltaY: 80, bubbles: true, cancelable: true })); await wait(40); }
          await wait(400);
          out.afterWheel = ISL.view;
        }
        setExpanded(false); await wait(300);
        return out;`);
      if (!r.rc.exp || r.rc.view !== 'home') throw new Error('右键灵动岛没打开工作台：' + JSON.stringify(r.rc));
      if (r.music !== 'music') return '右键正常（现在没在放音乐，音乐页那半没测）';
      if (r.afterWheel !== 'home') throw new Error('音乐页往下滚没进工作台：' + r.afterWheel);
    },
  },
  {
    id: 'ai-providers',
    title: '灵动岛 AI 能选多家服务商（含自定义 OpenAI 兼容接口）',
    // 守：AI 只认 MiniMax（1.1.1 做）
    async run({ page }) {
      const st = await page('menubar', `return await window.macShell.hub('assist-status')`);
      const ids = (st && st.providers || []).map((p) => p.id);
      const need = ['minimax', 'deepseek', 'qwen', 'kimi', 'zhipu', 'doubao', 'siliconflow', 'openai', 'custom'];
      const miss = need.filter((x) => !ids.includes(x));
      if (miss.length) throw new Error('少了：' + miss.join('、'));
      return `${ids.length} 家，现在用 ${st.name || st.provider}${st.hasKey ? '（已填 Key）' : ''}`;
    },
  },
  {
    id: 'calendar-events',
    title: '日历小组件显示今天接下来的日程',
    // 守：日历小组件只显示日期、不显示日程（1.1.1 做）
    async run({ page, hasPage, skip }) {
      if (!await hasPage('widgets')) skip('小组件没开');
      const r = await page('widgets', `
        const now = new Date();
        const later = new Date(now.getTime() + 2 * 3600 * 1000);
        const hm = (d) => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
        if (later.getDate() !== now.getDate()) return { late: true };
        const fake = { id: 'mg-regress-ev', title: 'MG体检日程', date: ymdOf(now), start: hm(new Date(now.getTime() + 3600 * 1000)), end: hm(later) };
        evStore.own = evStore.own.concat([fake]); evStore.ver++;
        try {
          const list = upNext(now);
          const html = evRows(list, 3);
          let shown = null;
          if (document.querySelector('.w-cal-evs')) {
            const t0 = performance.now();
            while (performance.now() - t0 < 2500) { if ([...document.querySelectorAll('.w-cal-evs')].some((e) => e.textContent.includes('MG体检日程'))) { shown = true; break; } await new Promise((r) => setTimeout(r, 100)); }
            if (!shown) shown = false;
          }
          return { inList: list.some((e) => e.id === 'mg-regress-ev'), inHtml: html.includes('MG体检日程'), shown };
        } finally {
          evStore.own = evStore.own.filter((e) => e.id !== 'mg-regress-ev'); evStore.ver++;
        }`);
      if (r.late) skip('快到半夜了，今天放不下测试日程');
      if (!r.inList || !r.inHtml) throw new Error('日程没排进「接下来」：' + JSON.stringify(r));
      if (r.shown === false) throw new Error('桌面上的日历小组件没显示出来');
      return r.shown ? '桌面上的日历小组件显示出来了' : '（桌面上没放日历小组件，只测了排程）';
    },
  },
  {
    id: 'music-lyrics',
    title: '放歌时找得到滚动歌词，音乐小组件显示当前这句',
    // 守：歌词查不到（以前只查国外的 LRCLIB）、小组件不显示歌词（1.1.1 做）
    async run({ page, hasPage, until, skip }) {
      if (!await hasPage('widgets')) skip('小组件没开');
      const st = await page('widgets', `const np = data.nowPlaying || data.np || null; return { playing: Boolean(np && np.hasSession && (np.isPlaying || np.status === 'playing' || np.playing)), title: np && (np.title || ''), lines: (data.lyrics && data.lyrics.lines || []).length, hasWidget: Boolean(document.querySelector('.w-music-lyric')) }`);
      if (!st.title) skip('现在没在放歌');
      if (!st.lines) {
        const got = await until(() => page('widgets', `return (data.lyrics && data.lyrics.lines || []).length`), 8000, 400);
        if (!got) return { warn: '《' + st.title + '》没找到歌词（可能是纯音乐 / 冷门歌）' };
      }
      if (!st.hasWidget) return '找到歌词（桌面上没放音乐小组件）';
      const line = await until(() => page('widgets', `const e = [...document.querySelectorAll('.w-music-lyric')].find((x) => x.textContent.trim()); return e ? e.textContent.trim() : ''`), 6000, 300);
      if (!line) return { warn: '有歌词，但小组件上这一刻没显示（可能在前奏 / 间奏）' };
      return '《' + st.title + '》：' + line.slice(0, 20);
    },
  },
  {
    id: 'wallpaper-screens',
    title: '每块屏幕都有壁纸（没有一块是纯黑的）',
    // 守：副屏突然变黑——Wallpaper Engine 只给主屏放了壁纸，Windows 壁纸又被改成了「纯色」（2026-12-05）
    async run({ ps }) {
      const out = await ps(`Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class WPS { public delegate bool P(IntPtr h, IntPtr l);
[DllImport("user32.dll")] public static extern bool EnumWindows(P p, IntPtr l);
[DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr par, P p, IntPtr l);
[DllImport("user32.dll")] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
public struct R { public int L, T, Rt, B; }
public static List<string> Live = new List<string>();
public static void Run() { EnumWindows((h, l) => { var sb = new StringBuilder(64); GetClassName(h, sb, 64); if (sb.ToString() == "Progman" || sb.ToString() == "WorkerW") EnumChildWindows(h, (c, l2) => { var s2 = new StringBuilder(64); GetClassName(c, s2, 64); string n = s2.ToString(); if (IsWindowVisible(c) && (n.StartsWith("WPEDesktop") || n.StartsWith("Lively") || n.Contains("Wallpaper"))) { R r; GetWindowRect(c, out r); Live.Add(r.L + "," + r.T + "," + r.Rt + "," + r.B); } return true; }, IntPtr.Zero); return true; }, IntPtr.Zero); } }
'@
[WPS]::Run()
"BGTYPE " + (Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Wallpapers').BackgroundType
"COLOR " + (Get-ItemProperty 'HKCU:\\Control Panel\\Colors').Background
foreach ($l in [WPS]::Live) { "LIVE " + $l }
foreach ($s in [System.Windows.Forms.Screen]::AllScreens) { "SCREEN " + $s.Bounds.X + "," + $s.Bounds.Y + "," + $s.Bounds.Right + "," + $s.Bounds.Bottom }`, 40);
      const bg = (/BGTYPE (\d+)/.exec(out) || [])[1];
      const color = ((/COLOR ([\d ]+)/.exec(out) || [])[1] || '').trim();
      if (bg !== '1') return 'Windows 壁纸是图片 / 幻灯片';
      // 纯色：没被动态壁纸盖住的屏幕就是这个颜色
      const live = [...out.matchAll(/LIVE (-?\d+),(-?\d+),(-?\d+),(-?\d+)/g)].map((m) => m.slice(1).map(Number));
      const screens = [...out.matchAll(/SCREEN (-?\d+),(-?\d+),(-?\d+),(-?\d+)/g)].map((m) => m.slice(1).map(Number));
      // 动态壁纸窗口的坐标可能按别的缩放算，按位置对不上：按块数比
      const bare = Math.max(0, screens.length - live.length);
      const dark = color.split(' ').map(Number).reduce((a, b) => a + b, 0) < 90;
      if (bare && dark) throw new Error(`${bare} 块屏幕没有壁纸、是纯黑的（Windows 背景是纯色 ${color}，动态壁纸只盖了 ${live.length} 块）`);
      if (bare) return { warn: `${bare} 块屏幕是纯色背景（${color}）` };
      return `动态壁纸盖住了全部 ${screens.length} 块屏幕`;
    },
  },
  {
    id: 'boot-guard',
    title: '启动保护在工作（新版本连续起不来会自动退回）',
    // 守：坏版本装上后用户打不开 MacGlass（第 3 步：发布保护）
    async run({ main }) {
      const r = await main(`return { entry: process.mainModule.filename.replace(/\\\\/g, '/').split('/').slice(-2).join('/') }`);
      if (r.entry !== 'services/boot-guard.js') throw new Error('入口不是启动保护：' + r.entry);
    },
  },
  {
    id: 'selfheal-log',
    title: '自检巡逻这次启动以来有没有纠正过东西',
    // 有记录说明某处状态又乱过：看 what 去修根上的问题
    async run({ main }) {
      const r = await main(DIAG_SINCE_START + `return lines.filter((l) => / selfheal /.test(l)).map((l) => (/"what":"([^"]+)"/.exec(l) || [])[1] || l.slice(25, 120))`);
      if (r.length) return { warn: '纠正过：' + [...new Set(r)].join('、') };
      return '没有';
    },
  },
];
