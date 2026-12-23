// 独立桌面贴纸窗口渲染脚本（支持透明调节、点击直达外链、子步骤勾选与双击进入完整编辑窗）
(() => {
  const params = new URLSearchParams(window.location.search);
  const taskID = params.get('taskID') || '';
  const stageEl = document.getElementById('stickerStage');

  let currentItem = null;
  let opacity = 0.96;

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function applyTheme(mode) {
    const isLight =
      mode === 'light' ||
      (mode === 'system' && Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches));
    document.documentElement.dataset.theme = isLight ? 'light' : 'dark';
  }

  function render() {
    if (!currentItem) {
      stageEl.innerHTML = '<div class="sticker-card sticker-drag-area"><div class="sticker-title">便签已删除</div></div>';
      return;
    }
    const item = currentItem;
    const urls = window.ClipLineExtras ? window.ClipLineExtras.extractUrls([item.body, ...(item.checklist || []).map((s) => s.text)]) : [];
    const linksHtml =
      urls.length > 0
        ? `<div class="link-pills">${urls
            .slice(0, 2)
            .map(
              (u) =>
                `<button class="link-pill" data-open-url="${escapeHtml(u)}" data-no-drag="1" title="${escapeHtml(u)}">🔗 ${escapeHtml(
                  window.ClipLineExtras.shortUrlLabel(u)
                )}</button>`
            )
            .join('')}</div>`
        : '';

    const stepsHtml =
      item.checklist && item.checklist.length > 0
        ? `<div class="sticker-steps">${item.checklist
            .map(
              (s) =>
                `<button class="card-check-row" data-toggle-step="${s.id}" data-no-drag="1">
                   <span style="color:${s.isDone ? '#3dc270' : '#9ca3af'}">${s.isDone ? '●' : '○'}</span>
                   <span class="card-check-text ${s.isDone ? 'done' : ''}">${escapeHtml(s.text)}</span>
                 </button>`
            )
            .join('')}</div>`
        : '';

    stageEl.innerHTML = `
      <button class="clothespin" data-priority="${item.priority}" data-sticker-action="cycle-priority" data-no-drag="1" title="点击切换优先级" style="position:absolute;top:2px;left:50%;transform:translateX(-50%);z-index:5"></button>
      <div class="sticker-card sticker-drag-area" style="--sticker-opacity:${opacity}">
        <div class="sticker-head">
          <div class="sticker-title">${escapeHtml(item.title || '桌面贴纸')}</div>
          <div class="sticker-ctrls" data-no-drag="1">
            <button class="sticker-btn" data-sticker-action="op-down" title="降低透明度">−</button>
            <button class="sticker-btn" data-sticker-action="op-up" title="提高透明度">+</button>
            <button class="sticker-btn" data-sticker-action="open-detail" title="打开完整编辑窗">✎</button>
            <button class="sticker-btn close" data-sticker-action="close" title="收起贴纸（不删除任务）">×</button>
          </div>
        </div>
        ${item.imagePath ? `<img class="sticker-img" src="${escapeHtml(item.imagePath)}" alt="" draggable="false" />` : ''}
        ${item.body ? `<div class="sticker-body">${escapeHtml(item.body)}</div>` : ''}
        ${linksHtml}
        ${stepsHtml}
      </div>
    `;
  }

  stageEl.addEventListener('click', async (e) => {
    const urlBtn = e.target.closest('[data-open-url]');
    if (urlBtn) {
      await window.clipline.openExternalUrl(urlBtn.dataset.openUrl);
      return;
    }
    const stepBtn = e.target.closest('[data-toggle-step]');
    if (stepBtn && currentItem) {
      await window.clipline.toggleChecklistItem(currentItem.id, stepBtn.dataset.toggleStep);
      return;
    }
    const act = e.target.closest('[data-sticker-action]')?.dataset.stickerAction;
    if (!act) return;
    if (act === 'cycle-priority' && currentItem) {
      await window.clipline.cyclePriority(currentItem.id);
    } else if (act === 'op-down') {
      opacity = Math.max(0.35, Number((opacity - 0.15).toFixed(2)));
      render();
    } else if (act === 'op-up') {
      opacity = Math.min(1, Number((opacity + 0.15).toFixed(2)));
      render();
    } else if (act === 'open-detail') {
      await window.clipline.openNoteWindow(taskID);
    } else if (act === 'close') {
      window.clipline.closeStickyNote(taskID);
    }
  });

  // 支持按住 Ctrl + 滚轮微调贴纸透明度，双击卡片直达完整编辑窗
  stageEl.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      opacity = Math.min(1, Math.max(0.35, Number((opacity + (e.deltaY < 0 ? 0.08 : -0.08)).toFixed(2))));
      render();
    },
    { passive: false }
  );

  stageEl.addEventListener('dblclick', (e) => {
    if (e.target.closest('button')) return;
    window.clipline.openNoteWindow(taskID);
  });

  function applySnapshot(snapshot) {
    applyTheme(snapshot?.settings?.themeMode);
    currentItem = snapshot?.items?.find((it) => it.id === taskID) || null;
    render();
  }

  window.clipline.onStateUpdate(({ snapshot }) => applySnapshot(snapshot));
  window.clipline.getState().then(({ snapshot }) => applySnapshot(snapshot));
})();
