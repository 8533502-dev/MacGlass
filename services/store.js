const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULT_PINNED_APPS = [
  { id: 'start', name: '开始', icon: 'start', target: '__startmenu__', processMatch: '' }, // MacGlass 的开始菜单（最左边）
  { id: 'finder', name: '计算机', icon: 'finder', target: 'explorer', processMatch: 'explorer' },
  { id: 'launchpad', name: '启动台', icon: 'launchpad', target: '__spotlight__', processMatch: '' },
  { id: 'browser', name: '浏览器', icon: 'browser', target: 'msedge', processMatch: 'msedge' },
  { id: 'terminal', name: '终端', icon: 'terminal', target: 'wt', processMatch: 'windowsterminal' },
  { id: 'notes', name: '备忘录', icon: 'notes', target: 'notepad', processMatch: 'notepad' },
  { id: 'calc', name: '计算器', icon: 'calc', target: 'calc', processMatch: 'calculatorapp' },
  { id: 'settings', name: '系统设置', icon: 'settings', target: 'ms-settings:', processMatch: 'systemsettings' },
];

const DEFAULT_UPDATE_URL = 'https://github.com/8533502-dev/MacGlass/releases/latest/download/manifest.json';

const DEFAULT_STATE = {
  schemaVersion: 7,
  settings: {
    hideWindowsTaskbar: true,
    quickLookEnabled: true,
    clickWallpaperReveal: true,
    maximizeCoversMenubar: true, // 最大化 / 全屏时菜单栏自动收起，碰到最上沿再滑出来（普通窗口不能拖进菜单栏下面，见 desktop-mouse bar=）
    desktopMacMenu: true,
    dockAutoHide: false, // 1.0.9 起默认固定显示；打开后鼠标离开就收起（等 dockHideDelay 秒），碰底边再出来
    dockHideDelay: 1,
    hotCornersEnabled: true,
    fullscreenAutoHide: true,
    fullscreenEdgeReveal: false, // 真全屏（游戏等）时碰边缘也滑出菜单栏和程序坞
    autoStart: true, // 默认开机启动（1.0.9 起）
    highPriority: true, // MacGlass 自己的进程用「高」优先级（不用实时，实时会抢系统本身）
    themeMode: 'dark',
    stageManagerEnabled: false,
    trafficLightsEnabled: false,
    widgetsEnabled: false,
    dockScale: 1,
    dockMagnification: true,
    glassOpacity: 0.72,
    islandEnabled: true,
    clipboardEnabled: true,
    autoCheckUpdates: true,
    autoInstallUpdates: true,
    betaUpdates: false, // 接收测试版（阿宁和朋友的电脑打开）
    minimizeEffect: 'genie',
    macStyleNotifications: true, // 用 Mac 样式显示 Windows 应用通知（并隐藏 Windows 自带的弹窗）
    doNotDisturb: false, // 勿扰模式：通知只进通知中心，不弹横幅
    updateManifestUrl: DEFAULT_UPDATE_URL,
    updateToken: '',
  },
  pinnedTrayApps: [],
  hiddenTrayApps: [],
  desktopStickyNote: '点击这里直接在桌面记录今日灵感 ✨',
  pinnedApps: DEFAULT_PINNED_APPS,
  todos: [
    { id: 't-welcome-1', text: '在资源管理器或桌面选中图片，按空格键体验 Quick Look', category: 'P0', done: false, createdAt: Date.now() },
    { id: 't-welcome-2', text: '按 Alt+Space 呼出 Spotlight 搜索应用与剪贴板历史', category: 'P1', done: false, createdAt: Date.now() },
    { id: 't-welcome-3', text: '拖拽文件到顶部灵动岛，体验临时文件暂存架', category: 'P2', done: false, createdAt: Date.now() },
  ],
  quickNote: '# 随笔记\n\n点击顶部灵动岛随时记录想法，内容自动保存在本地。',
  shelfFiles: [],
  clipboardHistory: [],
  recentAlerts: [],
};

class LocalStore {
  constructor() {
    this.dataDir = path.join(app.getPath('userData'), 'workspace');
    this.filePath = path.join(this.dataDir, 'state.json');
    this.inboxDir = path.join(this.dataDir, 'todo-inbox');
    this.processedDir = path.join(this.inboxDir, 'processed');
    this.state = JSON.parse(JSON.stringify(DEFAULT_STATE));
    this.ensureDirs();
    this.load();
  }

  ensureDirs() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.inboxDir, { recursive: true });
    fs.mkdirSync(this.processedDir, { recursive: true });
  }

  readStateFile() {
    for (const file of [this.filePath, `${this.filePath}.bak`]) {
      try {
        if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        // 写到一半断电留下的半截文件：挪到一边留着，再试备份
        try { fs.renameSync(file, `${file}.broken-${Date.now()}`); } catch { }
      }
    }
    return null;
  }

  load() {
    try {
      const parsed = this.readStateFile();
      if (parsed) {
        const mergedSettings = { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) };
        // Migrate v1 -> v2: auto-hide native Windows taskbar so user doesn't see two docks
        if (!parsed.schemaVersion || parsed.schemaVersion < 2) {
          mergedSettings.hideWindowsTaskbar = true;
          mergedSettings.quickLookEnabled = true;
        }
        // v5（1.0.6）：1.0.5 把「最大化铺满、菜单栏自动收起」强制关掉了，改回原来的默认（打开）
        if (!parsed.schemaVersion || parsed.schemaVersion < 5) {
          mergedSettings.maximizeCoversMenubar = true;
        }
        // v6（1.0.9）：开机启动改成默认打开，老用户升级时也打开一次（之后自己关掉就不再动）
        if (!parsed.schemaVersion || parsed.schemaVersion < 6) {
          mergedSettings.autoStart = true;
        }
        // v7（1.0.9）：以前的「自动隐藏」其实是窗口压到程序坞就让开，用户觉得莫名其妙收起：改成默认固定显示
        if (!parsed.schemaVersion || parsed.schemaVersion < 7) {
          mergedSettings.dockAutoHide = false;
        }
        // 没填过更新地址的，用默认地址（GitHub Releases）
        if (!String(mergedSettings.updateManifestUrl || '').trim()) {
          mergedSettings.updateManifestUrl = DEFAULT_UPDATE_URL;
        }
        this.state = {
          ...DEFAULT_STATE,
          ...parsed,
          schemaVersion: DEFAULT_STATE.schemaVersion,
          settings: mergedSettings,
        };
        // 程序坞第一个（资源管理器）以前叫「访达」「访达 (文件)」，Windows 用户看不懂：改叫「计算机」（自己改过名字的不动）
        if (Array.isArray(this.state.pinnedApps)) {
          this.state.pinnedApps.forEach((a) => { if (a && a.id === 'finder' && /^访达(\s*[（(]文件[)）])?$/.test(String(a.name || '').trim())) a.name = '计算机'; });
        }
        // 1.1.5：程序坞加「开始」（MacGlass 的开始菜单），放在最左边；只加一次、只挪一次，用户移除或挪走了就照用户的
        if (Array.isArray(this.state.pinnedApps) && !this.state.settings.startPinAdded) {
          this.state.settings.startPinAdded = true;
          if (!this.state.pinnedApps.some((a) => a && a.target === '__startmenu__')) {
            this.state.pinnedApps.unshift({ id: 'start', name: '开始', icon: 'start', target: '__startmenu__', processMatch: '' });
          }
        }
        if (Array.isArray(this.state.pinnedApps) && !this.state.settings.startPinLeft) {
          this.state.settings.startPinLeft = true;
          const i = this.state.pinnedApps.findIndex((a) => a && a.target === '__startmenu__');
          if (i > 0) this.state.pinnedApps.unshift(this.state.pinnedApps.splice(i, 1)[0]);
        }
        // 1.0.11 及以前：Electron 45 的剪贴板改成异步后，剪贴板历史里会混进一条「[object Promise]」，这里清掉
        if (Array.isArray(this.state.clipboardHistory)) {
          this.state.clipboardHistory = this.state.clipboardHistory.filter((c) => c && typeof c.text === 'string' && c.text !== '[object Promise]');
        }
        this.save();
      }
    } catch {
      this.state = JSON.parse(JSON.stringify(DEFAULT_STATE));
    }
  }

  save() {
    try {
      this.ensureDirs();
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      if (fs.existsSync(this.filePath)) {
        try { fs.copyFileSync(this.filePath, `${this.filePath}.bak`); } catch { }
      }
      fs.renameSync(tmp, this.filePath);
    } catch {
      // ignore disk write error
    }
  }

  getState() {
    return this.state;
  }

  updateSettings(patch) {
    this.state.settings = { ...this.state.settings, ...patch };
    this.save();
    return this.state.settings;
  }

  pinApp(appObj) {
    if (!appObj || !appObj.target) return this.state.pinnedApps;
    const exists = this.state.pinnedApps.some(
      (a) => (a.processMatch && appObj.processMatch && a.processMatch.toLowerCase() === appObj.processMatch.toLowerCase()) ||
             a.target === appObj.target
    );
    if (!exists) {
      this.state.pinnedApps.push({
        id: `pin-${Date.now()}`,
        name: appObj.name || appObj.processName || '应用',
        icon: appObj.icon || '',
        iconPath: appObj.iconPath || '',
        iconDataUrl: appObj.iconDataUrl || '',
        target: appObj.target,
        processMatch: (appObj.processMatch || appObj.processName || '').toLowerCase(),
      });
      this.save();
    }
    return this.state.pinnedApps;
  }

  // 改一个固定应用的名字 / 目标 / 图标（默认的「浏览器」换成系统默认浏览器的真图标）
  updatePinnedApp(id, patch) {
    const a = this.state.pinnedApps.find((x) => x.id === id);
    if (!a || !patch) return this.state.pinnedApps;
    Object.assign(a, patch);
    this.save();
    return this.state.pinnedApps;
  }

  unpinApp(id) {
    // Keep Finder & Launchpad always available
    if (id === 'finder' || id === 'launchpad') return this.state.pinnedApps;
    this.state.pinnedApps = this.state.pinnedApps.filter((a) => a.id !== id);
    this.save();
    return this.state.pinnedApps;
  }

  reorderPinnedApps(fromIdx, toIdx) {
    const arr = this.state.pinnedApps;
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= arr.length || toIdx >= arr.length || fromIdx === toIdx) {
      return arr;
    }
    const [moved] = arr.splice(fromIdx, 1);
    arr.splice(toIdx, 0, moved);
    this.save();
    return arr;
  }

  addTodo(text, category = 'P1', extra = null) {
    const clean = String(text || '').trim().slice(0, 120);
    if (!clean) return null;
    const item = {
      id: `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text: clean,
      category: ['P0', 'P1', 'P2', 'P3'].includes(category) ? category : 'P1',
      done: false,
      createdAt: Date.now(),
    };
    this.state.todos.unshift(item);
    if (extra && typeof extra === 'object') this.updateTodo(item.id, extra);
    this.save();
    return item;
  }

  toggleTodo(id) {
    const t = this.state.todos.find((x) => x.id === id);
    if (t) {
      t.done = !t.done;
      this.save();
    }
    return this.state.todos;
  }

  // 灵动岛待办（像滴答清单）：截止日期 / 时间 / 重复 / 提醒 / 优先级 / 备注。桌面「提醒事项」小组件只认 text/done/category，照常能用
  updateTodo(id, patch) {
    const t = this.state.todos.find((x) => x.id === id);
    if (!t || !patch || typeof patch !== 'object') return this.state.todos;
    const str = (v, n) => String(v == null ? '' : v).slice(0, n);
    if ('text' in patch) { const c = str(patch.text, 120).trim(); if (c) t.text = c; }
    if ('done' in patch) { t.done = Boolean(patch.done); t.doneAt = t.done ? Date.now() : 0; }
    if ('due' in patch) t.due = /^\d{4}-\d{2}-\d{2}$/.test(patch.due || '') ? patch.due : '';
    if ('time' in patch) t.time = /^\d{2}:\d{2}$/.test(patch.time || '') ? patch.time : '';
    if ('remind' in patch) t.remind = Number.isFinite(Number(patch.remind)) ? Number(patch.remind) : -1;
    if ('repeat' in patch) {
      const r = patch.repeat || {};
      const type = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'].includes(r.type) ? r.type : 'none';
      t.repeat = { type, days: Array.isArray(r.days) ? r.days.filter((d) => d >= 0 && d <= 6).slice(0, 7) : [] };
    }
    if ('category' in patch && ['P0', 'P1', 'P2', 'P3'].includes(patch.category)) t.category = patch.category;
    if ('notes' in patch) t.notes = str(patch.notes, 1000);
    if ('rolled' in patch) t.rolled = Number(patch.rolled) || 0;
    this.save();
    return this.state.todos;
  }

  deleteTodo(id) {
    this.state.todos = this.state.todos.filter((x) => x.id !== id);
    this.save();
    return this.state.todos;
  }

  setQuickNote(text) {
    this.state.quickNote = String(text || '');
    this.save();
    return this.state.quickNote;
  }

  setDesktopStickyNote(text) {
    this.state.desktopStickyNote = String(text || '');
    this.save();
    return this.state.desktopStickyNote;
  }

  setTrayAppVisibility(procName, mode) {
    const key = String(procName || '').toLowerCase();
    if (!key) return;
    this.state.pinnedTrayApps = (this.state.pinnedTrayApps || []).filter((x) => x !== key);
    this.state.hiddenTrayApps = (this.state.hiddenTrayApps || []).filter((x) => x !== key);
    if (mode === 'pin') this.state.pinnedTrayApps.push(key);
    else if (mode === 'hide') this.state.hiddenTrayApps.push(key);
    this.save();
  }

  // 一次改一批（设置里「全部显示 / 全部收起」），只存一次
  setTrayAppVisibilityBulk(keys, mode) {
    const set = new Set([].concat(keys || []).map((k) => String(k || '').toLowerCase()).filter(Boolean));
    if (!set.size) return;
    this.state.pinnedTrayApps = (this.state.pinnedTrayApps || []).filter((x) => !set.has(x));
    this.state.hiddenTrayApps = (this.state.hiddenTrayApps || []).filter((x) => !set.has(x));
    if (mode === 'hide') this.state.hiddenTrayApps.push(...set);
    this.save();
  }

  addShelfFiles(files) {
    const existing = new Set(this.state.shelfFiles.map((f) => f.path));
    for (const f of files) {
      if (f && f.path && !existing.has(f.path)) {
        this.state.shelfFiles.unshift({
          name: f.name || path.basename(f.path),
          path: f.path,
          addedAt: Date.now(),
        });
        existing.add(f.path);
      }
    }
    this.state.shelfFiles = this.state.shelfFiles.slice(0, 20);
    this.save();
    return this.state.shelfFiles;
  }

  removeShelfFile(filePath) {
    this.state.shelfFiles = this.state.shelfFiles.filter((f) => f.path !== filePath);
    this.save();
    return this.state.shelfFiles;
  }

  pushClipboard(text) {
    const clean = String(text || '').trim();
    if (!clean) return false;
    if (this.state.clipboardHistory[0] && this.state.clipboardHistory[0].text === clean) return false;
    this.state.clipboardHistory = [
      { id: `cb-${Date.now()}`, text: clean.slice(0, 1000), time: Date.now() },
      ...this.state.clipboardHistory.filter((c) => c.text !== clean),
    ].slice(0, 30);
    this.save();
    return true;
  }

  pushAlert(alert) {
    const item = {
      id: `al-${Date.now()}`,
      source: alert.source || 'system',
      title: alert.title || '新提醒',
      body: alert.body || alert.project || '',
      time: Date.now(),
    };
    this.state.recentAlerts = [item, ...this.state.recentAlerts].slice(0, 20);
    this.save();
    return item;
  }

  scanTodoInbox() {
    let importedCount = 0;
    try {
      const files = fs.readdirSync(this.inboxDir).filter((f) => f.endsWith('.json') && !f.startsWith('.'));
      for (const file of files) {
        const full = path.join(this.inboxDir, file);
        const dest = path.join(this.processedDir, `${Date.now()}-${file}`);
        try {
          fs.renameSync(full, dest);
        } catch {
          continue;
        }
        try {
          const raw = JSON.parse(fs.readFileSync(dest, 'utf8'));
          const items = Array.isArray(raw) ? raw : Array.isArray(raw.todos) ? raw.todos : [];
          for (const it of items.slice(0, 200)) {
            if (it && it.text) {
              this.addTodo(it.text, (it.category || 'P1').toUpperCase());
              importedCount++;
            }
          }
        } catch {
          try {
            const failedDir = path.join(this.inboxDir, 'failed');
            fs.mkdirSync(failedDir, { recursive: true });
            fs.renameSync(dest, path.join(failedDir, path.basename(dest)));
          } catch { }
        }
      }
    } catch {
      // ignore
    }
    return importedCount;
  }
}

module.exports = { LocalStore };
