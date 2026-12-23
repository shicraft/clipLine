// 顶部悬浮便签栏渲染脚本：复刻 TopBarView + ClothespinCardView 全部交互与视觉
(() => {
  // 优先级文案与木夹子色值配置
  const PRIORITY_META = {
    normal: { label: '普通', next: 'medium', color: 'rgb(199, 156, 110)' },
    medium: { label: '重要', next: 'urgent', color: 'rgb(235, 153, 56)' },
    urgent: { label: '紧急', next: 'normal', color: 'rgb(227, 79, 74)' }
  };

  // 默认兜底新建模板列表（优先从主进程 settings.templates 读取用户自定义模板）
  const DEFAULT_TEMPLATES = [
    { id: 'requirement', name: '需求', steps: ['设计评审', '开发', '代码评审'] },
    { id: 'matter', name: '事项', steps: [] }
  ];

  // 提醒重复周期文案配置
  const REPEAT_OPTIONS = [
    { value: 'none', label: '不重复' },
    { value: 'daily', label: '每天' },
    { value: 'weekdays', label: '工作日' }
  ];

  // 内联轻量化 SVG 图标，保证 Windows 端清晰锐利且零字体依赖
  const ICONS = {
    plus: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    pin: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M9.8 2.4l3.8 3.8-1.4 1.4-1.2-.3-2.5 2.5.4 2.1-1.2 1.2-2.2-2.2-3 3-.9-.9 3-3L2.4 7.8l1.2-1.2 2.1.4 2.5-2.5-.3-1.2 1.9-.9z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>',
    pinFill: '<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor"><path d="M9.8 2.2l4 4-1.4 1.4-1.2-.3-2.5 2.5.4 2.2-1.2 1.2-2.2-2.2-3.2 3.2-.9-.9 3.2-3.2L2.6 7.9l1.2-1.2 2.2.4 2.5-2.5-.3-1.2 1.6-1.2z"/></svg>',
    history: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M3.2 8a4.8 4.8 0 1 0 1.4-3.4L3 6.2M3 3.2v3h3M8 5.2V8l2 1.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    tray: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M2.5 9.5l1.3-5h8.4l1.3 5v3a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-3zm0 0h3.3l.9 1.6h2.6l.9-1.6h3.3" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>',
    search: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><circle cx="7.2" cy="7.2" r="4.4" stroke="currentColor" stroke-width="1.5"/><path d="M10.6 10.6l2.8 2.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    trash: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    display: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><rect x="2" y="2.8" width="12" height="8.2" rx="1.4" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 13.4h5M8 11v2.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
    // 单行横向滚动图标（左侧布局切换）
    singleRow: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><rect x="1.8" y="3.5" width="3.4" height="9" rx="1" stroke="currentColor" stroke-width="1.3"/><rect x="6.3" y="3.5" width="3.4" height="9" rx="1" stroke="currentColor" stroke-width="1.3"/><rect x="10.8" y="3.5" width="3.4" height="9" rx="1" stroke="currentColor" stroke-width="1.3"/></svg>',
    // 自动换行网格图标（左侧布局切换）
    wrapGrid: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><rect x="2.2" y="2.2" width="4.8" height="4.8" rx="1.1" stroke="currentColor" stroke-width="1.35"/><rect x="9" y="2.2" width="4.8" height="4.8" rx="1.1" stroke="currentColor" stroke-width="1.35"/><rect x="2.2" y="9" width="4.8" height="4.8" rx="1.1" stroke="currentColor" stroke-width="1.35"/><rect x="9" y="9" width="4.8" height="4.8" rx="1.1" stroke="currentColor" stroke-width="1.35"/></svg>',
    eye: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M1.8 8s2.2-3.6 6.2-3.6S14.2 8 14.2 8s-2.2 3.6-6.2 3.6S1.8 8 1.8 8z" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="1.7" fill="currentColor"/></svg>',
    bell: '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M8 2.3a3.6 3.6 0 0 0-3.6 3.6v2.5L3 10.7h10l-1.4-2.3V5.9A3.6 3.6 0 0 0 8 2.3zm-1.4 10a1.5 1.5 0 0 0 2.8 0" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    check: '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M3.2 8.2l3.1 3.2 6.5-6.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    undo: '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M5.5 4.2L2.4 7.2l3.1 3M2.8 7.2h6.8a3.4 3.4 0 1 1 0 6.8H7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    more: '<svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.3"/><circle cx="8" cy="8" r="1.3"/><circle cx="12.5" cy="8" r="1.3"/></svg>',
    close: '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    circle: '<svg width="10" height="10" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.6" stroke="currentColor" stroke-width="1.5"/></svg>',
    circleHalf: '<svg width="10" height="10" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.6" stroke="currentColor" stroke-width="1.5"/><path d="M8 2.4a5.6 5.6 0 0 0 0 11.2V2.4z" fill="currentColor"/></svg>',
    circleCheck: '<svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><circle cx="8" cy="8" r="6.5"/><path d="M5 8.1l2 2.1 4-4.2" stroke="#181b21" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    // 复制进度 / 周报图标
    copy: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><rect x="5" y="5" width="8.5" height="9" rx="1.4" stroke="currentColor" stroke-width="1.35"/><path d="M10.5 5V3.5A1.5 1.5 0 0 0 9 2H4A1.5 1.5 0 0 0 2.5 3.5V10A1.5 1.5 0 0 0 4 11.5h1" stroke="currentColor" stroke-width="1.35"/></svg>'
  };

  // 核心渲染状态
  const state = {
    snapshot: null,
    displays: [],
    showingHistory: false,
    isSearching: false,
    searchQuery: '',
    // 当前打开的浮层：{ type: 'composer' | 'reminder' | 'display' | 'card-menu', taskID?, anchorRect? }
    popover: null,
    // 新建便签浮层草稿
    composer: {
      // 当前选中的新建模板 ID 与自定义模板行内编辑状态
      templateId: 'requirement',
      showTemplateEditor: false,
      editTplName: '',
      editTplSteps: '',
      title: '',
      body: '',
      imageDataUrl: null,
      priority: 'normal',
      reminderMinutes: null,
      reminderDate: null,
      reminderRepeat: 'none',
      showReminderEditor: false,
      reminderMode: 'countdown',
      customValue: '1',
      customUnit: 1440,
      exactDateValue: ''
    },
    // 卡片提醒弹窗草稿
    reminderDraft: {
      mode: 'countdown',
      repeatRule: 'none',
      customValue: '1',
      customUnit: 1440,
      exactDateValue: ''
    },
    // 卡片拖拽排序状态（兼容单行横向与换行二维网格换位）
    drag: {
      active: false,
      taskID: null,
      startX: 0,
      startY: 0,
      movedSlots: 0,
      movedRows: 0,
      visualOffsetX: 0,
      visualOffsetY: 0,
      justDragged: false
    },
    // 当前换行模式下每行列数（由 applyLayoutVars 计算，供拖拽排序与缩放共用）
    wrapCols: 1,
    isResizing: false,
    toastTimer: null
  };

  // DOM 引用
  const barStageEl = document.getElementById('barStage');
  const leftMenuEl = document.getElementById('leftMenu');
  const cardsScrollEl = document.getElementById('cardsScroll');
  const cardsTrackEl = document.getElementById('cardsTrack');
  const resizeBarEl = document.getElementById('resizeBar');
  const popoverHostEl = document.getElementById('popoverHost');
  const toastEl = document.getElementById('toast');

  /**
   * 生成 HTML 文本安全转义
   */
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * 将本地图片路径或自定义协议 URL 转为 <img> 可加载地址（兼容 Tauri clipimg 协议与 Electron file://）
   */
  function toFileUrl(filePath) {
    if (!filePath) return '';
    if (/^(https?:|data:|clipimg:|asset:)/i.test(filePath)) return filePath;
    const normalized = filePath.replace(/\\/g, '/');
    return encodeURI(normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`);
  }

  /**
   * 格式化 datetime-local 输入框所需的本地日期时间字符串（YYYY-MM-DDTHH:mm）
   */
  function toDateTimeLocalValue(dateObj) {
    const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  /**
   * 同步当前交互状态与视图上下文到主进程，用于控制浮层高度扩展、换行高度计算与防止自动隐藏
   */
  function syncInteractionState() {
    window.clipline.setInteractionState({
      isQuickAdding: state.popover?.type === 'composer',
      activePopoverCount: state.popover ? 1 : 0,
      isResizingBar: state.isResizing,
      isSearching: state.isSearching,
      isDragging: state.drag.active,
      showingHistory: state.showingHistory,
      searchQuery: state.searchQuery
    });
  }

  /**
   * 展示顶部栏底部轻提示（支持误删 5 秒可撤销按钮，换行模式下贴齐当前面板底部）
   */
  function showToast(payload) {
    if (!payload) return;
    const isObj = typeof payload === 'object';
    const message = isObj ? payload.message : String(payload);
    const canUndo = Boolean(isObj && payload.canUndo);
    if (!message) return;

    if (canUndo) {
      toastEl.innerHTML = `<span>${escapeHtml(message)}</span><button class="toast-undo-btn" data-undo-delete="1">撤销</button>`;
      toastEl.classList.add('interactive');
    } else {
      toastEl.textContent = message;
      toastEl.classList.remove('interactive');
    }
    const stageH = barStageEl.offsetHeight || state.snapshot?.settings?.panelHeight || 204;
    toastEl.style.top = `${Math.max(16, stageH - 42)}px`;
    toastEl.classList.add('visible');
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      toastEl.classList.remove('visible', 'interactive');
    }, canUndo ? 5000 : 2000);
  }

  // 点击轻提示里的「撤销」按钮恢复最近删除的便签
  toastEl.addEventListener('click', async (e) => {
    if (e.target.closest('[data-undo-delete]')) {
      toastEl.classList.remove('visible', 'interactive');
      await window.clipline.undoDelete();
    }
  });

  /**
   * 同步外观主题到文档根节点（支持深色毛玻璃 / 浅色便利贴 / 跟随系统）
   */
  const systemLightMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  function applyTheme(themeMode) {
    const mode = themeMode || state.snapshot?.settings?.themeMode || 'dark';
    const isLight = mode === 'light' || (mode === 'system' && Boolean(systemLightMedia?.matches));
    document.documentElement.dataset.theme = isLight ? 'light' : 'dark';
  }
  if (systemLightMedia) {
    systemLightMedia.addEventListener('change', () => applyTheme());
  }

  /**
   * 获取当前全部可用新建模板列表
   */
  function getTemplates() {
    const list = state.snapshot?.settings?.templates;
    return Array.isArray(list) && list.length > 0 ? list : DEFAULT_TEMPLATES;
  }

  /**
   * 获取当前选中的新建模板对象
   */
  function getActiveTemplate() {
    const list = getTemplates();
    return list.find((t) => t.id === state.composer.templateId) || list[0];
  }

  /**
   * 使用 Web Audio API 播放轻脆提醒音（对齐 macOS Glass 提示音，无需音频资源文件）
   */
  function playReminderChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      [880, 1318.5].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.11);
        gain.gain.setValueAtTime(0.001, now + idx * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.11 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.36);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.11);
        osc.stop(now + idx * 0.11 + 0.38);
      });
      setTimeout(() => ctx.close().catch(() => {}), 900);
    } catch {
      // 静默兜底
    }
  }

  /**
   * 判断便签是否命中当前搜索词
   */
  function matchesSearch(item) {
    const q = state.searchQuery.trim().toLowerCase();
    if (!q) return true;
    if ((item.title || '').toLowerCase().includes(q) || (item.body || '').toLowerCase().includes(q)) {
      return true;
    }
    return (item.checklist || []).some((step) => (step.text || '').toLowerCase().includes(q));
  }

  /**
   * 获取当前视图下排序后的待办列表
   */
  function getActiveItems() {
    if (!state.snapshot) return [];
    return state.snapshot.items
      .filter((it) => !it.isCompleted && matchesSearch(it))
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }

  /**
   * 获取当前视图下排序后的已完成历史列表
   */
  function getCompletedItems() {
    if (!state.snapshot) return [];
    return state.snapshot.items
      .filter((it) => it.isCompleted && matchesSearch(it))
      .sort((a, b) => new Date(b.completedAt || b.createdAt).getTime() - new Date(a.completedAt || a.createdAt).getTime());
  }

  /**
   * 同步 CSS 布局变量（悬浮栏高度、卡片宽高、四边停靠样式类、换行模式列数与容器尺寸）
   */
  function applyLayoutVars() {
    if (!state.snapshot) return;
    applyTheme(state.snapshot.settings.themeMode);
    const { panelHeight, cardHeight, cardWidth, isWrapMode, dockEdge = 'top' } = state.snapshot.settings;
    const isVertical = dockEdge === 'left' || dockEdge === 'right';
    document.documentElement.style.setProperty('--panel-height', `${panelHeight}px`);
    document.documentElement.style.setProperty('--card-height', `${cardHeight}px`);
    document.documentElement.style.setProperty('--card-width', `${cardWidth}px`);

    barStageEl.classList.remove('dock-top', 'dock-bottom', 'dock-left', 'dock-right');
    barStageEl.classList.add(`dock-${dockEdge}`);

    if (isVertical) {
      // 侧边停靠（左/右）：默认单列竖排，换行模式下自动多列排布并填满视口高度
      const baseW = Math.max(230, cardWidth + 34);
      let stageWidth = baseW;
      let cols = 1;
      if (isWrapMode) {
        const menuH = state.isSearching ? 120 : 94;
        const availH = Math.max(cardHeight + 10, window.innerHeight - menuH - 36);
        const rowsPerCol = Math.max(1, Math.floor((availH + 12) / (cardHeight + 22)));
        const list = state.showingHistory ? getCompletedItems() : getActiveItems();
        cols = Math.max(1, Math.ceil(Math.max(1, list.length) / rowsPerCol));
        if (cols > 1) {
          const neededW = cols * cardWidth + (cols - 1) * 14 + 34;
          const maxW = Math.max(baseW, Math.floor((window.screen?.availWidth || 1600) * 0.72));
          stageWidth = Math.min(neededW, maxW);
        }
      }
      state.wrapCols = cols;
      document.documentElement.style.setProperty('--wrap-cols', String(cols));
      document.documentElement.style.setProperty('--stage-width', `${stageWidth}px`);
      document.documentElement.style.setProperty('--stage-height', '100%');
      cardsScrollEl.classList.add('wrap-mode');
      cardsTrackEl.classList.add('wrap-mode');
      return;
    }

    document.documentElement.style.setProperty('--stage-width', '100%');

    // 顶部/底部停靠：计算换行模式下的列数与舞台实际高度（与主进程 effectivePanelHeight 保持一致）
    const menuWidth = state.isSearching ? 132 : 96;
    const availW = Math.max(cardWidth, window.innerWidth - 16 - menuWidth - 14 - 18);
    const cols = Math.max(1, Math.floor((availW + 14) / (cardWidth + 14)));
    state.wrapCols = cols;
    document.documentElement.style.setProperty('--wrap-cols', String(cols));

    let stageHeight = panelHeight;
    if (isWrapMode) {
      const list = state.showingHistory ? getCompletedItems() : getActiveItems();
      const rows = Math.ceil(Math.max(1, list.length) / cols);
      if (rows > 1) {
        const needed = rows * (cardHeight + 10) + (rows - 1) * 12 + 26;
        const maxStage = Math.max(panelHeight, Math.floor((window.screen?.availHeight || 900) * 0.78));
        stageHeight = Math.min(needed, maxStage);
      }
    }
    document.documentElement.style.setProperty('--stage-height', `${stageHeight}px`);
    cardsScrollEl.classList.toggle('wrap-mode', Boolean(isWrapMode));
    cardsTrackEl.classList.toggle('wrap-mode', Boolean(isWrapMode));
  }

  /**
   * 渲染菜单栏（顶/底停靠为左侧竖排，左/右停靠自动切换为顶部双列紧凑网格）
   */
  function renderLeftMenu() {
    if (!state.snapshot) return;
    const { isPinned, isWrapMode, dockEdge = 'top', preferredDisplayID, preferredDisplayName } = state.snapshot.settings;
    const isVertical = dockEdge === 'left' || dockEdge === 'right';
    const completedCount = state.snapshot.allCompletedCount;
    const isComposerOpen = state.popover?.type === 'composer';
    const isDisplaySpecified = preferredDisplayID !== null && preferredDisplayID !== undefined;

    leftMenuEl.classList.toggle('searching', state.isSearching && !isVertical);
    leftMenuEl.classList.toggle('compact-grid', isVertical);

    let fourthBlock = '';
    if (state.showingHistory) {
      // 历史视图下提供一键复制本周周报（Markdown）与清空按钮
      fourthBlock = `
        <div class="menu-split-row">
          <button class="menu-row active-green" data-action="copy-weekly-report" title="一键复制本周已完成与进行中周报（Markdown）">
            <span class="menu-icon">${ICONS.copy}</span>
            <span>周报</span>
          </button>
          ${
            completedCount > 0
              ? `<button class="menu-row danger icon-only" data-action="clear-completed" title="清空所有已完成便签">${ICONS.trash}</button>`
              : ''
          }
        </div>
      `;
    } else if (state.isSearching) {
      fourthBlock = `
        <div class="menu-search-box">
          <input id="searchInput" type="text" placeholder="搜索..." value="${escapeHtml(state.searchQuery)}" />
          <button class="menu-search-clear" data-action="close-search" title="退出搜索 (Esc)">${ICONS.close}</button>
        </div>
      `;
    } else {
      fourthBlock = `
        <button class="menu-row" data-action="open-search" title="搜索便签 (Ctrl+F)">
          <span class="menu-icon">${ICONS.search}</span>
          <span>搜索</span>
        </button>
      `;
    }

    const historyLabel = state.showingHistory
      ? '待办'
      : completedCount === 0
      ? '历史'
      : `历史 ${completedCount}`;

    leftMenuEl.innerHTML = `
      <button id="btnNewTask" class="menu-row ${isComposerOpen ? 'active-white' : ''}" data-action="open-composer" title="新建便签 (Ctrl+Alt+N)">
        <span class="menu-icon">${ICONS.plus}</span>
        <span>新建</span>
      </button>
      <button class="menu-row ${isPinned ? 'active-amber' : ''}" data-action="toggle-pin" title="${isPinned ? '已钉住：常驻屏幕顶部' : '自动隐藏：点击钉住常驻'}">
        <span class="menu-icon">${isPinned ? ICONS.pinFill : ICONS.pin}</span>
        <span>${isPinned ? '已钉住' : '自动藏'}</span>
      </button>
      <button class="menu-row ${state.showingHistory ? 'active-cyan' : ''}" data-action="toggle-history" title="切换待办与已完成历史">
        <span class="menu-icon">${state.showingHistory ? ICONS.tray : ICONS.history}</span>
        <span>${historyLabel}</span>
      </button>
      ${fourthBlock}
      <button class="menu-row ${isWrapMode ? 'active-purple' : ''}" data-action="toggle-wrap" title="${
      isWrapMode ? '当前超出屏幕自动换行（点击切回单行）' : '当前单行横向滚动（点击开启自动换行）'
    }">
        <span class="menu-icon">${isWrapMode ? ICONS.wrapGrid : ICONS.singleRow}</span>
        <span>${isWrapMode ? '换行' : '单行'}</span>
      </button>
      <button id="btnDisplayMenu" class="menu-row ${isDisplaySpecified ? 'active-blue' : ''}" data-action="open-display-menu" title="${
      isDisplaySpecified
        ? `当前指定显示器：${escapeHtml(preferredDisplayName || '外接屏')}（点击切换）`
        : '当前跟随鼠标所在屏幕（点击指定显示器）'
    }">
        <span class="menu-icon">${ICONS.display}</span>
        <span>屏幕</span>
      </button>
    `;

    // 若处于搜索态且输入框未聚焦，自动聚焦并将光标移到末尾
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        state.searchQuery = e.target.value;
        // 换行模式下搜索词变化可能改变展示行数，需同步高度与主进程
        syncInteractionState();
        applyLayoutVars();
        renderCards();
      });
      if (document.activeElement !== searchInput) {
        searchInput.focus();
        searchInput.setSelectionRange(searchInput.value.length, searchInput.value.length);
      }
    }
  }

  /**
   * 渲染单个卡片 HTML（区分纯图相框卡片与深灰哑光图文/子清单卡片）
   */
  function buildCardHtml(item) {
    const settings = state.snapshot.settings;
    const isDue = item.isReminderDue;
    const isDragging = state.drag.active && state.drag.taskID === item.id;
    const isPopoverOpen = state.popover && state.popover.taskID === item.id;
    const hasImg = Boolean(item.imagePath);
    const isImageFocused = hasImg && !item.body && (!item.checklist || item.checklist.length === 0);
    const priMeta = PRIORITY_META[item.priority] || PRIORITY_META.normal;

    const wrapClasses = [
      'card-wrap',
      isDue ? 'due' : '',
      isDragging ? 'dragging' : '',
      isPopoverOpen ? 'popover-open' : ''
    ]
      .filter(Boolean)
      .join(' ');

    const dragStyle = isDragging
      ? `--drag-x:${state.drag.visualOffsetX}px;--drag-y:${state.drag.visualOffsetY}px;`
      : '';
    const wrapStyle = `--tilt:${item.tiltAngle || 0}deg;${dragStyle}`;

    // 右上角操作按钮组
    let topRightHtml = '';
    if (item.isCompleted) {
      topRightHtml = `
        <div class="card-top-actions">
          <div class="card-hover-actions always-show">
            <button class="circle-btn" data-card-action="copy-md" data-task-id="${item.id}" title="复制进度（Markdown）">${ICONS.copy}</button>
            <button class="circle-btn" data-card-action="restore" data-task-id="${item.id}" title="恢复为待办">${ICONS.undo}</button>
            <button class="circle-btn red" data-card-action="delete" data-task-id="${item.id}" title="删除（5 秒内可撤销）">${ICONS.trash}</button>
          </div>
        </div>
      `;
    } else {
      const bellClass = item.reminderAt ? (isDue ? 'red' : 'yellow') : '';
      topRightHtml = `
        <div class="card-top-actions">
          <div class="card-eye-idle">${ICONS.eye}</div>
          <div class="card-hover-actions">
            <button class="circle-btn ${bellClass}" data-card-action="reminder" data-task-id="${item.id}" title="设置提醒">${ICONS.bell}</button>
            <button class="circle-btn green" data-card-action="complete" data-task-id="${item.id}" title="标记完成">${ICONS.check}</button>
          </div>
        </div>
      `;
    }

    const reminderBadgeHtml = item.reminderText
      ? `<span class="reminder-badge-group">
           <span class="reminder-badge ${isDue ? 'due' : ''}" title="${
             item.reminderExactTimeText ? `提醒时间：${escapeHtml(item.reminderExactTimeText)}` : ''
           }">${escapeHtml(item.reminderText)}</span>
           ${
             isDue && !item.isCompleted
               ? `<button class="snooze-pill" data-card-snooze="10" data-task-id="${item.id}" title="推迟 10 分钟后再提醒">+10分</button>`
               : ''
           }
         </span>`
      : '';

    let innerCardHtml = '';
    if (isImageFocused) {
      // 窄黑边相框式纯图片卡
      const timeHtml = item.completedTimeText
        ? `<span class="time-text">建 ${escapeHtml(item.createdTimeText)}</span>
           <span class="time-text done-time">完 ${escapeHtml(item.completedTimeText)}</span>`
        : `<span class="time-text" style="color:rgba(255,255,255,0.74)">${escapeHtml(item.createdTimeText)}</span>`;

      innerCardHtml = `
        <div class="card card-image-framed" data-card-open="${item.id}">
          <img src="${toFileUrl(item.imagePath)}" alt="" draggable="false" />
          <div class="card-image-gradient"></div>
          ${topRightHtml}
          <div class="card-image-footer">
            <div class="time-stack">
              ${item.title ? `<div class="card-title" style="font-size:11.5px;padding-right:0;-webkit-line-clamp:2">${escapeHtml(item.title)}</div>` : ''}
              ${timeHtml}
            </div>
            ${reminderBadgeHtml}
          </div>
        </div>
      `;
    } else {
      // 哑光深灰文字/图文/子清单卡
      const titleClamp = !item.body && !hasImg && item.checklist.length === 0 ? 5 : 3;
      const bodyClamp = !hasImg && item.checklist.length === 0 ? Math.max(3, Math.floor((settings.cardHeight - 72) / 19)) : 2;
      const inlineImgH = Math.max(48, settings.cardHeight - (item.title ? 102 : 84));

      // 卡片内完整渲染全部子步骤（超出卡片剩余高度时可在清单区内垂直滚动）
      const checklistHtml =
        item.checklist && item.checklist.length > 0
          ? `<div class="card-checklist">
              ${item.checklist
                .map((step) => {
                  const inProgress = step.progress > 0 && step.progress < 100;
                  const icon = step.isDone ? ICONS.circleCheck : inProgress ? ICONS.circleHalf : ICONS.circle;
                  const color = step.isDone
                    ? 'rgb(92, 217, 138)'
                    : inProgress
                    ? 'rgb(245, 184, 71)'
                    : 'rgba(255, 255, 255, 0.42)';
                  return `
                    <button class="card-check-row" data-step-toggle="${step.id}" data-task-id="${item.id}" title="${escapeHtml(step.text)}">
                      <span style="color:${color};display:inline-flex;flex-shrink:0">${icon}</span>
                      <span class="card-check-text ${step.isDone ? 'done' : ''}">${escapeHtml(step.text)}</span>
                      ${inProgress ? `<span class="card-check-pct">${step.progress}%</span>` : ''}
                    </button>
                  `;
                })
                .join('')}
            </div>`
          : '';

      const timeHtml = item.completedTimeText
        ? `<div class="time-stack" title="创建：${escapeHtml(item.createdFullTimeText)}&#10;完成：${escapeHtml(item.completedFullTimeText || item.completedTimeText)}">
             <span class="time-text">建 ${escapeHtml(item.createdTimeText)}</span>
             <span class="time-text done-time">完 ${escapeHtml(item.completedTimeText)}</span>
           </div>`
        : `<span class="time-text" title="创建时间：${escapeHtml(item.createdFullTimeText)}">${escapeHtml(item.createdTimeText)}</span>`;

      const progressPillHtml =
        item.checklistProgressPercent !== null && item.checklistProgressPercent !== undefined
          ? `<span class="progress-pill ${item.checklistProgressPercent === 100 ? 'all-done' : ''}" title="${
              item.checklistProgressText ? `子步骤进度：${escapeHtml(item.checklistProgressText)}` : ''
            }">☑ ${item.checklistProgressPercent}%</span>`
          : '';

      const moreBtnHtml =
        !reminderBadgeHtml && !item.isCompleted
          ? `<button class="more-btn" data-card-action="more" data-task-id="${item.id}" title="贴桌面、分享图、添加图片或删除">${ICONS.more}</button>`
          : '';

      // 正文或子步骤中含链接时渲染一键直达胶囊
      const cardUrls = window.ClipLineExtras
        ? window.ClipLineExtras.extractUrls([item.body, ...(item.checklist || []).map((s) => s.text)])
        : [];
      const cardLinksHtml =
        cardUrls.length > 0
          ? `<div class="link-pills">${cardUrls
              .slice(0, 2)
              .map(
                (u) =>
                  `<button class="link-pill" data-open-url="${escapeHtml(u)}" title="浏览器打开：${escapeHtml(u)}">🔗 ${escapeHtml(
                    window.ClipLineExtras.shortUrlLabel(u)
                  )}</button>`
              )
              .join('')}</div>`
          : '';

      innerCardHtml = `
        <div class="card card-matte" data-card-open="${item.id}">
          ${topRightHtml}
          ${
            item.title
              ? `<div class="card-title ${item.isCompleted ? 'completed' : ''}" style="-webkit-line-clamp:${titleClamp}">${escapeHtml(item.title)}</div>`
              : ''
          }
          ${hasImg ? `<img class="card-inline-img" style="height:${inlineImgH}px" src="${toFileUrl(item.imagePath)}" alt="" draggable="false" />` : ''}
          ${
            item.body
              ? `<div class="card-body-text ${item.isCompleted ? 'completed' : ''} ${!item.title ? 'pad-right' : ''}" style="-webkit-line-clamp:${bodyClamp}">${escapeHtml(item.body)}</div>`
              : ''
          }
          ${cardLinksHtml}
          ${checklistHtml}
          <div class="card-spacer"></div>
          <div class="card-footer">
            ${timeHtml}
            <div style="flex:1"></div>
            ${progressPillHtml}
            ${reminderBadgeHtml}
            ${moreBtnHtml}
          </div>
        </div>
      `;
    }

    return `
      <div class="${wrapClasses}" data-task-wrap="${item.id}" style="${wrapStyle}">
        <button class="clothespin" data-priority="${item.priority}" data-card-action="cycle-priority" data-task-id="${item.id}" title="优先级：${priMeta.label}（点击切换）"></button>
        ${innerCardHtml}
      </div>
    `;
  }

  /**
   * 渲染横向卡片列表（含空状态卡片）
   */
  function renderCards() {
    if (!state.snapshot) return;
    const list = state.showingHistory ? getCompletedItems() : getActiveItems();

    if (list.length === 0) {
      const title = state.showingHistory
        ? state.searchQuery
          ? '未找到匹配的历史便签'
          : '暂无已完成记录'
        : state.searchQuery
        ? '未找到匹配的待办便签'
        : '还没有临时任务';
      const subtitle = state.showingHistory
        ? state.searchQuery
          ? '试试换个关键词'
          : '在卡片右上角点 ✓ 即可归档到这里'
        : state.searchQuery
        ? '试试换个关键词'
        : '点左侧「+ 新建」或拖入图片挂上来';

      cardsTrackEl.innerHTML = `
        <div class="card-wrap" style="--tilt:0deg">
          <div class="clothespin" data-priority="normal" style="pointer-events:none"></div>
          <div class="card card-matte" id="emptyCard" style="opacity:0.95">
            <div class="empty-card-title">${title}</div>
            <div class="empty-card-sub">${subtitle}</div>
          </div>
        </div>
      `;
      const emptyCard = document.getElementById('emptyCard');
      if (emptyCard && !state.showingHistory && !state.searchQuery) {
        emptyCard.addEventListener('click', () => openComposer());
      }
      return;
    }

    cardsTrackEl.innerHTML = list.map(buildCardHtml).join('');
  }

  /**
   * 计算新建浮层提醒按钮文案
   */
  function getQuickReminderLabel() {
    const c = state.composer;
    if (c.reminderDate) {
      const d = new Date(c.reminderDate);
      const pad = (n) => String(n).padStart(2, '0');
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
    if (!c.reminderMinutes) return '提醒';
    const m = c.reminderMinutes;
    if (m % 1440 === 0) return `${m / 1440}天`;
    if (m % 60 === 0) return `${m / 60}小时`;
    return `${m}分`;
  }

  /**
   * 关闭当前浮层并通知主进程恢复窗口紧凑高度
   */
  function closePopover() {
    if (!state.popover) return;
    state.popover = null;
    popoverHostEl.innerHTML = '';
    syncInteractionState();
    renderLeftMenu();
    renderCards();
  }

  /**
   * 打开新建便签浮层（位于左侧菜单右侧）
   */
  function openComposer() {
    window.clipline.activateBar();
    state.showingHistory = false;
    state.composer.exactDateValue = toDateTimeLocalValue(new Date(Date.now() + 3600 * 1000));
    state.popover = { type: 'composer' };
    syncInteractionState();
    renderLeftMenu();
    renderCards();
    renderPopover();
    setTimeout(() => {
      const input = document.getElementById('composerTitle');
      if (input) input.focus();
    }, 30);
  }

  /**
   * 提交新建便签草稿并清空表单
   */
  async function submitComposer() {
    const c = state.composer;
    if (!c.title.trim() && !c.body.trim() && !c.imageDataUrl) return;
    // 按当前自定义模板生成默认子步骤清单
    const tpl = getActiveTemplate();
    const checklist = (tpl.steps || []).map((text) => ({ text }));
    // 未手动指定提醒时间时，尝试应用自然语言自动识别的提醒时间
    let resolvedDate = c.reminderDate;
    let resolvedMins = c.reminderMinutes;
    if (!resolvedDate && !resolvedMins && window.ClipLineExtras) {
      const autoRem = window.ClipLineExtras.parseNaturalReminder(`${c.title} ${c.body}`);
      if (autoRem) {
        resolvedDate = autoRem.iso;
        resolvedMins = null;
      }
    }
    await window.clipline.addTask({
      title: c.title,
      body: c.body,
      imageDataUrl: c.imageDataUrl,
      priority: c.priority,
      checklist,
      reminderMinutes: resolvedMins,
      reminderDate: resolvedDate,
      reminderRepeat: c.reminderRepeat
    });
    state.composer = {
      templateId: tpl.id,
      showTemplateEditor: false,
      editTplName: '',
      editTplSteps: '',
      title: '',
      body: '',
      imageDataUrl: null,
      priority: 'normal',
      reminderMinutes: null,
      reminderDate: null,
      reminderRepeat: 'none',
      showReminderEditor: false,
      reminderMode: 'countdown',
      customValue: '1',
      customUnit: 1440,
      exactDateValue: ''
    };
    closePopover();
  }

  /**
   * 计算浮层坐标，确保不超出窗口可视边缘
   */
  function clampPopoverPosition(left, top, width, height) {
    const maxLeft = Math.max(8, window.innerWidth - width - 12);
    const maxTop = Math.max(8, window.innerHeight - height - 12);
    return {
      left: Math.min(Math.max(8, Math.round(left)), maxLeft),
      top: Math.min(Math.max(8, Math.round(top)), maxTop)
    };
  }

  /**
   * 渲染当前打开的浮层（新建 / 提醒设置 / 显示器选择 / 卡片更多菜单）
   */
  function renderPopover() {
    if (!state.popover) {
      popoverHostEl.innerHTML = '';
      return;
    }

    const { type } = state.popover;

    // 1. 新建便签浮层（支持自定义默认模板 + 周期提醒）
    if (type === 'composer') {
      const c = state.composer;
      const pri = PRIORITY_META[c.priority] || PRIORITY_META.normal;
      const templates = getTemplates();
      const tpl = getActiveTemplate();
      const tplHint = tpl.steps && tpl.steps.length > 0 ? tpl.steps.join(' · ') : '无默认子步骤';
      const canSubmit = Boolean(c.title.trim() || c.body.trim() || c.imageDataUrl);
      const anchor = document.getElementById('btnNewTask')?.getBoundingClientRect();
      const dockEdge = state.snapshot?.settings?.dockEdge || 'top';
      // 适配四边停靠自动计算新建浮层位置并钳制在窗口可视范围内
      const rawLeft = dockEdge === 'right' ? (anchor ? anchor.left - 338 : 12) : anchor ? anchor.right + 12 : 124;
      const rawTop = dockEdge === 'bottom' ? (anchor ? anchor.top - 120 : 12) : 12;
      const pos = clampPopoverPosition(rawLeft, rawTop, 336, 300);
      const left = pos.left;
      const top = pos.top;

      const templateEditorHtml = c.showTemplateEditor
        ? `
          <div class="template-editor-box">
            <div class="custom-reminder-row">
              <input id="tplNameInput" class="dark-input" style="flex:1" placeholder="模板名称" value="${escapeHtml(c.editTplName)}" />
              <button class="small-btn primary" data-tpl-save="1">保存</button>
              <button class="small-btn" data-tpl-add="1">+ 新增</button>
              ${templates.length > 1 ? '<button class="small-btn danger" data-tpl-del="1">删</button>' : ''}
            </div>
            <textarea id="tplStepsInput" class="template-steps-textarea" placeholder="默认子步骤（每行一条，留空则无默认步骤）">${escapeHtml(c.editTplSteps)}</textarea>
          </div>
        `
        : `<div class="composer-template-hint" style="margin-bottom:6px">${escapeHtml(tplHint)}</div>`;

      const reminderEditorHtml = c.showReminderEditor
        ? `
          <div class="reminder-editor-box">
            <div class="repeat-row">
              <span class="repeat-label">重复</span>
              <div class="segmented" style="flex:1">
                ${REPEAT_OPTIONS.map(
                  (r) =>
                    `<button class="${c.reminderRepeat === r.value ? 'active' : ''}" data-comp-rem-repeat="${r.value}">${r.label}</button>`
                ).join('')}
              </div>
            </div>
            <div class="segmented">
              <button class="${c.reminderMode === 'countdown' ? 'active' : ''}" data-comp-rem-mode="countdown">倒计时</button>
              <button class="${c.reminderMode === 'exact' ? 'active' : ''}" data-comp-rem-mode="exact">指定时间</button>
            </div>
            ${
              c.reminderMode === 'countdown'
                ? `
                  <div class="preset-row">
                    ${[
                      ['15分', 15],
                      ['1小时', 60],
                      ['1天', 1440],
                      ['3天', 4320]
                    ]
                      .map(([lbl, m]) => `<button class="small-btn" data-comp-rem-preset="${m}">${lbl}</button>`)
                      .join('')}
                    ${
                      c.reminderMinutes || c.reminderDate
                        ? '<button class="small-btn" data-comp-rem-clear="1">清除</button>'
                        : ''
                    }
                  </div>
                  <div class="custom-reminder-row">
                    <input id="compCustomVal" class="dark-input" type="number" min="1" style="width:62px" value="${escapeHtml(c.customValue)}" />
                    <select id="compCustomUnit" class="dark-select">
                      <option value="1" ${c.customUnit === 1 ? 'selected' : ''}>分钟</option>
                      <option value="60" ${c.customUnit === 60 ? 'selected' : ''}>小时</option>
                      <option value="1440" ${c.customUnit === 1440 ? 'selected' : ''}>天</option>
                    </select>
                    <button class="small-btn primary" data-comp-rem-apply-custom="1">确定</button>
                  </div>
                `
                : `
                  <input id="compExactDate" class="dark-input" type="datetime-local" value="${escapeHtml(c.exactDateValue)}" />
                  <div class="custom-reminder-row" style="justify-content:flex-end">
                    ${
                      c.reminderMinutes || c.reminderDate
                        ? '<button class="small-btn" data-comp-rem-clear="1">清除</button>'
                        : ''
                    }
                    <button class="small-btn primary" data-comp-rem-apply-exact="1">确定</button>
                  </div>
                `
            }
          </div>
        `
        : '';

      popoverHostEl.innerHTML = `
        <div class="popover-backdrop" data-close-popover="1"></div>
        <div class="popover-panel composer-popover" style="left:${left}px;top:${top}px">
          <div class="composer-template-row">
            <div class="template-pills">
              ${templates
                .map(
                  (t) =>
                    `<button class="template-pill ${t.id === tpl.id ? 'active' : ''}" data-comp-template="${escapeHtml(t.id)}">${escapeHtml(t.name)}</button>`
                )
                .join('')}
            </div>
            <button class="small-btn" data-comp-toggle-tpl-editor="1" title="自定义模板默认子步骤 / 新增模板">${
              c.showTemplateEditor ? '完成' : '自定义'
            }</button>
          </div>
          ${templateEditorHtml}
          <input id="composerTitle" class="composer-title" placeholder="便签标题（可选）" value="${escapeHtml(c.title)}" />
          ${
            c.imageDataUrl
              ? `
                <div class="composer-img-preview">
                  <img src="${c.imageDataUrl}" alt="" />
                  <span style="font-size:11.5px;color:rgba(255,255,255,0.55)">已添加图片</span>
                  <div style="flex:1"></div>
                  <button class="small-btn" data-comp-remove-img="1">移除</button>
                </div>
              `
              : ''
          }
          <textarea id="composerBody" class="composer-body" placeholder="输入内容（支持「明天下午3点 评审」自动设提醒、Ctrl+Enter 挂上）...">${escapeHtml(c.body)}</textarea>
          <div id="composerAutoRemHint" class="natural-rem-chip" style="display:none"></div>
          <div class="composer-actions">
            <button class="small-btn" data-comp-priority="1" title="切换优先级">
              <span class="priority-dot" style="background:${pri.color}"></span>
              <span>${pri.label}</span>
            </button>
            <button class="small-btn" data-comp-toggle-rem="1" title="设置提醒">${getQuickReminderLabel()}</button>
            <button class="small-btn" data-comp-paste-img="1" title="粘贴剪贴板图片">贴图</button>
            <button class="small-btn" data-comp-pick-img="1" title="选择本地图片">选图</button>
            <div style="flex:1"></div>
            <button id="btnSubmitComposer" class="small-btn primary" ${canSubmit ? '' : 'disabled'} title="挂上 (Ctrl+Enter)">挂上</button>
          </div>
          ${reminderEditorHtml}
        </div>
      `;

      bindComposerEvents();
      return;
    }

    // 2. 卡片提醒设置浮层
    if (type === 'reminder') {
      const item = state.snapshot?.items.find((it) => it.id === state.popover.taskID);
      if (!item) {
        closePopover();
        return;
      }
      const d = state.reminderDraft;
      const rect = state.popover.anchorRect || { left: 200, bottom: 56 };
      const pos = clampPopoverPosition(rect.left - 220, rect.bottom + 8, 304, 240);

      popoverHostEl.innerHTML = `
        <div class="popover-backdrop" data-close-popover="1"></div>
        <div class="popover-panel" style="width:304px;left:${pos.left}px;top:${pos.top}px">
          ${
            item.reminderAt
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
                  `<button class="${d.repeatRule === r.value ? 'active' : ''}" data-rem-repeat="${r.value}">${r.label}</button>`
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
                  <input id="cardRemVal" class="dark-input" type="number" min="1" style="width:62px" value="${escapeHtml(d.customValue)}" />
                  <select id="cardRemUnit" class="dark-select">
                    <option value="1" ${d.customUnit === 1 ? 'selected' : ''}>分钟</option>
                    <option value="60" ${d.customUnit === 60 ? 'selected' : ''}>小时</option>
                    <option value="1440" ${d.customUnit === 1440 ? 'selected' : ''}>天</option>
                  </select>
                  <button class="small-btn primary" data-rem-apply-custom="1">设定</button>
                  ${item.reminderAt ? '<button class="small-btn" data-rem-clear="1">清除</button>' : ''}
                </div>
              `
              : `
                <input id="cardRemExact" class="dark-input" type="datetime-local" style="width:100%;margin-bottom:9px" value="${escapeHtml(d.exactDateValue)}" />
                <div class="custom-reminder-row" style="justify-content:flex-end">
                  ${item.reminderAt ? '<button class="small-btn" data-rem-clear="1">清除</button>' : ''}
                  <button class="small-btn primary" data-rem-apply-exact="1">设定此时间</button>
                </div>
              `
          }
        </div>
      `;
      return;
    }

    // 3. 显示器选择菜单
    if (type === 'display') {
      const anchor = document.getElementById('btnDisplayMenu')?.getBoundingClientRect();
      const dockEdge = state.snapshot?.settings?.dockEdge || 'top';
      const rawLeft = dockEdge === 'right' ? (anchor ? anchor.left - 220 : 12) : anchor ? anchor.right + 10 : 120;
      const rawTop = anchor ? Math.max(12, anchor.top - 40) : 90;
      const pos = clampPopoverPosition(rawLeft, rawTop, 210, 140);
      const left = pos.left;
      const top = pos.top;
      const { preferredDisplayID, preferredDisplayName } = state.snapshot.settings;
      const isFollow = preferredDisplayID === null || preferredDisplayID === undefined;

      const resolvedIdx = (() => {
        if (isFollow) return -1;
        const byId = state.displays.findIndex((d) => String(d.id) === String(preferredDisplayID));
        if (byId >= 0) return byId;
        return state.displays.findIndex((d) => d.name === preferredDisplayName);
      })();

      popoverHostEl.innerHTML = `
        <div class="popover-backdrop" data-close-popover="1"></div>
        <div class="popover-panel context-menu" style="left:${left}px;top:${top}px">
          <button class="context-menu-item" data-pick-display="follow">
            <span style="width:12px;display:inline-flex">${isFollow ? ICONS.check : ''}</span>
            <span>跟随鼠标所在屏幕</span>
          </button>
          ${state.displays.length > 0 ? '<div class="context-menu-sep"></div>' : ''}
          ${state.displays
            .map(
              (d, idx) => `
              <button class="context-menu-item" data-pick-display="${escapeHtml(d.id)}" data-display-name="${escapeHtml(d.name)}">
                <span style="width:12px;display:inline-flex">${resolvedIdx === idx ? ICONS.check : ''}</span>
                <span>${escapeHtml(d.label)}</span>
              </button>
            `
            )
            .join('')}
        </div>
      `;
      return;
    }

    // 4. 卡片右下角更多操作菜单
    if (type === 'card-menu') {
      const item = state.snapshot?.items.find((it) => it.id === state.popover.taskID);
      if (!item) {
        closePopover();
        return;
      }
      const rect = state.popover.anchorRect || { left: 200, top: 140 };
      const pos = clampPopoverPosition(rect.left - 130, rect.top + 18, 176, 140);

      popoverHostEl.innerHTML = `
        <div class="popover-backdrop" data-close-popover="1"></div>
        <div class="popover-panel context-menu" style="left:${pos.left}px;top:${pos.top}px">
          <button class="context-menu-item" data-card-menu="open-sticker">撕下贴桌面（贴纸模式）</button>
          <button class="context-menu-item" data-card-menu="share-img">生成精美分享图</button>
          <button class="context-menu-item" data-card-menu="copy-md">复制进度（Markdown）</button>
          <div class="context-menu-sep"></div>
          <button class="context-menu-item" data-card-menu="paste-img">粘贴剪贴板图片</button>
          <button class="context-menu-item" data-card-menu="pick-img">选择本地图片...</button>
          ${
            item.imagePath
              ? '<div class="context-menu-sep"></div><button class="context-menu-item danger" data-card-menu="remove-img">移除图片</button>'
              : ''
          }
          <div class="context-menu-sep"></div>
          <button class="context-menu-item danger" data-card-menu="delete-task">删除此便签</button>
        </div>
      `;
    }
  }

  /**
   * 绑定新建浮层的实时输入与快捷键提交事件
   */
  function bindComposerEvents() {
    const titleEl = document.getElementById('composerTitle');
    const bodyEl = document.getElementById('composerBody');
    const submitEl = document.getElementById('btnSubmitComposer');

    const syncSubmitDisabled = () => {
      if (!submitEl) return;
      const c = state.composer;
      submitEl.disabled = !(c.title.trim() || c.body.trim() || c.imageDataUrl);
      // 实时刷新自然语言提醒识别提示条
      const hintEl = document.getElementById('composerAutoRemHint');
      if (hintEl && window.ClipLineExtras) {
        const auto = !c.reminderMinutes && !c.reminderDate ? window.ClipLineExtras.parseNaturalReminder(`${c.title} ${c.body}`) : null;
        if (auto) {
          hintEl.textContent = `✨ 自动识别提醒：${auto.displayText}（${auto.matchedText}）`;
          hintEl.style.display = 'block';
        } else {
          hintEl.style.display = 'none';
        }
      }
    };
    syncSubmitDisabled();

    if (titleEl) {
      titleEl.addEventListener('input', (e) => {
        state.composer.title = e.target.value;
        syncSubmitDisabled();
      });
      titleEl.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          submitComposer();
        }
      });
    }

    if (bodyEl) {
      bodyEl.addEventListener('input', (e) => {
        state.composer.body = e.target.value;
        syncSubmitDisabled();
      });
      bodyEl.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          submitComposer();
        }
      });
    }

    if (submitEl) {
      submitEl.addEventListener('click', () => submitComposer());
    }
  }

  /**
   * 完整重绘悬浮栏视图
   */
  function renderAll() {
    applyLayoutVars();
    renderLeftMenu();
    renderCards();
    if (state.popover) {
      renderPopover();
    }
  }

  // ==================== 事件委托 ====================

  // 左侧菜单点击处理
  leftMenuEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;

    if (action === 'open-composer') {
      if (state.popover?.type === 'composer') {
        closePopover();
      } else {
        openComposer();
      }
    } else if (action === 'toggle-pin') {
      const next = !state.snapshot.settings.isPinned;
      await window.clipline.setPinned(next);
    } else if (action === 'toggle-history') {
      state.showingHistory = !state.showingHistory;
      // 切换待办/历史后同步换行高度与视图上下文
      syncInteractionState();
      applyLayoutVars();
      renderLeftMenu();
      renderCards();
    } else if (action === 'toggle-wrap') {
      // 切换单行横向滚动 / 超出屏幕自动换行
      const nextWrap = !state.snapshot.settings.isWrapMode;
      await window.clipline.setWrapMode(nextWrap);
    } else if (action === 'copy-weekly-report') {
      await window.clipline.copyWeeklyReport();
    } else if (action === 'clear-completed') {
      await window.clipline.clearCompleted();
    } else if (action === 'open-search') {
      window.clipline.activateBar();
      state.isSearching = true;
      syncInteractionState();
      applyLayoutVars();
      renderLeftMenu();
    } else if (action === 'close-search') {
      state.isSearching = false;
      state.searchQuery = '';
      syncInteractionState();
      applyLayoutVars();
      renderLeftMenu();
      renderCards();
    } else if (action === 'open-display-menu') {
      if (state.popover?.type === 'display') {
        closePopover();
      } else {
        window.clipline.activateBar();
        state.popover = { type: 'display' };
        syncInteractionState();
        renderPopover();
      }
    }
  });

  // 卡片区域点击事件委托（木夹子切优先级、子步骤勾选、右上角按钮、更多菜单、打开详情窗）
  cardsTrackEl.addEventListener('click', async (e) => {
    if (state.drag.justDragged) {
      state.drag.justDragged = false;
      return;
    }

    // 点击卡片内的链接胶囊直接在系统浏览器打开，不触发打开详情窗
    const urlBtn = e.target.closest('[data-open-url]');
    if (urlBtn) {
      e.stopPropagation();
      await window.clipline.openExternalUrl(urlBtn.dataset.openUrl);
      return;
    }

    const stepBtn = e.target.closest('[data-step-toggle]');
    if (stepBtn) {
      e.stopPropagation();
      const taskID = stepBtn.dataset.taskId;
      const stepID = stepBtn.dataset.stepToggle;
      const item = state.snapshot?.items.find((it) => it.id === taskID);
      if (item && !item.isCompleted) {
        await window.clipline.toggleChecklistItem(taskID, stepID);
      }
      return;
    }

    // 卡片到期徽标旁的「+10分」一键推迟按钮
    const snoozeBtn = e.target.closest('[data-card-snooze]');
    if (snoozeBtn) {
      e.stopPropagation();
      await window.clipline.snoozeReminder(snoozeBtn.dataset.taskId, Number(snoozeBtn.dataset.cardSnooze));
      return;
    }

    const actionBtn = e.target.closest('[data-card-action]');
    if (actionBtn) {
      e.stopPropagation();
      const action = actionBtn.dataset.cardAction;
      const taskID = actionBtn.dataset.taskId;

      if (action === 'cycle-priority') {
        await window.clipline.cyclePriority(taskID);
      } else if (action === 'copy-md') {
        await window.clipline.copyTaskMarkdown(taskID);
      } else if (action === 'complete') {
        await window.clipline.completeTask(taskID);
      } else if (action === 'restore') {
        await window.clipline.restoreTask(taskID);
      } else if (action === 'delete') {
        await window.clipline.deleteTask(taskID);
      } else if (action === 'reminder') {
        const item = state.snapshot?.items.find((it) => it.id === taskID);
        const defaultDate = item?.reminderAt ? new Date(item.reminderAt) : new Date(Date.now() + 3600 * 1000);
        const minDate = new Date(Date.now() + 60 * 1000);
        state.reminderDraft.exactDateValue = toDateTimeLocalValue(defaultDate > minDate ? defaultDate : minDate);
        state.reminderDraft.repeatRule = item?.reminderRepeat || 'none';
        state.popover = {
          type: 'reminder',
          taskID,
          anchorRect: actionBtn.getBoundingClientRect()
        };
        window.clipline.activateBar();
        syncInteractionState();
        renderCards();
        renderPopover();
      } else if (action === 'more') {
        state.popover = {
          type: 'card-menu',
          taskID,
          anchorRect: actionBtn.getBoundingClientRect()
        };
        window.clipline.activateBar();
        syncInteractionState();
        renderCards();
        renderPopover();
      }
      return;
    }

    const openTarget = e.target.closest('[data-card-open]');
    if (openTarget) {
      await window.clipline.openNoteWindow(openTarget.dataset.cardOpen);
    }
  });

  // 浮层内部事件委托
  popoverHostEl.addEventListener('click', async (e) => {
    if (e.target.closest('[data-close-popover]')) {
      closePopover();
      return;
    }

    // 新建浮层内部动作
    // 切换新建自定义模板并同步编辑草稿
    const compTplBtn = e.target.closest('[data-comp-template]');
    if (compTplBtn) {
      const nextTplId = compTplBtn.dataset.compTemplate;
      const found = getTemplates().find((t) => t.id === nextTplId);
      if (found) {
        state.composer.templateId = found.id;
        if (state.composer.showTemplateEditor) {
          state.composer.editTplName = found.name;
          state.composer.editTplSteps = (found.steps || []).join('\n');
        }
        renderPopover();
      }
      return;
    }
    if (e.target.closest('[data-comp-toggle-tpl-editor]')) {
      const tpl = getActiveTemplate();
      state.composer.showTemplateEditor = !state.composer.showTemplateEditor;
      if (state.composer.showTemplateEditor) {
        state.composer.editTplName = tpl.name;
        state.composer.editTplSteps = (tpl.steps || []).join('\n');
      }
      renderPopover();
      return;
    }
    if (e.target.closest('[data-tpl-save]')) {
      const tpl = getActiveTemplate();
      const name = (document.getElementById('tplNameInput')?.value || '').trim();
      const steps = (document.getElementById('tplStepsInput')?.value || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (name) {
        await window.clipline.saveTemplate(tpl.id, name, steps);
        state.composer.showTemplateEditor = false;
        renderPopover();
      }
      return;
    }
    if (e.target.closest('[data-tpl-add]')) {
      const tpl = getActiveTemplate();
      const rawName = (document.getElementById('tplNameInput')?.value || '').trim();
      const name = !rawName || rawName === tpl.name ? `模板${getTemplates().length + 1}` : rawName;
      const steps = (document.getElementById('tplStepsInput')?.value || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const added = await window.clipline.addTemplate(name, steps);
      if (added && added.id) {
        state.composer.templateId = added.id;
      }
      state.composer.showTemplateEditor = false;
      renderPopover();
      return;
    }
    if (e.target.closest('[data-tpl-del]')) {
      const tpl = getActiveTemplate();
      await window.clipline.deleteTemplate(tpl.id);
      state.composer.templateId = getTemplates().find((t) => t.id !== tpl.id)?.id || 'requirement';
      state.composer.showTemplateEditor = false;
      renderPopover();
      return;
    }
    const compRepeatBtn = e.target.closest('[data-comp-rem-repeat]');
    if (compRepeatBtn) {
      state.composer.reminderRepeat = compRepeatBtn.dataset.compRemRepeat;
      renderPopover();
      return;
    }
    if (e.target.closest('[data-comp-priority]')) {
      const cur = state.composer.priority;
      state.composer.priority = (PRIORITY_META[cur] || PRIORITY_META.normal).next;
      renderPopover();
      return;
    }
    if (e.target.closest('[data-comp-toggle-rem]')) {
      state.composer.showReminderEditor = !state.composer.showReminderEditor;
      renderPopover();
      return;
    }
    if (e.target.closest('[data-comp-remove-img]')) {
      state.composer.imageDataUrl = null;
      renderPopover();
      return;
    }
    if (e.target.closest('[data-comp-paste-img]')) {
      const dataUrl = await window.clipline.readClipboardImage();
      if (dataUrl) {
        state.composer.imageDataUrl = dataUrl;
        renderPopover();
      } else {
        showToast('剪贴板里没有图片');
      }
      return;
    }
    if (e.target.closest('[data-comp-pick-img]')) {
      const res = await window.clipline.pickImageFromDisk(null);
      if (res && res.dataUrl) {
        state.composer.imageDataUrl = res.dataUrl;
        renderPopover();
      }
      return;
    }
    const compModeBtn = e.target.closest('[data-comp-rem-mode]');
    if (compModeBtn) {
      state.composer.reminderMode = compModeBtn.dataset.compRemMode;
      renderPopover();
      return;
    }
    const compPresetBtn = e.target.closest('[data-comp-rem-preset]');
    if (compPresetBtn) {
      state.composer.reminderMinutes = Number(compPresetBtn.dataset.compRemPreset);
      state.composer.reminderDate = null;
      state.composer.showReminderEditor = false;
      renderPopover();
      return;
    }
    if (e.target.closest('[data-comp-rem-clear]')) {
      state.composer.reminderMinutes = null;
      state.composer.reminderDate = null;
      state.composer.showReminderEditor = false;
      renderPopover();
      return;
    }
    if (e.target.closest('[data-comp-rem-apply-custom]')) {
      const val = parseInt(document.getElementById('compCustomVal')?.value || '', 10);
      const unit = parseInt(document.getElementById('compCustomUnit')?.value || '1440', 10);
      if (val > 0) {
        state.composer.customValue = String(val);
        state.composer.customUnit = unit;
        state.composer.reminderMinutes = val * unit;
        state.composer.reminderDate = null;
        state.composer.showReminderEditor = false;
        renderPopover();
      }
      return;
    }
    if (e.target.closest('[data-comp-rem-apply-exact]')) {
      const raw = document.getElementById('compExactDate')?.value;
      if (raw) {
        const parsed = new Date(raw);
        if (!Number.isNaN(parsed.getTime())) {
          state.composer.exactDateValue = raw;
          state.composer.reminderDate = parsed.toISOString();
          state.composer.reminderMinutes = null;
          state.composer.showReminderEditor = false;
          renderPopover();
        }
      }
      return;
    }

    // 卡片提醒弹窗动作（支持推迟与周期重复）
    const remSnoozeBtn = e.target.closest('[data-rem-snooze]');
    if (remSnoozeBtn && state.popover?.taskID) {
      await window.clipline.snoozeReminder(state.popover.taskID, Number(remSnoozeBtn.dataset.remSnooze));
      closePopover();
      return;
    }
    const remRepeatBtn = e.target.closest('[data-rem-repeat]');
    if (remRepeatBtn) {
      state.reminderDraft.repeatRule = remRepeatBtn.dataset.remRepeat;
      renderPopover();
      return;
    }
    const remModeBtn = e.target.closest('[data-rem-mode]');
    if (remModeBtn) {
      state.reminderDraft.mode = remModeBtn.dataset.remMode;
      renderPopover();
      return;
    }
    const remPresetBtn = e.target.closest('[data-rem-preset]');
    if (remPresetBtn && state.popover?.taskID) {
      await window.clipline.setReminderMinutes(
        state.popover.taskID,
        Number(remPresetBtn.dataset.remPreset),
        state.reminderDraft.repeatRule
      );
      closePopover();
      return;
    }
    if (e.target.closest('[data-rem-clear]') && state.popover?.taskID) {
      await window.clipline.setReminderDate(state.popover.taskID, null);
      closePopover();
      return;
    }
    if (e.target.closest('[data-rem-apply-custom]') && state.popover?.taskID) {
      const val = parseInt(document.getElementById('cardRemVal')?.value || '', 10);
      const unit = parseInt(document.getElementById('cardRemUnit')?.value || '1440', 10);
      if (val > 0) {
        state.reminderDraft.customValue = String(val);
        state.reminderDraft.customUnit = unit;
        await window.clipline.setReminderMinutes(state.popover.taskID, val * unit, state.reminderDraft.repeatRule);
        closePopover();
      }
      return;
    }
    if (e.target.closest('[data-rem-apply-exact]') && state.popover?.taskID) {
      const raw = document.getElementById('cardRemExact')?.value;
      if (raw) {
        const parsed = new Date(raw);
        if (!Number.isNaN(parsed.getTime())) {
          await window.clipline.setReminderDate(
            state.popover.taskID,
            parsed.toISOString(),
            state.reminderDraft.repeatRule
          );
          closePopover();
        }
      }
      return;
    }

    // 显示器选择菜单动作
    const displayBtn = e.target.closest('[data-pick-display]');
    if (displayBtn) {
      const val = displayBtn.dataset.pickDisplay;
      if (val === 'follow') {
        await window.clipline.selectDisplay(null, null);
      } else {
        await window.clipline.selectDisplay(val, displayBtn.dataset.displayName || '外接屏');
      }
      closePopover();
      return;
    }

    // 卡片更多菜单动作
    const cardMenuBtn = e.target.closest('[data-card-menu]');
    if (cardMenuBtn && state.popover?.taskID) {
      const taskID = state.popover.taskID;
      const action = cardMenuBtn.dataset.cardMenu;
      closePopover();
      if (action === 'open-sticker') {
        await window.clipline.openStickyNote(taskID);
      } else if (action === 'share-img') {
        const item = state.snapshot?.items.find((it) => it.id === taskID);
        if (item && window.ClipLineExtras) {
          const isLight = document.documentElement.dataset.theme === 'light';
          const dataUrl = await window.ClipLineExtras.renderShareCardDataUrl(item, isLight, toFileUrl);
          await window.clipline.copyImageDataUrl(dataUrl);
        }
      } else if (action === 'copy-md') {
        await window.clipline.copyTaskMarkdown(taskID);
      } else if (action === 'paste-img') {
        const dataUrl = await window.clipline.readClipboardImage();
        if (dataUrl) {
          await window.clipline.attachImageFromDataUrl(taskID, dataUrl);
        } else {
          showToast('剪贴板里没有图片');
        }
      } else if (action === 'pick-img') {
        await window.clipline.pickImageFromDisk(taskID);
      } else if (action === 'remove-img') {
        await window.clipline.removeImage(taskID);
      } else if (action === 'delete-task') {
        await window.clipline.deleteTask(taskID);
      }
    }
  });

  // ==================== 卡片拖拽排序（单行横向 + 换行二维网格） ====================

  let pendingDrag = null;

  cardsTrackEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || state.showingHistory) return;
    if (e.target.closest('button')) return;
    const wrap = e.target.closest('[data-task-wrap]');
    if (!wrap) return;
    pendingDrag = {
      taskID: wrap.dataset.taskWrap,
      startX: e.clientX,
      startY: e.clientY,
      pointerId: e.pointerId
    };
  });

  window.addEventListener('pointermove', async (e) => {
    if (!pendingDrag && !state.drag.active) return;

    const dockEdge = state.snapshot?.settings?.dockEdge || 'top';
    const isVertical = dockEdge === 'left' || dockEdge === 'right';
    const isWrap = Boolean(state.snapshot?.settings?.isWrapMode);
    const allowVertical = isWrap || isVertical;
    const allowHorizontal = !isVertical || (isWrap && state.wrapCols > 1);

    if (pendingDrag && !state.drag.active) {
      const dx = Math.abs(e.clientX - pendingDrag.startX);
      const dy = Math.abs(e.clientY - pendingDrag.startY);
      if (allowVertical ? Math.hypot(dx, dy) < 6 : dx < 6) return;
      state.drag.active = true;
      state.drag.taskID = pendingDrag.taskID;
      state.drag.startX = pendingDrag.startX;
      state.drag.startY = pendingDrag.startY;
      state.drag.movedSlots = 0;
      state.drag.movedRows = 0;
      state.drag.visualOffsetX = 0;
      state.drag.visualOffsetY = 0;
      syncInteractionState();
    }

    if (!state.drag.active || !state.snapshot) return;

    const cols = Math.max(1, state.wrapCols);
    const stepX = state.snapshot.settings.cardWidth + 14;
    const stepY = state.snapshot.settings.cardHeight + 22;
    let visualX = allowHorizontal ? e.clientX - state.drag.startX - state.drag.movedSlots * stepX : 0;
    let visualY = allowVertical ? e.clientY - state.drag.startY - state.drag.movedRows * stepY : 0;

    const ordered = getActiveItems();
    const curIdx = ordered.findIndex((it) => it.id === state.drag.taskID);

    // 水平换位：多行/侧边模式下仅允许在同一行内左右换位，避免跨行视觉跳动
    const canMoveRight =
      allowHorizontal && curIdx >= 0 && curIdx + 1 < ordered.length && (!allowVertical || (curIdx % cols) + 1 < cols);
    const canMoveLeft = allowHorizontal && curIdx > 0 && (!allowVertical || curIdx % cols > 0);

    if (visualX > stepX * 0.52 && canMoveRight) {
      const nextID = ordered[curIdx + 1].id;
      state.drag.movedSlots += 1;
      visualX -= stepX;
      state.drag.visualOffsetX = visualX;
      state.drag.visualOffsetY = visualY;
      await window.clipline.moveActiveTask(state.drag.taskID, nextID);
    } else if (visualX < -stepX * 0.52 && canMoveLeft) {
      const prevID = ordered[curIdx - 1].id;
      state.drag.movedSlots -= 1;
      visualX += stepX;
      state.drag.visualOffsetX = visualX;
      state.drag.visualOffsetY = visualY;
      await window.clipline.moveActiveTask(state.drag.taskID, prevID);
    } else if (allowVertical && visualY > stepY * 0.52 && curIdx >= 0 && curIdx + cols < ordered.length) {
      // 换行或侧边模式下向下换位
      const downID = ordered[curIdx + cols].id;
      state.drag.movedRows += 1;
      visualY -= stepY;
      state.drag.visualOffsetX = visualX;
      state.drag.visualOffsetY = visualY;
      await window.clipline.moveActiveTask(state.drag.taskID, downID);
    } else if (allowVertical && visualY < -stepY * 0.52 && curIdx - cols >= 0) {
      // 换行或侧边模式下向上换位
      const upID = ordered[curIdx - cols].id;
      state.drag.movedRows -= 1;
      visualY += stepY;
      state.drag.visualOffsetX = visualX;
      state.drag.visualOffsetY = visualY;
      await window.clipline.moveActiveTask(state.drag.taskID, upID);
    } else {
      state.drag.visualOffsetX = visualX;
      state.drag.visualOffsetY = visualY;
      const draggingEl = cardsTrackEl.querySelector(`[data-task-wrap="${state.drag.taskID}"]`);
      if (draggingEl) {
        draggingEl.classList.add('dragging');
        draggingEl.style.setProperty('--drag-x', `${visualX}px`);
        draggingEl.style.setProperty('--drag-y', `${visualY}px`);
      }
    }
  });

  window.addEventListener('pointerup', () => {
    pendingDrag = null;
    if (!state.drag.active) return;
    state.drag.active = false;
    state.drag.taskID = null;
    state.drag.movedSlots = 0;
    state.drag.movedRows = 0;
    state.drag.visualOffsetX = 0;
    state.drag.visualOffsetY = 0;
    state.drag.justDragged = true;
    setTimeout(() => {
      state.drag.justDragged = false;
    }, 80);
    syncInteractionState();
    renderCards();
  });

  // 鼠标滚轮：单行顶/底模式将垂直滚轮转为横向滚动；换行或侧边停靠保留原生垂直滚动
  cardsScrollEl.addEventListener(
    'wheel',
    (e) => {
      const dockEdge = state.snapshot?.settings?.dockEdge || 'top';
      if (state.snapshot?.settings?.isWrapMode || dockEdge === 'left' || dockEdge === 'right') return;
      const checklistEl = e.target.closest('.card-checklist');
      if (checklistEl && checklistEl.scrollHeight > checklistEl.clientHeight) {
        return;
      }
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        cardsScrollEl.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    },
    { passive: false }
  );

  // ==================== 边缘缩放手柄拖拽调卡片尺寸（适配四边方向） ====================

  let resizeStartX = 0;
  let resizeStartY = 0;
  let resizeBaseHeight = 204;
  // 换行模式下记录开始拖拽时的行数，使多行拖拽位移与卡片单行高度变化成等比
  let resizeStartRows = 1;

  resizeBarEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !state.snapshot) return;
    e.preventDefault();
    state.isResizing = true;
    resizeStartX = e.screenX;
    resizeStartY = e.screenY;
    resizeBaseHeight = state.snapshot.settings.panelHeight;
    const dockEdge = state.snapshot.settings.dockEdge || 'top';
    if (state.snapshot.settings.isWrapMode && dockEdge !== 'left' && dockEdge !== 'right') {
      const list = state.showingHistory ? getCompletedItems() : getActiveItems();
      resizeStartRows = Math.max(1, Math.ceil(Math.max(1, list.length) / Math.max(1, state.wrapCols)));
    } else {
      resizeStartRows = 1;
    }
    resizeBarEl.classList.add('resizing');
    syncInteractionState();
  });

  window.addEventListener('pointermove', (e) => {
    if (!state.isResizing || !state.snapshot) return;
    const dockEdge = state.snapshot.settings.dockEdge || 'top';
    let delta = 0;
    if (dockEdge === 'bottom') delta = -(e.screenY - resizeStartY) / resizeStartRows;
    else if (dockEdge === 'left') delta = e.screenX - resizeStartX;
    else if (dockEdge === 'right') delta = -(e.screenX - resizeStartX);
    else delta = (e.screenY - resizeStartY) / resizeStartRows;
    window.clipline.setPanelHeight(resizeBaseHeight + delta);
  });

  window.addEventListener('pointerup', () => {
    if (!state.isResizing) return;
    state.isResizing = false;
    resizeStartRows = 1;
    resizeBarEl.classList.remove('resizing');
    syncInteractionState();
  });

  // ==================== 拖放文件/图片/文字到悬浮栏与单个卡片 ====================

  barStageEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    const cardWrap = e.target.closest('[data-task-wrap]');
    barStageEl.classList.toggle('drop-targeted', !cardWrap);
    cardsTrackEl.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target'));
    if (cardWrap) cardWrap.classList.add('drop-target');
  });

  barStageEl.addEventListener('dragleave', (e) => {
    if (!barStageEl.contains(e.relatedTarget)) {
      barStageEl.classList.remove('drop-targeted');
      cardsTrackEl.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target'));
    }
  });

  barStageEl.addEventListener('drop', async (e) => {
    e.preventDefault();
    barStageEl.classList.remove('drop-targeted');
    cardsTrackEl.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target'));

    const cardWrap = e.target.closest('[data-task-wrap]');
    const targetTaskID = cardWrap?.dataset.taskWrap || null;
    const files = Array.from(e.dataTransfer?.files || []);

    // 拖入单个卡片：优先通过磁盘路径附加，WebView2 无路径时改用 FileReader 读取图片 DataURL
    if (targetTaskID && files.length > 0) {
      const file = files[0];
      const filePath = window.clipline.getFilePath(file);
      if (filePath) {
        await window.clipline.attachImageFromFilePath(targetTaskID, filePath);
        return;
      }
      if (file.type && file.type.startsWith('image/')) {
        const dataUrl = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.onerror = () => resolve('');
          reader.readAsDataURL(file);
        });
        if (dataUrl) {
          await window.clipline.attachImageFromDataUrl(targetTaskID, dataUrl);
          return;
        }
      }
    }

    // 拖入顶部悬浮栏：支持本地图片/文本文件或纯文本拖拽（兼容 WebView2 FileReader 回退）
    if (files.length > 0) {
      for (const file of files) {
        const filePath = window.clipline.getFilePath(file);
        if (filePath) {
          await window.clipline.handleDroppedFile(filePath);
          continue;
        }
        const baseName = (file.name || '').replace(/\.[^.]+$/, '');
        if (file.type && file.type.startsWith('image/')) {
          const dataUrl = await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
            reader.onerror = () => resolve('');
            reader.readAsDataURL(file);
          });
          if (dataUrl) {
            await window.clipline.addTask({ title: baseName, body: '', imageDataUrl: dataUrl });
            showToast('已挂上图片便签');
          }
        } else if (file.size > 0 && file.size <= 512 * 1024) {
          const text = (await file.text()).slice(0, 400).trim();
          if (text) {
            await window.clipline.addTask({ title: baseName, body: text });
            showToast('已挂上文字便签');
          }
        }
      }
      return;
    }

    const plainText = (e.dataTransfer?.getData('text/plain') || '').trim();
    if (plainText) {
      await window.clipline.addTask({ title: '', body: plainText });
      showToast('已挂上文字便签');
    }
  });

  // ==================== 钉住常驻模式下透明空白区鼠标穿透 ====================

  /**
   * 汇总当前页面中所有可交互元素矩形并上报后端，供 Tauri 原生光标轮询安全切换空白穿透
   */
  function syncInteractiveRects() {
    if (typeof window.clipline.reportInteractiveRects !== 'function') return;
    const nodes = document.querySelectorAll('.left-menu, .card-wrap, .resize-bar, .popover-panel');
    const rects = [];
    nodes.forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        rects.push({
          x: Math.floor(r.left),
          y: Math.floor(r.top),
          width: Math.ceil(r.width),
          height: Math.ceil(r.height)
        });
      }
    });
    window.clipline.reportInteractiveRects(rects);
  }

  // 监听 DOM 与滚动变化，节流同步可交互热区
  let rectSyncQueued = false;
  function queueSyncInteractiveRects() {
    if (rectSyncQueued) return;
    rectSyncQueued = true;
    requestAnimationFrame(() => {
      rectSyncQueued = false;
      syncInteractiveRects();
    });
  }
  new MutationObserver(queueSyncInteractiveRects).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style', 'class']
  });
  window.addEventListener('resize', queueSyncInteractiveRects);
  cardsScrollEl.addEventListener('scroll', queueSyncInteractiveRects, { passive: true });

  window.addEventListener('pointermove', (e) => {
    if (!state.snapshot?.settings?.isPinned || state.popover || state.isResizing || state.drag.active) {
      window.clipline.setIgnoreMouseEvents(false);
      return;
    }
    const interactive = e.target.closest('.left-menu, .card-wrap, .resize-bar, .popover-panel');
    window.clipline.setIgnoreMouseEvents(!interactive);
  });

  // ==================== 局部快捷键（Ctrl+F 搜索、Ctrl+V 粘贴、Esc 收起） ====================

  window.addEventListener('keydown', async (e) => {
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    const isEditing = tag === 'input' || tag === 'textarea';

    if (e.key === 'Escape') {
      if (state.popover) {
        closePopover();
        return;
      }
      if (state.isSearching) {
        state.isSearching = false;
        state.searchQuery = '';
        syncInteractionState();
        applyLayoutVars();
        renderLeftMenu();
        renderCards();
        return;
      }
      if (!state.snapshot?.settings?.isPinned) {
        window.clipline.hideBar(true);
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      state.isSearching = true;
      syncInteractionState();
      applyLayoutVars();
      renderLeftMenu();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && !isEditing) {
      e.preventDefault();
      await window.clipline.pasteFromClipboard('bar');
    }
  });

  // 窗口宽度变化（如跨显示器切换）时重新计算换行模式列数与面板高度
  window.addEventListener('resize', () => {
    applyLayoutVars();
  });

  // ==================== 主进程状态与指令订阅 ====================

  window.clipline.onStateUpdate(({ snapshot, displays }) => {
    state.snapshot = snapshot;
    state.displays = displays || [];
    renderAll();
  });

  window.clipline.onBarCommand(({ command, data }) => {
    if (command === 'open-composer') {
      openComposer();
    } else if (command === 'open-search') {
      state.isSearching = true;
      syncInteractionState();
      applyLayoutVars();
      renderLeftMenu();
    } else if (command === 'open-history') {
      state.showingHistory = true;
      syncInteractionState();
      applyLayoutVars();
      renderLeftMenu();
      renderCards();
    } else if (command === 'play-reminder-sound') {
      playReminderChime();
    } else if (command === 'toast') {
      showToast(data);
    }
  });

  // 初始化拉取首屏状态
  window.clipline.getState().then(({ snapshot, displays }) => {
    state.snapshot = snapshot;
    state.displays = displays || [];
    renderAll();
  });
})();
