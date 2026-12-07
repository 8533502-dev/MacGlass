const fs = require('fs');
const path = require('path');

// 单应用右键自定义图标（程序坞右键「选项 → 更换图标…」）。
// 以前还有「圆角磁贴图标包」，2026-12-07 按用户要求删掉了：只剩自定义图标
class IconPackService {
  constructor(userDataDir, appRootDir) {
    this.userDataDir = userDataDir;
    this.appRootDir = appRootDir;
    this.customIconsDir = path.join(userDataDir, 'custom-icons');
    this.customIcons = {}; // lower key -> filePath
    this.dataUrlCache = new Map();
    this.ensureDirs();
  }

  ensureDirs() {
    try { fs.mkdirSync(this.customIconsDir, { recursive: true }); } catch { }
  }

  fileToDataUrl(filePath) {
    if (!filePath) return '';
    try {
      const st = fs.statSync(filePath);
      const cacheKey = `${filePath}|${st.mtimeMs}|${st.size}`;
      if (this.dataUrlCache.has(cacheKey)) return this.dataUrlCache.get(cacheKey);
      const ext = path.extname(filePath).toLowerCase();
      const mime = ext === '.svg' ? 'image/svg+xml'
        : ext === '.png' ? 'image/png'
        : ext === '.webp' ? 'image/webp'
        : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
        : ext === '.ico' ? 'image/x-icon'
        : 'application/octet-stream';
      const dataUrl = `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`;
      if (this.dataUrlCache.size > 400) this.dataUrlCache.clear();
      this.dataUrlCache.set(cacheKey, dataUrl);
      return dataUrl;
    } catch {
      return '';
    }
  }

  setCustomMap(customIcons) {
    this.customIcons = customIcons && typeof customIcons === 'object' ? { ...customIcons } : {};
  }

  // 解析图标覆盖：有单应用自定义图标就用它，没有返回 null（用软件原本的图标）
  resolve(procName, exePath, appId) {
    const keys = [];
    if (appId) keys.push(`id:${String(appId).trim().toLowerCase()}`);
    const p = String(procName || '').replace(/\.exe$/i, '').trim().toLowerCase();
    if (p) { keys.push(`exe:${p}`); keys.push(p); }
    if (exePath && /\.exe$/i.test(String(exePath))) {
      const base = path.basename(String(exePath), '.exe').trim().toLowerCase();
      if (base && base !== p) { keys.push(`exe:${base}`); keys.push(base); }
    }
    for (const k of keys) {
      const cPath = this.customIcons[k];
      if (cPath && fs.existsSync(cPath)) {
        const url = this.fileToDataUrl(cPath);
        if (url) return { dataUrl: url, filePath: cPath, source: 'custom' };
      }
    }
    return null;
  }

  // 生成前端可直接按 key 查表的轻量映射（用于 Dock / 启动台零 IPC 渲染）
  buildResolvedPackPayload() {
    const out = {};
    for (const [k, abs] of Object.entries(this.customIcons || {})) {
      if (!abs || !fs.existsSync(abs)) continue;
      const url = this.fileToDataUrl(abs);
      if (url) out[k] = url;
    }
    return out;
  }

  saveCustomIconFile(key, srcImagePath) {
    const safeKey = String(key || '').trim().toLowerCase();
    if (!safeKey || !srcImagePath || !fs.existsSync(srcImagePath)) return { ok: false, error: '图标文件不存在' };
    const ext = path.extname(srcImagePath).toLowerCase();
    if (!['.png', '.svg', '.webp', '.jpg', '.jpeg', '.ico'].includes(ext)) return { ok: false, error: '仅支持 PNG / SVG / WebP / JPG / ICO 图标' };
    this.ensureDirs();
    const fileName = `${safeKey.replace(/[^a-z0-9_\-]/g, '_')}-${Date.now()}${ext}`;
    const dst = path.join(this.customIconsDir, fileName);
    fs.copyFileSync(srcImagePath, dst);
    this.customIcons[safeKey] = dst;
    return { ok: true, key: safeKey, filePath: dst, dataUrl: this.fileToDataUrl(dst) };
  }

  removeCustomIcon(key) {
    const safeKey = String(key || '').trim().toLowerCase();
    const old = this.customIcons[safeKey];
    if (old && old.startsWith(this.customIconsDir)) {
      try { fs.unlinkSync(old); } catch { }
    }
    delete this.customIcons[safeKey];
    return { ok: true };
  }
}

module.exports = { IconPackService };
