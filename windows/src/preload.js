// 预加载脚本：通过 contextBridge 安全暴露受限 IPC 接口给渲染进程
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// 向窗口挂载统一业务桥接对象 window.clipline
contextBridge.exposeInMainWorld('clipline', {
  // MARK: - 初始化状态与事件监听
  getState: () => ipcRenderer.invoke('clipline:get-state'),
  onStateUpdate: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('clipline:state-updated', listener);
    return () => ipcRenderer.removeListener('clipline:state-updated', listener);
  },
  onBarCommand: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('clipline:bar-command', listener);
    return () => ipcRenderer.removeListener('clipline:bar-command', listener);
  },
  onDetailToast: (callback) => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('clipline:detail-toast', listener);
    return () => ipcRenderer.removeListener('clipline:detail-toast', listener);
  },

  // MARK: - 任务便签 CRUD 与拖拽排序
  addTask: (payload) => ipcRenderer.invoke('clipline:add-task', payload),
  updateTask: (id, title, body) => ipcRenderer.invoke('clipline:update-task', { id, title, body }),
  moveActiveTask: (fromID, toID) => ipcRenderer.invoke('clipline:move-active-task', { fromID, toID }),
  cyclePriority: (id) => ipcRenderer.invoke('clipline:cycle-priority', id),
  completeTask: (id) => ipcRenderer.invoke('clipline:complete-task', id),
  restoreTask: (id) => ipcRenderer.invoke('clipline:restore-task', id),
  deleteTask: (id) => ipcRenderer.invoke('clipline:delete-task', id),
  clearCompleted: () => ipcRenderer.invoke('clipline:clear-completed'),

  // MARK: - 子待办清单（Checklist）
  addChecklistItem: (taskID, text) => ipcRenderer.invoke('clipline:add-checklist-item', { taskID, text }),
  toggleChecklistItem: (taskID, stepID) => ipcRenderer.invoke('clipline:toggle-checklist-item', { taskID, stepID }),
  setChecklistItemProgress: (taskID, stepID, progress) =>
    ipcRenderer.invoke('clipline:set-checklist-progress', { taskID, stepID, progress }),
  deleteChecklistItem: (taskID, stepID) => ipcRenderer.invoke('clipline:delete-checklist-item', { taskID, stepID }),
  // 调整同一便签内子步骤顺序
  moveChecklistItem: (taskID, fromID, toID) =>
    ipcRenderer.invoke('clipline:move-checklist-item', { taskID, fromID, toID }),

  // MARK: - 提醒设置
  setReminderMinutes: (id, minutesFromNow) =>
    ipcRenderer.invoke('clipline:set-reminder-minutes', { id, minutesFromNow }),
  setReminderDate: (id, isoDate) => ipcRenderer.invoke('clipline:set-reminder-date', { id, isoDate }),

  // MARK: - 图片、剪贴板与文件拖放
  readClipboardImage: () => ipcRenderer.invoke('clipline:read-clipboard-image'),
  copyTaskImage: (taskID) => ipcRenderer.invoke('clipline:copy-task-image', taskID),
  pickImageFromDisk: (taskID = null) => ipcRenderer.invoke('clipline:pick-image', taskID),
  attachImageFromDataUrl: (taskID, dataUrl) =>
    ipcRenderer.invoke('clipline:attach-image-data-url', { taskID, dataUrl }),
  attachImageFromFilePath: (taskID, filePath) =>
    ipcRenderer.invoke('clipline:attach-image-file', { taskID, filePath }),
  removeImage: (taskID) => ipcRenderer.invoke('clipline:remove-image', taskID),
  pasteFromClipboard: (context, taskID = null) =>
    ipcRenderer.invoke('clipline:paste-clipboard', { context, taskID }),
  handleDroppedFile: (filePath) => ipcRenderer.invoke('clipline:handle-dropped-file', filePath),
  getFilePath: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },

  // MARK: - 悬浮栏与独立详情窗控制
  setPinned: (pinned) => ipcRenderer.invoke('clipline:set-pinned', pinned),
  // 切换单行 / 超出屏幕自动换行模式
  setWrapMode: (wrap) => ipcRenderer.invoke('clipline:set-wrap-mode', wrap),
  // 切换停靠边、悬停触发边与桌面小挂件显示配置
  setDockEdge: (edge) => ipcRenderer.invoke('clipline:set-dock-edge', edge),
  setHoverEdge: (edge) => ipcRenderer.invoke('clipline:set-hover-edge', edge),
  setShowDesktopHint: (show) => ipcRenderer.invoke('clipline:set-show-desktop-hint', show),
  // 隐藏态可爱桌面小挂件交互（点击展开、基于屏幕绝对坐标跟手拖动、右键快捷菜单）
  openBarFromHint: () => ipcRenderer.send('clipline:hint-open-bar'),
  startHintDrag: () => ipcRenderer.send('clipline:hint-drag-start'),
  moveHintDrag: () => ipcRenderer.send('clipline:hint-drag-move'),
  endHintDrag: () => ipcRenderer.send('clipline:hint-drag-end'),
  openHintMenu: () => ipcRenderer.send('clipline:hint-context-menu'),
  setPanelHeight: (height) => ipcRenderer.invoke('clipline:set-panel-height', height),
  selectDisplay: (id, name) => ipcRenderer.invoke('clipline:select-display', { id, name }),
  setTopHoverMode: (mode) => ipcRenderer.invoke('clipline:set-top-hover-mode', mode),
  setInteractionState: (state) => ipcRenderer.send('clipline:interaction-state', state),
  setIgnoreMouseEvents: (ignore) => ipcRenderer.send('clipline:set-ignore-mouse', ignore),
  activateBar: () => ipcRenderer.send('clipline:activate-bar'),
  hideBar: (force = false) => ipcRenderer.send('clipline:hide-bar', force),
  showToast: (message) => ipcRenderer.send('clipline:show-toast', message),

  openNoteWindow: (taskID) => ipcRenderer.invoke('clipline:open-note-window', taskID),
  detailSetAlwaysOnTop: (taskID, floating) =>
    ipcRenderer.invoke('clipline:detail-set-floating', { taskID, floating }),
  detailMinimize: (taskID) => ipcRenderer.send('clipline:detail-minimize', taskID),
  detailClose: (taskID) => ipcRenderer.send('clipline:detail-close', taskID)
});
