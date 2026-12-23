// 独立便签详情编辑窗口渲染脚本：复刻 NoteDetailWindowView（置顶开关、实时保存、子步骤百分比、图片与提醒）
(() => {
  // 从 URL 查询参数获取当前窗口绑定的便签 ID
  const params = new URLSearchParams(window.location.search);
  const taskID = params.get('taskID') || '';

  const PRIORITY_META = {
    normal: { label: '普通', color: 'rgb(199, 156, 110)' },
    medium: { label: '重要', color: 'rgb(235, 153, 56)' },
    urgent: { label: '紧急', color: 'rgb(227, 79, 74)' }
  };

  // 内联 SVG 图标集合
  const ICONS = {
    pinFill: '<svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor"><path d="M9.8 2.2l4 4-1.4 1.4-1.2-.3-2.5 2.5.4 2.2-1.2 1.2-2.2-2.2-3.2 3.2-.9-.9 3.2-3.2L2.6 7.9l1.2-1.2 2.2.4 2.5-2.5-.3-1.2 1.6-1.2z"/></svg>',
    pinOff: '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M9.8 2.4l3.8 3.8-1.4 1.4-1.2-.3-2.5 2.5.4 2.1-1.2 1.2-2.2-2.2-3 3M2.5 2.5l11 11" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
    minus: '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M3.5 8h9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    close: '<svg width="10" height="10" viewBox="0 0 16 16" fill="none"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    plusCircle: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.3"/><path d="M8 5.2v5.6M5.2 8h5.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
    circle: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.4"/></svg>',
    circleHalf: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.8" stroke="currentColor" stroke-width="1.4"/><path d="M8 2.2a5.8 5.8 0 0 0 0 11.6V2.2z" fill="currentColor"/></svg>',
    circleCheck: '<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor"><circle cx="8" cy="8" r="6.5"/><path d="M5 8.1l2 2.1 4-4.2" stroke="#181b21" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    check: '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M3.2 8.2l3.1 3.2 6.5-6.6" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    save: '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M8 2.5v7.5m0 0l-2.8-2.8M8 10l2.8-2.8M3 12.8h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    // 子步骤拖拽排序手柄图标
    grip: '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M3 4.8h10M3 8h10M3 11.2h10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>'
  };

  // 页面状态
  const state = {
    item: null,
    titleDraft: '',
    bodyDraft: '',
    newStepDraft: '',
    initialized: false,
    isFloating: true,
    // 弹窗：{ type: 'reminder' | 'step-progress', stepID?, anchorRect? }
    popover: null,
    reminderDraft: {
      mode: 'countdown',
      customValue: '1',
      customUnit: 1440,
      exactDateValue: ''
    },
    // 子步骤上下拖拽排序实时状态
    stepDrag: {
      active: false,
      stepID: null,
      startY: 0,
      accumulatedShift: 0,
      visualOffsetY: 0,
      justDragged: false
    },
    toastTimer: null
  };

  const rootEl = document.getElementById('detailRoot');
  const popoverHostEl = document.getElementById('popoverHost');
  const toastEl = document.getElementById('toast');

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // 将本地路径或自定义协议 URL 转为 <img> 可加载地址（兼容 Tauri clipimg 与 Electron file://）
  function toFileUrl(filePath) {
    if (!filePath) return '';
    if (/^(https?:|data:|clipimg:|asset:)/i.test(filePath)) return filePath;
    const normalized = filePath.replace(/\\/g, '/');
    return encodeURI(normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`);
  }

  function toDateTimeLocalValue(dateObj) {
    const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  /**
   * 展示详情窗底部轻提示
   */
  function showToast(message) {
    if (!message) return;
    toastEl.textContent = message;
    toastEl.style.bottom = '54px';
    toastEl.classList.add('visible');
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      toastEl.classList.remove('visible');
    }, 2000);
  }

  // 提醒重复周期文案配置
  const REPEAT_OPTIONS = [
    { value: 'none', label: '不重复' },
    { value: 'daily', label: '每天' },
    { value: 'weekdays', label: '工作日' }
  ];

  // 外观主题同步（支持深色毛玻璃 / 浅色便利贴 / 跟随系统）
  const systemLightMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  function applyTheme(themeMode) {
    const mode = themeMode || state.themeMode || 'dark';
    state.themeMode = mode;
    const isLight = mode === 'light' || (mode === 'system' && Boolean(systemLightMedia?.matches));
    document.documentElement.dataset.theme = isLight ? 'light' : 'dark';
  }
  if (systemLightMedia) {
    systemLightMedia.addEventListener('change', () => applyTheme());
  }

  /**
   * 同步输入框内容回写存储并短暂提示「已自动保存」
   */
  let saveDebounce = null;
  let autoSavedTimer = null;
  function flashAutoSaved() {
    state.autoSaved = true;
    const el = document.getElementById('autoSavedBadge');
    if (el) el.classList.add('visible');
    if (autoSavedTimer) clearTimeout(autoSavedTimer);
    autoSavedTimer = setTimeout(() => {
      state.autoSaved = false;
      const badge = document.getElementById('autoSavedBadge');
      if (badge) badge.classList.remove('visible');
    }, 1800);
  }

  function scheduleAutoSave() {
    if (!state.item) return;
    if (saveDebounce) clearTimeout(saveDebounce);
    saveDebounce = setTimeout(async () => {
      await window.clipline.updateTask(taskID, state.titleDraft, state.bodyDraft);
      flashAutoSaved();
    }, 180);
  }

  /**
   * 关窗前兜底刷新所有未提交的标题、正文、编辑中子步骤与新增子步骤草稿
   */
  async function flushPendingEdits() {
    if (!state.item) return;
    if (saveDebounce) {
      clearTimeout(saveDebounce);
      saveDebounce = null;
    }
    if (state.editingStepId) {
      const editText = (state.editingStepText || '').trim();
      const stepId = state.editingStepId;
      state.editingStepId = null;
      if (editText) {
        await window.clipline.updateChecklistItemText(taskID, stepId, editText);
      }
    }
    if (state.newStepDraft.trim()) {
      const raw = state.newStepDraft;
      state.newStepDraft = '';
      await window.clipline.addChecklistItem(taskID, raw);
    }
    await window.clipline.updateTask(taskID, state.titleDraft, state.bodyDraft);
  }

  /**
   * 显式保存当前标题、正文及尚未回车的子步骤并关闭窗口（Ctrl+S）
   */
  async function saveAndClose() {
    if (!state.item) return;
    await flushPendingEdits();
    window.clipline.showToast('已保存便签');
    window.clipline.detailClose(taskID);
  }

  /**
   * 关闭当前弹窗
   */
  function closePopover() {
    state.popover = null;
    popoverHostEl.innerHTML = '';
  }

  /**
   * 渲染子步骤百分比下拉或提醒设置弹窗
   */
  function renderPopover() {
    if (!state.popover || !state.item) {
      popoverHostEl.innerHTML = '';
      return;
    }

    if (state.popover.type === 'step-progress') {
      const step = (state.item.checklist || []).find((s) => s.id === state.popover.stepID);
      if (!step) {
        closePopover();
        return;
      }
      const rect = state.popover.anchorRect || { left: 260, bottom: 200 };
      const left = Math.min(Math.max(8, rect.left - 34), window.innerWidth - 110);
      const top = Math.min(Math.max(8, rect.bottom + 4), window.innerHeight - 250);
      const pcts = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

      popoverHostEl.innerHTML = `
        <div class="popover-backdrop" data-close-popover="1"></div>
        <div class="popover-panel context-menu" style="min-width:96px;max-height:240px;overflow-y:auto;left:${left}px;top:${top}px">
          ${pcts
            .map(
              (pct) => `
              <button class="context-menu-item" data-set-step-pct="${pct}">
                <span style="width:12px;display:inline-flex">${step.progress === pct ? ICONS.check : ''}</span>
                <span style="font-family:var(--font-mono)">${pct}%</span>
              </button>
            `
            )
            .join('')}
        </div>
      `;
      return;
    }

    if (state.popover.type === 'reminder') {
      const d = state.reminderDraft;
      const rect = state.popover.anchorRect || { left: 160, top: 320 };
      const width = 304;
      const height = 240;
      const left = Math.min(Math.max(8, rect.left - 40), window.innerWidth - width - 10);
      const top = Math.max(10, rect.top - height - 8);

      popoverHostEl.innerHTML = `
        <div class="popover-backdrop" data-close-popover="1"></div>
        <div class="popover-panel" style="width:${width}px;left:${left}px;top:${top}px">
          ${
            state.item.reminderAt
              ? `
                <div class="repeat-row" style="margin-bottom:8px">
                  <span class="repeat-label">推迟</span>
                  <button class="small-btn" data-rem-snooze="10">+10分</button>
                  <button class="small-btn" data-rem-snooze="30">+30分</button>
                  <button class="small-btn" data-rem-snooze="60">+1小时</button>
                </div>
              `
              : ''
          }
          <div class="repeat-row" style="margin-bottom:8px">
            <span class="repeat-label">重复</span>
            <div class="segmented" style="flex:1">
              ${REPEAT_OPTIONS.map(
                (r) =>
                  `<button class="${(d.repeatRule || 'none') === r.value ? 'active' : ''}" data-rem-repeat="${r.value}">${r.label}</button>`
              ).join('')}
            </div>
          </div>
          <div class="segmented" style="margin-bottom:9px">
            <button class="${d.mode === 'countdown' ? 'active' : ''}" data-rem-mode="countdown">倒计时</button>
            <button class="${d.mode === 'exact' ? 'active' : ''}" data-rem-mode="exact">指定时间</button>
          </div>
          ${
            d.mode === 'countdown'
              ? `
                <div class="preset-row" style="margin-bottom:9px">
                  ${[
                    ['15分', 15],
                    ['30分', 30],
                    ['1小时', 60],
                    ['1天', 1440],
                    ['3天', 4320]
                  ]
                    .map(([lbl, mins]) => `<button class="small-btn" data-rem-preset="${mins}">${lbl}</button>`)
                    .join('')}
                </div>
                <div class="custom-reminder-row">
                  <input id="detailRemVal" class="dark-input" type="number" min="1" style="width:62px" value="${escapeHtml(d.customValue)}" />
                  <select id="detailRemUnit" class="dark-select">
                    <option value="1" ${d.customUnit === 1 ? 'selected' : ''}>分钟</option>
                    <option value="60" ${d.customUnit === 60 ? 'selected' : ''}>小时</option>
                    <option value="1440" ${d.customUnit === 1440 ? 'selected' : ''}>天</option>
                  </select>
                  <button class="small-btn primary" data-rem-apply-custom="1">设定</button>
                  ${state.item.reminderAt ? '<button class="small-btn" data-rem-clear="1">清除</button>' : ''}
                </div>
              `
              : `
                <input id="detailRemExact" class="dark-input" type="datetime-local" style="width:100%;margin-bottom:9px" value="${escapeHtml(d.exactDateValue)}" />
                <div class="custom-reminder-row" style="justify-content:flex-end">
                  ${state.item.reminderAt ? '<button class="small-btn" data-rem-clear="1">清除</button>' : ''}
                  <button class="small-btn primary" data-rem-apply-exact="1">设定此时间</button>
                </div>
              `
          }
        </div>
      `;
    }
  }

  /**
   * 渲染独立详情窗主结构（保留输入框光标焦点避免打字跳动）
   */
  function render() {
    const item = state.item;
    if (!item) {
      rootEl.innerHTML = '<div class="detail-empty">便签已删除</div>';
      return;
    }

    // 记录当前聚焦控件与选区，重绘后无感恢复
    const activeId = document.activeElement?.id || '';
    const selStart = typeof document.activeElement?.selectionStart === 'number' ? document.activeElement.selectionStart : null;
    const selEnd = typeof document.activeElement?.selectionEnd === 'number' ? document.activeElement.selectionEnd : null;

    const pri = PRIORITY_META[item.priority] || PRIORITY_META.normal;
    const isAllDone = item.checklistProgressPercent === 100;

    const checklistItemsHtml = (item.checklist || [])
      .map((step) => {
        const inProgress = step.progress > 0 && step.progress < 100;
        const icon = step.isDone ? ICONS.circleCheck : inProgress ? ICONS.circleHalf : ICONS.circle;
        const iconColor = step.isDone
          ? 'rgb(87, 217, 133)'
          : inProgress
          ? 'rgb(245, 184, 71)'
          : 'rgba(255, 255, 255, 0.45)';
        const pctClass = step.isDone ? 'done' : inProgress ? 'in-progress' : '';

        const isDraggingStep = state.stepDrag.active && state.stepDrag.stepID === step.id;
        const isEditingStep = state.editingStepId === step.id;
        const dragStyle = isDraggingStep ? `style="--step-drag-y:${state.stepDrag.visualOffsetY}px"` : '';

        return `
          <div class="checklist-step ${isDraggingStep ? 'dragging' : ''}" data-step-item="${step.id}" ${dragStyle}>
            <div class="checklist-step-row">
              <span class="step-grip" title="上下拖动调整子步骤顺序">${ICONS.grip}</span>
              <button data-toggle-step="${step.id}" style="color:${iconColor};display:inline-flex">${icon}</button>
              ${
                isEditingStep
                  ? `<input id="stepInlineEdit" class="step-inline-edit" data-edit-step-id="${step.id}" value="${escapeHtml(state.editingStepText || '')}" />`
                  : `<div class="checklist-step-text ${step.isDone ? 'done' : ''}" data-dblclick-step="${step.id}" title="双击可原地改字">${escapeHtml(step.text)}</div>`
              }
              <button class="step-pct-btn ${pctClass}" data-open-step-pct="${step.id}" title="点击设置该子步骤完成百分比">${step.progress}%</button>
              <button data-del-step="${step.id}" class="step-del-btn" title="删除步骤">${ICONS.close}</button>
            </div>
            ${
              inProgress
                ? `<div class="step-mini-track"><div class="step-mini-fill" style="width:${step.progress}%"></div></div>`
                : ''
            }
          </div>
        `;
      })
      .join('');

    rootEl.innerHTML = `
      <div class="detail-header">
        <button class="pill-btn" data-detail-action="cycle-priority" title="点击切换优先级">
          <span class="priority-dot" style="background:${pri.color}"></span>
          <span>${pri.label}</span>
        </button>
        ${
          item.reminderText
            ? `<span class="reminder-badge-group">
                 <span class="reminder-badge ${item.isReminderDue ? 'due' : ''}" style="font-size:10.5px;padding:3.5px 8px" title="${
                   item.reminderExactTimeText ? `提醒时间：${escapeHtml(item.reminderExactTimeText)}` : ''
                 }">${escapeHtml(item.reminderText)}</span>
                 ${
                   item.isReminderDue && !item.isCompleted
                     ? `<button class="snooze-pill" data-detail-snooze="10">+10分</button><button class="snooze-pill" data-detail-snooze="60">+1h</button>`
                     : ''
                 }
               </span>`
            : ''
        }
        <div class="detail-timestamps">
          <span><em id="autoSavedBadge" class="auto-saved-badge ${state.autoSaved ? 'visible' : ''}">已自动保存 · </em>创建于 ${escapeHtml(item.createdFullTimeText)}</span>
          ${item.completedFullTimeText ? `<span class="done">完成于 ${escapeHtml(item.completedFullTimeText)}</span>` : ''}
        </div>
        <button class="win-ctrl-btn" data-detail-action="open-sticker" title="撕下贴桌面（极简透明贴纸模式）">❐</button>
        <button class="win-ctrl-btn ${state.isFloating ? 'pinned' : ''}" data-detail-action="toggle-float" title="${
      state.isFloating ? '已置顶（点击取消置顶）' : '未置顶（点击保持置顶）'
    }">${state.isFloating ? ICONS.pinFill : ICONS.pinOff}</button>
        <button class="win-ctrl-btn" data-detail-action="minimize" title="最小化">${ICONS.minus}</button>
        <button class="win-ctrl-btn close" data-detail-action="close" title="关闭窗口 (Esc)">${ICONS.close}</button>
      </div>

      <input id="detailTitle" class="detail-title-input" placeholder="无标题便签" value="${escapeHtml(state.titleDraft)}" />
      <div class="detail-divider"></div>

      ${
        item.imagePath
          ? `
            <div class="detail-image-box">
              <img src="${toFileUrl(item.imagePath)}" alt="" />
              <div class="detail-image-actions">
                <button data-detail-action="annotate-img">标注</button>
                <button data-detail-action="copy-img">复制</button>
                <button data-detail-action="replace-img">替换</button>
                <button class="danger" data-detail-action="remove-img">移除</button>
              </div>
            </div>
          `
          : ''
      }

      <textarea id="detailBody" class="detail-body-input" placeholder="写下具体事项、细节或把图片拖到这里...">${escapeHtml(state.bodyDraft)}</textarea>

      ${(() => {
        const urls = window.ClipLineExtras
          ? window.ClipLineExtras.extractUrls([state.bodyDraft, ...(item.checklist || []).map((s) => s.text)])
          : [];
        if (urls.length === 0) return '';
        return `<div class="link-pills">${urls
          .map(
            (u) =>
              `<button class="link-pill" data-open-url="${escapeHtml(u)}" title="浏览器打开：${escapeHtml(u)}">🔗 ${escapeHtml(
                window.ClipLineExtras.shortUrlLabel(u)
              )}</button>`
          )
          .join('')}</div>`;
      })()}

      <div class="checklist-panel">
        <div class="checklist-head">
          <span>子步骤清单</span>
          ${
            item.checklistProgressText
              ? `<span class="progress-text ${isAllDone ? 'all-done' : ''}">${escapeHtml(item.checklistProgressText)}</span>`
              : ''
          }
          <span style="margin-left:auto;font-size:9.5px;opacity:0.6">双击改字 · 拖动排序</span>
        </div>
        ${
          item.checklistProgressRatio !== null && item.checklistProgressRatio !== undefined
            ? `<div class="progress-track"><div class="progress-fill ${isAllDone ? 'all-done' : ''}" style="width:${Math.round(
                item.checklistProgressRatio * 100
              )}%"></div></div>`
            : ''
        }
        ${item.checklist && item.checklist.length > 0 ? `<div class="checklist-items">${checklistItemsHtml}</div>` : ''}
        <div class="checklist-add-box">
          <span class="add-step-icon">${ICONS.plusCircle}</span>
          <textarea id="newStepInput" rows="1" placeholder="添加子步骤（支持多行粘贴），回车确认...">${escapeHtml(state.newStepDraft)}</textarea>
        </div>
      </div>

      <div class="detail-footer">
        <button class="toolbar-pill icon-pill" data-detail-action="paste-img" title="粘贴剪贴板图片">📋</button>
        <button class="toolbar-pill icon-pill" data-detail-action="pick-img" title="选择本地图片">🖼</button>
        <button class="toolbar-pill" id="btnDetailReminder" data-detail-action="open-reminder" style="${
          item.reminderAt ? 'color:rgb(235, 165, 38)' : ''
        }">提醒</button>
        <button class="toolbar-pill icon-pill" data-detail-action="copy-md" title="复制便签进度（Markdown）">📄</button>
        <button class="toolbar-pill" data-detail-action="share-img" title="生成精美木夹子分享图复制到剪贴板">分享图</button>
        <div style="flex:1"></div>
        <button class="toolbar-pill accent" data-detail-action="save-close" title="保存并关闭窗口 (Ctrl+S)">
          ${ICONS.save}
          <span>保存</span>
        </button>
        ${
          !item.isCompleted
            ? `<button class="toolbar-pill success" data-detail-action="complete">
                 ${ICONS.check}
                 <span>完成任务</span>
               </button>`
            : `<button class="toolbar-pill accent" data-detail-action="restore">恢复为待办</button>`
        }
      </div>
    `;

    bindInputs();

    // 恢复输入焦点与光标位置
    if (activeId) {
      const target = document.getElementById(activeId);
      if (target) {
        target.focus();
        if (selStart !== null && typeof target.setSelectionRange === 'function') {
          target.setSelectionRange(selStart, selEnd);
        }
      }
    }
  }

  /**
   * 绑定标题、正文与新增子步骤输入框事件
   */
  function bindInputs() {
    const titleInput = document.getElementById('detailTitle');
    const bodyInput = document.getElementById('detailBody');
    const stepInput = document.getElementById('newStepInput');
    const inlineEdit = document.getElementById('stepInlineEdit');

    if (inlineEdit) {
      inlineEdit.focus();
      inlineEdit.setSelectionRange(inlineEdit.value.length, inlineEdit.value.length);
      const commitInline = async () => {
        const sid = state.editingStepId;
        const val = inlineEdit.value.trim();
        state.editingStepId = null;
        if (sid && val) {
          await window.clipline.updateChecklistItemText(taskID, sid, val);
          flashAutoSaved();
        } else {
          render();
        }
      };
      inlineEdit.addEventListener('input', (e) => {
        state.editingStepText = e.target.value;
      });
      inlineEdit.addEventListener('keydown', async (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          await commitInline();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          state.editingStepId = null;
          render();
        }
      });
      inlineEdit.addEventListener('blur', () => {
        if (state.editingStepId) commitInline();
      });
    }

    if (titleInput) {
      titleInput.addEventListener('input', (e) => {
        state.titleDraft = e.target.value;
        scheduleAutoSave();
      });
    }

    if (bodyInput) {
      bodyInput.addEventListener('input', (e) => {
        state.bodyDraft = e.target.value;
        scheduleAutoSave();
      });
    }

    if (stepInput) {
      // 按内容行数自动撑高新增子步骤输入框（单行保持紧凑，多行粘贴最高展开至 88px）
      const syncStepInputHeight = () => {
        stepInput.style.height = 'auto';
        stepInput.style.height = `${Math.min(stepInput.scrollHeight, 88)}px`;
      };
      syncStepInputHeight();

      stepInput.addEventListener('input', (e) => {
        state.newStepDraft = e.target.value;
        syncStepInputHeight();
      });
      stepInput.addEventListener('keydown', async (e) => {
        // 回车直接按换行拆分为多条子步骤；Shift+Enter 保留换行；输入法组合态不拦截
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          const rawText = state.newStepDraft;
          if (!rawText.trim()) return;
          state.newStepDraft = '';
          await window.clipline.addChecklistItem(taskID, rawText);
        }
      });
    }
  }

  // ==================== 子步骤上下拖拽排序 ====================

  // 暂存按下待触发拖拽的步骤信息（避免与勾选、调百分比、删除按钮冲突）
  let pendingStepDrag = null;

  rootEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !state.item) return;
    if (e.target.closest('button, input, textarea')) return;
    const stepEl = e.target.closest('[data-step-item]');
    if (!stepEl) return;
    pendingStepDrag = {
      stepID: stepEl.dataset.stepItem,
      startY: e.clientY
    };
  });

  window.addEventListener('pointermove', async (e) => {
    if (!pendingStepDrag && !state.stepDrag.active) return;

    if (pendingStepDrag && !state.stepDrag.active) {
      if (Math.abs(e.clientY - pendingStepDrag.startY) < 5) return;
      state.stepDrag.active = true;
      state.stepDrag.stepID = pendingStepDrag.stepID;
      state.stepDrag.startY = pendingStepDrag.startY;
      state.stepDrag.accumulatedShift = 0;
      state.stepDrag.visualOffsetY = 0;
    }

    if (!state.stepDrag.active || !state.item) return;

    const steps = state.item.checklist || [];
    const curIdx = steps.findIndex((s) => s.id === state.stepDrag.stepID);
    if (curIdx < 0) return;

    let visualY = e.clientY - state.stepDrag.startY - state.stepDrag.accumulatedShift;

    // 根据相邻步骤实际渲染高度作为换位阈值，兼容多行折行与进度条高度差异
    const getNeighborHeight = (neighborID) => {
      const el = rootEl.querySelector(`[data-step-item="${neighborID}"]`);
      return (el ? el.getBoundingClientRect().height : 26) + 6;
    };

    if (curIdx + 1 < steps.length) {
      const nextStep = steps[curIdx + 1];
      const threshold = getNeighborHeight(nextStep.id);
      if (visualY > threshold * 0.5) {
        state.stepDrag.accumulatedShift += threshold;
        visualY -= threshold;
        state.stepDrag.visualOffsetY = visualY;
        await window.clipline.moveChecklistItem(taskID, state.stepDrag.stepID, nextStep.id);
        return;
      }
    }

    if (curIdx - 1 >= 0) {
      const prevStep = steps[curIdx - 1];
      const threshold = getNeighborHeight(prevStep.id);
      if (visualY < -threshold * 0.5) {
        state.stepDrag.accumulatedShift -= threshold;
        visualY += threshold;
        state.stepDrag.visualOffsetY = visualY;
        await window.clipline.moveChecklistItem(taskID, state.stepDrag.stepID, prevStep.id);
        return;
      }
    }

    state.stepDrag.visualOffsetY = visualY;
    const draggingEl = rootEl.querySelector(`[data-step-item="${state.stepDrag.stepID}"]`);
    if (draggingEl) {
      draggingEl.classList.add('dragging');
      draggingEl.style.setProperty('--step-drag-y', `${visualY}px`);
    }
  });

  window.addEventListener('pointerup', () => {
    pendingStepDrag = null;
    if (!state.stepDrag.active) return;
    state.stepDrag.active = false;
    state.stepDrag.stepID = null;
    state.stepDrag.accumulatedShift = 0;
    state.stepDrag.visualOffsetY = 0;
    state.stepDrag.justDragged = true;
    setTimeout(() => {
      state.stepDrag.justDragged = false;
    }, 80);
    render();
  });

  // 双击子步骤文字进入原地编辑态
  rootEl.addEventListener('dblclick', (e) => {
    const stepTextEl = e.target.closest('[data-dblclick-step]');
    if (!stepTextEl || !state.item) return;
    const stepId = stepTextEl.dataset.dblclickStep;
    const step = (state.item.checklist || []).find((s) => s.id === stepId);
    if (!step) return;
    state.editingStepId = stepId;
    state.editingStepText = step.text;
    render();
  });

  // ==================== 按钮与弹窗事件委托 ====================

  rootEl.addEventListener('click', async (e) => {
    if (state.stepDrag.justDragged) {
      state.stepDrag.justDragged = false;
      return;
    }
    // 点击正文/子步骤外链胶囊直接用默认浏览器打开
    const urlBtn = e.target.closest('[data-open-url]');
    if (urlBtn) {
      await window.clipline.openExternalUrl(urlBtn.dataset.openUrl);
      return;
    }

    // 顶部到期提醒一键推迟
    const snoozeBtn = e.target.closest('[data-detail-snooze]');
    if (snoozeBtn) {
      await window.clipline.snoozeReminder(taskID, Number(snoozeBtn.dataset.detailSnooze));
      return;
    }
    const toggleStepBtn = e.target.closest('[data-toggle-step]');
    if (toggleStepBtn) {
      await window.clipline.toggleChecklistItem(taskID, toggleStepBtn.dataset.toggleStep);
      return;
    }

    const delStepBtn = e.target.closest('[data-del-step]');
    if (delStepBtn) {
      await window.clipline.deleteChecklistItem(taskID, delStepBtn.dataset.delStep);
      return;
    }

    const pctBtn = e.target.closest('[data-open-step-pct]');
    if (pctBtn) {
      state.popover = {
        type: 'step-progress',
        stepID: pctBtn.dataset.openStepPct,
        anchorRect: pctBtn.getBoundingClientRect()
      };
      renderPopover();
      return;
    }

    const actionBtn = e.target.closest('[data-detail-action]');
    if (!actionBtn) return;
    const action = actionBtn.dataset.detailAction;

    if (action === 'cycle-priority') {
      await window.clipline.cyclePriority(taskID);
    } else if (action === 'toggle-float') {
      state.isFloating = !state.isFloating;
      await window.clipline.detailSetAlwaysOnTop(taskID, state.isFloating);
      render();
    } else if (action === 'minimize') {
      window.clipline.detailMinimize(taskID);
    } else if (action === 'close') {
      await flushPendingEdits();
      window.clipline.detailClose(taskID);
    } else if (action === 'open-sticker') {
      await window.clipline.openStickyNote(taskID);
    } else if (action === 'share-img') {
      if (state.item && window.ClipLineExtras) {
        const isLight = document.documentElement.dataset.theme === 'light';
        const dataUrl = await window.ClipLineExtras.renderShareCardDataUrl(state.item, isLight, toFileUrl);
        await window.clipline.copyImageDataUrl(dataUrl);
      }
    } else if (action === 'annotate-img') {
      openImageAnnotator();
    } else if (action === 'copy-md') {
      await window.clipline.copyTaskMarkdown(taskID);
    } else if (action === 'copy-img') {
      await window.clipline.copyTaskImage(taskID);
    } else if (action === 'replace-img' || action === 'pick-img') {
      await window.clipline.pickImageFromDisk(taskID);
    } else if (action === 'remove-img') {
      await window.clipline.removeImage(taskID);
    } else if (action === 'paste-img') {
      const dataUrl = await window.clipline.readClipboardImage();
      if (dataUrl) {
        await window.clipline.attachImageFromDataUrl(taskID, dataUrl);
      } else {
        showToast('剪贴板里没有图片');
      }
    } else if (action === 'open-reminder') {
      const defaultDate = state.item?.reminderAt
        ? new Date(state.item.reminderAt)
        : new Date(Date.now() + 3600 * 1000);
      const minDate = new Date(Date.now() + 60 * 1000);
      state.reminderDraft.exactDateValue = toDateTimeLocalValue(defaultDate > minDate ? defaultDate : minDate);
      state.reminderDraft.repeatRule = state.item?.reminderRepeat || 'none';
      state.popover = {
        type: 'reminder',
        anchorRect: actionBtn.getBoundingClientRect()
      };
      renderPopover();
    } else if (action === 'save-close') {
      await saveAndClose();
    } else if (action === 'complete') {
      await window.clipline.completeTask(taskID);
      window.clipline.detailClose(taskID);
    } else if (action === 'restore') {
      await window.clipline.restoreTask(taskID);
    }
  });

  popoverHostEl.addEventListener('click', async (e) => {
    if (e.target.closest('[data-close-popover]')) {
      closePopover();
      return;
    }

    const pctItem = e.target.closest('[data-set-step-pct]');
    if (pctItem && state.popover?.stepID) {
      await window.clipline.setChecklistItemProgress(
        taskID,
        state.popover.stepID,
        Number(pctItem.dataset.setStepPct)
      );
      closePopover();
      return;
    }

    const remSnooze = e.target.closest('[data-rem-snooze]');
    if (remSnooze) {
      await window.clipline.snoozeReminder(taskID, Number(remSnooze.dataset.remSnooze));
      closePopover();
      return;
    }

    const remRepeat = e.target.closest('[data-rem-repeat]');
    if (remRepeat) {
      state.reminderDraft.repeatRule = remRepeat.dataset.remRepeat;
      renderPopover();
      return;
    }

    const remMode = e.target.closest('[data-rem-mode]');
    if (remMode) {
      state.reminderDraft.mode = remMode.dataset.remMode;
      renderPopover();
      return;
    }

    const remPreset = e.target.closest('[data-rem-preset]');
    if (remPreset) {
      await window.clipline.setReminderMinutes(
        taskID,
        Number(remPreset.dataset.remPreset),
        state.reminderDraft.repeatRule || 'none'
      );
      closePopover();
      return;
    }

    if (e.target.closest('[data-rem-clear]')) {
      await window.clipline.setReminderDate(taskID, null);
      closePopover();
      return;
    }

    if (e.target.closest('[data-rem-apply-custom]')) {
      const val = parseInt(document.getElementById('detailRemVal')?.value || '', 10);
      const unit = parseInt(document.getElementById('detailRemUnit')?.value || '1440', 10);
      if (val > 0) {
        state.reminderDraft.customValue = String(val);
        state.reminderDraft.customUnit = unit;
        await window.clipline.setReminderMinutes(taskID, val * unit, state.reminderDraft.repeatRule || 'none');
        closePopover();
      }
      return;
    }

    if (e.target.closest('[data-rem-apply-exact]')) {
      const raw = document.getElementById('detailRemExact')?.value;
      if (raw) {
        const parsed = new Date(raw);
        if (!Number.isNaN(parsed.getTime())) {
          await window.clipline.setReminderDate(
            taskID,
            parsed.toISOString(),
            state.reminderDraft.repeatRule || 'none'
          );
          closePopover();
        }
      }
    }
  });

  // ==================== 内置截图极简标注器（红框 / 箭头 / 马赛克 + 撤销） ====================

  /**
   * 打开覆盖在详情窗上的截图 Canvas 标注浮层，保存后覆盖原便签图片
   */
  function openImageAnnotator() {
    if (!state.item?.imagePath) return;
    const imgSrc = toFileUrl(state.item.imagePath);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      let tool = 'rect';
      const shapes = [];
      let drawing = null;

      popoverHostEl.innerHTML = `
        <div class="annotator-backdrop">
          <div class="annotator-modal">
            <div class="annotator-toolbar">
              <div class="segmented" style="width:186px">
                <button class="active" data-ann-tool="rect">红框</button>
                <button data-ann-tool="arrow">箭头</button>
                <button data-ann-tool="mosaic">马赛克</button>
              </div>
              <button class="small-btn" id="annUndoBtn">撤销</button>
              <div style="flex:1"></div>
              <button class="small-btn" id="annCancelBtn">取消</button>
              <button class="small-btn primary" id="annSaveBtn">保存标注</button>
            </div>
            <div class="annotator-canvas-wrap">
              <canvas id="annCanvas"></canvas>
            </div>
          </div>
        </div>
      `;

      const canvas = document.getElementById('annCanvas');
      const ctx = canvas.getContext('2d');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;

      const redraw = () => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const all = drawing ? [...shapes, drawing] : shapes;
        const sw = Math.max(3, Math.min(canvas.width, canvas.height) * 0.006);
        for (const s of all) {
          const x = Math.min(s.x1, s.x2);
          const y = Math.min(s.y1, s.y2);
          const w = Math.abs(s.x2 - s.x1);
          const h = Math.abs(s.y2 - s.y1);
          if (s.tool === 'rect') {
            ctx.strokeStyle = '#ef4444';
            ctx.lineWidth = sw;
            ctx.strokeRect(x, y, w, h);
          } else if (s.tool === 'arrow') {
            ctx.strokeStyle = '#ef4444';
            ctx.lineWidth = sw;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(s.x1, s.y1);
            ctx.lineTo(s.x2, s.y2);
            const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
            const hl = sw * 4.5;
            ctx.moveTo(s.x2, s.y2);
            ctx.lineTo(s.x2 - hl * Math.cos(ang - Math.PI / 6), s.y2 - hl * Math.sin(ang - Math.PI / 6));
            ctx.moveTo(s.x2, s.y2);
            ctx.lineTo(s.x2 - hl * Math.cos(ang + Math.PI / 6), s.y2 - hl * Math.sin(ang + Math.PI / 6));
            ctx.stroke();
          } else if (s.tool === 'mosaic' && w > 2 && h > 2) {
            const block = Math.max(10, Math.round(Math.min(canvas.width, canvas.height) * 0.025));
            const sx = Math.max(0, Math.floor(x));
            const sy = Math.max(0, Math.floor(y));
            const ex = Math.min(canvas.width, Math.ceil(x + w));
            const ey = Math.min(canvas.height, Math.ceil(y + h));
            const data = ctx.getImageData(sx, sy, Math.max(1, ex - sx), Math.max(1, ey - sy));
            for (let by = 0; by < data.height; by += block) {
              for (let bx = 0; bx < data.width; bx += block) {
                const px = Math.min(data.width - 1, bx + Math.floor(block / 2));
                const py = Math.min(data.height - 1, by + Math.floor(block / 2));
                const idx = (py * data.width + px) * 4;
                ctx.fillStyle = `rgb(${data.data[idx]},${data.data[idx + 1]},${data.data[idx + 2]})`;
                ctx.fillRect(sx + bx, sy + by, Math.min(block, data.width - bx), Math.min(block, data.height - by));
              }
            }
          }
        }
      };
      redraw();

      const toCanvasPoint = (ev) => {
        const r = canvas.getBoundingClientRect();
        return {
          x: ((ev.clientX - r.left) / Math.max(1, r.width)) * canvas.width,
          y: ((ev.clientY - r.top) / Math.max(1, r.height)) * canvas.height
        };
      };

      canvas.addEventListener('pointerdown', (ev) => {
        const pt = toCanvasPoint(ev);
        drawing = { tool, x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
        canvas.setPointerCapture(ev.pointerId);
      });
      canvas.addEventListener('pointermove', (ev) => {
        if (!drawing) return;
        const pt = toCanvasPoint(ev);
        drawing.x2 = pt.x;
        drawing.y2 = pt.y;
        redraw();
      });
      canvas.addEventListener('pointerup', () => {
        if (!drawing) return;
        shapes.push(drawing);
        drawing = null;
        redraw();
      });

      popoverHostEl.querySelectorAll('[data-ann-tool]').forEach((btn) => {
        btn.addEventListener('click', () => {
          tool = btn.dataset.annTool;
          popoverHostEl.querySelectorAll('[data-ann-tool]').forEach((b) => b.classList.toggle('active', b === btn));
        });
      });
      document.getElementById('annUndoBtn')?.addEventListener('click', () => {
        shapes.pop();
        redraw();
      });
      document.getElementById('annCancelBtn')?.addEventListener('click', () => {
        popoverHostEl.innerHTML = '';
      });
      document.getElementById('annSaveBtn')?.addEventListener('click', async () => {
        const outUrl = canvas.toDataURL('image/png');
        popoverHostEl.innerHTML = '';
        await window.clipline.attachImageFromDataUrl(taskID, outUrl);
        showToast('已保存标注图片');
      });
    };
    img.src = imgSrc;
  }

  // ==================== 拖入图片与快捷键（Ctrl+S / Ctrl+V / Esc） ====================

  rootEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    rootEl.classList.add('drop-targeted');
  });

  rootEl.addEventListener('dragleave', (e) => {
    if (!rootEl.contains(e.relatedTarget)) {
      rootEl.classList.remove('drop-targeted');
    }
  });

  rootEl.addEventListener('drop', async (e) => {
    e.preventDefault();
    rootEl.classList.remove('drop-targeted');
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length > 0) {
      const file = files[0];
      const filePath = window.clipline.getFilePath(file);
      if (filePath) {
        await window.clipline.attachImageFromFilePath(taskID, filePath);
      } else if (file.type && file.type.startsWith('image/')) {
        // WebView2 无本地路径时，通过 FileReader 读取 DataURL 并附加到当前便签
        const dataUrl = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.onerror = () => resolve('');
          reader.readAsDataURL(file);
        });
        if (dataUrl) {
          await window.clipline.attachImageFromDataUrl(taskID, dataUrl);
        }
      }
    }
  });

  window.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') {
      if (state.editingStepId) {
        state.editingStepId = null;
        render();
      } else if (state.popover) {
        closePopover();
      } else {
        await flushPendingEdits();
        window.clipline.detailClose(taskID);
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      await saveAndClose();
      return;
    }

    // 详情窗智能粘贴：非文本输入态或剪贴板有图片且无文字时直接贴图
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      const isEditing = tag === 'input' || tag === 'textarea';
      const imgData = await window.clipline.readClipboardImage();
      if (imgData && !isEditing) {
        e.preventDefault();
        await window.clipline.attachImageFromDataUrl(taskID, imgData);
      }
    }
  });

  // 文本输入框内若直接粘贴了纯图片（无文字），也自动转为附加图片
  window.addEventListener('paste', async (e) => {
    const plainText = (e.clipboardData?.getData('text/plain') || '').trim();
    if (!plainText) {
      const imgData = await window.clipline.readClipboardImage();
      if (imgData) {
        e.preventDefault();
        await window.clipline.attachImageFromDataUrl(taskID, imgData);
      }
    }
  });

  // ==================== 状态同步与初始化 ====================

  function applySnapshot(snapshot) {
    applyTheme(snapshot?.settings?.themeMode);
    const found = snapshot?.items?.find((it) => it.id === taskID) || null;
    state.item = found;
    if (found && !state.initialized) {
      state.titleDraft = found.title || '';
      state.bodyDraft = found.body || '';
      state.initialized = true;
    }
    // 避免原地编辑子步骤时后台定时快照打断输入
    if (!state.editingStepId) {
      render();
    }
  }

  window.clipline.onStateUpdate(({ snapshot }) => applySnapshot(snapshot));
  window.clipline.onDetailToast((message) => showToast(message));
  window.clipline.getState().then(({ snapshot }) => applySnapshot(snapshot));
})();
