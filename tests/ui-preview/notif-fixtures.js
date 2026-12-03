// 通知横幅 / 通知中心的预览数据：FIXTURES_EXTRA=tests/ui-preview/notif-fixtures.js
// 预览脚本里用 __preview.emit('win-notif-banner', __preview.fixtures().events['win-notif-list'][0]) 模拟新通知
const path = require('path');
const ASSETS = process.env.PREVIEW_ASSETS || path.join(__dirname, '.assets');
const icon = (n) => path.join(ASSETS, `${n}.png`);
const now = Date.now();
const list = [
  { id: 'wn-101', wn: true, ord: 101, aumid: 'Tencent.WeChat', key: 'Tencent.WeChat|a|', source: '微信', iconPath: icon('Messages'), avatarPath: path.join(ASSETS, 'wall-light.jpg'), avatarRound: true,
    title: '张三', body: '晚上七点老地方见？顺便把上次说的那份方案带上，我们一起过一遍细节', time: now - 20 * 1000, life: 5000 },
  { id: 'wn-100', wn: true, ord: 100, aumid: 'Microsoft.Outlook', key: 'Microsoft.Outlook||', source: '邮件', iconPath: icon('Mail'), title: '本周例会改到周四下午',
    body: '各位好：\n因为周三有发布，本周例会改到周四下午 3 点，地点不变。', time: now - 4 * 60 * 1000, life: 5000, imagePath: path.join(ASSETS, 'wall-sonoma.jpg') },
  { id: 'wn-99', wn: true, ord: 99, aumid: 'Tencent.WeChat', key: 'Tencent.WeChat|b|', source: '微信', iconPath: icon('Messages'), title: '文件传输助手', body: '[图片]', time: now - 9 * 60 * 1000, life: 5000 },
  { id: 'wn-98', wn: true, ord: 98, aumid: 'Tencent.WeChat', key: 'Tencent.WeChat|c|', source: '微信', iconPath: icon('Messages'), title: '李四', body: '收到', time: now - 30 * 60 * 1000, life: 5000 },
  { id: 'wn-97', wn: true, ord: 97, aumid: 'Windows.Defender.SecurityCenter', key: 'd', source: 'Windows 安全中心', iconPath: '', title: '病毒和威胁防护', body: '没有发现威胁。', time: now - 2 * 3600 * 1000, life: 5000 },
  { id: 'wn-96', wn: true, ord: 96, aumid: 'electron.app.Antigravity', key: 'e', source: 'Antigravity', iconPath: icon('Calendar'), title: '任务已完成', body: 'Agent 已经完成了重构，等你确认。', time: now - 3 * 3600 * 1000, life: 5000 },
];
module.exports = {
  invoke: { getWinNotifications: () => list },
  events: { 'win-notif-list': list },
};
