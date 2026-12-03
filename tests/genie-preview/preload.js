// 预览用的假 macShell：只给 genie.js 用到的几个接口
const { contextBridge } = require('electron');
function fileUrl(p, bust) {
  if (!p) return '';
  const url = 'file://' + String(p).split('/').map(encodeURIComponent).join('/');
  return bust ? `${url}?v=${bust}` : url;
}
contextBridge.exposeInMainWorld('macShell', {
  fileUrl,
  onPlayGenie: () => {},
  onGenieClear: () => {},
  genieReady: () => {},
  genieDone: () => {},
});
