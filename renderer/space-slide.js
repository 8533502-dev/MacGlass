// 全屏窗口之间左右滑动切换的过场：主进程发来两张截图（当前 / 目标）和方向，播完告诉主进程
const from = document.getElementById('from');
const to = document.getElementById('to');
const GAP = 24; // 两屏中间的缝（px）

function img(el, url) {
  el.style.backgroundImage = url ? `url("${String(url).replace(/"/g, '%22')}")` : 'none';
}
function load(url) {
  return new Promise((resolve) => {
    if (!url) { resolve(); return; }
    const i = new Image();
    i.onload = i.onerror = () => resolve();
    i.src = url;
    setTimeout(resolve, 250); // 最多等 0.25 秒
  });
}
function frame() { return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); }
function set(el, cls, x) {
  el.className = 'pane' + (cls ? ' ' + cls : '');
  el.style.transform = `translate3d(${x}px, 0, 0)`;
}

window.macShell.onSpaceSlide(async (m) => {
  const W = window.innerWidth + GAP;
  const dir = m.dir > 0 ? 1 : -1; // 1 = 去右边那个
  await Promise.all([load(m.from), load(m.to)]);
  img(from, m.from);
  img(to, m.to);
  set(from, '', 0);
  set(to, '', dir * W);
  to.style.visibility = m.to ? 'visible' : 'hidden';
  await frame();
  window.macShell.spaceSlideShown();
  await frame(); // 等主进程把窗口挪上来盖住屏幕
  if (!m.to) {
    // 到头了：往那边拽一点再弹回来（和 macOS 一样）
    set(from, 'bounce', -dir * 70);
    await new Promise((r) => setTimeout(r, 170));
    set(from, 'back', 0);
    await new Promise((r) => setTimeout(r, 330));
  } else {
    set(from, 'run', -dir * W);
    set(to, 'run', 0);
    await new Promise((r) => setTimeout(r, 470));
  }
  window.macShell.spaceSlideDone();
});
