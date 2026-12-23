// 隐藏态可爱桌面小挂件「小木夹团子」渲染脚本：实时同步待办计数/优先级配色，支持点击展开、拖动换位与右键菜单
(() => {
  const stageEl = document.getElementById('hintStage');
  const pinEl = document.getElementById('miniPin');
  const bodyEl = document.getElementById('beanBody');
  const badgeEl = document.getElementById('hintBadge');

  // 拖动判定状态（区分为点击展开还是鼠标拖动换位）
  let pointerDown = false;
  let dragged = false;
  let lastScreenX = 0;
  let lastScreenY = 0;

  /**
   * 根据最新任务快照更新小木夹颜色、到期警示边框与待办数量角标
   */
  function applySnapshot(snapshot) {
    if (!snapshot) return;
    // 同步桌面小挂件深浅色主题（浅色便利贴模式呈现奶油暖色团子）
    const mode = snapshot.settings?.themeMode || 'dark';
    const isLight =
      mode === 'light' ||
      (mode === 'system' && Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches));
    document.body.classList.toggle('theme-light', isLight);

    const actives = (snapshot.items || []).filter((it) => !it.isCompleted);
    let topPriority = 'normal';
    if (actives.some((it) => it.priority === 'urgent')) {
      topPriority = 'urgent';
    } else if (actives.some((it) => it.priority === 'medium')) {
      topPriority = 'medium';
    }
    const hasDue = actives.some((it) => it.isReminderDue);
    const count = actives.length;

    pinEl.dataset.priority = topPriority;
    bodyEl.classList.toggle('due', hasDue);
    badgeEl.classList.toggle('visible', count > 0 || hasDue);
    badgeEl.classList.toggle('due', hasDue);
    badgeEl.textContent = hasDue ? '!' : String(Math.min(count, 99));
    stageEl.title =
      count > 0
        ? `ClipLine（${count} 条待办）· 点击展开，拖动可移动，右键更多`
        : 'ClipLine · 点击展开，拖动可移动，右键更多';
  }

  // 左键按下记录拖动起点并通知主进程锁定屏幕坐标锚点
  stageEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    pointerDown = true;
    dragged = false;
    lastScreenX = e.screenX;
    lastScreenY = e.screenY;
    window.clipline.startHintDrag();
    stageEl.setPointerCapture(e.pointerId);
  });

  // 位移超过 4px 进入拖动模式，由主进程按屏幕绝对光标坐标 1:1 跟手移动
  stageEl.addEventListener('pointermove', (e) => {
    if (!pointerDown) return;
    const dx = e.screenX - lastScreenX;
    const dy = e.screenY - lastScreenY;
    if (!dragged && Math.hypot(dx, dy) > 4) {
      dragged = true;
      stageEl.classList.add('dragging');
    }
    if (dragged) {
      window.clipline.moveHintDrag();
    }
  });

  // 松手时清理拖动锚点；若未发生拖动则直接展开便签栏
  stageEl.addEventListener('pointerup', (e) => {
    if (!pointerDown) return;
    pointerDown = false;
    stageEl.classList.remove('dragging');
    window.clipline.endHintDrag();
    try {
      stageEl.releasePointerCapture(e.pointerId);
    } catch {
      // 忽略释放捕获异常
    }
    if (!dragged) {
      window.clipline.openBarFromHint();
    }
    dragged = false;
  });

  // 右键弹出快捷操作菜单（打开便签栏 / 新建 / 切换位置 / 隐藏小挂件）
  stageEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    window.clipline.openHintMenu();
  });

  // 每 3.6 秒自然眨眼一次，增强可爱陪伴感
  setInterval(() => {
    bodyEl.classList.add('blinking');
    setTimeout(() => bodyEl.classList.remove('blinking'), 130);
  }, 3600);

  // 订阅主进程状态更新并拉取首屏快照
  window.clipline.onStateUpdate(({ snapshot }) => applySnapshot(snapshot));
  window.clipline.getState().then(({ snapshot }) => applySnapshot(snapshot));
})();
