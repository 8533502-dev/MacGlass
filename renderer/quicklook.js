const winEl = document.getElementById('ql-window');
const titleEl = document.getElementById('ql-title');
const bodyEl = document.getElementById('ql-body');
const openBtn = document.getElementById('ql-open');
const openText = document.getElementById('ql-open-text');
const zoomBtn = document.getElementById('ql-zoom');

let currentFile = null;
let closing = false;

function formatBytes(bytes) {
  if (!bytes || bytes < 0) return '零字节';
  if (bytes < 1000) return `${bytes} 字节`;
  // macOS 用 1000 进制显示文件大小
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1000;
  let idx = 0;
  while (val >= 1000 && idx < units.length - 1) {
    val /= 1000;
    idx++;
  }
  return `${val >= 100 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

function formatDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return `今天 ${hm}`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `昨天 ${hm}`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

const KIND_NAMES = {
  '.jpg': 'JPEG 图像', '.jpeg': 'JPEG 图像', '.png': 'PNG 图像', '.gif': 'GIF 图像', '.webp': 'WebP 图像', '.bmp': 'BMP 图像',
  '.heic': 'HEIC 图像', '.svg': 'SVG 图像', '.ico': 'ICO 图像', '.pdf': 'PDF 文稿', '.txt': '纯文本文稿', '.md': 'Markdown 文稿',
  '.json': 'JSON', '.js': 'JavaScript 脚本', '.ts': 'TypeScript 脚本', '.py': 'Python 脚本', '.html': 'HTML 文本', '.css': 'CSS',
  '.mp4': 'MPEG-4 影片', '.mov': 'QuickTime 影片', '.mkv': 'Matroska 影片', '.webm': 'WebM 影片', '.avi': 'AVI 影片',
  '.mp3': 'MP3 音频', '.m4a': 'Apple MPEG-4 音频', '.wav': 'WAVE 音频', '.flac': 'FLAC 音频', '.aac': 'AAC 音频', '.ogg': 'Ogg 音频',
  '.zip': 'ZIP 归档', '.rar': 'RAR 归档', '.7z': '7-Zip 归档', '.exe': '应用程序', '.msi': 'Windows 安装器', '.lnk': '快捷方式',
  '.docx': 'Word 文稿', '.doc': 'Word 文稿', '.xlsx': 'Excel 工作簿', '.xls': 'Excel 工作簿', '.pptx': 'PowerPoint 演示文稿',
};
function kindName(data) {
  if (data.kind === 'folder') return '文件夹';
  const k = KIND_NAMES[(data.ext || '').toLowerCase()];
  if (k) return k;
  if (data.kind === 'text') return '纯文本文稿';
  return data.ext ? `${data.ext.slice(1).toUpperCase()} 文件` : '文稿';
}

function stopMedia() {
  bodyEl.querySelectorAll('video, audio').forEach((m) => {
    try {
      m.pause();
      m.removeAttribute('src');
      m.load();
    } catch { }
  });
}

// 关闭交给主进程：能找到文件图标就缩回图标（神奇效果层播），找不到就在这里淡出（quicklook-close-anim）。
// 窗口真正藏起来以后（quicklook-hidden）再停视频、清内容，这样缩回去的画面还是原样
function closeSelf() {
  if (closing) return;
  closing = true;
  window.macShell.closeQuickLook();
  setTimeout(() => { closing = false; }, 600);
}
if (window.macShell.onQuickLookCloseAnim) {
  window.macShell.onQuickLookCloseAnim(() => {
    winEl.classList.remove('opening');
    winEl.classList.add('closing');
  });
}
if (window.macShell.onQuickLookHidden) {
  window.macShell.onQuickLookHidden(() => {
    stopMedia();
    winEl.classList.remove('closing', 'opening');
    bodyEl.innerHTML = '';
    closing = false;
  });
}

function playOpen() {
  closing = false;
  winEl.classList.remove('closing', 'opening');
  void winEl.offsetWidth;
  winEl.classList.add('opening');
}
winEl.addEventListener('animationend', () => winEl.classList.remove('opening'));

function docIconSvg(ext) {
  const raw = (ext || '').replace('.', '').toUpperCase().slice(0, 5);
  const label = raw.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<svg class="ql-big-ico" viewBox="0 0 128 128"><use href="#i-doc"/>${label ? `<text x="63" y="96" text-anchor="middle" font-size="${raw.length > 3 ? 15 : 18}" font-weight="700" fill="#8e8e93" font-family="Inter MG, Segoe UI, sans-serif">${label}</text>` : ''}</svg>`;
}

function setZoomEnabled(on) {
  zoomBtn.classList.toggle('disabled', !on);
}

function renderPreview(data) {
  stopMedia();
  currentFile = data;
  titleEl.textContent = data.name || '快速查看';
  titleEl.title = data.path || '';
  document.title = data.name || '';
  openText.textContent = data.kind === 'folder' ? '在访达中打开' : '用默认应用打开';
  bodyEl.innerHTML = '';
  bodyEl.className = 'ql-body';
  setZoomEnabled(false);
  zoomBtn.onclick = null;
  const dateStr = formatDate(data.mtime);

  if (data.kind === 'image') {
    const wrap = document.createElement('div');
    wrap.className = 'ql-img-wrap';
    const img = document.createElement('img');
    img.className = 'ql-img';
    img.src = data.fileUrl;
    img.alt = data.name;
    img.draggable = false;
    img.onload = () => {
      if (/\.(png|gif|webp|svg|ico)$/i.test(data.name || '')) img.classList.add('checker');
      titleEl.title = `${data.name} — ${img.naturalWidth} × ${img.naturalHeight} · ${formatBytes(data.size)}`;
    };
    img.onerror = () => { setZoomEnabled(false); zoomBtn.onclick = null; renderInfo(data, dateStr); };
    // 点一下按实际像素查看（再点回到合适大小），和 macOS 预览窗口一样
    const toggleZoom = (ev) => {
      const zoomed = !wrap.classList.contains('zoomed');
      const rx = ev ? (ev.offsetX / img.clientWidth) : 0.5;
      const ry = ev ? (ev.offsetY / img.clientHeight) : 0.5;
      wrap.classList.toggle('zoomed', zoomed);
      if (zoomed) {
        wrap.scrollLeft = Math.max(0, img.naturalWidth * rx - wrap.clientWidth / 2);
        wrap.scrollTop = Math.max(0, img.naturalHeight * ry - wrap.clientHeight / 2);
      }
    };
    img.addEventListener('click', toggleZoom);
    wrap.appendChild(img);
    bodyEl.appendChild(wrap);
    zoomBtn.onclick = () => toggleZoom(null);
    setZoomEnabled(true);
  } else if (data.kind === 'video') {
    const vid = document.createElement('video');
    vid.className = 'ql-video';
    vid.src = data.fileUrl;
    vid.controls = true;
    vid.autoplay = true;
    vid.onerror = () => renderInfo(data, dateStr);
    bodyEl.appendChild(vid);
  } else if (data.kind === 'audio') {
    bodyEl.classList.add('pad');
    const box = document.createElement('div');
    box.className = 'ql-audio';
    box.innerHTML = '<div class="ql-art"><svg viewBox="0 0 24 24"><use href="#i-note"/></svg></div><div class="ql-info-name"></div><div class="ql-info-kind"></div>';
    box.querySelector('.ql-info-name').textContent = data.name;
    box.querySelector('.ql-info-kind').textContent = `${kindName(data)} — ${formatBytes(data.size)}`;
    const aud = document.createElement('audio');
    aud.src = data.fileUrl;
    aud.controls = true;
    aud.autoplay = true;
    aud.onerror = () => renderInfo(data, dateStr);
    box.appendChild(aud);
    bodyEl.appendChild(box);
  } else if (data.kind === 'pdf') {
    const iframe = document.createElement('iframe');
    iframe.className = 'ql-pdf';
    iframe.src = data.fileUrl;
    bodyEl.appendChild(iframe);
  } else if (data.kind === 'text') {
    const pre = document.createElement('pre');
    pre.className = 'ql-code';
    pre.textContent = data.textContent || '';
    if (!data.textContent) {
      renderInfo(data, dateStr);
      return;
    }
    bodyEl.appendChild(pre);
  } else if (data.kind === 'folder') {
    const wrap = document.createElement('div');
    wrap.className = 'ql-folder';
    const entries = data.dirEntries || [];
    wrap.innerHTML = `
      <div class="ql-folder-head">
        <svg class="ql-big-ico" viewBox="0 0 128 128"><use href="#i-folder"/></svg>
        <div><div class="ql-info-name"></div><div class="ql-info-kind"></div><div class="ql-info-date"></div></div>
      </div>
      <div class="ql-folder-list"></div>`;
    wrap.querySelector('.ql-info-name').textContent = data.name;
    wrap.querySelector('.ql-info-kind').textContent = entries.length ? `文件夹 — ${entries.length >= 40 ? '40+' : entries.length} 个项目` : '文件夹 — 空';
    wrap.querySelector('.ql-info-date').textContent = dateStr ? `修改时间：${dateStr}` : '';
    const list = wrap.querySelector('.ql-folder-list');
    entries.forEach((en) => {
      const row = document.createElement('div');
      row.className = 'ql-folder-item';
      row.innerHTML = `<svg viewBox="0 0 128 128"><use href="${en.isDir ? '#i-folder' : '#i-doc'}"/></svg><span></span>`;
      row.querySelector('span').textContent = en.name;
      list.appendChild(row);
    });
    bodyEl.appendChild(wrap);
  } else {
    renderInfo(data, dateStr);
  }
}

// 没法预览的文件：大图标 + 名称 + 种类/大小 + 修改时间（macOS 快速查看的样子）
function renderInfo(data, dateStr) {
  bodyEl.innerHTML = '';
  bodyEl.className = 'ql-body pad';
  const card = document.createElement('div');
  card.className = 'ql-info';
  card.innerHTML = `${docIconSvg(data.ext)}
    <div style="min-width:0;">
      <div class="ql-info-name"></div>
      <div class="ql-info-kind"></div>
      <div class="ql-info-date"></div>
      <div class="ql-info-path"></div>
    </div>`;
  card.querySelector('.ql-info-name').textContent = data.name;
  card.querySelector('.ql-info-kind').textContent = `${kindName(data)} — ${formatBytes(data.size)}`;
  card.querySelector('.ql-info-date').textContent = dateStr ? `修改时间：${dateStr}` : '';
  card.querySelector('.ql-info-path').textContent = data.path || '';
  bodyEl.appendChild(card);
}

document.getElementById('ql-close').addEventListener('click', closeSelf);
document.getElementById('ql-min').addEventListener('click', closeSelf);
openBtn.addEventListener('click', () => {
  if (currentFile && currentFile.path) {
    window.macShell.openPath(currentFile.path);
    closeSelf();
  }
});
document.getElementById('ql-reveal').addEventListener('click', () => {
  if (currentFile && currentFile.path) {
    window.macShell.revealInExplorer(currentFile.path);
  }
});

document.addEventListener('keydown', (e) => {
  // 和 macOS 一样：空格永远是关闭快速查看（视频的播放/暂停用画面上的按钮）
  if (e.key === 'Escape' || e.key === ' ') {
    e.preventDefault();
    closeSelf();
  } else if ((e.ctrlKey && (e.key === 'o' || e.key === 'O')) || (e.ctrlKey && e.key === 'ArrowDown')) {
    e.preventDefault();
    openBtn.click();
  } else if (e.ctrlKey && (e.key === 'w' || e.key === 'W')) {
    e.preventDefault();
    closeSelf();
  }
});

window.addEventListener('blur', () => document.body.classList.add('blurred'));
window.addEventListener('focus', () => document.body.classList.remove('blurred'));

window.macShell.onQuickLookData((data) => {
  if (!data) return;
  renderPreview(data);
  // 从图标放大出来的那次由主进程播（神奇效果层），页面自己不再播缩放
  if (data.silentOpen) winEl.classList.remove('opening', 'closing');
  else playOpen();
});
window.macShell.onThemeUpdate((t) => document.body.classList.toggle('theme-light', t === 'light'));
window.macShell.getResolvedTheme().then((t) => document.body.classList.toggle('theme-light', t === 'light'));
