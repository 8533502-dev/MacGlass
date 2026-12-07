// 反馈窗口（feedback.html）：选类型、写描述、附图片 / 视频、发送（主进程上传或存到桌面）
const $ = (id) => document.getElementById(id);
const S = { type: 'problem', files: [], sending: false, mode: 'upload' };

(async () => {
  try { const t = await window.macShell.getResolvedTheme(); document.body.classList.toggle('theme-light', t === 'light'); } catch { }
  if (window.macShell.onThemeUpdate) window.macShell.onThemeUpdate((t) => document.body.classList.toggle('theme-light', t === 'light'));
  try { S.mode = await window.macShell.feedbackMode(); } catch { }
  if (S.mode === 'save') $('send').textContent = '存到桌面';
  setTimeout(() => $('text').focus(), 80);
})();

const fmtSize = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(b >= 10485760 ? 0 : 1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const canSend = () => !S.sending && ($('text').value.trim().length >= 2 || S.files.length > 0);
const syncSend = () => { $('send').disabled = !canSend(); };

$('type').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  S.type = b.dataset.v;
  $('type').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  $('text').placeholder = S.type === 'idea' ? '想要什么功能？用在什么场景？' : S.type === 'other' ? '想说什么都可以' : '发生了什么？在做什么的时候出现的？比如：点程序坞上的微信，窗口没有出来。';
});
$('text').addEventListener('input', syncSend);

function addFiles(list) {
  const msgs = [];
  for (const f of list || []) {
    if (!f) continue;
    if (f.error) { msgs.push(`「${f.name}」${f.error}`); continue; }
    if (S.files.some((x) => x.path === f.path)) continue;
    if (S.files.length >= 9) { msgs.push('最多 9 个附件'); break; }
    S.files.push(f);
  }
  renderFiles();
  const h = $('attHint');
  h.classList.toggle('bad', msgs.length > 0);
  const total = S.files.reduce((a, f) => a + f.size, 0);
  h.textContent = msgs.length ? msgs.join('；') : S.files.length ? `${S.files.length} 个附件，共 ${fmtSize(total)}` : '最多 9 个；图片每张 20 MB 以内，视频每个 400 MB 以内';
}
function renderFiles() {
  const drop = $('drop');
  drop.querySelectorAll('.att').forEach((e) => e.remove());
  $('dropEmpty').style.display = S.files.length ? 'none' : '';
  for (const f of S.files) {
    const a = document.createElement('div');
    a.className = 'att';
    a.title = `${f.name}（${fmtSize(f.size)}）`;
    const url = window.macShell.fileUrl(f.path);
    a.innerHTML = f.kind === 'image' ? `<img src="${url}" alt="" draggable="false" />` : `<video src="${url}#t=0.5" muted preload="metadata"></video><span class="kind">视频</span>`;
    const x = document.createElement('button');
    x.className = 'x';
    x.textContent = '×';
    x.title = '移除';
    x.addEventListener('click', () => { S.files = S.files.filter((y) => y !== f); addFiles([]); });
    a.appendChild(x);
    drop.insertBefore(a, $('add'));
  }
  syncSend();
}
$('add').addEventListener('click', async () => { if (!S.sending) addFiles(await window.macShell.feedbackPick()); });
const drop = $('drop');
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
async function handleDrop(e) {
  e.preventDefault();
  drop.classList.remove('over');
  if (S.sending) return;
  const paths = [...((e.dataTransfer && e.dataTransfer.files) || [])].map((f) => window.macShell.getFilePath(f)).filter(Boolean);
  if (paths.length) addFiles(await window.macShell.feedbackFiles(paths));
}
drop.addEventListener('drop', handleDrop);
// 整个窗口都能拖进来（不只是虚线框；直接复用 handleDrop，避免合成 DragEvent 丢失 FileList）
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { if (!e.target.closest('#drop')) handleDrop(e); });

const close = () => { if (!S.sending) window.macShell.closeFeedback(); };
$('close').addEventListener('click', close);
$('cancel').addEventListener('click', close);
window.addEventListener('blur', () => document.body.classList.add('blurred'));
window.addEventListener('focus', () => document.body.classList.remove('blurred'));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && (e.key === 'w' || e.key === 'W'))) { e.preventDefault(); close(); return; }
  if ((e.ctrlKey || e.altKey) && e.key === 'Enter' && canSend()) $('send').click();
});

function setStatus(text, cls) {
  $('statusText').textContent = text;
  $('status').className = `status${cls ? ` ${cls}` : ''}`;
}
window.macShell.onFeedbackProgress((p) => {
  const pct = Math.max(0, Math.min(100, (p.done / p.total) * 100));
  $('barFill').style.width = `${pct.toFixed(1)}%`;
  setStatus(S.mode === 'save' ? `正在保存… ${Math.round(pct)}%` : `正在上传… ${Math.round(pct)}%`);
});
$('send').addEventListener('click', async () => {
  if (!canSend()) return;
  S.sending = true;
  syncSend();
  $('cancel').disabled = true;
  $('bar').style.display = S.files.length ? 'block' : 'none';
  $('barFill').style.width = '0%';
  setStatus(S.mode === 'save' ? '正在保存…' : '正在发送…');
  const r = await window.macShell.feedbackSend({
    type: S.type, text: $('text').value.trim(), contact: $('contact').value.trim(), diag: $('diag').checked, files: S.files.map((f) => f.path),
  }).catch((e) => ({ ok: false, error: String(e) }));
  S.sending = false;
  $('cancel').disabled = false;
  $('bar').style.display = 'none';
  if (r && r.ok) {
    setStatus(r.how === 'saved' ? '已存到桌面的「MacGlass反馈」文件夹，把它发给开发者就行' : '已发送，谢谢你的反馈！', 'ok');
    $('send').disabled = true;
    $('cancel').textContent = '完成';
    if (r.how !== 'saved') setTimeout(() => window.macShell.closeFeedback(), 1800);
  } else {
    setStatus((r && r.error) || '没发出去，再试一次', 'bad');
    syncSend();
  }
});
