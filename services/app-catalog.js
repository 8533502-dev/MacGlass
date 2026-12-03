// 启动台 / 聚焦搜索用的应用清单：把开始菜单里的快捷方式和商店应用整理成 macOS 那样干净的列表。
//
// 每个应用得到：
//   kind      app（自己装的）/ system（Windows 自带、日常会用的）/ utility（管理工具，收进「其他」文件夹）/ hidden（文档、卸载、开发包工具，不显示）
//   category  social / office / media / game / creative / dev / net / tools / system / other
//
// 识别顺序：先排除垃圾项 → 认管理工具 → 按名字/程序名查已知应用表 → 按安装位置判断是不是系统自带 → 其余归「其他」。

const path = require('path');

const CATEGORIES = [
  { id: 'all', name: '全部' },
  { id: 'social', name: '社交通讯' },
  { id: 'office', name: '效率办公' },
  { id: 'media', name: '影音娱乐' },
  { id: 'game', name: '游戏' },
  { id: 'creative', name: '设计创作' },
  { id: 'dev', name: '开发工具' },
  { id: 'net', name: '浏览器与网络' },
  { id: 'tools', name: '实用工具' },
  { id: 'system', name: '系统自带' },
  { id: 'other', name: '其他' },
];

// ---------- 不显示的 ----------
const HIDDEN_NAME = new RegExp([
  'uninstall', '卸载', 'readme', 'read me', 'release notes', 'changelog', '更新日志', 'documentation', '\\bdocs?\\b',
  '帮助', '\\bhelp\\b', 'manual', '手册', '使用说明', '说明书', 'license', '许可', 'eula', 'website', '官网', '官方网站', 'home ?page',
  'web site', '\\bsample', '示例', '\\bfaq\\b', 'feedback', '反馈', 'safe mode', '安全模式', 'debuggable package', 'application verifier',
  'native tools', 'cross tools', 'command prompt for', 'developer command prompt', 'developer powershell', 'tools for (desktop|uwp)',
  'module docs', '\\brepair\\b', '修复工具', '环境修复', '诊断工具', 'crash ?report', 'bug ?report', '更新程序', '\\bupdater\\b',
  'what\'s new', 'install additional tools', '安装其他工具', '新功能', '入门', 'getting started', 'tutorial', '教程', 'register', '注册', 'activation', '激活', 'migration', '迁移助手',
  '\\(safe', 'reset settings', '重置', 'online', '在线文档', 'support center', '技术支持',
].join('|'), 'i');

const DOC_EXT = /\.(chm|pdf|html?|txt|url|md|rtf|docx?|xps|hlp|ini|log|xml|json)$/i;

// 商店里的系统组件、壳子，不是给人打开的
const HIDDEN_AUMID = /(BrokerPlugin|ShellExperienceHost|StartMenuExperienceHost|ContentDeliveryManager|SecureAssessmentBrowser|CloudExperienceHost|ParentalControls|Win32WebViewHost|AsyncTextService|CredDialogHost|LockApp|PeopleExperienceHost|PinningConfirmationDialog|OOBENetwork|NarratorQuickStart|XboxGameCallableUI|CapturePicker|AccountsControl|BioEnrollment|ECApp|Apprep|AssignedAccessLockApp|CallingShellApp|FileExplorer\.App|MicrosoftEdgeDevToolsClient|PrintDialog|WebExperience|Client\.CBS|Client\.Core|SpeechRuntime|MixedReality|GetHelp|Getstarted|WindowsFeedbackHub|Microsoft\.Windows\.DevHome|DesktopAppInstaller|WindowsAppRuntime|VCLibs|NET\.Native|UI\.Xaml|Services\.Store|Microsoft\.Advertising)/i;

// ---------- 管理工具（收进「其他」文件夹，和 macOS 启动台的「其他」一样） ----------
const UTILITY_FOLDER = /^(administrative tools|windows tools|windows administrative tools|windows 工具|管理工具|windows 管理工具|accessibility|辅助功能|windows 轻松使用|ease of access|system tools|系统工具|windows powershell|accessories\\system tools|附件\\系统工具|windows accessories\\accessibility)(\\|$)/i;
const UTILITY_NAME = new RegExp([
  'computer management', '计算机管理', 'event viewer', '事件查看器', 'disk cleanup', '磁盘清理', 'dfrgui', 'defragment', '碎片整理',
  'services', '^服务$', 'component services', '组件服务', 'performance monitor', '性能监视器', 'resource monitor', '资源监视器',
  'system information', '系统信息', 'system configuration', '系统配置', 'registry editor', '注册表编辑器', 'task scheduler', '任务计划程序',
  'iscsi', 'odbc', 'print management', '打印管理', 'recoverydrive', 'recovery drive', '恢复驱动器', 'memory diagnostic', '内存诊断',
  'steps recorder', '步骤记录器', 'character map', '字符映射表', 'local security policy', '本地安全策略', 'firewall with advanced', '高级安全',
  'windows media player legacy', 'windows media player 旧版', 'powershell ise', 'windows powershell', 'magnifier', '放大镜', 'narrator',
  '讲述人', 'on-screen keyboard', '屏幕键盘', 'speech recognition', '语音识别', 'math input', '数学输入', 'xps viewer', 'fax and scan',
  '传真和扫描', 'remote desktop connection', '远程桌面连接', 'quick assist', '快速助手', 'windows fax', 'wordpad', '写字板', 'internet explorer',
  'system restore', '系统还原', 'hyper-v', 'windows backup', '备份', 'control panel', '控制面板', 'dxdiag', 'msinfo', 'msconfig',
  'windows memory', 'disk management', '磁盘管理', 'device manager', '设备管理器', 'windows security', 'windows 安全', 'windows defender',
].join('|'), 'i');

// ---------- 已知应用 → 分类（名字、程序名、商店 ID 任一命中） ----------
const KNOWN = [
  // 先认这些带「QQ」「腾讯」字样、但不是聊天软件的
  ['media', /qq音乐|qqmusic|腾讯视频|qqlive|全民k歌|酷狗|网易云/i],
  ['net', /qq浏览器|qqbrowser/i],
  ['game', /qq游戏|qqgame|腾讯游戏/i],
  ['social', /微信|wechat|weixin|\bqq\b|qqnt|\btim\b|钉钉|dingtalk|飞书|feishu|lark|企业微信|wxwork|wecom|telegram|discord|whatsapp|slack|skype|\bline\b|kakao|signal|teams|zoom|腾讯会议|wemeet|voov|会议|小红书|微博|weibo|抖音|douyin|快手|kuaishou|soul|陌陌|知乎|豆瓣|messenger/i],
  ['office', /word\b|excel|powerpoint|outlook|onenote|access\b|publisher|visio|project\b|wps|office|notion|obsidian|印象笔记|evernote|有道|youdao|为知|wiz|语雀|石墨|腾讯文档|金山文档|xmind|幕布|mindmanager|todo|滴答|ticktick|日历|calendar|邮件|mail|foxmail|thunderbird|pdf|acrobat|福昕|foxit|百度网盘|baidunetdisk|阿里云盘|夸克|quark|onedrive|dropbox|坚果云|nutstore|icloud|typora|marktext|logseq|joplin|zotero|endnote|知云|anki|todesk|向日葵|sunlogin|teamviewer|anydesk|翻译|translat|deepl|欧路|eudic|copy translator|讯飞|iflytek|微软拼音|搜狗输入|sogou|输入法|元宝|豆包|kimi|deepseek|通义|文心|chatgpt|claude|copilot|gemini|perplexity|cherry studio|chatbox/i],
  ['media', /网易云|cloudmusic|qq音乐|qqmusic|酷狗|kugou|酷我|kuwo|spotify|apple music|itunes|foobar|musicbee|aimp|potplayer|vlc|mpv|kmplayer|恒星|爱奇艺|iqiyi|腾讯视频|qqlive|优酷|youku|芒果|mgtv|哔哩|bilibili|西瓜|虎牙|huya|斗鱼|douyu|快手直播|抖音直播|直播伴侣|全民k歌|k歌|听歌识曲|喜马拉雅|ximalaya|荔枝|蜻蜓|netflix|youtube|迅雷影音|暴风|media player|电影和电视|movies|groove|播放器|player|kodi|plex|jellyfin/i],
  ['game', /steam|epic games|wegame|battle\.net|暴雪|origin|ea app|ubisoft|uplay|gog galaxy|xbox|游戏|game|minecraft|原神|genshin|崩坏|星穹|英雄联盟|league of legends|lol\b|王者|穿越火线|cf\b|dnf|地下城|永劫|naraka|valorant|无畏契约|三角洲|和平精英|网易uu|uu加速|迅游|雷神加速|奇游|biubiu|tap ?tap|4399|模拟器|emulator|mumu|雷电模拟|bluestacks|夜神|逍遥/i],
  ['creative', /photoshop|illustrator|premiere|after effects|lightroom|indesign|audition|animate|media encoder|acrobat pro|bridge\b|adobe|figma|sketch|axure|墨刀|即时设计|masterGo|蓝湖|剪映|capcut|必剪|快剪辑|爱剪辑|会声会影|davinci|达芬奇|resolve|blender|cinema ?4d|c4d|maya|3ds ?max|zbrush|substance|unreal|unity hub|houdini|keyshot|sketchup|rhino|autocad|solidworks|coreldraw|krita|gimp|inkscape|affinity|procreate|canva|稿定|创客贴|美图|meitu|醒图|obs|streamlabs|camtasia|bandicam|录屏|screen ?recorder|handbrake|格式工厂|format ?factory|clipchamp|paint\.net|画图 3d|paint 3d/i],
  ['dev', /visual studio|vs ?code|code\b|cursor|windsurf|trae|antigravity|zed\b|sublime|notepad\+\+|vim|emacs|intellij|idea|pycharm|webstorm|goland|clion|rider|phpstorm|datagrip|rubymine|android studio|jetbrains|toolbox|git\b|github|gitkraken|sourcetree|fork\b|docker|podman|postman|apifox|insomnia|hoppscotch|navicat|dbeaver|mysql|workbench|redis|mongodb|compass|pgadmin|sql server|ssms|heidisql|terminal|终端|windows terminal|powershell 7|pwsh|wsl|ubuntu|debian|kali|git bash|xshell|xftp|finalshell|mobaxterm|putty|winscp|termius|tabby|warp|node\.?js|python|idle\b|anaconda|jupyter|conda|r studio|rstudio|matlab|java|jdk|eclipse|netbeans|qt creator|arduino|keil|stm32|esp-idf|platformio|wireshark|fiddler|charles|burp|ida\b|x64dbg|ollama|lm studio|claude code|codex|hbuilder|微信开发者工具|devtools|unity\b|godot|cmake|msys|cygwin|mingw|virtualbox|vmware|hyper-v manager/i],
  ['net', /chrome|edge|firefox|opera|brave|vivaldi|safari|360浏览器|360se|360chrome|qq浏览器|qqbrowser|搜狗浏览器|uc浏览器|夸克浏览器|arc\b|浏览器|browser|clash|v2ray|shadowsocks|ssr\b|trojan|nekoray|hiddify|sing-box|mihomo|verge|stash|surge|proxifier|wireguard|openvpn|vpn|加速器|迅雷|thunder|idm|internet download|motrix|qbittorrent|bitcomet|utorrent|aria2|filezilla|ftp|远程|rustdesk|parsec/i],
  ['tools', /7-?zip|winrar|rar\b|bandizip|360压缩|好压|haozip|everything|listary|wox|powertoys|snipaste|pixpin|sharex|faststone|picpick|ditto|quicker|autohotkey|utools|火绒|huorong|360安全|360杀毒|腾讯电脑管家|电脑管家|金山毒霸|卡巴斯基|kaspersky|avast|eset|malwarebytes|ccleaner|dism|geek|revo|iobit|驱动|driver|nvidia|geforce|amd software|radeon|intel|logitech|logi|razer|雷蛇|罗技|corsair|steelseries|msi\b|微星|armoury|奥创|lenovo|联想|vantage|legion|华硕|asus|dell|戴尔|hp\b|惠普|huawei|华为|honor|荣耀|xiaomi|小米|电脑管家|鲁大师|cpu-?z|gpu-?z|hwinfo|aida|crystaldisk|diskgenius|分区|傲梅|aomei|easeus|易我|rufus|ventoy|ultraiso|微pe|wepe|备份|ghost|timer|闹钟|截图|screenshot|clipboard|剪贴板|link duo|clip ?sync|translucenttb|startallback|explorerpatcher|rainmeter|wallpaper engine|lively|trafficmonitor|f\.lux|twinkle tray|monitorian|sharpkeys|keyboard|鼠标|mouse|bluetooth|蓝牙|打印|printer|扫描|scanner|macglass|wps 图片|honeyview|imageglass|看图|2345/i],
];

// Windows 自带、日常会用的（放「系统自带」，不进「其他」文件夹）
const SYSTEM_APPS = /^(回收站|recycle bin|计算器|calculator|设置|settings|照片|photos|相机|camera|时钟|clock|闹钟和时钟|alarms|天气|weather|地图|maps|日历|calendar|邮件|mail|画图|paint|记事本|notepad|截图工具|snipping tool|截图和草图|任务管理器|task manager|文件资源管理器|file explorer|此电脑|命令提示符|command prompt|运行|run|microsoft store|应用商店|windows 终端|terminal|录音机|sound recorder|voice recorder|便笺|sticky notes|microsoft To Do|to do|提示|tips|获取帮助|电影和电视|movies & tv|媒体播放器|media player|xbox|手机连接|phone link|你的手机|your phone|copilot|小组件|widgets|剪贴板|cortana|onedrive|outlook|microsoft edge|edge|开发人员主页|dev home|clipchamp|microsoft teams|teams|windows 安全中心|windows security|快速助手|quick assist|讲述人|narrator|放大镜|magnifier|画图 3d|paint 3d|3d 查看器|3d viewer|混合现实门户|game bar|游戏栏|windows 备份|windows backup|windows tools|windows 工具|控制面板|control panel)$/i;

function lower(s) {
  return String(s || '').toLowerCase();
}

function classify(item) {
  const name = String(item.name || '').trim();
  const target = String(item.target || '');
  const args = String(item.args || '');
  const folder = String(item.folder || '');
  // 开始菜单里自己整理过的快捷方式常常指向 explorer.exe shell:AppsFolder\<应用ID>（商店里装的 ChatGPT、Claude、iTunes）：按真正的应用判断
  const shellApp = /^explorer\.exe$/i.test(path.win32.basename(target)) ? (args.match(/shell:appsfolder\\([^\s"]+)/i) || [])[1] : '';
  const aumid = String(item.aumid || shellApp || '');
  const exe = shellApp ? '' : lower(path.win32.basename(target));
  const hay = `${name} ${exe} ${aumid}`;

  // 1. 垃圾项
  if (!name || /^\{?[0-9a-f-]{20,}\}?$/i.test(name)) return { kind: 'hidden' };
  if (HIDDEN_NAME.test(name)) return { kind: 'hidden', why: 'name' };
  if (target && DOC_EXT.test(target)) return { kind: 'hidden', why: 'doc' };
  if (/^(cmd|powershell|pwsh)\.exe$/i.test(exe) && /vsdevcmd|vcvars|launch-vsdevshell|enter-vsdevshell|devshell/i.test(args)) return { kind: 'hidden', why: 'devprompt' };
  if (/(^|\\)(windows kits|microsoft sdks|windows sdk|debugging tools)(\\|$)/i.test(folder)) return { kind: 'hidden', why: 'sdk' };
  if (/\\(windows kits|microsoft sdks)\\/i.test(target)) return { kind: 'hidden', why: 'sdk' };
  if (/visual studio[^\\]*\\visual studio tools/i.test(folder)) return { kind: 'hidden', why: 'vstools' };
  if (aumid && HIDDEN_AUMID.test(aumid)) return { kind: 'hidden', why: 'aumid' };
  if (/^(unins\d*|uninstall|setup|install|update|updater|crashreporter|bugreport|repair)\.exe$/i.test(exe)) return { kind: 'hidden', why: 'exe' };

  // 2. Windows 自带、日常会用的
  if (SYSTEM_APPS.test(name)) {
    const known = matchKnown(hay);
    // Edge、Outlook、Teams 这些虽然是微软自带，按用途归类更好找
    if (known && /edge|outlook|teams|onedrive|clipchamp|terminal|终端|xbox|copilot|to do/i.test(name)) return { kind: 'system', category: known };
    return { kind: 'system', category: 'system' };
  }

  // 3. 管理工具 → 「其他」文件夹
  // Windows 目录里的程序、Program Files 下的 Windows 组件（Windows Media Player 等）算系统自带；
  // 但用系统 cmd/powershell 启动、参数指向自己装的程序的（Node.js command prompt）算自己装的
  const userArgs = /[a-z]:\\(?!windows\\)[^"]*\.(bat|cmd|ps1|exe|js|py)/i.test(args);
  const isWinTarget = !shellApp && !userArgs && (/^[a-z]:\\windows\\/i.test(target) || /^[a-z]:\\program files( \(x86\))?\\windows [^\\]+\\/i.test(target));
  if (UTILITY_FOLDER.test(folder) || /\.msc$/i.test(target) || exe === 'mmc.exe' || (UTILITY_NAME.test(name) && (isWinTarget || !target || aumid))) {
    return { kind: 'utility', category: 'system' };
  }

  // 4. 已知应用
  const known = matchKnown(hay);
  const isSystemStore = aumid && /^(Microsoft\.|MicrosoftWindows\.|windows\.|MicrosoftCorporationII\.|Clipchamp\.)/i.test(aumid);
  if (known) return { kind: isWinTarget || isSystemStore ? 'system' : 'app', category: known };

  // 5. 按位置
  if (isWinTarget) return { kind: 'utility', category: 'system' };
  if (isSystemStore) return { kind: 'system', category: 'system' };
  return { kind: 'app', category: 'other' };
}

function matchKnown(hay) {
  for (const [cat, re] of KNOWN) if (re.test(hay)) return cat;
  return null;
}

// bridge 的 apps2 结果 → 去重、分类、排序后的清单
function buildCatalog(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  const byName = new Map();
  const byTarget = new Map();
  for (const item of list) {
    const c = classify(item);
    const name = String(item.name || '').trim();
    const entry = {
      id: item.aumid ? `store:${item.aumid}` : `lnk:${lower(item.path)}`,
      name,
      path: item.path, // 启动用：.lnk 或 shell:AppsFolder\AUMID
      target: item.target || '',
      folder: item.folder || '',
      source: item.source || 'startmenu',
      kind: c.kind,
      category: c.category || 'other',
    };
    // 同名只留一个（用户目录和公共目录各有一份、商店和快捷方式重复）；优先留不是 hidden 的
    const nk = lower(name);
    const prev = byName.get(nk);
    if (prev) {
      if (prev.kind === 'hidden' && entry.kind !== 'hidden') Object.assign(prev, entry);
      continue;
    }
    // 指向同一个 exe、参数也一样的快捷方式只留一个
    const tk = entry.target ? `${lower(entry.target)}|${lower(item.args)}` : '';
    if (tk && byTarget.has(tk) && entry.kind !== 'hidden') continue;
    if (tk) byTarget.set(tk, entry);
    byName.set(nk, entry);
    out.push(entry);
  }
  const collator = new Intl.Collator('zh-CN', { sensitivity: 'base', numeric: true });
  const rank = { app: 0, system: 1, utility: 2, hidden: 3 };
  out.sort((a, b) => (rank[a.kind] - rank[b.kind]) || collator.compare(a.name, b.name));
  return out;
}

module.exports = { buildCatalog, classify, CATEGORIES };
