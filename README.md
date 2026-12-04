<div align="center">

<img src="build/icon.png" width="128" alt="MacGlass 图标">

# MacGlass

**把 Windows 10 / 11 变成 macOS。**

液态玻璃菜单栏 · 程序坞 · 神奇效果 · 灵动岛 · 通知中心 · 启动台 · 调度中心 · 聚焦搜索 · 控制中心 · 桌面小组件

[![下载](https://img.shields.io/badge/下载-MacGlass--Setup.exe-0a84ff?style=for-the-badge&logo=windows)](https://github.com/8533502-dev/MacGlass/releases/latest/download/MacGlass-Setup.exe)
[![国内下载](https://img.shields.io/badge/国内加速下载-MacGlass--Setup.exe-ff9f0a?style=for-the-badge&logo=windows)](https://ghfast.top/https://github.com/8533502-dev/MacGlass/releases/latest/download/MacGlass-Setup.exe)
[![123云盘](https://img.shields.io/badge/123云盘-64%20位%20%2F%2032%20位-3478f6?style=for-the-badge)](https://1822978768.share.123pan.cn/123pan/M3dwjv-EcrU)
[![版本](https://img.shields.io/github/v/release/8533502-dev/MacGlass?style=for-the-badge&label=最新版本&color=34c759)](https://github.com/8533502-dev/MacGlass/releases/latest)
![系统](https://img.shields.io/badge/Windows-10%20%7C%2011-555?style=for-the-badge)
[![许可证](https://img.shields.io/badge/许可证-GPL--3.0-orange?style=for-the-badge)](LICENSE)

<img src="docs/images/desktop.jpg" width="100%" alt="MacGlass 桌面">

</div>

---

MacGlass 不是一套主题皮肤：它接管了 Windows 的整个桌面外壳。顶部菜单栏、底部程序坞、灵动岛、通知中心、启动台、调度中心、聚焦搜索、控制中心、桌面小组件都是它自己的。系统任务栏被收起来，托盘图标搬进菜单栏右上角，各个应用的消息像 Mac 一样从右上角弹出，最小化的窗口会「吸」进程序坞。

装一次就好：之后的新版本都在软件里一键更新，不用再回来下载。

## 下载安装

1. 下载安装包，双击安装（Windows 10 / 11）：

   | | 64 位（绝大多数电脑） | 32 位 |
   |---|---|---|
   | GitHub | [MacGlass-Setup.exe](https://github.com/8533502-dev/MacGlass/releases/latest/download/MacGlass-Setup.exe) | [MacGlass-Setup-32bit.exe](https://github.com/8533502-dev/MacGlass/releases/latest/download/MacGlass-Setup-32bit.exe) |
   | 国内加速 | [MacGlass-Setup.exe](https://ghfast.top/https://github.com/8533502-dev/MacGlass/releases/latest/download/MacGlass-Setup.exe) | [MacGlass-Setup-32bit.exe](https://ghfast.top/https://github.com/8533502-dev/MacGlass/releases/latest/download/MacGlass-Setup-32bit.exe) |
   | 123 云盘 | [MacGlass 文件夹](https://1822978768.share.123pan.cn/123pan/M3dwjv-EcrU) | 同一个文件夹 |

   不知道是几位：设置 → 系统 → 系统信息 →「系统类型」。国内加速链接由第三方（ghfast.top）提供，打不开时用 123 云盘或 GitHub 链接；123 云盘点「浏览器下载」不用登录；每个安装包的 SHA-256 写在 [发布页](https://github.com/8533502-dev/MacGlass/releases/latest) 上，可以核对。
2. 装好后自动启动：任务栏收起，Mac 的菜单栏和程序坞出现。
3. 以后在 **菜单栏 → 设置 → 软件更新** 里检查更新、一键安装，不用重新下载安装包。国内网络不用开代理，会自动走镜像。

> Windows SmartScreen 可能提示「已保护你的电脑」：点「更多信息 → 仍要运行」。安装包没有购买代码签名证书，所以会有这个提示。
>
> 退出 MacGlass（设置 → 通用 → 退出）后，Windows 任务栏会原样回来。

## 一眼看得到的

<table>
<tr>
<td width="50%" align="center"><img src="docs/images/genie.webp" width="100%" alt="神奇效果"><br><b>神奇效果</b><br><sub>最小化时窗口流进程序坞，点缩略图沿原路流回来，每秒 60 帧</sub></td>
<td width="50%" align="center"><img src="docs/images/dock.webp" width="100%" alt="程序坞"><br><b>程序坞</b><br><sub>鼠标划过图标放大，运行中的应用有小圆点，最小化的窗口收在右边</sub></td>
</tr>
<tr>
<td width="50%" align="center"><img src="docs/images/island.webp" width="100%" alt="灵动岛"><br><b>灵动岛</b><br><sub>QQ、飞书的消息直接在岛上显示是谁、说了什么，也显示正在播放和计时</sub></td>
<td width="50%" align="center"><img src="docs/images/mission.webp" width="100%" alt="调度中心"><br><b>调度中心</b><br><sub>F3 把所有窗口平铺开，指到哪个亮哪个，点一下切过去</sub></td>
</tr>
<tr>
<td width="50%" align="center"><img src="docs/images/launchpad.webp" width="100%" alt="启动台"><br><b>启动台</b><br><sub>自动收集装好的应用，按类型排好，支持搜索、分类和翻页</sub></td>
<td width="50%" align="center"><img src="docs/images/spotlight.webp" width="100%" alt="聚焦搜索"><br><b>聚焦搜索</b><br><sub>Alt + 空格，拼音也能搜到应用，回车打开，还能直接算算式</sub></td>
</tr>
<tr>
<td width="50%" align="center"><img src="docs/images/control-center.webp" width="100%" alt="控制中心和托盘"><br><b>控制中心和托盘</b><br><sub>Wi-Fi、蓝牙、音量、正在播放都在这里；托盘图标搬进菜单栏</sub></td>
<td width="50%" align="center"><img src="docs/images/settings.webp" width="100%" alt="设置"><br><b>设置</b><br><sub>外观里切浅色、深色，菜单栏、程序坞、窗口一起换</sub></td>
</tr>
<tr>
<td width="50%" align="center"><img src="docs/images/widgets.webp" width="100%" alt="桌面小组件"><br><b>桌面小组件</b><br><sub>从小组件库添加时钟、日历、提醒事项、正在播放等十二种</sub></td>
<td width="50%" align="center"><img src="docs/images/notifications.webp" width="100%" alt="通知"><br><b>通知</b><br><sub>应用消息从右上角弹出横幅，之后按应用叠在通知中心</sub></td>
</tr>
</table>

## 全部功能

### 菜单栏
- 左边是苹果菜单和当前应用的名字；右边依次是托盘图标、内存、聚焦搜索、控制中心、日期时间、通知中心。
- **真托盘图标**：MacGlass 自己接管了系统托盘（`Shell_NotifyIcon`），所有应用的托盘图标都出现在菜单栏里，并自动换成高清版。
- **托盘菜单换皮**：右键托盘图标时，弹出的是 Mac 样式菜单。微信、QQ 音乐、网易 UU、罗技 G HUB、Clash 等各家应用自己画的菜单，也会读出菜单项重新画。逐帧测试连续 72 次右键，没有一次露出原来的白色菜单。
- 最大化或全屏时，菜单栏会滑上去收起，鼠标碰到屏幕顶边再滑下来；全屏窗口跟着下移，不会被挡住。

### 灵动岛
- 平时是一块和刘海一样大的黑色小岛，贴在屏幕顶部。
- 有事发生时在两侧显示内容：正在播放显示专辑封面和跟着音乐跳的声波，计时器显示倒计时，麦克风和摄像头在用时亮起提示点。
- 同时有两件事时，分出一个小圆点，和 iPhone 一样。
- 点开是大面板：播放控制和进度条、计时器、文件中转站，以及待办、番茄钟、窗口快切、随笔记组成的工作台。
- 下载完成、复制了图片、调音量和亮度，都在灵动岛上显示。
- AI 编程助手（Claude Code、Codex）完成任务时，在灵动岛弹出提醒，不抢焦点：调用 `POST http://127.0.0.1:43821/notify/<来源>` 即可。

### 通知
- 读取 Windows 的通知记录，任何应用发来的消息都在右上角弹出 Mac 样式的横幅：应用图标、标题、正文、图片缩略图。
- 横幅约 5 秒后自动收起，鼠标停在上面不收，往右一划就扔掉；点横幅打开对应的应用。
- 点菜单栏的日期打开通知中心：同一个应用的通知叠成一摞，点开展开，可以逐条或整组清除。
- 控制中心里的「专注模式」就是勿扰：打开后不弹横幅，消息照样进通知中心；全屏看视频、玩游戏时也不弹。
- Windows 自带的通知弹窗会被藏起来，退出或卸载 MacGlass 时原样恢复（可以在设置 → 通知里关掉这个功能）。

### 桌面小组件
- 12 种小组件，大部分有小、中、大三种尺寸：时钟、世界时钟、日历（带农历）、月历、天气、提醒事项、备忘录、正在播放、照片、常用应用、最近使用、电池与系统。
- 右键小组件：换尺寸、编辑（选城市、选一周从哪天开始）、移除；右键桌面「编辑小组件…」打开小组件库，点一下或拖到桌面就添加。
- 拖动时小组件微微浮起，松手吸附到网格，不会叠在一起；桌面图标会自动避开小组件。
- 提醒事项可以直接勾选完成、添加新的；备忘录直接在桌面上写；正在播放可以暂停、切歌。
- 有窗口挡在前面时小组件褪成单色，回到桌面恢复彩色。

### 程序坞
- 三段式：固定的应用、正在运行的应用、最小化的窗口和废纸篓。悬停时图标按抛物线放大，点击会弹跳，运行中的应用下面有小圆点。
- 支持自动隐藏、拖动排序、右键菜单和窗口列表。
- 多显示器下，鼠标在哪块屏的底边往下推，程序坞就搬到哪块屏。

### 神奇效果
- 标题栏的「—」、微信这类自己画标题栏的应用、`Win + ↓`：所有最小化都会流进程序坞。
- 点程序坞里的缩略图，窗口沿原路流回来。
- 点菜单栏托盘图标打开收在托盘里的窗口时，窗口从程序坞展开。
- 两块屏缩放比例不同（比如 100% 和 125%）也能跨屏播放：每块屏一个动画窗口，同一个起点一起动。

### 窗口与桌面
- **启动台**（`F4` / `Alt + L`）、**调度中心**（`F3` / `Ctrl + Alt + ↑` / 左上角热角）、**应用切换器**（``Alt + ` ``）、**强制退出**（`Ctrl + Alt + Esc`）。
- **快速查看**：在桌面或文件夹里选中文件后按空格预览，从图标位置放大出来。
- **桌面**：图标和 Mac 一样从右上角、菜单栏正下方开始一列一列排，自动避开小组件。单击墙纸时，窗口推到屏幕四周露出桌面；右键空白处是 Mac 样式菜单，按住 Shift 右键调出系统原来的菜单。
- **Mac 键位**（可选）：`Alt` 当 `⌘` 用。`Alt + C / V / Z` 复制、粘贴、撤销，`Alt + Q` 退出应用，`Alt + H` 隐藏，`Alt + M` 最小化，`Alt + Shift + 3 / 4` 截图，`Alt + ⌫` 删除；别的软件已经占用的组合会让给它们。

### 多显示器
- 每块屏都有自己的菜单栏，前台窗口不在的那块屏上菜单栏变淡。
- 托盘菜单在哪块屏点的就在哪块屏弹出，按 Esc 能关。
- 最大化只收起所在那块屏的菜单栏。

### 更新与隐私
- 软件内一键更新：同时向 GitHub Releases 和几个国内能用的镜像（jsDelivr、ghfast、gh-proxy）要更新清单，哪个先到用哪个，所以国内不开代理也能更新。
- 镜像是第三方的，所以更新清单带作者的数字签名（Ed25519，公钥写在 `services/updater-service.js` 里），镜像拿来的清单签名不对就不用；清单里写着更新包的 SHA-256，下载完核对不上就不装。
- 不收集任何数据：公开版没有任何上传功能，诊断记录只留在本机的 `%APPDATA%\mac-glass-shell\diag-live.log`；通知内容只在本机显示，不写进日志。
- 天气小组件从 Open-Meteo 取天气（只发城市经纬度）。

## 技术上做了什么

| 难点 | 做法 |
| :--- | :--- |
| 托盘图标搬进菜单栏 | 自己注册一个 `Shell_TrayWnd` 接收所有应用的 `Shell_NotifyIcon`，同时转发给资源管理器，系统里的一切照常工作 |
| 应用自己画的托盘菜单 | 菜单弹出前截图盖住，在它显示出来之前挪走；用 Win32 菜单句柄、UI Automation 或 MSAA 读出菜单项，再用 Mac 样式画出来。点哪一项就转发给原菜单 |
| 神奇效果 | 先截下窗口，WebGL2 把截图映射到 128 行网格上，按漏斗曲线变形；动画第一帧出来后才真正最小化窗口，中间不会闪 |
| 不同缩放的多块屏 | 坐标统一换算成物理像素，每块屏一个透明动画窗口，用同一个时间起点同步播放 |
| 不卡 | 系统信息由常驻的 C# 进程推送，不轮询 PowerShell；透明悬浮窗关闭了遮挡计算和后台节流 |
| 测得出来 | 用 5ms 一帧的连拍逐帧比对，量出菜单栏、程序坞、托盘菜单的每一帧，「闪一下」这种问题靠数据确认消失 |

整体结构：Electron 45（32 位版用 Electron 43，它是最后一个出 32 位 Windows 版的大版本）负责界面（`renderer/`），主进程 `main.js` 负责调度，`services/win32-bridge*.cs` 编译成一个小的 C# 助手，负责托盘、钩子、窗口和桌面图标这些 Win32 操作。

## 从源码运行

```powershell
git clone https://github.com/8533502-dev/MacGlass.git
cd MacGlass
npm install
npm start
```

只能在 Windows 上运行。改了 `services/*.cs` 要重新编译助手：`npm run build:bridge`（Windows）或 `zsh scripts/build-bridge-on-mac.sh`（Mac，需要 .NET SDK）。打安装包：`npm run build:exe`。

## 常见问题

- **任务栏不见了？** MacGlass 运行时会收起任务栏，退出后自动恢复。万一异常退出，重新打开再正常退出一次即可。
- **杀毒软件报毒？** MacGlass 用到了键盘和鼠标钩子（Mac 键位、点桌面显示桌面、托盘菜单），部分杀毒软件会因此误报，可以加入信任。
- **和 Mac 不一样的地方？** Windows 的透明窗口模糊不到背后的桌面，所以玻璃效果靠底色、细边和高光来做。
- **卸载后 Windows 通知不弹了？** 正常卸载会自动恢复。如果是直接删掉文件夹，在 Windows 设置 → 系统 → 通知里，把各应用的「显示通知横幅」重新打开即可。

## 声明

MacGlass 是独立的开源项目，与 Apple Inc. 没有任何关系。macOS、程序坞、启动台、聚焦搜索等名称是 Apple 的商标，这里只用来说明功能。

## 许可证

Copyright © 2026 阿宁Neo（[@8533502-dev](https://github.com/8533502-dev)）

MacGlass 以 [GNU GPL-3.0](LICENSE) 协议开源，并附加了三条条款（GPL-3.0 第 7 条允许的）：

| 可以 | 必须 | 不可以 |
| :--- | :--- | :--- |
| 免费下载、使用、转发 | 保留作者署名「MacGlass by 阿宁Neo」和版权声明 | 把改过的版本说成是官方版 |
| 阅读、学习、修改源码 | 发布改版时公开完整源码，并同样采用 GPL-3.0 | 改版继续用「MacGlass」名称或图标 |
| 发布自己的改版 | 改版标明「已修改」，换用自己的名称和图标 | 做成闭源软件发布 |

官方版本只在 [本仓库的 Releases](https://github.com/8533502-dev/MacGlass/releases) 发布。界面字体 Inter 使用 SIL Open Font License（见 `renderer/styles/fonts/Inter-OFL.txt`）。
