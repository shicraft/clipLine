// Electron 主进程：管理顶部悬浮面板、顶边热区轮询、多显示器适配、全局快捷键、系统托盘、开机自启与独立详情窗
const fs = require('fs');
const path = require('path');
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  screen,
  ipcMain,
  clipboard,
  dialog,
  globalShortcut,
  nativeImage,
  Notification,
  net,
  shell
} = require('electron');

const {
  TaskStore,
  DOCK_EDGES,
  HOVER_EDGES,
  TOP_HOVER_MODES,
  MIN_PANEL_HEIGHT,
  MAX_PANEL_HEIGHT
} = require('./taskStore');
// 引入基于 GitHub Releases 的应用内一键更新器
const { createUpdater } = require('./updater');

// Windows 通知与任务栏应用标识
const APP_USER_MODEL_ID = 'com.local.clipline';
// 浮层展开时临时扩展的最小窗口高度/宽度，避免四边停靠下新建/提醒浮层被裁切
const POPOVER_EXPANDED_HEIGHT = 468;
const POPOVER_EXPANDED_WIDTH = 468;

// 主进程全局状态字段
let store = null;
let barWindow = null;
// 便签栏隐藏时的可爱桌面小挂件窗口（小木夹团子）
let hintWindow = null;
let hintCustomPos = null;
// 桌面小挂件拖动起点快照（基于 screen.getCursorScreenPoint() 避免高分屏小数舍入漂移）
let hintDragAnchor = null;
let tray = null;
// 应用内更新器实例（负责启动静默检查与托盘手动更新）
let updater = null;
const noteWindows = new Map();

// 悬浮栏显隐与交互状态
let isBarVisible = false;
let hoverPollTimer = null;
let hoverShowTimeout = null;
let hoverHideTimeout = null;
let barAnimationTimer = null;
let isPopoverExpanded = false;
let currentIgnoreMouse = false;

// 渲染层同步过来的活跃交互标志与视图上下文（控制自动隐藏与换行高度计算）
let interactionState = {
  isQuickAdding: false,
  activePopoverCount: 0,
  isResizingBar: false,
  isSearching: false,
  isDragging: false,
  showingHistory: false,
  searchQuery: ''
};

// 单实例锁：重复双击便携版 .exe 时直接唤出已有悬浮栏
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showBar(true);
  });
}

/**
 * 判断悬浮栏是否处于活跃交互态（此时不自动隐藏）
 */
function hasActiveInteraction() {
  return Boolean(
    interactionState.isQuickAdding ||
      interactionState.activePopoverCount > 0 ||
      interactionState.isResizingBar ||
      interactionState.isSearching ||
      interactionState.isDragging
  );
}

/**
 * 获取当前开机自启目标可执行路径（兼容 electron-builder 绿色单文件版环境变量）
 */
function getLaunchExecutablePath() {
  return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
}

/**
 * 读取当前开机自启开关状态
 */
function isLaunchAtLoginEnabled() {
  try {
    return Boolean(app.getLoginItemSettings({ path: getLaunchExecutablePath() }).openAtLogin);
  } catch {
    return false;
  }
}

/**
 * 切换开机自启状态
 */
function setLaunchAtLoginEnabled(enabled) {
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      path: getLaunchExecutablePath()
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * 读取当前所有已连接显示器列表（与 macOS 版展示文案格式一致）
 */
function getAvailableDisplays() {
  const all = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  return all.map((d, index) => {
    const isPrimary = d.id === primary.id;
    const rawName = (d.label && d.label.trim()) || `显示器 ${index + 1}`;
    const suffix = isPrimary ? ' · 主屏' : '';
    return {
      id: String(d.id),
      name: rawName,
      isPrimary,
      width: d.bounds.width,
      height: d.bounds.height,
      bounds: d.bounds,
      workArea: d.workArea,
      label: `${rawName} (${d.bounds.width}×${d.bounds.height})${suffix}`
    };
  });
}

/**
 * 解析当前应承载悬浮栏的目标显示器（优先用户指定屏，断开时自动降级跟随鼠标所在屏）
 */
function resolveTargetDisplay() {
  const rawDisplays = screen.getAllDisplays();
  if (!rawDisplays.length) {
    return screen.getPrimaryDisplay();
  }
  const options = getAvailableDisplays();
  const preferredIdx = TaskStore.resolvePreferredDisplayIndex(
    store.settings.preferredDisplayID,
    store.settings.preferredDisplayName,
    options
  );
  if (preferredIdx !== null && rawDisplays[preferredIdx]) {
    return rawDisplays[preferredIdx];
  }
  const cursor = screen.getCursorScreenPoint();
  return screen.getDisplayNearestPoint(cursor) || screen.getPrimaryDisplay();
}

/**
 * 计算悬浮栏当前停靠边对应的目标矩形（支持顶部/底部/左侧/右侧及浮层展开防裁切）
 */
function getShownBarBounds(display = resolveTargetDisplay()) {
  const wa = display.workArea;
  const dockEdge = store.settings.dockEdge || 'top';
  const viewCtx = {
    isSearching: interactionState.isSearching,
    showingHistory: interactionState.showingHistory,
    searchQuery: interactionState.searchQuery
  };
  const baseSize = store.effectivePanelSize(wa.width, wa.height, viewCtx);

  if (dockEdge === 'left' || dockEdge === 'right') {
    const width = Math.round(isPopoverExpanded ? Math.max(baseSize.width, POPOVER_EXPANDED_WIDTH) : baseSize.width);
    const height = Math.round(wa.height);
    const x = dockEdge === 'left' ? Math.round(wa.x) : Math.round(wa.x + wa.width - width);
    return { x, y: Math.round(wa.y), width, height };
  }

  const height = Math.round(isPopoverExpanded ? Math.max(baseSize.height, POPOVER_EXPANDED_HEIGHT) : baseSize.height);
  const width = Math.round(wa.width);
  const y = dockEdge === 'bottom' ? Math.round(wa.y + wa.height - height) : Math.round(wa.y);
  return { x: Math.round(wa.x), y, width, height };
}

/**
 * 将 dataURL（如 data:image/png;base64,...）转换为 PNG Buffer
 */
function dataUrlToPngBuffer(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return null;
  try {
    const img = nativeImage.createFromDataURL(dataUrl);
    if (img.isEmpty()) return null;
    return img.toPNG();
  } catch {
    return null;
  }
}

/**
 * 从磁盘路径读取图片并转为 PNG Buffer
 */
function filePathToPngBuffer(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const img = nativeImage.createFromPath(filePath);
    if (img.isEmpty()) return null;
    return img.toPNG();
  } catch {
    return null;
  }
}

/**
 * 向悬浮栏与全部打开的独立详情窗广播最新状态快照
 */
function broadcastState(snapshot = store.getSnapshot()) {
  const payload = {
    snapshot,
    displays: getAvailableDisplays()
  };

  if (barWindow && !barWindow.isDestroyed()) {
    // 换行模式或侧边停靠时任务增删可能改变面板尺寸，广播前先同步窗口边界
    if (isBarVisible && store.settings.isWrapMode) {
      syncBarFrameToTargetDisplay();
    }
    barWindow.webContents.send('clipline:state-updated', payload);
  }
  if (hintWindow && !hintWindow.isDestroyed()) {
    hintWindow.webContents.send('clipline:state-updated', payload);
  }
  for (const win of noteWindows.values()) {
    if (!win.isDestroyed()) {
      win.webContents.send('clipline:state-updated', payload);
    }
  }
  updateTrayTooltipAndMenu();
}

/**
 * 向悬浮栏发送指令（触发新建浮层、搜索、历史、提示音或轻提示）
 */
function sendBarCommand(command, data = null) {
  if (barWindow && !barWindow.isDestroyed()) {
    barWindow.webContents.send('clipline:bar-command', { command, data });
  }
}

/**
 * 向悬浮栏展示轻提示，同时通知聚焦中的详情窗
 */
function showToast(message) {
  if (!message) return;
  sendBarCommand('toast', message);
  for (const win of noteWindows.values()) {
    if (!win.isDestroyed() && win.isFocused()) {
      win.webContents.send('clipline:detail-toast', message);
    }
  }
}

/**
 * 同步更新悬浮栏鼠标穿透状态（仅在钉住常驻且无浮层/拖拽时放行空白区点击）
 */
function applyIgnoreMouseEvents(ignore) {
  if (!barWindow || barWindow.isDestroyed()) return;
  const shouldIgnore = Boolean(ignore && store.settings.isPinned && !hasActiveInteraction());
  if (shouldIgnore === currentIgnoreMouse) return;
  currentIgnoreMouse = shouldIgnore;
  try {
    barWindow.setIgnoreMouseEvents(shouldIgnore, { forward: true });
  } catch {
    // 某些环境下不支持 forward 参数时自动回退
    barWindow.setIgnoreMouseEvents(shouldIgnore);
  }
}

/**
 * 取消进行中的滑入/滑出帧动画
 */
function clearBarAnimation() {
  if (barAnimationTimer) {
    clearInterval(barAnimationTimer);
    barAnimationTimer = null;
  }
}

/**
 * 取消待执行的悬停延迟定时任务
 */
function clearHoverTimers() {
  if (hoverShowTimeout) {
    clearTimeout(hoverShowTimeout);
    hoverShowTimeout = null;
  }
  if (hoverHideTimeout) {
    clearTimeout(hoverHideTimeout);
    hoverHideTimeout = null;
  }
}

/**
 * 将悬浮栏贴齐当前目标显示器顶边
 */
function syncBarFrameToTargetDisplay() {
  if (!barWindow || barWindow.isDestroyed()) return;
  const target = resolveTargetDisplay();
  barWindow.setBounds(getShownBarBounds(target), false);
}

/**
 * 展开顶部悬浮栏（带平滑淡入滑出动效）
 */
function showBar(activate = false) {
  if (!barWindow || barWindow.isDestroyed()) return;
  clearHoverTimers();
  clearBarAnimation();

  const target = resolveTargetDisplay();
  const endBounds = getShownBarBounds(target);

  if (!isBarVisible) {
    isBarVisible = true;
    syncHintWindowVisibility();
    applyIgnoreMouseEvents(false);

    const dockEdge = store.settings.dockEdge || 'top';
    const startOffset = 28;
    const totalSteps = 8;
    let step = 0;

    // 按当前停靠边计算滑入起始偏移（上/下纵向滑入，左/右横向滑入）
    const slideBounds = (ratio) => {
      const dist = Math.round(startOffset * (1 - ratio));
      if (dockEdge === 'bottom') return { ...endBounds, y: endBounds.y + dist };
      if (dockEdge === 'left') return { ...endBounds, x: endBounds.x - dist };
      if (dockEdge === 'right') return { ...endBounds, x: endBounds.x + dist };
      return { ...endBounds, y: endBounds.y - dist };
    };

    barWindow.setBounds(slideBounds(0), false);
    barWindow.setOpacity(0);
    if (activate) {
      barWindow.show();
      barWindow.focus();
    } else {
      barWindow.showInactive();
    }
    barWindow.setAlwaysOnTop(true, 'screen-saver');

    barAnimationTimer = setInterval(() => {
      step += 1;
      const progress = Math.min(1, step / totalSteps);
      const eased = 1 - Math.pow(1 - progress, 3);
      if (!barWindow || barWindow.isDestroyed()) {
        clearBarAnimation();
        return;
      }
      barWindow.setBounds(slideBounds(eased), false);
      barWindow.setOpacity(eased);
      if (progress >= 1) {
        clearBarAnimation();
      }
    }, 16);
  } else {
    barWindow.setBounds(endBounds, false);
    barWindow.setOpacity(1);
    barWindow.setAlwaysOnTop(true, 'screen-saver');
    syncHintWindowVisibility();
    if (activate) {
      barWindow.show();
      barWindow.focus();
    }
  }
}

/**
 * 收起悬浮栏（按停靠边滑出隐藏，随后按配置展示桌面小挂件）
 */
function hideBar(force = false) {
  if (!barWindow || barWindow.isDestroyed()) return;
  if (!force && (store.settings.isPinned || hasActiveInteraction())) {
    return;
  }
  if (!isBarVisible) return;

  clearHoverTimers();
  clearBarAnimation();
  isBarVisible = false;
  applyIgnoreMouseEvents(false);

  const currentBounds = barWindow.getBounds();
  const dockEdge = store.settings.dockEdge || 'top';
  const slideDist = 24;
  const totalSteps = 6;
  let step = 0;

  barAnimationTimer = setInterval(() => {
    step += 1;
    const progress = Math.min(1, step / totalSteps);
    const eased = progress * progress;
    if (!barWindow || barWindow.isDestroyed()) {
      clearBarAnimation();
      return;
    }
    const offset = Math.round(slideDist * eased);
    let nextBounds = { ...currentBounds, y: currentBounds.y - offset };
    if (dockEdge === 'bottom') nextBounds = { ...currentBounds, y: currentBounds.y + offset };
    else if (dockEdge === 'left') nextBounds = { ...currentBounds, x: currentBounds.x - offset };
    else if (dockEdge === 'right') nextBounds = { ...currentBounds, x: currentBounds.x + offset };

    barWindow.setBounds(nextBounds, false);
    barWindow.setOpacity(Math.max(0, 1 - eased));
    if (progress >= 1) {
      clearBarAnimation();
      if (!isBarVisible) {
        barWindow.hide();
        barWindow.setOpacity(1);
        syncHintWindowVisibility();
      }
    }
  }, 16);
}

/**
 * 全局快捷键 Ctrl+Alt+N 切换悬浮栏并进入新建便签态
 */
function toggleBarFromHotKey() {
  if (isBarVisible && !store.settings.isPinned && !hasActiveInteraction()) {
    hideBar(true);
  } else {
    showBar(true);
    sendBarCommand('open-composer');
  }
}

/**
 * 延迟隐藏悬浮栏（移开光标 350ms 后自动收起）
 */
function scheduleHideIfNeeded(delayMs = 350) {
  if (hoverHideTimeout) return;
  hoverHideTimeout = setTimeout(() => {
    hoverHideTimeout = null;
    hideBar(false);
  }, delayMs);
}

/**
 * 判断光标是否命中当前屏幕配置的四边悬停热区（Windows 顶边自动避开浏览器右上角关闭按钮）
 */
function isInHoverTriggerZone(mouse, display) {
  return TaskStore.matchesHoverZone(mouse, display.bounds, {
    dockEdge: store.settings.dockEdge,
    hoverEdge: store.settings.hoverEdge,
    mode: store.settings.topHoverMode,
    isWindows: process.platform === 'win32'
  });
}

/**
 * 启动全局光标轮询：零钩子稳定实现四边悬停唤出与移开自动隐藏
 */
function startTopHoverPolling() {
  if (hoverPollTimer) clearInterval(hoverPollTimer);
  hoverPollTimer = setInterval(() => {
    if (!barWindow || barWindow.isDestroyed()) return;
    const mouse = screen.getCursorScreenPoint();
    const display = resolveTargetDisplay();

    if (!isBarVisible) {
      if (isInHoverTriggerZone(mouse, display)) {
        if (!hoverShowTimeout) {
          // 顶边停靠时使用 200ms 悬停延时，避免滑过浏览器标签/关闭按钮时误触发
          const resolvedEdge = store.settings.hoverEdge === 'followDock' ? store.settings.dockEdge : store.settings.hoverEdge;
          const dwellMs = resolvedEdge === 'top' ? 200 : 140;
          hoverShowTimeout = setTimeout(() => {
            hoverShowTimeout = null;
            showBar(false);
          }, dwellMs);
        }
      } else if (hoverShowTimeout) {
        clearTimeout(hoverShowTimeout);
        hoverShowTimeout = null;
      }
    } else if (!store.settings.isPinned && !hasActiveInteraction()) {
      const b = barWindow.getBounds();
      const inSafeRect =
        mouse.x >= b.x - 20 &&
        mouse.x <= b.x + b.width + 20 &&
        mouse.y >= b.y - 20 &&
        mouse.y <= b.y + b.height + 20;

      if (inSafeRect || isInHoverTriggerZone(mouse, display)) {
        if (hoverHideTimeout) {
          clearTimeout(hoverHideTimeout);
          hoverHideTimeout = null;
        }
      } else {
        scheduleHideIfNeeded(350);
      }
    }
  }, 80);
}

/**
 * 计算隐藏态桌面小挂件「小木夹团子」默认停靠位置（贴近当前停靠边且避开浏览器右上角关闭按钮）
 */
function getDefaultHintPosition() {
  const wa = resolveTargetDisplay().workArea;
  const dockEdge = store.settings.dockEdge || 'top';
  const w = 68;
  const h = 70;
  if (dockEdge === 'left') {
    return { x: Math.round(wa.x + 14), y: Math.round(wa.y + wa.height / 2 - h / 2) };
  }
  if (dockEdge === 'right') {
    return { x: Math.round(wa.x + wa.width - w - 14), y: Math.round(wa.y + wa.height / 2 - h / 2) };
  }
  if (dockEdge === 'bottom') {
    return { x: Math.round(wa.x + wa.width - w - 24), y: Math.round(wa.y + wa.height - h - 18) };
  }
  // 顶部停靠默认将小挂件放在屏幕右下角舒适位置，绝不挡住顶部浏览器标签和关闭按钮
  return { x: Math.round(wa.x + wa.width - w - 24), y: Math.round(wa.y + wa.height - h - 24) };
}

/**
 * 懒创建隐藏态可爱桌面小挂件窗口
 */
function ensureHintWindow() {
  if (hintWindow && !hintWindow.isDestroyed()) return hintWindow;
  const pos = hintCustomPos || getDefaultHintPosition();
  hintWindow = new BrowserWindow({
    x: pos.x,
    y: pos.y,
    width: 68,
    height: 70,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  hintWindow.setAlwaysOnTop(true, 'screen-saver');
  hintWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  hintWindow.loadFile(path.join(__dirname, 'renderer', 'hint.html'));
  hintWindow.on('closed', () => {
    hintWindow = null;
  });
  return hintWindow;
}

/**
 * 按当前配置与主悬浮栏显隐状态同步桌面小挂件显隐
 */
function syncHintWindowVisibility() {
  if (!store) return;
  const shouldShow = Boolean(store.settings.showDesktopHint && !isBarVisible);
  if (shouldShow) {
    const win = ensureHintWindow();
    const pos = hintCustomPos || getDefaultHintPosition();
    win.setPosition(pos.x, pos.y, false);
    if (!win.isVisible()) {
      win.showInactive();
      win.setAlwaysOnTop(true, 'screen-saver');
    }
  } else if (hintWindow && !hintWindow.isDestroyed() && hintWindow.isVisible()) {
    hintWindow.hide();
  }
}

/**
 * 创建顶部无边框透明悬浮栏窗口
 */
function createBarWindow() {
  const display = resolveTargetDisplay();
  const initialBounds = getShownBarBounds(display);

  barWindow = new BrowserWindow({
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  barWindow.setAlwaysOnTop(true, 'screen-saver');
  barWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  barWindow.loadFile(path.join(__dirname, 'renderer', 'bar.html'));

  barWindow.webContents.once('did-finish-load', () => {
    broadcastState();
    showBar(false);
    if (!store.settings.isPinned) {
      scheduleHideIfNeeded(3000);
    }
  });
}

/**
 * 打开或聚焦独立可缩放毛玻璃便签详情窗口
 */
function openNoteWindow(taskID) {
  if (noteWindows.has(taskID)) {
    const existing = noteWindows.get(taskID);
    if (!existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return;
    }
    noteWindows.delete(taskID);
  }

  const item = store.getItem(taskID);
  if (!item) return;

  const hasImage = Boolean(item.imageFileName);
  const target = resolveTargetDisplay().workArea;
  // 子步骤较多时自动增高详情窗初始高度，并限制在屏幕可用高度 82% 以内防越界
  const checklistExtra = Math.min(180, Math.max(0, (item.checklist ? item.checklist.length : 0) - 2) * 28);
  const width = hasImage ? 560 : 470;
  const desiredHeight = (hasImage ? 540 : 430) + checklistExtra;
  const height = Math.min(desiredHeight, Math.floor(target.height * 0.82));
  const x = Math.round(target.x + (target.width - width) / 2);
  const y = Math.round(target.y + (target.height - height) / 2);

  const detailWin = new BrowserWindow({
    x,
    y,
    width,
    height,
    minWidth: 380,
    minHeight: 340,
    frame: false,
    transparent: false,
    backgroundColor: '#1b1d24',
    alwaysOnTop: true,
    resizable: true,
    show: false,
    icon: nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'icon.png')),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  detailWin.loadFile(path.join(__dirname, 'renderer', 'detail.html'), {
    query: { taskID }
  });

  detailWin.once('ready-to-show', () => {
    detailWin.show();
    detailWin.focus();
  });

  detailWin.on('closed', () => {
    noteWindows.delete(taskID);
  });

  noteWindows.set(taskID, detailWin);
}

/**
 * 创建系统托盘图标与动态右键菜单（对齐 macOS 状态栏菜单）
 */
function createTray() {
  const iconPath = path.join(__dirname, '..', 'assets', 'tray-icon.png');
  const trayImg = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  tray = new Tray(trayImg);

  // Windows 习惯：左键单击托盘图标直接显隐悬浮栏
  tray.on('click', () => {
    if (isBarVisible) {
      hideBar(true);
    } else {
      showBar(true);
    }
  });

  // 右键打开前实时刷新显示器列表与勾选状态
  tray.on('right-click', () => {
    updateTrayTooltipAndMenu();
    tray.popUpContextMenu();
  });

  updateTrayTooltipAndMenu();
}

/**
 * 刷新托盘悬停提示与上下文菜单项
 */
function updateTrayTooltipAndMenu() {
  if (!tray || !store) return;
  const activeCount = store.getAllActiveCount();
  // 检查或下载更新期间在托盘悬浮提示中优先展示实时更新状态
  const updateStatus = updater?.getStatusText();
  tray.setToolTip(
    updateStatus
      ? `ClipLine（${updateStatus}）`
      : activeCount > 0
      ? `ClipLine（${activeCount} 条待办）`
      : 'ClipLine 临时任务便签栏'
  );

  const displays = getAvailableDisplays();
  const activeDisplayIdx = TaskStore.resolvePreferredDisplayIndex(
    store.settings.preferredDisplayID,
    store.settings.preferredDisplayName,
    displays
  );

  const displaySubmenu = [
    {
      label: '跟随鼠标所在屏幕（默认）',
      type: 'radio',
      checked: store.settings.preferredDisplayID === null,
      click: () => {
        store.selectDisplay(null, null);
        showBar(false);
        showToast('已切换：跟随鼠标所在屏幕');
      }
    },
    ...(displays.length > 0 ? [{ type: 'separator' }] : []),
    ...displays.map((d, idx) => ({
      label: d.label,
      type: 'radio',
      checked: activeDisplayIdx === idx,
      click: () => {
        store.selectDisplay(d.id, d.name);
        showBar(false);
        showToast(`已指定显示器：${d.name}`);
      }
    }))
  ];

  // 显示位置（屏幕四边停靠）子菜单
  const dockSubmenu = DOCK_EDGES.map((d) => ({
    label: d.label,
    type: 'radio',
    checked: store.settings.dockEdge === d.value,
    click: () => {
      store.setDockEdge(d.value);
      hintCustomPos = null;
      showBar(false);
      syncHintWindowVisibility();
      showToast(`显示位置已切换：${d.shortLabel}`);
    }
  }));

  // 悬停触发边缘（支持自由选择四边）子菜单
  const hoverEdgeSubmenu = HOVER_EDGES.map((h) => ({
    label: h.label,
    type: 'radio',
    checked: store.settings.hoverEdge === h.value,
    click: () => {
      store.setHoverEdge(h.value);
      showToast(`触发边缘已切换：${h.label}`);
    }
  }));

  const hoverSubmenu = TOP_HOVER_MODES.map((m) => ({
    label: m.label,
    type: 'radio',
    checked: store.settings.topHoverMode === m.value,
    click: () => {
      store.setTopHoverMode(m.value);
      showToast(`触发范围已切换：${m.label}`);
    }
  }));

  const contextMenu = Menu.buildFromTemplate([
    {
      label: '显示 / 新建任务 (Ctrl+Alt+N)',
      click: () => toggleBarFromHotKey()
    },
    {
      label: '搜索便签 (Ctrl+F)',
      click: () => {
        showBar(true);
        sendBarCommand('open-search');
      }
    },
    {
      label: '钉住常驻屏幕顶部',
      type: 'checkbox',
      checked: store.settings.isPinned,
      click: () => {
        const next = !store.settings.isPinned;
        store.setPinned(next);
        if (next) {
          showBar(false);
          showToast('已钉住：常驻屏幕顶部');
        } else {
          applyIgnoreMouseEvents(false);
          hideBar(true);
          showToast('已取消钉住：移开自动隐藏');
        }
      }
    },
    {
      label: '查看已完成历史',
      click: () => {
        showBar(true);
        sendBarCommand('open-history');
      }
    },
    { type: 'separator' },
    {
      label: '显示位置（停靠边）',
      submenu: dockSubmenu
    },
    {
      label: '悬停触发边缘',
      submenu: hoverEdgeSubmenu
    },
    {
      label: '悬停触发范围',
      submenu: hoverSubmenu
    },
    {
      label: '隐藏时显示桌面小挂件',
      type: 'checkbox',
      checked: store.settings.showDesktopHint,
      click: () => {
        const next = !store.settings.showDesktopHint;
        store.setShowDesktopHint(next);
        syncHintWindowVisibility();
        showToast(next ? '已开启隐藏态桌面小挂件' : '已隐藏桌面小挂件');
      }
    },
    {
      label: '显示屏幕',
      submenu: displaySubmenu
    },
    {
      label: '开机自启',
      type: 'checkbox',
      checked: isLaunchAtLoginEnabled(),
      click: () => {
        const next = !isLaunchAtLoginEnabled();
        setLaunchAtLoginEnabled(next);
        updateTrayTooltipAndMenu();
        showToast(next ? '已开启开机自启' : '已关闭开机自启');
      }
    },
    {
      // 托盘手动检查更新入口（下载中动态显示状态文案，点击时确保悬浮栏可见以便立即展示轻提示）
      label: updater?.getStatusText() || `检查更新（当前 v${app.getVersion()}）`,
      click: () => {
        if (updater) {
          showBar(false);
          updater.checkForUpdates({ silent: false });
        }
      }
    },
    { type: 'separator' },
    {
      label: '退出 ClipLine',
      click: () => {
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(contextMenu);
}

/**
 * 触发 Windows 系统通知、自动唤出悬浮栏并播放轻脆提示音
 */
function handleReminderTriggered(item, summary) {
  showBar(false);
  sendBarCommand('play-reminder-sound');

  if (Notification.isSupported()) {
    const notif = new Notification({
      title: 'ClipLine 临时任务提醒',
      body: summary,
      icon: nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'icon.png')),
      silent: false
    });
    notif.on('click', () => {
      openNoteWindow(item.id);
    });
    notif.show();
  }
}

/**
 * 注册全部 IPC 接口（供悬浮栏与独立详情窗调用）
 */
function registerIpcHandlers() {
  ipcMain.handle('clipline:get-state', () => ({
    snapshot: store.getSnapshot(),
    displays: getAvailableDisplays(),
    launchAtLogin: isLaunchAtLoginEnabled()
  }));

  ipcMain.handle('clipline:add-task', (_e, payload = {}) => {
    const imageBuffer = payload.imageDataUrl ? dataUrlToPngBuffer(payload.imageDataUrl) : null;
    // 透传新建模板生成的默认子步骤清单（需求模板带评审/开发步骤，事项模板为空）
    const checklist = Array.isArray(payload.checklist) ? payload.checklist : [];
    return store.addTask({
      title: payload.title || '',
      body: payload.body || '',
      imageBuffer,
      priority: payload.priority || 'normal',
      checklist,
      reminderMinutes: payload.reminderMinutes ?? null,
      reminderDate: payload.reminderDate ?? null
    });
  });

  ipcMain.handle('clipline:update-task', (_e, { id, title, body }) => store.updateTask(id, title, body));
  ipcMain.handle('clipline:move-active-task', (_e, { fromID, toID }) => store.moveActiveTask(fromID, toID));
  ipcMain.handle('clipline:cycle-priority', (_e, id) => store.cyclePriority(id));
  ipcMain.handle('clipline:complete-task', (_e, id) => {
    const ok = store.completeTask(id);
    if (ok) showToast('已移入历史记录');
    return ok;
  });
  ipcMain.handle('clipline:restore-task', (_e, id) => {
    const ok = store.restoreTask(id);
    if (ok) showToast('已恢复为待办');
    return ok;
  });
  ipcMain.handle('clipline:delete-task', (_e, id) => store.deleteTask(id));
  ipcMain.handle('clipline:clear-completed', () => {
    const count = store.clearCompleted();
    if (count > 0) showToast('已清空已完成记录');
    return count;
  });

  // 子步骤清单操作
  ipcMain.handle('clipline:add-checklist-item', (_e, { taskID, text }) => store.addChecklistItem(taskID, text));
  ipcMain.handle('clipline:toggle-checklist-item', (_e, { taskID, stepID }) =>
    store.toggleChecklistItem(taskID, stepID)
  );
  ipcMain.handle('clipline:set-checklist-progress', (_e, { taskID, stepID, progress }) =>
    store.setChecklistItemProgress(taskID, stepID, progress)
  );
  ipcMain.handle('clipline:delete-checklist-item', (_e, { taskID, stepID }) =>
    store.deleteChecklistItem(taskID, stepID)
  );
  // 响应详情窗子步骤上下拖拽排序
  ipcMain.handle('clipline:move-checklist-item', (_e, { taskID, fromID, toID }) =>
    store.moveChecklistItem(taskID, fromID, toID)
  );

  // 提醒时间操作
  ipcMain.handle('clipline:set-reminder-minutes', (_e, { id, minutesFromNow }) => {
    const msg = store.setReminderMinutes(id, minutesFromNow);
    if (msg) showToast(msg);
    return msg;
  });
  ipcMain.handle('clipline:set-reminder-date', (_e, { id, isoDate }) => {
    const msg = store.setReminderDate(id, isoDate);
    if (msg) showToast(msg);
    return msg;
  });

  // 剪贴板图片读取
  ipcMain.handle('clipline:read-clipboard-image', () => {
    const img = clipboard.readImage();
    if (!img || img.isEmpty()) return null;
    return img.toDataURL();
  });

  // 复制便签图片到剪贴板
  ipcMain.handle('clipline:copy-task-image', (_e, taskID) => {
    const item = store.getItem(taskID);
    const imgPath = store.getImagePath(item);
    if (!imgPath) return false;
    const img = nativeImage.createFromPath(imgPath);
    if (img.isEmpty()) return false;
    clipboard.writeImage(img);
    showToast('已复制图片');
    return true;
  });

  // 选择本地图片（传入 taskID 则直接附加到便签，否则返回 dataURL 供新建浮层预览）
  ipcMain.handle('clipline:pick-image', async (event, taskID) => {
    const parentWin = BrowserWindow.fromWebContents(event.sender) || barWindow;
    const result = await dialog.showOpenDialog(parentWin, {
      title: '选择要放入便签的图片',
      properties: ['openFile'],
      filters: [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }]
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return null;
    }
    const chosenPath = result.filePaths[0];
    const pngBuffer = filePathToPngBuffer(chosenPath);
    if (!pngBuffer) {
      showToast('无法读取所选图片');
      return null;
    }
    if (taskID) {
      const ok = store.attachImageBuffer(taskID, pngBuffer);
      if (ok) showToast('已添加图片到便签');
      return { ok };
    }
    const img = nativeImage.createFromBuffer(pngBuffer);
    return { dataUrl: img.toDataURL() };
  });

  ipcMain.handle('clipline:attach-image-data-url', (_e, { taskID, dataUrl }) => {
    const buf = dataUrlToPngBuffer(dataUrl);
    if (!buf) return false;
    const ok = store.attachImageBuffer(taskID, buf);
    if (ok) showToast('已添加图片到便签');
    return ok;
  });

  ipcMain.handle('clipline:attach-image-file', (_e, { taskID, filePath }) => {
    const buf = filePathToPngBuffer(filePath);
    if (!buf) return false;
    const ok = store.attachImageBuffer(taskID, buf);
    if (ok) showToast('已添加图片到便签');
    return ok;
  });

  ipcMain.handle('clipline:remove-image', (_e, taskID) => {
    const ok = store.removeImage(taskID);
    if (ok) showToast('已移除便签图片');
    return ok;
  });

  // Ctrl+V 智能粘贴：悬浮栏直接新建图/文卡片；详情窗附加剪贴板图片
  ipcMain.handle('clipline:paste-clipboard', (_e, { context, taskID }) => {
    const img = clipboard.readImage();
    const hasImg = img && !img.isEmpty();

    if (context === 'detail' && taskID) {
      if (hasImg) {
        const ok = store.attachImageBuffer(taskID, img.toPNG());
        if (ok) showToast('已添加图片到便签');
        return ok;
      }
      return false;
    }

    if (hasImg) {
      store.addTask({ title: '', body: '', imageBuffer: img.toPNG(), priority: 'normal' });
      showToast('已粘贴截图便签');
      return true;
    }

    const text = (clipboard.readText() || '').trim();
    if (text) {
      const lines = text.split(/\r?\n/);
      if (lines.length > 1) {
        const first = lines[0].trim();
        const rest = lines.slice(1).join('\n').trim();
        store.addTask({ title: first, body: rest, priority: 'normal' });
      } else {
        store.addTask({ title: text, body: '', priority: 'normal' });
      }
      showToast('已粘贴文字便签');
      return true;
    }

    showToast('剪贴板暂无文字或图片');
    return false;
  });

  // 拖入本地文件到悬浮栏：图片文件建图卡，文本文件截取前 400 字建文卡
  ipcMain.handle('clipline:handle-dropped-file', (_e, filePath) => {
    if (!filePath || !fs.existsSync(filePath)) return false;
    const baseName = path.basename(filePath, path.extname(filePath));
    const pngBuffer = filePathToPngBuffer(filePath);
    if (pngBuffer) {
      store.addTask({ title: baseName, body: '', imageBuffer: pngBuffer });
      showToast('已挂上图片便签');
      return true;
    }
    try {
      const stat = fs.statSync(filePath);
      if (stat.isFile() && stat.size <= 512 * 1024) {
        const text = fs.readFileSync(filePath, 'utf8').slice(0, 400).trim();
        if (text) {
          store.addTask({ title: baseName, body: text });
          showToast('已挂上文字便签');
          return true;
        }
      }
    } catch {
      // 忽略二进制或不可读文件
    }
    return false;
  });

  // 偏好与布局控制
  ipcMain.handle('clipline:set-pinned', (_e, pinned) => {
    store.setPinned(pinned);
    if (pinned) {
      showBar(false);
      showToast('已钉住：常驻屏幕顶部');
    } else {
      applyIgnoreMouseEvents(false);
      showToast('已取消钉住：移开自动隐藏');
    }
    return store.settings.isPinned;
  });

  // 切换单行 / 超出屏幕自动换行模式并立即更新悬浮窗高度
  ipcMain.handle('clipline:set-wrap-mode', (_e, wrap) => {
    store.setWrapMode(wrap);
    if (isBarVisible) {
      syncBarFrameToTargetDisplay();
    }
    showToast(store.settings.isWrapMode ? '已切换：超出屏幕自动换行' : '已切换：单行横向滚动');
    return store.settings.isWrapMode;
  });

  // 切换显示位置（顶部/底部/左侧/右侧）并刷新窗口边界
  ipcMain.handle('clipline:set-dock-edge', (_e, edge) => {
    store.setDockEdge(edge);
    hintCustomPos = null;
    if (isBarVisible) syncBarFrameToTargetDisplay();
    syncHintWindowVisibility();
    const meta = DOCK_EDGES.find((d) => d.value === edge);
    if (meta) showToast(`显示位置已切换：${meta.shortLabel}`);
    return store.settings.dockEdge;
  });

  ipcMain.handle('clipline:set-hover-edge', (_e, edge) => {
    store.setHoverEdge(edge);
    const meta = HOVER_EDGES.find((h) => h.value === edge);
    if (meta) showToast(`触发边缘已切换：${meta.label}`);
    return store.settings.hoverEdge;
  });

  ipcMain.handle('clipline:set-show-desktop-hint', (_e, show) => {
    store.setShowDesktopHint(show);
    syncHintWindowVisibility();
    showToast(store.settings.showDesktopHint ? '已开启隐藏态桌面小挂件' : '已隐藏桌面小挂件');
    return store.settings.showDesktopHint;
  });

  // 隐藏态桌面小挂件交互：点击展开便签栏、基于主进程屏幕绝对坐标 1:1 跟手拖动、右键快捷菜单
  ipcMain.on('clipline:hint-open-bar', () => {
    showBar(true);
  });

  ipcMain.on('clipline:hint-drag-start', () => {
    if (!hintWindow || hintWindow.isDestroyed()) return;
    const b = hintWindow.getBounds();
    const cursor = screen.getCursorScreenPoint();
    hintDragAnchor = {
      startCursorX: cursor.x,
      startCursorY: cursor.y,
      startWinX: b.x,
      startWinY: b.y
    };
  });

  ipcMain.on('clipline:hint-drag-move', () => {
    if (!hintWindow || hintWindow.isDestroyed() || !hintDragAnchor) return;
    const cursor = screen.getCursorScreenPoint();
    const b = hintWindow.getBounds();
    const wa = screen.getDisplayNearestPoint(cursor).workArea;
    const rawX = hintDragAnchor.startWinX + (cursor.x - hintDragAnchor.startCursorX);
    const rawY = hintDragAnchor.startWinY + (cursor.y - hintDragAnchor.startCursorY);
    const nextX = Math.round(Math.min(Math.max(rawX, wa.x + 4), wa.x + wa.width - b.width - 4));
    const nextY = Math.round(Math.min(Math.max(rawY, wa.y + 4), wa.y + wa.height - b.height - 4));
    hintWindow.setPosition(nextX, nextY, false);
    hintCustomPos = { x: nextX, y: nextY };
  });

  ipcMain.on('clipline:hint-drag-end', () => {
    hintDragAnchor = null;
  });

  ipcMain.on('clipline:hint-context-menu', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const menu = Menu.buildFromTemplate([
      { label: '打开便签栏', click: () => showBar(true) },
      {
        label: '新建便签',
        click: () => {
          showBar(true);
          sendBarCommand('open-composer');
        }
      },
      { type: 'separator' },
      {
        label: '显示位置',
        submenu: DOCK_EDGES.map((d) => ({
          label: d.label,
          type: 'radio',
          checked: store.settings.dockEdge === d.value,
          click: () => {
            store.setDockEdge(d.value);
            hintCustomPos = null;
            showBar(false);
            syncHintWindowVisibility();
            showToast(`显示位置已切换：${d.shortLabel}`);
          }
        }))
      },
      { type: 'separator' },
      {
        label: '隐藏桌面小挂件',
        click: () => {
          store.setShowDesktopHint(false);
          syncHintWindowVisibility();
          showToast('已隐藏桌面小挂件，可在托盘菜单重新开启');
        }
      }
    ]);
    menu.popup({ window: win || undefined });
  });

  ipcMain.handle('clipline:set-panel-height', (_e, height) => {
    const clamped = store.setPanelHeight(
      Math.min(Math.max(Number(height) || MIN_PANEL_HEIGHT, MIN_PANEL_HEIGHT), MAX_PANEL_HEIGHT)
    );
    if (isBarVisible) {
      syncBarFrameToTargetDisplay();
    }
    return clamped;
  });

  ipcMain.handle('clipline:select-display', (_e, { id, name }) => {
    store.selectDisplay(id, name);
    showBar(false);
    showToast(id === null ? '已切换：跟随鼠标所在屏幕' : `已指定显示器：${name || '外接屏'}`);
    return true;
  });

  ipcMain.handle('clipline:set-top-hover-mode', (_e, mode) => {
    store.setTopHoverMode(mode);
    const meta = TOP_HOVER_MODES.find((m) => m.value === mode);
    if (meta) showToast(`已切换：${meta.label}`);
    return true;
  });

  // 渲染层交互态同步：控制浮层扩展高度、换行视图高度、阻止自动隐藏与取消鼠标穿透
  ipcMain.on('clipline:interaction-state', (_e, nextState) => {
    const prev = interactionState;
    interactionState = { ...interactionState, ...(nextState || {}) };
    const needExpand = Boolean(interactionState.activePopoverCount > 0 || interactionState.isQuickAdding);
    const layoutContextChanged =
      prev.isSearching !== interactionState.isSearching ||
      prev.showingHistory !== interactionState.showingHistory ||
      prev.searchQuery !== interactionState.searchQuery;
    if (needExpand !== isPopoverExpanded || (store.settings.isWrapMode && layoutContextChanged)) {
      isPopoverExpanded = needExpand;
      if (isBarVisible) {
        syncBarFrameToTargetDisplay();
      }
    }
    if (hasActiveInteraction()) {
      applyIgnoreMouseEvents(false);
    }
  });

  ipcMain.on('clipline:set-ignore-mouse', (_e, ignore) => {
    applyIgnoreMouseEvents(ignore);
  });

  ipcMain.on('clipline:activate-bar', () => {
    if (barWindow && !barWindow.isDestroyed()) {
      barWindow.show();
      barWindow.focus();
    }
  });

  ipcMain.on('clipline:hide-bar', (_e, force) => {
    hideBar(Boolean(force));
  });

  ipcMain.on('clipline:show-toast', (_e, message) => {
    showToast(message);
  });

  // 独立详情窗控制
  ipcMain.handle('clipline:open-note-window', (_e, taskID) => {
    openNoteWindow(taskID);
    return true;
  });

  ipcMain.handle('clipline:detail-set-floating', (_e, { taskID, floating }) => {
    const win = noteWindows.get(taskID);
    if (win && !win.isDestroyed()) {
      win.setAlwaysOnTop(Boolean(floating));
      return true;
    }
    return false;
  });

  ipcMain.on('clipline:detail-minimize', (_e, taskID) => {
    const win = noteWindows.get(taskID);
    if (win && !win.isDestroyed()) win.minimize();
  });

  ipcMain.on('clipline:detail-close', (_e, taskID) => {
    const win = noteWindows.get(taskID);
    if (win && !win.isDestroyed()) win.close();
  });
}

// MARK: - 应用生命周期

app.whenReady().then(() => {
  app.setAppUserModelId(APP_USER_MODEL_ID);
  if (process.platform === 'darwin' && app.dock) {
    app.dock.hide();
  }

  // 数据目录默认位于 %APPDATA%\ClipLine（macOS 为 ~/Library/Application Support/ClipLine）
  const storageDir = path.join(app.getPath('appData'), 'ClipLine');
  store = new TaskStore({
    storageDirectory: storageDir,
    enableTimer: true,
    onChange: (snapshot) => broadcastState(snapshot),
    onReminderTriggered: (item, summary) => handleReminderTriggered(item, summary)
  });

  registerIpcHandlers();
  // 初始化应用内更新器（复用便携版可执行路径并联动托盘菜单状态）
  updater = createUpdater({
    app,
    net,
    dialog,
    shell,
    getTargetExecutable: getLaunchExecutablePath,
    onToast: (msg) => showToast(msg),
    onStatusChange: () => updateTrayTooltipAndMenu()
  });
  createBarWindow();
  createTray();
  startTopHoverPolling();

  // 启动 4 秒后静默检查一次 GitHub Release 更新，不阻塞启动速度
  setTimeout(() => {
    if (updater) updater.checkForUpdates({ silent: true });
  }, 4000);

  // 注册全局快捷键 Ctrl+Alt+N（兼容 macOS ⌃⌥N）
  globalShortcut.register('CommandOrControl+Alt+N', () => {
    toggleBarFromHotKey();
  });

  // 监听显示器插拔与分辨率变化，实时重算悬浮栏位置与托盘菜单
  const handleDisplayChange = () => {
    if (isBarVisible) {
      syncBarFrameToTargetDisplay();
    }
    broadcastState();
  };
  screen.on('display-added', handleDisplayChange);
  screen.on('display-removed', handleDisplayChange);
  screen.on('display-metrics-changed', handleDisplayChange);
});

// 关闭所有详情窗后应用继续常驻系统托盘，不自动退出
app.on('window-all-closed', (event) => {
  event.preventDefault();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  clearHoverTimers();
  clearBarAnimation();
  if (hoverPollTimer) clearInterval(hoverPollTimer);
  if (hintWindow && !hintWindow.isDestroyed()) {
    hintWindow.destroy();
  }
  if (store) store.dispose();
});
