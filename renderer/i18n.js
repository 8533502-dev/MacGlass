// 轻量多语言框架（预留 zh-CN / zh-TW / en 完整扩展结构）
(() => {
  const DICTS = {
    'zh-CN': {
      'settings.title': '系统设置',
      'settings.search': '搜索设置',
      'nav.general': '通用',
      'nav.appearance': '外观',
      'nav.menubar': '菜单栏与灵动岛',
      'nav.dock': '程序坞',
      'nav.desktop': '桌面与窗口',
      'nav.perf': '性能加速',
      'nav.shortcuts': '快捷键与手势',
      'nav.updates': '软件更新',
      'nav.about': '关于本机',
      'lang.label': '界面语言',
      'lang.desc': '切换设置、控制中心与界面显示语言（支持简体中文 / 繁體中文 / English）',
      'appearance.iconpack': '圆角磁贴图标包',
      'appearance.iconpackDesc': '统一替换常用应用为高清 macOS 圆角方格图标（也支持在程序坞图标上右键单独更换）',
      'appearance.importPack': '导入图标包…',
      'appearance.openPacks': '打开目录',
      'appearance.macCursor': 'macOS 风格鼠标指针',
      'appearance.macCursorDesc': '一键切换高分黑底白边 macOS 指针与彩色等待环，关闭或退出时自动无损还原原指针',
      'appearance.glassStyle': '玻璃视觉质感',
      'appearance.glassStyleDesc': '在 Tahoe 实时环境色折射液态玻璃与经典毛玻璃之间切换（均保持 240Hz 纯 GPU 零掉帧）',
      'dock.scenes': '多场景程序坞预设',
      'dock.scenesDesc': '按「日常 / 工作 / 游戏」快速切换程序坞固定应用组合',
      'dock.autoGameScene': '进全屏游戏自动切至「游戏」场景',
      'dock.autoGameSceneDesc': '与性能加速联动：进入游戏自动切换游戏程序坞，退出游戏后自动切回',
      'settings.general.lang': '语言与地区',
      'settings.general.language': '界面语言',
      'settings.general.languageDesc': '切换 MacGlass 界面显示语言（即时生效）',
      'settings.appear.craft': '图标包、指针与玻璃质感',
      'settings.appear.iconPack': '圆角磁贴图标包',
      'settings.appear.macCursor': '黑底白边高分鼠标指针',
      'settings.appear.cursorSize': '指针大小',
      'settings.appear.glassStyle': '玻璃视觉质感',
      'settings.dock.scene': '多场景程序坞预设',
      'settings.dock.autoGameScene': '进入全屏游戏时自动切至「游戏」场景',
      'cc.dockScene': '程序坞场景',
      'cc.scene': '程序坞场景',
      'scene.default': '日常',
      'scene.work': '工作',
      'scene.game': '游戏',
      'launchpad.search': '搜索应用（支持拼音/首字母，如 wx、dy）',
      'spotlight.search': '聚焦搜索（支持应用名、拼音首字母与剪贴板）',
      'taskbar.recover': '一键恢复 Windows 任务栏',
      'taskbar.recoverBtn': '立即恢复',
    },
    'zh-TW': {
      'settings.title': '系統設定',
      'settings.search': '搜尋設定',
      'nav.general': '一般',
      'nav.appearance': '外觀',
      'nav.menubar': '選單列與靈動島',
      'nav.dock': 'Dock 程式塢',
      'nav.desktop': '桌面與視窗',
      'nav.perf': '效能加速',
      'nav.shortcuts': '快速鍵與手勢',
      'nav.updates': '軟體更新',
      'nav.about': '關於本機',
      'lang.label': '介面語言',
      'lang.desc': '切換設定、控制中心與介面顯示語言（支援簡體中文 / 繁體中文 / English）',
      'appearance.iconpack': '圓角磁磚圖示包',
      'appearance.iconpackDesc': '統一替換常用 App 為高解析度 macOS 圓角方格圖示（亦支援在 Dock 右鍵單獨更換）',
      'appearance.importPack': '匯入圖示包…',
      'appearance.openPacks': '開啟資料夾',
      'appearance.macCursor': 'macOS 風格滑鼠游標',
      'appearance.macCursorDesc': '一鍵切換高解析度黑底白邊 macOS 游標與彩色等待環，關閉或結束時自動無損還原',
      'appearance.glassStyle': '玻璃視覺質感',
      'appearance.glassStyleDesc': '在 Tahoe 環境色折射液態玻璃與經典毛玻璃之間切換（全程 240Hz 純 GPU 零掉幀）',
      'dock.scenes': '多場景 Dock 預設',
      'dock.scenesDesc': '依「日常 / 工作 / 遊戲」快速切換 Dock 固定 App 組合',
      'dock.autoGameScene': '進入全螢幕遊戲自動切換「遊戲」場景',
      'dock.autoGameSceneDesc': '與效能加速聯動：進入遊戲自動切換遊戲 Dock，離開後自動還原',
      'settings.general.lang': '語言與地區',
      'settings.general.language': '介面語言',
      'settings.general.languageDesc': '切換 MacGlass 介面顯示語言（即時生效）',
      'settings.appear.craft': '圖示包、游標與玻璃質感',
      'settings.appear.iconPack': '圓角磁磚圖示包',
      'settings.appear.macCursor': '黑底白邊高分滑鼠游標',
      'settings.appear.cursorSize': '游標大小',
      'settings.appear.glassStyle': '玻璃視覺質感',
      'settings.dock.scene': '多場景 Dock 預設',
      'settings.dock.autoGameScene': '進入全螢幕遊戲時自動切換至「遊戲」場景',
      'cc.dockScene': 'Dock 場景',
      'cc.scene': 'Dock 場景',
      'scene.default': '日常',
      'scene.work': '工作',
      'scene.game': '遊戲',
      'launchpad.search': '搜尋 App（支援拼音/首字母，如 wx、dy）',
      'spotlight.search': 'Spotlight 搜尋（支援 App 名稱、拼音首字母與剪貼簿）',
      'taskbar.recover': '一鍵恢復 Windows 工作列',
      'taskbar.recoverBtn': '立即恢復',
    },
    en: {
      'settings.title': 'System Settings',
      'settings.search': 'Search Settings',
      'nav.general': 'General',
      'nav.appearance': 'Appearance',
      'nav.menubar': 'Menu Bar & Island',
      'nav.dock': 'Dock',
      'nav.desktop': 'Desktop & Windows',
      'nav.perf': 'Performance Boost',
      'nav.shortcuts': 'Shortcuts & Gestures',
      'nav.updates': 'Software Update',
      'nav.about': 'About',
      'lang.label': 'Language',
      'lang.desc': 'Switch UI language for Settings, Control Center, and overlays (zh-CN / zh-TW / English)',
      'appearance.iconpack': 'macOS Squircle Icon Pack',
      'appearance.iconpackDesc': 'Apply unified macOS rounded-tile icons across apps (or right-click any Dock icon to customize)',
      'appearance.importPack': 'Import Pack…',
      'appearance.openPacks': 'Open Folder',
      'appearance.macCursor': 'macOS Cursor Theme',
      'appearance.macCursorDesc': 'Switch to hi-DPI macOS black-outline cursors with automatic backup & lossless restore on exit',
      'appearance.glassStyle': 'Glass Surface Material',
      'appearance.glassStyleDesc': 'Switch between Tahoe ambient refractive Liquid Glass and Classic Frosted Glass (locked 240Hz)',
      'dock.scenes': 'Dock Workspace Scenes',
      'dock.scenesDesc': 'Instantly switch pinned Dock layouts between Daily, Work, and Gaming presets',
      'dock.autoGameScene': 'Auto-switch to Gaming Scene in Fullscreen Games',
      'dock.autoGameSceneDesc': 'Links with Performance Boost: switches Dock to Gaming preset on game launch and restores on exit',
      'settings.general.lang': 'Language & Region',
      'settings.general.language': 'Interface Language',
      'settings.general.languageDesc': 'Switch MacGlass interface language (applies immediately)',
      'settings.appear.craft': 'Icon Packs, Cursors & Glass Material',
      'settings.appear.iconPack': 'macOS Squircle Icon Pack',
      'settings.appear.macCursor': 'macOS Cursor Theme',
      'settings.appear.cursorSize': 'Cursor Size',
      'settings.appear.glassStyle': 'Glass Surface Material',
      'settings.dock.scene': 'Dock Workspace Scenes',
      'settings.dock.autoGameScene': 'Auto-switch to Gaming Scene in Fullscreen Games',
      'cc.dockScene': 'Dock Scene',
      'cc.scene': 'Dock Scene',
      'scene.default': 'Daily',
      'scene.work': 'Work',
      'scene.game': 'Gaming',
      'launchpad.search': 'Search apps (supports Pinyin & initials)',
      'spotlight.search': 'Spotlight Search (apps, Pinyin initials & clipboard)',
      'taskbar.recover': 'Recover Windows Taskbar',
      'taskbar.recoverBtn': 'Recover Now',
    },
  };

  let currentLang = 'zh-CN';

  function normalize(lang) {
    if (lang === 'zh-TW' || lang === 'en' || lang === 'zh-CN') return lang;
    return 'zh-CN';
  }

  function t(key, fallback = '') {
    const dict = DICTS[currentLang] || DICTS['zh-CN'];
    return dict[key] || DICTS['zh-CN'][key] || fallback || key;
  }

  function apply(lang) {
    currentLang = normalize(lang);
    document.documentElement.lang = currentLang;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const val = t(el.getAttribute('data-i18n'));
      if (val) el.textContent = val;
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const val = t(el.getAttribute('data-i18n-placeholder'));
      if (val) el.setAttribute('placeholder', val);
    });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
      const val = t(el.getAttribute('data-i18n-title'));
      if (val) el.setAttribute('title', val);
    });
  }

  window.mgI18n = { t, apply, getLang: () => currentLang, DICTS };
})();
