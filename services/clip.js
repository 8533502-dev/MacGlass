// 剪贴板的统一入口（主进程用）。
// Electron 45 起主进程的 clipboard 变成了异步接口：readText() 返回 Promise，读写图片要走 ClipboardItem，
// 没有 availableFormats / readImage / writeImage 了。旧代码按同步用会悄悄失效（读到的是 Promise）。
// 这里新旧两种接口都兼容，全部返回 Promise。
const { clipboard, nativeImage } = require('electron');
const { ClipboardItem } = require('electron');

const legacy = typeof clipboard.readImage === 'function';

async function readText() {
  try {
    const t = await clipboard.readText();
    return typeof t === 'string' ? t : '';
  } catch { return ''; }
}
async function writeText(text) {
  try { await clipboard.writeText(String(text == null ? '' : text)); return true; } catch { return false; }
}
// 剪贴板里有哪些格式。新接口给的是 MIME（image/png、text/uri-list）
// 加上系统私有格式（electron application/osclipboard;format="FileName"）
async function types() {
  try {
    if (typeof clipboard.availableFormats === 'function') return clipboard.availableFormats().map(String);
    const items = await clipboard.read();
    return items.flatMap((i) => i.types || []).map(String);
  } catch { return []; }
}
// 密码管理器等会放这些格式，表示「不要记录 / 不要进剪贴板历史」
function isSensitiveTypes(list) {
  return (list || []).some((x) => {
    const s = String(x).toLowerCase();
    return s.includes('excludeclipboardcontentfrommonitorprocessing') || s.includes('canincludeinclipboardhistory') || s.includes('clipboard viewer ignore');
  });
}
async function isSensitive() { return isSensitiveTypes(await types()); }
function hasFilesTypes(list) {
  return (list || []).some((x) => {
    const s = String(x).toLowerCase();
    return s.includes('filename') || s.includes('shell idlist') || s === 'text/uri-list';
  });
}
async function readImage() {
  try {
    if (legacy) return clipboard.readImage();
    const items = await clipboard.read();
    for (const it of items) {
      const t = (it.types || []).find((x) => /^image\//i.test(x));
      if (!t) continue;
      const b = await it.getType(t);
      if (b && typeof b.arrayBuffer === 'function') return nativeImage.createFromBuffer(Buffer.from(await b.arrayBuffer()));
      if (b && typeof b.isEmpty === 'function') return b;
    }
  } catch { }
  return nativeImage.createEmpty();
}
async function writeImage(img) {
  try {
    if (!img || img.isEmpty()) return false;
    if (legacy) { clipboard.writeImage(img); return true; }
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([img.toPNG()], { type: 'image/png' }) })]);
    return true;
  } catch { return false; }
}

module.exports = { readText, writeText, types, isSensitive, isSensitiveTypes, hasFilesTypes, readImage, writeImage };
