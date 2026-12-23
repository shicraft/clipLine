// 核心依赖：文件系统、路径拼接与 UUID 生成
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// 面板高度边界与默认值（与 macOS 版保持一致）
const MIN_PANEL_HEIGHT = 196;
const MAX_PANEL_HEIGHT = 460;
const DEFAULT_PANEL_HEIGHT = 204;

// 便签栏停靠显示位置定义（支持屏幕四边任意区域）
const DOCK_EDGES = [
  { value: 'top', label: '顶部（默认）', shortLabel: '顶部' },
  { value: 'bottom', label: '底部', shortLabel: '底部' },
  { value: 'left', label: '左侧', shortLabel: '左侧' },
  { value: 'right', label: '右侧', shortLabel: '右侧' }
];

// 鼠标悬停触发边缘定义（默认跟随显示位置，也可自由指定任意一边）
const HOVER_EDGES = [
  { value: 'followDock', label: '跟随显示位置（默认）' },
  { value: 'top', label: '屏幕顶边' },
  { value: 'bottom', label: '屏幕底边' },
  { value: 'left', label: '屏幕左边' },
  { value: 'right', label: '屏幕右边' }
];

// 边缘悬停触发热区范围定义（居中模式避开 Windows 浏览器右上角关闭按钮）
const TOP_HOVER_MODES = [
  { value: 'safeCenter', label: '居中触发（避开关闭按钮，推荐）' },
  { value: 'full', label: '整边触发（顶边自动避开关闭按钮）' },
  { value: 'leftHalf', label: '前半区触发（左半/上半）' },
  { value: 'rightHalf', label: '后半区触发（右半/下半）' },
  { value: 'disabled', label: '关闭悬停（仅 Ctrl+Alt+N / 小挂件唤出）' }
];

// 任务优先级配置：决定木夹子配色与点击循环顺序
const PRIORITY_META = {
  normal: {
    label: '普通',
    next: 'medium',
    clipColor: 'rgb(199, 156, 110)',
    clipShadowColor: 'rgb(143, 105, 66)'
  },
  medium: {
    label: '重要',
    next: 'urgent',
    clipColor: 'rgb(235, 153, 56)',
    clipShadowColor: 'rgb(173, 102, 28)'
  },
  urgent: {
    label: '紧急',
    next: 'normal',
    clipColor: 'rgb(227, 79, 74)',
    clipShadowColor: 'rgb(161, 43, 41)'
  }
};

/**
 * 数字补零工具（用于格式化日期时间字符串）
 */
function pad2(num) {
  return String(num).padStart(2, '0');
}

/**
 * 格式化短时间：MM-dd HH:mm:ss（14 字符）
 */
function formatShortTime(dateInput) {
  if (!dateInput) return null;
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/**
 * 格式化完整时间：yyyy-MM-dd HH:mm:ss（19 字符）
 */
function formatFullTime(dateInput) {
  if (!dateInput) return null;
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/**
 * 格式化提醒具体时间点：MM-dd HH:mm
 */
function formatReminderExactTime(dateInput) {
  if (!dateInput) return null;
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * 计算卡片随机微倾角（基于 UUID 确定性散列，与 macOS 版公式完全一致）
 */
function computeTiltAngle(id) {
  let seed = 0;
  for (let i = 0; i < id.length; i += 1) {
    seed += id.charCodeAt(i);
  }
  const bucket = (seed % 7) - 3;
  return bucket * 0.52;
}

/**
 * 规范化单个子步骤对象，兼容旧版仅含 isDone 的 tasks.json
 */
function normalizeChecklistItem(raw) {
  const id = typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID();
  const text = typeof raw.text === 'string' ? raw.text : '';
  let progress;
  if (typeof raw.progress === 'number' && Number.isFinite(raw.progress)) {
    progress = Math.min(Math.max(Math.round(raw.progress), 0), 100);
  } else {
    progress = raw.isDone ? 100 : 0;
  }
  return {
    id,
    text,
    progress,
    isDone: progress >= 100
  };
}

/**
 * 规范化单条任务便签对象，补齐缺省字段确保向前兼容
 */
function normalizeTaskItem(raw) {
  const id = typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID();
  const createdDate = raw.createdAt ? new Date(raw.createdAt) : new Date();
  const createdAt = Number.isNaN(createdDate.getTime()) ? new Date().toISOString() : createdDate.toISOString();
  const createdEpoch = new Date(createdAt).getTime() / 1000;
  const priority = PRIORITY_META[raw.priority] ? raw.priority : 'normal';
  const checklist = Array.isArray(raw.checklist) ? raw.checklist.map(normalizeChecklistItem) : [];

  return {
    id,
    title: typeof raw.title === 'string' ? raw.title : '',
    body: typeof raw.body === 'string' ? raw.body : '',
    imageFileName: typeof raw.imageFileName === 'string' && raw.imageFileName ? raw.imageFileName : null,
    priority,
    checklist,
    sortOrder: typeof raw.sortOrder === 'number' && Number.isFinite(raw.sortOrder) ? raw.sortOrder : -createdEpoch,
    createdAt,
    completedAt: raw.completedAt ? new Date(raw.completedAt).toISOString() : null,
    reminderAt: raw.reminderAt ? new Date(raw.reminderAt).toISOString() : null,
    reminderFired: Boolean(raw.reminderFired),
    tiltAngle: typeof raw.tiltAngle === 'number' && Number.isFinite(raw.tiltAngle) ? raw.tiltAngle : computeTiltAngle(id)
  };
}

/**
 * 计算子步骤清单总进度信息（比例、整数百分比与文案）
 */
function getChecklistProgress(item) {
  if (!item.checklist || item.checklist.length === 0) {
    return { ratio: null, percent: null, text: null };
  }
  const total = item.checklist.reduce((sum, step) => sum + step.progress, 0);
  const ratio = total / (item.checklist.length * 100);
  const percent = Math.round(ratio * 100);
  const doneCount = item.checklist.filter((step) => step.isDone).length;
  return {
    ratio,
    percent,
    text: `${doneCount}/${item.checklist.length} · ${percent}%`
  };
}

/**
 * 判断便签是否匹配搜索关键词（支持标题、正文与子步骤）
 */
function taskMatchesQuery(item, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  if (item.title.toLowerCase().includes(q) || item.body.toLowerCase().includes(q)) {
    return true;
  }
  return item.checklist.some((step) => step.text.toLowerCase().includes(q));
}

/**
 * 判断便签提醒是否已到期
 */
function isTaskReminderDue(item, now = new Date()) {
  if (!item.reminderAt || item.completedAt) return false;
  return new Date(item.reminderAt).getTime() <= now.getTime();
}

/**
 * 生成提醒倒计时标签文案（如：剩 15 分、剩 2天、已到期）
 */
function getReminderText(item, now = new Date()) {
  if (!item.reminderAt || item.completedAt) return null;
  const remaining = Math.floor((new Date(item.reminderAt).getTime() - now.getTime()) / 1000);
  if (remaining <= 0) return '已到期';
  const minutes = Math.floor((remaining + 59) / 60);
  if (minutes < 60) return `剩 ${minutes} 分`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const remMin = minutes % 60;
    return remMin === 0 ? `剩 ${hours} 小时` : `剩 ${hours}h${remMin}m`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours === 0 ? `剩 ${days}天` : `剩 ${days}天${remHours}h`;
}

/**
 * 生成系统通知摘要文案
 */
function getNotificationSummary(item) {
  if (item.title) return item.title;
  if (item.body) return item.body;
  if (item.checklist && item.checklist.length > 0 && item.checklist[0].text) {
    return item.checklist[0].text;
  }
  return '有一张待处理的图片便签已到期';
}

/**
 * 原子写入文件（先写临时文件再重命名，避免异常断电损坏数据）
 */
function atomicWriteFile(filePath, content) {
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, content);
  fs.renameSync(tempPath, filePath);
}

/**
 * 管理任务列表、子清单、拖拽排序、搜索、本地持久化与定时提醒调度
 */
class TaskStore {
  /**
   * @param {object} options
   * @param {string} options.storageDirectory 本地数据目录（存放 tasks.json、settings.json 与 images/）
   * @param {boolean} [options.enableTimer=true] 是否启动 5 秒定时提醒轮询
   * @param {Function} [options.onChange] 状态变更通知回调
   * @param {Function} [options.onReminderTriggered] 提醒到期触发回调
   */
  constructor({ storageDirectory, enableTimer = true, onChange = null, onReminderTriggered = null }) {
    // 持久化目录与关键文件路径
    this.storageDirectory = storageDirectory;
    this.tasksFilePath = path.join(storageDirectory, 'tasks.json');
    this.settingsFilePath = path.join(storageDirectory, 'settings.json');
    this.imagesDirectory = path.join(storageDirectory, 'images');

    // 业务状态与用户偏好设置
    this.items = [];
    this.settings = {
      isPinned: false,
      // 单行/换行模式开关（false=单行横向滚动，true=超出屏幕自动换行）
      isWrapMode: false,
      // 便签栏停靠边（top / bottom / left / right）
      dockEdge: 'top',
      // 悬停触发边缘（followDock / top / bottom / left / right）
      hoverEdge: 'followDock',
      // Windows 默认采用居中避角模式，避免在顶边停靠时遮挡浏览器右上角关闭按钮
      topHoverMode: 'safeCenter',
      // Windows 托盘易折叠，默认在便签栏隐藏时显示可爱的桌面小挂件
      showDesktopHint: true,
      preferredDisplayID: null,
      preferredDisplayName: null,
      panelHeight: DEFAULT_PANEL_HEIGHT
    };

    // 外部回调与定时器句柄
    this.onChange = onChange;
    this.onReminderTriggered = onReminderTriggered;
    this.tickTimer = null;

    fs.mkdirSync(this.imagesDirectory, { recursive: true });
    this.loadSettings();
    this.loadTasks();

    if (enableTimer) {
      this.startTicker();
    }
  }

  /**
   * 按用户偏好解析目标显示器索引：优先精确 ID 匹配，其次同名兜底，断开则降级为 null（跟随鼠标）
   */
  static resolvePreferredDisplayIndex(preferredID, preferredName, displays) {
    if (preferredID === null || preferredID === undefined) return null;
    const exact = displays.findIndex((d) => String(d.id) === String(preferredID));
    if (exact >= 0) return exact;
    if (preferredName) {
      const byName = displays.findIndex((d) => d.name === preferredName);
      if (byName >= 0) return byName;
    }
    return null;
  }

  /**
   * 评估光标是否命中当前配置的边缘悬停热区（支持四边触发，且在 Windows 顶边自动避开右上角浏览器关闭按钮）
   */
  static matchesHoverZone(mouse, screenBounds, { dockEdge = 'top', hoverEdge = 'followDock', mode = 'safeCenter', isWindows = true } = {}) {
    if (!mouse || !screenBounds || mode === 'disabled') return false;
    const edge = hoverEdge === 'followDock' ? dockEdge : hoverEdge;
    const threshold = 4;
    let progress = 0;

    if (edge === 'top') {
      if (mouse.x < screenBounds.x || mouse.x > screenBounds.x + screenBounds.width || mouse.y > screenBounds.y + threshold) {
        return false;
      }
      // Windows 顶边无系统状态栏，右上角 165px 留给最大化窗口的最小化/最大化/关闭按钮
      if (isWindows && mouse.x >= screenBounds.x + screenBounds.width - 165) {
        return false;
      }
      progress = (mouse.x - screenBounds.x) / Math.max(1, screenBounds.width);
    } else if (edge === 'bottom') {
      if (
        mouse.x < screenBounds.x ||
        mouse.x > screenBounds.x + screenBounds.width ||
        mouse.y < screenBounds.y + screenBounds.height - threshold
      ) {
        return false;
      }
      progress = (mouse.x - screenBounds.x) / Math.max(1, screenBounds.width);
    } else if (edge === 'left') {
      if (mouse.y < screenBounds.y || mouse.y > screenBounds.y + screenBounds.height || mouse.x > screenBounds.x + threshold) {
        return false;
      }
      progress = (mouse.y - screenBounds.y) / Math.max(1, screenBounds.height);
    } else if (edge === 'right') {
      if (
        mouse.y < screenBounds.y ||
        mouse.y > screenBounds.y + screenBounds.height ||
        mouse.x < screenBounds.x + screenBounds.width - threshold
      ) {
        return false;
      }
      progress = (mouse.y - screenBounds.y) / Math.max(1, screenBounds.height);
    } else {
      return false;
    }

    if (mode === 'safeCenter') return progress >= 0.18 && progress <= 0.80;
    if (mode === 'full') return true;
    if (mode === 'leftHalf') return progress < 0.5;
    if (mode === 'rightHalf') return progress >= 0.5;
    return false;
  }

  /**
   * 销毁定时器资源（应用退出时调用）
   */
  dispose() {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  /**
   * 获取指定 ID 的便签对象
   */
  getItem(id) {
    return this.items.find((item) => item.id === id) || null;
  }

  /**
   * 获取当前未完成便签列表（按 sortOrder 升序，支持搜索过滤）
   */
  getActiveItems(searchQuery = '') {
    return this.items
      .filter((item) => !item.completedAt && taskMatchesQuery(item, searchQuery))
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }

  /**
   * 获取当前已完成便签列表（按完成时间倒序，支持搜索过滤）
   */
  getCompletedItems(searchQuery = '') {
    return this.items
      .filter((item) => Boolean(item.completedAt) && taskMatchesQuery(item, searchQuery))
      .sort((a, b) => {
        const ta = new Date(a.completedAt || a.createdAt).getTime();
        const tb = new Date(b.completedAt || b.createdAt).getTime();
        return tb - ta;
      });
  }

  /**
   * 获取全部未完成任务数量（用于系统托盘计数）
   */
  getAllActiveCount() {
    return this.items.filter((item) => !item.completedAt).length;
  }

  /**
   * 获取全部已完成任务数量
   */
  getAllCompletedCount() {
    return this.items.filter((item) => Boolean(item.completedAt)).length;
  }

  /**
   * 获取便签对应图片的本地绝对路径（若存在）
   */
  getImagePath(item) {
    if (!item || !item.imageFileName) return null;
    const fullPath = path.join(this.imagesDirectory, item.imageFileName);
    return fs.existsSync(fullPath) ? fullPath : null;
  }

  /**
   * 构建发送给渲染层的完整只读快照（附带预计算的格式化字段与图片路径）
   */
  getSnapshot(now = new Date()) {
    const enrich = (item) => {
      const progress = getChecklistProgress(item);
      const imagePath = this.getImagePath(item);
      return {
        ...item,
        isCompleted: Boolean(item.completedAt),
        imagePath,
        createdTimeText: formatShortTime(item.createdAt),
        createdFullTimeText: formatFullTime(item.createdAt),
        completedTimeText: formatShortTime(item.completedAt),
        completedFullTimeText: formatFullTime(item.completedAt),
        reminderExactTimeText: formatReminderExactTime(item.reminderAt),
        reminderText: getReminderText(item, now),
        isReminderDue: isTaskReminderDue(item, now),
        checklistProgressRatio: progress.ratio,
        checklistProgressPercent: progress.percent,
        checklistProgressText: progress.text
      };
    };

    const cardHeight = Math.max(154, this.settings.panelHeight - 36);
    const cardWidth = Math.min(310, Math.round(cardHeight * 1.08));

    return {
      items: this.items.map(enrich),
      allActiveCount: this.getAllActiveCount(),
      allCompletedCount: this.getAllCompletedCount(),
      settings: {
        ...this.settings,
        cardHeight,
        cardWidth
      },
      now: now.toISOString()
    };
  }

  // MARK: - 偏好设置

  /**
   * 更新固定状态（常驻 / 自动隐藏）
   */
  setPinned(isPinned) {
    this.settings.isPinned = Boolean(isPinned);
    this.saveSettings();
    this.emitChange();
  }

  /**
   * 切换单行横向滚动 / 超出屏幕自动换行模式并持久化
   */
  setWrapMode(isWrapMode) {
    this.settings.isWrapMode = Boolean(isWrapMode);
    this.saveSettings();
    this.emitChange();
  }

  /**
   * 计算在给定卡片区可用宽度下每行可容纳的卡片列数（与 macOS 版公式一致）
   */
  wrapColumns(availableWidth) {
    const cardHeight = Math.max(154, this.settings.panelHeight - 36);
    const cardWidth = Math.min(310, Math.round(cardHeight * 1.08));
    const spacing = 14;
    return Math.max(1, Math.floor((availableWidth + spacing) / (cardWidth + spacing)));
  }

  /**
   * 计算当前布局模式下的实际面板高度（单行固定 panelHeight；换行按行数撑高并限制在屏幕 78% 以内）
   */
  effectivePanelHeight(screenWidth, maxVisibleHeight, { isSearching = false, showingHistory = false, searchQuery = '' } = {}) {
    if (!this.settings.isWrapMode) return this.settings.panelHeight;
    const cardHeight = Math.max(154, this.settings.panelHeight - 36);
    const cardWidth = Math.min(310, Math.round(cardHeight * 1.08));
    const menuWidth = isSearching ? 132 : 96;
    const availableWidth = Math.max(cardWidth, screenWidth - 16 - menuWidth - 14 - 18);
    const cols = this.wrapColumns(availableWidth);
    const list = showingHistory ? this.getCompletedItems(searchQuery) : this.getActiveItems(searchQuery);
    const displayedCount = Math.max(1, list.length);
    const rows = Math.ceil(displayedCount / cols);
    if (rows <= 1) return this.settings.panelHeight;
    const rowHeight = cardHeight + 10;
    const rowSpacing = 12;
    const needed = rows * rowHeight + (rows - 1) * rowSpacing + 26;
    const cap = Math.max(this.settings.panelHeight, Math.floor(maxVisibleHeight * 0.78));
    return Math.min(needed, cap);
  }

  /**
   * 更新便签栏停靠显示位置（顶部 / 底部 / 左侧 / 右侧）
   */
  setDockEdge(edge) {
    if (!DOCK_EDGES.some((d) => d.value === edge)) return;
    this.settings.dockEdge = edge;
    this.saveSettings();
    this.emitChange();
  }

  /**
   * 更新悬停触发边缘（跟随显示位置 / 屏幕四边）
   */
  setHoverEdge(edge) {
    if (!HOVER_EDGES.some((h) => h.value === edge)) return;
    this.settings.hoverEdge = edge;
    this.saveSettings();
    this.emitChange();
  }

  /**
   * 更新便签栏隐藏时是否显示可爱桌面小挂件
   */
  setShowDesktopHint(show) {
    this.settings.showDesktopHint = Boolean(show);
    this.saveSettings();
    this.emitChange();
  }

  /**
   * 计算当前停靠边与布局模式下的面板宽高（支持顶/底横向与左/右纵向多列）
   */
  effectivePanelSize(screenWidth, maxVisibleHeight, viewCtx = {}) {
    const isVertical = this.settings.dockEdge === 'left' || this.settings.dockEdge === 'right';
    if (isVertical) {
      const cardHeight = Math.max(154, this.settings.panelHeight - 36);
      const cardWidth = Math.min(310, Math.round(cardHeight * 1.08));
      const baseW = Math.max(230, cardWidth + 34);
      if (!this.settings.isWrapMode) {
        return { width: baseW, height: maxVisibleHeight };
      }
      const menuH = viewCtx.isSearching ? 120 : 94;
      const availH = Math.max(cardHeight + 10, maxVisibleHeight - menuH - 36);
      const rowsPerCol = Math.max(1, Math.floor((availH + 12) / (cardHeight + 22)));
      const list = viewCtx.showingHistory
        ? this.getCompletedItems(viewCtx.searchQuery || '')
        : this.getActiveItems(viewCtx.searchQuery || '');
      const cols = Math.ceil(Math.max(1, list.length) / rowsPerCol);
      if (cols <= 1) {
        return { width: baseW, height: maxVisibleHeight };
      }
      const neededW = cols * cardWidth + (cols - 1) * 14 + 34;
      const capW = Math.max(baseW, Math.floor(screenWidth * 0.72));
      return { width: Math.min(neededW, capW), height: maxVisibleHeight };
    }
    const height = this.effectivePanelHeight(screenWidth, maxVisibleHeight, viewCtx);
    return { width: screenWidth, height };
  }

  /**
   * 更新顶边悬停热区模式
   */
  setTopHoverMode(mode) {
    if (!TOP_HOVER_MODES.some((m) => m.value === mode)) return;
    this.settings.topHoverMode = mode;
    this.saveSettings();
    this.emitChange();
  }

  /**
   * 更新指定显示器偏好（id 为 null 表示跟随鼠标所在屏幕）
   */
  selectDisplay(id, name) {
    if (id === null || id === undefined) {
      this.settings.preferredDisplayID = null;
      this.settings.preferredDisplayName = null;
    } else {
      this.settings.preferredDisplayID = String(id);
      this.settings.preferredDisplayName = name || '外接屏';
    }
    this.saveSettings();
    this.emitChange();
  }

  /**
   * 更新悬浮栏高度（自动钳制在 196~460px）
   */
  setPanelHeight(height) {
    const clamped = Math.round(Math.min(Math.max(Number(height) || DEFAULT_PANEL_HEIGHT, MIN_PANEL_HEIGHT), MAX_PANEL_HEIGHT));
    if (clamped === this.settings.panelHeight) return clamped;
    this.settings.panelHeight = clamped;
    this.saveSettings();
    this.emitChange();
    return clamped;
  }

  // MARK: - 任务增删改查

  /**
   * 新建一条临时任务便签（默认排在待办最右侧）
   */
  addTask({
    title = '',
    body = '',
    imageBuffer = null,
    priority = 'normal',
    checklist = [],
    reminderMinutes = null,
    reminderDate = null
  } = {}) {
    const cleanTitle = String(title || '').trim();
    const cleanBody = String(body || '').trim();
    const normalizedChecklist = Array.isArray(checklist) ? checklist.map(normalizeChecklistItem) : [];

    // 标题、正文、图片与子步骤均为空时不创建空卡片
    if (!cleanTitle && !cleanBody && !imageBuffer && normalizedChecklist.length === 0) {
      return null;
    }

    const id = crypto.randomUUID();
    let imageFileName = null;
    if (imageBuffer && Buffer.isBuffer(imageBuffer) && imageBuffer.length > 0) {
      imageFileName = this.saveImageBuffer(imageBuffer, id);
    }

    let reminderAt = null;
    if (reminderDate) {
      const parsed = new Date(reminderDate);
      if (!Number.isNaN(parsed.getTime())) {
        reminderAt = parsed.toISOString();
      }
    } else if (typeof reminderMinutes === 'number' && reminderMinutes > 0) {
      reminderAt = new Date(Date.now() + reminderMinutes * 60 * 1000).toISOString();
    }

    const activeOrders = this.items.filter((it) => !it.completedAt).map((it) => it.sortOrder);
    const maxOrder = activeOrders.length > 0 ? Math.max(...activeOrders) : 0;

    const item = normalizeTaskItem({
      id,
      title: cleanTitle,
      body: cleanBody,
      imageFileName,
      priority: PRIORITY_META[priority] ? priority : 'normal',
      checklist: normalizedChecklist,
      sortOrder: maxOrder + 1,
      createdAt: new Date().toISOString(),
      completedAt: null,
      reminderAt,
      reminderFired: false
    });

    this.items.push(item);
    this.saveTasks();
    this.emitChange();
    return item;
  }

  /**
   * 更新便签标题与正文
   */
  updateTask(id, title, body) {
    const idx = this.items.findIndex((it) => it.id === id);
    if (idx < 0) return false;
    this.items[idx].title = String(title || '').trim();
    this.items[idx].body = String(body || '').trim();
    this.saveTasks();
    this.emitChange();
    return true;
  }

  /**
   * 卡片横向拖拽排序：将 fromID 移动到 toID 所在位置并重排 sortOrder
   */
  moveActiveTask(fromID, toID) {
    if (!fromID || !toID || fromID === toID) return false;
    const ordered = this.getActiveItems();
    const fromIdx = ordered.findIndex((it) => it.id === fromID);
    const toIdx = ordered.findIndex((it) => it.id === toID);
    if (fromIdx < 0 || toIdx < 0) return false;

    const [moved] = ordered.splice(fromIdx, 1);
    ordered.splice(toIdx, 0, moved);

    ordered.forEach((entry, offset) => {
      const realIdx = this.items.findIndex((it) => it.id === entry.id);
      if (realIdx >= 0) {
        this.items[realIdx].sortOrder = offset;
      }
    });

    this.saveTasks();
    this.emitChange();
    return true;
  }

  // MARK: - 子步骤清单（Checklist）

  /**
   * 按换行拆分多条子步骤文本（去除每行首尾空白并忽略空行，兼容 \r\n / \n / \r）
   */
  static parseChecklistLines(rawText) {
    return String(rawText || '')
      .split(/\r\n|\r|\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  /**
   * 批量添加子待办步骤（支持单行与多行换行输入，单次落盘与广播）
   */
  addChecklistItems(taskID, rawText) {
    const lines = TaskStore.parseChecklistLines(rawText);
    const idx = this.items.findIndex((it) => it.id === taskID);
    if (lines.length === 0 || idx < 0) return [];
    const created = lines.map((text) => normalizeChecklistItem({ text, progress: 0 }));
    this.items[idx].checklist.push(...created);
    this.saveTasks();
    this.emitChange();
    return created;
  }

  /**
   * 添加子待办步骤（内部复用批量解析，兼容单行返回首条步骤与多行批量写入）
   */
  addChecklistItem(taskID, text) {
    const created = this.addChecklistItems(taskID, text);
    return created[0] || null;
  }

  /**
   * 切换单个子步骤完成态（0% ↔ 100%）
   */
  toggleChecklistItem(taskID, stepID) {
    const idx = this.items.findIndex((it) => it.id === taskID);
    if (idx < 0) return false;
    const step = this.items[idx].checklist.find((s) => s.id === stepID);
    if (!step) return false;
    step.progress = step.isDone ? 0 : 100;
    step.isDone = step.progress >= 100;
    this.saveTasks();
    this.emitChange();
    return true;
  }

  /**
   * 设置单个子步骤完成百分比（0~100）
   */
  setChecklistItemProgress(taskID, stepID, progress) {
    const idx = this.items.findIndex((it) => it.id === taskID);
    if (idx < 0) return false;
    const step = this.items[idx].checklist.find((s) => s.id === stepID);
    if (!step) return false;
    const clamped = Math.min(Math.max(Math.round(Number(progress) || 0), 0), 100);
    step.progress = clamped;
    step.isDone = clamped >= 100;
    this.saveTasks();
    this.emitChange();
    return true;
  }

  /**
   * 删除单个子步骤
   */
  deleteChecklistItem(taskID, stepID) {
    const idx = this.items.findIndex((it) => it.id === taskID);
    if (idx < 0) return false;
    this.items[idx].checklist = this.items[idx].checklist.filter((s) => s.id !== stepID);
    this.saveTasks();
    this.emitChange();
    return true;
  }

  /**
   * 调整同一便签内子步骤的排列顺序并立即持久化（供详情窗上下拖拽排序调用）
   */
  moveChecklistItem(taskID, fromID, toID) {
    if (!fromID || !toID || fromID === toID) return false;
    const idx = this.items.findIndex((it) => it.id === taskID);
    if (idx < 0) return false;
    const list = this.items[idx].checklist;
    const fromIdx = list.findIndex((s) => s.id === fromID);
    const toIdx = list.findIndex((s) => s.id === toID);
    if (fromIdx < 0 || toIdx < 0) return false;
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);
    this.saveTasks();
    this.emitChange();
    return true;
  }

  // MARK: - 图片与优先级

  /**
   * 给指定便签附加或替换图片（自动清理旧图文件）
   */
  attachImageBuffer(id, pngBuffer) {
    const idx = this.items.findIndex((it) => it.id === id);
    if (idx < 0 || !Buffer.isBuffer(pngBuffer) || pngBuffer.length === 0) return false;
    const oldFile = this.items[idx].imageFileName;
    if (oldFile) {
      this.removeImageFile(oldFile);
    }
    const fileName = this.saveImageBuffer(pngBuffer, crypto.randomUUID());
    if (!fileName) return false;
    this.items[idx].imageFileName = fileName;
    this.saveTasks();
    this.emitChange();
    return true;
  }

  /**
   * 移除便签关联图片
   */
  removeImage(id) {
    const idx = this.items.findIndex((it) => it.id === id);
    if (idx < 0 || !this.items[idx].imageFileName) return false;
    this.removeImageFile(this.items[idx].imageFileName);
    this.items[idx].imageFileName = null;
    this.saveTasks();
    this.emitChange();
    return true;
  }

  /**
   * 循环切换便签优先级（普通 -> 重要 -> 紧急 -> 普通）
   */
  cyclePriority(id) {
    const idx = this.items.findIndex((it) => it.id === id);
    if (idx < 0) return null;
    const current = this.items[idx].priority;
    const next = (PRIORITY_META[current] || PRIORITY_META.normal).next;
    this.items[idx].priority = next;
    this.saveTasks();
    this.emitChange();
    return next;
  }

  // MARK: - 提醒设置（倒计时与指定时间点）

  /**
   * 设置相对倒计时提醒（分钟数为空或 <= 0 表示清除）
   */
  setReminderMinutes(id, minutesFromNow) {
    const idx = this.items.findIndex((it) => it.id === id);
    if (idx < 0) return null;
    if (typeof minutesFromNow === 'number' && minutesFromNow > 0) {
      this.items[idx].reminderAt = new Date(Date.now() + minutesFromNow * 60 * 1000).toISOString();
      this.items[idx].reminderFired = false;
      this.saveTasks();
      this.emitChange();
      if (minutesFromNow % 1440 === 0) return `已设置 ${minutesFromNow / 1440} 天后提醒`;
      if (minutesFromNow % 60 === 0) return `已设置 ${minutesFromNow / 60} 小时后提醒`;
      return `已设置 ${minutesFromNow} 分钟后提醒`;
    }
    this.items[idx].reminderAt = null;
    this.items[idx].reminderFired = false;
    this.saveTasks();
    this.emitChange();
    return '已取消提醒';
  }

  /**
   * 设置指定日期时间点提醒（为空表示清除）
   */
  setReminderDate(id, exactDate) {
    const idx = this.items.findIndex((it) => it.id === id);
    if (idx < 0) return null;
    if (exactDate) {
      const parsed = exactDate instanceof Date ? exactDate : new Date(exactDate);
      if (Number.isNaN(parsed.getTime())) return null;
      this.items[idx].reminderAt = parsed.toISOString();
      this.items[idx].reminderFired = false;
      this.saveTasks();
      this.emitChange();
      return `已设提醒：${formatReminderExactTime(parsed)}`;
    }
    this.items[idx].reminderAt = null;
    this.items[idx].reminderFired = false;
    this.saveTasks();
    this.emitChange();
    return '已取消提醒';
  }

  // MARK: - 完成、恢复、删除与清空历史

  /**
   * 将便签标记完成并移入历史
   */
  completeTask(id) {
    const idx = this.items.findIndex((it) => it.id === id);
    if (idx < 0) return false;
    this.items[idx].completedAt = new Date().toISOString();
    this.saveTasks();
    this.emitChange();
    return true;
  }

  /**
   * 从历史恢复为待办（排到最左侧首位）
   */
  restoreTask(id) {
    const idx = this.items.findIndex((it) => it.id === id);
    if (idx < 0) return false;
    const activeOrders = this.items.filter((it) => !it.completedAt).map((it) => it.sortOrder);
    const minOrder = activeOrders.length > 0 ? Math.min(...activeOrders) : 0;
    this.items[idx].completedAt = null;
    this.items[idx].reminderFired = false;
    this.items[idx].sortOrder = minOrder - 1;
    this.saveTasks();
    this.emitChange();
    return true;
  }

  /**
   * 永久删除单条便签及其本地图片
   */
  deleteTask(id) {
    const idx = this.items.findIndex((it) => it.id === id);
    if (idx < 0) return false;
    const fileName = this.items[idx].imageFileName;
    if (fileName) {
      this.removeImageFile(fileName);
    }
    this.items.splice(idx, 1);
    this.saveTasks();
    this.emitChange();
    return true;
  }

  /**
   * 一键清空所有已完成历史便签及关联图片
   */
  clearCompleted() {
    const completed = this.items.filter((it) => Boolean(it.completedAt));
    completed.forEach((it) => {
      if (it.imageFileName) {
        this.removeImageFile(it.imageFileName);
      }
    });
    this.items = this.items.filter((it) => !it.completedAt);
    this.saveTasks();
    this.emitChange();
    return completed.length;
  }

  // MARK: - 图片文件与 JSON 持久化

  /**
   * 将 PNG 字节流写入本地 images 目录
   */
  saveImageBuffer(buffer, id) {
    const fileName = `${id}.png`;
    const filePath = path.join(this.imagesDirectory, fileName);
    try {
      atomicWriteFile(filePath, buffer);
      return fileName;
    } catch {
      return null;
    }
  }

  /**
   * 安全删除本地图片文件
   */
  removeImageFile(fileName) {
    if (!fileName) return;
    const filePath = path.join(this.imagesDirectory, fileName);
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // 忽略单文件清理失败，避免阻断主流程
    }
  }

  /**
   * 保存任务列表到 tasks.json
   */
  saveTasks() {
    try {
      atomicWriteFile(this.tasksFilePath, JSON.stringify(this.items, null, 2));
    } catch {
      // 忽略偶发磁盘占用错误
    }
  }

  /**
   * 从 tasks.json 加载任务列表
   */
  loadTasks() {
    try {
      if (!fs.existsSync(this.tasksFilePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.tasksFilePath, 'utf8'));
      if (Array.isArray(raw)) {
        this.items = raw.map(normalizeTaskItem);
      }
    } catch {
      this.items = [];
    }
  }

  /**
   * 保存用户设置到 settings.json
   */
  saveSettings() {
    try {
      atomicWriteFile(this.settingsFilePath, JSON.stringify(this.settings, null, 2));
    } catch {
      // 忽略偶发写入异常
    }
  }

  /**
   * 从 settings.json 恢复用户设置
   */
  loadSettings() {
    try {
      if (!fs.existsSync(this.settingsFilePath)) return;
      const saved = JSON.parse(fs.readFileSync(this.settingsFilePath, 'utf8'));
      if (!saved || typeof saved !== 'object') return;
      this.settings.isPinned = Boolean(saved.isPinned);
      // 恢复单行/换行、停靠边、触发边缘与桌面小挂件开关设置
      this.settings.isWrapMode = Boolean(saved.isWrapMode);
      if (DOCK_EDGES.some((d) => d.value === saved.dockEdge)) {
        this.settings.dockEdge = saved.dockEdge;
      }
      if (HOVER_EDGES.some((h) => h.value === saved.hoverEdge)) {
        this.settings.hoverEdge = saved.hoverEdge;
      }
      if (typeof saved.showDesktopHint === 'boolean') {
        this.settings.showDesktopHint = saved.showDesktopHint;
      }
      if (TOP_HOVER_MODES.some((m) => m.value === saved.topHoverMode)) {
        this.settings.topHoverMode = saved.topHoverMode;
      }
      if (saved.preferredDisplayID !== undefined && saved.preferredDisplayID !== null) {
        this.settings.preferredDisplayID = String(saved.preferredDisplayID);
        this.settings.preferredDisplayName = saved.preferredDisplayName || null;
      }
      if (typeof saved.panelHeight === 'number' && Number.isFinite(saved.panelHeight)) {
        this.settings.panelHeight = Math.round(
          Math.min(Math.max(saved.panelHeight, MIN_PANEL_HEIGHT), MAX_PANEL_HEIGHT)
        );
      }
    } catch {
      // 配置文件损坏时保持默认值
    }
  }

  // MARK: - 定时检查与提醒触发

  /**
   * 每 5 秒刷新当前时间并检查提醒到期状态
   */
  startTicker() {
    this.tickTimer = setInterval(() => {
      this.checkReminders(new Date());
    }, 5000);
  }

  /**
   * 扫描全部未完成便签，触发已到期且未推送的提醒
   */
  checkReminders(currentTime = new Date()) {
    let mutated = false;
    const triggeredList = [];

    for (let i = 0; i < this.items.length; i += 1) {
      const item = this.items[i];
      if (item.completedAt || item.reminderFired || !item.reminderAt) continue;
      if (new Date(item.reminderAt).getTime() <= currentTime.getTime()) {
        this.items[i].reminderFired = true;
        mutated = true;
        triggeredList.push(this.items[i]);
      }
    }

    if (mutated) {
      this.saveTasks();
    }

    triggeredList.forEach((triggered) => {
      if (typeof this.onReminderTriggered === 'function') {
        this.onReminderTriggered(triggered, getNotificationSummary(triggered));
      }
    });

    // 每次定时检查都同步一次快照，保证卡片剩余倒计时实时刷新
    this.emitChange(currentTime);
    return triggeredList;
  }

  /**
   * 触发变更回调
   */
  emitChange(now = new Date()) {
    if (typeof this.onChange === 'function') {
      this.onChange(this.getSnapshot(now));
    }
  }
}

module.exports = {
  MIN_PANEL_HEIGHT,
  MAX_PANEL_HEIGHT,
  DEFAULT_PANEL_HEIGHT,
  DOCK_EDGES,
  HOVER_EDGES,
  TOP_HOVER_MODES,
  PRIORITY_META,
  formatShortTime,
  formatFullTime,
  formatReminderExactTime,
  getChecklistProgress,
  getReminderText,
  getNotificationSummary,
  isTaskReminderDue,
  taskMatchesQuery,
  TaskStore
};
