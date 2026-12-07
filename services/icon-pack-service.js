const fs = require('fs');
const path = require('path');

// 插件化「macOS 圆角磁贴图标包」引擎 + 单应用右键自定义图标
// 兼容 pack.json 规范：{ id, name, description?, version?, icons: { "exe:proc": "icons/xxx.svg|png" } }
class IconPackService {
  constructor(userDataDir, appRootDir) {
    this.userDataDir = userDataDir;
    this.appRootDir = appRootDir;
    this.builtinDir = path.join(appRootDir, 'renderer', 'assets', 'icon-packs');
    this.userPacksDir = path.join(userDataDir, 'icon-packs');
    this.customIconsDir = path.join(userDataDir, 'custom-icons');
    this.packsCache = null;
    this.activePackId = 'none';
    this.activeMap = new Map(); // lower key -> dataUrl | filePath
    this.customIcons = {}; // lower key -> filePath
    this.dataUrlCache = new Map();
    this.ensureDirs();
  }

  ensureDirs() {
    try { fs.mkdirSync(this.userPacksDir, { recursive: true }); } catch { }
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

  scanDir(rootDir, source) {
    const out = [];
    if (!rootDir || !fs.existsSync(rootDir)) return out;
    let entries = [];
    try { entries = fs.readdirSync(rootDir, { withFileTypes: true }); } catch { return out; }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const dir = path.join(rootDir, ent.name);
      const metaPath = path.join(dir, 'pack.json');
      if (!fs.existsSync(metaPath)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (!meta || !meta.icons || typeof meta.icons !== 'object') continue;
        const id = String(meta.id || ent.name).trim();
        const name = String(meta.name || id).trim();
        const count = Object.keys(meta.icons).length;
        out.push({
          id,
          name,
          description: String(meta.description || (source === 'builtin' ? '内置高清 macOS 圆角磁贴图标包' : '用户导入的自定义图标包')),
          version: meta.version || 1,
          count,
          source,
          dir,
          icons: meta.icons,
        });
      } catch { }
    }
    return out;
  }

  refreshPacks() {
    const map = new Map();
    for (const p of this.scanDir(this.builtinDir, 'builtin')) map.set(p.id, p);
    for (const p of this.scanDir(this.userPacksDir, 'user')) map.set(p.id, p);
    this.packsCache = Array.from(map.values());
    this.rebuildActiveMap();
    return this.packsCache;
  }

  listPacks() {
    if (!this.packsCache) this.refreshPacks();
    return [
      { id: 'none', name: '系统原版图标', description: '保持 Windows 应用原本的图标样式', count: 0, source: 'system' },
      ...this.packsCache.map(({ id, name, description, version, count, source }) => ({ id, name, description, version, count, source })),
    ];
  }

  setActivePack(packId, customIcons) {
    this.activePackId = String(packId || 'none');
    if (customIcons && typeof customIcons === 'object') this.customIcons = { ...customIcons };
    this.rebuildActiveMap();
  }

  setCustomMap(customIcons) {
    this.customIcons = customIcons && typeof customIcons === 'object' ? { ...customIcons } : {};
  }

  rebuildActiveMap() {
    this.activeMap.clear();
    if (!this.activePackId || this.activePackId === 'none') return;
    if (!this.packsCache) this.refreshPacks();
    const pack = this.packsCache.find((p) => p.id === this.activePackId);
    if (!pack || !pack.icons) return;
    for (const [rawKey, relPath] of Object.entries(pack.icons)) {
      if (!rawKey || !relPath) continue;
      const abs = path.resolve(pack.dir, String(relPath));
      if (!abs.startsWith(pack.dir) || !fs.existsSync(abs)) continue;
      const k = String(rawKey).trim().toLowerCase();
      this.activeMap.set(k, abs);
      if (k.startsWith('exe:')) this.activeMap.set(k.slice(4), abs);
    }
  }

  // 解析图标覆盖：优先单应用自定义图标 > 当前激活图标包 > 空串（回退默认）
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
    if (this.activeMap.size) {
      for (const k of keys) {
        const pPath = this.activeMap.get(k);
        if (pPath && fs.existsSync(pPath)) {
          const url = this.fileToDataUrl(pPath);
          if (url) return { dataUrl: url, filePath: pPath, source: 'pack' };
        }
      }
    }
    return null;
  }

  // 生成前端可直接按 key 查表的轻量映射（用于 Dock / 启动台零 IPC 渲染）
  buildResolvedPackPayload() {
    const out = {};
    for (const [k, abs] of this.activeMap.entries()) {
      if (k.startsWith('exe:')) continue; // 同步存裸进程名即可
      const url = this.fileToDataUrl(abs);
      if (url) out[k] = url;
    }
    for (const [k, abs] of Object.entries(this.customIcons || {})) {
      if (!abs || !fs.existsSync(abs)) continue;
      const url = this.fileToDataUrl(abs);
      if (url) out[k] = url;
    }
    return out;
  }

  copyDirSync(src, dst) {
    fs.mkdirSync(dst, { recursive: true });
    for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
      const s = path.join(src, ent.name);
      const d = path.join(dst, ent.name);
      if (ent.isDirectory()) this.copyDirSync(s, d);
      else fs.copyFileSync(s, d);
    }
  }

  importPackFromDir(srcDir) {
    if (!srcDir || !fs.existsSync(srcDir)) return { ok: false, error: '所选目录不存在' };
    const metaFile = path.join(srcDir, 'pack.json');
    if (!fs.existsSync(metaFile)) return { ok: false, error: '所选文件夹中缺少 pack.json 清单文件' };
    let meta;
    try { meta = JSON.parse(fs.readFileSync(metaFile, 'utf8')); }
    catch { return { ok: false, error: 'pack.json 格式无效' }; }
    if (!meta || !meta.icons || typeof meta.icons !== 'object') return { ok: false, error: 'pack.json 缺少 icons 映射表' };
    const safeId = String(meta.id || path.basename(srcDir)).replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]/g, '-').slice(0, 48) || `pack-${Date.now()}`;
    const dstDir = path.join(this.userPacksDir, safeId);
    try { fs.rmSync(dstDir, { recursive: true, force: true }); } catch { }
    this.copyDirSync(srcDir, dstDir);
    this.refreshPacks();
    return { ok: true, id: safeId, name: String(meta.name || safeId), count: Object.keys(meta.icons).length };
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
