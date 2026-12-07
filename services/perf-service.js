const fs = require('fs');
const path = require('path');

/**
 * 智能性能加速控制器：
 * - 手动开启（控制中心 / 设置）或进入全屏游戏时自动激活；
 * - 插电时切换至 Windows 高性能电源计划，并持久化原计划 GUID 到 perf-restore.json（即使崩溃重启也会自动还原）；
 * - 将 MacGlass 后台子进程置入 Windows 效率模式（EcoQoS）并通知主进程暂停非必要轮询；
 * - 提供温和安全的「一键内存整理」（EmptyWorkingSet + 临时缓存清理），绝不误杀任何用户软件。
 */
function createPerfService({ app, win32, store, diag, onChange }) {
  const RESTORE_FILE = () => path.join(app.getPath('userData'), 'perf-restore.json');
  let active = false;
  let reason = 'off'; // 'off' | 'manual' | 'game'
  let inGame = false;
  let origPowerGuid = '';
  let gameExitTimer = null;
  let syncBusy = false;
  let syncQueued = false;
  let lastStatus = {
    active: false,
    reason: 'off',
    powerGuid: '',
    powerName: '平衡',
    isHighPerf: false,
    acOnline: true,
    memLoadPct: 0,
    memTotalMb: 0,
    memAvailMb: 0,
    memUsedMb: 0,
    lastFreedMb: 0,
    lastTrimAt: 0,
  };

  function emit() {
    if (typeof onChange === 'function') {
      try { onChange(getSnapshot()); } catch { }
    }
  }

  function saveRestoreGuid(guid) {
    try {
      if (guid) fs.writeFileSync(RESTORE_FILE(), JSON.stringify({ origPowerGuid: guid, at: Date.now() }), 'utf8');
      else if (fs.existsSync(RESTORE_FILE())) fs.unlinkSync(RESTORE_FILE());
    } catch { }
  }

  // 上次在性能加速期间意外崩溃/断电：启动时自动恢复用户原来的电源计划
  async function recoverIfNeeded() {
    try {
      const f = RESTORE_FILE();
      if (!fs.existsSync(f)) return;
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (d && d.origPowerGuid) {
        await win32.perfPowerSet('restore', d.origPowerGuid).catch(() => null);
        if (diag) diag.log('perf-recover-power', { guid: d.origPowerGuid });
      }
      try { fs.unlinkSync(f); } catch { }
    } catch { }
  }

  function backgroundPids() {
    // 只把 MacGlass 自己的非主进程后台子进程（Electron utility / renderer / bridge）在加速期放进效率模式，不影响交互响应
    try {
      const metrics = app.getAppMetrics ? app.getAppMetrics() : [];
      const selfPid = process.pid;
      return metrics
        .filter((m) => m && m.pid && m.pid !== selfPid && m.type !== 'Browser' && m.type !== 'GPU')
        .map((m) => m.pid);
    } catch {
      return [];
    }
  }

  async function refreshStatus() {
    const r = await win32.perfStatus().catch(() => null);
    if (r && r.ok) {
      lastStatus = {
        ...lastStatus,
        powerGuid: r.powerGuid || lastStatus.powerGuid,
        powerName: r.powerName || lastStatus.powerName,
        isHighPerf: Boolean(r.isHighPerf),
        acOnline: r.acOnline !== false,
        memLoadPct: Number(r.memLoadPct) || 0,
        memTotalMb: Number(r.memTotalMb) || 0,
        memAvailMb: Number(r.memAvailMb) || 0,
        memUsedMb: Number(r.memUsedMb) || 0,
      };
    }
    return getSnapshot();
  }

  function getSnapshot() {
    const s = (store && store.getState().settings) || {};
    return {
      ...lastStatus,
      active,
      reason,
      inGame,
      perfBoostManual: Boolean(s.perfBoostManual),
      perfAutoGame: s.perfAutoGame !== false,
      perfPowerPlan: s.perfPowerPlan !== false,
      perfBackgroundQuiet: s.perfBackgroundQuiet !== false,
    };
  }

  async function applyBoost(wantActive, wantReason) {
    const s = (store && store.getState().settings) || {};
    const usePower = s.perfPowerPlan !== false;
    const useQuiet = s.perfBackgroundQuiet !== false;

    if (wantActive) {
      active = true;
      reason = wantReason;
      if (usePower && !origPowerGuid) {
        const pr = await win32.perfPowerSet('high').catch(() => null);
        if (pr && pr.ok) {
          if (pr.changed && pr.prevGuid) {
            origPowerGuid = pr.prevGuid;
            saveRestoreGuid(origPowerGuid);
          }
          if (pr.powerName) lastStatus.powerName = pr.powerName;
          if (pr.powerGuid) lastStatus.powerGuid = pr.powerGuid;
          lastStatus.isHighPerf = true;
        }
      }
      if (useQuiet) {
        const pids = backgroundPids();
        if (pids.length) win32.perfEco(true, pids).catch(() => { });
      }
      if (diag) diag.log('perf-boost', { on: true, reason, power: lastStatus.powerName, orig: Boolean(origPowerGuid) });
    } else {
      active = false;
      reason = 'off';
      if (origPowerGuid) {
        const g = origPowerGuid;
        origPowerGuid = '';
        const rr = await win32.perfPowerSet('restore', g).catch(() => null);
        saveRestoreGuid('');
        if (rr && rr.ok) {
          if (rr.powerName) lastStatus.powerName = rr.powerName;
          if (rr.powerGuid) lastStatus.powerGuid = rr.powerGuid;
          lastStatus.isHighPerf = false;
        }
      }
      const pids = backgroundPids();
      if (pids.length) win32.perfEco(false, pids).catch(() => { });
      if (diag) diag.log('perf-boost', { on: false, power: lastStatus.powerName });
    }
    await refreshStatus();
    emit();
  }

  async function sync() {
    if (syncBusy) { syncQueued = true; return getSnapshot(); }
    syncBusy = true;
    try {
      const s = (store && store.getState().settings) || {};
      const manual = Boolean(s.perfBoostManual);
      const autoGame = s.perfAutoGame !== false;
      const wantActive = manual || (autoGame && inGame);
      const wantReason = manual ? 'manual' : (autoGame && inGame ? 'game' : 'off');
      if (wantActive !== active || wantReason !== reason) {
        await applyBoost(wantActive, wantReason);
      } else if (active && s.perfPowerPlan === false && origPowerGuid) {
        // 用户在加速中把「切换电源计划」单独关掉了：立刻恢复原计划
        const g = origPowerGuid;
        origPowerGuid = '';
        await win32.perfPowerSet('restore', g).catch(() => null);
        saveRestoreGuid('');
        await refreshStatus();
        emit();
      } else {
        emit();
      }
    } finally {
      syncBusy = false;
      if (syncQueued) { syncQueued = false; sync().catch(() => { }); }
    }
    return getSnapshot();
  }

  function setInGame(fsNow) {
    const next = Boolean(fsNow);
    if (next === inGame) return;
    inGame = next;
    clearTimeout(gameExitTimer);
    gameExitTimer = null;
    if (next) {
      // 进游戏立刻 0ms 触发智能加速
      sync().catch(() => { });
    } else {
      // 切出游戏延迟 3 秒再还原电源计划，防止短暂 Alt+Tab 切回来反复震荡
      gameExitTimer = setTimeout(() => { gameExitTimer = null; sync().catch(() => { }); }, 3000);
    }
  }

  async function setManual(on) {
    const next = Boolean(on);
    if (store) store.updateSettings({ perfBoostManual: next });
    clearTimeout(gameExitTimer);
    gameExitTimer = null;
    return sync();
  }

  async function trimMemory() {
    const r = await win32.perfTrimMem(process.pid).catch(() => null);
    try { if (win32.cleanupTempCaches) win32.cleanupTempCaches(); } catch { }
    if (r && r.ok) {
      lastStatus = {
        ...lastStatus,
        memLoadPct: Number(r.memLoadPct) || lastStatus.memLoadPct,
        memTotalMb: Number(r.memTotalMb) || lastStatus.memTotalMb,
        memAvailMb: Number(r.memAvailMb) || lastStatus.memAvailMb,
        memUsedMb: Number(r.memUsedMb) || lastStatus.memUsedMb,
        lastFreedMb: Number(r.freedMb) || 0,
        lastTrimAt: Date.now(),
      };
      if (diag) diag.log('perf-trim', { freedMb: r.freedMb, trimmed: r.trimmed, load: r.memLoadPct });
      emit();
      return { ok: true, freedMb: r.freedMb || 0, trimmed: r.trimmed || 0, status: getSnapshot() };
    }
    return { ok: false, freedMb: 0, status: getSnapshot() };
  }

  async function shutdown() {
    clearTimeout(gameExitTimer);
    gameExitTimer = null;
    if (origPowerGuid) {
      const g = origPowerGuid;
      origPowerGuid = '';
      await win32.perfPowerSet('restore', g).catch(() => null);
      saveRestoreGuid('');
    }
    if (active) {
      active = false;
      reason = 'off';
      const pids = backgroundPids();
      if (pids.length) await win32.perfEco(false, pids).catch(() => null);
    }
  }

  return {
    init: async () => { await recoverIfNeeded(); await refreshStatus(); await sync(); },
    sync,
    setInGame,
    setManual,
    trimMemory,
    refreshStatus,
    getSnapshot,
    isBoosted: () => active,
    shutdown,
  };
}

module.exports = { createPerfService };
