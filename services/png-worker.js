// 在后台线程把位图压成 PNG 写到文件：nativeImage.toPNG() 在主进程里压一张 1600 宽的截图要一两百毫秒，
// 复制截图时整个界面（程序坞、菜单栏、动画）会卡一下。
//   encodePngFile(img, file) → Promise<boolean>；后台线程不可用时退回 toPNG（照旧能用，只是慢）
const path = require('path');
const fs = require('fs');

// ── 后台线程这一半 ──
const wt = require('worker_threads');
if (!wt.isMainThread && wt.workerData === 'mg-png') {
  const zlib = require('zlib');
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  wt.parentPort.on('message', ({ id, bgra, width, height, file }) => {
    try {
      const src = Buffer.from(bgra);
      const stride = width * 4;
      const raw = Buffer.alloc((stride + 1) * height);
      for (let y = 0; y < height; y++) {
        const o = y * (stride + 1); // 每行开头一个字节：过滤方式 0（不过滤）
        const s = y * stride;
        for (let x = 0; x < stride; x += 4) {
          const a = src[s + x + 3];
          let r = src[s + x + 2], g = src[s + x + 1], b = src[s + x];
          // 位图是「预乘透明度」的（半透明的地方颜色被乘暗了），PNG 要的是没乘过的
          if (a > 0 && a < 255) { r = Math.min(255, Math.round(r * 255 / a)); g = Math.min(255, Math.round(g * 255 / a)); b = Math.min(255, Math.round(b * 255 / a)); }
          raw[o + 1 + x] = r;
          raw[o + 2 + x] = g;
          raw[o + 3 + x] = b;
          raw[o + 4 + x] = a;
        }
      }
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
      ihdr[8] = 8; ihdr[9] = 6; // 8 位 RGBA
      const png = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
        chunk('IEND', Buffer.alloc(0)),
      ]);
      fs.writeFileSync(file, png);
      wt.parentPort.postMessage({ id, ok: true });
    } catch (e) {
      wt.parentPort.postMessage({ id, ok: false, error: String(e && e.message) });
    }
  });
  return;
}

// ── 主进程这一半 ──
let worker = null;
let seq = 0;
const pending = new Map();
function getWorker() {
  if (worker) return worker;
  try {
    worker = new wt.Worker(path.join(__dirname, 'png-worker.js'), { workerData: 'mg-png' });
    worker.unref();
    worker.on('message', (m) => { const p = pending.get(m.id); if (p) { pending.delete(m.id); p(Boolean(m.ok)); } });
    const fail = () => { worker = null; for (const p of pending.values()) p(false); pending.clear(); };
    worker.on('error', fail);
    worker.on('exit', fail);
  } catch { worker = null; }
  return worker;
}

async function encodePngFile(img, file) {
  try {
    const { width, height } = img.getSize();
    const w = width > 0 && height > 0 ? getWorker() : null;
    if (w) {
      const bgra = img.toBitmap(); // Windows 上是 BGRA
      const ab = bgra.buffer.slice(bgra.byteOffset, bgra.byteOffset + bgra.byteLength);
      const id = ++seq;
      const ok = await new Promise((resolve) => {
        pending.set(id, resolve);
        try { w.postMessage({ id, bgra: ab, width, height, file }, [ab]); } catch { pending.delete(id); resolve(false); }
      });
      if (ok) return true;
    }
  } catch { }
  try { await fs.promises.writeFile(file, img.toPNG()); return true; } catch { return false; }
}

module.exports = { encodePngFile };
