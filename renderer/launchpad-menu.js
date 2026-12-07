// 启动台右键菜单（在 launchpad.js 之后加载，用它的全局函数）。
// 交互照 macOS：右键按下就出菜单；按住拖到某一项松开就选它；点菜单外面只收起菜单、不触发别的；Esc 先收菜单。
// 应用：打开 / 在程序坞中保留 / 在资源管理器中显示 / 编辑启动台 / 从启动台隐藏 / 卸载…
(() => {
  const menu = document.createElement('div');
  menu.id = 'lp-ctx';
  menu.className = 'lp-menu';
  const sub = document.createElement('div');
  sub.id = 'lp-ctx-sub';
  sub.className = 'lp-menu';
  document.body.appendChild(menu);
  document.body.appendChild(sub);

  let open = false;
  let openedAt = 0;
  let downX = 0;
  let downY = 0;
  let swallowClick = false;
  let pinnedList = [];

  const norm = (p) => String(p || '').toLowerCase();
  async function refreshPinned() {
    try {
      const st = await window.macShell.getState();
      pinnedList = (st && st.pinnedApps) || [];
    } catch { }
  }
  refreshPinned();
  if (window.macShell.onStateUpdate) window.macShell.onStateUpdate((st) => { pinnedList = (st && st.pinnedApps) || []; });

  // 程序坞里固定的可能是快捷方式也可能是 exe（从程序坞右键「在程序坞中保留」的是 exe）：路径或名字对上都算
  function pinnedOf(app) {
    const t = norm(app.path || app.target);
    const n = norm(app.name).trim();
    return pinnedList.find((p) => norm(p.target) === t || (n && norm(p.name).trim() === n));
  }
  function isPinned(app) { return Boolean(pinnedOf(app)); }
  async function unpin(app) {
    const p = pinnedOf(app);
    if (p) { await window.macShell.unpinApp(p.id); showToast(`已从程序坞移除「${app.name}」`); }
  }
  const pathLike = (p) => /^[a-zA-Z]:[\\/]|^\\\\/.test(String(p || ''));

  function appItems(app) {
    const items = [{ label: '打开', run: () => launchApp(app) }, { sep: true }];
    const pinned = isPinned(app);
    items.push({ label: '在程序坞中保留', checked: pinned, run: () => (pinned ? unpin(app) : pinToDock(app)) });
    const p = app.path || app.target;
    if (pathLike(p)) items.push({ label: '在资源管理器中显示', run: () => { window.macShell.revealInExplorer(p); closeLaunchpad(); } });
    items.push({ sep: true });
    if (isLpHidden(app)) items.push({ label: '在启动台中显示', run: () => { setLpHidden(app, false); showToast(`「${app.name}」已放回启动台`); } });
    else {
      if (editAllowed()) items.push({ label: '编辑启动台', run: () => enterEdit() });
      items.push({ label: '从启动台隐藏', run: () => { setLpHidden(app, true); showToast(`已隐藏「${app.name}」，搜索还能找到它`); } });
    }
    if (app.kind === 'app' && p) {
      items.push({ sep: true });
      items.push({
        label: '卸载…',
        run: async () => {
          const r = await window.macShell.uninstallApp(p, app.name).catch(() => null);
          if (r && r.how === 'settings') showToast('已打开 Windows「已安装的应用」，在那里卸载');
          closeLaunchpad();
        },
      });
    }
    return items;
  }
  function folderItems(entry, card) {
    const items = [{ label: '打开', run: () => card.click() }];
    if (editAllowed()) items.push({ sep: true }, { label: '编辑启动台', run: () => enterEdit() });
    return items;
  }
  function backgroundItems() {
    const items = [];
    if (editAllowed()) items.push({ label: edit.on ? '完成编辑' : '编辑启动台', run: () => (edit.on ? exitEdit() : enterEdit()) });
    const hidden = installedApps.filter((a) => isLpHidden(a));
    if (hidden.length) {
      if (items.length) items.push({ sep: true });
      items.push({
        label: `已隐藏的应用（${hidden.length}）`,
        sub: hidden.slice(0, 40).map((a) => ({ label: a.name, run: () => { setLpHidden(a, false); showToast(`「${a.name}」已放回启动台`); } })),
      });
    }
    return items;
  }

  function build(container, items, isSub) {
    container.innerHTML = '';
    for (const it of items) {
      if (it.sep) { const s = document.createElement('div'); s.className = 'lp-menu-sep'; container.appendChild(s); continue; }
      const row = document.createElement('div');
      row.className = 'lp-menu-item' + (it.disabled ? ' disabled' : '');
      row.textContent = it.label;
      if (it.checked) { const c = document.createElement('span'); c.className = 'lp-menu-check'; c.textContent = '✓'; row.appendChild(c); }
      if (it.sub) {
        const a = document.createElement('span');
        a.className = 'lp-menu-arrow';
        a.innerHTML = '<svg width="7" height="11" viewBox="0 0 7 11"><path d="M1.2 1.2 5.6 5.5 1.2 9.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        row.appendChild(a);
        row._sub = it.sub;
        row.addEventListener('mouseenter', () => openSub(row, it.sub));
      } else {
        row._run = it.run;
        if (!isSub) row.addEventListener('mouseenter', closeSub);
      }
      container.appendChild(row);
    }
  }
  function place(el, x, y) {
    el.style.left = '0px';
    el.style.top = '0px';
    el.classList.add('visible');
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    // macOS：菜单左上角在指针处；右边 / 下边放不下就翻到另一边
    const left = x + w + 6 > window.innerWidth ? Math.max(6, x - w) : x;
    const top = y + h + 6 > window.innerHeight ? Math.max(6, y - h) : y;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }
  function openSub(row, items) {
    closeSub();
    row.classList.add('hot');
    build(sub, items, true);
    const rr = row.getBoundingClientRect();
    sub.style.left = '0px';
    sub.style.top = '0px';
    sub.classList.add('visible');
    const w = sub.offsetWidth;
    const h = sub.offsetHeight;
    const left = rr.right + 2 + w > window.innerWidth - 6 ? rr.left - w - 2 : rr.right + 2;
    const top = Math.max(6, Math.min(rr.top - 5, window.innerHeight - h - 6));
    sub.style.left = `${Math.round(left)}px`;
    sub.style.top = `${Math.round(top)}px`;
  }
  function closeSub() {
    sub.classList.remove('visible');
    menu.querySelectorAll('.lp-menu-item.hot').forEach((r) => r.classList.remove('hot'));
  }
  function show(items, x, y) {
    if (!items.length) return;
    build(menu, items, false);
    closeSub();
    place(menu, x, y);
    open = true;
    openedAt = performance.now();
    downX = x;
    downY = y;
  }
  function hide() {
    if (!open) return;
    open = false;
    menu.classList.remove('visible');
    closeSub();
  }
  function choose(row) {
    if (!row || row.classList.contains('disabled')) return false;
    if (row._sub) { openSub(row, row._sub); return false; }
    const run = row._run;
    hide();
    if (run) setTimeout(run, 0);
    return true;
  }
  window.__lpMenu = { hide, isOpen: () => open };

  // 右键按下：出菜单（和 macOS 一样不等松开）
  document.addEventListener('mousedown', (e) => {
    const inMenu = e.target.closest('.lp-menu');
    if (open && !inMenu) {
      // 点菜单外面：只收菜单；仅左键关闭时吞掉紧随其后的 click，右键直接换开新菜单时不留脏标志
      hide();
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.button === 0) swallowClick = true;
      if (e.button !== 2) return;
    }
    if (inMenu) { e.stopImmediatePropagation(); return; } // 菜单里按下：不让启动台当成拖动翻页 / 长按
    if (e.button !== 2) return;
    if (closing || e.target.closest('.lp-search-wrap')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const card = e.target.closest('.lp-app');
    const entry = card && card._entry;
    let items;
    if (entry && entry.isFolder) items = folderItems(entry, card);
    else if (entry) items = appItems(entry);
    else items = backgroundItems();
    show(items, e.clientX, e.clientY);
  }, true);
  // 按住拖到某一项松开：选它（刚按下就松开、没怎么动不算，免得右键一点就选中第一项）
  document.addEventListener('mouseup', (e) => {
    if (!open) return;
    const row = e.target.closest('.lp-menu-item');
    if (e.button === 2) {
      const held = performance.now() - openedAt > 320 || Math.hypot(e.clientX - downX, e.clientY - downY) > 6;
      if (row && held) choose(row);
      return;
    }
    if (e.button === 0 && row) { e.stopPropagation(); choose(row); }
  }, true);
  document.addEventListener('click', (e) => {
    if (swallowClick) { swallowClick = false; e.stopImmediatePropagation(); e.preventDefault(); return; }
    if (e.target.closest('.lp-menu')) { e.stopImmediatePropagation(); }
  }, true);
  document.addEventListener('contextmenu', (e) => e.preventDefault(), true);
  document.addEventListener('keydown', (e) => {
    if (!open) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); hide(); }
  }, true);
  window.addEventListener('blur', hide);
  document.addEventListener('wheel', () => hide(), { passive: true, capture: true });
})();
